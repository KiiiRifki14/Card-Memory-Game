import { detectBackendTransport, getSharedSocket } from '../../js/core/wsClient.js';

let activeTournamentForfeitCb = null;

export async function forfeitHttpTournamentRoom(code, playerId, playerToken) {
  const res = await fetch(`/api/tournament-rooms/${encodeURIComponent(code)}/forfeit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Player-Token': playerToken },
    body: JSON.stringify({ playerId })
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || 'Gagal mundur dari meja turnamen.');
}

export function syncTournamentRoomHud(room, onForfeit = null) {
  const hud = document.getElementById('trn-room-hud');
  const txt = document.getElementById('trn-room-hud-text');
  const btn = document.getElementById('trn-room-forfeit-btn');
  if (!hud || !txt) return;

  if (!room || !room.isTournamentRoom) {
    hud.hidden = true;
    activeTournamentForfeitCb = null;
    if (btn) btn.hidden = true;
    return;
  }

  let label = 'Match Turnamen';
  if (room.isPaused) {
    label = 'Turnamen dijeda sementara oleh Panitia';
  } else if (room.isSealed) {
    label = 'Pertandingan selesai - hasil tercatat di bagan';
  } else if (Number(room.prepRemainingSecs) > 0) {
    label = `Jeda persiapan: mulai dalam ${room.prepRemainingSecs} dtk`;
  } else if (Number(room.interGameRemainingSecs) > 0) {
    label = `Game #${room.gameNumber || 2} mulai dalam ${room.interGameRemainingSecs} dtk`;
  } else if (room.isSpectator) {
    label = 'Mode Penonton (Read-Only)';
  } else if (room.matchFormat === 'bo3') {
    label = `Match Bo3 • Game #${room.gameNumber || 1}`;
  }

  txt.textContent = label;
  hud.hidden = false;

  if (btn) {
    activeTournamentForfeitCb = !room.isSpectator && !room.isSealed ? onForfeit : null;
    btn.hidden = !activeTournamentForfeitCb;
    if (!btn.dataset.boundTournamentForfeit) {
      btn.dataset.boundTournamentForfeit = '1';
      btn.addEventListener('click', () => {
        if (typeof activeTournamentForfeitCb !== 'function') return;
        if (!window.confirm('Yakin mundur dari match turnamen ini? Lawan akan langsung dinyatakan menang.')) return;
        activeTournamentForfeitCb();
      });
    }
  }
}

export function makeActionId(prefix = 'act') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export class BoardOnlineClientBase {
  constructor({
    gameId,
    apiPrefix,
    storageKey,
    onRoomState,
    onConnectionChange,
    onError,
    onChat,
    onVoice,
    onEmote,
    onKicked
  }) {
    this.gameId = gameId;
    this.apiPrefix = apiPrefix;
    this.storageKey = storageKey;
    this.onRoomState = onRoomState;
    this.onConnectionChange = onConnectionChange;
    this.onError = onError;
    this.onChat = onChat;
    this.onVoice = onVoice;
    this.onEmote = onEmote;
    this.onKicked = onKicked;

    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.eventSource = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.manualDisconnect = false;

    this.ws = null;
    this._wsBound = false;

    this._onWsState = (room) => {
      if (!room || (room.gameId && room.gameId !== this.gameId)) return;
      this._applyRoom(room);
    };
    this._onWsJoined = (payload) => {
      if (!payload || payload.gameId !== this.gameId) return;
      this.code = payload.code;
      this.playerId = payload.playerId;
      this.playerToken = payload.playerToken || this.playerToken;
      this.playerIndex = payload.playerIndex;
      this.isTournamentRoom = Boolean(payload.room?.isTournamentRoom);
      this.isSpectator = Boolean(payload.room?.isSpectator || payload.playerId === '__spectator__');
      if (!this.isSpectator) {
        this.saveSession();
        this._syncReconnectSession();
      }
      if (payload.room) this._applyRoom(payload.room);
    };
    this._onWsTakenOver = (payload) => {
      if (!this.code) return;
      this.disconnect();
      this.clearSession();
      this.onKicked?.(payload || { message: 'Sesi pertandingan diambil alih dari tab/perangkat lain.' });
    };
    this._onWsTournamentFinalized = () => {
      syncTournamentRoomHud({ isTournamentRoom: true, isSealed: true });
    };
    this._onWsChat = (payload) => {
      if (this.code) this.onChat?.(payload);
    };
    this._onWsVoice = (payload) => {
      if (this.code) this.onVoice?.(payload);
    };
    this._onWsEmote = (payload) => {
      if (this.code) this.onEmote?.(payload);
    };
    this._onWsConn = (status) => {
      if (this.code) this.onConnectionChange?.(status);
    };
    this._onWsKicked = (payload) => {
      if (!this.code) return;
      this.disconnect();
      this.clearSession();
      this.onKicked?.(payload || { message: 'Anda telah dikeluarkan dari room oleh Host.' });
    };
    this._onWsError = (payload) => {
      if (!this.code) return;
      if (
        payload?.code === 'ROOM_NOT_FOUND' ||
        payload?.code === 'UNAUTHORIZED' ||
        payload?.code === 'FORBIDDEN'
      ) {
        this.onError?.(payload.message || 'Koneksi room terputus.');
        this.disconnect();
        this.clearSession();
      }
    };
  }

  async _useWs() {
    return (await detectBackendTransport()) === 'ws';
  }

  _bindWsListeners() {
    if (!this.ws) this.ws = getSharedSocket();
    if (this._wsBound) return;
    this._wsBound = true;
    this.ws.on('RoomState', this._onWsState);
    this.ws.on('RoomJoined', this._onWsJoined);
    this.ws.on('ChatMessage', this._onWsChat);
    this.ws.on('VoiceSignal', this._onWsVoice);
    this.ws.on('EmoteCast', this._onWsEmote);
    this.ws.on('Kicked', this._onWsKicked);
    this.ws.on('SessionTakenOver', this._onWsTakenOver);
    this.ws.on('TournamentMatchFinalized', this._onWsTournamentFinalized);
    this.ws.on('connection', this._onWsConn);
    this.ws.on('Error', this._onWsError);
  }

  _unbindWsListeners() {
    if (!this.ws || !this._wsBound) return;
    this._wsBound = false;
    this.ws.off('RoomState', this._onWsState);
    this.ws.off('RoomJoined', this._onWsJoined);
    this.ws.off('ChatMessage', this._onWsChat);
    this.ws.off('VoiceSignal', this._onWsVoice);
    this.ws.off('EmoteCast', this._onWsEmote);
    this.ws.off('Kicked', this._onWsKicked);
    this.ws.off('SessionTakenOver', this._onWsTakenOver);
    this.ws.off('TournamentMatchFinalized', this._onWsTournamentFinalized);
    this.ws.off('connection', this._onWsConn);
    this.ws.off('Error', this._onWsError);
  }

  _syncReconnectSession() {
    if (!this.ws || !this.code || !this.playerId || !this.playerToken) return;
    this.ws.setReconnectSession(
      {
        code: this.code,
        playerId: this.playerId,
        playerToken: this.playerToken,
        expectedGameId: this.gameId
      },
      () => this.clearSession()
    );
  }

  saveSession() {
    if (!this.code || !this.playerId || !this.playerToken) return;
    try {
      sessionStorage.setItem(
        this.storageKey,
        JSON.stringify({
          gameId: this.gameId,
          code: this.code,
          playerId: this.playerId,
          playerToken: this.playerToken,
          playerIndex: this.playerIndex
        })
      );
    } catch {
      // Ignore
    }
  }

  loadSession() {
    try {
      const raw = sessionStorage.getItem(this.storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  clearSession() {
    try {
      sessionStorage.removeItem(this.storageKey);
    } catch {
      // Ignore
    }
  }

  async _request(url, { method = 'GET', body = null, useToken = true } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (useToken && this.playerToken) {
      headers['X-Player-Token'] = this.playerToken;
    }
    let response;
    let data;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      data = await response.json().catch((error) => {
        if (controller.signal.aborted) throw error;
        return {};
      });
    } catch {
      if (controller.signal.aborted) {
        throw new Error('Server terlalu lama merespons. Periksa koneksi lalu coba lagi.');
      }
      throw new Error('Tidak dapat terhubung ke server. Periksa koneksi Anda.');
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) {
      const err = new Error(data.error || `Permintaan gagal (${response.status}).`);
      err.statusCode = response.status;
      err.code = data.code;
      throw err;
    }
    return data;
  }

  _applyRoom(room) {
    if (!room) return;
    const normalized =
      typeof room.isHost !== 'boolean' && this.playerId && room.hostPlayerId
        ? { ...room, isHost: room.hostPlayerId === this.playerId }
        : room;
    if (typeof normalized.viewerIndex === 'number' && normalized.viewerIndex >= 0) {
      this.playerIndex = normalized.viewerIndex;
    }
    syncTournamentRoomHud(normalized, () => this.forfeitTournamentMatch());
    this.onRoomState?.(normalized, this.playerIndex);
  }

  async joinTournamentRoom({ code, ticket, takeOver = false }) {
    const clean = String(code || '').trim().toUpperCase();
    this.manualDisconnect = false;
    this._bindWsListeners();
    const { payload } = await this.ws.request(
      'JoinTournamentRoom',
      { code: clean, ticket, takeOver },
      'RoomJoined'
    );
    this.onConnectionChange?.('connected');
    return payload.room;
  }

  async spectateTournamentRoom({ code }) {
    const clean = String(code || '').trim().toUpperCase();
    this.manualDisconnect = false;
    this._bindWsListeners();
    const { payload } = await this.ws.request(
      'SpectateTournamentRoom',
      { code: clean },
      'RoomJoined'
    );
    this.onConnectionChange?.('connected');
    return payload.room;
  }

  async forfeitTournamentMatch() {
    if (!this.code) return;
    if (await this._useWs()) {
      this.ws?.emit('TournamentForfeitMatch');
    } else {
      await forfeitHttpTournamentRoom(this.code, this.playerId, this.playerToken)
        .catch((err) => this.onError?.(err.message));
    }
  }

  async fetchRoomInfo(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('GetRoomInfo', { code: clean }, 'RoomInfo');
      return payload?.info || null;
    }
    const data = await this._request(`${this.apiPrefix}/${encodeURIComponent(clean)}/info`, { useToken: false });
    return data.info || null;
  }

  async listRooms() {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('ListRooms', { game: this.gameId }, 'RoomList');
      return Array.isArray(payload?.rooms) ? payload.rooms : [];
    }
    const data = await this._request(this.apiPrefix, { useToken: false });
    return Array.isArray(data?.rooms) ? data.rooms : [];
  }

  async createRoom({ hostName, maxPlayers = 2, visibility = 'public', config = {} }) {
    this.manualDisconnect = false;
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'CreateRoom',
        {
          game: this.gameId,
          playerName: hostName,
          visibility,
          maxPlayers,
          config
        },
        'RoomJoined'
      );
      this.onConnectionChange?.('connected');
      return payload.room;
    }

    const data = await this._request(this.apiPrefix, {
      method: 'POST',
      body: { hostName, maxPlayers, visibility, config },
      useToken: false
    });
    this.code = data.code;
    this.playerId = data.playerId;
    this.playerToken = data.playerToken;
    this.playerIndex = data.playerIndex;
    this.saveSession();
    await this.connectEvents();
    this._applyRoom(data.room);
    return data.room;
  }

  async joinRoom({ code, guestName, playerId = null, playerToken = null, viaDirectory = false }) {
    const clean = String(code || '').trim().toUpperCase();
    this.manualDisconnect = false;
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'JoinRoom',
        {
          code: clean,
          guestName,
          playerId,
          playerToken: playerToken || this.playerToken || undefined,
          expectedGameId: this.gameId,
          viaDirectory
        },
        'RoomJoined'
      );
      this.onConnectionChange?.('connected');
      return payload.room;
    }

    const data = await this._request(`${this.apiPrefix}/${encodeURIComponent(clean)}/join`, {
      method: 'POST',
      body: {
        guestName,
        playerId,
        playerToken: playerToken || this.playerToken || undefined,
        expectedGameId: this.gameId,
        viaDirectory
      },
      useToken: Boolean(playerToken || this.playerToken)
    });
    this.code = data.code;
    this.playerId = data.playerId;
    this.playerToken = data.playerToken;
    this.playerIndex = data.playerIndex;
    this.saveSession();
    await this.connectEvents();
    this._applyRoom(data.room);
    return data.room;
  }

  async requestJoin({ code, guestName }) {
    const clean = String(code || '').trim().toUpperCase();
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'RequestJoin',
        { code: clean, guestName, expectedGameId: this.gameId },
        'JoinRequestCreated'
      );
      return payload;
    }
    return this._request(`${this.apiPrefix}/${encodeURIComponent(clean)}/request-join`, {
      method: 'POST',
      body: { guestName, expectedGameId: this.gameId },
      useToken: false
    });
  }

  async checkJoinRequest({ code, requestId, requestToken }) {
    const clean = String(code || '').trim().toUpperCase();
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'CheckJoinRequest',
        { code: clean, requestId, requestToken },
        'JoinRequestStatus'
      );
      if (payload?.status === 'approved' && payload.room) {
        await this.joinRoom({
          code: payload.code || clean,
          playerId: payload.playerId,
          playerToken: payload.playerToken
        });
      }
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(clean)}/request-status`, {
      method: 'POST',
      body: { requestId, requestToken },
      useToken: false
    });
    if (res?.status === 'approved' && res.room) {
      this.code = res.code;
      this.playerId = res.playerId;
      this.playerToken = res.playerToken;
      this.playerIndex = res.playerIndex;
      this.saveSession();
      await this.connectEvents();
    }
    return res;
  }

  async cancelJoinRequest({ code, requestId, requestToken }) {
    const clean = String(code || '').trim().toUpperCase();
    if (await this._useWs()) {
      this._bindWsListeners();
      this.ws.emit('CancelJoinRequest', { code: clean, requestId, requestToken });
      return { ok: true };
    }
    return this._request(`${this.apiPrefix}/${encodeURIComponent(clean)}/cancel-request`, {
      method: 'POST',
      body: { requestId, requestToken },
      useToken: false
    });
  }

  async respondJoinRequest(requestId, accept) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('RespondJoinRequest', { requestId, accept }, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/respond-request`, {
      method: 'POST',
      body: { playerId: this.playerId, requestId, accept }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async updateConfig(payloadObj = {}) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { maxPlayers, visibility, ...rest } = payloadObj;
      const { payload } = await this.ws.request(
        'UpdateConfig',
        { maxPlayers, visibility, config: rest.config || rest },
        'RoomState'
      );
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/config`, {
      method: 'POST',
      body: { playerId: this.playerId, ...payloadObj }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async setReady(ready) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('SetReady', { ready }, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/ready`, {
      method: 'POST',
      body: { playerId: this.playerId, ready }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async kickPlayer(targetPlayerId) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('KickPlayer', { targetPlayerId }, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/kick`, {
      method: 'POST',
      body: { playerId: this.playerId, targetPlayerId }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async startGame(config = {}) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('StartGame', { config }, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/start`, {
      method: 'POST',
      body: { playerId: this.playerId, config }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async sendChat(message) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('SendChat', { message }, 'ChatMessage');
      return { ok: true, message: payload };
    }
    return this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/chat`, {
      method: 'POST',
      body: { playerId: this.playerId, message }
    });
  }

  async sendEmote(emoteId) {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) return { ok: this.ws.emit('SendEmote', { emoteId }) };
    return this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/emote`, {
      method: 'POST', body: { playerId: this.playerId, emoteId }
    });
  }

  async sendVoiceSignal({ kind, toPeer = null, data = null } = {}) {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      this._bindWsListeners();
      return { ok: this.ws.emit('VoiceSignal', { kind, toPeer, data }) };
    }
    return this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/voice`, {
      method: 'POST',
      body: { playerId: this.playerId, kind, toPeer, data }
    });
  }

  async surrender() {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('Surrender', undefined, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/surrender`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async returnToLobby() {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('ReturnToLobby', undefined, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/return-to-lobby`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async connectEvents() {
    if (await this._useWs()) {
      this._bindWsListeners();
      this._syncReconnectSession();
      this.onConnectionChange?.(this.ws.isOpen() ? 'connected' : 'connecting');
      return;
    }
    if (!this.code || !this.playerId || !this.playerToken) return;
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.onConnectionChange?.('connecting');
    const { ticket } = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/sse-ticket`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    const es = new EventSource(
      `${this.apiPrefix}/${encodeURIComponent(this.code)}/events?ticket=${encodeURIComponent(ticket)}`
    );
    this.eventSource = es;

    es.addEventListener('state', (ev) => {
      try {
        this.reconnectAttempts = 0;
        this.onConnectionChange?.('connected');
        this._applyRoom(JSON.parse(ev.data));
      } catch {
        // Ignore
      }
    });
    es.addEventListener('chat', (ev) => {
      try {
        this.onChat?.(JSON.parse(ev.data));
      } catch {
        // Ignore
      }
    });
    es.addEventListener('voice', (ev) => {
      try {
        this.onVoice?.(JSON.parse(ev.data));
      } catch {
        // Ignore
      }
    });
    es.addEventListener('emote', (ev) => {
      try { this.onEmote?.(JSON.parse(ev.data)); } catch { /* Ignore malformed events. */ }
    });
    es.addEventListener('kicked', (ev) => {
      let data = {};
      try {
        data = JSON.parse(ev.data);
      } catch {
        // Ignore
      }
      this.disconnect();
      this.clearSession();
      this.onKicked?.(data);
    });
    es.onerror = () => {
      if (this.manualDisconnect) return;
      es.close();
      if (this.eventSource === es) this.eventSource = null;
      this._scheduleEventReconnect();
    };
  }

  _scheduleEventReconnect() {
    if (this.manualDisconnect || !this.code) return;
    this.onConnectionChange?.('reconnecting');
    const delay = Math.min(8000, 900 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect || !this.code) return;
      this.connectEvents().catch((error) => {
        if (this.manualDisconnect || !this.code) return;
        if ([401, 403, 404].includes(error.statusCode)) {
          this.disconnect();
          this.clearSession();
          this.onError?.(error.message);
          return;
        }
        // A failed ticket request does not generate another EventSource error.
        this._scheduleEventReconnect();
      });
    }, delay);
  }

  async leaveRoom() {
    this.manualDisconnect = true;
    if (await this._useWs()) {
      if (this.ws && this.ws.isOpen() && this.code && this.playerId) {
        this.ws.emit('LeaveRoom');
      }
      this.disconnect();
      this.clearSession();
      return;
    }
    if (this.code && this.playerId && this.playerToken) {
      await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/leave`, {
        method: 'POST',
        body: { playerId: this.playerId }
      }).catch(() => {});
    }
    this.disconnect();
    this.clearSession();
  }

  disconnect() {
    this.manualDisconnect = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    if (this.ws) {
      this.ws.clearReconnectSession();
      this._unbindWsListeners();
    }
    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.isTournamentRoom = false;
    this.isSpectator = false;
    syncTournamentRoomHud(null);
    this.onConnectionChange?.('idle');
  }
}
