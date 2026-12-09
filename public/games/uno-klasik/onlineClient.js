import { detectBackendTransport, getSharedSocket } from '../../js/core/wsClient.js';
import { forfeitHttpTournamentRoom, syncTournamentRoomHud } from '../shared/boardOnlineBase.js?v=54';

const UNO_SESSION_STORAGE_KEY = 'uno-klasik-online-session';
export const UNO_Klasik_GAME_ID = 'uno-klasik';

export class UnoOnlineClient {
  constructor({ onRoomState, onConnectionChange, onError, onEmote, onChat, onVoice, onKicked } = {}) {
    this.onRoomState = onRoomState;
    this.onConnectionChange = onConnectionChange;
    this.onError = onError;
    this.onEmote = onEmote;
    this.onChat = onChat;
    this.onVoice = onVoice;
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

    this.ws = null;
    this._wsBound = false;
    this._onWsState = (room) => {
      if (!room || (room.gameId && room.gameId !== UNO_Klasik_GAME_ID)) return;
      this._applyRoom(room);
    };
    this._onWsJoined = (payload) => {
      if (!payload || payload.gameId !== UNO_Klasik_GAME_ID) return;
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
        this._applyRoom(payload.room);
      }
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
    this._onWsEmote = (payload) => {
      if (this.code) this.onEmote?.(payload);
    };
    this._onWsChat = (payload) => {
      if (this.code) this.onChat?.(payload);
    };
    this._onWsVoice = (payload) => {
      if (this.code) this.onVoice?.(payload);
    };
    this._onWsKicked = (payload) => {
      if (!this.code) return;
      this.disconnect();
      this.clearSession();
      this.onKicked?.(payload || { message: 'Anda telah dikeluarkan dari room oleh Host.' });
    };
    this._onWsConn = (status) => {
      if (this.code) this.onConnectionChange?.(status);
    };
    this._onWsError = (payload) => {
      if (!this.code) return;
      if (payload?.code === 'ROOM_NOT_FOUND' || payload?.code === 'UNAUTHORIZED' || payload?.code === 'FORBIDDEN') {
        this.onError?.(payload.message || 'Koneksi room UNO terputus.');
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
    this.ws.on('EmoteCast', this._onWsEmote);
    this.ws.on('ChatMessage', this._onWsChat);
    this.ws.on('VoiceSignal', this._onWsVoice);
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
    this.ws.off('EmoteCast', this._onWsEmote);
    this.ws.off('ChatMessage', this._onWsChat);
    this.ws.off('VoiceSignal', this._onWsVoice);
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
        expectedGameId: UNO_Klasik_GAME_ID
      },
      () => this.clearSession()
    );
  }

  async _wsVersionedRequest(type, payload) {
    try {
      const { payload: room } = await this.ws.request(type, payload, 'RoomState');
      return room;
    } catch (err) {
      if (err?.code === 'VERSION_CONFLICT') {
        // Re-sync silently using current session state via JoinRoom
        if (this.code && this.playerId && this.playerToken) {
          this.ws.emit('JoinRoom', {
            code: this.code,
            playerId: this.playerId,
            playerToken: this.playerToken,
            expectedGameId: UNO_Klasik_GAME_ID
          });
        }
        return null;
      }
      throw err;
    }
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
    syncTournamentRoomHud(room, () => this.forfeitTournamentMatch());
    this.onRoomState?.(room, this.playerIndex);
  }

  async joinTournamentRoom({ code, ticket, takeOver = false }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    this._bindWsListeners();
    this.manualDisconnect = false;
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
    this.manualDisconnect = false;
    const { payload } = await this.ws.request(
      'SpectateTournamentRoom',
      { code: cleanCode },
      'RoomJoined'
    );
    this.onConnectionChange?.('connected');
    return payload.room;
  }

  forfeitTournamentMatch() {
    if (!this.code || !this.playerId || !this.playerToken) return;
    if (this.ws?.isOpen()) {
      this.ws.emit('TournamentForfeitMatch');
      return;
    }
    return forfeitHttpTournamentRoom(this.code, this.playerId, this.playerToken)
      .catch((err) => this.onError?.(err.message));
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
    enableJumpIn = false,
    manualSevenSwap = false,
    plusCardScale = 100,
    pointTarget,
    drawMode,
    stackingRule,
    openingCardRule,
    unoPenalty,
    maxStackPenalty,
    fillWithBots = false,
    visibility = 'public'
  }) {
    if (await this._useWs()) {
      this._bindWsListeners();
      this.manualDisconnect = false;
      const { payload } = await this.ws.request(
        'CreateRoom',
        {
          game: UNO_Klasik_GAME_ID,
          playerName: hostName,
          visibility,
          maxPlayers,
          config: {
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
            enableJumpIn,
            manualSevenSwap,
            plusCardScale,
            pointTarget,
            drawMode,
            stackingRule,
            openingCardRule,
            unoPenalty,
            maxStackPenalty,
            fillWithBots
          }
        },
        'RoomJoined'
      );
      this.onConnectionChange?.('connected');
      return payload.room;
    }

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
        enableJumpIn,
        manualSevenSwap,
        plusCardScale,
        pointTarget,
        drawMode,
        stackingRule,
        openingCardRule,
        unoPenalty,
        maxStackPenalty,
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
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('GetRoomInfo', { code: cleanCode }, 'RoomInfo');
      return payload.info;
    }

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
    if (await this._useWs()) {
      this._bindWsListeners();
      this.manualDisconnect = false;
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
    if (await this._useWs()) {
      const { payload } = await this.ws.request(
        'JoinRoom',
        {
          code: this.code,
          playerId: this.playerId,
          playerToken: this.playerToken,
          expectedGameId: UNO_Klasik_GAME_ID
        },
        'RoomJoined'
      );
      return payload.room;
    }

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
    if (await this._useWs()) {
      this._bindWsListeners();
      await this.ws.connect();
      return;
    }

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

    es.addEventListener('voice', (e) => {
      try {
        const payload = JSON.parse(e.data);
        this.onVoice?.(payload);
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
    enableJumpIn,
    manualSevenSwap,
    plusCardScale,
    pointTarget,
    drawMode,
    stackingRule,
    openingCardRule,
    unoPenalty,
    maxStackPenalty,
    fillWithBots,
    visibility
  }) {
    if (await this._useWs()) {
      const { payload } = await this.ws.request(
        'UpdateConfig',
        {
          maxPlayers,
          visibility,
          config: {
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
            enableJumpIn,
            manualSevenSwap,
            plusCardScale,
            pointTarget,
            drawMode,
            stackingRule,
            openingCardRule,
            unoPenalty,
            maxStackPenalty,
            fillWithBots
          }
        },
        'RoomState'
      );
      return payload;
    }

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
        enableJumpIn,
        manualSevenSwap,
        plusCardScale,
        pointTarget,
        drawMode,
        stackingRule,
        openingCardRule,
        unoPenalty,
        maxStackPenalty,
        fillWithBots,
        visibility
      }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async setReady(ready) {
    if (await this._useWs()) {
      const { payload } = await this.ws.request('SetReady', { ready }, 'RoomState');
      return payload;
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/ready`, {
      method: 'POST',
      body: { playerId: this.playerId, ready }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async kickPlayer(targetPlayerId) {
    if (await this._useWs()) {
      const { payload } = await this.ws.request('KickPlayer', { targetPlayerId }, 'RoomState');
      return payload;
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/kick`, {
      method: 'POST',
      body: { playerId: this.playerId, targetPlayerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async startGame() {
    if (await this._useWs()) {
      const { payload } = await this.ws.request('StartGame', { config: {} }, 'RoomState');
      return payload;
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/start`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async playCard(cardId, swapTargetId) {
    if (await this._useWs()) {
      return this._wsVersionedRequest('UnoPlayCard', {
        cardId,
        swapTargetId,
        expectedVersion: this.lastStateVersion
      });
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/play`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, cardId, swapTargetId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async chooseColor(color) {
    if (await this._useWs()) {
      return this._wsVersionedRequest('UnoChooseColor', {
        color,
        expectedVersion: this.lastStateVersion
      });
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/color`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, color, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async drawCard() {
    if (await this._useWs()) {
      return this._wsVersionedRequest('UnoDrawCard', {
        expectedVersion: this.lastStateVersion
      });
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/draw`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async resolveDrawn(decision, swapTargetId) {
    if (await this._useWs()) {
      return this._wsVersionedRequest('UnoResolveDrawn', {
        decision,
        swapTargetId,
        expectedVersion: this.lastStateVersion
      });
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/drawn-action`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, decision, swapTargetId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async respondChallenge(action, cardId = null) {
    if (await this._useWs()) {
      return this._wsVersionedRequest('UnoRespondChallenge', {
        action,
        cardId,
        expectedVersion: this.lastStateVersion
      });
    }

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
    if (await this._useWs()) {
      await this.ws.connect();
      this.ws.emit('UnoCallUno');
      return null;
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/uno`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async catchUno(targetId = null) {
    if (await this._useWs()) {
      const { payload } = await this.ws.request('UnoCatchUno', { targetId }, 'RoomState');
      return payload;
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/catch`, {
      method: 'POST',
      body: { playerId: this.playerId, targetId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async nextRound() {
    if (await this._useWs()) {
      return this._wsVersionedRequest('UnoNextRound', {
        expectedVersion: this.lastStateVersion
      });
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/next-round`, {
      method: 'POST',
      retryResyncOn409: true,
      body: { playerId: this.playerId, expectedVersion: this.lastStateVersion }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async rematch() {
    if (await this._useWs()) {
      return this._wsVersionedRequest('UnoRematch', {
        expectedVersion: this.lastStateVersion
      });
    }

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
    if (await this._useWs()) {
      await this.ws.connect();
      return { ok: this.ws.emit('SendEmote', { emoteId }) };
    }

    return this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/emote`, {
      method: 'POST',
      body: { playerId: this.playerId, emoteId }
    });
  }

  async sendChat(message) {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      const { payload } = await this.ws.request('SendChat', { message }, 'ChatMessage');
      return { ok: true, message: payload };
    }

    return this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/chat`, {
      method: 'POST',
      body: { playerId: this.playerId, message }
    });
  }

  async sendVoiceSignal({ kind, toPeer = null, data = null } = {}) {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      this._bindWsListeners();
      return { ok: this.ws.emit('VoiceSignal', { kind, toPeer, data }) };
    }
    return this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/voice`, {
      method: 'POST',
      body: { playerId: this.playerId, kind, toPeer, data }
    });
  }

  async surrender() {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      const { payload } = await this.ws.request('Surrender', undefined, 'RoomState');
      return payload;
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/surrender`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async returnToLobby() {
    if (!this.code || !this.playerId) return null;
    if (await this._useWs()) {
      const { payload } = await this.ws.request('ReturnToLobby', undefined, 'RoomState');
      return payload;
    }

    const data = await this._request(`/api/uno/rooms/${encodeURIComponent(this.code)}/return-to-lobby`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    if (data.room) this._applyRoom(data.room);
    return data.room;
  }

  async listRooms() {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'ListRooms',
        { game: UNO_Klasik_GAME_ID },
        'RoomList'
      );
      return Array.isArray(payload?.rooms) ? payload.rooms : [];
    }

    const data = await this._request('/api/uno/rooms', {
      method: 'GET',
      useToken: false
    });
    return Array.isArray(data?.rooms) ? data.rooms : [];
  }

  async requestJoin({ code, guestName, expectedGameId = UNO_Klasik_GAME_ID }) {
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

    return this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/request-join`, {
      method: 'POST',
      useToken: false,
      body: { guestName, expectedGameId }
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

    return this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/request-status`, {
      method: 'POST',
      useToken: false,
      body: { requestId, requestToken }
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

    return this._request(`/api/uno/rooms/${encodeURIComponent(cleanCode)}/cancel-request`, {
      method: 'POST',
      useToken: false,
      body: { requestId, requestToken }
    });
  }

  async respondJoinRequest({ requestId, accept }) {
    if (await this._useWs()) {
      const { payload } = await this.ws.request(
        'RespondJoinRequest',
        { requestId, accept: Boolean(accept) },
        'RoomState'
      );
      return payload;
    }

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

    if (await this._useWs()) {
      this._bindWsListeners();
      this._syncReconnectSession();
      await this.ws.request(
        'JoinRoom',
        {
          code: this.code,
          playerId: this.playerId,
          playerToken: this.playerToken,
          expectedGameId: UNO_Klasik_GAME_ID
        },
        'RoomJoined'
      );
      return room;
    }

    await this.connectEvents();
    this._applyRoom(room);
    return room;
  }

  async leaveRoom() {
    const code = this.code;
    const playerId = this.playerId;
    const token = this.playerToken;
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
    if (this.ws) {
      this.ws.clearReconnectSession();
      this._unbindWsListeners();
    }
    this.code = null;
    this.playerId = null;
    this.playerToken = null;
    this.playerIndex = null;
    this.lastStateVersion = null;
    this.isTournamentRoom = false;
    this.isSpectator = false;
    syncTournamentRoomHud(null);
  }
}
