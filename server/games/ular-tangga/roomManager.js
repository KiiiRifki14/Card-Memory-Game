import crypto from 'node:crypto';
import {
  PLAYER_COLORS,
  SNAKES_GAME_ID,
  SnakesDomainError,
  applyAction,
  createInitialState,
  validateRulesSnapshot
} from '../../../public/games/ular-tangga/domain.js';
import {
  BoardRoomError,
  BoardRoomManagerBase,
  generateId,
  generateSecretToken,
  normalizeRoomVisibility,
  sanitizeName
} from '../../shared/roomBase.js';
import { ensureRoomChatState, markPlayerChatJoined } from '../../shared/roomChat.js';

export { BoardRoomError as SnakesRoomError };

export class UlarTanggaRoomManager extends BoardRoomManagerBase {
  constructor(options = {}) {
    super({
      gameId: SNAKES_GAME_ID,
      gameName: 'Ular Tangga Klasik',
      minPlayers: 2,
      maxPlayersCap: 6,
      botDelayMs: options.botDelayMs || 800,
      disconnectGraceMs: options.disconnectGraceMs || 45_000,
      ...options
    });
    this.botDelayMs = options.botDelayMs || 800;
  }

  createRoom({ hostName, maxPlayers = 4, visibility = 'public', config = {} } = {}) {
    if (this.rooms.size >= this.maxRooms) {
      throw new BoardRoomError('Kapasitas room Ular Tangga penuh.', 503, 'SERVER_FULL');
    }
    const code = this._generateRoomCode();
    const hostId = generateId('p');
    const hostToken = generateSecretToken(24);
    const now = Date.now();
    const clampedMax = Math.max(2, Math.min(6, Math.floor(Number(maxPlayers) || 4)));
    const validatedConfig = validateRulesSnapshot(config);
    validatedConfig.fillWithBots = Boolean(config.fillWithBots);

    const room = {
      code,
      status: 'lobby',
      visibility: normalizeRoomVisibility(visibility, 'public'),
      maxPlayers: clampedMax,
      hostPlayerId: hostId,
      players: [
        {
          id: hostId,
          name: sanitizeName(hostName, 'Pemain 1'),
          isBot: false,
          ready: true,
          connected: true,
          color: PLAYER_COLORS[0]
        }
      ],
      tokens: new Map([[hostId, hostToken]]),
      listeners: new Set(),
      joinRequests: new Map(),
      disconnectTimers: new Map(),
      idempotencyCache: new Map(),
      config: validatedConfig,
      matchState: null,
      turnTimer: null,
      botTimer: null,
      createdAt: now,
      updatedAt: now
    };
    ensureRoomChatState(room);
    markPlayerChatJoined(room, hostId);
    this.rooms.set(code, room);

    return {
      code,
      gameId: this.gameId,
      playerId: hostId,
      playerToken: hostToken,
      playerIndex: 0,
      room: this.serializeForViewer(room, hostId)
    };
  }

  getRoomState({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    return this.serializeForViewer(room, playerId);
  }

  updateConfig({ code, playerId, playerToken, maxPlayers, visibility, config = {}, ...rest }) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Aturan hanya dapat diubah di lobi.', 409, 'INVALID_PHASE');
    }
    if (maxPlayers !== undefined) {
      const nextMax = Math.max(2, Math.min(6, Math.floor(Number(maxPlayers) || room.maxPlayers)));
      if (nextMax < room.players.length) {
        throw new BoardRoomError('Maksimum pemain tidak boleh lebih kecil dari jumlah pemain saat ini.', 400, 'CONFIG_INVALID');
      }
      room.maxPlayers = nextMax;
    }
    if (visibility !== undefined) {
      room.visibility = normalizeRoomVisibility(visibility, room.visibility);
    }
    const merged = { ...room.config, ...rest, ...(config || {}) };
    const validated = validateRulesSnapshot(merged);
    validated.fillWithBots = Boolean(merged.fillWithBots);
    room.config = validated;
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  _buildMatchPlayers(room) {
    const humans = room.players.filter((p) => !p.isBot);
    const list = humans.map((p, idx) => ({
      id: p.id,
      name: p.name,
      isBot: false,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length]
    }));
    if (room.config.fillWithBots) {
      let botNum = 1;
      while (list.length < room.maxPlayers) {
        const idx = list.length;
        list.push({
          id: `bot_snakes_${botNum}`,
          name: `Bot ${botNum}`,
          isBot: true,
          color: PLAYER_COLORS[idx % PLAYER_COLORS.length]
        });
        botNum += 1;
      }
    }
    return list;
  }

  _scheduleNextTurnOrBot(room) {
    this._clearTimeout(room.turnTimer);
    this._clearTimeout(room.botTimer);
    const state = room.matchState;
    if (!state || state.phase === 'GAME_OVER') return;
    const active = state.players[state.currentPlayerIndex];
    if (!active) return;

    const triggerRoll = () => {
      if (!this.rooms.has(room.code) || !room.matchState || room.matchState.phase === 'GAME_OVER') return;
      const cur = room.matchState.players[room.matchState.currentPlayerIndex];
      if (!cur) return;
      try {
        const rolled = crypto.randomInt(1, 7);
        const res = applyAction(
          room.matchState,
          { type: 'ROLL_DICE', playerId: cur.id, forcedDice: rolled },
          this.rng,
          Date.now()
        );
        room.matchState = res.state;
        if (room.matchState.phase === 'GAME_OVER') {
          room.status = 'finished';
        } else {
          this._scheduleNextTurnOrBot(room);
        }
        this._touch(room);
        this._broadcastState(room);
      } catch {
        // Ignore stale tick
      }
    };

    if (active.isBot) {
      room.botTimer = this._trackTimeout(triggerRoll, this.botDelayMs);
      return;
    }

    const timerSec = room.config.turnTimerSeconds;
    if (timerSec > 0) {
      room.turnTimer = this._trackTimeout(triggerRoll, timerSec * 1000);
    }
  }

  startGame({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Pertandingan Ular Tangga sudah dimulai.', 409, 'INVALID_PHASE');
    }
    const humans = room.players.filter((p) => !p.isBot);
    if (!room.config.fillWithBots && humans.length < 2) {
      throw new BoardRoomError('Minimal 2 pemain atau aktifkan Bot Pengisi.', 400, 'CONFIG_INVALID');
    }
    const notReady = humans.find((p) => p.id !== room.hostPlayerId && !p.ready);
    if (notReady) {
      throw new BoardRoomError(`${notReady.name} belum menekan tombol Siap.`, 409, 'INVALID_PHASE');
    }

    const matchPlayers = this._buildMatchPlayers(room);
    room.matchState = createInitialState(matchPlayers, room.config, {
      matchId: generateId('match'),
      rng: this.rng,
      nowMs: Date.now()
    });
    room.status = 'playing';
    room.idempotencyCache.clear();
    this._scheduleNextTurnOrBot(room);
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  rollDice({ code, playerId, playerToken, expectedRevision, actionId }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (!room.matchState || room.status !== 'playing') {
      throw new BoardRoomError('Pertandingan belum aktif.', 409, 'INVALID_PHASE');
    }
    const cached = this._getIdempotent(room, actionId);
    if (cached) return this.serializeForViewer(room, playerId);

    const rolled = crypto.randomInt(1, 7);
    let result;
    try {
      result = applyAction(
        room.matchState,
        { type: 'ROLL_DICE', playerId, forcedDice: rolled, expectedRevision },
        this.rng,
        Date.now()
      );
    } catch (err) {
      if (err instanceof SnakesDomainError) {
        throw new BoardRoomError(err.message, err.status, err.code);
      }
      throw err;
    }

    room.matchState = result.state;
    if (room.matchState.phase === 'GAME_OVER') {
      room.status = 'finished';
      this._clearTimeout(room.turnTimer);
      this._clearTimeout(room.botTimer);
    } else {
      this._scheduleNextTurnOrBot(room);
    }
    this._recordIdempotent(room, actionId, { ok: true, revision: room.matchState.revision });
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  surrender({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (!room.matchState || room.status !== 'playing') {
      throw new BoardRoomError('Pertandingan tidak sedang berjalan.', 409, 'INVALID_PHASE');
    }
    const res = applyAction(room.matchState, { type: 'FORFEIT', playerId }, this.rng, Date.now());
    room.matchState = res.state;
    if (room.matchState.phase === 'GAME_OVER') {
      room.status = 'finished';
      this._clearTimeout(room.turnTimer);
      this._clearTimeout(room.botTimer);
    } else {
      this._scheduleNextTurnOrBot(room);
    }
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  onDisconnectGraceExpired(room, playerId) {
    if (room.status === 'lobby') {
      this._removePlayerFromLobby(room, playerId);
      return;
    }
    if (!room.matchState || room.matchState.phase === 'GAME_OVER') return;

    const anyHumanLeft = room.players.some((p) => !p.isBot && p.connected);
    if (!anyHumanLeft && !room.config.keepRoomWithBots) {
      this.deleteRoom(room.code);
      return;
    }

    if (room.config.disconnectPolicy === 'FORFEIT') {
      try {
        const res = applyAction(room.matchState, { type: 'FORFEIT', playerId }, this.rng, Date.now());
        room.matchState = res.state;
        if (room.matchState.phase === 'GAME_OVER') {
          room.status = 'finished';
          this._clearTimeout(room.turnTimer);
          this._clearTimeout(room.botTimer);
        } else {
          this._scheduleNextTurnOrBot(room);
        }
        this._touch(room);
        this._broadcastState(room);
      } catch {
        // Ignore
      }
      return;
    }

    const target = room.matchState.players.find((p) => p.id === playerId);
    if (target && !target.isBot) {
      target.isBot = true;
      target.name = `${target.name} (Bot)`;
      this._scheduleNextTurnOrBot(room);
      this._touch(room);
      this._broadcastState(room);
    }
  }

  onPlayerSurrenderOrLeaveInGame(room, playerId) {
    if (room.matchState && room.matchState.phase !== 'GAME_OVER') {
      try {
        const res = applyAction(room.matchState, { type: 'FORFEIT', playerId }, this.rng, Date.now());
        room.matchState = res.state;
        if (room.matchState.phase === 'GAME_OVER') {
          room.status = 'finished';
          this._clearTimeout(room.turnTimer);
          this._clearTimeout(room.botTimer);
        } else {
          this._scheduleNextTurnOrBot(room);
        }
      } catch {
        // Ignore
      }
    }
    this._touch(room);
    this._broadcastState(room);
  }

  rematch({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (room.status !== 'finished') {
      throw new BoardRoomError('Rematch hanya tersedia setelah selesai.', 409, 'INVALID_PHASE');
    }
    const matchPlayers = this._buildMatchPlayers(room);
    room.matchState = createInitialState(matchPlayers, room.config, {
      matchId: generateId('match'),
      rng: this.rng,
      nowMs: Date.now()
    });
    room.status = 'playing';
    room.idempotencyCache.clear();
    this._scheduleNextTurnOrBot(room);
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }
}
