import { detectBackendTransport, getSharedSocket } from '../../js/core/wsClient.js';
import { syncTournamentRoomHud } from '../shared/boardOnlineBase.js?v=52';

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
  constructor({ onRoomState, onConnectionChange, onError, onChat, onVoice } = {}) {
    this.onRoomState = onRoomState;
    this.onConnectionChange = onConnectionChange;
    this.onError = onError;
    this.onChat = onChat;
    this.onVoice = onVoice;

    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.eventSource = null;

    this.ws = null;
    this._wsBound = false;
    this._onWsState = (room) => {
      if (!room || (room.gameId && room.gameId !== MEJA_MEMORI_GAME_ID)) return;
      if (typeof room.yourIndex === 'number' && room.yourIndex >= 0) {
        if (this.playerIndex !== room.yourIndex) {
          this.playerIndex = room.yourIndex;
          this.saveSession();
        }
      }
      syncTournamentRoomHud(room, () => this.forfeitTournamentMatch());
      this.onRoomState?.(room, this.playerIndex);
    };
    this._onWsJoined = (payload) => {
      if (!payload || payload.gameId !== MEJA_MEMORI_GAME_ID) return;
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
      if (payload.room) {
        this._onWsState(payload.room);
      }
    };
    this._onWsTakenOver = (payload) => {
      if (!this.code) return;
      this.disconnect();
      this.clearSession();
      this.onError?.(payload?.message || 'Sesi pertandingan diambil alih dari tab/perangkat lain.');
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
    this._onWsConn = (status) => {
      if (this.code) this.onConnectionChange?.(status);
    };
    this._onWsError = (payload) => {
      if (!this.code) return;
      if (payload?.code === 'ROOM_NOT_FOUND' || payload?.code === 'UNAUTHORIZED' || payload?.code === 'FORBIDDEN') {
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
    this.ws.off('SessionTakenOver', this._onWsTakenOver);
    this.ws.off('TournamentMatchFinalized', this._onWsTournamentFinalized);
    this.ws.off('connection', this._onWsConn);
    this.ws.off('Error', this._onWsError);
  }

  _syncReconnectSession() {
    if (!this.ws || !this.code || !this.playerId) return;
    this.ws.setReconnectSession(
      {
        code: this.code,
        playerId: this.playerId,
        playerToken: this.playerToken,
        expectedGameId: MEJA_MEMORI_GAME_ID
      },
      () => this.clearSession()
    );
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
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'CreateRoom',
        {
          game: MEJA_MEMORI_GAME_ID,
          playerName: hostName,
          visibility,
          maxPlayers,
          config: { cardCount, peekSeconds, turnSeconds, skillsEnabled }
        },
        'RoomJoined'
      );
      this.onConnectionChange?.('connected');
      return payload.room;
    }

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
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('GetRoomInfo', { code: cleanCode }, 'RoomInfo');
      return payload.info;
    }

    const data = await apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/info`, {
      method: 'GET'
    });
    return data.info;
  }

  async joinRoom({ code, guestName, playerId, playerToken = null, expectedGameId = MEJA_MEMORI_GAME_ID, viaDirectory = false }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw new Error('Masukkan kode room terlebih dahulu.');
    }

    if (await this._useWs()) {
      this._bindWsListeners();
      const saved = this.loadSession();
      const tokenToSend =
        playerToken ||
        this.playerToken ||
        (saved && saved.code === cleanCode && saved.playerId === playerId ? saved.playerToken : undefined);
      const { payload } = await this.ws.request(
        'JoinRoom',
        {
          code: cleanCode,
          guestName,
          playerId,
          playerToken: tokenToSend,
          expectedGameId,
          viaDirectory
        },
        'RoomJoined'
      );
      this.onConnectionChange?.('connected');
      return payload.room;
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
    if (await this._useWs()) {
      const { payload } = await this.ws.request(
        'UpdateConfig',
        {
          maxPlayers,
          visibility,
          config: { cardCount, peekSeconds, turnSeconds, skillsEnabled }
        },
        'RoomState'
      );
      return payload;
    }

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
    if (await this._useWs()) {
      const { payload } = await this.ws.request('SetReady', { ready }, 'RoomState');
      return payload;
    }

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
    if (await this._useWs()) {
      const { payload } = await this.ws.request(
        'StartGame',
        { config: { cardCount, peekSeconds, turnSeconds, skillsEnabled } },
        'RoomState'
      );
      return payload;
    }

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
    if (await this._useWs()) {
      const { payload } = await this.ws.request('FlipCard', { cardIndex }, 'RoomState');
      return payload;
    }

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
    if (await this._useWs()) {
      const { payload } = await this.ws.request('UseSkill', { skillId }, 'RoomState');
      return payload;
    }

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
    if (await this._useWs()) {
      const { payload } = await this.ws.request('Surrender', undefined, 'RoomState');
      return payload;
    }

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
    if (await this._useWs()) {
      const { payload } = await this.ws.request('SendChat', { message }, 'ChatMessage');
      return { ok: true, message: payload };
    }

    return apiJson(`/api/rooms/${encodeURIComponent(this.code)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId, message })
    });
  }

  async sendVoiceSignal({ kind, toPeer = null, data = null } = {}) {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      this._bindWsListeners();
      this.ws.emit('VoiceSignal', { kind, toPeer, data });
      return { ok: true };
    }
    return apiJson(`/api/rooms/${encodeURIComponent(this.code)}/voice`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId, kind, toPeer, data })
    });
  }

  async returnToLobby() {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      const { payload } = await this.ws.request('ReturnToLobby', undefined, 'RoomState');
      return payload;
    }
    const data = await apiJson(`/api/rooms/${encodeURIComponent(this.code)}/return-to-lobby`, {
      method: 'POST',
      body: JSON.stringify({ playerId: this.playerId })
    });
    if (data.room) {
      this.onRoomState?.(data.room, this.playerIndex);
    }
    return data.room;
  }

  async leaveRoom() {
    const code = this.code;
    const playerId = this.playerId;
    if (await this._useWs()) {
      if (this.ws && this.ws.isOpen() && code && playerId) {
        this.ws.emit('LeaveRoom');
      }
      this.disconnect();
      this.clearSession();
      return;
    }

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

    es.addEventListener('voice', (event) => {
      try {
        const payload = JSON.parse(event.data);
        this.onVoice?.(payload);
      } catch {
        // Ignore malformed voice payload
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
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'ListRooms',
        { game: MEJA_MEMORI_GAME_ID },
        'RoomList'
      );
      return Array.isArray(payload?.rooms) ? payload.rooms : [];
    }

    const data = await apiJson('/api/rooms', { method: 'GET' });
    return Array.isArray(data?.rooms) ? data.rooms : [];
  }

  async requestJoin({ code, guestName, expectedGameId = MEJA_MEMORI_GAME_ID }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'RequestJoin',
        { code: cleanCode, guestName, expectedGameId },
        'JoinRequestCreated'
      );
      return payload;
    }

    return apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/request-join`, {
      method: 'POST',
      body: JSON.stringify({ guestName, expectedGameId })
    });
  }

  async getJoinRequestStatus({ code, requestId, requestToken }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'CheckJoinRequest',
        { code: cleanCode, requestId, requestToken },
        'JoinRequestStatus'
      );
      return payload;
    }

    return apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/request-status`, {
      method: 'POST',
      body: JSON.stringify({ requestId, requestToken })
    });
  }

  async cancelJoinRequest({ code, requestId, requestToken }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (await this._useWs()) {
      this._bindWsListeners();
      await this.ws.connect();
      this.ws.emit('CancelJoinRequest', { code: cleanCode, requestId, requestToken });
      return { ok: true };
    }

    return apiJson(`/api/rooms/${encodeURIComponent(cleanCode)}/cancel-request`, {
      method: 'POST',
      body: JSON.stringify({ requestId, requestToken })
    });
  }

  async respondJoinRequest({ requestId, accept }) {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      const { payload } = await this.ws.request(
        'RespondJoinRequest',
        { requestId, accept: Boolean(accept) },
        'RoomState'
      );
      return payload;
    }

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

  applyApprovedJoin({ code, playerId, playerToken = null, playerIndex, room }) {
    this.code = String(code || room?.code || '').trim().toUpperCase();
    this.playerId = playerId;
    this.playerToken = playerToken || this.playerToken;
    this.playerIndex = playerIndex;
    this.saveSession();

    detectBackendTransport().then((t) => {
      if (t === 'ws') {
        this._bindWsListeners();
        this._syncReconnectSession();
        if (this.playerToken) {
          this.ws
            .request(
              'JoinRoom',
              {
                code: this.code,
                playerId: this.playerId,
                playerToken: this.playerToken,
                expectedGameId: MEJA_MEMORI_GAME_ID
              },
              'RoomJoined'
            )
            .catch(() => {});
        }
      } else {
        this.connectEvents();
      }
    });

    this.onRoomState?.(room, this.playerIndex);
    return room;
  }

  closeStream() {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  async joinTournamentRoom({ code, ticket, takeOver = false }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    this._bindWsListeners();
    const { payload } = await this.ws.request(
      'JoinTournamentRoom',
      { code: cleanCode, ticket, takeOver },
      'RoomJoined'
    );
    this.onConnectionChange?.('connected');
    return payload.room;
  }

  async spectateTournamentRoom({ code }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    this._bindWsListeners();
    const { payload } = await this.ws.request(
      'SpectateTournamentRoom',
      { code: cleanCode },
      'RoomJoined'
    );
    this.onConnectionChange?.('connected');
    return payload.room;
  }

  forfeitTournamentMatch() {
    if (!this.ws || !this.ws.isOpen() || !this.code) return;
    this.ws.emit('TournamentForfeitMatch');
  }

  disconnect() {
    this.closeStream();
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
