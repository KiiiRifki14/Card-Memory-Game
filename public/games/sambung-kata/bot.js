import { minWordLengthForState } from './engine.js';

/**
 * Memilih kata sah untuk bot Sambung Kata sesuai tingkat kesulitan.
 */
export function chooseBotWord(state, dictionary, difficulty = 'normal', rng = Math.random) {
  if (!state || state.phase !== 'playing' || !dictionary) return null;
  const diff = String(difficulty || state.config?.botDifficulty || 'normal').toLowerCase();
  const minLen = minWordLengthForState(state);
  const usedSet = new Set(state.usedWords || []);
  const candidates = dictionary.getCandidates(state.requiredPrefix, usedSet, minLen);
  if (!candidates.length) return null;

  const blankChance = diff === 'santai'
    ? ((state.turnDurationMs || 15000) <= 8000 ? 0.18 : 0.08)
    : (diff === 'normal' ? 0.04 : 0);

  if (blankChance > 0 && rng() < blankChance) {
    return null;
  }

  if (diff === 'santai') {
    const shortPool = candidates.filter((w) => w.length <= 6);
    const pool = shortPool.length ? shortPool : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length];
  }

  if (diff === 'normal') {
    const medPool = candidates.filter((w) => w.length >= 4 && w.length <= 8);
    const pool = medPool.length ? medPool : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length];
  }

  // 'cerdas': prioritaskan kata panjang atau yang akhiran lanjutannya lebih sedikit
  const prefixLen = state.config?.prefixMode === '2' ? 2 : 1;
  const sample = candidates.length > 60
    ? Array.from({ length: 60 }, (_, idx) => candidates[Math.floor((idx * candidates.length) / 60)])
    : candidates;

  const scored = sample.map((word) => {
    const tail = word.slice(-prefixLen);
    const contCount = dictionary.getCandidates(tail, usedSet, minLen).length;
    const tacticScore = contCount === 0 ? -50 : Math.max(0, 40 - contCount);
    const lengthScore = Math.min(20, word.length * 2);
    return { word, weight: tacticScore + lengthScore };
  }).sort((a, b) => b.weight - a.weight);

  const topPool = scored.slice(0, Math.min(5, scored.length));
  return topPool[Math.floor(rng() * topPool.length) % topPool.length].word;
}

/**
 * Menghitung jeda berpikir bot yang realistis dan aman sebelum batas timer.
 */
export function getBotThinkDelayMs(difficulty = 'normal', turnDurationMs = 15000, rng = Math.random) {
  const diff = String(difficulty || 'normal').toLowerCase();
  const [minMs, maxMs] = diff === 'santai'
    ? [2200, 3800]
    : (diff === 'cerdas' ? [900, 1800] : [1400, 2600]);
  const raw = minMs + Math.floor(rng() * (maxMs - minMs));
  const safeMax = Math.max(450, Number(turnDurationMs || 15000) - 1200);
  return Math.min(raw, safeMax);
}
