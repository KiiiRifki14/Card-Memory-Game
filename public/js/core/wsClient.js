const PING_INTERVAL_MS = 25_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const INVALID_SESSION_CODES = new Set(['ROOM_NOT_FOUND', 'UNAUTHORIZED', 'FORBIDDEN', 'ROOM_CLOSED']);

let transportPromise = null;

export function getDefaultWsUrl() {
  if (typeof window !== 'undefined' && typeof window.MEJA_MAIN_WS_URL === 'string' && window.MEJA_MAIN_WS_URL.trim()) {
    return window.MEJA_MAIN_WS_URL.trim();
  }
  if (typeof location === 'undefined') {
    return 'ws://127.0.0.1:10000/ws';
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

/**
 * Checks `/api/health` once per page load to decide whether the active backend
 * supports native Rust WebSocket (`/ws`) or legacy Node.js REST + SSE.
 */
export async function detectBackendTransport() {
  if (typeof window !== 'undefined' && typeof window.MEJA_MAIN_WS_URL === 'string' && window.MEJA_MAIN_WS_URL.trim()) {
    return 'ws';
  }
  if (!transportPromise) {
    transportPromise = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch('/api/health', { method: 'GET', cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw new Error('Health check failed');
        const data = await res.json();
        if (data?.ok !== true) throw new Error('Backend not ready');
        return data.ws === true ? 'ws' : 'sse';
      } catch {
        throw new Error('Server belum dapat dihubungi. Tunggu sebentar lalu coba masuk room lagi.');
      } finally {
        clearTimeout(timeout);
      }
    })().catch((error) => {
      // A temporary outage must not lock a WebSocket backend into REST mode.
      transportPromise = null;
      throw error;
    });
  }
  return transportPromise;
}

export class MejaSocket {
  constructor(wsUrl = getDefaultWsUrl()) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.listeners = new Map();
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.manualClose = false;
    this.connectPromise = null;
    this.reconnectSession = null;
    this.onInvalidSession = null;
  }

  isOpen() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  setReconnectSession(session, onInvalidSession = null) {
    this.reconnectSession = session ? { ...session } : null;
    this.onInvalidSession = onInvalidSession;
  }

  clearReconnectSession() {
    this.reconnectSession = null;
    this.onInvalidSession = null;
  }

  connect() {
    if (this.isOpen()) {
      return Promise.resolve();
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.manualClose = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this._trigger('connection', this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    this.connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      let socket;
      try {
        socket = new WebSocket(this.wsUrl);
      } catch (err) {
        this.connectPromise = null;
        this._trigger('connection', 'disconnected');
        reject(err);
        return;
      }

      this.ws = socket;

      socket.addEventListener('open', () => {
        const wasReconnect = this.reconnectAttempts > 0;
        this.reconnectAttempts = 0;
        this.connectPromise = null;
        settled = true;

        clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => this.emit('Ping'), PING_INTERVAL_MS);

        this._trigger('open');
        this._trigger('connection', 'connected');

        if (wasReconnect && this.reconnectSession?.code && this.reconnectSession?.playerId) {
          this.emit('JoinRoom', {
            code: this.reconnectSession.code,
            playerId: this.reconnectSession.playerId,
            playerToken: this.reconnectSession.playerToken,
            expectedGameId: this.reconnectSession.expectedGameId
          });
        }

        resolve();
      });

      socket.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (!msg?.type) return;

          if (msg.type === 'Kicked') {
            this.clearReconnectSession();
            this.onInvalidSession?.(msg.payload);
          } else if (msg.type === 'Error' && INVALID_SESSION_CODES.has(msg.payload?.code)) {
            if (this.reconnectSession) {
              this.onInvalidSession?.(msg.payload);
            }
          }

          this._trigger(msg.type, msg.payload);
        } catch {
          // Ignore malformed frame
        }
      });

      socket.addEventListener('close', () => {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
        if (this.ws === socket) {
          this.ws = null;
        }
        this.connectPromise = null;
        this._trigger('close');

        if (!settled) {
          settled = true;
          reject(new Error('Tidak dapat terhubung ke server WebSocket.'));
        }

        if (this.manualClose) {
          this._trigger('connection', 'idle');
          return;
        }

        const delayMs = Math.min(10_000, 1000 * Math.pow(2, this.reconnectAttempts));
        this.reconnectAttempts += 1;
        this._trigger('connection', 'reconnecting');

        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (!this.manualClose) {
            this.connect().catch(() => {});
          }
        }, delayMs);
      });
    });

    return this.connectPromise;
  }

  disconnect() {
    this.manualClose = true;
    this.clearReconnectSession();
    clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.connectPromise = null;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this._trigger('connection', 'idle');
  }

  emit(type, payload = undefined) {
    if (!this.isOpen()) return false;
    const data = payload === undefined ? { type } : { type, payload };
    this.ws.send(JSON.stringify(data));
    return true;
  }

  async request(type, payload, expectedTypes, { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, errorHandler = null } = {}) {
    await this.connect();
    const expectedList = Array.isArray(expectedTypes) ? expectedTypes : [expectedTypes];

    return new Promise((resolve, reject) => {
      let timer = null;
      const boundHandlers = [];

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        for (const [evType, fn] of boundHandlers) {
          this.off(evType, fn);
        }
        this.off('Error', onError);
      };

      const onError = (errPayload) => {
        if (errorHandler && errorHandler(errPayload) === 'ignore') {
          return;
        }
        cleanup();
        const err = new Error(errPayload?.message || 'Permintaan WebSocket gagal.');
        err.code = errPayload?.code || 'WS_ERROR';
        err.status = errPayload?.status || 400;
        reject(err);
      };

      for (const evType of expectedList) {
        const fn = (resPayload) => {
          cleanup();
          resolve({ type: evType, payload: resPayload });
        };
        boundHandlers.push([evType, fn]);
        this.on(evType, fn);
      }

      this.on('Error', onError);

      timer = setTimeout(() => {
        cleanup();
        const err = new Error('Server tidak merespons tepat waktu. Coba lagi.');
        err.code = 'WS_TIMEOUT';
        err.status = 504;
        reject(err);
      }, timeoutMs);

      if (!this.emit(type, payload)) {
        cleanup();
        reject(new Error('Koneksi WebSocket terputus sebelum pesan dikirim.'));
      }
    });
  }

  on(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
  }

  off(type, callback) {
    this.listeners.get(type)?.delete(callback);
  }

  _trigger(type, payload) {
    const list = this.listeners.get(type);
    if (!list) return;
    for (const cb of [...list]) {
      try {
        cb(payload);
      } catch {
        // Ignore subscriber error
      }
    }
  }
}

let sharedSocket = null;

export function getSharedSocket() {
  if (!sharedSocket) {
    sharedSocket = new MejaSocket();
  }
  return sharedSocket;
}
