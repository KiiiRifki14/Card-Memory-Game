import { AVAILABLE_CATEGORIES, matchesModeConfig } from './dictionary.js?v=6';
import { normalizeWordInput } from './normalizer.js?v=1';

export { AVAILABLE_CATEGORIES };

export const SAMBUNG_KATA_GAME_ID = 'sambung-kata';

export const GAME_MODES = ['bebas', 'klasik', 'santai', 'kategori', 'custom'];
export const ALLOWED_PREFIX_MODES = ['smart', '1', '2'];
export const SMART_TWO_LETTER_MIN_WORDS = 20;
export const MAX_WORD_LENGTH = 24;
export const ALLOWED_TIMER_SECONDS = [10, 15, 25];
export const ALLOWED_INITIAL_LIVES = [2, 3, 5];
export const ALLOWED_BOT_DIFFICULTIES = ['santai', 'normal', 'cerdas', 'master'];

const BOT_DIFFICULTY_ALIASES = {
  easy: 'santai',
  medium: 'normal',
  hard: 'cerdas',
  master: 'master'
};

export const DEFAULT_STREAK_CONFIG = Object.freeze({
  enabled: true,
  tiers: Object.freeze([
    { minStreak: 1, bonusPoints: 0, label: 'Normal' },
    { minStreak: 3, bonusPoints: 5, label: 'Nice Streak' },
    { minStreak: 5, bonusPoints: 10, label: 'On Fire' },
    { minStreak: 10, bonusPoints: 20, label: 'Unstoppable' },
    { minStreak: 15, bonusPoints: 30, label: 'Legendary' },
    { minStreak: 20, bonusPoints: 50, label: 'Godlike' }
  ]),
  maxBonusPerAnswer: 50,
  resetOnWrongAnswer: false,
  resetOnTimeout: true,
  resetOnSkip: true
});

export const DEFAULT_CONFIG = Object.freeze({
  prefixMode: 'smart',
  gameMode: 'bebas',
  allowedCategories: [],
  allowSlang: true,
  allowRegional: true,
  allowGeography: true,
  allowMultiWord: false,
  allowHyphen: false,
  allowProperNoun: true,
  allowNewWordValidation: true,
  streakEnabled: true,
  streakConfig: DEFAULT_STREAK_CONFIG,
  contributionRewardEnabled: true,
  contributionRewardPoints: 5,
  minWordLength: 3,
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

export function normalizeStreakConfig(raw, enabledOverride) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = enabledOverride !== undefined
    ? Boolean(enabledOverride)
    : (src.enabled === undefined ? DEFAULT_STREAK_CONFIG.enabled : Boolean(src.enabled));
  const rawMax = Number(src.maxBonusPerAnswer ?? DEFAULT_STREAK_CONFIG.maxBonusPerAnswer);
  const maxBonusPerAnswer = Number.isFinite(rawMax) ? Math.max(0, Math.min(200, rawMax)) : 50;

  let tiers = DEFAULT_STREAK_CONFIG.tiers.map((t) => ({ ...t }));
  if (Array.isArray(src.tiers) && src.tiers.length > 0) {
    const cleanTiers = src.tiers
      .filter((t) => t && Number.isFinite(Number(t.minStreak)) && Number.isFinite(Number(t.bonusPoints)))
      .map((t) => ({
        minStreak: Math.max(1, Math.floor(Number(t.minStreak))),
        bonusPoints: Math.max(0, Math.floor(Number(t.bonusPoints))),
        label: String(t.label || 'Streak').trim().slice(0, 28) || 'Streak'
      }))
      .sort((a, b) => a.minStreak - b.minStreak);
    if (cleanTiers.length > 0) tiers = cleanTiers;
  }

  return {
    enabled,
    tiers,
    maxBonusPerAnswer,
    resetOnWrongAnswer: src.resetOnWrongAnswer === undefined
      ? DEFAULT_STREAK_CONFIG.resetOnWrongAnswer
      : Boolean(src.resetOnWrongAnswer),
    resetOnTimeout: src.resetOnTimeout === undefined
      ? DEFAULT_STREAK_CONFIG.resetOnTimeout
      : Boolean(src.resetOnTimeout),
    resetOnSkip: src.resetOnSkip === undefined
      ? DEFAULT_STREAK_CONFIG.resetOnSkip
      : Boolean(src.resetOnSkip)
  };
}

export function computeStreakBonus(streak, streakConfig = DEFAULT_STREAK_CONFIG) {
  const cleanStreak = Math.max(0, Math.floor(Number(streak) || 0));
  const cfg = streakConfig && typeof streakConfig === 'object' ? streakConfig : DEFAULT_STREAK_CONFIG;
  if (!cfg.enabled || cleanStreak <= 0) {
    return { bonusPoints: 0, label: 'Normal', isMilestone: false };
  }
  const tiers = Array.isArray(cfg.tiers) && cfg.tiers.length ? cfg.tiers : DEFAULT_STREAK_CONFIG.tiers;
  let matched = tiers[0] || { minStreak: 1, bonusPoints: 0, label: 'Normal' };
  for (const tier of tiers) {
    if (cleanStreak >= tier.minStreak) {
      matched = tier;
    }
  }
  const maxCap = Number.isFinite(Number(cfg.maxBonusPerAnswer)) ? Number(cfg.maxBonusPerAnswer) : 50;
  const bonusPoints = Math.min(maxCap, Math.max(0, Number(matched.bonusPoints || 0)));
  const isMilestone = tiers.some((t) => t.minStreak === cleanStreak && t.bonusPoints > 0);
  return {
    bonusPoints,
    label: matched.label || 'Normal',
    isMilestone
  };
}

export function normalizeConfig(raw = {}) {
  const rawMode = String(raw?.prefixMode ?? DEFAULT_CONFIG.prefixMode).trim().toLowerCase();
  const prefixMode = ALLOWED_PREFIX_MODES.includes(rawMode) ? rawMode : DEFAULT_CONFIG.prefixMode;

  const rawGameMode = String(raw?.gameMode ?? DEFAULT_CONFIG.gameMode).trim().toLowerCase();
  const gameMode = GAME_MODES.includes(rawGameMode) ? rawGameMode : DEFAULT_CONFIG.gameMode;

  const allowedCategories = Array.isArray(raw?.allowedCategories)
    ? Array.from(new Set(raw.allowedCategories.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean))).slice(0, 64)
    : [];

  const allowSlang = raw?.allowSlang === undefined ? DEFAULT_CONFIG.allowSlang : Boolean(raw.allowSlang);
  const allowRegional = raw?.allowRegional === undefined ? DEFAULT_CONFIG.allowRegional : Boolean(raw.allowRegional);
  const allowGeography = raw?.allowGeography === undefined ? DEFAULT_CONFIG.allowGeography : Boolean(raw.allowGeography);
  const allowMultiWord = raw?.allowMultiWord === undefined ? DEFAULT_CONFIG.allowMultiWord : Boolean(raw.allowMultiWord);
  const allowHyphen = raw?.allowHyphen === undefined ? DEFAULT_CONFIG.allowHyphen : Boolean(raw.allowHyphen);
  const allowProperNoun = raw?.allowProperNoun === undefined ? DEFAULT_CONFIG.allowProperNoun : Boolean(raw.allowProperNoun);
  const allowNewWordValidation = raw?.allowNewWordValidation === undefined
    ? DEFAULT_CONFIG.allowNewWordValidation
    : Boolean(raw.allowNewWordValidation);

  const streakEnabled = raw?.streakEnabled === undefined
    ? (raw?.streakConfig?.enabled === undefined ? DEFAULT_CONFIG.streakEnabled : Boolean(raw.streakConfig.enabled))
    : Boolean(raw.streakEnabled);
  const streakConfig = normalizeStreakConfig(raw?.streakConfig, streakEnabled);

  const contributionRewardEnabled = raw?.contributionRewardEnabled === undefined
    ? DEFAULT_CONFIG.contributionRewardEnabled
    : Boolean(raw.contributionRewardEnabled);
  const rawRewardPts = Number(raw?.contributionRewardPoints ?? DEFAULT_CONFIG.contributionRewardPoints);
  const contributionRewardPoints = Number.isFinite(rawRewardPts)
    ? Math.max(0, Math.min(25, Math.floor(rawRewardPts)))
    : DEFAULT_CONFIG.contributionRewardPoints;

  const rawMinLen = Number(raw?.minWordLength ?? DEFAULT_CONFIG.minWordLength);
  const minWordLength = Number.isFinite(rawMinLen) ? Math.max(3, Math.min(8, Math.floor(rawMinLen))) : 3;

  const rawTimer = Number(raw?.turnTimerSeconds ?? DEFAULT_CONFIG.turnTimerSeconds);
  const turnTimerSeconds = ALLOWED_TIMER_SECONDS.includes(rawTimer) ? rawTimer : DEFAULT_CONFIG.turnTimerSeconds;
  const rawLives = Number(raw?.initialLives ?? DEFAULT_CONFIG.initialLives);
  const initialLives = ALLOWED_INITIAL_LIVES.includes(rawLives) ? rawLives : DEFAULT_CONFIG.initialLives;
  const accelerateTimer = raw?.accelerateTimer === undefined ? DEFAULT_CONFIG.accelerateTimer : Boolean(raw.accelerateTimer);

  const rawDiffInput = String(raw?.botDifficulty ?? DEFAULT_CONFIG.botDifficulty).trim().toLowerCase();
  const mappedDiff = BOT_DIFFICULTY_ALIASES[rawDiffInput] || rawDiffInput;
  const botDifficulty = ALLOWED_BOT_DIFFICULTIES.includes(mappedDiff) ? mappedDiff : DEFAULT_CONFIG.botDifficulty;
  const fillWithBots = Boolean(raw?.fillWithBots);

  return {
    prefixMode,
    gameMode,
    allowedCategories,
    allowSlang,
    allowRegional,
    allowGeography,
    allowMultiWord,
    allowHyphen,
    allowProperNoun,
    allowNewWordValidation,
    streakEnabled,
    streakConfig,
    contributionRewardEnabled,
    contributionRewardPoints,
    minWordLength,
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
  if (raw.prefixMode !== undefined && !ALLOWED_PREFIX_MODES.includes(String(raw.prefixMode).trim().toLowerCase())) {
    throw createConfigError('INVALID_PREFIX_MODE', 'Mode awalan harus smart (otomatis 1-2), 1, atau 2 huruf terakhir.');
  }
  if (raw.gameMode !== undefined && !GAME_MODES.includes(String(raw.gameMode).trim().toLowerCase())) {
    throw createConfigError('INVALID_GAME_MODE', 'Mode kosakata harus bebas, klasik, santai, kategori, atau custom.');
  }
  if (raw.turnTimerSeconds !== undefined && !ALLOWED_TIMER_SECONDS.includes(Number(raw.turnTimerSeconds))) {
    throw createConfigError('INVALID_TIMER', 'Durasi giliran harus 10, 15, atau 25 detik.');
  }
  if (raw.initialLives !== undefined && !ALLOWED_INITIAL_LIVES.includes(Number(raw.initialLives))) {
    throw createConfigError('INVALID_LIVES', 'Nyawa awal harus 2, 3, atau 5.');
  }
  if (raw.botDifficulty !== undefined) {
    const rawDiff = String(raw.botDifficulty).trim().toLowerCase();
    const mapped = BOT_DIFFICULTY_ALIASES[rawDiff] || rawDiff;
    if (!ALLOWED_BOT_DIFFICULTIES.includes(mapped)) {
      throw createConfigError('INVALID_BOT_DIFFICULTY', 'Kesulitan bot harus santai, normal, cerdas, atau master.');
    }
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

export function resolveNextPrefix(word, config, dictionary, usedSet = new Set()) {
  const alphaOnly = String(word || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (!alphaOnly) return '';
  const mode = String(config?.prefixMode ?? DEFAULT_CONFIG.prefixMode).trim().toLowerCase();
  if (mode === '1') return alphaOnly.slice(-1);
  if (mode === '2') return alphaOnly.slice(-2);

  const p2 = alphaOnly.slice(-2);
  if (p2.length === 2 && dictionary) {
    const minLen = Math.max(3, Number(config?.minWordLength) || 3);
    const count2 = typeof dictionary.countContinuations === 'function'
      ? dictionary.countContinuations(p2, usedSet, minLen, config)
      : (dictionary.getCandidates?.(p2, usedSet, minLen, config)?.length || 0);
    if (count2 >= SMART_TWO_LETTER_MIN_WORDS) {
      return p2;
    }
  }
  return alphaOnly.slice(-1);
}

export function minWordLengthForState(state) {
  const activeCfg = state?.rulesSnapshot || state?.config;
  const cfgMin = Math.max(3, Number(activeCfg?.minWordLength) || 3);
  const prefixLen = state?.requiredPrefix?.length || (activeCfg?.prefixMode === '2' ? 2 : 1);
  return Math.max(cfgMin, prefixLen + 1);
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
  now = Date.now(),
  matchId = null
}) {
  if (!dictionary) {
    throw new Error('Dictionary wajib disediakan untuk membuat state Sambung Kata.');
  }
  if (!Array.isArray(players) || players.length < 2 || players.length > 6) {
    throw new Error('Sambung Kata membutuhkan 2 hingga 6 pemain.');
  }

  const normalizedConfig = normalizeConfig(config);
  const rulesSnapshot = JSON.parse(JSON.stringify(normalizedConfig));
  const starterPrefixLen = normalizedConfig.prefixMode === '2' ? 2 : 1;
  const starter = dictionary.pickStarter(new Set(), rng, starterPrefixLen, rulesSnapshot);
  const starterEntry = typeof dictionary.getEntry === 'function' ? dictionary.getEntry(starter) : null;
  const initialUsed = new Set([starter]);
  const requiredPrefix = resolveNextPrefix(starter, rulesSnapshot, dictionary, initialUsed);
  const turnDurationMs = computeTurnDurationMs(rulesSnapshot, 0);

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
    currentStreak: 0,
    highestStreak: 0,
    totalStreakBonus: 0,
    totalCorrectAnswers: 0,
    totalWrongAnswers: 0,
    newWordsFound: 0,
    totalContributionBonus: 0,
    streakLabel: 'Normal',
    categoriesUsed: {},
    languagesUsed: {},
    lastWord: '',
    alive: true
  }));

  const starterEvent = {
    event: 'starter',
    word: starter,
    prefix: requiredPrefix,
    categories: starterEntry?.categories || ['STANDARD_ID'],
    meaning: starterEntry?.meaning || null,
    language: starterEntry?.language || 'id',
    region: starterEntry?.region || null,
    message: `Kata pemantik awal: "${starter.toUpperCase()}"`
  };

  return {
    gameId: SAMBUNG_KATA_GAME_ID,
    gameName: 'Sambung Kata',
    matchId: matchId || `skm_${now}_${Math.floor(rng() * 100000)}`,
    rulesVersion: 2,
    revision: 1,
    mode,
    config: normalizedConfig,
    rulesSnapshot,
    phase: 'playing',
    players: normalizedPlayers,
    usedWords: [starter],
    currentWord: starter,
    currentWordMeta: starterEntry
      ? {
          categories: starterEntry.categories,
          meaning: starterEntry.meaning,
          language: starterEntry.language,
          region: starterEntry.region,
          isNewWord: false
        }
      : { categories: ['STANDARD_ID'], meaning: null, language: 'id', region: null, isNewWord: false },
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

export function validateWord(state, rawWord, dictionary, { preValidatedEntry = null } = {}) {
  if (!state || state.phase !== 'playing') {
    return { ok: false, code: 'GAME_NOT_ACTIVE', message: 'Permainan sedang tidak berlangsung.' };
  }
  const activeCfg = state.rulesSnapshot || state.config;
  const norm = normalizeWordInput(rawWord, {
    allowMultiWord: Boolean(activeCfg?.allowMultiWord),
    allowHyphen: Boolean(activeCfg?.allowHyphen),
    maxLength: MAX_WORD_LENGTH
  });
  if (!norm.ok) {
    return norm;
  }

  const minLen = minWordLengthForState(state);
  if (norm.length < minLen) {
    return { ok: false, code: 'WORD_TOO_SHORT', message: `Kata minimal ${minLen} huruf.` };
  }
  if (!norm.alphaOnly.startsWith(state.requiredPrefix)) {
    return {
      ok: false,
      code: 'WRONG_PREFIX',
      message: `Kata harus diawali '${String(state.requiredPrefix || '').toUpperCase()}'.`
    };
  }
  const usedSet = new Set(state.usedWords || []);
  if (usedSet.has(norm.normalizedWord)) {
    return { ok: false, code: 'WORD_ALREADY_USED', message: 'Kata sudah dipakai di ronde ini.' };
  }

  if (preValidatedEntry) {
    if (preValidatedEntry.status && preValidatedEntry.status !== 'VERIFIED') {
      return {
        ok: false,
        code: preValidatedEntry.status === 'BLOCKED' ? 'WORD_BLOCKED' : 'WORD_NOT_IN_DICTIONARY',
        message: 'Kata belum berstatus VERIFIED.'
      };
    }
    if (!matchesModeConfig(preValidatedEntry, activeCfg)) {
      return {
        ok: false,
        code: 'CATEGORY_NOT_ALLOWED_IN_MODE',
        message: `Kata "${norm.displayWord}" tidak sesuai filter mode atau kategori meja saat ini.`
      };
    }
    return { ok: true, word: norm.normalizedWord, displayWord: norm.displayWord, entry: preValidatedEntry };
  }

  const entry = typeof dictionary?.getEntry === 'function' ? dictionary.getEntry(norm.normalizedWord) : null;
  if (entry) {
    if (!matchesModeConfig(entry, activeCfg)) {
      return {
        ok: false,
        code: 'CATEGORY_NOT_ALLOWED_IN_MODE',
        message: `Kata "${norm.displayWord}" tidak sesuai filter mode atau kategori meja saat ini.`
      };
    }
    return { ok: true, word: norm.normalizedWord, displayWord: norm.displayWord, entry };
  }

  if (!dictionary?.has(norm.normalizedWord, activeCfg)) {
    return { ok: false, code: 'WORD_NOT_IN_DICTIONARY', message: 'Kata tidak ditemukan di kamus Meja Main.' };
  }
  return { ok: true, word: norm.normalizedWord, displayWord: norm.displayWord, entry: null };
}

function cloneState(state) {
  return {
    ...state,
    config: { ...state.config },
    rulesSnapshot: state.rulesSnapshot ? { ...state.rulesSnapshot } : { ...state.config },
    currentWordMeta: state.currentWordMeta ? { ...state.currentWordMeta } : null,
    players: state.players.map((p) => ({
      ...p,
      categoriesUsed: { ...(p.categoriesUsed || {}) },
      languagesUsed: { ...(p.languagesUsed || {}) }
    })),
    usedWords: [...state.usedWords],
    history: state.history.map((item) => ({ ...item })),
    eliminatedOrder: [...(state.eliminatedOrder || [])],
    winners: [...(state.winners || [])],
    placements: [...(state.placements || [])],
    lastEvent: state.lastEvent ? { ...state.lastEvent } : null
  };
}

/**
 * Mencatat percobaan jawaban salah (mengikuti kebijakan resetOnWrongAnswer).
 */
export function recordWrongAttempt(state, { playerId } = {}) {
  if (!state || state.phase !== 'playing') return state;
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0) return state;
  const next = cloneState(state);
  const player = next.players[idx];
  player.totalWrongAnswers = (player.totalWrongAnswers || 0) + 1;
  const activeCfg = next.rulesSnapshot || next.config;
  if (activeCfg?.streakConfig?.resetOnWrongAnswer) {
    player.currentStreak = 0;
    player.streak = 0;
    player.streakLabel = 'Normal';
  }
  return next;
}

export function submitWord(
  state,
  { playerId, word, now = Date.now(), preValidatedEntry = null, isNewWord = false, isFirstDiscoverer = false },
  dictionary,
  rng = Math.random
) {
  if (!state || state.phase !== 'playing') {
    return { ok: false, code: 'GAME_NOT_ACTIVE', message: 'Permainan sudah selesai atau belum dimulai.', state };
  }
  const currentPlayer = state.players[state.currentTurn];
  if (!currentPlayer || currentPlayer.id !== playerId) {
    return { ok: false, code: 'NOT_YOUR_TURN', message: 'Bukan giliranmu menjawab.', state };
  }

  const check = validateWord(state, word, dictionary, { preValidatedEntry });
  if (!check.ok) {
    return { ...check, state };
  }

  const next = cloneState(state);
  const activeCfg = next.rulesSnapshot || next.config;
  const player = next.players[next.currentTurn];
  const cleanWord = check.word;
  const entryMeta = check.entry || (typeof dictionary?.getEntry === 'function' ? dictionary.getEntry(cleanWord) : null);

  const elapsedMs = Math.max(0, now - (next.turnStartedAt || now));
  const alphaLen = cleanWord.replace(/[^a-z]/g, '').length;
  const basePoints = 10;
  const lengthBonus = Math.min(10, Math.max(0, alphaLen - 4) * 2);
  const speedBonus = elapsedMs < 4000 ? 5 : 0;

  player.currentStreak = (player.currentStreak || player.streak || 0) + 1;
  player.streak = player.currentStreak;
  player.highestStreak = Math.max(player.highestStreak || 0, player.currentStreak);
  player.totalCorrectAnswers = (player.totalCorrectAnswers || 0) + 1;

  const { bonusPoints: streakBonus, label: streakLabel, isMilestone } = computeStreakBonus(
    player.currentStreak,
    activeCfg?.streakConfig
  );
  const contributionBonus =
    activeCfg?.contributionRewardEnabled !== false && isNewWord && isFirstDiscoverer
      ? Math.max(0, Number(activeCfg?.contributionRewardPoints ?? 5))
      : 0;

  if (isNewWord && isFirstDiscoverer) {
    player.newWordsFound = (player.newWordsFound || 0) + 1;
    player.totalContributionBonus = (player.totalContributionBonus || 0) + contributionBonus;
  }

  const points = basePoints + lengthBonus + speedBonus + streakBonus + contributionBonus;

  next.usedWords.push(cleanWord);
  player.score += points;
  player.wordsAccepted += 1;
  player.totalStreakBonus = (player.totalStreakBonus || 0) + streakBonus;
  player.streakLabel = streakLabel;
  player.lastWord = cleanWord;

  const cats = entryMeta?.categories || ['STANDARD_ID'];
  for (const cat of cats) {
    player.categoriesUsed[cat] = (player.categoriesUsed[cat] || 0) + 1;
  }
  const lang = entryMeta?.language || 'id';
  player.languagesUsed[lang] = (player.languagesUsed[lang] || 0) + 1;

  next.successfulTurns += 1;
  next.consecutiveTimeoutsOnCurrentWord = 0;

  const usedSet = new Set(next.usedWords);
  let nextWord = cleanWord;
  let nextPrefix = resolveNextPrefix(cleanWord, activeCfg, dictionary, usedSet);
  let deadEndReset = false;

  const wordEvent = {
    event: 'word',
    word: cleanWord,
    displayWord: check.displayWord || cleanWord,
    playerId: player.id,
    playerName: player.name,
    points,
    basePoints,
    lengthBonus,
    speedBonusValue: speedBonus,
    speedBonus: speedBonus > 0,
    streak: player.currentStreak,
    streakBonus,
    streakLabel,
    streakMilestone: isMilestone,
    contributionBonus,
    isNewWord: Boolean(isNewWord),
    isFirstDiscoverer: Boolean(isFirstDiscoverer),
    categories: cats,
    meaning: entryMeta?.meaning || null,
    language: lang,
    region: entryMeta?.region || null,
    message: `${player.name}: "${cleanWord.toUpperCase()}" (+${points})`
  };
  next.history.push(wordEvent);

  const minNextLen = Math.max(3, Number(activeCfg?.minWordLength) || 3, nextPrefix.length + 1);
  if (!dictionary.hasContinuation(nextPrefix, usedSet, minNextLen, activeCfg)) {
    const starterPrefixLen = activeCfg.prefixMode === '2' ? 2 : 1;
    const newStarter = dictionary.pickStarter(usedSet, rng, starterPrefixLen, activeCfg);
    const newStarterEntry = typeof dictionary.getEntry === 'function' ? dictionary.getEntry(newStarter) : null;
    next.usedWords.push(newStarter);
    usedSet.add(newStarter);
    nextWord = newStarter;
    nextPrefix = resolveNextPrefix(newStarter, activeCfg, dictionary, usedSet);
    deadEndReset = true;
    const resetEvent = {
      event: 'dead_end_reset',
      word: newStarter,
      prefix: nextPrefix,
      categories: newStarterEntry?.categories || ['STANDARD_ID'],
      meaning: newStarterEntry?.meaning || null,
      message: `Akhiran buntu! Kata pemantik baru: "${newStarter.toUpperCase()}"`
    };
    next.history.push(resetEvent);
    next.lastEvent = resetEvent;
    next.currentWordMeta = {
      categories: newStarterEntry?.categories || ['STANDARD_ID'],
      meaning: newStarterEntry?.meaning || null,
      language: newStarterEntry?.language || 'id',
      region: newStarterEntry?.region || null,
      isNewWord: false
    };
  } else {
    next.lastEvent = wordEvent;
    next.currentWordMeta = {
      categories: cats,
      meaning: entryMeta?.meaning || null,
      language: lang,
      region: entryMeta?.region || null,
      isNewWord: Boolean(isNewWord)
    };
  }

  if (next.history.length > 20) {
    next.history = next.history.slice(-20);
  }

  next.currentWord = nextWord;
  next.requiredPrefix = nextPrefix;
  next.currentTurn = findNextAliveIndex(next.players, next.currentTurn);
  next.currentTurnPlayerId = next.players[next.currentTurn]?.id || null;
  next.roundNumber += 1;
  next.revision = (next.revision || 1) + 1;
  next.turnDurationMs = computeTurnDurationMs(activeCfg, next.successfulTurns);
  next.turnStartedAt = now;
  next.turnDeadlineAt = now + next.turnDurationMs;

  return {
    ok: true,
    word: cleanWord,
    points,
    basePoints,
    lengthBonus,
    speedBonusValue: speedBonus,
    speedBonus: speedBonus > 0,
    streak: player.currentStreak,
    streakBonus,
    streakLabel,
    contributionBonus,
    isNewWord: Boolean(isNewWord),
    deadEndReset,
    state: next
  };
}

export function handleTimeout(state, { now = Date.now(), reason = 'timeout' } = {}, dictionary, rng = Math.random) {
  if (!state || state.phase !== 'playing') {
    return { changed: false, state };
  }
  const next = cloneState(state);
  const activeCfg = next.rulesSnapshot || next.config;
  const player = next.players[next.currentTurn];
  if (!player) {
    finalizeMatch(next);
    return { changed: true, state: next };
  }

  player.lives = Math.max(0, player.lives - 1);
  const shouldReset = reason === 'skip'
    ? activeCfg?.streakConfig?.resetOnSkip !== false
    : activeCfg?.streakConfig?.resetOnTimeout !== false;
  if (shouldReset) {
    player.currentStreak = 0;
    player.streak = 0;
    player.streakLabel = 'Normal';
  }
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
    next.revision = (next.revision || 1) + 1;
    finalizeMatch(next, { endedBySurrender: false });
    return { changed: true, state: next };
  }

  if (next.consecutiveTimeoutsOnCurrentWord >= 2 && dictionary) {
    const starterPrefixLen = activeCfg.prefixMode === '2' ? 2 : 1;
    const usedSet = new Set(next.usedWords);
    const newStarter = dictionary.pickStarter(usedSet, rng, starterPrefixLen, activeCfg);
    const newStarterEntry = typeof dictionary.getEntry === 'function' ? dictionary.getEntry(newStarter) : null;
    next.usedWords.push(newStarter);
    usedSet.add(newStarter);
    next.currentWord = newStarter;
    next.currentWordMeta = {
      categories: newStarterEntry?.categories || ['STANDARD_ID'],
      meaning: newStarterEntry?.meaning || null,
      language: newStarterEntry?.language || 'id',
      region: newStarterEntry?.region || null,
      isNewWord: false
    };
    next.requiredPrefix = resolveNextPrefix(newStarter, activeCfg, dictionary, usedSet);
    next.consecutiveTimeoutsOnCurrentWord = 0;
    const staleEvent = {
      event: 'stale_reset',
      word: newStarter,
      prefix: next.requiredPrefix,
      categories: newStarterEntry?.categories || ['STANDARD_ID'],
      meaning: newStarterEntry?.meaning || null,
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
  next.revision = (next.revision || 1) + 1;
  next.turnDurationMs = computeTurnDurationMs(activeCfg, next.successfulTurns);
  next.turnStartedAt = now;
  next.turnDeadlineAt = now + next.turnDurationMs;

  return { changed: true, state: next };
}

export function handleSurrender(state, { playerId } = {}) {
  if (!state || state.phase !== 'playing') {
    return { changed: false, state };
  }
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0 || !state.players[idx].alive) {
    return { changed: false, state };
  }

  const next = cloneState(state);
  const activeCfg = next.rulesSnapshot || next.config;
  const player = next.players[idx];
  const wasTurn = idx === next.currentTurn;
  player.surrendered = true;
  player.lives = 0;
  player.alive = false;
  player.currentStreak = 0;
  player.streak = 0;
  player.streakLabel = 'Normal';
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

  next.revision = (next.revision || 1) + 1;
  const alivePlayers = next.players.filter((p) => p.alive);
  if (alivePlayers.length <= 1) {
    finalizeMatch(next, { endedBySurrender: true });
    return { changed: true, state: next };
  }

  if (wasTurn) {
    const now = Date.now();
    next.currentTurn = findNextAliveIndex(next.players, next.currentTurn);
    next.currentTurnPlayerId = next.players[next.currentTurn]?.id || null;
    next.roundNumber += 1;
    next.turnDurationMs = computeTurnDurationMs(activeCfg, next.successfulTurns);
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
