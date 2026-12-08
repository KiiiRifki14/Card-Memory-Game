import crypto from 'node:crypto';
import {
  UNO_COLORS,
  UNO_CONFIG_DEFAULTS,
  UNO_GAME_ID,
  UNO_GAME_NAME,
  UnoRuleError,
  callUno,
  catchUno,
  chooseWildColor,
  createUnoMatch,
  decideBotAction,
  drawOneCard,
  executePendingAutoPenalty,
  getActivePlayerCount,
  keepDrawnCard,
  normalizeUnoConfig,
  playCard,
  playDrawnCard,
  releasePendingUnoHold,
  resetMatchToLobby,
  respondToWild4,
  sanitizeViewerState,
  startUnoRound,
  surrenderPlayer,
  timeoutPlayerTurn
} from '../../../public/games/uno-klasik/engine.js';
import {
  appendRoomChatMessage,
  clearPlayerChatCursor,
  ensureRoomChatState,
  markPlayerChatJoined,
  serializeRoomChat
} from '../../shared/roomChat.js';
import { dispatchRoomVoiceSignal } from '../../shared/roomVoice.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ALLOWED_EMOTE_IDS = new Set([
  'mock',
  'laugh',
  'smug',
  'sweat',
  'angry',
  'clap',
  'cry',
  'gloom',
  'star'
]);

export { UnoRuleError as UnoRoomError };

export function createServerCryptoRng() {
  return () => crypto.randomInt(0, 0x100000000) / 0x100000000;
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

function generateId(prefix = 'p') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function generateSecretToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function timingSafeTokenEqual(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  if (!expected || !provided) return false;
  const bufA = Buffer.from(expected, 'utf-8');
  const bufB = Buffer.from(provided, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeRoomVisibility(val, fallback = 'public') {
  const clean = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return clean === 'private' ? 'private' : clean === 'public' ? 'public' : fallback;
}

function normalizeMaxPlayers(val, fallback = 4) {
  const num = Number(val);
  if (!Number.isInteger(num) || num < 2 || num > 6) return fallback;
  return num;
}

function pickDominantColor(hand = []) {
  const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const c of hand) {
    if (counts[c.color] !== undefined) counts[c.color] += 1;
  }
  let best = 'red';
  let max = -1;
  for (const color of UNO_COLORS) {
    if (counts[color] > max) {
      max = counts[color];
      best = color;
    }
  }
  return best;
}

export class UnoRoomManager {
  constructor({
    maxRooms = 1000,
    maxListenersPerRoom = 12,
    sseTicketTtlMs = 30_000,
    autoPenaltyDelayMs = 2000,
    turnTimeoutMs = 20_000,
    botDelayMs = 1100,
    rng = createServerCryptoRng()
  } = {}) {
    this.maxRooms = maxRooms;
    this.maxListenersPerRoom = maxListenersPerRoom;
    this.sseTicketTtlMs = sseTicketTtlMs;
    this.autoPenaltyDelayMs = autoPenaltyDelayMs;
    this.turnTimeoutMs = turnTimeoutMs;
    this.botDelayMs = botDelayMs;
    this.rng = rng;

    this.rooms = new Map();
    this.sseTickets = new Map();
    this.timers = new Set();
  }

  _generateRoomCode() {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new UnoRuleError('Gagal membuat kode room UNO. Silakan coba lagi.', 500);
  }

  _getRoom(code) {
    const normalized = normalizeCode(code);
    const room = this.rooms.get(normalized);
    if (!room) {
      throw new UnoRuleError('Room UNO tidak ditemukan.', 404);
    }
    return room;
  }

  _requireAuth(room, playerId, playerToken) {
    if (typeof playerId !== 'string' || !playerId) {
      throw new UnoRuleError('Identitas pemain tidak valid.', 401);
    }
    const idx = room.state.players.findIndex((p) => p.id === playerId);
    if (idx === -1) {
      throw new UnoRuleError('Pemain tidak terdaftar di room ini.', 403);
    }
    const storedToken = room.tokens.get(playerId);
    if (!timingSafeTokenEqual(storedToken, playerToken)) {
      throw new UnoRuleError('Token sesi pemain tidak valid atau kedaluwarsa.', 401);
    }
    return idx;
  }

  _requireHost(room, playerId, playerToken) {
    const idx = this._requireAuth(room, playerId, playerToken);
    if (room.hostPlayerId !== playerId) {
      throw new UnoRuleError('Hanya Host room yang dapat melakukan tindakan ini.', 403);
    }
    return idx;
  }

  _assertVersion(room, expectedVersion) {
    if (expectedVersion === undefined || expectedVersion === null || expectedVersion === '') {
      return;
    }
    const parsed = Number(expectedVersion);
    if (!Number.isInteger(parsed) || parsed !== room.state.stateVersion) {
      throw new UnoRuleError('Status meja sudah berubah. Menyinkronkan ulang...', 409, 'VERSION_CONFLICT');
    }
  }

  _clearTimer(room, field) {
    const timer = room[field];
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(timer);
      room[field] = null;
    }
  }

  _clearRoomTimers(room) {
    this._clearTimer(room, 'turnTimer');
    this._clearTimer(room, 'botTimer');
    this._clearTimer(room, 'botCatchTimer');
    this._clearTimer(room, 'autoPenaltyTimer');
    this._clearTimer(room, 'unoHoldTimer');
    room.turnEndsAt = null;
    room.turnDurationMs = 0;
    room.turnTimerKey = '';
  }

  _reassignHost(room) {
    const currentHost = room.state.players.find(
      (p) => p.id === room.hostPlayerId && !p.isBot && !p.surrendered && room.tokens.has(p.id)
    );
    if (currentHost) return;

    const nextActiveHuman = room.state.players.find(
      (p) => !p.isBot && !p.surrendered && room.tokens.has(p.id)
    );
    const nextAnyHuman = room.state.players.find((p) => !p.isBot && room.tokens.has(p.id));
    const replacement = nextActiveHuman || nextAnyHuman || null;
    room.hostPlayerId = replacement ? replacement.id : null;
    if (replacement) {
      replacement.ready = true;
    }
  }

  _hasAnyHumans(room) {
    return room.state.players.some((p) => !p.isBot && room.tokens.has(p.id));
  }

  _syncTimers(room) {
    const state = room.state;
    if (this.rooms.get(room.code) !== room) return;

    // Reset all timers cleanly if match is not actively running
    const activePhases = new Set(['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4']);
    if (!activePhases.has(state.status)) {
      this._clearRoomTimers(room);
      return;
    }

    // 1. Deferred classic/strict +2/+4 penalty catch window (2s for human & bot victims)
    if (state.pendingAutoPenalty) {
      this._clearTimer(room, 'turnTimer');
      this._clearTimer(room, 'botTimer');
      room.turnEndsAt = null;
      room.turnDurationMs = 0;
      room.turnTimerKey = '';

      if (!room.autoPenaltyTimer) {
        const delayMs = Math.max(15, this.autoPenaltyDelayMs);
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (room.autoPenaltyTimer !== timer) return;
          room.autoPenaltyTimer = null;
          if (this.rooms.get(room.code) !== room) return;
          if (!room.state.pendingAutoPenalty) return;

          executePendingAutoPenalty(room.state, this.rng);
          room.updatedAt = Date.now();
          this._syncTimers(room);
          this._broadcast(room);
        }, delayMs);
        room.autoPenaltyTimer = timer;
        this.timers.add(timer);
      }
      return;
    }

    this._clearTimer(room, 'autoPenaltyTimer');

    // Hold self-continuation (Skip Everyone / A=2 Skip/Reverse) briefly so Catch UNO works
    if (state.pendingUnoHold) {
      this._clearTimer(room, 'turnTimer');
      this._clearTimer(room, 'botTimer');
      room.turnEndsAt = null;
      room.turnDurationMs = 0;
      room.turnTimerKey = '';

      if (!room.unoHoldTimer) {
        const delayMs = Math.max(15, this.autoPenaltyDelayMs);
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (room.unoHoldTimer !== timer) return;
          room.unoHoldTimer = null;
          if (this.rooms.get(room.code) !== room) return;
          if (!room.state.pendingUnoHold) return;

          releasePendingUnoHold(room.state);
          room.updatedAt = Date.now();
          this._syncTimers(room);
          this._broadcast(room);
        }, delayMs);
        room.unoHoldTimer = timer;
        this.timers.add(timer);
      }
    } else {
      this._clearTimer(room, 'unoHoldTimer');
    }

    // 2. Bot opportunistic catch timer when any player is vulnerable to UNO catch
    const vulnList = Array.isArray(state.unoVulnerablePlayerIds)
      ? state.unoVulnerablePlayerIds
      : state.unoVulnerablePlayerId
        ? [state.unoVulnerablePlayerId]
        : [];
    if (
      vulnList.length > 0 &&
      state.players.some(
        (p) => p.isBot && !p.surrendered && !p.finished && !p.eliminated && vulnList.some((vid) => vid !== p.id)
      )
    ) {
      if (!room.botCatchTimer) {
        const catchDelay = Math.max(25, Math.min(this.autoPenaltyDelayMs + 350, Math.round(this.autoPenaltyDelayMs * 1.25)));
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (room.botCatchTimer !== timer) return;
          room.botCatchTimer = null;
          if (this.rooms.get(room.code) !== room) return;
          const activeVulns = Array.isArray(room.state.unoVulnerablePlayerIds)
            ? room.state.unoVulnerablePlayerIds
            : room.state.unoVulnerablePlayerId
              ? [room.state.unoVulnerablePlayerId]
              : [];
          if (activeVulns.length === 0) return;
          const botCatcher = room.state.players.find(
            (p) => p.isBot && !p.surrendered && !p.finished && !p.eliminated && activeVulns.some((vid) => vid !== p.id)
          );
          if (!botCatcher) return;
          const targetId = activeVulns.find((vid) => vid !== botCatcher.id);
          if (!targetId) return;
          try {
            catchUno(room.state, botCatcher.id, targetId, this.rng);
            room.updatedAt = Date.now();
            this._syncTimers(room);
            this._broadcast(room);
          } catch {
            // Catch window closed just before timer fired
          }
        }, catchDelay);
        room.botCatchTimer = timer;
        this.timers.add(timer);
      }
    } else {
      this._clearTimer(room, 'botCatchTimer');
    }

    if (state.pendingUnoHold) return;

    const actor = state.players[state.currentPlayerIndex];
    if (!actor || actor.surrendered || actor.finished || actor.eliminated) return;

    const turnKey = `${state.roundNumber}:${state.status}:${state.currentPlayerIndex}:${actor.id}`;

    // 3. Bot actor turn scheduling
    if (actor.isBot) {
      this._clearTimer(room, 'turnTimer');
      room.turnEndsAt = null;
      room.turnDurationMs = 0;
      room.turnTimerKey = '';

      if (room.botTimerKey === turnKey && room.botTimer) return;
      this._clearTimer(room, 'botTimer');
      room.botTimerKey = turnKey;

      const waitForUnoWindow = state.unoVulnerablePlayerId && state.unoVulnerablePlayerId !== actor.id;
      const lastEv = state.lastEvent || {};
      const lastType = lastEv.type || '';
      let animationPad = 0;
      if (this.botDelayMs >= 300) {
        if (lastType === 'wild_roulette_resolved' || lastType === 'wild_gali_resolved') {
          const revealedLen = Array.isArray(lastEv.revealedCards)
            ? lastEv.revealedCards.length
            : lastEv.drawnCount || 1;
          animationPad = Math.min(4600, 1200 + Math.min(revealedLen, 8) * 420);
        } else if (lastType === 'seven_swap' || lastType === 'zero_pass') {
          animationPad = 1850;
        } else if (['draw2', 'draw4', 'wild4', 'wild_plus', 'stack_penalty', 'challenge_fail'].includes(lastType)) {
          const drawnCount = Number(lastEv.drawnCount) || 0;
          animationPad = Math.min(1400, drawnCount * 140);
        }
      }
      const delayMs = waitForUnoWindow
        ? Math.max(this.botDelayMs + animationPad, this.autoPenaltyDelayMs)
        : Math.max(15, this.botDelayMs + animationPad);

      const timer = setTimeout(() => {
        this.timers.delete(timer);
        if (room.botTimer !== timer) return;
        room.botTimer = null;
        room.botTimerKey = '';
        if (this.rooms.get(room.code) !== room) return;

        this._runBotTurn(room);
      }, delayMs);
      room.botTimer = timer;
      this.timers.add(timer);
      return;
    }

    // 4. Human actor turn timeout (anti-freeze for disconnected/AFK players)
    this._clearTimer(room, 'botTimer');
    room.botTimerKey = '';
    const effectiveTurnTimeoutMs =
      this.turnTimeoutMs > 0 && this.turnTimeoutMs < 5000
        ? this.turnTimeoutMs
        : state.config && Number.isFinite(state.config.turnSeconds)
          ? state.config.turnSeconds * 1000
          : this.turnTimeoutMs;
    if (effectiveTurnTimeoutMs <= 0) {
      this._clearTimer(room, 'turnTimer');
      room.turnTimerKey = '';
      room.turnDurationMs = 0;
      room.turnEndsAt = null;
      return;
    }

    if (room.turnTimerKey === turnKey && room.turnTimer) {
      // Same turn state (e.g. an out-of-turn UNO/Catch happened): preserve remaining timer
      return;
    }

    this._clearTimer(room, 'turnTimer');
    room.turnTimerKey = turnKey;
    room.turnDurationMs = Math.max(20, effectiveTurnTimeoutMs);
    room.turnEndsAt = Date.now() + room.turnDurationMs;

    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (room.turnTimer !== timer) return;
      room.turnTimer = null;
      room.turnTimerKey = '';
      if (this.rooms.get(room.code) !== room) return;

      this._handleHumanTurnTimeout(room, actor.id, turnKey);
    }, room.turnDurationMs);

    room.turnTimer = timer;
    this.timers.add(timer);
  }

  _runBotTurn(room) {
    const state = room.state;
    const actor = state.players[state.currentPlayerIndex];
    if (!actor || !actor.isBot || actor.surrendered || actor.finished) return;

    const action = decideBotAction(state, actor.id, this.rng);
    if (!action) return;

    try {
      if (action.type === 'color') {
        chooseWildColor(state, actor.id, action.color, this.rng, { deferAutoPenalty: true });
      } else if (action.type === 'playDrawn') {
        playDrawnCard(state, actor.id, this.rng, { deferAutoPenalty: true });
      } else if (action.type === 'keep') {
        keepDrawnCard(state, actor.id);
      } else if (action.type === 'challengeResponse') {
        respondToWild4(state, actor.id, action.action, { cardId: action.cardId || null }, this.rng);
      } else if (action.type === 'draw') {
        drawOneCard(state, actor.id, this.rng);
      } else if (action.type === 'play') {
        if (action.callUnoFirst) {
          callUno(state, actor.id);
        }
        playCard(state, actor.id, action.cardId, this.rng, { deferAutoPenalty: true });
      }
      room.updatedAt = Date.now();
      this._syncTimers(room);
      this._broadcast(room);
    } catch {
      this._syncTimers(room);
    }
  }

  _handleHumanTurnTimeout(room, expectedActorId, expectedKey) {
    const state = room.state;
    const actor = state.players[state.currentPlayerIndex];
    if (!actor || actor.id !== expectedActorId || actor.surrendered) return;
    const currentKey = `${state.roundNumber}:${state.status}:${state.currentPlayerIndex}:${actor.id}`;
    if (currentKey !== expectedKey) return;

    const nextTimeoutCount = (actor.consecutiveTimeouts || 0) + 1;
    actor.consecutiveTimeouts = nextTimeoutCount;

    if (nextTimeoutCount >= 2) {
      surrenderPlayer(state, actor.id, this.rng);
      if (state.lastEvent) {
        state.lastEvent.message = `${actor.name} terputus atau tidak merespons (2x timeout) dan dianggap keluar dari ronde.`;
        state.lastEvent.type = 'timeout_surrender';
      }
      this._reassignHost(room);
      room.updatedAt = Date.now();
      this._syncTimers(room);
      this._broadcast(room);
      return;
    }

    try {
      timeoutPlayerTurn(state, actor.id, this.rng, { deferAutoPenalty: true });
      // Preserve consecutive timeout counter across automated timeout resolution
      actor.consecutiveTimeouts = nextTimeoutCount;
      if (state.lastEvent) {
        state.lastEvent.type = 'turn_timeout';
        state.lastEvent.skippedPlayerId = actor.id;
        state.lastEvent.message = `Waktu ${actor.name} habis! Tidak mengeluarkan kartu dan giliran di-skip (${nextTimeoutCount}/2).`;
      }
    } catch {
      // Fallback safe broadcast
    }

    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
  }

  _broadcast(room, eventName = 'state') {
    for (const [listener, meta] of room.listeners.entries()) {
      try {
        listener(eventName, this.serializeForViewer(room, meta.playerId));
      } catch {
        // Ignore broken individual stream; cleanup happens on req close
      }
    }
  }

  serializeForViewer(room, viewerId) {
    const now = Date.now();
    const viewerIndex = room.state.players.findIndex((p) => p.id === viewerId);
    const activeTurn =
      ['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4'].includes(room.state.status) &&
      !room.state.pendingAutoPenalty &&
      room.turnEndsAt;

    const turnRemainingMs = activeTurn ? Math.max(0, room.turnEndsAt - now) : 0;

    return {
      code: room.code,
      maxPlayers: room.maxPlayers,
      fillWithBots: Boolean(room.fillWithBots),
      hostPlayerId: room.hostPlayerId,
      viewerPlayerId: viewerId,
      viewerIndex,
      turnDurationMs: activeTurn ? room.turnDurationMs : 0,
      turnRemainingMs,
      visibility: room.visibility === 'private' ? 'private' : 'public',
      joinRequests: viewerId === room.hostPlayerId ? this._serializeJoinRequestsForHost(room) : [],
      ...sanitizeViewerState(room.state, viewerId),
      ...serializeRoomChat(room, viewerId)
    };
  }

  getRoomPublicInfo(code) {
    const room = this._getRoom(code);
    return {
      code: room.code,
      gameId: UNO_GAME_ID,
      gameName: UNO_GAME_NAME,
      status: room.state.status,
      playerCount: room.state.players.length,
      maxPlayers: room.maxPlayers
    };
  }

  createRoom({
    hostName,
    maxPlayers = 4,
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
    plusCardScale,
    pointTarget,
    drawMode,
    stackingRule,
    openingCardRule,
    unoPenalty,
    maxStackPenalty,
    fillWithBots = false,
    visibility = 'public'
  } = {}) {
    if (this.rooms.size >= this.maxRooms) {
      throw new UnoRuleError('Kapasitas room UNO server sedang penuh. Coba lagi nanti.', 503);
    }

    const cleanMax = normalizeMaxPlayers(maxPlayers, 4);
    if (cleanMax < 3 && (finishMode === 'last_loser' || finishMode === 'last_holder')) {
      throw new UnoRuleError('Mode Sisa 1 Kalah hanya dapat digunakan untuk minimal 3 pemain.', 400, 'INVALID_FINISH_MODE');
    }

    const code = this._generateRoomCode();
    const hostId = generateId('p');
    const hostToken = generateSecretToken();
    const now = Date.now();

    const state = createUnoMatch({
      players: [
        {
          id: hostId,
          name: sanitizeName(hostName, 'Pemain 1'),
          isBot: false,
          ready: true,
          connected: false
        }
      ],
      config: normalizeUnoConfig({
        ...UNO_CONFIG_DEFAULTS,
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
        plusCardScale,
        pointTarget,
        drawMode,
        stackingRule,
        openingCardRule,
        unoPenalty,
        maxStackPenalty
      })
    });

    const room = {
      code,
      maxPlayers: cleanMax,
      fillWithBots: Boolean(fillWithBots),
      visibility: normalizeRoomVisibility(visibility, 'public'),
      joinRequests: new Map(),
      hostPlayerId: hostId,
      state,
      botWins: new Map(),
      tokens: new Map([[hostId, hostToken]]),
      listeners: new Map(),
      turnTimer: null,
      turnTimerKey: '',
      turnDurationMs: 0,
      turnEndsAt: null,
      botTimer: null,
      botTimerKey: '',
      botCatchTimer: null,
      autoPenaltyTimer: null,
      unoHoldTimer: null,
      createdAt: now,
      updatedAt: now
    };

    this.rooms.set(code, room);
    ensureRoomChatState(room);
    markPlayerChatJoined(room, hostId);

    return {
      room: this.serializeForViewer(room, hostId),
      playerId: hostId,
      playerToken: hostToken,
      playerIndex: 0
    };
  }

  joinRoom({ code, guestName, playerId, playerToken, expectedGameId, viaDirectory = false } = {}) {
    const room = this._getRoom(code);
    if (expectedGameId && expectedGameId !== UNO_GAME_ID) {
      throw new UnoRuleError(
        `Kode room ${room.code} adalah milik permainan ${UNO_GAME_NAME}, bukan permainan yang sedang Anda buka.`,
        400
      );
    }

    if (typeof playerId === 'string' && playerId) {
      const idx = this._requireAuth(room, playerId, playerToken);
      const seat = room.state.players[idx];
      if (guestName && typeof guestName === 'string' && guestName.trim()) {
        seat.name = sanitizeName(guestName, seat.name);
      }
      room.updatedAt = Date.now();
      this._broadcast(room);
      return {
        room: this.serializeForViewer(room, seat.id),
        playerId: seat.id,
        playerToken,
        playerIndex: idx
      };
    }

    if (room.visibility === 'private') {
      throw new UnoRuleError(
        'Room ini bersifat Privat. Kirim permintaan masuk dan tunggu persetujuan Host.',
        403,
        'PRIVATE_ROOM_REQUIRES_APPROVAL'
      );
    }
    if (room.state.status !== 'LOBBY') {
      throw new UnoRuleError('Pertandingan UNO sudah dimulai.', 409, 'ALREADY_STARTED');
    }
    if (room.state.players.length >= room.maxPlayers) {
      throw new UnoRuleError(`Room sudah penuh (maksimal ${room.maxPlayers} pemain).`, 409);
    }

    const guestId = generateId('p');
    const guestToken = generateSecretToken();
    const nextIdx = room.state.players.length;
    room.state.players.push({
      id: guestId,
      name: sanitizeName(guestName, `Pemain ${nextIdx + 1}`),
      isBot: false,
      hand: [],
      hasCalledUno: false,
      score: 0,
      wins: 0,
      surrendered: false,
      finished: false,
      finishRank: null,
      ready: false,
      connected: false,
      consecutiveTimeouts: 0
    });
    room.tokens.set(guestId, guestToken);
    markPlayerChatJoined(room, guestId);
    room.state.stateVersion += 1;
    room.updatedAt = Date.now();
    this._broadcast(room);

    return {
      room: this.serializeForViewer(room, guestId),
      playerId: guestId,
      playerToken: guestToken,
      playerIndex: nextIdx
    };
  }

  issueSseTicket({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);

    const now = Date.now();
    for (const [k, entry] of this.sseTickets.entries()) {
      if (now > entry.expiresAt) {
        this.sseTickets.delete(k);
      }
    }

    const ticket = generateSecretToken();
    this.sseTickets.set(ticket, {
      code: room.code,
      playerId,
      expiresAt: now + this.sseTicketTtlMs
    });

    return {
      ticket,
      expiresInMs: this.sseTicketTtlMs
    };
  }

  consumeSseTicket(code, ticket) {
    const normalized = normalizeCode(code);
    if (typeof ticket !== 'string' || !ticket) {
      throw new UnoRuleError('Tiket SSE diperlukan.', 401);
    }
    const now = Date.now();
    for (const [k, entry] of this.sseTickets.entries()) {
      if (now > entry.expiresAt) {
        this.sseTickets.delete(k);
      }
    }

    const entry = this.sseTickets.get(ticket);
    if (!entry) {
      throw new UnoRuleError('Tiket SSE tidak valid atau sudah digunakan.', 401);
    }
    // Consume immediately (single-use)
    this.sseTickets.delete(ticket);

    if (entry.code !== normalized || now > entry.expiresAt) {
      throw new UnoRuleError('Tiket SSE kedaluwarsa atau tidak cocok dengan room.', 401);
    }
    return entry.playerId;
  }

  subscribeWithTicket(code, ticket, listener) {
    const playerId = this.consumeSseTicket(code, ticket);
    const room = this._getRoom(code);
    const idx = room.state.players.findIndex((p) => p.id === playerId);
    if (idx === -1 || !room.tokens.has(playerId)) {
      throw new UnoRuleError('Pemain tidak lagi terdaftar di room.', 403);
    }
    if (room.listeners.size >= this.maxListenersPerRoom) {
      throw new UnoRuleError('Koneksi live room penuh.', 503);
    }

    room.listeners.set(listener, { playerId });
    room.state.players[idx].connected = true;
    room.updatedAt = Date.now();
    this._broadcast(room);

    return {
      playerId,
      snapshot: this.serializeForViewer(room, playerId)
    };
  }

  unsubscribe(code, listener) {
    const room = this.rooms.get(normalizeCode(code));
    if (!room) return;
    const meta = room.listeners.get(listener);
    room.listeners.delete(listener);
    if (!meta) return;

    const stillConnected = Array.from(room.listeners.values()).some((m) => m.playerId === meta.playerId);
    if (!stillConnected) {
      const seat = room.state.players.find((p) => p.id === meta.playerId);
      if (seat) {
        seat.connected = false;
        room.updatedAt = Date.now();
        this._broadcast(room);
      }
    }
  }

  getRoomState({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    return this.serializeForViewer(room, playerId);
  }

  updateConfig({
    code,
    playerId,
    playerToken,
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
    plusCardScale,
    pointTarget,
    drawMode,
    stackingRule,
    openingCardRule,
    unoPenalty,
    maxStackPenalty,
    fillWithBots,
    visibility
  } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);

    if (room.state.status !== 'LOBBY') {
      throw new UnoRuleError('Pengaturan hanya dapat diubah sebelum ronde dimulai.', 409);
    }

    if (maxPlayers !== undefined) {
      const nextMax = normalizeMaxPlayers(maxPlayers, room.maxPlayers);
      if (nextMax < room.state.players.length) {
        throw new UnoRuleError(
          `Kapasitas minimal ${room.state.players.length} pemain sesuai peserta yang sudah masuk.`,
          400
        );
      }
      room.maxPlayers = nextMax;
    }

    if (fillWithBots !== undefined) {
      room.fillWithBots = Boolean(fillWithBots);
    }

    if (visibility !== undefined) {
      room.visibility = normalizeRoomVisibility(visibility, room.visibility || 'public');
    }

    if ((finishMode === 'last_loser' || finishMode === 'last_holder') && room.maxPlayers < 3) {
      throw new UnoRuleError('Mode Sisa 1 Kalah hanya dapat digunakan untuk minimal 3 kursi pemain.', 400, 'INVALID_FINISH_MODE');
    }

    const resolvedFinishMode =
      room.maxPlayers < 3
        ? 'first_win'
        : finishMode !== undefined
          ? finishMode
          : room.state.config.finishMode;

    const prevCfg = room.state.config;
    const nextVariant = variant !== undefined ? variant : prevCfg.variant;
    const nextDeck = deckType !== undefined ? deckType : prevCfg.deckType;
    const deckChanged = nextDeck !== prevCfg.deckType;
    const nextMercy = mercyLimit !== undefined ? mercyLimit : prevCfg.mercyLimit;
    const mercyActivated = Number(prevCfg.mercyLimit) === 0 && Number(nextMercy) > 0;

    room.state.config = normalizeUnoConfig({
      variant: nextVariant,
      deckType: nextDeck,
      gameMode: gameMode !== undefined ? gameMode : prevCfg.gameMode,
      wildDraw4Rule: wildDraw4Rule !== undefined ? wildDraw4Rule : prevCfg.wildDraw4Rule,
      allowStacking: allowStacking !== undefined ? allowStacking : prevCfg.allowStacking,
      initialHandSize: initialHandSize !== undefined ? initialHandSize : prevCfg.initialHandSize,
      finishMode: resolvedFinishMode,
      turnSeconds: turnSeconds !== undefined ? turnSeconds : prevCfg.turnSeconds,
      mercyLimit: nextMercy,
      enable07Rules: enable07Rules !== undefined ? enable07Rules : prevCfg.enable07Rules,
      plusCardScale: plusCardScale !== undefined ? plusCardScale : prevCfg.plusCardScale,
      pointTarget: pointTarget !== undefined ? pointTarget : deckChanged ? undefined : prevCfg.pointTarget,
      drawMode: drawMode !== undefined ? drawMode : prevCfg.drawMode,
      stackingRule: stackingRule !== undefined ? stackingRule : prevCfg.stackingRule,
      openingCardRule:
        openingCardRule !== undefined ? openingCardRule : deckChanged ? undefined : prevCfg.openingCardRule,
      unoPenalty: unoPenalty !== undefined ? unoPenalty : prevCfg.unoPenalty,
      maxStackPenalty:
        maxStackPenalty !== undefined ? maxStackPenalty : mercyActivated ? undefined : prevCfg.maxStackPenalty
    });

    room.state.stateVersion += 1;
    room.updatedAt = Date.now();
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  setReady({ code, playerId, playerToken, ready } = {}) {
    const room = this._getRoom(code);
    const idx = this._requireAuth(room, playerId, playerToken);
    if (room.state.status !== 'LOBBY') {
      throw new UnoRuleError('Status siap hanya dapat diubah saat berada di ruang tunggu.', 409, 'INVALID_STATE');
    }
    const player = room.state.players[idx];
    if (player.id === room.hostPlayerId) {
      player.ready = true;
    } else {
      player.ready = ready === undefined ? !player.ready : Boolean(ready);
    }
    room.state.stateVersion += 1;
    room.updatedAt = Date.now();
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  kickPlayer({ code, playerId, playerToken, targetPlayerId } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.state.status !== 'LOBBY') {
      throw new UnoRuleError('Pemain hanya dapat dikeluarkan (kick) saat berada di ruang tunggu.', 409, 'INVALID_STATE');
    }
    const targetId = typeof targetPlayerId === 'string' ? targetPlayerId.trim() : '';
    if (!targetId) {
      throw new UnoRuleError('Pilih pemain yang ingin dikeluarkan.', 400, 'INVALID_TARGET');
    }
    if (targetId === room.hostPlayerId) {
      throw new UnoRuleError('Host tidak dapat mengeluarkan dirinya sendiri.', 400, 'CANNOT_KICK_HOST');
    }
    const targetIdx = room.state.players.findIndex((p) => p.id === targetId);
    if (targetIdx === -1) {
      throw new UnoRuleError('Pemain tidak ditemukan di ruang tunggu.', 404, 'TARGET_NOT_FOUND');
    }

    const [removed] = room.state.players.splice(targetIdx, 1);
    room.tokens.delete(targetId);
    clearPlayerChatCursor(room, targetId);

    // Notify and close any active SSE connections belonging to the kicked player
    for (const [listener, meta] of [...room.listeners.entries()]) {
      if (meta.playerId === targetId) {
        room.listeners.delete(listener);
        try {
          listener('kicked', {
            code: room.code,
            playerId: targetId,
            message: 'Anda telah dikeluarkan dari room oleh Host.'
          });
        } catch {
          // Ignore write errors on closing stream
        }
      }
    }

    room.state.stateVersion += 1;
    room.updatedAt = Date.now();
    this._broadcast(room);
    return {
      room: this.serializeForViewer(room, playerId),
      kickedPlayerId: removed.id,
      kickedPlayerName: removed.name
    };
  }

  startGame({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);

    if (room.state.status !== 'LOBBY') {
      throw new UnoRuleError('Pertandingan sedang atau sudah berjalan.', 409);
    }

    // Strip stale bot placeholders and optionally fill up to maxPlayers with Bots
    room.state.players = room.state.players.filter((p) => !p.isBot);
    if (room.fillWithBots) {
      let botNum = 1;
      while (room.state.players.length < room.maxPlayers) {
        const botName = `Bot UNO ${botNum}`;
        room.state.players.push({
          id: generateId('bot'),
          name: botName,
          isBot: true,
          hand: [],
          hasCalledUno: false,
          score: 0,
          wins: room.botWins?.get(botName) || 0,
          surrendered: false,
          finished: false,
          finishRank: null,
          ready: true,
          connected: true,
          consecutiveTimeouts: 0
        });
        botNum += 1;
      }
    }

    if (room.state.players.length < 2) {
      throw new UnoRuleError(
        'Minimal 2 pemain untuk mulai. Tunggu teman bergabung atau aktifkan opsi Isi Kursi Kosong dengan Bot.',
        400
      );
    }

    if (room.state.config?.finishMode === 'last_loser' && room.state.players.length < 3) {
      throw new UnoRuleError(
        'Mode Sisa 1 Kalah membutuhkan minimal 3 pemain di meja. Tunggu teman lain, aktifkan Bot, atau pilih 1 Pemenang.',
        400,
        'MIN_PLAYERS_LAST_LOSER'
      );
    }

    const unreadyGuest = room.state.players.find(
      (p) => !p.isBot && p.id !== room.hostPlayerId && !p.ready
    );
    if (unreadyGuest) {
      throw new UnoRuleError(
        `Menunggu ${unreadyGuest.name} menekan tombol Siap sebelum memulai.`,
        409,
        'PLAYERS_NOT_READY'
      );
    }

    // Accept/reject pending requests unless room is already full
    if (room.state.players.length >= room.maxPlayers) {
      this._rejectPendingRequests(room, 'Kursi room sudah penuh.');
    }

    // Reset dealerIndex to last seat for round 1 so seat 0 plays first (unless opener overrides)
    room.state.dealerIndex = room.state.players.length - 1;
    room.state.roundNumber = 0;
    for (const p of room.state.players) {
      p.score = 0;
      p.surrendered = false;
      p.consecutiveTimeouts = 0;
    }

    startUnoRound(room.state, this.rng, { rotateDealer: false });
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  play({ code, playerId, playerToken, cardId, expectedVersion } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    this._assertVersion(room, expectedVersion);

    playCard(room.state, playerId, cardId, this.rng, { deferAutoPenalty: true });
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  chooseColor({ code, playerId, playerToken, color, expectedVersion } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    this._assertVersion(room, expectedVersion);

    chooseWildColor(room.state, playerId, color, this.rng, { deferAutoPenalty: true });
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  draw({ code, playerId, playerToken, expectedVersion } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    this._assertVersion(room, expectedVersion);

    drawOneCard(room.state, playerId, this.rng);
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  resolveDrawn({ code, playerId, playerToken, decision, expectedVersion } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    this._assertVersion(room, expectedVersion);

    if (decision === 'play') {
      playDrawnCard(room.state, playerId, this.rng, { deferAutoPenalty: true });
    } else if (decision === 'keep') {
      keepDrawnCard(room.state, playerId);
    } else {
      throw new UnoRuleError('Keputusan kartu harus play atau keep.', 400);
    }

    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  respondChallenge({ code, playerId, playerToken, action, cardId, expectedVersion } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    this._assertVersion(room, expectedVersion);

    respondToWild4(room.state, playerId, action, { cardId }, this.rng);
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  // Intentionally exempt from expectedVersion so out-of-turn UNO/Catch stays snappy
  callUno({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);

    const res = callUno(room.state, playerId);
    if (res.called) {
      room.updatedAt = Date.now();
      this._syncTimers(room);
      this._broadcast(room);
    }
    return this.serializeForViewer(room, playerId);
  }

  // Intentionally exempt from expectedVersion
  catchUno({ code, playerId, playerToken, targetId } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);

    catchUno(room.state, playerId, targetId, this.rng);
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  nextRound({ code, playerId, playerToken, expectedVersion } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    this._assertVersion(room, expectedVersion);

    if (room.state.status !== 'ROUND_OVER') {
      throw new UnoRuleError('Ronde berikutnya hanya bisa dimulai saat status ROUND_OVER.', 409);
    }
    if (getActivePlayerCount(room.state.players) < 2) {
      throw new UnoRuleError('Tidak cukup pemain aktif untuk memulai ronde berikutnya.', 400);
    }

    startUnoRound(room.state, this.rng, { rotateDealer: true });
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  rematch({ code, playerId, playerToken, expectedVersion } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    this._assertVersion(room, expectedVersion);

    if (room.state.status !== 'GAME_OVER') {
      throw new UnoRuleError('Kembali ke lobi hanya tersedia setelah pertandingan selesai.', 409);
    }

    this._clearRoomTimers(room);
    room.botWins = room.botWins || new Map();
    for (const p of room.state.players) {
      if (p.isBot && p.name) {
        room.botWins.set(p.name, p.wins || 0);
      }
    }
    room.state.players = room.state.players.filter((p) => !p.isBot && room.tokens.has(p.id));
    resetMatchToLobby(room.state);
    room.updatedAt = Date.now();
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  returnToLobby({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);

    if (room.state.status === 'LOBBY') {
      return this.serializeForViewer(room, playerId);
    }

    this._clearRoomTimers(room);
    room.botWins = room.botWins || new Map();
    for (const p of room.state.players) {
      if (p.isBot && p.name) {
        room.botWins.set(p.name, p.wins || 0);
      }
    }
    room.state.players = room.state.players.filter((p) => !p.isBot && room.tokens.has(p.id));
    resetMatchToLobby(room.state);
    for (const p of room.state.players) {
      if ('ready' in p) p.ready = false;
    }
    room.updatedAt = Date.now();
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  surrender({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);

    if (['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4'].includes(room.state.status)) {
      surrenderPlayer(room.state, playerId, this.rng);
      this._reassignHost(room);
      room.updatedAt = Date.now();
      this._syncTimers(room);
      this._broadcast(room);
    }
    return this.serializeForViewer(room, playerId);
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
      if (!this._hasAnyHumans(room)) continue;
      const host = room.state.players.find((p) => p.id === room.hostPlayerId) || room.state.players[0];
      const isLobby = room.state.status === 'LOBBY';
      const isFinalOver = room.state.status === 'FINAL_GAME_OVER';
      const cfg = room.state.config || {};
      rooms.push({
        code: room.code,
        gameId: UNO_GAME_ID,
        hostName: host?.name || 'Host',
        status: isLobby ? 'lobby' : isFinalOver ? 'finished' : 'playing',
        rawStatus: room.state.status,
        visibility: room.visibility === 'private' ? 'private' : 'public',
        playerCount: room.state.players.length,
        maxPlayers: room.maxPlayers,
        fillWithBots: Boolean(room.fillWithBots),
        variant: cfg.variant || 'classic',
        deckType: cfg.deckType || 'classic',
        gameMode: cfg.gameMode || 'quick',
        pointTarget: cfg.pointTarget || 500,
        finishMode: cfg.finishMode || 'first_win',
        mercyLimit: cfg.mercyLimit || 0,
        allowStacking: Boolean(cfg.allowStacking),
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
    if (expectedGameId && expectedGameId !== UNO_GAME_ID) {
      throw new UnoRuleError(`Kode room ini bukan untuk permainan UNO (${UNO_GAME_ID}).`, 400, 'WRONG_GAME');
    }
    const room = this._getRoom(code);
    if (room.state.players.length >= room.maxPlayers) {
      throw new UnoRuleError('Room sudah penuh.', 409, 'ROOM_FULL');
    }
    const cleanName = sanitizeName(guestName, 'Tamu');
    this._pruneJoinRequests(room);
    let pendingCount = 0;
    for (const req of room.joinRequests.values()) {
      if (req.status === 'pending') pendingCount += 1;
    }
    if (pendingCount >= 12) {
      throw new UnoRuleError('Antrean permintaan masuk untuk room ini sedang penuh. Coba lagi sebentar.', 429, 'TOO_MANY_REQUESTS');
    }
    const requestId = generateId('req');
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
    const host = room.state.players.find((p) => p.id === room.hostPlayerId) || room.state.players[0];
    return {
      requestId,
      requestToken,
      status: 'pending',
      code: room.code,
      hostName: host?.name || 'Host'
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
    if (!timingSafeTokenEqual(req.token, requestToken)) {
      throw new UnoRuleError('Token permintaan tidak valid.', 401, 'UNAUTHORIZED');
    }
    if (req.status === 'approved' && req.approvedAuth) {
      return {
        status: 'approved',
        code: room.code,
        playerId: req.approvedAuth.playerId,
        playerToken: req.approvedAuth.playerToken,
        room: this.serializeForViewer(room, req.approvedAuth.playerId)
      };
    }
    if (req.status === 'rejected') {
      return {
        status: 'rejected',
        message: req.reason || 'Host menolak permintaan masuk Anda.'
      };
    }
    if (room.state.players.length >= room.maxPlayers) {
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
    if (!timingSafeTokenEqual(req.token, requestToken)) {
      throw new UnoRuleError('Token permintaan tidak valid.', 401, 'UNAUTHORIZED');
    }
    room.joinRequests.delete(req.id);
    room.updatedAt = Date.now();
    this._broadcast(room);
    return { ok: true };
  }

  respondJoinRequest({ code, playerId, playerToken, requestId, accept } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    this._pruneJoinRequests(room);
    const req = room.joinRequests.get(typeof requestId === 'string' ? requestId.trim() : '');
    if (!req || req.status !== 'pending') {
      throw new UnoRuleError('Permintaan masuk tidak ditemukan atau sudah diproses.', 404, 'REQUEST_NOT_FOUND');
    }
    if (!accept) {
      req.status = 'rejected';
      req.reason = 'Host menolak permintaan masuk Anda.';
      req.updatedAt = Date.now();
      room.updatedAt = Date.now();
      this._broadcast(room);
      return this.serializeForViewer(room, playerId);
    }
    if (room.state.players.length >= room.maxPlayers) {
      throw new UnoRuleError('Kursi room sudah penuh.', 409, 'ROOM_FULL');
    }
    const midGame = room.state.status !== 'LOBBY';
    const guestId = generateId('p');
    const guestToken = generateSecretToken();
    room.tokens.set(guestId, guestToken);
    markPlayerChatJoined(room, guestId);
    room.state.players.push({
      id: guestId,
      name: req.name,
      isBot: false,
      hand: [],
      hasCalledUno: false,
      score: 0,
      wins: 0,
      surrendered: false,
      waitingNextRound: midGame,
      finished: false,
      finishRank: null,
      ready: midGame,
      connected: true,
      consecutiveTimeouts: 0
    });
    req.status = 'approved';
    req.updatedAt = Date.now();
    req.approvedAuth = { playerId: guestId, playerToken: guestToken };
    room.state.stateVersion += 1;
    room.updatedAt = Date.now();
    this._broadcast(room);
    return this.serializeForViewer(room, playerId);
  }

  leaveRoom({ code, playerId, playerToken } = {}) {
    const room = this.rooms.get(normalizeCode(code));
    if (!room) return { ok: true };

    const idx = this._requireAuth(room, playerId, playerToken);
    room.tokens.delete(playerId);
    clearPlayerChatCursor(room, playerId);

    for (const [listener, meta] of room.listeners.entries()) {
      if (meta.playerId === playerId) {
        room.listeners.delete(listener);
      }
    }

    if (room.state.status === 'LOBBY') {
      room.state.players.splice(idx, 1);
      room.state.stateVersion += 1;
    } else {
      if (['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4'].includes(room.state.status)) {
        surrenderPlayer(room.state, playerId, this.rng);
      }
      const curId = room.state.players[room.state.currentPlayerIndex]?.id || null;
      const dealerId = room.state.players[room.state.dealerIndex]?.id || null;
      const removeIdx = room.state.players.findIndex((p) => p.id === playerId);
      if (removeIdx !== -1) {
        room.state.players.splice(removeIdx, 1);
      }
      if (Array.isArray(room.state.finishOrder)) {
        room.state.finishOrder = room.state.finishOrder.filter((id) => id !== playerId);
      }
      if (Array.isArray(room.state.unoVulnerablePlayerIds)) {
        room.state.unoVulnerablePlayerIds = room.state.unoVulnerablePlayerIds.filter((id) => id !== playerId);
        room.state.unoVulnerablePlayerId = room.state.unoVulnerablePlayerIds[0] || null;
      } else if (room.state.unoVulnerablePlayerId === playerId) {
        room.state.unoVulnerablePlayerId = null;
      }
      if (room.state.players.length === 0) {
        room.state.currentPlayerIndex = 0;
        room.state.dealerIndex = 0;
      } else {
        const nextCurIdx = curId ? room.state.players.findIndex((p) => p.id === curId) : -1;
        const nextDealerIdx = dealerId ? room.state.players.findIndex((p) => p.id === dealerId) : -1;
        room.state.currentPlayerIndex = nextCurIdx !== -1 ? nextCurIdx : 0;
        room.state.dealerIndex = nextDealerIdx !== -1 ? nextDealerIdx : 0;
      }
      room.state.stateVersion += 1;
    }

    if (!this._hasAnyHumans(room)) {
      this._clearRoomTimers(room);
      this.rooms.delete(room.code);
      return { ok: true, deleted: true };
    }

    this._reassignHost(room);
    room.updatedAt = Date.now();
    this._syncTimers(room);
    this._broadcast(room);
    return { ok: true };
  }

  sendEmote({ code, playerId, playerToken, emoteId }) {
    const room = this._getRoom(code);
    const idx = this._requireAuth(room, playerId, playerToken);
    const player = room.state.players[idx];
    const cleanEmote = typeof emoteId === 'string' ? emoteId.trim().toLowerCase() : '';
    if (!ALLOWED_EMOTE_IDS.has(cleanEmote)) {
      throw new UnoRuleError('Emote tidak dikenal.', 400, 'INVALID_EMOTE');
    }
    if (!room.emoteCooldowns) room.emoteCooldowns = new Map();
    const now = Date.now();
    const lastAt = room.emoteCooldowns.get(player.id) || 0;
    if (now - lastAt < 1200) {
      return { ok: true, throttled: true };
    }
    room.emoteCooldowns.set(player.id, now);
    room.emoteSeq = (room.emoteSeq || 0) + 1;
    const payload = {
      id: `${now}_${room.emoteSeq}`,
      playerId: player.id,
      playerName: player.name,
      emoteId: cleanEmote,
      at: now
    };
    for (const [listener] of room.listeners.entries()) {
      try {
        listener('emote', payload);
      } catch {
        // Ignore broken listener
      }
    }
    room.updatedAt = now;
    return { ok: true, emote: payload };
  }

  sendChat({ code, playerId, playerToken, message } = {}) {
    const room = this._getRoom(code);
    const idx = this._requireAuth(room, playerId, playerToken);
    const player = room.state.players[idx];
    return appendRoomChatMessage({
      room,
      playerId,
      senderName: player?.name || `Pemain ${idx + 1}`,
      senderSeat: idx,
      text: message,
      createError: (msg, status) =>
        new UnoRuleError(msg, status, status === 429 ? 'CHAT_THROTTLED' : 'INVALID_CHAT')
    });
  }

  sendVoiceSignal({ code, playerId, playerToken, kind, toPeer, data } = {}) {
    const room = this._getRoom(code);
    const idx = this._requireAuth(room, playerId, playerToken);
    const player = room.state.players[idx];
    return dispatchRoomVoiceSignal({
      room,
      playerId,
      senderName: player?.name || `Pemain ${idx + 1}`,
      senderSeat: idx,
      kind,
      toPeer,
      data,
      createError: (msg, status) => new UnoRuleError(msg, status, 'INVALID_VOICE')
    });
  }

  cleanupStaleRooms(maxAgeMs = 2 * 60 * 60 * 1000) {
    const now = Date.now();
    for (const [ticket, entry] of this.sseTickets.entries()) {
      if (now > entry.expiresAt) this.sseTickets.delete(ticket);
    }
    const cutoff = now - maxAgeMs;
    for (const [code, room] of this.rooms.entries()) {
      if (room.listeners.size === 0 && room.updatedAt < cutoff) {
        this._clearRoomTimers(room);
        this.rooms.delete(code);
      }
    }
  }

  dispose() {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.sseTickets.clear();
    for (const room of this.rooms.values()) {
      room.turnTimer = null;
      room.botTimer = null;
      room.botCatchTimer = null;
      room.autoPenaltyTimer = null;
      room.unoHoldTimer = null;
      room.listeners.clear();
      room.tokens.clear();
    }
    this.rooms.clear();
  }
}
