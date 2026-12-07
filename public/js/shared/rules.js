export const MIN_CARD_COUNT = 4;
export const MAX_CARD_COUNT = 200;
export const DEFAULT_CARD_COUNT = 16;

export const CARD_COUNT_PRESETS = [12, 16, 24, 36, 48, 64, 80, 100, 120, 150, 180, 200];

// Retained alias for backward compatibility
export const VALID_CARD_COUNTS = CARD_COUNT_PRESETS;

export const MIN_PEEK_SECONDS = 0;
export const MAX_PEEK_SECONDS = 30;
export const DEFAULT_PEEK_SECONDS = 3;
export const PEEK_PRESETS = [0, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export const MIN_TURN_SECONDS = 0;
export const MAX_TURN_SECONDS = 60;
export const DEFAULT_TURN_SECONDS = 7;
export const TURN_PRESETS = [0, 5, 7, 10, 15, 20, 30];

export const MIN_MULTI_PLAYERS = 2;
export const MAX_MULTI_PLAYERS = 4;
export const DEFAULT_MULTI_PLAYERS = 2;

export const PLAYER_PALETTES = [
  { badge: 'P1', accent: '#B54F36', dark: '#8F3B26', soft: '#F7E8E3' },
  { badge: 'P2', accent: '#2F5D7C', dark: '#234760', soft: '#E5EEF4' },
  { badge: 'P3', accent: '#2B6A4F', dark: '#1F513B', soft: '#E4F0EA' },
  { badge: 'P4', accent: '#7A3E5C', dark: '#5D2C45', soft: '#F3E7EE' }
];

export const MISMATCH_REVEAL_MS = 950;

export function isValidCardCount(cardCount) {
  const num = Number(cardCount);
  return (
    Number.isInteger(num) &&
    num >= MIN_CARD_COUNT &&
    num <= MAX_CARD_COUNT &&
    num % 2 === 0
  );
}

export function normalizeCardCount(cardCount) {
  const num = Number(cardCount);
  if (!Number.isFinite(num)) return DEFAULT_CARD_COUNT;
  const clamped = Math.max(MIN_CARD_COUNT, Math.min(MAX_CARD_COUNT, Math.round(num)));
  const even = clamped % 2 === 0 ? clamped : clamped + 1 <= MAX_CARD_COUNT ? clamped + 1 : clamped - 1;
  return even;
}

export function isValidPeekSeconds(seconds) {
  const num = Number(seconds);
  return Number.isFinite(num) && num >= MIN_PEEK_SECONDS && num <= MAX_PEEK_SECONDS;
}

export function normalizePeekSeconds(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num)) return DEFAULT_PEEK_SECONDS;
  const clamped = Math.max(MIN_PEEK_SECONDS, Math.min(MAX_PEEK_SECONDS, num));
  // Round to nearest 0.5s increment cleanly
  return Math.round(clamped * 2) / 2;
}

export function isValidTurnSeconds(seconds) {
  const num = Number(seconds);
  return Number.isFinite(num) && num >= MIN_TURN_SECONDS && num <= MAX_TURN_SECONDS;
}

export function normalizeTurnSeconds(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num)) return DEFAULT_TURN_SECONDS;
  const clamped = Math.max(MIN_TURN_SECONDS, Math.min(MAX_TURN_SECONDS, Math.round(num)));
  return clamped;
}

export function isValidMaxPlayers(count) {
  const num = Number(count);
  return Number.isInteger(num) && num >= MIN_MULTI_PLAYERS && num <= MAX_MULTI_PLAYERS;
}

export function normalizeMaxPlayers(count) {
  const num = Number(count);
  if (!Number.isFinite(num)) return DEFAULT_MULTI_PLAYERS;
  return Math.max(MIN_MULTI_PLAYERS, Math.min(MAX_MULTI_PLAYERS, Math.round(num)));
}

export function findNextActivePlayer(players, fromIndex) {
  if (!Array.isArray(players) || players.length === 0) return 0;
  const len = players.length;
  for (let step = 1; step <= len; step += 1) {
    const candidate = (fromIndex + step) % len;
    if (players[candidate] && !players[candidate].surrendered && !players[candidate].waitingNextRound) {
      return candidate;
    }
  }
  return fromIndex % len;
}

export function computeWinners(players) {
  if (!Array.isArray(players) || players.length === 0) {
    return { winner: 'draw', winners: [] };
  }
  const active = [];
  players.forEach((p, idx) => {
    if (p && !p.surrendered && !p.waitingNextRound) {
      active.push({ p, idx });
    }
  });
  const pool =
    active.length > 0
      ? active
      : players.map((p, idx) => ({ p, idx })).filter((item) => Boolean(item.p));

  if (pool.length === 1) {
    return { winner: pool[0].idx, winners: [pool[0].idx] };
  }

  let maxScore = -Infinity;
  for (const item of pool) {
    if (item.p.score > maxScore) {
      maxScore = item.p.score;
    }
  }
  const winners = pool.filter((item) => item.p.score === maxScore).map((item) => item.idx);
  return {
    winner: winners.length === 1 ? winners[0] : 'draw',
    winners
  };
}

export function computeOptimalGrid(cardCount, availW, availH) {
  const count = normalizeCardCount(cardCount);
  const w = Math.max(120, Number(availW) || 800);
  const h = Math.max(120, Number(availH) || 450);

  // Adaptive spacing and aspect ratio so dense boards (100-200 cards) stay large & legible
  const gap =
    count <= 24
      ? Math.max(8, Math.min(14, Math.min(w, h) * 0.02))
      : count <= 64
        ? Math.max(6, Math.min(10, Math.min(w, h) * 0.014))
        : count <= 120
          ? Math.max(4, Math.min(7, Math.min(w, h) * 0.009))
          : Math.max(3, Math.min(5, Math.min(w, h) * 0.007));

  const minAspect = count > 100 ? 0.78 : 0.72;
  const maxAspect = count > 100 ? 1.15 : count > 48 ? 1.04 : 0.94;
  const idealAspect = count > 100 ? 0.95 : count > 48 ? 0.88 : 0.82;

  let best = null;

  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    if (rows < 1) continue;

    const maxCardW = (w - gap * (cols - 1)) / cols;
    const maxCardH = (h - gap * (rows - 1)) / rows;
    if (maxCardW <= 4 || maxCardH <= 4) continue;

    // Fit card inside (maxCardW, maxCardH) staying within [minAspect, maxAspect]
    let cardW = maxCardW;
    let cardH = maxCardH;
    const cellAspect = maxCardW / maxCardH;

    if (cellAspect > maxAspect) {
      cardW = maxCardH * maxAspect;
      cardH = maxCardH;
    } else if (cellAspect < minAspect) {
      cardW = maxCardW;
      cardH = maxCardW / minAspect;
    }

    const area = cardW * cardH;
    const emptySlots = cols * rows - count;
    const emptyRatio = emptySlots / cols;

    // Prefer exact rectangles when nearly equal in size; still fill wide screens well
    const exactFactor = emptySlots === 0 ? 1.0 : Math.max(0.65, 0.92 - emptyRatio * 0.2);

    // Gentle preference toward ideal card proportions so cards never look overly stretched
    const actualAspect = cardW / cardH;
    const aspectPenalty = 1 - Math.abs(actualAspect - idealAspect) * 0.12;

    const score = area * exactFactor * aspectPenalty;

    if (!best || score > best.score) {
      best = {
        cols,
        rows,
        cardW,
        cardH,
        gap,
        score
      };
    }
  }

  return (
    best || {
      cols: Math.ceil(Math.sqrt(count)),
      rows: Math.ceil(count / Math.ceil(Math.sqrt(count))),
      cardW: 40,
      cardH: 48,
      gap: 4
    }
  );
}

export function getGridDimensions(cardCount, isPortrait = false) {
  const sampleW = isPortrait ? 390 : 1360;
  const sampleH = isPortrait ? 620 : 680;
  const { cols, rows } = computeOptimalGrid(cardCount, sampleW, sampleH);
  return { cols, rows };
}

export function calculateMatchPoints(nextStreak) {
  const streak = Math.max(1, Number(nextStreak) || 1);
  return 10 + (streak - 1) * 5;
}

export function createShuffledDeck(cardCount, rng = Math.random) {
  const count = Number(cardCount);
  if (!isValidCardCount(count)) {
    throw new Error(`Jumlah kartu tidak valid: ${cardCount}`);
  }
  const pairCount = count / 2;
  const symbolPool = [];
  for (let s = 0; s < pairCount; s += 1) {
    symbolPool.push(s, s);
  }

  for (let i = symbolPool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = symbolPool[i];
    symbolPool[i] = symbolPool[j];
    symbolPool[j] = tmp;
  }

  return symbolPool.map((symbolId, index) => ({
    index,
    symbolId,
    faceUp: false,
    matchedBy: null
  }));
}

export function getCanvasPointerPos(canvas, clientX, clientY, logicalW, logicalH) {
  let xCoord = clientX;
  let yCoord = clientY;
  let targetW = logicalW;
  let targetH = logicalH;
  if (clientX && typeof clientX === 'object') {
    const ev = clientX;
    xCoord = ev.clientX;
    yCoord = ev.clientY;
    targetW = clientY;
    targetH = logicalW;
  }
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Number(targetW) || canvas.clientWidth || rect.width || 1);
  const h = Math.max(1, Number(targetH) || canvas.clientHeight || rect.height || 1);
  const isForceRotated =
    (typeof document !== 'undefined' && Boolean(document.body?.classList?.contains('is-force-landscape'))) ||
    (w > h * 1.15 && rect.height > rect.width * 1.15);

  if (isForceRotated) {
    return {
      x: ((yCoord - rect.top) / Math.max(1, rect.height)) * w,
      y: ((rect.right - xCoord) / Math.max(1, rect.width)) * h
    };
  }
  return {
    x: ((xCoord - rect.left) / Math.max(1, rect.width)) * w,
    y: ((yCoord - rect.top) / Math.max(1, rect.height)) * h
  };
}
