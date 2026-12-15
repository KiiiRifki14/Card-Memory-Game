import crypto from 'node:crypto';
import {
  DEFAULT_CARD_COUNT,
  DEFAULT_MULTI_PLAYERS,
  DEFAULT_PEEK_SECONDS,
  DEFAULT_TURN_SECONDS,
  MISMATCH_REVEAL_MS,
  calculateMatchPoints,
  computeWinners,
  createShuffledDeck,
  findNextActivePlayer,
  isValidCardCount,
  isValidMaxPlayers,
  isValidPeekSeconds,
  isValidTurnSeconds,
  normalizeMaxPlayers,
  normalizePeekSeconds,
  normalizeTurnSeconds
} from '../../../public/js/shared/rules.js';
import {
  SKILL_HINT_DURATION_MS,
  dealRandomSkills,
  getSkillDef
} from '../../../public/games/meja-memori/skills.js';
import {
  appendRoomChatMessage,
  clearPlayerChatCursor,
  ensureRoomChatState,
  markPlayerChatJoined,
  serializeRoomChat
} from '../../shared/roomChat.js';
import { dispatchRoomVoiceSignal } from '../../shared/roomVoice.js';
import { dispatchRoomEmote } from '../../shared/roomEmote.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MEJA_MEMORI_GAME_ID = 'meja-memori';
export const MEJA_MEMORI_GAME_NAME = 'Meja Memori';

export class RoomError extends Error {
  constructor(message, statusCode = 400, code = 'ROOM_ERROR') {
    super(message);
    this.name = 'RoomError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function sanitizeName(name, fallback) {
  if (typeof name !== 'string') return fallback;
  const cleaned = name
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 24);
  return cleaned.length > 0 ? cleaned : fallback;
}

function normalizeCode(code) {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeRoomVisibility(val, fallback = 'public') {
  const clean = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return clean === 'private' ? 'private' : clean === 'public' ? 'public' : fallback;
}

function generateSecretToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function tokensMatch(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false;
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(actual, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateId(bytes = 12) {
  return crypto.randomBytes(bytes).toString('hex');
}

function pickRandomHiddenPair(deck, rng) {
  const bySymbol = new Map();
  for (const card of deck) {
    if (!card.faceUp && card.matchedBy === null) {
      if (!bySymbol.has(card.symbolId)) bySymbol.set(card.symbolId, []);
      bySymbol.get(card.symbolId).push(card.index);
    }
  }
  const pairs = [];
  for (const indices of bySymbol.values()) {
    if (indices.length >= 2) pairs.push([indices[0], indices[1]]);
  }
  if (pairs.length === 0) return null;
  return pairs[Math.floor(rng() * pairs.length)];
}

export class RoomManager {
  constructor({
    mismatchDelayMs = MISMATCH_REVEAL_MS,
    peekScale = 1,
    turnScale = 1,
    hintScale = 1,
    maxRooms = 1000,
    maxListenersPerRoom = 12,
    rng = Math.random
  } = {}) {
    this.mismatchDelayMs = mismatchDelayMs;
    this.peekScale = peekScale;
    this.turnScale = turnScale;
    this.hintScale = hintScale;
    this.maxRooms = maxRooms;
    this.maxListenersPerRoom = maxListenersPerRoom;
    this.rng = rng;
    this.rooms = new Map();
    this.sseTickets = new Map();
    this.timers = new Set();
  }

  _generateRoomCode() {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        const idx = crypto.randomInt(0, ROOM_CODE_ALPHABET.length);
        code += ROOM_CODE_ALPHABET[idx];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new RoomError('Gagal membuat kode room baru. Silakan coba lagi.', 500);
  }

  _getRoom(code) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) {
      throw new RoomError('Room tidak ditemukan.', 404);
    }
    return room;
  }

  _findPlayerIndex(room, playerId) {
    if (typeof playerId !== 'string' || !playerId) return -1;
    return room.players.findIndex((p) => p && p.id === playerId);
  }

  _requirePlayer(room, playerId) {
    const idx = this._findPlayerIndex(room, playerId);
    if (idx === -1) {
      throw new RoomError('Pemain tidak terdaftar di room ini.', 403);
    }
    return idx;
  }

  requirePlayerToken(code, playerId, playerToken) {
    const room = this._getRoom(code);
    const index = this._findPlayerIndex(room, playerId);
    if (index < 0 || !tokensMatch(room.players[index].authToken, playerToken)) {
      throw new RoomError('Sesi pemain tidak valid.', 401, 'INVALID_PLAYER_TOKEN');
    }
  }

  createSseTicket(code, playerId, playerToken) {
    this.requirePlayerToken(code, playerId, playerToken);
    const now = Date.now();
    for (const [key, entry] of this.sseTickets) {
      if (entry.expiresAt <= now) this.sseTickets.delete(key);
    }
    const ticket = generateSecretToken();
    this.sseTickets.set(ticket, { code: normalizeCode(code), playerId, expiresAt: now + 30_000 });
    return { ticket, expiresInMs: 30_000 };
  }

  consumeSseTicket(code, ticket) {
    const entry = this.sseTickets.get(ticket);
    if (!entry || entry.code !== normalizeCode(code) || entry.expiresAt <= Date.now()) {
      throw new RoomError('Tiket koneksi room tidak valid.', 401, 'INVALID_SSE_TICKET');
    }
    this.sseTickets.delete(ticket);
    if (this._findPlayerIndex(this._getRoom(code), entry.playerId) < 0) {
      throw new RoomError('Sesi pemain tidak valid.', 401, 'INVALID_PLAYER_TOKEN');
    }
    return entry.playerId;
  }

  _clearTurnTimer(room) {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      this.timers.delete(room.turnTimer);
      room.turnTimer = null;
    }
    room.turnEndsAt = null;
    room.turnDurationMs = 0;
  }

  _clearHintTimer(room) {
    if (room.hintTimer) {
      clearTimeout(room.hintTimer);
      this.timers.delete(room.hintTimer);
      room.hintTimer = null;
    }
    room.activeHint = null;
  }

  _clearRoomTimers(room) {
    if (room.mismatchTimer) {
      clearTimeout(room.mismatchTimer);
      this.timers.delete(room.mismatchTimer);
      room.mismatchTimer = null;
    }
    if (room.peekTimer) {
      clearTimeout(room.peekTimer);
      this.timers.delete(room.peekTimer);
      room.peekTimer = null;
    }
    this._clearHintTimer(room);
    this._clearTurnTimer(room);
  }

  _scheduleTurnTimeout(room, durationMs) {
    this._clearTurnTimer(room);
    if (room.status !== 'playing' || room.resolving || durationMs <= 0) {
      return;
    }

    const clampedMs = Math.max(15, Math.round(durationMs));
    room.turnDurationMs = clampedMs;
    room.turnEndsAt = Date.now() + clampedMs;

    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (room.turnTimer !== timer) return;
      room.turnTimer = null;

      if (this.rooms.get(room.code) !== room) return;
      if (room.status !== 'playing' || room.resolving) return;

      for (const idx of room.openIndices) {
        if (room.deck[idx] && room.deck[idx].matchedBy === null) {
          room.deck[idx].faceUp = false;
        }
      }
      room.openIndices = [];
      room.streak = 0;
      room.moves += 1;

      const timedOutPlayer = room.currentTurn;
      if (room.players[timedOutPlayer]?.buffs) {
        room.players[timedOutPlayer].buffs.doublePoints = false;
        room.players[timedOutPlayer].buffs.shield = false;
      }
      room.currentTurn = findNextActivePlayer(room.players, timedOutPlayer);
      room.updatedAt = Date.now();
      room.lastEvent = {
        id: this._nextEventId(room),
        type: 'turn_timeout',
        timedOutPlayer,
        currentTurn: room.currentTurn
      };

      this._startTurnTimer(room, true);
      this._broadcast(room);
    }, clampedMs);

    room.turnTimer = timer;
    this.timers.add(timer);
  }

  _startTurnTimer(room, consumePenalty = false) {
    this._clearTurnTimer(room);
    if (room.status !== 'playing' || room.resolving || room.turnSeconds <= 0) {
      return;
    }
    let effectiveSec = room.turnSeconds;
    if (consumePenalty && room.nextTurnPenaltySec > 0) {
      effectiveSec = Math.max(3, effectiveSec - room.nextTurnPenaltySec);
      room.nextTurnPenaltySec = 0;
    }
    const turnMs = Math.max(15, Math.round(effectiveSec * 1000 * this.turnScale));
    this._scheduleTurnTimeout(room, turnMs);
  }

  _setHint(room, indices, ownerIndex, kind) {
    this._clearHintTimer(room);
    const hintMs = Math.max(20, Math.round(SKILL_HINT_DURATION_MS * this.hintScale));
    room.activeHint = {
      indices: Array.from(new Set(indices)),
      ownerIndex,
      kind,
      expiresAt: Date.now() + hintMs
    };

    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (room.hintTimer !== timer) return;
      room.hintTimer = null;
      if (this.rooms.get(room.code) !== room) return;
      room.activeHint = null;
      room.updatedAt = Date.now();
      this._broadcast(room);
    }, hintMs);

    room.hintTimer = timer;
    this.timers.add(timer);
  }

  _broadcast(room, eventName = 'state') {
    for (const [listener, meta] of room.listeners.entries()) {
      try {
        const currentIdx = this._findPlayerIndex(room, meta.playerId);
        meta.playerIndex = currentIdx;
        const payload = this.serializeRoom(room, currentIdx);
        listener(eventName, { ...payload, yourIndex: currentIdx }, currentIdx);
      } catch {
        // Ignore broken listener
      }
    }
  }

  _nextEventId(room) {
    room.eventSeq += 1;
    return room.eventSeq;
  }

  createRoom({
    hostName,
    cardCount = DEFAULT_CARD_COUNT,
    peekSeconds = DEFAULT_PEEK_SECONDS,
    turnSeconds = DEFAULT_TURN_SECONDS,
    maxPlayers = DEFAULT_MULTI_PLAYERS,
    skillsEnabled = true,
    visibility = 'public'
  } = {}) {
    if (this.rooms.size >= this.maxRooms) {
      this.cleanupStaleRooms();
      if (this.rooms.size >= this.maxRooms) {
        throw new RoomError('Kapasitas room server sedang penuh. Coba lagi sebentar.', 503);
      }
    }

    const count = Number(cardCount);
    if (!isValidCardCount(count)) {
      throw new RoomError('Jumlah kartu harus genap antara 4 hingga 200.', 400);
    }
    if (!isValidPeekSeconds(peekSeconds)) {
      throw new RoomError('Durasi intip harus antara 0 hingga 30 detik.', 400);
    }
    if (!isValidTurnSeconds(turnSeconds)) {
      throw new RoomError('Batas waktu jawab harus antara 0 hingga 60 detik.', 400);
    }
    if (!isValidMaxPlayers(maxPlayers)) {
      throw new RoomError('Jumlah pemain harus antara 2 hingga 4 orang.', 400);
    }

    const cleanPeek = normalizePeekSeconds(peekSeconds);
    const cleanTurn = normalizeTurnSeconds(turnSeconds);
    const cleanMax = normalizeMaxPlayers(maxPlayers);
    const code = this._generateRoomCode();
    const hostId = generateId(12);
    const playerToken = generateSecretToken();
    const now = Date.now();

    const room = {
      code,
      gameId: MEJA_MEMORI_GAME_ID,
      gameName: MEJA_MEMORI_GAME_NAME,
      status: 'waiting',
      visibility: normalizeRoomVisibility(visibility, 'public'),
      joinRequests: new Map(),
      maxPlayers: cleanMax,
      skillsEnabled: Boolean(skillsEnabled),
      cardCount: count,
      peekSeconds: cleanPeek,
      peekDurationMs: 0,
      peekEndsAt: null,
      turnSeconds: cleanTurn,
      turnDurationMs: 0,
      turnEndsAt: null,
      nextTurnPenaltySec: 0,
      activeHint: null,
      round: 0,
      startingPlayer: 0,
      currentTurn: 0,
      streak: 0,
      resolving: false,
      moves: 0,
      winner: null,
      winners: [],
      endedBySurrender: false,
      players: [
        {
          id: hostId,
          authToken: playerToken,
          name: sanitizeName(hostName, 'Pemain 1'),
          score: 0,
          pairs: 0,
          maxStreak: 0,
          connected: false,
          rematchReady: false,
          surrendered: false,
          skills: [],
          buffs: { doublePoints: false, shield: false }
        }
      ],
      deck: [],
      openIndices: [],
      lastEvent: null,
      eventSeq: 0,
      mismatchTimer: null,
      peekTimer: null,
      turnTimer: null,
      hintTimer: null,
      listeners: new Map(),
      createdAt: now,
      updatedAt: now
    };

    this.rooms.set(code, room);
    ensureRoomChatState(room);
    markPlayerChatJoined(room, hostId);

    return {
      room: this.serializeRoom(room, 0),
      playerId: hostId,
      playerToken,
      playerIndex: 0
    };
  }

  getRoomPublicInfo(code) {
    const room = this._getRoom(code);
    return {
      code: room.code,
      gameId: room.gameId,
      gameName: room.gameName,
      status: room.status,
      playerCount: room.players.length,
      maxPlayers: room.maxPlayers
    };
  }

  _rejectPendingRequests(room, reason = 'Permintaan masuk dibatalkan.') {
    if (!room.joinRequests || room.joinRequests.size === 0) return;
    for (const req of room.joinRequests.values()) {
      if (req.status === 'pending') {
        req.status = 'rejected';
        req.reason = reason;
        req.updatedAt = Date.now();
      }
    }
  }

  _pruneJoinRequests(room) {
    if (!room.joinRequests) {
      room.joinRequests = new Map();
      return;
    }
    const now = Date.now();
    for (const [id, req] of room.joinRequests.entries()) {
      const ttl = req.status === 'pending' ? 10 * 60 * 1000 : 2 * 60 * 1000;
      if (now - (req.updatedAt || req.createdAt) > ttl) {
        room.joinRequests.delete(id);
      }
    }
  }

  _serializeJoinRequestsForHost(room) {
    this._pruneJoinRequests(room);
    const list = [];
    for (const req of room.joinRequests.values()) {
      if (req.status === 'pending') {
        list.push({
          id: req.id,
          name: req.name,
          createdAt: req.createdAt
        });
      }
    }
    list.sort((a, b) => a.createdAt - b.createdAt);
    return list;
  }

  listRooms() {
    this.cleanupStaleRooms();
    const rooms = [];
    for (const room of this.rooms.values()) {
      if (!room.players || room.players.length === 0) continue;
      const host = room.players[0];
      const status =
        room.status === 'waiting'
          ? 'lobby'
          : room.status === 'finished'
            ? 'finished'
            : 'playing';
      rooms.push({
        code: room.code,
        gameId: room.gameId,
        hostName: host?.name || 'Host',
        status,
        rawStatus: room.status,
        visibility: room.visibility === 'private' ? 'private' : 'public',
        playerCount: room.players.length,
        maxPlayers: room.maxPlayers,
        cardCount: room.cardCount,
        peekSeconds: room.peekSeconds,
        turnSeconds: room.turnSeconds,
        skillsEnabled: Boolean(room.skillsEnabled),
        createdAt: room.createdAt || room.updatedAt,
        updatedAt: room.updatedAt
      });
    }
    rooms.sort((a, b) => {
      const rank = (s) => (s === 'lobby' ? 0 : s === 'playing' ? 1 : 2);
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    return rooms;
  }

  requestJoin({ code, guestName, expectedGameId } = {}) {
    const room = this._getRoom(code);
    if (expectedGameId && expectedGameId !== room.gameId) {
      throw new RoomError(
        `Kode room ${room.code} adalah milik permainan ${room.gameName}, bukan permainan yang sedang Anda buka.`,
        400
      );
    }
    if (room.players.length >= room.maxPlayers) {
      throw new RoomError(`Room sudah penuh (maksimal ${room.maxPlayers} pemain).`, 409);
    }
    const cleanName = sanitizeName(guestName, 'Tamu');
    this._pruneJoinRequests(room);
    let pendingCount = 0;
    for (const req of room.joinRequests.values()) {
      if (req.status === 'pending') pendingCount += 1;
    }
    if (pendingCount >= 12) {
      throw new RoomError('Antrean permintaan masuk untuk room ini sedang penuh. Coba lagi sebentar.', 429);
    }
    const requestId = `req_${generateId(6)}`;
    const requestToken = generateSecretToken();
    const now = Date.now();
    room.joinRequests.set(requestId, {
      id: requestId,
      token: requestToken,
      name: cleanName,
      status: 'pending',
      reason: null,
      approvedAuth: null,
      createdAt: now,
      updatedAt: now
    });
    room.updatedAt = now;
    this._broadcast(room);
    return {
      requestId,
      requestToken,
      status: 'pending',
      code: room.code,
      hostName: room.players[0]?.name || 'Host'
    };
  }

  getJoinRequestStatus({ code, requestId, requestToken } = {}) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) {
      return { status: 'expired', message: 'Room sudah ditutup atau tidak ditemukan.' };
    }
    this._pruneJoinRequests(room);
    const req = room.joinRequests.get(typeof requestId === 'string' ? requestId.trim() : '');
    if (!req) {
      return { status: 'expired', message: 'Permintaan masuk sudah kedaluwarsa.' };
    }
    if (!tokensMatch(req.token, requestToken)) {
      throw new RoomError('Token permintaan tidak valid.', 401);
    }
    if (req.status === 'approved' && req.approvedAuth) {
      return {
        status: 'approved',
        code: room.code,
        playerId: req.approvedAuth.playerId,
        playerToken: req.approvedAuth.playerToken,
        playerIndex: req.approvedAuth.playerIndex,
        room: this.serializeRoom(room, req.approvedAuth.playerIndex)
      };
    }
    if (req.status === 'rejected') {
      return {
        status: 'rejected',
        message: req.reason || 'Host menolak permintaan masuk Anda.'
      };
    }
    if (room.players.length >= room.maxPlayers) {
      req.status = 'rejected';
      req.reason = 'Kursi room sudah penuh.';
      req.updatedAt = Date.now();
      return {
        status: 'rejected',
        message: req.reason
      };
    }
    return { status: 'pending', code: room.code };
  }

  cancelJoinRequest({ code, requestId, requestToken } = {}) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room || !room.joinRequests) return { ok: true };
    const req = room.joinRequests.get(typeof requestId === 'string' ? requestId.trim() : '');
    if (!req) return { ok: true };
    if (!tokensMatch(req.token, requestToken)) {
      throw new RoomError('Token permintaan tidak valid.', 401);
    }
    room.joinRequests.delete(req.id);
    room.updatedAt = Date.now();
    this._broadcast(room);
    return { ok: true };
  }

  respondJoinRequest({ code, playerId, requestId, accept } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);
    if (playerIndex !== 0) {
      throw new RoomError('Hanya host yang dapat memproses permintaan masuk.', 403);
    }
    this._pruneJoinRequests(room);
    const req = room.joinRequests.get(typeof requestId === 'string' ? requestId.trim() : '');
    if (!req || req.status !== 'pending') {
      throw new RoomError('Permintaan masuk tidak ditemukan atau sudah diproses.', 404);
    }
    if (!accept) {
      req.status = 'rejected';
      req.reason = 'Host menolak permintaan masuk Anda.';
      req.updatedAt = Date.now();
      room.updatedAt = Date.now();
      this._broadcast(room);
      return this.serializeRoom(room, playerIndex);
    }
    if (room.players.length >= room.maxPlayers) {
      throw new RoomError(`Room sudah penuh (maksimal ${room.maxPlayers} pemain).`, 409);
    }
    const midGame = room.status === 'playing' || room.status === 'peeking';
    const nextIdx = room.players.length;
    const guestId = generateId(12);
    const playerToken = generateSecretToken();
    room.players.push({
      id: guestId,
      authToken: playerToken,
      name: req.name,
      score: 0,
      pairs: 0,
      maxStreak: 0,
      connected: true,
      rematchReady: false,
      surrendered: false,
      waitingNextRound: midGame,
      skills: [],
      buffs: { doublePoints: false, shield: false }
    });
    markPlayerChatJoined(room, guestId);
    req.status = 'approved';
    req.updatedAt = Date.now();
    req.approvedAuth = { playerId: guestId, playerToken, playerIndex: nextIdx };
    room.updatedAt = Date.now();
    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'player_joined',
      playerName: req.name,
      playerIndex: nextIdx
    };
    this._broadcast(room);
    return this.serializeRoom(room, playerIndex);
  }

  joinRoom({ code, guestName, playerId, playerToken, expectedGameId } = {}) {
    const room = this._getRoom(code);
    if (expectedGameId && expectedGameId !== room.gameId) {
      throw new RoomError(
        `Kode room ${room.code} adalah milik permainan ${room.gameName}, bukan permainan yang sedang Anda buka.`,
        400,
        'WRONG_GAME'
      );
    }
    const existingIdx = this._findPlayerIndex(room, playerId);

    if (playerId) {
      this.requirePlayerToken(code, playerId, playerToken);
      if (guestName && typeof guestName === 'string' && guestName.trim()) {
        room.players[existingIdx].name = sanitizeName(
          guestName,
          room.players[existingIdx].name
        );
      }
      room.updatedAt = Date.now();
      this._broadcast(room);
      return {
        room: this.serializeRoom(room, existingIdx),
        playerId: room.players[existingIdx].id,
        playerToken,
        playerIndex: existingIdx
      };
    }

    if (room.visibility === 'private') {
      throw new RoomError(
        'Room ini bersifat Privat. Kirim permintaan masuk dan tunggu persetujuan Host.',
        403,
        'PRIVATE_ROOM_REQUIRES_APPROVAL'
      );
    }

    if (room.players.length >= room.maxPlayers) {
      throw new RoomError(`Room sudah penuh (maksimal ${room.maxPlayers} pemain).`, 409, 'ROOM_FULL');
    }

    if (room.status === 'playing' || room.status === 'peeking') {
      throw new RoomError('Pertandingan sedang berlangsung.', 409, 'ALREADY_STARTED');
    }

    const nextIdx = room.players.length;
    const guestId = generateId(12);
    const guestToken = generateSecretToken();
    room.players.push({
      id: guestId,
      authToken: guestToken,
      name: sanitizeName(guestName, `Pemain ${nextIdx + 1}`),
      score: 0,
      pairs: 0,
      maxStreak: 0,
      connected: false,
      rematchReady: false,
      surrendered: false,
      skills: [],
      buffs: { doublePoints: false, shield: false }
    });
    markPlayerChatJoined(room, guestId);
    room.updatedAt = Date.now();
    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'player_joined',
      playerIndex: nextIdx
    };

    this._broadcast(room);

    return {
      room: this.serializeRoom(room, nextIdx),
      playerId: guestId,
      playerToken: guestToken,
      playerIndex: nextIdx
    };
  }

  updateConfig({ code, playerId, cardCount, peekSeconds, turnSeconds, maxPlayers, skillsEnabled, visibility } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);

    if (playerIndex !== 0) {
      throw new RoomError('Hanya host yang dapat mengubah pengaturan meja.', 403);
    }
    if (room.status === 'playing' || room.status === 'peeking') {
      throw new RoomError('Tidak dapat mengubah pengaturan saat pertandingan berlangsung.', 409);
    }

    if (cardCount !== undefined && cardCount !== null) {
      const count = Number(cardCount);
      if (!isValidCardCount(count)) {
        throw new RoomError('Jumlah kartu harus genap antara 4 hingga 200.', 400);
      }
      room.cardCount = count;
    }

    if (peekSeconds !== undefined && peekSeconds !== null) {
      if (!isValidPeekSeconds(peekSeconds)) {
        throw new RoomError('Durasi intip harus antara 0 hingga 30 detik.', 400);
      }
      room.peekSeconds = normalizePeekSeconds(peekSeconds);
    }

    if (turnSeconds !== undefined && turnSeconds !== null) {
      if (!isValidTurnSeconds(turnSeconds)) {
        throw new RoomError('Batas waktu jawab harus antara 0 hingga 60 detik.', 400);
      }
      room.turnSeconds = normalizeTurnSeconds(turnSeconds);
    }

    if (maxPlayers !== undefined && maxPlayers !== null) {
      if (!isValidMaxPlayers(maxPlayers)) {
        throw new RoomError('Jumlah pemain harus antara 2 hingga 4 orang.', 400);
      }
      const nextMax = normalizeMaxPlayers(maxPlayers);
      if (nextMax < room.players.length) {
        throw new RoomError(`Sudah ada ${room.players.length} pemain di room ini.`, 409);
      }
      room.maxPlayers = nextMax;
    }

    if (skillsEnabled !== undefined && skillsEnabled !== null) {
      room.skillsEnabled = Boolean(skillsEnabled);
    }

    if (visibility !== undefined && visibility !== null) {
      room.visibility = normalizeRoomVisibility(visibility, room.visibility || 'public');
    }

    room.updatedAt = Date.now();
    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'config_updated',
      cardCount: room.cardCount,
      peekSeconds: room.peekSeconds,
      turnSeconds: room.turnSeconds,
      maxPlayers: room.maxPlayers,
      skillsEnabled: room.skillsEnabled,
      visibility: room.visibility === 'private' ? 'private' : 'public'
    };

    this._broadcast(room);
    return this.serializeRoom(room, playerIndex);
  }

  setRematchReady({ code, playerId, ready = true } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);

    if (room.status !== 'finished') {
      throw new RoomError('Status siap main lagi hanya tersedia setelah ronde selesai.', 409);
    }

    room.players[playerIndex].rematchReady = Boolean(ready);
    room.updatedAt = Date.now();
    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'rematch_ready',
      playerIndex,
      ready: Boolean(ready)
    };

    this._broadcast(room);
    return this.serializeRoom(room, playerIndex);
  }

  startGame({ code, playerId, cardCount, peekSeconds, turnSeconds, skillsEnabled } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);

    if (playerIndex !== 0) {
      throw new RoomError('Hanya host yang dapat memulai pertandingan.', 403);
    }
    if (room.players.length < 2) {
      throw new RoomError('Minimal 2 pemain diperlukan untuk memulai.', 409);
    }
    if (room.status !== 'waiting' && room.status !== 'finished') {
      throw new RoomError('Pertandingan sedang berlangsung.', 409);
    }

    if (cardCount !== undefined && cardCount !== null) {
      const count = Number(cardCount);
      if (!isValidCardCount(count)) {
        throw new RoomError('Jumlah kartu harus genap antara 4 hingga 200.', 400);
      }
      room.cardCount = count;
    }

    if (peekSeconds !== undefined && peekSeconds !== null) {
      if (!isValidPeekSeconds(peekSeconds)) {
        throw new RoomError('Durasi intip harus antara 0 hingga 30 detik.', 400);
      }
      room.peekSeconds = normalizePeekSeconds(peekSeconds);
    }

    if (turnSeconds !== undefined && turnSeconds !== null) {
      if (!isValidTurnSeconds(turnSeconds)) {
        throw new RoomError('Batas waktu jawab harus antara 0 hingga 60 detik.', 400);
      }
      room.turnSeconds = normalizeTurnSeconds(turnSeconds);
    }

    if (skillsEnabled !== undefined && skillsEnabled !== null) {
      room.skillsEnabled = Boolean(skillsEnabled);
    }

    this._clearRoomTimers(room);
    if (room.players.length >= room.maxPlayers) {
      this._rejectPendingRequests(room, 'Kursi room sudah penuh.');
    }

    const nextRound = room.round + 1;
    const nextStarter =
      room.round === 0 ? 0 : (room.startingPlayer + 1) % room.players.length;

    room.round = nextRound;
    room.startingPlayer = nextStarter;
    room.currentTurn = nextStarter;
    room.streak = 0;
    room.resolving = false;
    room.moves = 0;
    room.winner = null;
    room.winners = [];
    room.endedBySurrender = false;
    room.nextTurnPenaltySec = 0;
    room.openIndices = [];
    room.deck = createShuffledDeck(room.cardCount, this.rng);

    for (const p of room.players) {
      p.score = 0;
      p.pairs = 0;
      p.maxStreak = 0;
      p.rematchReady = false;
      p.surrendered = false;
      p.waitingNextRound = false;
      p.buffs = { doublePoints: false, shield: false };
      p.skills = room.skillsEnabled
        ? dealRandomSkills({ isSolo: false, rng: this.rng })
        : [];
    }

    const now = Date.now();
    room.updatedAt = now;

    if (room.peekSeconds > 0) {
      const peekMs = Math.max(15, Math.round(room.peekSeconds * 1000 * this.peekScale));
      for (const card of room.deck) {
        card.faceUp = true;
      }
      room.status = 'peeking';
      room.peekDurationMs = peekMs;
      room.peekEndsAt = now + peekMs;
      room.lastEvent = {
        id: this._nextEventId(room),
        type: 'peek_started',
        round: room.round,
        cardCount: room.cardCount,
        peekSeconds: room.peekSeconds,
        turnSeconds: room.turnSeconds,
        currentTurn: room.currentTurn
      };

      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (room.peekTimer !== timer) return;
        room.peekTimer = null;
        if (this.rooms.get(room.code) !== room) return;

        for (const card of room.deck) {
          card.faceUp = false;
        }
        room.status = 'playing';
        room.peekEndsAt = null;
        room.peekDurationMs = 0;
        room.updatedAt = Date.now();
        room.lastEvent = {
          id: this._nextEventId(room),
          type: 'peek_ended',
          currentTurn: room.currentTurn
        };
        this._startTurnTimer(room, false);
        this._broadcast(room);
      }, peekMs);

      room.peekTimer = timer;
      this.timers.add(timer);
    } else {
      room.status = 'playing';
      room.peekEndsAt = null;
      room.peekDurationMs = 0;
      room.lastEvent = {
        id: this._nextEventId(room),
        type: 'game_started',
        round: room.round,
        cardCount: room.cardCount,
        turnSeconds: room.turnSeconds,
        currentTurn: room.currentTurn
      };
      this._startTurnTimer(room, false);
    }

    this._broadcast(room);
    return this.serializeRoom(room, playerIndex);
  }

  _awardMatchPair(room, playerIndex, firstIdx, secondIdx, extraEvent = {}) {
    const firstCard = room.deck[firstIdx];
    const secondCard = room.deck[secondIdx];
    const player = room.players[playerIndex];

    firstCard.faceUp = true;
    secondCard.faceUp = true;
    firstCard.matchedBy = playerIndex;
    secondCard.matchedBy = playerIndex;

    room.streak += 1;
    const basePoints = calculateMatchPoints(room.streak);
    const doubled = Boolean(player.buffs?.doublePoints);
    if (player.buffs) {
      player.buffs.doublePoints = false;
    }
    const points = doubled ? basePoints * 2 : basePoints;

    player.score += points;
    player.pairs += 1;
    if (room.streak > player.maxStreak) {
      player.maxStreak = room.streak;
    }

    room.openIndices = [];

    const totalPairs = room.deck.length / 2;
    const matchedPairs = room.players.reduce((sum, p) => sum + p.pairs, 0);

    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'match',
      indices: [firstIdx, secondIdx],
      playerIndex,
      points,
      doubled,
      streak: room.streak,
      ...extraEvent
    };

    if (matchedPairs >= totalPairs) {
      room.status = 'finished';
      this._clearRoomTimers(room);
    if (room.players.length >= room.maxPlayers) {
      this._rejectPendingRequests(room, 'Kursi room sudah penuh.');
    }
      const outcome = computeWinners(room.players);
      room.winner = outcome.winner;
      room.winners = outcome.winners;
    } else {
      this._startTurnTimer(room, false);
    }
  }

  flipCard({ code, playerId, cardIndex } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);

    if (room.status === 'peeking') {
      throw new RoomError('Tunggu waktu intip kartu selesai sebelum memilih.', 409);
    }
    if (room.status !== 'playing') {
      throw new RoomError('Pertandingan belum dimulai.', 409);
    }
    if (room.resolving) {
      throw new RoomError('Sedang menampilkan pasangan kartu sebelumnya.', 409);
    }
    if (room.players[playerIndex]?.surrendered || room.players[playerIndex]?.waitingNextRound) {
      throw new RoomError('Anda sudah menyerah pada ronde ini.', 403);
    }
    if (playerIndex !== room.currentTurn) {
      throw new RoomError('Bukan giliran Anda.', 403);
    }

    const idx = Number(cardIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= room.deck.length) {
      throw new RoomError('Indeks kartu tidak valid.', 400);
    }

    const card = room.deck[idx];
    if (card.faceUp || card.matchedBy !== null) {
      throw new RoomError('Kartu sudah terbuka.', 409);
    }

    card.faceUp = true;
    room.openIndices.push(idx);
    room.updatedAt = Date.now();

    if (room.openIndices.length === 1) {
      room.lastEvent = {
        id: this._nextEventId(room),
        type: 'card_flipped',
        cardIndex: idx,
        playerIndex
      };
      this._broadcast(room);
      return this.serializeRoom(room, playerIndex);
    }

    const [firstIdx, secondIdx] = room.openIndices;
    const firstCard = room.deck[firstIdx];
    const secondCard = room.deck[secondIdx];
    room.moves += 1;

    if (firstCard.symbolId === secondCard.symbolId) {
      this._awardMatchPair(room, playerIndex, firstIdx, secondIdx);
      this._broadcast(room);
      return this.serializeRoom(room, playerIndex);
    }

    // Mismatch
    const player = room.players[playerIndex];
    const shieldSaved = Boolean(player.buffs?.shield);
    this._clearTurnTimer(room);
    room.resolving = true;
    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'mismatch',
      indices: [firstIdx, secondIdx],
      playerIndex,
      shieldSaved
    };
    this._broadcast(room);

    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (room.mismatchTimer !== timer) return;
      room.mismatchTimer = null;

      if (this.rooms.get(room.code) !== room) return;

      firstCard.faceUp = false;
      secondCard.faceUp = false;
      room.openIndices = [];
      room.resolving = false;
      room.updatedAt = Date.now();

      if (shieldSaved && !player.surrendered) {
        player.buffs.shield = false;
        room.currentTurn = playerIndex;
        room.lastEvent = {
          id: this._nextEventId(room),
          type: 'shield_saved',
          playerIndex,
          currentTurn: playerIndex
        };
        this._startTurnTimer(room, false);
      } else {
        if (player.buffs) {
          player.buffs.doublePoints = false;
          player.buffs.shield = false;
        }
        room.streak = 0;
        room.currentTurn = findNextActivePlayer(room.players, playerIndex);
        room.lastEvent = {
          id: this._nextEventId(room),
          type: 'turn_change',
          currentTurn: room.currentTurn
        };
        this._startTurnTimer(room, true);
      }

      this._broadcast(room);
    }, this.mismatchDelayMs);

    room.mismatchTimer = timer;
    this.timers.add(timer);

    return this.serializeRoom(room, playerIndex);
  }

  useSkill({ code, playerId, skillId } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);

    if (!room.skillsEnabled) {
      throw new RoomError('Mode skill tidak aktif di room ini.', 409);
    }
    if (room.status !== 'playing') {
      throw new RoomError('Skill hanya dapat digunakan saat permainan berlangsung.', 409);
    }
    if (room.resolving) {
      throw new RoomError('Tunggu kartu selesai ditutup sebelum memakai skill.', 409);
    }
    const player = room.players[playerIndex];
    if (player.surrendered || player.waitingNextRound) {
      throw new RoomError('Anda tidak dapat memakai skill saat ini.', 403);
    }
    if (playerIndex !== room.currentTurn) {
      throw new RoomError('Skill hanya bisa dipakai saat giliran Anda.', 403);
    }

    const entry = player.skills.find((s) => s.id === skillId && !s.used);
    if (!entry) {
      throw new RoomError('Skill tidak tersedia atau sudah terpakai.', 409);
    }

    const def = getSkillDef(skillId);
    let message = `${player.name} memakai ${def?.name || skillId}!`;
    let extraEvent = {};

    if (skillId === 'radar') {
      const pair = pickRandomHiddenPair(room.deck, this.rng);
      if (!pair) throw new RoomError('Tidak ada pasangan kartu tertutup yang tersisa.', 409);
      this._setHint(room, pair, playerIndex, 'radar');
      message = `${player.name} mengaktifkan Radar Pasang!`;
    } else if (skillId === 'kilas') {
      const hidden = room.deck
        .filter((c) => !c.faceUp && c.matchedBy === null)
        .map((c) => c.index);
      if (hidden.length === 0) throw new RoomError('Tidak ada kartu tertutup tersisa.', 409);
      for (let i = hidden.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.rng() * (i + 1));
        [hidden[i], hidden[j]] = [hidden[j], hidden[i]];
      }
      this._setHint(room, hidden.slice(0, 4), playerIndex, 'kilas');
      message = `${player.name} memakai Kilas Meja!`;
    } else if (skillId === 'baris') {
      const hidden = room.deck
        .filter((c) => !c.faceUp && c.matchedBy === null)
        .map((c) => c.index);
      if (hidden.length === 0) throw new RoomError('Tidak ada kartu tertutup tersisa.', 409);
      const maxStart = Math.max(0, hidden.length - 6);
      const start = Math.floor(this.rng() * (maxStart + 1));
      this._setHint(room, hidden.slice(start, start + 6), playerIndex, 'baris');
      message = `${player.name} memakai Intip Sebaris!`;
    } else if (skillId === 'magnet') {
      if (room.openIndices.length === 1) {
        const openCard = room.deck[room.openIndices[0]];
        const partner = room.deck.find(
          (c) => c.index !== openCard.index && c.symbolId === openCard.symbolId && c.matchedBy === null
        );
        if (!partner) throw new RoomError('Pasangan kartu tidak ditemukan.', 409);
        this._setHint(room, [partner.index], playerIndex, 'magnet');
      } else {
        const pair = pickRandomHiddenPair(room.deck, this.rng);
        if (!pair) throw new RoomError('Tidak ada pasangan tertutup tersisa.', 409);
        this._setHint(room, pair, playerIndex, 'magnet');
      }
      message = `${player.name} memakai Magnet Jodoh!`;
    } else if (skillId === 'buka_pasti') {
      let firstIdx;
      let secondIdx;
      if (room.openIndices.length === 1) {
        firstIdx = room.openIndices[0];
        const openCard = room.deck[firstIdx];
        const partner = room.deck.find(
          (c) => c.index !== firstIdx && c.symbolId === openCard.symbolId && c.matchedBy === null
        );
        if (!partner) throw new RoomError('Pasangan kartu tidak ditemukan.', 409);
        secondIdx = partner.index;
      } else {
        const pair = pickRandomHiddenPair(room.deck, this.rng);
        if (!pair) throw new RoomError('Tidak ada pasangan tertutup tersisa.', 409);
        [firstIdx, secondIdx] = pair;
      }
      entry.used = true;
      room.moves += 1;
      room.updatedAt = Date.now();
      this._awardMatchPair(room, playerIndex, firstIdx, secondIdx, {
        viaSkill: 'buka_pasti',
        message: `${player.name} memakai Buka Pasti dan langsung cocok!`
      });
      this._broadcast(room);
      return this.serializeRoom(room, playerIndex);
    } else if (skillId === 'poin_ganda') {
      if (player.buffs.doublePoints) {
        throw new RoomError('Poin Ganda 2x sudah aktif pada giliran ini.', 409);
      }
      player.buffs.doublePoints = true;
      message = `${player.name} mengaktifkan Poin Ganda 2x!`;
    } else if (skillId === 'tameng') {
      if (player.buffs.shield) {
        throw new RoomError('Tameng Giliran sudah aktif.', 409);
      }
      player.buffs.shield = true;
      message = `${player.name} memasang Tameng Giliran!`;
    } else if (skillId === 'tambah_waktu') {
      if (room.turnSeconds > 0 && room.turnEndsAt) {
        const remaining = Math.max(0, room.turnEndsAt - Date.now());
        const addMs = Math.round(8000 * this.turnScale);
        this._scheduleTurnTimeout(room, remaining + addMs);
        message = `${player.name} menambah +8 detik waktu berpikir!`;
      } else {
        player.score += 5;
        message = `${player.name} memakai Tambah Waktu (Mode Bebas -> +5 poin)!`;
      }
    } else if (skillId === 'seri_instan') {
      room.streak += 2;
      message = `${player.name} memakai Seri Instan (Seri sekarang ${room.streak}x)!`;
    } else if (skillId === 'acak_posisi') {
      const hiddenCards = room.deck.filter((c) => !c.faceUp && c.matchedBy === null);
      if (hiddenCards.length < 2) {
        throw new RoomError('Tidak cukup kartu tertutup untuk diacak.', 409);
      }
      const symbols = hiddenCards.map((c) => c.symbolId);
      for (let i = symbols.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.rng() * (i + 1));
        [symbols[i], symbols[j]] = [symbols[j], symbols[i]];
      }
      hiddenCards.forEach((c, i) => {
        c.symbolId = symbols[i];
      });
      this._clearHintTimer(room);
      extraEvent = { shuffled: true };
      message = `${player.name} mengacak ulang semua kartu yang tertutup!`;
    } else if (skillId === 'curi_poin') {
      let topOpp = null;
      room.players.forEach((p, idx) => {
        if (idx !== playerIndex && !p.surrendered && !p.waitingNextRound) {
          if (!topOpp || p.score > topOpp.score) {
            topOpp = p;
          }
        }
      });
      if (topOpp && topOpp.score > 0) {
        const stolen = Math.min(10, topOpp.score);
        topOpp.score -= stolen;
        player.score += stolen;
        message = `${player.name} mencuri ${stolen} poin dari ${topOpp.name}!`;
      } else {
        player.score += 5;
        message = `${player.name} memakai Curi Poin (skor lawan 0 -> +5 poin)!`;
      }
    } else if (skillId === 'tekanan_waktu') {
      if (room.turnSeconds > 0) {
        room.nextTurnPenaltySec = Math.min(room.turnSeconds - 3, room.nextTurnPenaltySec + 3);
        if (room.nextTurnPenaltySec < 0) room.nextTurnPenaltySec = 0;
        message = `${player.name} memasang Tekanan Waktu (-3d untuk giliran lawan berikutnya)!`;
      } else {
        player.score += 5;
        message = `${player.name} memakai Tekanan Waktu (Mode Bebas -> +5 poin)!`;
      }
    } else {
      throw new RoomError('Skill tidak dikenal.', 400);
    }

    entry.used = true;
    room.updatedAt = Date.now();
    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'skill_used',
      skillId,
      skillName: def?.name || skillId,
      playerIndex,
      message,
      ...extraEvent
    };

    this._broadcast(room);
    return this.serializeRoom(room, playerIndex);
  }

  surrender({ code, playerId } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);

    if (room.status !== 'playing' && room.status !== 'peeking') {
      throw new RoomError('Menyerah hanya dapat dilakukan saat pertandingan berlangsung.', 409);
    }
    const player = room.players[playerIndex];
    if (player.surrendered || player.waitingNextRound) {
      throw new RoomError('Anda tidak sedang aktif pada ronde ini.', 409);
    }

    player.surrendered = true;
    if (player.buffs) {
      player.buffs.doublePoints = false;
      player.buffs.shield = false;
    }
    room.updatedAt = Date.now();

    const activeIndices = [];
    room.players.forEach((p, idx) => {
      if (!p.surrendered && !p.waitingNextRound) activeIndices.push(idx);
    });

    if (activeIndices.length <= 1) {
      this._clearRoomTimers(room);
    if (room.players.length >= room.maxPlayers) {
      this._rejectPendingRequests(room, 'Kursi room sudah penuh.');
    }
      for (const card of room.deck) {
        card.faceUp = true;
      }
      room.status = 'finished';
      room.resolving = false;
      room.openIndices = [];
      room.streak = 0;
      room.peekEndsAt = null;
      room.peekDurationMs = 0;
      room.endedBySurrender = true;
      room.winner = activeIndices.length === 1 ? activeIndices[0] : 'draw';
      room.winners = activeIndices;
      room.lastEvent = {
        id: this._nextEventId(room),
        type: 'surrender_end',
        surrenderedPlayer: playerIndex,
        winner: room.winner
      };
      this._broadcast(room);
      return this.serializeRoom(room, playerIndex);
    }

    if (playerIndex === room.currentTurn && !room.resolving) {
      if (room.status === 'playing') {
        for (const idx of room.openIndices) {
          if (room.deck[idx] && room.deck[idx].matchedBy === null) {
            room.deck[idx].faceUp = false;
          }
        }
        room.openIndices = [];
        room.streak = 0;
        room.currentTurn = findNextActivePlayer(room.players, playerIndex);
        this._startTurnTimer(room, true);
      } else {
        room.currentTurn = findNextActivePlayer(room.players, playerIndex);
      }
    }

    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'player_surrendered',
      surrenderedPlayer: playerIndex,
      currentTurn: room.currentTurn
    };

    this._broadcast(room);
    return this.serializeRoom(room, playerIndex);
  }

  returnToLobby({ code, playerId } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);
    if (playerIndex !== 0) {
      throw new RoomError('Hanya host yang dapat mengembalikan semua pemain ke lobi.', 403);
    }

    if (room.status === 'waiting') {
      return this.serializeRoom(room, 0);
    }

    this._clearRoomTimers(room);
    room.status = 'waiting';
    room.peekEndsAt = null;
    room.peekDurationMs = 0;
    room.nextTurnPenaltySec = 0;
    room.deck = [];
    room.openIndices = [];
    room.resolving = false;
    room.streak = 0;
    room.currentTurn = 0;
    room.startingPlayer = 0;
    room.winner = null;
    room.winners = [];
    room.endedBySurrender = false;
    room.round = 0;
    for (const p of room.players) {
      p.score = 0;
      p.pairs = 0;
      p.maxStreak = 0;
      p.rematchReady = false;
      p.surrendered = false;
      p.waitingNextRound = false;
      p.skills = [];
      p.buffs = { doublePoints: false, shield: false };
    }
    room.updatedAt = Date.now();
    room.lastEvent = {
      id: this._nextEventId(room),
      type: 'host_return_lobby',
      message: 'Host mengembalikan semua pemain ke lobi room.'
    };

    this._broadcast(room);
    return this.serializeRoom(room, 0);
  }

  leaveRoom({ code, playerId } = {}) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) return { removed: true };

    const playerIndex = this._findPlayerIndex(room, playerId);
    if (playerIndex === -1) return { removed: false };

    const leavingName = room.players[playerIndex].name;
    const wasHost = playerIndex === 0;
    const wasActiveMatch = room.status !== 'waiting';

    for (const [listener, meta] of room.listeners.entries()) {
      if (meta.playerId === playerId) {
        room.listeners.delete(listener);
      }
    }

    room.players.splice(playerIndex, 1);
    clearPlayerChatCursor(room, playerId);

    if (room.players.length === 0) {
      this._clearRoomTimers(room);
    if (room.players.length >= room.maxPlayers) {
      this._rejectPendingRequests(room, 'Kursi room sudah penuh.');
    }
      room.listeners.clear();
      this.rooms.delete(normalized);
      return { removed: true };
    }

    if (wasActiveMatch || wasHost) {
      this._clearRoomTimers(room);
    if (room.players.length >= room.maxPlayers) {
      this._rejectPendingRequests(room, 'Kursi room sudah penuh.');
    }
      room.status = 'waiting';
      room.peekEndsAt = null;
      room.peekDurationMs = 0;
      room.nextTurnPenaltySec = 0;
      room.deck = [];
      room.openIndices = [];
      room.resolving = false;
      room.streak = 0;
      room.currentTurn = 0;
      room.startingPlayer = 0;
      room.winner = null;
      room.winners = [];
      room.endedBySurrender = false;
      room.round = 0;
      for (const p of room.players) {
        p.score = 0;
        p.pairs = 0;
        p.maxStreak = 0;
        p.rematchReady = false;
        p.surrendered = false;
        p.waitingNextRound = false;
        p.skills = [];
        p.buffs = { doublePoints: false, shield: false };
      }
    }

    room.updatedAt = Date.now();
    room.lastEvent = {
      id: this._nextEventId(room),
      type: wasHost ? 'host_changed' : 'player_left',
      message: wasHost
        ? `${leavingName} (Host) keluar. ${room.players[0].name} sekarang menjadi Host.`
        : `${leavingName} meninggalkan room.`
    };

    this._broadcast(room);
    return { removed: false, promoted: wasHost };
  }

  getRoomState({ code, playerId } = {}) {
    const room = this._getRoom(code);
    const viewerIndex = this._requirePlayer(room, playerId);
    return this.serializeRoom(room, viewerIndex);
  }

  sendChat({ code, playerId, message } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);
    const player = room.players[playerIndex];
    return appendRoomChatMessage({
      room,
      playerId,
      senderName: player?.name || `Pemain ${playerIndex + 1}`,
      senderSeat: playerIndex,
      text: message,
      createError: (msg, status) => new RoomError(msg, status)
    });
  }

  sendEmote({ code, playerId, emoteId }) {
    const room = this._getRoom(code);
    const seat = this._requirePlayer(room, playerId);
    return dispatchRoomEmote(room, room.players[seat], seat, emoteId, (...args) => new RoomError(...args));
  }

  sendVoiceSignal({ code, playerId, kind, toPeer, data } = {}) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);
    const player = room.players[playerIndex];
    return dispatchRoomVoiceSignal({
      room,
      playerId,
      senderName: player?.name || `Pemain ${playerIndex + 1}`,
      senderSeat: playerIndex,
      kind,
      toPeer,
      data,
      createError: (msg, status) => new RoomError(msg, status)
    });
  }

  subscribe(code, playerId, listener) {
    const room = this._getRoom(code);
    const playerIndex = this._requirePlayer(room, playerId);
    if (room.listeners.size >= this.maxListenersPerRoom) {
      throw new RoomError('Batas koneksi live untuk room ini sudah tercapai.', 429);
    }
    room.listeners.set(listener, { playerIndex, playerId });
    room.players[playerIndex].connected = true;
    room.updatedAt = Date.now();

    const snapshot = { ...this.serializeRoom(room, playerIndex), yourIndex: playerIndex };
    this._broadcast(room);
    return { playerIndex, snapshot };
  }

  unsubscribe(code, playerId, listener) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) return;

    room.listeners.delete(listener);

    const playerIndex = this._findPlayerIndex(room, playerId);
    if (playerIndex !== -1 && room.players[playerIndex]) {
      let stillConnected = false;
      for (const meta of room.listeners.values()) {
        if (meta.playerId === playerId) {
          stillConnected = true;
          break;
        }
      }
      room.players[playerIndex].connected = stillConnected;
      room.updatedAt = Date.now();
      this._broadcast(room);
    }
  }

  serializeRoom(room, viewerIndex = -1) {
    const now = Date.now();
    const peekRemainingMs =
      room.status === 'peeking' && room.peekEndsAt
        ? Math.max(0, room.peekEndsAt - now)
        : 0;
    const turnRemainingMs =
      room.status === 'playing' && !room.resolving && room.turnEndsAt
        ? Math.max(0, room.turnEndsAt - now)
        : 0;

    const hintSet =
      room.activeHint && room.activeHint.ownerIndex === viewerIndex
        ? new Set(room.activeHint.indices)
        : null;

    return {
      code: room.code,
      gameId: room.gameId,
      gameName: room.gameName,
      status: room.status,
      visibility: room.visibility === 'private' ? 'private' : 'public',
      joinRequests: viewerIndex === 0 ? this._serializeJoinRequestsForHost(room) : [],
      maxPlayers: room.maxPlayers,
      skillsEnabled: Boolean(room.skillsEnabled),
      cardCount: room.cardCount,
      peekSeconds: room.peekSeconds,
      peekDurationMs: room.peekDurationMs,
      peekRemainingMs,
      turnSeconds: room.turnSeconds,
      turnDurationMs: room.turnDurationMs,
      turnRemainingMs,
      nextTurnPenaltySec: room.nextTurnPenaltySec,
      round: room.round,
      startingPlayer: room.startingPlayer,
      currentTurn: room.currentTurn,
      streak: room.streak,
      resolving: room.resolving,
      moves: room.moves,
      winner: room.winner,
      winners: room.winners,
      endedBySurrender: Boolean(room.endedBySurrender),
      players: room.players.map((p) => ({
        name: p.name,
        score: p.score,
        pairs: p.pairs,
        maxStreak: p.maxStreak,
        connected: p.connected,
        rematchReady: p.rematchReady,
        surrendered: Boolean(p.surrendered),
        waitingNextRound: Boolean(p.waitingNextRound),
        skills: (p.skills || []).map((s) => ({ id: s.id, used: Boolean(s.used) })),
        buffs: {
          doublePoints: Boolean(p.buffs?.doublePoints),
          shield: Boolean(p.buffs?.shield)
        }
      })),
      deck: room.deck.map((card) => {
        const hinted = Boolean(hintSet && hintSet.has(card.index) && !card.faceUp && card.matchedBy === null);
        return {
          index: card.index,
          faceUp: card.faceUp,
          matchedBy: card.matchedBy,
          hinted,
          symbolId: card.faceUp || card.matchedBy !== null || hinted ? card.symbolId : null
        };
      }),
      lastEvent: room.lastEvent,
      ...serializeRoomChat(room, viewerIndex >= 0 ? room.players[viewerIndex]?.id : null),
      ...room.tournament
    };
  }

  cleanupStaleRooms(maxAgeMs = 2 * 60 * 60 * 1000) {
    const cutoff = Date.now() - maxAgeMs;
    for (const [code, room] of this.rooms.entries()) {
      if (room.listeners.size === 0 && room.updatedAt < cutoff) {
        this._clearRoomTimers(room);
    if (room.players.length >= room.maxPlayers) {
      this._rejectPendingRequests(room, 'Kursi room sudah penuh.');
    }
        this.rooms.delete(code);
      }
    }
  }

  dispose() {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    for (const room of this.rooms.values()) {
      room.mismatchTimer = null;
      room.peekTimer = null;
      room.turnTimer = null;
      room.hintTimer = null;
      room.listeners.clear();
    }
    this.rooms.clear();
  }
}
import { setSafeTimeout as setTimeout } from '../../shared/safeTimer.js';
