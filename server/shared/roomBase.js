import crypto from 'node:crypto';
import {
  appendRoomChatMessage,
  clearPlayerChatCursor,
  ensureRoomChatState,
  markPlayerChatJoined,
  serializeRoomChat
} from './roomChat.js';
import { dispatchRoomVoiceSignal } from './roomVoice.js';
import { dispatchRoomEmote } from './roomEmote.js';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class BoardRoomError extends Error {
  constructor(message, statusCode = 400, code = 'ROOM_ERROR') {
    super(message);
    this.name = 'BoardRoomError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function createServerCryptoRng() {
  return () => crypto.randomInt(0, 0x100000000) / 0x100000000;
}

export function sanitizeName(name, fallback) {
  if (typeof name !== 'string') return fallback;
  const cleaned = name
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 24);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function normalizeCode(code) {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateId(prefix = 'p') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function generateSecretToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function timingSafeTokenEqual(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  if (!expected || !provided) return false;
  const bufA = Buffer.from(expected, 'utf-8');
  const bufB = Buffer.from(provided, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function normalizeRoomVisibility(val, fallback = 'public') {
  const clean = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return clean === 'private' ? 'private' : clean === 'public' ? 'public' : fallback;
}

export class BoardRoomManagerBase {
  constructor({
    gameId,
    gameName,
    minPlayers = 2,
    maxPlayersCap = 4,
    maxRooms = 1000,
    maxListenersPerRoom = 12,
    sseTicketTtlMs = 30_000,
    disconnectGraceMs = 45_000,
    rng = createServerCryptoRng()
  }) {
    this.gameId = gameId;
    this.gameName = gameName;
    this.minPlayers = minPlayers;
    this.maxPlayersCap = maxPlayersCap;
    this.maxRooms = maxRooms;
    this.maxListenersPerRoom = maxListenersPerRoom;
    this.sseTicketTtlMs = sseTicketTtlMs;
    this.disconnectGraceMs = disconnectGraceMs;
    this.rng = rng;

    this.rooms = new Map();
    this.sseTickets = new Map();
    this.timers = new Set();
  }

  _trackTimeout(fn, delayMs) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      const report = error => console.warn('Room timer failed:', { gameId: this.gameId, errorClass: error?.code || error?.name || 'Error' });
      try { Promise.resolve(fn()).catch(report); }
      catch (error) { report(error); }
    }, delayMs);
    t.unref?.();
    this.timers.add(t);
    return t;
  }

  _clearTimeout(t) {
    if (!t) return;
    clearTimeout(t);
    this.timers.delete(t);
  }

  _generateRoomCode() {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new BoardRoomError(`Gagal membuat kode room ${this.gameName}.`, 500, 'CODE_GEN_FAILED');
  }

  _getRoom(code) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) {
      throw new BoardRoomError(`Room ${this.gameName} tidak ditemukan.`, 404, 'ROOM_NOT_FOUND');
    }
    return room;
  }

  _requireAuth(room, playerId, playerToken) {
    if (typeof playerId !== 'string' || !playerId) {
      throw new BoardRoomError('Identitas pemain tidak valid.', 401, 'UNAUTHORIZED');
    }
    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) {
      throw new BoardRoomError('Pemain tidak terdaftar di room ini.', 403, 'PLAYER_NOT_IN_ROOM');
    }
    const stored = room.tokens.get(playerId);
    if (!timingSafeTokenEqual(stored, playerToken)) {
      throw new BoardRoomError('Token sesi pemain tidak valid atau kedaluwarsa.', 401, 'UNAUTHORIZED');
    }
    return idx;
  }

  _requireHost(room, playerId, playerToken) {
    const idx = this._requireAuth(room, playerId, playerToken);
    if (room.hostPlayerId !== playerId) {
      throw new BoardRoomError('Hanya Host room yang dapat melakukan tindakan ini.', 403, 'FORBIDDEN');
    }
    return idx;
  }

  _recordIdempotent(room, actionId, responsePayload) {
    if (!actionId || typeof actionId !== 'string') return;
    room.idempotencyCache.set(actionId, responsePayload);
    if (room.idempotencyCache.size > 64) {
      const oldest = room.idempotencyCache.keys().next().value;
      room.idempotencyCache.delete(oldest);
    }
  }

  _getIdempotent(room, actionId) {
    if (!actionId || typeof actionId !== 'string') return null;
    return room.idempotencyCache.get(actionId) || null;
  }

  _touch(room) {
    room.updatedAt = Date.now();
  }

  _serializeBaseRoom(room, viewerId) {
    const isHost = Boolean(viewerId && viewerId === room.hostPlayerId);
    const viewerIndex = viewerId ? room.players.findIndex((p) => p.id === viewerId) : -1;
    const chat = serializeRoomChat(room, viewerId);
    const joinRequests = isHost
      ? [...room.joinRequests.values()]
          .filter((r) => r.status === 'pending')
          .map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt }))
      : [];

    return {
      code: room.code,
      gameId: this.gameId,
      gameName: this.gameName,
      status: room.status, // 'lobby' | 'playing' | 'finished'
      visibility: room.visibility,
      maxPlayers: room.maxPlayers,
      hostPlayerId: room.hostPlayerId,
      isHost,
      viewerIndex,
      yourIndex: viewerIndex,
      players: room.players.map((p, idx) => ({
        id: p.id,
        name: p.name,
        seatIndex: idx,
        isBot: Boolean(p.isBot),
        ready: Boolean(p.ready),
        connected: Boolean(p.connected),
        color: p.color || null,
        wins: Number(p.wins || 0),
        draws: Number(p.draws || 0)
      })),
      seriesDraws: Number(room.seriesDraws || 0),
      joinRequests,
      chat,
      chatMessages: chat.chatMessages,
      yourChatTag: chat.yourChatTag,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      ...room.tournament
    };
  }

  serializeForViewer(room, viewerId) {
    const base = this._serializeBaseRoom(room, viewerId);
    return {
      ...base,
      config: room.config,
      game: room.matchState ? this.sanitizeGameState(room.matchState, viewerId) : null
    };
  }

  sanitizeGameState(matchState) {
    return matchState;
  }

  _broadcastState(room) {
    for (const entry of room.listeners) {
      try {
        entry.fn('state', this.serializeForViewer(room, entry.viewerId));
      } catch {
        // Ignore broken listener
      }
    }
  }

  _broadcastEvent(room, eventName, payload) {
    for (const entry of room.listeners) {
      try {
        entry.fn(eventName, payload);
      } catch {
        // Ignore
      }
    }
  }

  getRoomPublicInfo(code) {
    const room = this._getRoom(code);
    return {
      code: room.code,
      gameId: this.gameId,
      gameName: this.gameName,
      status: room.status,
      visibility: room.visibility,
      playerCount: room.players.length,
      maxPlayers: room.maxPlayers
    };
  }

  listRooms() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (room.players.length === 0 || room.tournament) continue;
      list.push({
        code: room.code,
        gameId: this.gameId,
        gameName: this.gameName,
        hostName: room.players.find((p) => p.id === room.hostPlayerId)?.name || room.players[0]?.name || 'Host',
        status: room.status,
        visibility: room.visibility,
        playerCount: room.players.length,
        maxPlayers: room.maxPlayers,
        createdAt: room.createdAt,
        updatedAt: room.updatedAt
      });
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  issueSseTicket({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    const ticket = generateSecretToken(18);
    this.sseTickets.set(ticket, {
      code: room.code,
      playerId,
      expiresAt: Date.now() + this.sseTicketTtlMs
    });
    return { ticket, expiresInMs: this.sseTicketTtlMs };
  }

  subscribeWithTicket(code, ticket, fn) {
    const entry = this.sseTickets.get(ticket);
    if (!entry || entry.expiresAt < Date.now()) {
      this.sseTickets.delete(ticket);
      throw new BoardRoomError('Tiket live tidak valid atau kedaluwarsa.', 401, 'UNAUTHORIZED');
    }
    const normalized = normalizeCode(code);
    if (entry.code !== normalized) {
      throw new BoardRoomError('Tiket tidak cocok dengan kode room.', 401, 'UNAUTHORIZED');
    }
    this.sseTickets.delete(ticket);
    const room = this._getRoom(normalized);
    if (room.listeners.size >= this.maxListenersPerRoom) {
      throw new BoardRoomError('Terlalu banyak koneksi di room ini.', 503, 'SERVER_FULL');
    }
    const record = { fn, viewerId: entry.playerId };
    room.listeners.add(record);

    const player = room.players.find((p) => p.id === entry.playerId);
    if (player) {
      player.connected = true;
      const graceTimer = room.disconnectTimers.get(player.id);
      if (graceTimer) {
        this._clearTimeout(graceTimer);
        room.disconnectTimers.delete(player.id);
      }
      this._broadcastState(room);
    }

    return {
      snapshot: this.serializeForViewer(room, entry.playerId),
      record
    };
  }

  unsubscribe(code, fnOrRecord) {
    const room = this.rooms.get(normalizeCode(code));
    if (!room) return;
    let viewerId = null;
    for (const item of room.listeners) {
      if (item === fnOrRecord || item.fn === fnOrRecord) {
        viewerId = item.viewerId;
        room.listeners.delete(item);
        break;
      }
    }
    if (!viewerId) return;
    const stillConnected = [...room.listeners].some((item) => item.viewerId === viewerId);
    if (!stillConnected) {
      const player = room.players.find((p) => p.id === viewerId);
      if (player && !player.isBot) {
        player.connected = false;
        this._broadcastState(room);
        if (!room.tournament) this._scheduleDisconnectGrace(room, viewerId);
      }
    }
  }

  _scheduleDisconnectGrace(room, playerId) {
    if (room.disconnectTimers.has(playerId)) return;
    const timer = this._trackTimeout(() => {
      room.disconnectTimers.delete(playerId);
      if (!this.rooms.has(room.code)) return;
      const player = room.players.find((p) => p.id === playerId);
      if (!player || player.connected) return;
      this.onDisconnectGraceExpired(room, playerId);
    }, this.disconnectGraceMs);
    room.disconnectTimers.set(playerId, timer);
  }

  onDisconnectGraceExpired(room, playerId) {
    if (room.status === 'lobby') {
      this._removePlayerFromLobby(room, playerId);
    }
  }

  _removePlayerFromLobby(room, playerId) {
    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return;
    room.players.splice(idx, 1);
    room.tokens.delete(playerId);
    clearPlayerChatCursor(room, playerId);
    if (room.players.filter((p) => !p.isBot).length === 0) {
      this.deleteRoom(room.code);
      return;
    }
    if (room.hostPlayerId === playerId) {
      const nextHost = room.players.find((p) => !p.isBot) || room.players[0];
      room.hostPlayerId = nextHost.id;
      nextHost.ready = true;
    }
    this._touch(room);
    this._broadcastState(room);
  }

  joinRoom({ code, guestName, playerId, playerToken, expectedGameId }) {
    const room = this._getRoom(code);
    if (expectedGameId && expectedGameId !== this.gameId) {
      throw new BoardRoomError(
        `Kode room ${room.code} adalah milik ${this.gameName}, bukan ${expectedGameId}.`,
        400,
        'WRONG_GAME'
      );
    }

    if (playerId) {
      const idx = this._requireAuth(room, playerId, playerToken);
      const p = room.players[idx];
      p.connected = true;
      const t = room.disconnectTimers.get(playerId);
      if (t) {
        this._clearTimeout(t);
        room.disconnectTimers.delete(playerId);
      }
      this._touch(room);
      this._broadcastState(room);
      return {
        code: room.code,
        gameId: this.gameId,
        playerId,
        playerToken,
        playerIndex: idx,
        room: this.serializeForViewer(room, playerId)
      };
    }

    if (room.visibility === 'private') {
      throw new BoardRoomError('Room ini bersifat privat. Gunakan permintaan masuk.', 403, 'PRIVATE_ROOM');
    }
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Pertandingan sedang berlangsung. Tidak bisa masuk sekarang.', 409, 'INVALID_PHASE');
    }
    if (room.players.length >= room.maxPlayers) {
      throw new BoardRoomError('Room sudah penuh.', 409, 'ROOM_FULL');
    }

    const cleanName = sanitizeName(guestName, `Pemain ${room.players.length + 1}`);
    const newId = generateId('p');
    const newToken = generateSecretToken(24);
    room.players.push({
      id: newId,
      name: cleanName,
      isBot: false,
      ready: false,
      connected: true,
      color: null
    });
    room.tokens.set(newId, newToken);
    ensureRoomChatState(room);
    markPlayerChatJoined(room, newId);
    this._touch(room);
    this._broadcastState(room);

    return {
      code: room.code,
      gameId: this.gameId,
      playerId: newId,
      playerToken: newToken,
      playerIndex: room.players.length - 1,
      room: this.serializeForViewer(room, newId)
    };
  }

  requestJoin({ code, guestName, expectedGameId }) {
    const room = this._getRoom(code);
    if (expectedGameId && expectedGameId !== this.gameId) {
      throw new BoardRoomError(`Kode room milik ${this.gameName}.`, 400, 'WRONG_GAME');
    }
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Pertandingan sedang berjalan.', 409, 'INVALID_PHASE');
    }
    if (room.players.length >= room.maxPlayers) {
      throw new BoardRoomError('Room sudah penuh.', 409, 'ROOM_FULL');
    }
    const reqId = generateId('req');
    const reqToken = generateSecretToken(16);
    const cleanName = sanitizeName(guestName, 'Tamu');
    room.joinRequests.set(reqId, {
      id: reqId,
      token: reqToken,
      name: cleanName,
      status: 'pending',
      createdAt: Date.now()
    });
    this._touch(room);
    this._broadcastState(room);
    return {
      requestId: reqId,
      requestToken: reqToken,
      status: 'pending',
      code: room.code,
      hostName: room.players.find((p) => p.id === room.hostPlayerId)?.name || 'Host'
    };
  }

  getJoinRequestStatus({ code, requestId, requestToken }) {
    const room = this._getRoom(code);
    const req = room.joinRequests.get(requestId);
    if (!req || !timingSafeTokenEqual(req.token, requestToken)) {
      throw new BoardRoomError('Permintaan masuk tidak ditemukan.', 404, 'NOT_FOUND');
    }
    if (req.status === 'approved') {
      return {
        status: 'approved',
        code: room.code,
        playerId: req.playerId,
        playerToken: req.playerToken,
        playerIndex: req.playerIndex,
        room: this.serializeForViewer(room, req.playerId)
      };
    }
    return { status: req.status, message: req.reason || undefined };
  }

  cancelJoinRequest({ code, requestId, requestToken }) {
    const room = this._getRoom(code);
    const req = room.joinRequests.get(requestId);
    if (!req || !timingSafeTokenEqual(req.token, requestToken)) {
      return { ok: true };
    }
    room.joinRequests.delete(requestId);
    this._broadcastState(room);
    return { ok: true };
  }

  respondJoinRequest({ code, playerId, playerToken, requestId, accept }) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    const req = room.joinRequests.get(requestId);
    if (!req || req.status !== 'pending') {
      throw new BoardRoomError('Permintaan masuk tidak ditemukan atau sudah diproses.', 404, 'NOT_FOUND');
    }
    if (!accept) {
      req.status = 'rejected';
      req.reason = 'Permintaan masuk ditolak oleh Host.';
      this._broadcastState(room);
      return this.serializeForViewer(room, playerId);
    }
    if (room.status !== 'lobby' || room.players.length >= room.maxPlayers) {
      req.status = 'rejected';
      req.reason = 'Room sudah penuh atau sudah dimulai.';
      this._broadcastState(room);
      throw new BoardRoomError(req.reason, 409, 'ROOM_FULL');
    }
    const newId = generateId('p');
    const newToken = generateSecretToken(24);
    room.players.push({
      id: newId,
      name: req.name,
      isBot: false,
      ready: false,
      connected: true,
      color: null
    });
    room.tokens.set(newId, newToken);
    markPlayerChatJoined(room, newId);
    req.status = 'approved';
    req.playerId = newId;
    req.playerToken = newToken;
    req.playerIndex = room.players.length - 1;
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  setReady({ code, playerId, playerToken, ready }) {
    const room = this._getRoom(code);
    const idx = this._requireAuth(room, playerId, playerToken);
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Hanya bisa mengubah status siap di lobi.', 409, 'INVALID_PHASE');
    }
    room.players[idx].ready = typeof ready === 'boolean' ? ready : !room.players[idx].ready;
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  kickPlayer({ code, playerId, playerToken, targetPlayerId }) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (targetPlayerId === playerId) {
      throw new BoardRoomError('Host tidak dapat mengeluarkan dirinya sendiri.', 400, 'INVALID_ACTION');
    }
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Hanya bisa mengeluarkan pemain saat di lobi.', 409, 'INVALID_PHASE');
    }
    const idx = room.players.findIndex((p) => p.id === targetPlayerId);
    if (idx === -1) {
      throw new BoardRoomError('Pemain target tidak ditemukan.', 404, 'PLAYER_NOT_IN_ROOM');
    }
    room.players.splice(idx, 1);
    room.tokens.delete(targetPlayerId);
    clearPlayerChatCursor(room, targetPlayerId);

    for (const entry of [...room.listeners]) {
      if (entry.viewerId === targetPlayerId) {
        try {
          entry.fn('kicked', {
            code: room.code,
            playerId: targetPlayerId,
            message: 'Anda telah dikeluarkan dari room oleh Host.'
          });
        } catch {
          // Ignore
        }
        room.listeners.delete(entry);
      }
    }

    this._touch(room);
    this._broadcastState(room);
    return { room: this.serializeForViewer(room, playerId) };
  }

  sendChat({ code, playerId, playerToken, message }) {
    const room = this._getRoom(code);
    const idx = this._requireAuth(room, playerId, playerToken);
    const p = room.players[idx];
    const result = appendRoomChatMessage({
      room,
      playerId: p.id,
      senderName: p.name,
      senderSeat: idx,
      text: message,
      createError: (msg, status) =>
        new BoardRoomError(msg, status || 400, status === 429 ? 'RATE_LIMITED' : 'INVALID_ACTION')
    });
    this._broadcastEvent(room, 'chat', result.message);
    return { ok: true, message: result.message };
  }

  sendEmote({ code, playerId, playerToken, emoteId }) {
    const room = this._getRoom(code);
    const seat = this._requireAuth(room, playerId, playerToken);
    return dispatchRoomEmote(room, room.players[seat], seat, emoteId, (...args) => new BoardRoomError(...args));
  }

  sendVoiceSignal({ code, playerId, playerToken, kind, toPeer, data }) {
    const room = this._getRoom(code);
    const idx = this._requireAuth(room, playerId, playerToken);
    const p = room.players[idx];
    return dispatchRoomVoiceSignal({
      room,
      playerId: p.id,
      senderName: p.name,
      senderSeat: idx,
      kind,
      toPeer,
      data,
      createError: (msg, status) => new BoardRoomError(msg, status || 400, 'INVALID_VOICE')
    });
  }

  returnToLobby({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.status === 'lobby') {
      return this.serializeForViewer(room, playerId);
    }
    if (room.turnTimer) {
      this._clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.botTimer) {
      this._clearTimeout(room.botTimer);
      room.botTimer = null;
    }
    room.status = 'lobby';
    room.matchState = null;
    room.idempotencyCache.clear();
    room.players = room.players.filter((p) => !p.isBot);
    for (const p of room.players) {
      p.ready = false;
      p.surrendered = false;
    }
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  leaveRoom({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    const t = room.disconnectTimers.get(playerId);
    if (t) {
      this._clearTimeout(t);
      room.disconnectTimers.delete(playerId);
    }
    if (room.status === 'lobby') {
      this._removePlayerFromLobby(room, playerId);
    } else {
      this.onPlayerSurrenderOrLeaveInGame(room, playerId);
    }
    return { ok: true };
  }

  onPlayerSurrenderOrLeaveInGame(room, playerId) {
    this._removePlayerFromLobby(room, playerId);
  }

  deleteRoom(code) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) return;
    if (room.turnTimer) this._clearTimeout(room.turnTimer);
    if (room.botTimer) this._clearTimeout(room.botTimer);
    for (const t of room.disconnectTimers.values()) {
      this._clearTimeout(t);
    }
    room.disconnectTimers.clear();
    this.rooms.delete(normalized);
  }

  cleanupStaleRooms(maxIdleMs = 2 * 60 * 60 * 1000) {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.updatedAt > maxIdleMs) {
        this.deleteRoom(code);
      }
    }
    for (const [ticket, info] of this.sseTickets.entries()) {
      if (now >= info.expiresAt) {
        this.sseTickets.delete(ticket);
      }
    }
  }

  dispose() {
    for (const code of [...this.rooms.keys()]) {
      this.deleteRoom(code);
    }
    for (const t of this.timers) {
      clearTimeout(t);
    }
    this.timers.clear();
    this.sseTickets.clear();
  }
}
