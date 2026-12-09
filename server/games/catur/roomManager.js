import {
  CATUR_GAME_ID,
  ChessDomainError,
  applyAction,
  applyTimeout,
  createInitialState,
  settleClock,
  validateRulesSnapshot
} from '../../../public/games/catur/domain.js';
import { chooseChessBotMove } from '../../../public/games/catur/bot.js';
import {
  BoardRoomError,
  BoardRoomManagerBase,
  generateId,
  generateSecretToken,
  normalizeRoomVisibility,
  sanitizeName
} from '../../shared/roomBase.js';
import { ensureRoomChatState, markPlayerChatJoined } from '../../shared/roomChat.js';

export { BoardRoomError as CaturRoomError };

export class CaturRoomManager extends BoardRoomManagerBase {
  constructor(options = {}) {
    super({
      gameId: CATUR_GAME_ID,
      gameName: 'Catur Kayu',
      minPlayers: 2,
      maxPlayersCap: 2,
      disconnectGraceMs: options.disconnectGraceMs || 60_000,
      ...options
    });
    this.botDelayMs = options.botDelayMs ?? 350;
  }

  createRoom({ hostName, visibility = 'public', config = {} } = {}) {
    if (this.rooms.size >= this.maxRooms) {
      throw new BoardRoomError('Kapasitas room Catur penuh.', 503, 'SERVER_FULL');
    }
    const code = this._generateRoomCode();
    const hostId = generateId('p');
    const hostToken = generateSecretToken(24);
    const now = Date.now();
    const rules = validateRulesSnapshot({ ...config, allowUndo: false });
    const validatedConfig = { ...rules, fillWithBots: !rules.tournamentMode && config?.fillWithBots === true };

    const room = {
      code,
      status: 'lobby',
      visibility: normalizeRoomVisibility(visibility, 'public'),
      maxPlayers: 2,
      hostPlayerId: hostId,
      players: [
        {
          id: hostId,
          name: sanitizeName(hostName, 'Pemain 1'),
          isBot: false,
          ready: true,
          connected: true,
          color: null,
          wins: 0,
          draws: 0
        }
      ],
      seriesDraws: 0,
      scoredMatchId: null,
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
    if (room.matchState && room.matchState.status === 'PLAYING' && room.matchState.clocks?.enabled) {
      const settled = settleClock(room.matchState.clocks, Date.now());
      if (settled.timedOut) {
        const res = applyTimeout(room.matchState, settled.timedOutColor, Date.now());
        room.matchState = res.state;
        this._finishMatch(room);
        this._broadcastState(room);
      }
    }
    return this.serializeForViewer(room, playerId);
  }

  _syncPlayerWinsToMatchState(room) {
    if (!room?.matchState || !Array.isArray(room.matchState.players)) return;
    for (const mp of room.matchState.players) {
      const rp = room.players.find((p) => p.id === mp.id);
      if (rp) {
        mp.wins = Number(rp.wins || 0);
        mp.draws = Number(rp.draws || 0);
      }
    }
  }

  _recordMatchOutcomeIfNeeded(room) {
    const ms = room?.matchState;
    if (!ms || ms.status === 'PLAYING') return;
    const matchKey = ms.matchId || `rev_${ms.revision}`;
    if (room.scoredMatchId === matchKey) return;
    room.scoredMatchId = matchKey;

    if (ms.winner === 'w' || ms.winner === 'b') {
      const winnerSeat = room.players.find((p) => p.color === ms.winner);
      if (winnerSeat) {
        winnerSeat.wins = (Number(winnerSeat.wins) || 0) + 1;
      }
    } else {
      room.seriesDraws = (Number(room.seriesDraws) || 0) + 1;
      for (const p of room.players) {
        p.draws = (Number(p.draws) || 0) + 1;
      }
    }
    this._syncPlayerWinsToMatchState(room);
  }

  _finishMatch(room) {
    room.status = 'finished';
    this._recordMatchOutcomeIfNeeded(room);
    this._clearTimeout(room.turnTimer);
    this._clearTimeout(room.botTimer);
    room.turnTimer = null;
    room.botTimer = null;
  }

  updateConfig({ code, playerId, playerToken, visibility, config = {}, ...rest }) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Aturan hanya dapat diubah di lobi.', 409, 'INVALID_PHASE');
    }
    if (visibility !== undefined) {
      room.visibility = normalizeRoomVisibility(visibility, room.visibility);
    }
    const merged = { ...room.config, ...rest, ...(config || {}), allowUndo: false, tournamentMode: room.config.tournamentMode };
    room.config = { ...validateRulesSnapshot(merged), fillWithBots: !merged.tournamentMode && merged.fillWithBots === true };
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  _assignColors(room, swapPrevious = false) {
    const [p0, p1] = room.players;
    if (swapPrevious && p0.color && p1.color) {
      const prev0 = p0.color;
      p0.color = p1.color;
      p1.color = prev0;
      return;
    }
    let hostColor = 'w';
    if (room.config.sideSelection === 'BLACK') hostColor = 'b';
    else if (room.config.sideSelection === 'RANDOM') hostColor = this.rng() < 0.5 ? 'w' : 'b';
    p0.color = hostColor;
    p1.color = hostColor === 'w' ? 'b' : 'w';
  }

  _scheduleTurnTimers(room) {
    this._clearTimeout(room.turnTimer);
    room.turnTimer = null;
    const state = room.matchState;
    this._clearTimeout(room.botTimer);
    room.botTimer = null;
    const active = state?.players.find((p) => p.color === state.turn);
    if (state?.status === 'PLAYING' && active?.isBot) {
      room.botTimer = this._trackTimeout(() => {
        room.botTimer = null;
        if (this.rooms.get(room.code) !== room || room.matchState !== state) return;
        const move = chooseChessBotMove(state, room.config.botDifficulty, {
          timeBudgetMs: { EASY: 30, MEDIUM: 65, HARD: 100, MASTER: 160 }[room.config.botDifficulty],
          rng: this.rng
        })?.move;
        if (move) this._applyRoomAction(room, active.id, { ...move, type: 'MOVE' });
      }, this.botDelayMs);
    }
    if (!state || state.status !== 'PLAYING' || !state.clocks?.enabled || !state.clocks.activeColor) {
      return;
    }
    const remaining =
      state.clocks.activeColor === 'w'
        ? state.clocks.whiteRemainingMs
        : state.clocks.blackRemainingMs;
    const delayMs = Math.max(50, remaining + 25);
    room.turnTimer = this._trackTimeout(() => {
      if (!this.rooms.has(room.code) || !room.matchState || room.matchState.status !== 'PLAYING') {
        return;
      }
      const now = Date.now();
      const settled = settleClock(room.matchState.clocks, now);
      if (settled.timedOut) {
        const res = applyTimeout(room.matchState, settled.timedOutColor, now);
        room.matchState = res.state;
        this._finishMatch(room);
        this._touch(room);
        this._broadcastState(room);
      } else {
        room.matchState.clocks = settled.clock;
        this._scheduleTurnTimers(room);
      }
    }, delayMs);
  }

  startGame({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (room.status !== 'lobby') {
      throw new BoardRoomError('Pertandingan sudah berjalan.', 409, 'INVALID_PHASE');
    }
    if (room.players.length !== 2 && !room.config.fillWithBots) {
      throw new BoardRoomError('Catur membutuhkan 2 pemain untuk memulai.', 400, 'CONFIG_INVALID');
    }
    const notReady = room.players.find((p) => p.id !== room.hostPlayerId && !p.ready);
    if (notReady) {
      throw new BoardRoomError(`${notReady.name} belum menekan tombol Siap.`, 409, 'INVALID_PHASE');
    }
    if (room.players.length === 1) {
      room.players.push({ id: 'bot_catur', name: 'Bot Catur', isBot: true, ready: true, connected: true, wins: 0, draws: 0 });
    }

    this._assignColors(room, false);
    const now = Date.now();
    room.scoredMatchId = null;
    room.matchState = createInitialState(room.players, room.config, {
      matchId: generateId('match'),
      nowMs: now
    });
    this._syncPlayerWinsToMatchState(room);
    room.status = room.matchState.status === 'PLAYING' ? 'playing' : 'finished';
    room.idempotencyCache.clear();
    this._scheduleTurnTimers(room);
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  performAction({ code, playerId, playerToken, action }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (!room.matchState || room.status === 'lobby') {
      throw new BoardRoomError('Pertandingan belum dimulai.', 409, 'INVALID_PHASE');
    }

    const actionId = action?.actionId;
    const cached = this._getIdempotent(room, actionId);
    if (cached) {
      return this.serializeForViewer(room, playerId);
    }

    this._applyRoomAction(room, playerId, action);
    return this.serializeForViewer(room, playerId);
  }

  _applyRoomAction(room, playerId, action) {
    let result;
    try {
      result = applyAction(room.matchState, { ...action, actorId: playerId }, Date.now());
    } catch (err) {
      if (err instanceof ChessDomainError) {
        throw new BoardRoomError(err.message, err.status, err.code);
      }
      throw err;
    }

    room.matchState = result.state;
    if (room.matchState.status !== 'PLAYING') {
      this._finishMatch(room);
    } else {
      this._scheduleTurnTimers(room);
    }

    this._recordIdempotent(room, action?.actionId, { ok: true, revision: room.matchState.revision });
    this._touch(room);
    this._broadcastState(room);
  }

  surrender({ code, playerId, playerToken }) {
    return this.performAction({
      code,
      playerId,
      playerToken,
      action: { type: 'RESIGN' }
    });
  }

  onDisconnectGraceExpired(room, playerId) {
    if (room.status === 'lobby') {
      this._removePlayerFromLobby(room, playerId);
      return;
    }
    if (room.matchState && room.matchState.status === 'PLAYING') {
      const res = applyAction(room.matchState, { type: 'ABANDONMENT', actorId: playerId }, Date.now());
      room.matchState = res.state;
      this._finishMatch(room);
      this._touch(room);
      this._broadcastState(room);
    }
  }

  onPlayerSurrenderOrLeaveInGame(room, playerId) {
    if (room.matchState && room.matchState.status === 'PLAYING') {
      try {
        const res = applyAction(room.matchState, { type: 'RESIGN', actorId: playerId }, Date.now());
        room.matchState = res.state;
        this._finishMatch(room);
      } catch {
        // Ignore if already ended
      }
    }
    this._touch(room);
    this._broadcastState(room);
  }

  rematch({ code, playerId, playerToken }) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (room.status !== 'finished') {
      throw new BoardRoomError('Rematch hanya tersedia setelah pertandingan selesai.', 409, 'INVALID_PHASE');
    }
    if (room.players.length !== 2) {
      throw new BoardRoomError('Rematch membutuhkan 2 pemain.', 400, 'CONFIG_INVALID');
    }
    // Fair Rematch: automatically swap White/Black colors
    this._assignColors(room, true);
    const now = Date.now();
    room.scoredMatchId = null;
    room.matchState = createInitialState(room.players, room.config, {
      matchId: generateId('match'),
      nowMs: now
    });
    this._syncPlayerWinsToMatchState(room);
    room.status = room.matchState.status === 'PLAYING' ? 'playing' : 'finished';
    room.idempotencyCache.clear();
    this._scheduleTurnTimers(room);
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  sanitizeGameState(matchState) {
    if (!matchState) return null;
    // Strip heavy undoStack from network broadcast
    const { undoStack, ...clean } = matchState;
    return clean;
  }
}
