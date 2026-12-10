import {
  SAMBUNG_KATA_GAME_ID,
  createInitialState,
  handleSurrender,
  handleTimeout,
  normalizeConfig,
  serializePublicState,
  submitWord,
  validateConfigStrict
} from '../../../public/games/sambung-kata/engine.js';
import { chooseBotWord, getBotThinkDelayMs } from '../../../public/games/sambung-kata/bot.js';
import {
  BoardRoomError,
  BoardRoomManagerBase,
  generateId,
  generateSecretToken,
  normalizeRoomVisibility,
  sanitizeName
} from '../../shared/roomBase.js';
import { ensureRoomChatState, markPlayerChatJoined } from '../../shared/roomChat.js';
import { getServerDictionary } from './dictionary.js';

export { BoardRoomError as SambungKataRoomError };

const PLAYER_COLORS = ['#C89B3C', '#2D7D46', '#B9382C', '#2B6CB0', '#8B5CF6', '#D97706'];

export class SambungKataRoomManager extends BoardRoomManagerBase {
  constructor(options = {}) {
    super({
      gameId: SAMBUNG_KATA_GAME_ID,
      gameName: 'Sambung Kata',
      minPlayers: 2,
      maxPlayersCap: 6,
      disconnectGraceMs: options.disconnectGraceMs || 45_000,
      ...options
    });
    this.dictionary = options.dictionary || getServerDictionary();
  }

  _validateOrThrowConfig(rawConfig) {
    try {
      return validateConfigStrict(rawConfig);
    } catch (err) {
      throw new BoardRoomError(
        err.message || 'Konfigurasi Sambung Kata tidak valid.',
        err.status || 400,
        err.code || 'INVALID_CONFIG'
      );
    }
  }

  createRoom({ hostName, maxPlayers = 4, visibility = 'public', config = {} } = {}) {
    if (this.rooms.size >= this.maxRooms) {
      throw new BoardRoomError('Kapasitas room Sambung Kata penuh.', 503, 'SERVER_FULL');
    }
    const code = this._generateRoomCode();
    const hostId = generateId('p');
    const hostToken = generateSecretToken(24);
    const now = Date.now();
    const clampedMax = Math.max(2, Math.min(6, Math.floor(Number(maxPlayers) || 4)));
    const validatedConfig = this._validateOrThrowConfig(config);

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
      clocksPaused: false,
      pauseStartedAt: null,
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

  listRooms() {
    return super.listRooms().map((item) => {
      const room = this.rooms.get(item.code);
      return room
        ? {
            ...item,
            prefixMode: room.config.prefixMode,
            turnTimerSeconds: room.config.turnTimerSeconds,
            initialLives: room.config.initialLives
          }
        : item;
    });
  }

  sanitizeGameState(matchState, viewerId) {
    if (!matchState) return null;
    return serializePublicState(matchState, { viewerId, now: Date.now() });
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
    room.config = this._validateOrThrowConfig(merged);
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  _buildMatchPlayers(room) {
    const humans = room.players.filter((p) => !p.isBot);
    const list = humans.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: false,
      connected: p.connected !== false
    }));
    if (room.config.fillWithBots) {
      let botNum = 1;
      while (list.length < room.maxPlayers) {
        list.push({
          id: `bot_sk_${botNum}`,
          name: `Bot Kayu ${botNum}`,
          isBot: true,
          connected: true
        });
        botNum += 1;
      }
    }
    return list;
  }

  _clearMatchTimers(room) {
    if (room.turnTimer) {
      this._clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.botTimer) {
      this._clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  _scheduleNextTurnOrBot(room) {
    this._clearMatchTimers(room);
    const state = room.matchState;
    if (!state || state.phase !== 'playing' || room.clocksPaused) return;
    const active = state.players[state.currentTurn];
    if (!active) return;

    const now = Date.now();
    const remainingMs = Math.max(50, (state.turnDeadlineAt || now) - now);

    room.turnTimer = this._trackTimeout(() => {
      if (!this.rooms.has(room.code) || room.status !== 'playing' || !room.matchState) return;
      if (room.clocksPaused) return;
      const res = handleTimeout(room.matchState, { now: Date.now() }, this.dictionary, this.rng);
      if (!res.changed) return;
      room.matchState = res.state;
      if (room.matchState.phase === 'finished') {
        room.status = 'finished';
        this._clearMatchTimers(room);
      } else {
        this._scheduleNextTurnOrBot(room);
      }
      this._touch(room);
      this._broadcastState(room);
    }, remainingMs);

    if (active.isBot) {
      const thinkMs = Math.min(
        Math.max(120, remainingMs - 250),
        getBotThinkDelayMs(room.config.botDifficulty, state.turnDurationMs, this.rng)
      );
      room.botTimer = this._trackTimeout(() => {
        if (!this.rooms.has(room.code) || room.status !== 'playing' || !room.matchState) return;
        if (room.clocksPaused) return;
        const cur = room.matchState.players[room.matchState.currentTurn];
        if (!cur || !cur.isBot) return;
        const word = chooseBotWord(room.matchState, this.dictionary, room.config.botDifficulty, this.rng);
        if (!word) return; // biarkan timeout alami berjalan jika bot kehabisan ide
        const res = submitWord(
          room.matchState,
          { playerId: cur.id, word, now: Date.now() },
          this.dictionary,
          this.rng
        );
        if (!res.ok) return;
        room.matchState = res.state;
        if (room.matchState.phase === 'finished') {
          room.status = 'finished';
          this._clearMatchTimers(room);
        } else {
          this._scheduleNextTurnOrBot(room);
        }
        this._touch(room);
        this._broadcastState(room);
      }, thinkMs);
    }
  }

  setClocksPaused(room, paused) {
    if (!room) return;
    const nextPaused = Boolean(paused);
    if (Boolean(room.clocksPaused) === nextPaused) return;
    room.clocksPaused = nextPaused;
    if (nextPaused) {
      room.pauseStartedAt = Date.now();
      this._clearMatchTimers(room);
      return;
    }
    if (room.pauseStartedAt && room.matchState?.turnDeadlineAt) {
      const delta = Math.max(0, Date.now() - room.pauseStartedAt);
      room.matchState.turnStartedAt += delta;
      room.matchState.turnDeadlineAt += delta;
    }
    room.pauseStartedAt = null;
    if (room.status === 'playing' && room.matchState?.phase === 'playing') {
      this._scheduleNextTurnOrBot(room);
    }
  }

  _startMatch(room, requiredStatus) {
    if (room.status !== requiredStatus) {
      throw new BoardRoomError('Fase room tidak cocok untuk memulai permainan.', 409, 'INVALID_PHASE');
    }
    const humans = room.players.filter((p) => !p.isBot);
    if (!room.config.fillWithBots && humans.length < 2) {
      throw new BoardRoomError('Minimal 2 pemain atau aktifkan Bot Pengisi.', 400, 'CONFIG_INVALID');
    }
    if (requiredStatus === 'lobby' && !room.tournament?.isTournamentRoom) {
      const notReady = humans.find((p) => p.id !== room.hostPlayerId && !p.ready);
      if (notReady) {
        throw new BoardRoomError(`${notReady.name} belum menekan tombol Siap.`, 409, 'INVALID_PHASE');
      }
    }

    const matchPlayers = this._buildMatchPlayers(room);
    room.matchState = createInitialState({
      mode: 'online',
      players: matchPlayers,
      config: room.config,
      dictionary: this.dictionary,
      rng: this.rng,
      now: Date.now()
    });
    room.status = 'playing';
    room.clocksPaused = false;
    room.pauseStartedAt = null;
    room.idempotencyCache.clear();
    this._scheduleNextTurnOrBot(room);
    this._touch(room);
    this._broadcastState(room);
  }

  startGame({ code, playerId, playerToken, config } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    if (config && typeof config === 'object' && room.status === 'lobby') {
      room.config = this._validateOrThrowConfig({ ...room.config, ...config });
    }
    this._startMatch(room, 'lobby');
    return this.serializeForViewer(room, playerId);
  }

  rematch({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireHost(room, playerId, playerToken);
    this._startMatch(room, 'finished');
    return this.serializeForViewer(room, playerId);
  }

  submitWord({ code, playerId, playerToken, word } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (!room.matchState || room.status !== 'playing') {
      throw new BoardRoomError('Pertandingan tidak sedang aktif.', 409, 'INVALID_PHASE');
    }
    const res = submitWord(
      room.matchState,
      { playerId, word, now: Date.now() },
      this.dictionary,
      this.rng
    );
    if (!res.ok) {
      const status = res.code === 'NOT_YOUR_TURN' ? 403 : (res.code === 'GAME_NOT_ACTIVE' ? 409 : 400);
      throw new BoardRoomError(res.message, status, res.code);
    }
    room.matchState = res.state;
    if (room.matchState.phase === 'finished') {
      room.status = 'finished';
      this._clearMatchTimers(room);
    } else {
      this._scheduleNextTurnOrBot(room);
    }
    this._touch(room);
    this._broadcastState(room);
    return this.serializeForViewer(room, playerId);
  }

  surrender({ code, playerId, playerToken } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    if (!room.matchState || room.status !== 'playing') {
      throw new BoardRoomError('Pertandingan tidak sedang berlangsung.', 409, 'INVALID_PHASE');
    }
    const res = handleSurrender(room.matchState, { playerId, now: Date.now() });
    if (res.changed) {
      room.matchState = res.state;
      if (room.matchState.phase === 'finished') {
        room.status = 'finished';
        this._clearMatchTimers(room);
      } else {
        this._scheduleNextTurnOrBot(room);
      }
      this._touch(room);
      this._broadcastState(room);
    }
    return this.serializeForViewer(room, playerId);
  }

  onPlayerSurrenderOrLeaveInGame(room, playerId) {
    const player = room.players.find((item) => item.id === playerId);
    if (player) {
      player.connected = false;
      room.tokens.delete(playerId);
      for (const listener of room.listeners) {
        if (listener.viewerId === playerId) room.listeners.delete(listener);
      }
    }
    if (room.matchState && room.matchState.phase === 'playing') {
      const res = handleSurrender(room.matchState, { playerId, now: Date.now() });
      if (res.changed) {
        room.matchState = res.state;
        if (room.matchState.phase === 'finished') {
          room.status = 'finished';
          this._clearMatchTimers(room);
        } else {
          this._scheduleNextTurnOrBot(room);
        }
      }
    }
    const nextHost = room.players.find((item) => !item.isBot && room.tokens.has(item.id));
    if (!nextHost) {
      this.deleteRoom(room.code);
      return;
    }
    if (room.hostPlayerId === playerId) room.hostPlayerId = nextHost.id;
    this._touch(room);
    this._broadcastState(room);
  }

  onDisconnectGraceExpired(room, playerId) {
    if (room.status === 'lobby') {
      this._removePlayerFromLobby(room, playerId);
      return;
    }
    this.onPlayerSurrenderOrLeaveInGame(room, playerId);
  }

  returnToLobby(args) {
    const room = this._getRoom(args.code);
    this._requireHost(room, args.playerId, args.playerToken);
    room.clocksPaused = false;
    room.pauseStartedAt = null;
    room.players = room.players.filter((player) => room.tokens.has(player.id));
    return super.returnToLobby(args);
  }
}
