const SESSION_STORAGE_KEY = 'meja-memori-online-session';
export const MEJA_MEMORI_GAME_ID = 'meja-memori';

async function apiJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
  } catch {
    throw new Error('Tidak dapat terhubung ke server. Periksa koneksi Anda.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Permintaan gagal (${response.status}).`);
  }
  return data;
}

export class OnlineClient {
  constructor({ onRoomState, onConnectionChange, onError, onChat } = {}) {
    this.onRoomState = onRoomState;
    this.onConnectionChange = onConnectionChange;
    this.onError = onError;
    this.onChat = onChat;

    this.code = null;
    this.playerId = null;
    this.playerIndex = null;
    this.eventSource = null;
  }

  saveSession() {
    if (!this.code || !this.playerId) return;
    try {
      sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          gameId: MEJA_MEMORI_GAME_ID,
          code: this.code,
          playerId: this.playerId,
          playerIndex: this.playerIndex
        })
      );
    } catch {
      // Ignore sessionStorage errors
    }
  }

  loadSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  clearSession() {
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  async createRoom({ hostName, cardCount, peekSeconds, turnSeconds, maxPlayers, skillsEnabled, visibility = 'public' }) {
    const data = await apiJson('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({
        hostName,
        cardCount,
        peekSeconds,
        turnSeconds,
        maxPlayers,
        skillsEnabled,
        visibility
      })
    });
    this.code = data.room.code;
    this.playerId = data.playerId;
    this.playerIndex = data.playerIndex;
    this.saveSession();
    this.connectEvents();
    this.onRoomState?.(data.room, this.playerIndex);
    return data.room;
  }

  async fetchRoomInfo(code) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw new Error('Masukkan kode room terlebih dahulu.');
    }
    const data = await apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/info`, {
      method: 'GET'
    });
    return data.info;
  }

  async joinRoom({ code, guestName, playerId, expectedGameId = MEJA_MEMORI_GAME_ID, viaDirectory = false }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw new Error('Masukkan kode room terlebih dahulu.');
    }

    const data = await apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/join`, {
      method: 'POST',
      body: JSON.stringify({ guestName, playerId, expectedGameId, viaDirectory })
    });
    this.code = data.room.code;
    this.playerId = data.playerId;
    this.playerIndex = data.playerIndex;
    this.saveSession();
    this.connectEvents();
    this.onRoomState?.(data.room, this.playerIndex);
    return data.room;
  }

  async updateConfig({ cardCount, peekSeconds, turnSeconds, maxPlayers, skillsEnabled, visibility } = {}) {
    if (!this.code || !this.playerId) return null;
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/config`, {
      method: 'POST',
      body: JSON.stringify({
        playerId: this.playerId,
        cardCount,
        peekSeconds,
        turnSeconds,
        maxPlayers,
        skillsEnabled,
        visibility
      })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  async setRematchReady(ready = true) {
    if (!this.code || !this.playerId) return null;
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/ready`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId, ready })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  async startGame({ cardCount, peekSeconds, turnSeconds, skillsEnabled } = {}) {
    if (!this.code || !this.playerId) return null;
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/start`, {
      method: 'POST',
      body: JSON.stringify({
        playerId: this.playerId,
        cardCount,
        peekSeconds,
        turnSeconds,
        skillsEnabled
      })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  async flipCard(cardIndex) {
    if (!this.code || !this.playerId) return null;
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/flip`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId, cardIndex })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  async useSkill(skillId) {
    if (!this.code || !this.playerId) return null;
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/skill`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId, skillId })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  async surrender() {
    if (!this.code || !this.playerId) return null;
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/surrender`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  async sendChat(message) {
    if (!this.code || !this.playerId) return null;
    return apiJson(`/api/rooms/${encodeURIComponent(this.code)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId, message })
    });
  }

  async leaveRoom() {
    const code = this.code;
    const playerId = this.playerId;
    this.disconnect();
    this.clearSession();
    if (code && playerId) {
      try {
        await apiJson(`/api/rooms/${encodeURIComponent(code)}/leave`, {
          method: 'POST',
          body: JSON.stringify({ playerId })
        });
      } catch {
        // Ignore errors when leaving
      }
    }
  }

  connectEvents() {
    this.closeStream();
    if (!this.code || !this.playerId) return;

    const url = `/api/rooms/${encodeURIComponent(this.code)}/events?playerId=${encodeURIComponent(
      this.playerId
    )}`;
    const es = new EventSource(url);
    this.eventSource = es;

    es.onopen = () => {
      this.onConnectionChange?.('connected');
    };

    es.addEventListener('state', (event) => {
      try {
        const room = JSON.parse(event.data);
        if (typeof room.yourIndex === 'number' && room.yourIndex >= 0) {
          if (this.playerIndex !== room.yourIndex) {
            this.playerIndex = room.yourIndex;
            this.saveSession();
          }
        }
        this.onRoomState?.(room, this.playerIndex);
      } catch {
        // Ignore malformed payloads
      }
    });

    es.addEventListener('chat', (event) => {
      try {
        const payload = JSON.parse(event.data);
        this.onChat?.(payload);
      } catch {
        // Ignore malformed chat payload
      }
    });

    es.addEventListener('error', (event) => {
      if (event?.data) {
        try {
          const payload = JSON.parse(event.data);
          this.onError?.(payload.message || 'Koneksi room terputus.');
          if (payload.status === 404 || payload.status === 403) {
            this.disconnect();
            this.clearSession();
          }
          return;
        } catch {
          // Fall through
        }
      }
      if (es.readyState === EventSource.CONNECTING) {
        this.onConnectionChange?.('reconnecting');
      } else {
        this.onConnectionChange?.('disconnected');
      }
    });
  }

  async listRooms() {
    const data = await apiJson('/api/rooms', { method: 'GET' });
    return Array.isArray(data?.rooms) ? data.rooms : [];
  }

  async requestJoin({ code, guestName, expectedGameId = MEJA_MEMORI_GAME_ID }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    return apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/request-join`, {
      method: 'POST',
      body: JSON.stringify({ guestName, expectedGameId })
    });
  }

  async getJoinRequestStatus({ code, requestId, requestToken }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    return apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/request-status`, {
      method: 'POST',
      body: JSON.stringify({ requestId, requestToken })
    });
  }

  async cancelJoinRequest({ code, requestId, requestToken }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    return apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/cancel-request`, {
      method: 'POST',
      body: JSON.stringify({ requestId, requestToken })
    });
  }

  async respondJoinRequest({ requestId, accept }) {
    if (!this.code || !this.playerId) return null;
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/respond-request`, {
      method: 'POST',
      body: JSON.stringify({
        playerId: this.playerId,
        requestId,
        accept: Boolean(accept)
      })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  applyApprovedJoin({ code, playerId, playerIndex, room }) {
    this.code = String(code || room?.code || '').trim().toUpperCase();
    this.playerId = playerId;
    this.playerIndex = playerIndex;
    this.saveSession();
    this.connectEvents();
    this.onRoomState?.(room, this.playerIndex);
    return room;
  }

  closeStream() {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  disconnect() {
    this.closeStream();
    this.code = null;
    this.playerId = null;
    this.playerIndex = null;
    this.onConnectionChange?.('idle');
  }
}
