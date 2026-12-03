const UNO_SESSION_STORAGE_KEY = 'uno-klasik-online-session';
export const UNO_Klasik_GAME_ID = 'uno-klasik';

export class UnoOnlineClient {
  constructor({ onRoomState, onConnectionChange, onError, onEmote, onChat, onKicked } = {}) {
    this.onRoomState = onRoomState;
    this.onConnectionChange = onConnectionChange;
    this.onError = onError;
    this.onEmote = onEmote;
    this.onChat = onChat;
    this.onKicked = onKicked;

    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.lastStateVersion = null;
    this.eventSource = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.manualDisconnect = false;
  }

  saveSession() {
    if (!this.code || !this.playerId || !this.playerToken) return;
    try {
      sessionStorage.setItem(
        UNO_SESSION_STORAGE_KEY,
        JSON.stringify({
          gameId: UNO_Klasik_GAME_ID,
          code: this.code,
          playerId: this.playerId,
          playerToken: this.playerToken,
          playerIndex: this.playerIndex
        })
      );
    } catch {
      // Ignore sessionStorage errors
    }
  }

  loadSession() {
    try {
      const raw = sessionStorage.getItem(UNO_SESSION_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  clearSession() {
    try {
      sessionStorage.removeItem(UNO_SESSION_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  async _request(url, { method = 'GET', body = null, useToken = true, retryResyncOn409 = false } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (useToken && this.playerToken) {
      headers['X-Player-Token'] = this.playerToken;
    }

    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new Error('Tidak dapat terhubung ke server. Periksa koneksi Anda.');
    }

    const data = await response.json().catch(() => ({}));

    if (response.status === 409 && retryResyncOn409 && this.code && this.playerId && this.playerToken) {
      await this.fetchState().catch(() => {});
      return { conflictResynced: true };
    }

    if (!response.ok) {
      throw new Error(data.error || `Permintaan gagal (${response.status}).`);
    }

    return data;
  }

  _applyRoom(room) {
    if (!room) return;
    if (typeof room.stateVersion === 'number') {
      this.lastStateVersion = room.stateVersion;
    }
    if (typeof room.viewerIndex === 'number' && room.viewerIndex >= 0) {
      this.playerIndex = room.viewerIndex;
    }
    this.onRoomState?.(room, this.playerIndex);
  }

  async createRoom({
    hostName,
    maxPlayers = 4,
    variant = 'classic',
    deckType = 'classic',
    gameMode = 'quick',
    wildDraw4Rule = 'challenge',
    allowStacking = false,
    initialHandSize = 7,
    finishMode = 'first_win',
    turnSeconds = 20,
    mercyLimit = 0,
    enable07Rules = false,
    fillWithBots = false,
    visibility = 'public'
  }) {
    const data = await this._request('/api/uno/rooms', {
      method: 'POST',
      useToken: false,
      body: {
        hostName,
        maxPlayers,
        variant,
        deckType,
        gameMode,
        wildDraw4Rule,
        allowStacking,
        initialHandSize,
        finishMode,
        turnSeconds,
        mercyLimit,
        enable07Rules,
        fillWithBots,
        visibility
      }
    });
    this.code = data.room.code;
    this.playerId = data.playerId;
    this.playerToken = data.playerToken;
    this.playerIndex = data.playerIndex;
    this.saveSession();
    await this.connectEvents();
    this._applyRoom(data.room);
    return data.room;
  }

  async fetchRoomInfo(code) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) throw new Error('Masukkan kode room terlebih dahulu.');
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/info`, {
      method: 'GET',
      useToken: false
    });
    return data.info;
  }

  async joinRoom({ code, guestName, playerId = null, playerToken = null, expectedGameId = UNO_Klasik_GAME_ID, viaDirectory = false }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) throw new Error('Masukkan kode room terlebih dahulu.');

    const tokenToSend = playerToken || this.playerToken || undefined;
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/join`, {
      method: 'POST',
      useToken: false,
      body: { guestName, playerId, playerToken: tokenToSend, expectedGameId, viaDirectory }
    });
    this.code = data.room.code;
    this.playerId = data.playerId;
    this.playerToken = data.playerToken || tokenToSend;
    this.playerIndex = data.playerIndex;
    this.saveSession();
    await this.connectEvents();
    this._applyRoom(data.room);
    return data.room;
  }

  async fetchState() {
    if (!this.code || !this.playerId) return null;
    const data = await this._request(
      `/api/uno/rooms/${encodeURIComponent(this.code)}?playerId=${encodeURIComponent(this.playerId)}`,
      { method: 'GET', useToken: true }
    );
    if (data.room) {
      this._applyRoom(data.room);
    }
    return data.room;
  }

  async connectEvents() {
    this._closeEventStreamOnly();
    this.manualDisconnect = false;
    if (!this.code || !this.playerId || !this.playerToken) return;

    this.onConnectionChange?.('connecting');

    let ticketData;
    try {
      ticketData = await this._request(
        `/api/uno/rooms/${encodeURIComponent(this.code)}/sse-ticket`,
        {
          method: 'POST',
          useToken: true,
          body: { playerId: this.playerId }
        }
      );
    } catch (err) {
      this.onConnectionChange?.('error');
      this.onError?.(err.message);
      return;
    }

    if (this.manualDisconnect || !ticketData?.ticket) return;

    const url = `/api/uno/rooms/${encodeURIComponent(this.code)}/events?ticket=${encodeURIComponent(ticketData.ticket)}`;
    const es = new EventSource(url);
    this.eventSource = es;

    es.onopen = () => {
      this.reconnectAttempts = 0;
      this.onConnectionChange?.('connected');
    };

    es.addEventListener('state', (e) => {
      try {
        const room = JSON.parse(e.data);
        this._applyRoom(room);
      } catch {
        // Ignore parse error
      }
    });

    es.addEventListener('emote', (e) => {
      try {
        const payload = JSON.parse(e.data);
        this.onEmote?.(payload);
      } catch {
        // Ignore parse error
      }
    });

    es.addEventListener('chat', (e) => {
      try {
        const payload = JSON.parse(e.data);
        this.onChat?.(payload);
      } catch {
        // Ignore parse error
      }
    });

    es.addEventListener('kicked', (e) => {
      let payload = { message: 'Anda telah dikeluarkan dari room oleh Host.' };
      try {
        payload = JSON.parse(e.data);
      } catch {
        // Keep default message
      }
      this.disconnect();
      this.clearSession();
      this.onKicked?.(payload);
    });

    es.addEventListener('error', (e) => {
      if (e.data) {
        try {
          const payload = JSON.parse(e.data);
          this.onError?.(payload.message || 'Koneksi room UNO terputus.');
        } catch {
          // Ignore
        }
      }
    });

    es.onerror = () => {
      if (this.manualDisconnect) return;
      this._closeEventStreamOnly();
      this.onConnectionChange?.('reconnecting');
      if (this.reconnectAttempts < 6) {
        const delay = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempts));
        this.reconnectAttempts += 1;
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connectEvents();
        }, delay);
      } else {
        this.onConnectionChange?.('disconnected');
      }
    };
  }

  async updateConfig({
    maxPlayers,
    variant,
    deckType,
    gameMode,
    wildDraw4Rule,
    allowStacking,
    initialHandSize,
    finishMode,
    turnSeconds,
    mercyLimit,
    enable07Rules,
    fillWithBots,
    visibility
  }) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/config`, {
      method: 'POST',
      body: {
        playerId: this.playerId,
        maxPlayers,
        variant,
        deckType,
        gameMode,
        wildDraw4Rule,
        allowStacking,
        initialHandSize,
        finishMode,
        turnSeconds,
        mercyLimit,
        enable07Rules,
        fillWithBots,
        visibility
      }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async setReady(ready) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/ready`, {
      method: 'POST',
      body: { playerId: this.playerId, ready }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async kickPlayer(targetPlayerId) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/kick`, {
      method: 'POST',
      body: { playerId: this.playerId, targetPlayerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async startGame() {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/start`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async playCard(cardId) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/play`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, cardId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async chooseColor(color) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/color`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, color, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async drawCard() {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/draw`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async resolveDrawn(decision) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/drawn-action`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, decision, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async respondChallenge(action, cardId = null) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/challenge`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, action, cardId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  // Intentionally omits expectedVersion so out-of-turn UNO/Catch stays responsive
  async callUno() {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/uno`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async catchUno(targetId = null) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/catch`, {
      method: 'POST',
      body: { playerId: this.playerId, targetId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async nextRound() {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/next-round`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async rematch() {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/rematch`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async sendEmote(emoteId) {
    if (!this.code || !this.playerId) return null;
    return this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/emote`, {
      method: 'POST',
      body: { playerId: this.playerId, emoteId }
    });
  }

  async sendChat(message) {
    if (!this.code || !this.playerId) return null;
    return this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/chat`, {
      method: 'POST',
      body: { playerId: this.playerId, message }
    });
  }

  async surrender() {
    if (!this.code || !this.playerId) return null;
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/surrender`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async listRooms() {
    const data = await this._request('/api/uno/rooms', {
      method: 'GET',
      useToken: false
    });
    return Array.isArray(data?.rooms) ? data.rooms : [];
  }

  async requestJoin({ code, guestName, expectedGameId = UNO_Klasik_GAME_ID }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    return this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/request-join`, {
      method: 'POST',
      useToken: false,
      body: { guestName, expectedGameId }
    });
  }

  async getJoinRequestStatus({ code, requestId, requestToken }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    return this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/request-status`, {
      method: 'POST',
      useToken: false,
      body: { requestId, requestToken }
    });
  }

  async cancelJoinRequest({ code, requestId, requestToken }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    return this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/cancel-request`, {
      method: 'POST',
      useToken: false,
      body: { requestId, requestToken }
    });
  }

  async respondJoinRequest({ requestId, accept }) {
    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/respond-request`, {
      method: 'POST',
      body: { playerId: this.playerId, requestId, accept: Boolean(accept) }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async applyApprovedJoin({ code, playerId, playerToken, room }) {
    this.manualDisconnect = false;
    this.code = String(code || room?.code || '').trim().toUpperCase();
    this.playerId = playerId;
    this.playerToken = playerToken;
    this.playerIndex = Number.isInteger(room?.viewerIndex) ? room.viewerIndex : null;
    this.saveSession();
    await this.connectEvents();
    this._applyRoom(room);
    return room;
  }

  async leaveRoom() {
    const code = this.code;
    const playerId = this.playerId;
    const token = this.playerToken;
    this.disconnect();
    this.clearSession();
    if (!code || !playerId || !token) return;
    try {
      await fetch(`/api/uno/rooms/${encodeURIComponent(code)}/leave`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Player-Token': token
        },
        body: JSON.stringify({ playerId })
      });
    } catch {
      // Ignore leave error on teardown
    }
  }

  _closeEventStreamOnly() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  disconnect() {
    this.manualDisconnect = true;
    this._closeEventStreamOnly();
    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.lastStateVersion = null;
  }
}
