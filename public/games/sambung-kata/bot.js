import { minWordLengthForState, resolveNextPrefix } from './engine.js?v=5';

const DIFFICULTY_ALIASES = {
  easy: 'santai',
  medium: 'normal',
  hard: 'cerdas',
  master: 'master'
};

const FAMILIAR_CATEGORIES = new Set([
  'DAILY_LANGUAGE', 'FOOD', 'ANIMAL', 'FRUIT', 'VEGETABLE', 'HOUSEHOLD',
  'PLACE', 'COLOR', 'CLOTHING', 'VEHICLE', 'SPORTS', 'MUSIC', 'HOBBY',
  'ENTERTAINMENT', 'TOURISM', 'PROFESSION', 'PLANT', 'CITY', 'COUNTRY',
  'PROVINCE', 'CULTURE', 'SLANG', 'GAMING', 'DIGITAL'
]);

const NICHE_JARGON_CATEGORIES = new Set([
  'SCIENCE', 'HEALTH', 'ASTRONOMY', 'ANATOMY', 'ECONOMY'
]);

const OBSCURE_JARGON_RE = /(isme|isasi|logi|grafi|metri|uria|genesis|skop|tika|itas|sioner|torial|meter|graf|fobia|filia)$/i;

function computeFamiliarityAndLengthScore(word, entry, isRestrictedCategoryMode = false) {
  const len = word.length;
  let score = 2;
  if (len >= 5 && len <= 7) score = 9;
  else if (len === 8) score = 7;
  else if (len === 4) score = 6;
  else if (len === 9 || len === 3) score = 2;
  else if (len >= 10 && len <= 11) score = -7;
  else if (len >= 12) score = -14;

  if (!isRestrictedCategoryMode) {
    if (entry) {
      const cats = entry.categories || [];
      if (cats.some((c) => FAMILIAR_CATEGORIES.has(c))) {
        score += 12;
      } else if (entry.meaning && cats.some((c) => !NICHE_JARGON_CATEGORIES.has(c))) {
        score += 6;
      } else if (cats.length && cats.every((c) => NICHE_JARGON_CATEGORIES.has(c))) {
        score -= 6;
      }
    }
    if (OBSCURE_JARGON_RE.test(word)) {
      score -= 10;
    }
    if (len >= 8 && /[qxz]/i.test(word)) {
      score -= 5;
    }
  }
  return score;
}

/**
 * Memilih kata sah (status VERIFIED & mematuhi filter mode lobby) untuk bot Sambung Kata.
 */
export function chooseBotWord(state, dictionary, difficulty = 'normal', rng = Math.random) {
  const search = createBotWordSearch(state,dictionary,difficulty,rng);
  let step;
  do { step=search.next(); } while(!step.done);
  return step.value;
}

// The browser retains its synchronous API. The server can advance the same
// search cooperatively without changing scores, sampling, or RNG consumption.
export function* createBotWordSearch(state, dictionary, difficulty = 'normal', rng = Math.random) {
  if (!state || state.phase !== 'playing' || !dictionary) return null;
  const rawDiff = String(difficulty || state.config?.botDifficulty || 'normal').toLowerCase();
  const diff = DIFFICULTY_ALIASES[rawDiff] || rawDiff;
  const activeCfg = state.rulesSnapshot || state.config || null;
  const minLen = minWordLengthForState(state);
  const usedSet = new Set(state.usedWords || []);
  const candidates = dictionary.getCandidates(state.requiredPrefix, usedSet, minLen, activeCfg);
  if (!candidates.length) return null;

  const roundNum = Math.max(1, Number(state.roundNumber) || 1);
  const roundFatigue = Math.min(0.12, Math.floor(roundNum / 10) * 0.015);
  const isBlitz = (state.turnDurationMs || 15000) <= 8000;
  const blankChance = diff === 'santai'
    ? Math.min(0.32, (isBlitz ? 0.24 : 0.18) + roundFatigue)
    : (diff === 'normal'
      ? Math.min(0.22, (isBlitz ? 0.14 : 0.1) + roundFatigue * 0.7)
      : (diff === 'cerdas'
        ? (isBlitz ? 0.08 : 0.05)
        : (roundNum >= 12 ? 0.03 : 0.015)));

  if (blankChance > 0 && rng() < blankChance) {
    return null;
  }

  if (diff === 'santai') {
    const shortPool = candidates.filter((w) => w.length <= 6);
    const pool = shortPool.length ? shortPool : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length];
  }

  if (diff === 'normal') {
    const medPool = candidates.filter((w) => w.length >= 4 && w.length <= 9);
    const pool = medPool.length ? medPool : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length];
  }

  // 'cerdas' atau 'master': analisis taktis dengan kata natural & mematuhi kamus VERIFIED
  const isRestrictedCategoryMode = activeCfg?.gameMode === 'kategori';
  const maxNaturalLen = diff === 'master' ? 9 : 8;
  const naturalPool = isRestrictedCategoryMode
    ? candidates
    : candidates.filter((w) => w.length <= maxNaturalLen);
  const searchPool = naturalPool.length >= 8 ? naturalPool : candidates;

  const sampleLimit = diff === 'master' ? 90 : 60;
  const sample = searchPool.length > sampleLimit
    ? Array.from({ length: sampleLimit }, (_, idx) => searchPool[Math.floor((idx * searchPool.length) / sampleLimit)])
    : searchPool;

  const cfgMin = Math.max(3, Number(activeCfg?.minWordLength) || 3);

  const scored = [];
  for (const word of sample) {
    const nextUsed = new Set(usedSet);
    nextUsed.add(word);
    const tail = resolveNextPrefix(word, activeCfg, dictionary, nextUsed);
    const tailMinLen = Math.max(cfgMin, tail.length + 1);
    const oppCandidates = dictionary.getCandidates(tail, nextUsed, tailMinLen, activeCfg);
    const contCount = oppCandidates.length;

    let masterLookahead = 0;
    if (diff === 'master' && contCount > 0) {
      // Evaluasi apakah balasan lawan cenderung buntu atau memaksa awalan sulit
      const oppSample = oppCandidates.slice(0, Math.min(12, oppCandidates.length));
      let weakReplies = 0;
      for (const reply of oppSample) {
        const replyTail = resolveNextPrefix(reply, activeCfg, dictionary, nextUsed);
        const replyCount = dictionary.countContinuations(
          replyTail,
          nextUsed,
          Math.max(cfgMin, replyTail.length + 1),
          activeCfg
        );
        if (replyCount <= 10) weakReplies += 1;
        yield;
      }
      masterLookahead = (weakReplies / oppSample.length) * 18;
    }

    const tacticScore = contCount === 0 ? -50 : Math.max(0, 42 - contCount);
    const entry = typeof dictionary.getEntry === 'function' ? dictionary.getEntry(word) : null;
    const naturalScore = computeFamiliarityAndLengthScore(word, entry, isRestrictedCategoryMode);
    scored.push({ word, weight: tacticScore + naturalScore + masterLookahead });
    yield;
  }
  scored.sort((a,b)=>b.weight-a.weight);

  const topSpread = diff === 'master' ? 4 : 5;
  const topPool = scored.slice(0, Math.min(topSpread, scored.length));
  return topPool[Math.floor(rng() * topPool.length) % topPool.length].word;
}

/**
 * Menghitung jeda berpikir bot yang realistis dan aman sebelum batas timer.
 */
export function getBotThinkDelayMs(difficulty = 'normal', turnDurationMs = 15000, rng = Math.random) {
  const rawDiff = String(difficulty || 'normal').toLowerCase();
  const diff = DIFFICULTY_ALIASES[rawDiff] || rawDiff;
  const [baseMinMs, baseMaxMs] = diff === 'santai'
    ? [4200, 7200]
    : (diff === 'master'
      ? [1700, 3200]
      : (diff === 'cerdas' ? [2400, 4400] : [3200, 5800]));
  const duration = Math.max(4000, Number(turnDurationMs || 15000));
  const scale = Math.max(0.52, Math.min(1, duration / 15000));
  const minMs = Math.round(baseMinMs * scale);
  const maxMs = Math.round(baseMaxMs * scale);
  const raw = minMs + Math.floor(rng() * Math.max(1, maxMs - minMs));
  const safeMax = Math.max(600, duration - 950);
  return Math.min(raw, safeMax);
}
