import { detectBackendTransport, getSharedSocket } from '../../js/core/wsClient.js';

const SEQ_SESSION_STORAGE_KEY = 'urut-kilat-online-session';
export const URUT_KILAT_GAME_ID = 'urut-kilat';

export class SequenceOnlineClient {
  constructor({ onRoomState, onConnectionChange, onError, onChat, onKicked } = {}) {
    this.onRoomState = onRoomState;
    this.onConnectionChange = onConnectionChange;
    this.onError = onError;
    this.onChat = onChat;
    this.onKicked = onKicked;

    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.ws = null;
    this._wsBound = false;

    this._onWsState = (room) => {
      if (!room || (room.gameId && room.gameId !== URUT_KILAT_GAME_ID)) return;
      if (typeof room.yourIndex === 'number' && room.yourIndex >= 0 && this.playerIndex !== room.yourIndex) {
        this.playerIndex = room.yourIndex;
        this.saveSession();
      }
      this.onRoomState?.(room, this.playerIndex);
    };
    this._onWsJoined = (payload) => {
      if (!payload || payload.gameId !== URUT_KILAT_GAME_ID) return;
      this.code = payload.code;
      this.playerId = payload.playerId;
      this.playerToken = payload.playerToken || this.playerToken;
      this.playerIndex = payload.playerIndex;
      this.saveSession();
      this._syncReconnectSession();
      if (payload.room) this._onWsState(payload.room);
    };
    this._onWsChat = (payload) => {
      if (this.code) this.onChat?.(payload);
    };
    this._onWsConn = (status) => {
      if (this.code) this.onConnectionChange?.(status);
    };
    this._onWsKicked = (payload) => {
      if (!this.code) return;
      this.disconnect();
      this.clearSession();
      this.onKicked?.(payload);
    };
    this._onWsError = (payload) => {
      if (!this.code) return;
      if (payload?.code === 'ROOM_NOT_FOUND' || payload?.code === 'UNAUTHORIZED' || payload?.code === 'FORBIDDEN') {
        this.onError?.(payload.message || 'Koneksi room Urut Kilat terputus.');
        this.disconnect();
        this.clearSession();
      }
    };
  }

  async isAvailable() {
    return (await detectBackendTransport()) === 'ws';
  }

  _bindWsListeners() {
    if (!this.ws) this.ws = getSharedSocket();
    if (this._wsBound) return;
    this._wsBound = true;
    this.ws.on('RoomState', this._onWsState);
    this.ws.on('RoomJoined', this._onWsJoined);
    this.ws.on('ChatMessage', this._onWsChat);
    this.ws.on('Kicked', this._onWsKicked);
    this.ws.on('connection', this._onWsConn);
    this.ws.on('Error', this._onWsError);
  }

  _unbindWsListeners() {
    if (!this.ws || !this._wsBound) return;
    this._wsBound = false;
    this.ws.off('RoomState', this._onWsState);
    this.ws.off('RoomJoined', this._onWsJoined);
    this.ws.off('ChatMessage', this._onWsChat);
    this.ws.off('Kicked', this._onWsKicked);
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
        expectedGameId: URUT_KILAT_GAME_ID
      },
      () => this.clearSession()
    );
  }

  saveSession() {
    if (!this.code || !this.playerId) return;
    try {
      sessionStorage.setItem(
        SEQ_SESSION_STORAGE_KEY,
        JSON.stringify({
          gameId: URUT_KILAT_GAME_ID,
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
      const raw = sessionStorage.getItem(SEQ_SESSION_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  clearSession() {
    try {
      sessionStorage.removeItem(SEQ_SESSION_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  async _requireWs() {
    if (!(await this.isAvailable())) {
      throw new Error('Mode Online Urut Kilat memerlukan server WebSocket Rust.');
    }
    this._bindWsListeners();
  }

  async createRoom({ hostName, tileCount = 6, speedMode = 'normal', maxPlayers = 2, visibility = 'public' }) {
    await this._requireWs();
    const { payload } = await this.ws.request(
      'CreateRoom',
      {
        game: URUT_KILAT_GAME_ID,
        playerName: hostName,
        visibility,
        maxPlayers,
        config: { tileCount, speedMode }
      },
      'RoomJoined'
    );
    this.onConnectionChange?.('connected');
    return payload.room;
  }

  async joinRoom({ code, guestName, playerId = null, playerToken = null, viaDirectory = false }) {
    await this._requireWs();
    const cleanCode = String(code || '').trim().toUpperCase();
    const { payload } = await this.ws.request(
      'JoinRoom',
      {
        code: cleanCode,
        guestName,
        playerId,
        playerToken: playerToken || this.playerToken || undefined,
        expectedGameId: URUT_KILAT_GAME_ID,
        viaDirectory
      },
      'RoomJoined'
    );
    this.onConnectionChange?.('connected');
    return payload.room;
  }

  async listRooms() {
    await this._requireWs();
    const { payload } = await this.ws.request('ListRooms', { game: URUT_KILAT_GAME_ID }, 'RoomList');
    return Array.isArray(payload?.rooms) ? payload.rooms : [];
  }

  async updateConfig({ maxPlayers, visibility, tileCount, speedMode } = {}) {
    await this._requireWs();
    const { payload } = await this.ws.request(
      'UpdateConfig',
      { maxPlayers, visibility, config: { tileCount, speedMode } },
      'RoomState'
    );
    return payload;
  }

  async startGame({ tileCount, speedMode } = {}) {
    await this._requireWs();
    const { payload } = await this.ws.request(
      'StartGame',
      { config: { tileCount, speedMode } },
      'RoomState'
    );
    return payload;
  }

  async pressTile(tileIndex) {
    await this._requireWs();
    const { payload } = await this.ws.request('SeqPressTile', { tileIndex }, 'RoomState');
    return payload;
  }

  async surrender() {
    await this._requireWs();
    const { payload } = await this.ws.request('Surrender', undefined, 'RoomState');
    return payload;
  }

  async sendChat(message) {
    await this._requireWs();
    const { payload } = await this.ws.request('SendChat', { message }, 'ChatMessage');
    return { ok: true, message: payload };
  }

  leaveRoom() {
    if (this.ws && this.ws.isOpen() && this.code && this.playerId) {
      this.ws.emit('LeaveRoom');
    }
    this.disconnect();
    this.clearSession();
  }

  disconnect() {
    if (this.ws) {
      this.ws.clearReconnectSession();
      this._unbindWsListeners();
    }
    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.onConnectionChange?.('idle');
  }
}
