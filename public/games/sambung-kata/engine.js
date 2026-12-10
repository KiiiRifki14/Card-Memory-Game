export const SAMBUNG_KATA_GAME_ID = 'sambung-kata';

export const ALLOWED_TIMER_SECONDS = [10, 15, 25];
export const ALLOWED_INITIAL_LIVES = [2, 3, 5];
export const ALLOWED_BOT_DIFFICULTIES = ['santai', 'normal', 'cerdas'];

export const DEFAULT_CONFIG = Object.freeze({
  prefixMode: '1',
  turnTimerSeconds: 15,
  initialLives: 3,
  accelerateTimer: true,
  botDifficulty: 'normal',
  fillWithBots: false
});

function createConfigError(code, message) {
  const err = new Error(message);
  err.code = code;
  err.status = 400;
  return err;
}

export function normalizeConfig(raw = {}) {
  const prefixMode = String(raw?.prefixMode ?? DEFAULT_CONFIG.prefixMode) === '2' ? '2' : '1';
  const rawTimer = Number(raw?.turnTimerSeconds ?? DEFAULT_CONFIG.turnTimerSeconds);
  const turnTimerSeconds = ALLOWED_TIMER_SECONDS.includes(rawTimer) ? rawTimer : DEFAULT_CONFIG.turnTimerSeconds;
  const rawLives = Number(raw?.initialLives ?? DEFAULT_CONFIG.initialLives);
  const initialLives = ALLOWED_INITIAL_LIVES.includes(rawLives) ? rawLives : DEFAULT_CONFIG.initialLives;
  const accelerateTimer = raw?.accelerateTimer === undefined ? DEFAULT_CONFIG.accelerateTimer : Boolean(raw.accelerateTimer);
  const rawDiff = String(raw?.botDifficulty ?? DEFAULT_CONFIG.botDifficulty).trim().toLowerCase();
  const botDifficulty = ALLOWED_BOT_DIFFICULTIES.includes(rawDiff) ? rawDiff : DEFAULT_CONFIG.botDifficulty;
  const fillWithBots = Boolean(raw?.fillWithBots);

  return {
    prefixMode,
    turnTimerSeconds,
    initialLives,
    accelerateTimer,
    botDifficulty,
    fillWithBots
  };
}

export function validateConfigStrict(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createConfigError('INVALID_CONFIG', 'Konfigurasi Sambung Kata harus berupa objek.');
  }
  if (raw.prefixMode !== undefined && !['1', '2'].includes(String(raw.prefixMode))) {
    throw createConfigError('INVALID_PREFIX_MODE', 'Mode awalan harus 1 atau 2 huruf terakhir.');
  }
  if (raw.turnTimerSeconds !== undefined && !ALLOWED_TIMER_SECONDS.includes(Number(raw.turnTimerSeconds))) {
    throw createConfigError('INVALID_TIMER', 'Durasi giliran harus 10, 15, atau 25 detik.');
  }
  if (raw.initialLives !== undefined && !ALLOWED_INITIAL_LIVES.includes(Number(raw.initialLives))) {
    throw createConfigError('INVALID_LIVES', 'Nyawa awal harus 2, 3, atau 5.');
  }
  if (raw.botDifficulty !== undefined && !ALLOWED_BOT_DIFFICULTIES.includes(String(raw.botDifficulty).trim().toLowerCase())) {
    throw createConfigError('INVALID_BOT_DIFFICULTY', 'Kesulitan bot harus santai, normal, atau cerdas.');
  }
  return normalizeConfig(raw);
}

export function computeTurnDurationMs(config, successfulTurns = 0) {
  const base = Number(config?.turnTimerSeconds) || DEFAULT_CONFIG.turnTimerSeconds;
  const secs = config?.accelerateTimer
    ? Math.max(6, base - Math.floor(Math.max(0, successfulTurns) / 5))
    : base;
  return secs * 1000;
}

export function minWordLengthForState(state) {
  const prefixLen = state?.requiredPrefix?.length || (state?.config?.prefixMode === '2' ? 2 : 1);
  return Math.max(3, prefixLen + 1);
}

function findNextAliveIndex(players, fromIndex) {
  if (!Array.isArray(players) || !players.length) return 0;
  for (let offset = 1; offset <= players.length; offset += 1) {
    const idx = (fromIndex + offset) % players.length;
    if (players[idx]?.alive) return idx;
  }
  return fromIndex;
}

function buildPlacements(players, eliminatedOrder) {
  const alive = players.filter((p) => p.alive).sort((a, b) => (b.score - a.score) || (b.lives - a.lives));
  const eliminatedIds = [...(eliminatedOrder || [])].reverse();
  const out = alive.map((p) => p.id);
  for (const id of eliminatedIds) {
    if (!out.includes(id)) out.push(id);
  }
  for (const p of players) {
    if (!out.includes(p.id)) out.push(p.id);
  }
  return out;
}

function finalizeMatch(nextState, { endedBySurrender = false } = {}) {
  const alivePlayers = nextState.players.filter((p) => p.alive);
  const placements = buildPlacements(nextState.players, nextState.eliminatedOrder);
  const winnerPlayerId = alivePlayers.length === 1
    ? alivePlayers[0].id
    : (alivePlayers.length === 0 ? (placements[0] || null) : null);
  const winnerIdx = winnerPlayerId ? nextState.players.findIndex((p) => p.id === winnerPlayerId) : -1;

  nextState.phase = 'finished';
  nextState.winner = winnerIdx >= 0 ? winnerIdx : 'draw';
  nextState.winnerId = winnerPlayerId;
  nextState.winners = winnerPlayerId ? [winnerIdx] : [];
  nextState.placements = placements;
  nextState.endedBySurrender = Boolean(endedBySurrender);
  nextState.turnDeadlineAt = null;
  nextState.currentTurnPlayerId = null;
}

export function createInitialState({
  mode = 'solo',
  players,
  config = {},
  dictionary,
  rng = Math.random,
  now = Date.now()
}) {
  if (!dictionary) {
    throw new Error('Dictionary wajib disediakan untuk membuat state Sambung Kata.');
  }
  if (!Array.isArray(players) || players.length < 2 || players.length > 6) {
    throw new Error('Sambung Kata membutuhkan 2 hingga 6 pemain.');
  }

  const normalizedConfig = normalizeConfig(config);
  const prefixLen = normalizedConfig.prefixMode === '2' ? 2 : 1;
  const starter = dictionary.pickStarter(new Set(), rng, prefixLen);
  const requiredPrefix = starter.slice(-prefixLen);
  const turnDurationMs = computeTurnDurationMs(normalizedConfig, 0);

  const normalizedPlayers = players.map((p, idx) => ({
    id: String(p.id || `p${idx + 1}`),
    name: String(p.name || `Pemain ${idx + 1}`),
    isBot: Boolean(p.isBot),
    connected: p.connected !== false,
    ready: true,
    surrendered: false,
    lives: normalizedConfig.initialLives,
    maxLives: normalizedConfig.initialLives,
    score: 0,
    wordsAccepted: 0,
    streak: 0,
    lastWord: '',
    alive: true
  }));

  const starterEvent = {
    event: 'starter',
    word: starter,
    prefix: requiredPrefix,
    message: `Kata pemantik awal: "${starter.toUpperCase()}"`
  };

  return {
    gameId: SAMBUNG_KATA_GAME_ID,
    gameName: 'Sambung Kata',
    mode,
    config: normalizedConfig,
    phase: 'playing',
    players: normalizedPlayers,
    usedWords: [starter],
    currentWord: starter,
    requiredPrefix,
    currentTurn: 0,
    currentTurnPlayerId: normalizedPlayers[0].id,
    successfulTurns: 0,
    consecutiveTimeoutsOnCurrentWord: 0,
    roundNumber: 1,
    turnDurationMs,
    turnStartedAt: now,
    turnDeadlineAt: now + turnDurationMs,
    history: [starterEvent],
    lastEvent: starterEvent,
    eliminatedOrder: [],
    winner: null,
    winnerId: null,
    winners: [],
    placements: [],
    endedBySurrender: false
  };
}

export function validateWord(state, rawWord, dictionary) {
  if (!state || state.phase !== 'playing') {
    return { ok: false, code: 'GAME_NOT_ACTIVE', message: 'Permainan sedang tidak berlangsung.' };
  }
  const word = String(rawWord || '').trim().toLowerCase();
  if (!word || !/^[a-z]+$/.test(word)) {
    return { ok: false, code: 'INVALID_WORD_CHARS', message: 'Gunakan huruf alfabet A-Z saja tanpa spasi atau angka.' };
  }
  const minLen = minWordLengthForState(state);
  if (word.length < minLen) {
    return { ok: false, code: 'WORD_TOO_SHORT', message: `Kata minimal ${minLen} huruf.` };
  }
  if (!word.startsWith(state.requiredPrefix)) {
    return {
      ok: false,
      code: 'WRONG_PREFIX',
      message: `Kata harus diawali '${String(state.requiredPrefix || '').toUpperCase()}'.`
    };
  }
  const usedSet = new Set(state.usedWords || []);
  if (usedSet.has(word)) {
    return { ok: false, code: 'WORD_ALREADY_USED', message: 'Kata sudah dipakai di ronde ini.' };
  }
  if (!dictionary?.has(word)) {
    return { ok: false, code: 'WORD_NOT_IN_DICTIONARY', message: 'Kata tidak ditemukan di kamus Meja Main.' };
  }
  return { ok: true, word };
}

function cloneState(state) {
  return {
    ...state,
    config: { ...state.config },
    players: state.players.map((p) => ({ ...p })),
    usedWords: [...state.usedWords],
    history: state.history.map((item) => ({ ...item })),
    eliminatedOrder: [...(state.eliminatedOrder || [])],
    winners: [...(state.winners || [])],
    placements: [...(state.placements || [])],
    lastEvent: state.lastEvent ? { ...state.lastEvent } : null
  };
}

export function submitWord(state, { playerId, word, now = Date.now() }, dictionary, rng = Math.random) {
  if (!state || state.phase !== 'playing') {
    return { ok: false, code: 'GAME_NOT_ACTIVE', message: 'Permainan sudah selesai atau belum dimulai.', state };
  }
  const currentPlayer = state.players[state.currentTurn];
  if (!currentPlayer || currentPlayer.id !== playerId) {
    return { ok: false, code: 'NOT_YOUR_TURN', message: 'Bukan giliranmu menjawab.', state };
  }

  const check = validateWord(state, word, dictionary);
  if (!check.ok) {
    return { ...check, state };
  }

  const next = cloneState(state);
  const player = next.players[next.currentTurn];
  const cleanWord = check.word;
  const elapsedMs = Math.max(0, now - (next.turnStartedAt || now));
  const basePoints = 10;
  const lengthBonus = Math.min(10, Math.max(0, cleanWord.length - 4) * 2);
  const speedBonus = elapsedMs < 4000 ? 5 : 0;
  const points = basePoints + lengthBonus + speedBonus;

  next.usedWords.push(cleanWord);
  player.score += points;
  player.wordsAccepted += 1;
  player.streak += 1;
  player.lastWord = cleanWord;

  next.successfulTurns += 1;
  next.consecutiveTimeoutsOnCurrentWord = 0;

  const prefixLen = next.config.prefixMode === '2' ? 2 : 1;
  let nextWord = cleanWord;
  let nextPrefix = cleanWord.slice(-prefixLen);
  let deadEndReset = false;

  const wordEvent = {
    event: 'word',
    word: cleanWord,
    playerId: player.id,
    playerName: player.name,
    points,
    speedBonus: speedBonus > 0,
    message: `${player.name}: "${cleanWord.toUpperCase()}" (+${points})`
  };
  next.history.push(wordEvent);

  const usedSet = new Set(next.usedWords);
  const minLen = Math.max(3, prefixLen + 1);
  if (!dictionary.hasContinuation(nextPrefix, usedSet, minLen)) {
    const newStarter = dictionary.pickStarter(usedSet, rng, prefixLen);
    next.usedWords.push(newStarter);
    nextWord = newStarter;
    nextPrefix = newStarter.slice(-prefixLen);
    deadEndReset = true;
    const resetEvent = {
      event: 'dead_end_reset',
      word: newStarter,
      prefix: nextPrefix,
      message: `Akhiran buntu! Kata pemantik baru: "${newStarter.toUpperCase()}"`
    };
    next.history.push(resetEvent);
    next.lastEvent = resetEvent;
  } else {
    next.lastEvent = wordEvent;
  }

  if (next.history.length > 20) {
    next.history = next.history.slice(-20);
  }

  next.currentWord = nextWord;
  next.requiredPrefix = nextPrefix;
  next.currentTurn = findNextAliveIndex(next.players, next.currentTurn);
  next.currentTurnPlayerId = next.players[next.currentTurn]?.id || null;
  next.roundNumber += 1;
  next.turnDurationMs = computeTurnDurationMs(next.config, next.successfulTurns);
  next.turnStartedAt = now;
  next.turnDeadlineAt = now + next.turnDurationMs;

  return {
    ok: true,
    word: cleanWord,
    points,
    speedBonus: speedBonus > 0,
    deadEndReset,
    state: next
  };
}

export function handleTimeout(state, { now = Date.now() } = {}, dictionary, rng = Math.random) {
  if (!state || state.phase !== 'playing') {
    return { changed: false, state };
  }
  const next = cloneState(state);
  const player = next.players[next.currentTurn];
  if (!player) {
    finalizeMatch(next);
    return { changed: true, state: next };
  }

  player.lives = Math.max(0, player.lives - 1);
  player.streak = 0;
  const eliminated = player.lives === 0;
  if (eliminated) {
    player.alive = false;
    next.eliminatedOrder.push(player.id);
  }
  next.consecutiveTimeoutsOnCurrentWord += 1;

  const timeoutEvent = {
    event: 'timeout',
    playerId: player.id,
    playerName: player.name,
    livesLeft: player.lives,
    eliminated,
    message: eliminated
      ? `${player.name} kehabisan waktu & gugur!`
      : `${player.name} kehabisan waktu (-1 nyawa)`
  };
  next.history.push(timeoutEvent);
  next.lastEvent = timeoutEvent;

  const alivePlayers = next.players.filter((p) => p.alive);
  if (alivePlayers.length <= 1) {
    if (next.history.length > 20) next.history = next.history.slice(-20);
    finalizeMatch(next, { endedBySurrender: false });
    return { changed: true, state: next };
  }

  if (next.consecutiveTimeoutsOnCurrentWord >= 2 && dictionary) {
    const prefixLen = next.config.prefixMode === '2' ? 2 : 1;
    const usedSet = new Set(next.usedWords);
    const newStarter = dictionary.pickStarter(usedSet, rng, prefixLen);
    next.usedWords.push(newStarter);
    next.currentWord = newStarter;
    next.requiredPrefix = newStarter.slice(-prefixLen);
    next.consecutiveTimeoutsOnCurrentWord = 0;
    const staleEvent = {
      event: 'stale_reset',
      word: newStarter,
      prefix: next.requiredPrefix,
      message: `Dua kali habis waktu — kata diganti ke "${newStarter.toUpperCase()}"`
    };
    next.history.push(staleEvent);
    next.lastEvent = staleEvent;
  }

  if (next.history.length > 20) {
    next.history = next.history.slice(-20);
  }

  next.currentTurn = findNextAliveIndex(next.players, next.currentTurn);
  next.currentTurnPlayerId = next.players[next.currentTurn]?.id || null;
  next.roundNumber += 1;
  next.turnDurationMs = computeTurnDurationMs(next.config, next.successfulTurns);
  next.turnStartedAt = now;
  next.turnDeadlineAt = now + next.turnDurationMs;

  return { changed: true, state: next };
}

export function handleSurrender(state, { playerId, now = Date.now() } = {}) {
  if (!state || state.phase !== 'playing') {
    return { changed: false, state };
  }
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0 || !state.players[idx].alive) {
    return { changed: false, state };
  }

  const next = cloneState(state);
  const player = next.players[idx];
  const wasTurn = idx === next.currentTurn;
  player.surrendered = true;
  player.lives = 0;
  player.alive = false;
  player.streak = 0;
  next.eliminatedOrder.push(player.id);

  const surrenderEvent = {
    event: 'surrender',
    playerId: player.id,
    playerName: player.name,
    message: `${player.name} menyerah.`
  };
  next.history.push(surrenderEvent);
  next.lastEvent = surrenderEvent;
  if (next.history.length > 20) {
    next.history = next.history.slice(-20);
  }

  const alivePlayers = next.players.filter((p) => p.alive);
  if (alivePlayers.length <= 1) {
    finalizeMatch(next, { endedBySurrender: true });
    return { changed: true, state: next };
  }

  if (wasTurn) {
    next.currentTurn = findNextAliveIndex(next.players, next.currentTurn);
    next.currentTurnPlayerId = next.players[next.currentTurn]?.id || null;
    next.roundNumber += 1;
    next.turnDurationMs = computeTurnDurationMs(next.config, next.successfulTurns);
    next.turnStartedAt = now;
    next.turnDeadlineAt = now + next.turnDurationMs;
  }

  return { changed: true, state: next };
}

export function serializePublicState(state, { viewerId = null, now = Date.now() } = {}) {
  if (!state) return null;
  const { usedWords, ...rest } = state;
  const yourIndex = viewerId ? state.players.findIndex((p) => p.id === viewerId) : -1;
  const turnRemainingMs = state.turnDeadlineAt ? Math.max(0, state.turnDeadlineAt - now) : 0;
  return {
    ...rest,
    usedWordsCount: Array.isArray(usedWords) ? usedWords.length : 0,
    turnRemainingMs,
    minWordLength: minWordLengthForState(state),
    yourIndex
  };
}
