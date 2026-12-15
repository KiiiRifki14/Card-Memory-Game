import {
  SAMBUNG_KATA_GAME_ID,
  createInitialState,
  handleSurrender,
  handleTimeout,
  minWordLengthForState,
  normalizeConfig,
  recordWrongAttempt,
  serializePublicState,
  submitWord,
  validateConfigStrict
} from '../../../public/games/sambung-kata/engine.js';
import { normalizeWordInput } from '../../../public/games/sambung-kata/normalizer.js';
import { getBotThinkDelayMs } from '../../../public/games/sambung-kata/bot.js';
import { chooseServerBotWord } from './botSearch.js';
import {
  BoardRoomError,
  BoardRoomManagerBase,
  generateId,
  generateSecretToken,
  normalizeRoomVisibility,
  sanitizeName
} from '../../shared/roomBase.js';
import { ensureRoomChatState, markPlayerChatJoined } from '../../shared/roomChat.js';
import { getServerDictionaryDb } from './dictionary.js';
import { createWordValidator } from './wordValidator.js';
import { withDeadline } from '../../shared/asyncDeadline.js';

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
    if (options.dictionary) {
      this.dictionaryDb = options.dictionaryDb || null;
      this._dictionary = options.dictionary;
    } else {
      this.dictionaryDb = options.dictionaryDb || getServerDictionaryDb();
      this._dictionary = null;
    }
    this.wordValidator = options.wordValidator || (
      this.dictionaryDb ? createWordValidator({ db: this.dictionaryDb }) : null
    );
    this.validationTimeoutMs = Math.max(10, Math.min(6000, options.validationTimeoutMs || 6000));
    this.pendingMatchStats = new Map();
  }

  get dictionary() {
    return this._dictionary || this.dictionaryDb.dictionary;
  }

  _validateOrThrowConfig(rawConfig) {
    try {
      const merged = { ...rawConfig };
      if (this.dictionaryDb && !merged.streakConfig) {
        const dbStreak = this.dictionaryDb.getConfig('streakConfig', null);
        if (dbStreak) merged.streakConfig = dbStreak;
      }
      return validateConfigStrict(merged);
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
      validatingTurn: false,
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
            gameMode: room.config.gameMode,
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

  setTyping({ code, playerId, playerToken, word, roundNumber } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);
    const game = room.matchState;
    if (room.status !== 'playing' || !game || game.players[game.currentTurn]?.id !== playerId) {
      throw new BoardRoomError('Bukan giliranmu mengetik.', 403, 'NOT_YOUR_TURN');
    }
    if (roundNumber !== game.roundNumber) return { ok: true };
    const now = Date.now();
    if (room.typingDraft?.roundNumber === roundNumber && now - room.typingDraft.at < 100) return { ok: true };
    if (typeof word !== 'string' || word.length > 32) throw new BoardRoomError('Draf kata tidak valid.', 400, 'INVALID_DRAFT');
    const clean = word.replace(/[^a-zA-Z -]/g, '').slice(0, 32);
    room.typingDraft = { code: room.code, playerId, playerName: game.players[game.currentTurn].name, word: clean, roundNumber, at: now, expiresAt: now + 3000 };
    this._broadcastEvent(room, 'typing', room.typingDraft);
    return { ok: true };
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
    room.botSearchEpoch = (room.botSearchEpoch || 0) + 1;
    if (room.turnTimer) {
      this._clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.botTimer) {
      this._clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  _recordFinishedMatchStats(room) {
    if (!this.dictionaryDb || !room?.matchState || room.matchState.phase !== 'finished') return;
    if (room.matchState._statsRecorded) { this.flushPendingMatchStats(); return; }
    // Enqueue small summaries before touching a fallible dependency. Retain them
    // even if the room returns to the lobby; timer callbacks must never throw.
    const winnerId = room.matchState.winnerId;
    for (const p of room.matchState.players) {
      if (p.isBot) continue;
      this.pendingMatchStats.set(generateId('stats'), { key:p.name || p.id, name:p.name, summary:{
        totalCorrectAnswers: p.totalCorrectAnswers || p.wordsAccepted || 0,
        totalWrongAnswers: p.totalWrongAnswers || 0,
        highestStreak: p.highestStreak || 0,
        totalStreakBonus: p.totalStreakBonus || 0,
        newWordsFound: p.newWordsFound || 0,
        score: p.score || 0,
        won: p.id === winnerId,
        categoriesUsed: p.categoriesUsed || {},
        languagesUsed: p.languagesUsed || {}
      } });
    }
    room.matchState._statsRecorded = true;
    this.flushPendingMatchStats();
  }

  flushPendingMatchStats(limit = 20) {
    let processed = 0;
    for (const [id, job] of this.pendingMatchStats) {
      if (processed++ >= limit) return;
      try {
        this.dictionaryDb.recordMatchStats(job.key,job.name,job.summary);
        this.pendingMatchStats.delete(id);
      } catch {
        // The runtime recovery loop will retry; do not credit successful jobs twice.
        return;
      }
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
      if (room.validatingTurn) {
        room.turnTimer = this._trackTimeout(() => this._scheduleNextTurnOrBot(room), 250);
        return;
      }
      const res = handleTimeout(room.matchState, { now: Date.now() }, this.dictionary, this.rng);
      if (!res.changed) {
        this._scheduleNextTurnOrBot(room);
        return;
      }
      room.matchState = res.state;
      if (room.matchState.phase === 'finished') {
        room.status = 'finished';
        this._clearMatchTimers(room);
        this._recordFinishedMatchStats(room);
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
      room.botTimer = this._trackTimeout(async () => {
        if (!this.rooms.has(room.code) || room.status !== 'playing' || !room.matchState) return;
        if (room.clocksPaused) return;
        const cur = room.matchState.players[room.matchState.currentTurn];
        if (!cur || !cur.isBot) return;
        const searchState = room.matchState;
        const searchEpoch = room.botSearchEpoch;
        const isCurrent = () => this.rooms.has(room.code) && room.status === 'playing' && room.matchState === searchState && room.botSearchEpoch === searchEpoch && !room.clocksPaused;
        const word = await chooseServerBotWord(searchState, this.dictionary, room.config.botDifficulty, this.rng, {isCurrent}).catch(()=>null);
        if (!isCurrent()) return;
        if (!word) return;
        const res = submitWord(
          room.matchState,
          { playerId: cur.id, word, now: Date.now() },
          this.dictionary,
          this.rng
        );
        if (!res.ok) return;
        room.matchState = res.state;
        this.dictionaryDb?.incrementUsage(res.word);
        if (room.matchState.phase === 'finished') {
          room.status = 'finished';
          this._clearMatchTimers(room);
          this._recordFinishedMatchStats(room);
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
    if (this.pendingMatchStats.size >= 1000) {
      throw new BoardRoomError('Penyimpanan statistik belum pulih. Tunggu sebelum memulai pertandingan baru.',503,'DICTIONARY_UNAVAILABLE');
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

    const activeCfg = this._validateOrThrowConfig(room.config);
    room.config = activeCfg;
    const matchPlayers = this._buildMatchPlayers(room);
    room.matchState = createInitialState({
      mode: 'online',
      players: matchPlayers,
      config: activeCfg,
      dictionary: this.dictionary,
      rng: this.rng,
      now: Date.now()
    });
    room.status = 'playing';
    room.clocksPaused = false;
    room.pauseStartedAt = null;
    room.validatingTurn = false;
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

  async submitWord({ code, playerId, playerToken, word, actionId } = {}) {
    const room = this._getRoom(code);
    this._requireAuth(room, playerId, playerToken);

    const cleanActionId = typeof actionId === 'string' && actionId.trim()
      ? `${playerId}:${actionId.trim().slice(0, 64)}`
      : null;

    if (cleanActionId && room.idempotencyCache.has(cleanActionId)) {
      const cached = room.idempotencyCache.get(cleanActionId);
      if (cached.error) {
        throw new BoardRoomError(cached.error.message, cached.error.status, cached.error.code);
      }
      return this.serializeForViewer(room, playerId);
    }

    if (!room.matchState || room.status !== 'playing') {
      throw new BoardRoomError('Pertandingan tidak sedang aktif.', 409, 'INVALID_PHASE');
    }

    const activePlayer = room.matchState.players[room.matchState.currentTurn];
    if (!activePlayer || activePlayer.id !== playerId) {
      throw new BoardRoomError('Bukan giliranmu menjawab.', 403, 'NOT_YOUR_TURN');
    }

    const now = Date.now();
    if (room.matchState.turnDeadlineAt && now > room.matchState.turnDeadlineAt + 250) {
      throw new BoardRoomError('Waktu giliran sudah habis.', 409, 'TURN_EXPIRED');
    }

    if (room.validatingTurn) {
      throw new BoardRoomError('Jawaban sebelumnya sedang diverifikasi. Tunggu sebentar.', 409, 'VALIDATION_IN_PROGRESS');
    }

    const activeCfg = room.matchState.rulesSnapshot || room.matchState.config;
    const norm = normalizeWordInput(word, {
      allowMultiWord: Boolean(activeCfg?.allowMultiWord),
      allowHyphen: Boolean(activeCfg?.allowHyphen),
      maxLength: 24
    });
    if (!norm.ok) {
      throw new BoardRoomError(norm.message, 400, norm.code);
    }

    const minLen = minWordLengthForState(room.matchState);
    if (norm.length < minLen) {
      throw new BoardRoomError(`Kata minimal ${minLen} huruf.`, 400, 'WORD_TOO_SHORT');
    }
    if (!norm.alphaOnly.startsWith(room.matchState.requiredPrefix)) {
      throw new BoardRoomError(
        `Kata harus diawali '${String(room.matchState.requiredPrefix || '').toUpperCase()}'.`,
        400,
        'WRONG_PREFIX'
      );
    }
    if ((room.matchState.usedWords || []).includes(norm.normalizedWord)) {
      throw new BoardRoomError('Kata sudah dipakai di ronde ini.', 400, 'WORD_ALREADY_USED');
    }

    let preValidatedEntry = null;
    let isNewWord = false;
    let isFirstDiscoverer = false;

    const fastHit = this.dictionary.has(norm.normalizedWord, activeCfg);
    if (!fastHit && this.wordValidator) {
      const snapshotRound = room.matchState.roundNumber;
      const validationState = room.matchState;
      const validationToken = Symbol('validation');
      room.validationToken = validationToken;
      const checkStartedAt = Date.now();
      room.validatingTurn = true;
      try {
        let validation;
        try {
          validation = await withDeadline(() => this.wordValidator.validateCandidateWord(word, {
            config: activeCfg,
            actorId: activePlayer.name || playerId,
            persistenceTimeoutMs: 1500
          }), this.validationTimeoutMs);
        } finally {
          if (room.validationToken === validationToken) {
            room.validatingTurn = false;
            if (room.status === 'playing' && room.matchState === validationState && this.rooms.get(room.code) === room) {
              room.matchState.turnDeadlineAt += Math.max(0, Date.now() - checkStartedAt);
              this._scheduleNextTurnOrBot(room);
              this._touch(room);
              this._broadcastState(room);
            }
          }
        }

        if (
          !this.rooms.has(room.code) ||
          room.status !== 'playing' ||
          !room.matchState ||
          room.matchState.roundNumber !== snapshotRound ||
          room.matchState.currentTurnPlayerId !== playerId
        ) {
          throw new BoardRoomError('Kondisi giliran sudah berubah.', 409, 'TURN_CHANGED');
        }

        if (!validation.ok) {
          if (validation.temporary) {
            throw new BoardRoomError(validation.message, 503, validation.code);
          }
          room.matchState = recordWrongAttempt(room.matchState, { playerId });
          throw new BoardRoomError(validation.message, 400, validation.code);
        }

        preValidatedEntry = validation.entry || null;
        isNewWord = Boolean(validation.isNewWord);
        isFirstDiscoverer = Boolean(validation.isFirstDiscoverer);
      } finally {
        if (room.validationToken === validationToken) room.validatingTurn = false;
      }
    }

    const res = submitWord(
      room.matchState,
      {
        playerId,
        word,
        now: Date.now(),
        preValidatedEntry,
        isNewWord,
        isFirstDiscoverer
      },
      this.dictionary,
      this.rng
    );

    if (!res.ok) {
      const status = res.code === 'NOT_YOUR_TURN' ? 403 : (res.code === 'GAME_NOT_ACTIVE' ? 409 : 400);
      room.matchState = recordWrongAttempt(room.matchState, { playerId });
      throw new BoardRoomError(res.message, status, res.code);
    }

    room.matchState = res.state;
    this.dictionaryDb?.incrementUsage(res.word);

    if (cleanActionId) {
      if (room.idempotencyCache.size >= 120) {
        const firstKey = room.idempotencyCache.keys().next().value;
        room.idempotencyCache.delete(firstKey);
      }
      room.idempotencyCache.set(cleanActionId, { ok: true, revision: room.matchState.revision });
    }

    if (room.matchState.phase === 'finished') {
      room.status = 'finished';
      this._clearMatchTimers(room);
      this._recordFinishedMatchStats(room);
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
        this._recordFinishedMatchStats(room);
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
          this._recordFinishedMatchStats(room);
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
    if (room.status === 'finished') return;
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
    room.validatingTurn = false;
    room.players = room.players.filter((player) => room.tokens.has(player.id));
    return super.returnToLobby(args);
  }
}
