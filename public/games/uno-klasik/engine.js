export const UNO_GAME_ID = 'uno-klasik';
export const UNO_GAME_NAME = 'UNO Klasik';
export const UNO_COLORS = Object.freeze(['red', 'yellow', 'green', 'blue']);
export const UNO_NUMBER_VALUES = Object.freeze(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
export const UNO_ACTION_VALUES = Object.freeze(['skip', 'reverse', 'draw2']);
export const UNO_NO_MERCY_ACTION_VALUES = Object.freeze([
  'skip',
  'reverse',
  'draw2',
  'draw4',
  'skip_everyone',
  'discard_all'
]);
export const UNO_WILD_VALUES = Object.freeze([
  'wild',
  'wild4',
  'wild_reverse4',
  'wild6',
  'wild8',
  'wild10',
  'wild15',
  'wild25',
  'wild_roulette',
  'wild_gali'
]);
export const UNO_MEGA_PLUS_VALUES = Object.freeze(['wild6', 'wild8', 'wild10', 'wild15', 'wild25']);
export const UNO_VARIANTS = Object.freeze(['classic', 'no_mercy', 'custom']);
export const UNO_DECK_TYPES = Object.freeze(['classic', 'extreme', 'no_mercy']);
export const UNO_MAX_STACK_PENALTY = 100;
export const UNO_POINT_TARGET = 500;
export const UNO_NO_MERCY_POINT_TARGET = 1000;
export const UNO_MERCY_DEFAULT = 25;
export const UNO_MERCY_MIN = 15;
export const UNO_MERCY_MAX = 100;
export const UNO_MERCY_BONUS_POINTS = 250;
export const UNO_MIN_INITIAL_HAND = 5;
export const UNO_MAX_INITIAL_HAND = 20;
export const UNO_DEFAULT_INITIAL_HAND = 7;
export const UNO_DEFAULT_TURN_SECONDS = 20;
export const UNO_PLUS_SCALES = Object.freeze([100, 80, 50, 25]);
export const UNO_DRAW_MODES = Object.freeze(['single', 'until_playable']);
export const UNO_STACKING_RULES = Object.freeze(['hierarchy', 'any']);
export const UNO_OPENING_RULES = Object.freeze(['classic', 'number_only']);
export const UNO_PENALTY_RULES = Object.freeze(['strict', 'off']);
export const UNO_STACK_CAPS = Object.freeze([0, 25, 50, 100]);
export const UNO_POINT_TARGETS = Object.freeze([250, 500, 1000]);

export function normalizePlusCardScale(rawVal) {
  const num = Number(rawVal);
  if (num === 80 || num === 50 || num === 25) return num;
  return 100;
}

export function normalizeStackCap(rawVal, fallback = UNO_MAX_STACK_PENALTY) {
  if (rawVal === undefined || rawVal === null || rawVal === '') return fallback;
  const num = Number(rawVal);
  if (num === 0 || num === 25 || num === 50 || num === 100) return num;
  return fallback;
}

export function normalizePointTarget(rawVal, fallback = UNO_POINT_TARGET) {
  if (rawVal === undefined || rawVal === null || rawVal === '') return fallback;
  const num = Number(rawVal);
  if (num === 250 || num === 500 || num === 1000) return num;
  return fallback;
}

export function getEffectiveStackCap(config) {
  if (config && config.maxStackPenalty !== undefined && config.maxStackPenalty !== null) {
    return normalizeStackCap(config.maxStackPenalty, UNO_MAX_STACK_PENALTY);
  }
  return config?.mercyLimit > 0 ? 0 : UNO_MAX_STACK_PENALTY;
}

function applyStackCapValue(config, currentPending, addition) {
  const sum = (currentPending || 0) + addition;
  const cap = getEffectiveStackCap(config);
  return cap > 0 ? Math.min(cap, sum) : sum;
}

function scalePlusCount(baseCount, plusCardScale = 100) {
  const scale = normalizePlusCardScale(plusCardScale);
  if (scale >= 100) return baseCount;
  return Math.max(0, Math.round((baseCount * scale) / 100));
}

export const NO_MERCY_DECK_COUNTS = Object.freeze({
  perColor: Object.freeze({
    numbersEach: 2,
    skip: 3,
    reverse: 3,
    draw2: 3,
    draw4: 3,
    skip_everyone: 2,
    discard_all: 3
  }),
  wilds: Object.freeze({
    wild_reverse4: 4,
    wild6: 4,
    wild8: 3,
    wild10: 4,
    wild15: 2,
    wild25: 1,
    wild_roulette: 8
  })
});

export const UNO_COLOR_LABELS = Object.freeze({
  red: 'Merah',
  yellow: 'Kuning',
  green: 'Hijau',
  blue: 'Biru',
  wild: 'Liar'
});

export const UNO_CONFIG_DEFAULTS = Object.freeze({
  variant: 'classic', // 'classic' | 'no_mercy' | 'custom'
  deckType: 'classic', // 'classic' | 'extreme' | 'no_mercy'
  wildDraw4Rule: 'challenge', // 'challenge' | 'strict' | 'none'
  gameMode: 'quick', // 'quick' | 'points500' | 'points1000'
  allowStacking: false, // Default: UNO Klasik Murni (OFF)
  initialHandSize: UNO_DEFAULT_INITIAL_HAND, // 5..20 kartu awal
  finishMode: 'first_win', // 'first_win' | 'last_loser'
  turnSeconds: UNO_DEFAULT_TURN_SECONDS, // 0 (tanpa batas) atau 10..60 detik
  mercyLimit: 0, // 0 (mati) atau 15..100 kartu
  enable07Rules: false,
  enableJumpIn: false,
  manualSevenSwap: false,
  plusCardScale: 100, // 100 (Normal), 80 (-20%), 50 (-50%), 25 (-75%)
  pointTarget: UNO_POINT_TARGET,
  drawMode: 'single', // 'single' | 'until_playable'
  stackingRule: 'hierarchy', // 'hierarchy' | 'any'
  openingCardRule: 'classic', // 'classic' | 'number_only'
  unoPenalty: 'strict', // 'strict' | 'off'
  maxStackPenalty: UNO_MAX_STACK_PENALTY // 0 (Tanpa Batas) | 25 | 50 | 100
});

export class UnoRuleError extends Error {
  constructor(message, statusCode = 400, code = 'UNO_RULE_ERROR') {
    super(message);
    this.name = 'UnoRuleError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function clampMercyLimit(rawVal, fallback = UNO_MERCY_DEFAULT) {
  const num = Number(rawVal);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(UNO_MERCY_MIN, Math.min(UNO_MERCY_MAX, Math.round(num)));
}

export function normalizeUnoConfig(rawConfig = {}) {
  const src = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const rawHand = Number(src.initialHandSize);
  const initialHandSize = Number.isFinite(rawHand)
    ? Math.max(UNO_MIN_INITIAL_HAND, Math.min(UNO_MAX_INITIAL_HAND, Math.round(rawHand)))
    : UNO_DEFAULT_INITIAL_HAND;
  const finishMode =
    src.finishMode === 'last_loser' || src.finishMode === 'last_holder' ? 'last_loser' : 'first_win';
  const rawTurn =
    src.turnSeconds === undefined || src.turnSeconds === null ? UNO_DEFAULT_TURN_SECONDS : Number(src.turnSeconds);
  const turnSeconds = !Number.isFinite(rawTurn)
    ? UNO_DEFAULT_TURN_SECONDS
    : rawTurn <= 0
      ? 0
      : Math.max(10, Math.min(60, Math.round(rawTurn)));

  // Preserve legacy { allowStacking: true } calls without explicit variant/deckType
  const hasExplicitVariant = typeof src.variant === 'string' && UNO_VARIANTS.includes(src.variant);
  let variant = hasExplicitVariant ? src.variant : 'classic';
  if (!hasExplicitVariant) {
    if (src.deckType === 'no_mercy' || Number(src.mercyLimit) > 0 || src.enable07Rules) {
      variant = 'custom';
    } else if (src.allowStacking === true || src.deckType === 'extreme') {
      variant = 'custom';
    }
  }

  let deckType;
  let allowStacking;
  let wildDraw4Rule;
  let mercyLimit;
  let enable07Rules;
  let drawMode;
  let stackingRule;
  let openingCardRule;
  let unoPenalty;
  let maxStackPenalty;

  if (variant === 'no_mercy') {
    deckType = 'no_mercy';
    allowStacking = true;
    wildDraw4Rule = 'none';
    mercyLimit =
      src.mercyLimit === undefined || src.mercyLimit === null || Number(src.mercyLimit) <= 0
        ? UNO_MERCY_DEFAULT
        : clampMercyLimit(src.mercyLimit, UNO_MERCY_DEFAULT);
    enable07Rules = true;
    drawMode = 'single';
    stackingRule = 'hierarchy';
    openingCardRule = 'number_only';
    unoPenalty = 'strict';
    maxStackPenalty = 0;
  } else if (variant === 'custom') {
    deckType = UNO_DECK_TYPES.includes(src.deckType)
      ? src.deckType
      : !hasExplicitVariant && src.allowStacking
        ? 'extreme'
        : 'classic';
    allowStacking =
      src.allowStacking !== undefined
        ? Boolean(src.allowStacking)
        : deckType === 'extreme' || deckType === 'no_mercy';
    enable07Rules = Boolean(src.enable07Rules);
    const rawMercy = src.mercyLimit === undefined || src.mercyLimit === null ? 0 : Number(src.mercyLimit);
    mercyLimit = !Number.isFinite(rawMercy) || rawMercy <= 0 ? 0 : clampMercyLimit(rawMercy, UNO_MERCY_DEFAULT);
    wildDraw4Rule =
      deckType === 'no_mercy'
        ? 'none'
        : src.wildDraw4Rule === 'strict' || src.wildDraw4Rule === 'none'
          ? src.wildDraw4Rule
          : 'challenge';
    drawMode = src.drawMode === 'until_playable' ? 'until_playable' : 'single';
    stackingRule = src.stackingRule === 'any' ? 'any' : 'hierarchy';
    openingCardRule =
      src.openingCardRule === 'number_only'
        ? 'number_only'
        : src.openingCardRule === 'classic'
          ? 'classic'
          : deckType === 'no_mercy'
            ? 'number_only'
            : 'classic';
    unoPenalty = src.unoPenalty === 'off' ? 'off' : 'strict';
    const fallbackCap = mercyLimit > 0 ? 0 : UNO_MAX_STACK_PENALTY;
    maxStackPenalty =
      src.maxStackPenalty !== undefined && src.maxStackPenalty !== null
        ? normalizeStackCap(src.maxStackPenalty, fallbackCap)
        : fallbackCap;
  } else {
    variant = 'classic';
    deckType = 'classic';
    allowStacking = false;
    wildDraw4Rule = src.wildDraw4Rule === 'strict' ? 'strict' : 'challenge';
    mercyLimit = 0;
    enable07Rules = false;
    drawMode = 'single';
    stackingRule = 'hierarchy';
    openingCardRule = 'classic';
    unoPenalty = 'strict';
    maxStackPenalty = UNO_MAX_STACK_PENALTY;
  }

  const plusCardScale = variant === 'custom' ? normalizePlusCardScale(src.plusCardScale) : 100;
  const uses1000Target = variant === 'no_mercy' || deckType === 'no_mercy' || mercyLimit > 0;
  const defaultTarget = uses1000Target ? UNO_NO_MERCY_POINT_TARGET : UNO_POINT_TARGET;
  const pointTarget =
    variant === 'custom' && src.pointTarget !== undefined && src.pointTarget !== null
      ? normalizePointTarget(src.pointTarget, defaultTarget)
      : defaultTarget;
  const wantsPointsMode =
    src.gameMode === 'points250' || src.gameMode === 'points500' || src.gameMode === 'points1000';
  const gameMode = wantsPointsMode ? (pointTarget >= 1000 ? 'points1000' : 'points500') : 'quick';

  return {
    variant,
    deckType,
    wildDraw4Rule,
    gameMode,
    allowStacking,
    initialHandSize,
    finishMode,
    turnSeconds,
    mercyLimit,
    enable07Rules,
    enableJumpIn: src.enableJumpIn === true,
    manualSevenSwap: enable07Rules && src.manualSevenSwap === true,
    plusCardScale,
    pointTarget,
    drawMode,
    stackingRule,
    openingCardRule,
    unoPenalty,
    maxStackPenalty
  };
}

export function createNoMercyDeck({ deckCount = 1, plusCardScale = 100 } = {}) {
  const copies = Math.max(1, Math.min(3, Math.floor(Number(deckCount) || 1)));
  const scale = normalizePlusCardScale(plusCardScale);
  const { perColor, wilds } = NO_MERCY_DECK_COUNTS;
  const plusActionSet = new Set(['draw2', 'draw4']);
  const plusWildSet = new Set(['wild_reverse4', 'wild6', 'wild8', 'wild10', 'wild15', 'wild25']);
  const deck = [];
  for (let d = 1; d <= copies; d += 1) {
    const prefix = copies === 1 ? 'nm-' : `nm${d}-`;
    for (const color of UNO_COLORS) {
      for (let n = 0; n <= 9; n += 1) {
        const val = String(n);
        for (let k = 1; k <= perColor.numbersEach; k += 1) {
          deck.push({ id: `${prefix}${color}-${val}-${k}`, color, value: val });
        }
      }
      for (const action of UNO_NO_MERCY_ACTION_VALUES) {
        if (plusActionSet.has(action)) continue;
        const count = perColor[action] || 0;
        for (let k = 1; k <= count; k += 1) {
          deck.push({ id: `${prefix}${color}-${action}-${k}`, color, value: action });
        }
      }
    }
    for (const [action, offset] of [['draw2', 0], ['draw4', 2]]) {
      const total = scalePlusCount((perColor[action] || 0) * UNO_COLORS.length, scale);
      const colorCounts = { red: 0, yellow: 0, green: 0, blue: 0 };
      for (let i = 0; i < total; i += 1) {
        const color = UNO_COLORS[(offset + i) % UNO_COLORS.length];
        colorCounts[color] += 1;
        deck.push({ id: `${prefix}${color}-${action}-${colorCounts[color]}`, color, value: action });
      }
    }
    for (const [wildVal, count] of Object.entries(wilds)) {
      const actualCount = plusWildSet.has(wildVal) ? scalePlusCount(count, scale) : count;
      for (let k = 1; k <= actualCount; k += 1) {
        deck.push({ id: `${prefix}${wildVal}-${k}`, color: 'wild', value: wildVal });
      }
    }
  }
  return deck;
}

export function createUnoDeck({ deckCount = 1, includeMegaPlus = false, plusCardScale = 100 } = {}) {
  const copies = Math.max(1, Math.min(3, Math.floor(Number(deckCount) || 1)));
  const scale = normalizePlusCardScale(plusCardScale);
  const deck = [];
  for (let d = 1; d <= copies; d += 1) {
    const prefix = copies === 1 ? '' : `d${d}-`;
    for (const color of UNO_COLORS) {
      deck.push({ id: `${prefix}${color}-0-1`, color, value: '0' });
      for (let n = 1; n <= 9; n += 1) {
        const val = String(n);
        deck.push({ id: `${prefix}${color}-${val}-1`, color, value: val });
        deck.push({ id: `${prefix}${color}-${val}-2`, color, value: val });
      }
      for (const action of ['skip', 'reverse']) {
        deck.push({ id: `${prefix}${color}-${action}-1`, color, value: action });
        deck.push({ id: `${prefix}${color}-${action}-2`, color, value: action });
      }
    }
    const draw2Total = scalePlusCount(2 * UNO_COLORS.length, scale);
    const draw2Counts = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (let i = 0; i < draw2Total; i += 1) {
      const color = UNO_COLORS[i % UNO_COLORS.length];
      draw2Counts[color] += 1;
      deck.push({ id: `${prefix}${color}-draw2-${draw2Counts[color]}`, color, value: 'draw2' });
    }
    for (let i = 1; i <= 4; i += 1) {
      deck.push({ id: `${prefix}wild-${i}`, color: 'wild', value: 'wild' });
    }
    const wild4Count = scalePlusCount(4, scale);
    for (let i = 1; i <= wild4Count; i += 1) {
      deck.push({ id: `${prefix}wild4-${i}`, color: 'wild', value: 'wild4' });
    }
  }

  if (includeMegaPlus) {
    for (const [val, base] of [['wild6', 4], ['wild8', 3], ['wild10', 2], ['wild25', 2]]) {
      const count = scalePlusCount(base, scale);
      for (let i = 1; i <= count; i += 1) {
        deck.push({ id: `mega-${val}-${i}`, color: 'wild', value: val });
      }
    }
  }
  return deck;
}

export function shuffleDeck(cards, rng = Math.random) {
  const list = cards.map((c) => ({ ...c }));
  for (let i = list.length - 1; i > 0; i -= 1) {
    const r = rng();
    const clamped = Number.isFinite(r) ? Math.min(0.999999999999, Math.max(0, r)) : 0;
    const j = Math.floor(clamped * (i + 1));
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list;
}

export function isPlayerPlaying(player) {
  return Boolean(player && !player.surrendered && !player.finished && !player.eliminated && !player.waitingNextRound);
}

export function getActivePlayerCount(players) {
  if (!Array.isArray(players)) return 0;
  let count = 0;
  for (const p of players) {
    if (p && !p.surrendered) count += 1;
  }
  return count;
}

export function getPlayingPlayerCount(players) {
  if (!Array.isArray(players)) return 0;
  let count = 0;
  for (const p of players) {
    if (isPlayerPlaying(p)) count += 1;
  }
  return count;
}

function getPlayingPlayerIndicesInOrder(players, fromIndex, direction = 1) {
  const total = Array.isArray(players) ? players.length : 0;
  if (total === 0) return [];
  const dir = direction >= 0 ? 1 : -1;
  const out = [];
  let idx = ((Number(fromIndex) || 0) % total + total) % total;
  for (let step = 0; step < total; step += 1) {
    if (isPlayerPlaying(players[idx])) out.push(idx);
    idx = ((idx + dir) % total + total) % total;
  }
  return out;
}

export function getNextPlayerIndex(players, fromIndex, direction = 1, steps = 1) {
  const total = Array.isArray(players) ? players.length : 0;
  if (total === 0) return 0;
  const playingCount = getPlayingPlayerCount(players);
  if (playingCount === 0) return 0;

  const dir = direction >= 0 ? 1 : -1;
  let idx = ((Number(fromIndex) || 0) % total + total) % total;

  if (steps <= 0) {
    if (isPlayerPlaying(players[idx])) return idx;
    steps = 1;
  }

  let remaining = steps;
  let guard = total * (steps + 2);
  while (remaining > 0 && guard > 0) {
    idx = ((idx + dir) % total + total) % total;
    if (isPlayerPlaying(players[idx])) {
      remaining -= 1;
    }
    guard -= 1;
  }
  return idx;
}

function getCardPoints(card) {
  if (!card) return 0;
  if (card.color === 'wild') return 50;
  if (UNO_NO_MERCY_ACTION_VALUES.includes(card.value)) return 20;
  const parsed = Number(card.value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function calculateHandPoints(hand) {
  if (!Array.isArray(hand)) return 0;
  let sum = 0;
  for (const card of hand) {
    sum += getCardPoints(card);
  }
  return sum;
}

export function getDrawCardAmount(card) {
  if (!card) return 0;
  switch (card.value) {
    case 'draw2':
      return 2;
    case 'draw4':
    case 'wild4':
    case 'wild_reverse4':
      return 4;
    case 'wild6':
      return 6;
    case 'wild8':
      return 8;
    case 'wild10':
      return 10;
    case 'wild15':
      return 15;
    case 'wild25':
      return 25;
    default:
      return 0;
  }
}

export function canStackCard(card, topCard, minAmount = 0, stackingRule = 'hierarchy') {
  const cardAmt = getDrawCardAmount(card);
  const topAmt = minAmount > 0 ? minAmount : getDrawCardAmount(topCard);
  if (cardAmt <= 0 || topAmt <= 0) return false;
  if (stackingRule === 'any') return true;
  return cardAmt >= topAmt;
}

export function getTopDiscardCard(state) {
  if (!state?.discardPile?.length) return null;
  return state.discardPile[state.discardPile.length - 1];
}

export function isCardPlayable(card, hand, state) {
  if (!card || !state) return false;
  const topCard = getTopDiscardCard(state);
  if (!topCard) return false;

  if (state.isStackingActive) {
    if (!state.config?.allowStacking) return false;
    const stackCap = getEffectiveStackCap(state.config);
    if (stackCap > 0 && (state.pendingDrawCount || 0) >= stackCap) return false;
    return canStackCard(card, topCard, state.lastStackAmount || 0, state.config?.stackingRule || 'hierarchy');
  }

  if (card.color === 'wild') {
    if (card.value === 'wild4' && state.config?.wildDraw4Rule === 'strict') {
      if (!state.activeColor) return true;
      return !Array.isArray(hand) || !hand.some((c) => c.color === state.activeColor);
    }
    return true;
  }

  return card.color === state.activeColor || (topCard.color !== 'wild' && card.value === topCard.value);
}

function canJumpIn(card, state) {
  const top = getTopDiscardCard(state);
  return Boolean(
    state.config.enableJumpIn && state.status === 'PLAYING' && !state.isStackingActive &&
    !state.pendingAutoPenalty && !state.pendingUnoHold && card && card.color !== 'wild' &&
    card.color === top?.color && card.value === top.value
  );
}

export function formatCardLabel(card) {
  if (!card) return '';
  const colorLabel = UNO_COLOR_LABELS[card.color] || card.color;
  switch (card.value) {
    case 'skip':
      return `${colorLabel} Skip`;
    case 'skip_everyone':
      return `${colorLabel} Skip Semua`;
    case 'reverse':
      return `${colorLabel} Reverse`;
    case 'discard_all':
      return `${colorLabel} Buang Semua`;
    case 'draw2':
      return `${colorLabel} +2`;
    case 'draw4':
      return `${colorLabel} +4`;
    case 'wild':
      return 'Wild Ganti Warna';
    case 'wild4':
      return 'Wild +4';
    case 'wild_reverse4':
      return 'Wild Reverse +4';
    case 'wild6':
      return 'Wild +6';
    case 'wild8':
      return 'Wild +8';
    case 'wild10':
      return 'Wild +10';
    case 'wild15':
      return 'Wild +15';
    case 'wild25':
      return 'Wild +25';
    case 'wild_roulette':
      return 'Wild Color Roulette';
    case 'wild_gali':
      return 'Wild Gali';
    default:
      return `${colorLabel} ${card.value}`;
  }
}

function recordEvent(state, type, actorId, message, extra = {}) {
  state.eventSeq = (state.eventSeq || 0) + 1;
  state.lastEvent = {
    id: state.eventSeq,
    type,
    actorId: actorId || null,
    message,
    ...extra
  };
}

function bumpVersion(state) {
  state.stateVersion = (state.stateVersion || 0) + 1;
}

function ensurePlayerIndex(state, playerId) {
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx === -1) {
    throw new UnoRuleError('Pemain tidak ditemukan di meja.', 403, 'UNKNOWN_PLAYER');
  }
  return idx;
}

function ensureVulnerableList(state) {
  if (!Array.isArray(state.unoVulnerablePlayerIds)) {
    state.unoVulnerablePlayerIds = state.unoVulnerablePlayerId ? [state.unoVulnerablePlayerId] : [];
  }
  return state.unoVulnerablePlayerIds;
}

function syncVulnerableLegacyField(state) {
  const list = ensureVulnerableList(state);
  state.unoVulnerablePlayerId = list[0] || null;
}

function addUnoVulnerable(state, playerId) {
  if (!playerId) return;
  if (state?.config?.unoPenalty === 'off') return;
  const list = ensureVulnerableList(state);
  if (!list.includes(playerId)) list.push(playerId);
  syncVulnerableLegacyField(state);
}

function removeUnoVulnerable(state, playerId) {
  if (!playerId) return;
  const list = ensureVulnerableList(state);
  state.unoVulnerablePlayerIds = list.filter((id) => id !== playerId);
  syncVulnerableLegacyField(state);
}

function clearAllUnoVulnerable(state) {
  state.unoVulnerablePlayerIds = [];
  state.unoVulnerablePlayerId = null;
}

function isUnoVulnerable(state, playerId) {
  if (!playerId) return false;
  return ensureVulnerableList(state).includes(playerId);
}

function closeCatchWindowIfVoluntaryByOther(state, actorId) {
  const list = ensureVulnerableList(state);
  state.unoVulnerablePlayerIds = list.filter((id) => id === actorId);
  syncVulnerableLegacyField(state);
}

function eliminatePlayerByMercy(state, player) {
  if (!player || player.eliminated) return false;
  player.eliminated = true;
  player.hasCalledUno = false;
  removeUnoVulnerable(state, player.id);
  if (state.pendingUnoHold?.playerId === player.id) {
    state.pendingUnoHold = null;
  }
  if (!Array.isArray(state.asidePile)) state.asidePile = [];
  if (player.hand.length > 0) {
    state.asidePile.push(...player.hand);
    player.hand = [];
  }
  if (!Array.isArray(state.mercyEliminatedIds)) state.mercyEliminatedIds = [];
  if (!state.mercyEliminatedIds.includes(player.id)) {
    state.mercyEliminatedIds.push(player.id);
  }
  return true;
}

function drawCardsWithMercy(state, player, count, rng = Math.random) {
  const drawnCards = [];
  let eliminated = false;
  const mercyLimit = state.config?.mercyLimit || 0;

  for (let i = 0; i < count; i += 1) {
    if (state.drawPile.length === 0) {
      const aside = Array.isArray(state.asidePile) ? state.asidePile : [];
      const canRecycleDiscard = state.discardPile.length > 1;
      if (!canRecycleDiscard && aside.length === 0) {
        break;
      }
      const topCard = state.discardPile.length > 0 ? state.discardPile[state.discardPile.length - 1] : null;
      const recycledDiscard = canRecycleDiscard ? state.discardPile.slice(0, -1) : [];
      state.discardPile = topCard ? [topCard] : [];
      const pool = [...recycledDiscard, ...aside];
      state.asidePile = [];
      state.drawPile = shuffleDeck(pool, rng);
      if (state.drawPile.length === 0) {
        break;
      }
    }

    const card = state.drawPile.pop();
    if (!card) break;
    player.hand.push(card);
    drawnCards.push(card);

    if (mercyLimit > 0 && player.hand.length >= mercyLimit) {
      eliminatePlayerByMercy(state, player);
      eliminated = true;
      break;
    }
  }

  if (drawnCards.length > 0 && !eliminated) {
    // Bagian 6.2: Reset to false whenever hand count increases
    player.hasCalledUno = false;
    removeUnoVulnerable(state, player.id);
  }

  return { drawnCards, eliminated };
}

export function drawCardsFromPile(state, player, count, rng = Math.random) {
  const { drawnCards } = drawCardsWithMercy(state, player, count, rng);
  return drawnCards;
}

function drawUntilTargetColor(state, victim, targetColor, rng = Math.random) {
  const revealedCards = [];
  let eliminated = false;
  let found = false;
  let deckExhausted = false;
  const maxGuard = 500;

  for (let step = 0; step < maxGuard; step += 1) {
    const res = drawCardsWithMercy(state, victim, 1, rng);
    if (res.drawnCards.length === 0) {
      deckExhausted = true;
      break;
    }
    const drawn = res.drawnCards[0];
    revealedCards.push({ id: drawn.id, color: drawn.color, value: drawn.value });
    if (res.eliminated) {
      eliminated = true;
      break;
    }
    if (drawn.color === targetColor) {
      found = true;
      break;
    }
  }

  return { revealedCards, eliminated, found, deckExhausted };
}

function getEffectiveTargetPoints(state) {
  if (state.config?.pointTarget) return state.config.pointTarget;
  return state.config?.gameMode === 'points1000' ? UNO_NO_MERCY_POINT_TARGET : UNO_POINT_TARGET;
}

function resolvePostElimination(state, eliminatedIdx, rng = Math.random, reasonMessage = '') {
  const victim = state.players[eliminatedIdx];
  state.isStackingActive = false;
  state.pendingDrawCount = 0;
  state.lastStackAmount = 0;
  state.challengeEligible = false;
  state.pendingChallenge = null;
  state.pendingAutoPenalty = null;
  state.pendingEffectCardId = null;
  state._pendingWild4Meta = null;
  state.colorChoiceContext = null;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;

  const remainingPlaying = getPlayingPlayerCount(state.players);
  if (remainingPlaying <= 1) {
    const lastPlaying = state.players.find((p) => isPlayerPlaying(p)) || null;
    if (state.config.finishMode === 'last_loser' && Array.isArray(state.finishOrder) && state.finishOrder.length > 0) {
      if (lastPlaying) {
        state.loserId = lastPlaying.id;
        lastPlaying.finishRank = state.finishOrder.length + 1;
      } else if (victim) {
        state.loserId = victim.id;
        victim.finishRank = state.finishOrder.length + 1;
      }
      const winnerIdx = state.players.findIndex((p) => p.id === state.finishOrder[0]);
      if (winnerIdx !== -1) {
        return finishRoundWin(state, winnerIdx, null, {}, rng);
      }
    }

    if (lastPlaying) {
      const survivorIdx = state.players.findIndex((p) => p.id === lastPlaying.id);
      return finishRoundWin(state, survivorIdx, null, {}, rng);
    }
  }

  state.status = 'PLAYING';
  state.currentPlayerIndex = getNextPlayerIndex(state.players, eliminatedIdx, state.direction, 1);
  recordEvent(
    state,
    'mercy_eliminated',
    victim?.id || null,
    reasonMessage ||
      `${victim?.name || 'Pemain'} mencapai batas ${state.config.mercyLimit} kartu dan tersingkir (No Mercy)!`,
    {
      victimId: victim?.id || null,
      mercyLimit: state.config.mercyLimit,
      eliminated: true
    }
  );
  bumpVersion(state);
  return state;
}

function resolveDealerForRound(players, currentDealerIndex, rotateDealer) {
  if (!rotateDealer) {
    const candidate = ((Number(currentDealerIndex) || 0) % players.length + players.length) % players.length;
    if (!players[candidate]?.surrendered) return candidate;
    return getNextPlayerIndex(players, candidate, -1, 1);
  }
  return getNextPlayerIndex(players, currentDealerIndex, 1, 1);
}

function finishRoundWin(state, winnerIdx, lastCard, { extraPenaltyBeforeScore = 0 } = {}, rng = Math.random) {
  const winner = state.players[winnerIdx];
  let penaltyApplied = null;
  const isPointsMode = state.config.gameMode === 'points500' || state.config.gameMode === 'points1000';
  const targetPoints = getEffectiveTargetPoints(state);

  // Bagian 7.A / 6.3: Last card +draw in points mode forces victim to draw before tallying points (Mercy applies!)
  const lastPlusAmt = getDrawCardAmount(lastCard);
  if (
    isPointsMode &&
    lastPlusAmt > 0 &&
    getPlayingPlayerCount(state.players) >= 1
  ) {
    const drawCount = extraPenaltyBeforeScore > 0 ? extraPenaltyBeforeScore : lastPlusAmt;
    let dir = state.direction;
    if (lastCard?.value === 'wild_reverse4' && getPlayingPlayerCount(state.players) >= 2) {
      dir *= -1;
    }
    const victimIdx = getNextPlayerIndex(state.players, winnerIdx, dir, 1);
    const victim = state.players[victimIdx];
    if (victim && victim.id !== winner.id && isPlayerPlaying(victim)) {
      const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, drawCount, rng);
      penaltyApplied = {
        victimId: victim.id,
        victimName: victim.name,
        drawnCount: drawnCards.length,
        eliminated
      };
    }
  }

  let handPointsSum = 0;
  for (let i = 0; i < state.players.length; i += 1) {
    const p = state.players[i];
    if (i === winnerIdx || !isPlayerPlaying(p)) continue;
    handPointsSum += calculateHandPoints(p.hand);
  }

  const mercyEliminatedCount = Array.isArray(state.mercyEliminatedIds) ? state.mercyEliminatedIds.length : 0;
  const mercyBonus = isPointsMode ? mercyEliminatedCount * UNO_MERCY_BONUS_POINTS : 0;
  const roundPoints = handPointsSum + mercyBonus;

  if (isPointsMode) {
    winner.score += roundPoints;
  } else {
    winner.score += 1;
  }
  if (state.config.gameMode === 'quick' || winner.score >= targetPoints) {
    winner.wins = (winner.wins || 0) + 1;
  }

  const loserPlayer = state.loserId ? state.players.find((p) => p.id === state.loserId) : null;

  state.lastRoundBreakdown = {
    roundNumber: state.roundNumber,
    winnerId: winner.id,
    winnerName: winner.name,
    loserId: state.loserId || null,
    loserName: loserPlayer ? loserPlayer.name : null,
    finishOrder: [...(state.finishOrder || [])],
    handPointsSum,
    mercyBonus,
    mercyEliminatedCount,
    pointTarget: targetPoints,
    roundPoints,
    totalScore: winner.score,
    penaltyApplied,
    perPlayer: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: Boolean(p.isBot),
      surrendered: Boolean(p.surrendered),
      eliminated: Boolean(p.eliminated),
      finished: Boolean(p.finished),
      finishRank: p.finishRank || null,
      isLoser: Boolean(state.loserId && p.id === state.loserId),
      cardsLeft: p.hand.length,
      handPoints: p.id === winner.id || !isPlayerPlaying(p) ? 0 : calculateHandPoints(p.hand),
      totalScore: p.score,
      wins: p.wins || 0
    }))
  };

  state.pendingEffectCardId = null;
  state._pendingWild4Meta = null;
  state.colorChoiceContext = null;
  state.pendingChallenge = null;
  state.pendingAutoPenalty = null;
  state.pendingUnoHold = null;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  clearAllUnoVulnerable(state);
  state.isStackingActive = false;
  state.pendingDrawCount = 0;
  state.lastStackAmount = 0;
  state.challengeEligible = false;
  state.roundWinnerId = winner.id;

  const isLastLoser = state.config.finishMode === 'last_loser';
  if (state.config.gameMode === 'quick' || winner.score >= targetPoints) {
    state.status = 'GAME_OVER';
    state.winnerId = winner.id;
    recordEvent(
      state,
      'game_over',
      winner.id,
      isPointsMode
        ? `${winner.name} menang pertandingan UNO dengan ${winner.score} poin!`
        : isLastLoser && loserPlayer
          ? `Ronde selesai! ${winner.name} Juara 1, ${loserPlayer.name} kalah terakhir.`
          : `${winner.name} menghabiskan kartu dan memenangkan UNO!`
    );
  } else {
    state.status = 'ROUND_OVER';
    state.winnerId = null;
    recordEvent(
      state,
      'round_over',
      winner.id,
      isLastLoser && loserPlayer
        ? `Ronde ${state.roundNumber} selesai! ${winner.name} Juara 1 (+${roundPoints} poin), ${loserPlayer.name} terakhir.`
        : `${winner.name} memenangkan Ronde ${state.roundNumber} (+${roundPoints} poin, total ${winner.score}/${targetPoints}).`
    );
  }

  bumpVersion(state);
  return state;
}

export function createUnoMatch({ players = [], config = {}, dealerIndex = null } = {}) {
  const cleanPlayers = players.map((p, idx) => ({
    id: String(p.id || `p${idx + 1}`),
    name: String(p.name || `Pemain ${idx + 1}`),
    isBot: Boolean(p.isBot),
    hand: [],
    hasCalledUno: false,
    score: 0,
    wins: Number.isFinite(p.wins) ? p.wins : 0,
    surrendered: false,
    eliminated: false,
    finished: false,
    finishRank: null,
    ready: Boolean(p.ready),
    connected: p.connected !== undefined ? Boolean(p.connected) : true,
    consecutiveTimeouts: 0
  }));

  const resolvedDealer =
    Number.isInteger(dealerIndex) && cleanPlayers.length > 0
      ? ((dealerIndex % cleanPlayers.length) + cleanPlayers.length) % cleanPlayers.length
      : Math.max(0, cleanPlayers.length - 1);

  return {
    gameId: UNO_GAME_ID,
    gameName: UNO_GAME_NAME,
    status: 'LOBBY',
    players: cleanPlayers,
    dealerIndex: resolvedDealer,
    roundNumber: 0,
    currentPlayerIndex: 0,
    direction: 1,
    drawPile: [],
    discardPile: [],
    asidePile: [],
    activeColor: null,
    pendingEffectCardId: null,
    drawnCardId: null,
    hasDrawnThisTurn: false,
    unoVulnerablePlayerId: null,
    unoVulnerablePlayerIds: [],
    mercyEliminatedIds: [],
    isStackingActive: false,
    pendingDrawCount: 0,
    lastStackAmount: 0,
    challengeEligible: false,
    pendingChallenge: null,
    pendingAutoPenalty: null,
    pendingUnoHold: null,
    _pendingWild4Meta: null,
    colorChoiceContext: null,
    lastRevealDraw: null,
    finishOrder: [],
    loserId: null,
    winnerId: null,
    roundWinnerId: null,
    lastRoundBreakdown: null,
    stateVersion: 1,
    eventSeq: 0,
    lastEvent: null,
    config: normalizeUnoConfig(config)
  };
}

export function resetMatchToLobby(state) {
  state.status = 'LOBBY';
  state.roundNumber = 0;
  state.dealerIndex = Math.max(0, state.players.length - 1);
  state.currentPlayerIndex = 0;
  state.direction = 1;
  state.drawPile = [];
  state.discardPile = [];
  state.asidePile = [];
  state.activeColor = null;
  state.pendingEffectCardId = null;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  clearAllUnoVulnerable(state);
  state.mercyEliminatedIds = [];
  state.isStackingActive = false;
  state.pendingDrawCount = 0;
  state.lastStackAmount = 0;
  state.challengeEligible = false;
  state.pendingChallenge = null;
  state.pendingAutoPenalty = null;
  state.pendingUnoHold = null;
  state._pendingWild4Meta = null;
  state.colorChoiceContext = null;
  state.lastRevealDraw = null;
  state.finishOrder = [];
  state.loserId = null;
  state.winnerId = null;
  state.roundWinnerId = null;
  state.lastRoundBreakdown = null;

  for (const p of state.players) {
    p.hand = [];
    p.hasCalledUno = false;
    p.score = 0;
    p.wins = p.wins || 0;
    p.surrendered = false;
    p.waitingNextRound = false;
    p.eliminated = false;
    p.finished = false;
    p.finishRank = null;
    p.consecutiveTimeouts = 0;
  }

  recordEvent(state, 'lobby_reset', null, 'Kembali ke ruang tunggu untuk ronde baru.');
  bumpVersion(state);
  return state;
}

export function startUnoRound(state, rng = Math.random, { rotateDealer = false } = {}) {
  const activeCount = getActivePlayerCount(state.players);
  if (activeCount < 2) {
    throw new UnoRuleError('Minimal 2 pemain aktif untuk memulai UNO.', 400);
  }

  // Reset per-round finished & eliminated state BEFORE resolving next dealer!
  for (const p of state.players) {
    p.hand = [];
    p.hasCalledUno = false;
    p.waitingNextRound = false;
    p.eliminated = false;
    p.finished = false;
    p.finishRank = null;
  }

  state.roundNumber = (state.roundNumber || 0) + 1;
  state.dealerIndex = resolveDealerForRound(state.players, state.dealerIndex, rotateDealer);
  state.direction = 1;
  state.asidePile = [];
  state.mercyEliminatedIds = [];
  state.pendingEffectCardId = null;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  clearAllUnoVulnerable(state);
  state.isStackingActive = false;
  state.pendingDrawCount = 0;
  state.lastStackAmount = 0;
  state.challengeEligible = false;
  state.pendingChallenge = null;
  state.pendingAutoPenalty = null;
  state.pendingUnoHold = null;
  state._pendingWild4Meta = null;
  state.colorChoiceContext = null;
  state.lastRevealDraw = null;
  state.finishOrder = [];
  state.loserId = null;
  state.winnerId = null;
  state.roundWinnerId = null;

  const initialHandSize = state.config?.initialHandSize || UNO_DEFAULT_INITIAL_HAND;
  const deckType = state.config?.deckType || (state.config?.allowStacking ? 'extreme' : 'classic');
  const plusCardScale = normalizePlusCardScale(state.config?.plusCardScale);
  let deck;
  if (deckType === 'no_mercy') {
    state.deckCount = activeCount * initialHandSize > 110 ? 2 : 1;
    deck = shuffleDeck(createNoMercyDeck({ deckCount: state.deckCount, plusCardScale }), rng);
  } else if (deckType === 'extreme') {
    state.deckCount = 2;
    deck = shuffleDeck(createUnoDeck({ deckCount: 2, includeMegaPlus: true, plusCardScale }), rng);
  } else {
    state.deckCount = activeCount * initialHandSize > 56 ? 2 : 1;
    deck = shuffleDeck(createUnoDeck({ deckCount: state.deckCount, includeMegaPlus: false, plusCardScale }), rng);
  }

  // Deal initialHandSize cards (5..20) only to active (!surrendered) players
  for (let c = 0; c < initialHandSize; c += 1) {
    let idx = state.dealerIndex;
    for (let step = 0; step < state.players.length; step += 1) {
      idx = (idx + 1) % state.players.length;
      if (!state.players[idx].surrendered) {
        state.players[idx].hand.push(deck.pop());
      }
    }
  }

  const firstActive = getNextPlayerIndex(state.players, state.dealerIndex, 1, 1);

  if (state.config?.openingCardRule === 'number_only' || (deckType === 'no_mercy' && state.config?.openingCardRule !== 'classic')) {
    // Flip cards into discardPile until a colored Number Card appears (0/7 are normal numbers!)
    const initialDiscard = [];
    let opener = deck.pop();
    while (opener && (!UNO_NUMBER_VALUES.includes(opener.value) || opener.color === 'wild')) {
      initialDiscard.push(opener);
      if (deck.length === 0) break;
      opener = deck.pop();
    }
    if (opener) initialDiscard.push(opener);
    state.drawPile = deck;
    state.discardPile = initialDiscard;
    state.status = 'PLAYING';
    state.activeColor = opener && UNO_COLORS.includes(opener.color) ? opener.color : 'red';
    state.currentPlayerIndex = firstActive;
    const modeLabel = deckType === 'no_mercy' ? ' No Mercy' : '';
    recordEvent(
      state,
      'round_start',
      state.players[firstActive].id,
      `Ronde ${state.roundNumber}${modeLabel} dimulai! Kartu awal ${formatCardLabel(opener)}, giliran ${state.players[firstActive].name}.`
    );
    bumpVersion(state);
    return state;
  }

  // Classic / Extreme opener: Wild Draw Four / Mega Plus may never open a round
  let opener = deck.pop();
  let safety = 0;
  while (opener && (getDrawCardAmount(opener) >= 4 || opener.value === 'wild_roulette' || opener.value === 'wild_gali') && safety < 25) {
    deck.unshift(opener);
    deck = shuffleDeck(deck, rng);
    opener = deck.pop();
    safety += 1;
  }

  state.drawPile = deck;
  state.discardPile = opener ? [opener] : [];

  if (!opener) {
    state.status = 'PLAYING';
    state.activeColor = 'red';
    state.currentPlayerIndex = firstActive;
  } else if (opener.value === 'wild') {
    state.status = 'CHOOSING_COLOR';
    state.activeColor = null;
    state.pendingEffectCardId = opener.id;
    state._pendingWild4Meta = { isOpenerWild: true };
    state.colorChoiceContext = {
      kind: 'opener_wild',
      chooserId: state.players[firstActive].id,
      offenderId: state.players[firstActive].id,
      victimId: null
    };
    state.currentPlayerIndex = firstActive;
    recordEvent(
      state,
      'opener_wild',
      state.players[firstActive].id,
      `Kartu pembuka Wild! ${state.players[firstActive].name} memilih warna awal.`
    );
  } else if (opener.value === 'skip') {
    state.status = 'PLAYING';
    state.activeColor = opener.color;
    const skippedPlayer = state.players[firstActive];
    const nextIdx = getNextPlayerIndex(state.players, firstActive, 1, 1);
    state.currentPlayerIndex = nextIdx;
    recordEvent(
      state,
      'opener_skip',
      skippedPlayer.id,
      `Kartu pembuka ${formatCardLabel(opener)}: ${skippedPlayer.name} dilewati, giliran ${state.players[nextIdx].name}.`,
      { skippedPlayerId: skippedPlayer.id }
    );
  } else if (opener.value === 'reverse') {
    state.status = 'PLAYING';
    state.activeColor = opener.color;
    state.direction = -1;
    // Bagian 3: Dealer goes first with reversed direction
    state.currentPlayerIndex = state.dealerIndex;
    const starter = state.players[state.dealerIndex];
    recordEvent(
      state,
      'opener_reverse',
      starter.id,
      `Kartu pembuka ${formatCardLabel(opener)}: arah dibalik, ${starter.name} (Dealer) jalan pertama!`
    );
  } else if (opener.value === 'draw2') {
    state.activeColor = opener.color;
    const victim = state.players[firstActive];
    if (state.config.allowStacking) {
      state.status = 'PLAYING';
      state.isStackingActive = true;
      state.pendingDrawCount = 2;
      state.lastStackAmount = 2;
      state.challengeEligible = false;
      state.currentPlayerIndex = firstActive;
      recordEvent(
        state,
        'opener_draw2_stack',
        victim.id,
        `Kartu pembuka ${formatCardLabel(opener)}: ${victim.name} dapat menumpuk +2/+4 atau mengambil 2 kartu.`
      );
    } else {
      const { eliminated } = drawCardsWithMercy(state, victim, 2, rng);
      if (eliminated) {
        return resolvePostElimination(state, firstActive, rng);
      }
      const nextIdx = getNextPlayerIndex(state.players, firstActive, 1, 1);
      state.status = 'PLAYING';
      state.currentPlayerIndex = nextIdx;
      recordEvent(
        state,
        'opener_draw2',
        victim.id,
        `Kartu pembuka ${formatCardLabel(opener)}: ${victim.name} ambil 2 kartu dan dilewati!`,
        { victimId: victim.id, drawnCount: 2 }
      );
    }
  } else {
    state.status = 'PLAYING';
    state.activeColor = opener.color;
    state.currentPlayerIndex = firstActive;
    recordEvent(
      state,
      'round_start',
      state.players[firstActive].id,
      `Ronde ${state.roundNumber} dimulai! Kartu awal ${formatCardLabel(opener)}, giliran ${state.players[firstActive].name}.`
    );
  }

  bumpVersion(state);
  return state;
}

export function playCard(state, playerId, cardId, rng = Math.random, { deferAutoPenalty = false, swapTargetId } = {}) {
  if (state.status !== 'PLAYING') {
    throw new UnoRuleError('Sedang menunggu aksi khusus sebelum dapat memainkan kartu.', 409, 'INVALID_STATE');
  }
  if (state.pendingAutoPenalty) {
    throw new UnoRuleError('Penalti kartu sebelumnya sedang diproses. Tunggu sebentar.', 409, 'PENALTY_PENDING');
  }
  if (state.pendingUnoHold) {
    throw new UnoRuleError('Jendela tangkap UNO sedang berlangsung. Tunggu sebentar.', 409, 'UNO_HOLD_PENDING');
  }

  const pIdx = ensurePlayerIndex(state, playerId);
  const player = state.players[pIdx];
  const cardIndex = player.hand.findIndex((c) => c.id === cardId);
  const card = player.hand[cardIndex];
  if (pIdx !== state.currentPlayerIndex && !canJumpIn(card, state)) {
    throw new UnoRuleError('Bukan giliran Anda.', 409, 'NOT_YOUR_TURN');
  }

  if (player.surrendered) {
    throw new UnoRuleError('Anda sudah menyerah pada ronde ini.', 403, 'PLAYER_SURRENDERED');
  }
  if (player.eliminated) {
    throw new UnoRuleError('Anda sudah tersingkir (No Mercy) pada ronde ini.', 403, 'PLAYER_ELIMINATED');
  }
  if (player.finished) {
    throw new UnoRuleError('Anda sudah menyelesaikan kartu pada ronde ini.', 403, 'PLAYER_FINISHED');
  }
  if (player.waitingNextRound) {
    throw new UnoRuleError('Anda menunggu ronde berikutnya.', 403, 'PLAYER_WAITING');
  }

  if (cardIndex === -1) {
    throw new UnoRuleError('Kartu tidak ditemukan di tangan Anda.', 400, 'CARD_NOT_IN_HAND');
  }

  // Bagian 10.B.1: Validate before anything moves
  if (!isCardPlayable(card, player.hand, state)) {
    throw new UnoRuleError('Kartu ini tidak cocok dengan warna, simbol, atau status meja saat ini.', 400, 'CARD_NOT_PLAYABLE');
  }
  let swapTargetIndex;
  if (state.config.enable07Rules && card.value === '7' && player.hand.length > 1 &&
      state.config.manualSevenSwap && swapTargetId != null) {
    swapTargetIndex = state.players.findIndex((p, idx) => idx !== pIdx && p.id === swapTargetId && isPlayerPlaying(p));
    if (swapTargetIndex === -1) {
      throw new UnoRuleError('Pilih lawan yang masih bermain untuk bertukar kartu.', 400, 'INVALID_SWAP_TARGET');
    }
  }

  state.currentPlayerIndex = pIdx;
  player.consecutiveTimeouts = 0;
  state.hasDrawnThisTurn = false;
  state.lastRevealDraw = null;

  // Bagian 6.3: Voluntary action by another player closes any open catch window
  closeCatchWindowIfVoluntaryByOther(state, playerId);

  // Bagian 10.B.2: Calculate wasIllegal BEFORE removing +4 from hand
  let wild4Meta = null;
  if (card.value === 'wild4') {
    const previousActiveColor = state.activeColor;
    const remainingHand = player.hand.filter((c) => c.id !== card.id);
    const wasIllegal = Boolean(
      state.config.wildDraw4Rule === 'challenge' &&
        previousActiveColor &&
        remainingHand.some((c) => c.color === previousActiveColor)
    );
    wild4Meta = {
      wasIllegal,
      previousActiveColor,
      wasStackingBefore: Boolean(state.isStackingActive)
    };
  }

  // Bagian 10.B.3: Move card (and same-color extras if Discard All) from hand to discardPile
  player.hand.splice(cardIndex, 1);
  let discardedExtra = 0;
  if (card.value === 'discard_all' && card.color !== 'wild') {
    const extraSameColor = [];
    const kept = [];
    for (const c of player.hand) {
      if (c.color === card.color) {
        extraSameColor.push(c);
      } else {
        kept.push(c);
      }
    }
    if (extraSameColor.length > 0) {
      player.hand = kept;
      // Put beneath Discard All so Discard All stays on top
      state.discardPile.push(...extraSameColor);
      discardedExtra = extraSameColor.length;
    }
  }
  state.discardPile.push(card);

  // Bagian 10.B.4: Check win / podium finish BEFORE color choice, 0/7 swap, or Challenge
  if (player.hand.length === 0) {
    const isLastLoserMode = state.config.finishMode === 'last_loser';
    const otherPlayingCount = state.players.filter((p, idx) => idx !== pIdx && isPlayerPlaying(p)).length;

    if (isLastLoserMode) {
      if (!Array.isArray(state.finishOrder)) state.finishOrder = [];
      player.finished = true;
      player.hasCalledUno = false;
      player.finishRank = state.finishOrder.length + 1;
      state.finishOrder.push(player.id);
      removeUnoVulnerable(state, player.id);

      if (otherPlayingCount >= 2) {
        // Round continues until only 1 loser remains!
        const plusAmt = getDrawCardAmount(card);

        if (card.value === 'wild_roulette' || card.value === 'wild_gali') {
          const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
          const victim = state.players[victimIdx];
          const targetColor = state.activeColor || 'red';
          const rouletteRes = drawUntilTargetColor(state, victim, targetColor, rng);
          state.lastRevealDraw = {
            kind: 'wild_roulette',
            actorId: player.id,
            victimId: victim.id,
            targetColor,
            cards: rouletteRes.revealedCards,
            eliminated: rouletteRes.eliminated
          };
          if (rouletteRes.eliminated) {
            return resolvePostElimination(
              state,
              victimIdx,
              rng,
              `${player.name} Juara ${player.finishRank}! ${victim.name} menggali Roulette warna ${UNO_COLOR_LABELS[targetColor]} hingga batas Mercy dan tersingkir!`
            );
          }
          state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
          state.status = 'PLAYING';
          recordEvent(
            state,
            'player_finished',
            player.id,
            `${player.name} Juara ${player.finishRank}! ${victim.name} menggali ${rouletteRes.revealedCards.length} kartu Roulette (${UNO_COLOR_LABELS[targetColor]}).`,
            {
              finishedPlayerId: player.id,
              finishRank: player.finishRank,
              remainingCount: otherPlayingCount,
              cardValue: card.value,
              victimId: victim.id,
              drawnCount: rouletteRes.revealedCards.length,
              revealedCards: rouletteRes.revealedCards
            }
          );
          bumpVersion(state);
          return state;
        }

        if (card.color === 'wild') {
          state.activeColor = state.activeColor || 'red';
          if (card.value === 'wild_reverse4') {
            state.direction *= -1;
          }
          if (plusAmt > 0) {
            const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
            const victim = state.players[victimIdx];
            if (state.config.allowStacking) {
              state.isStackingActive = true;
              state.pendingDrawCount = applyStackCapValue(state.config, state.pendingDrawCount, plusAmt);
              state.lastStackAmount = plusAmt;
              state.challengeEligible = false;
              state.currentPlayerIndex = victimIdx;
            } else {
              const { eliminated } = drawCardsWithMercy(state, victim, plusAmt, rng);
              if (eliminated) {
                return resolvePostElimination(state, victimIdx, rng);
              }
              state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
            }
          } else {
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
          }
        } else {
          state.activeColor = card.color;
          if (card.value === 'skip') {
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
          } else if (card.value === 'skip_everyone') {
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
          } else if (card.value === 'reverse') {
            state.direction *= -1;
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
          } else if (plusAmt > 0) {
            const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
            const victim = state.players[victimIdx];
            if (state.config.allowStacking) {
              state.isStackingActive = true;
              state.pendingDrawCount = applyStackCapValue(state.config, state.pendingDrawCount, plusAmt);
              state.lastStackAmount = plusAmt;
              state.challengeEligible = false;
              state.currentPlayerIndex = victimIdx;
            } else {
              const { eliminated } = drawCardsWithMercy(state, victim, plusAmt, rng);
              if (eliminated) {
                return resolvePostElimination(state, victimIdx, rng);
              }
              state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
            }
          } else {
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
          }
        }
        state.status = 'PLAYING';
        recordEvent(
          state,
          'player_finished',
          player.id,
          `${player.name} habis kartu dan meraih Juara ${player.finishRank}! Permainan lanjut (${otherPlayingCount} pemain tersisa).`,
          {
            finishedPlayerId: player.id,
            finishRank: player.finishRank,
            remainingCount: otherPlayingCount,
            cardValue: card.value,
            color: state.activeColor
          }
        );
        bumpVersion(state);
        return state;
      }

      // Only 1 playing player left -> mark them as final loser and finish round!
      const lastRemaining = state.players.find((p) => isPlayerPlaying(p)) || null;
      if (lastRemaining) {
        state.loserId = lastRemaining.id;
        lastRemaining.finishRank = state.finishOrder.length + 1;
      }
      const firstWinnerIdx = state.players.findIndex((p) => p.id === state.finishOrder[0]);
      const plusAmt = getDrawCardAmount(card);
      const extraPenalty =
        state.isStackingActive && plusAmt > 0
          ? applyStackCapValue(state.config, state.pendingDrawCount, plusAmt)
          : 0;
      return finishRoundWin(
        state,
        firstWinnerIdx !== -1 ? firstWinnerIdx : pIdx,
        card,
        { extraPenaltyBeforeScore: extraPenalty },
        rng
      );
    }

    const plusAmt = getDrawCardAmount(card);
    const extraPenalty =
      state.isStackingActive && plusAmt > 0
        ? applyStackCapValue(state.config, state.pendingDrawCount, plusAmt)
        : 0;
    return finishRoundWin(state, pIdx, card, { extraPenaltyBeforeScore: extraPenalty }, rng);
  }

  // Bagian 10.B.7: Check UNO vulnerability before next turn
  if (player.hand.length === 1 && !player.hasCalledUno) {
    addUnoVulnerable(state, player.id);
  }

  // Bagian 10.B.5: Color handling for Wild cards
  if (card.color === 'wild') {
    const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const victim = state.players[victimIdx];

    if (card.value === 'wild_roulette' || card.value === 'wild_gali') {
      state.status = 'CHOOSING_COLOR';
      state.pendingEffectCardId = card.id;
      state.currentPlayerIndex = pIdx; // Actor chooses color; victim digs until that color!
      state._pendingWild4Meta = {
        kind: 'wild_roulette',
        offenderId: player.id,
        victimId: victim.id
      };
      state.colorChoiceContext = {
        kind: 'wild_roulette',
        chooserId: player.id,
        offenderId: player.id,
        victimId: victim.id
      };
      recordEvent(
        state,
        'choosing_color',
        player.id,
        `${player.name} melempar Wild Color Roulette dan memilih warna target untuk ${victim.name}!`,
        { cardValue: 'wild_roulette', victimId: victim.id }
      );
      bumpVersion(state);
      return state;
    }

    state.status = 'CHOOSING_COLOR';
    state.pendingEffectCardId = card.id;
    state._pendingWild4Meta = wild4Meta || {
      wasIllegal: false,
      previousActiveColor: state.activeColor,
      wasStackingBefore: Boolean(state.isStackingActive)
    };
    state.colorChoiceContext = {
      kind: card.value,
      chooserId: player.id,
      offenderId: player.id,
      victimId: victim?.id || null
    };
    recordEvent(
      state,
      'choosing_color',
      player.id,
      `${player.name} memainkan ${formatCardLabel(card)} dan sedang memilih warna.`
    );
    bumpVersion(state);
    return state;
  }

  state.activeColor = card.color;

  // Bagian 10.B.6: Action & No Mercy card effects
  if (card.value === 'skip') {
    const playingCount = getPlayingPlayerCount(state.players);
    const skippedIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const nextIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
    state.currentPlayerIndex = nextIdx;
    if (playingCount === 2 && deferAutoPenalty && isUnoVulnerable(state, player.id)) {
      state.pendingUnoHold = { playerId: player.id };
    }
    recordEvent(
      state,
      'skip',
      player.id,
      `${player.name} memainkan ${formatCardLabel(card)}: ${state.players[skippedIdx].name} dilewati!`,
      { cardValue: 'skip', skippedPlayerId: state.players[skippedIdx].id }
    );
  } else if (card.value === 'skip_everyone') {
    state.currentPlayerIndex = pIdx;
    if (deferAutoPenalty && isUnoVulnerable(state, player.id)) {
      state.pendingUnoHold = { playerId: player.id };
    }
    recordEvent(
      state,
      'skip_everyone',
      player.id,
      `${player.name} memainkan ${formatCardLabel(card)}: Semua lawan dilewati, ${player.name} jalan lagi!`,
      { cardValue: 'skip_everyone', color: card.color }
    );
  } else if (card.value === 'reverse') {
    const playingCount = getPlayingPlayerCount(state.players);
    if (playingCount === 2) {
      const skippedIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      const nextIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      state.currentPlayerIndex = nextIdx;
      if (deferAutoPenalty && isUnoVulnerable(state, player.id)) {
        state.pendingUnoHold = { playerId: player.id };
      }
      recordEvent(
        state,
        'reverse',
        player.id,
        `${player.name} memainkan Reverse (2 pemain aktif = Skip): ${state.players[skippedIdx].name} dilewati!`,
        { cardValue: 'reverse', actedAsSkip: true, skippedPlayerId: state.players[skippedIdx].id }
      );
    } else {
      state.direction *= -1;
      const nextIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      state.currentPlayerIndex = nextIdx;
      recordEvent(
        state,
        'reverse',
        player.id,
        `${player.name} membalik arah putaran (${state.direction === 1 ? 'Searah Jarum Jam' : 'Berlawanan Arah'})!`,
        { cardValue: 'reverse', direction: state.direction }
      );
    }
  } else if (card.value === 'draw2' || card.value === 'draw4') {
    const amt = getDrawCardAmount(card);
    const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const victim = state.players[victimIdx];

    if (state.config.allowStacking) {
      state.isStackingActive = true;
      state.pendingDrawCount = applyStackCapValue(state.config, state.pendingDrawCount, amt);
      state.lastStackAmount = amt;
      state.challengeEligible = false;
      state.currentPlayerIndex = victimIdx;
      recordEvent(
        state,
        card.value === 'draw4' ? 'stack_draw4' : 'stack_draw2',
        player.id,
        `${player.name} menaikkan tumpukan +${amt}! Total penalti: +${state.pendingDrawCount} ke ${victim.name}.`,
        { cardValue: card.value, pendingDrawCount: state.pendingDrawCount, addedCount: amt }
      );
    } else if (deferAutoPenalty && isUnoVulnerable(state, player.id)) {
      // Bagian 6.3 / 8.7: Wait 1.5-3s before auto-drawing penalty so human victim/others can Catch UNO!
      state.pendingAutoPenalty = {
        kind: card.value,
        offenderId: player.id,
        victimId: victim.id,
        count: amt,
        cardValue: card.value
      };
      recordEvent(
        state,
        card.value === 'draw4' ? 'draw4_pending' : 'draw2_pending',
        player.id,
        `${player.name} melempar ${formatCardLabel(card)} ke ${victim.name} (lupa teriak UNO!).`,
        { cardValue: card.value, victimId: victim.id, pendingPenalty: true }
      );
    } else {
      const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, amt, rng);
      if (eliminated) {
        return resolvePostElimination(state, victimIdx, rng);
      }
      const nextIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      state.currentPlayerIndex = nextIdx;
      recordEvent(
        state,
        card.value === 'draw4' ? 'draw4' : 'draw2',
        player.id,
        `${player.name} melempar ${formatCardLabel(card)}: ${victim.name} ambil ${drawnCards.length} kartu dan dilewati!`,
        { cardValue: card.value, victimId: victim.id, drawnCount: drawnCards.length }
      );
    }
  } else if (card.value === 'discard_all') {
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'discard_all',
      player.id,
      discardedExtra > 0
        ? `${player.name} memainkan ${formatCardLabel(card)} dan membuang ${discardedExtra + 1} kartu ${UNO_COLOR_LABELS[card.color]} sekaligus!`
        : `${player.name} memainkan ${formatCardLabel(card)}.`,
      { cardValue: 'discard_all', color: card.color, discardedExtra }
    );
  } else if (state.config.enable07Rules && card.value === '0') {
    // 0 Pass: rotate all playing hands simultaneously in state.direction
    const cycle = getPlayingPlayerIndicesInOrder(state.players, pIdx, state.direction);
    const cycleIds = cycle.map((idx) => state.players[idx].id);
    if (cycle.length >= 2) {
      const snapshotHands = cycle.map((idx) => state.players[idx].hand);
      for (let k = 0; k < cycle.length; k += 1) {
        const receiverIdx = cycle[(k + 1) % cycle.length];
        state.players[receiverIdx].hand = snapshotHands[k];
      }
    }
    clearAllUnoVulnerable(state);
    for (const idx of cycle) {
      const p = state.players[idx];
      p.hasCalledUno = false;
      if (p.hand.length === 1) {
        addUnoVulnerable(state, p.id);
      }
    }
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'zero_pass',
      player.id,
      `${player.name} memainkan 0 Pass! Seluruh tangan pemain berputar ${state.direction === 1 ? 'searah' : 'berlawanan arah'}.`,
      { cardValue: '0', color: card.color, direction: state.direction, cycleIds }
    );
  } else if (state.config.enable07Rules && card.value === '7') {
    const targetIdx = swapTargetIndex ?? getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const target = state.players[targetIdx];
    const actorCountBefore = player.hand.length;
    const targetCountBefore = target ? target.hand.length : 0;
    if (target && targetIdx !== pIdx) {
      const myHand = player.hand;
      player.hand = target.hand;
      target.hand = myHand;
      player.hasCalledUno = false;
      target.hasCalledUno = false;
      removeUnoVulnerable(state, player.id);
      removeUnoVulnerable(state, target.id);
      if (player.hand.length === 1) addUnoVulnerable(state, player.id);
      if (target.hand.length === 1) addUnoVulnerable(state, target.id);
    }
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'seven_swap',
      player.id,
      `${player.name} memainkan 7 Swap dan bertukar tangan dengan ${target ? target.name : 'lawan'}!`,
      {
        cardValue: '7',
        color: card.color,
        targetId: target?.id || null,
        targetName: target?.name || null,
        actorCountBefore,
        targetCountBefore
      }
    );
  } else {
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'play',
      player.id,
      `${player.name} memainkan ${formatCardLabel(card)}.`,
      { cardValue: card.value, color: card.color }
    );
  }

  bumpVersion(state);
  return state;
}

export function chooseWildColor(state, playerId, color, rng = Math.random, { deferAutoPenalty = false } = {}) {
  if (state.status !== 'CHOOSING_COLOR') {
    throw new UnoRuleError('Saat ini tidak sedang memilih warna Wild.', 409, 'INVALID_STATE');
  }
  if (!UNO_COLORS.includes(color)) {
    throw new UnoRuleError('Warna tidak valid. Pilih merah, kuning, hijau, atau biru.', 400, 'INVALID_COLOR');
  }

  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    throw new UnoRuleError('Bukan Anda yang sedang memilih warna.', 409, 'NOT_YOUR_TURN');
  }

  const player = state.players[pIdx];
  player.consecutiveTimeouts = 0;

  const effectCard = getTopDiscardCard(state);
  const meta = state._pendingWild4Meta || {};
  state.activeColor = color;
  state.pendingEffectCardId = null;
  state._pendingWild4Meta = null;
  state.colorChoiceContext = null;

  // Opening Wild card: first player keeps turn after picking color
  if (meta.isOpenerWild) {
    state.status = 'PLAYING';
    recordEvent(
      state,
      'color_chosen',
      player.id,
      `${player.name} memilih warna awal ${UNO_COLOR_LABELS[color]} dan langsung bermain.`,
      { color }
    );
    bumpVersion(state);
    return state;
  }

  if (meta.kind === 'wild_roulette' || meta.kind === 'wild_gali') {
    const victimIdx = state.players.findIndex((p) => p.id === meta.victimId);
    const victim = victimIdx !== -1 && isPlayerPlaying(state.players[victimIdx])
      ? state.players[victimIdx]
      : state.players[getNextPlayerIndex(state.players, pIdx, state.direction, 1)];
    const resolvedVictimIdx = state.players.findIndex((p) => p.id === victim.id);

    if (deferAutoPenalty && isUnoVulnerable(state, player.id)) {
      state.status = 'PLAYING';
      state.pendingAutoPenalty = {
        kind: 'wild_roulette',
        offenderId: player.id,
        victimId: victim.id,
        targetColor: color,
        cardValue: 'wild_roulette'
      };
      recordEvent(
        state,
        'wild_roulette_pending',
        player.id,
        `${player.name} memilih warna ${UNO_COLOR_LABELS[color]} untuk Color Roulette ke ${victim.name} (lupa teriak UNO!).`,
        { color, victimId: victim.id, pendingPenalty: true }
      );
      bumpVersion(state);
      return state;
    }

    const res = drawUntilTargetColor(state, victim, color, rng);
    state.lastRevealDraw = {
      kind: 'wild_roulette',
      offenderId: player.id,
      victimId: victim.id,
      targetColor: color,
      cards: res.revealedCards,
      eliminated: res.eliminated
    };
    if (res.eliminated) {
      return resolvePostElimination(
        state,
        resolvedVictimIdx,
        rng,
        `${victim.name} menggali Roulette warna ${UNO_COLOR_LABELS[color]} sebanyak ${res.revealedCards.length} kartu hingga batas Mercy dan tersingkir!`
      );
    }
    state.status = 'PLAYING';
    state.currentPlayerIndex = getNextPlayerIndex(state.players, resolvedVictimIdx, state.direction, 1);
    recordEvent(
      state,
      'wild_roulette_resolved',
      player.id,
      `${player.name} memicu Color Roulette (${UNO_COLOR_LABELS[color]}): ${victim.name} menggali ${res.revealedCards.length} kartu hingga warna ${UNO_COLOR_LABELS[color]} dan dilewati!`,
      {
        color,
        victimId: victim.id,
        drawnCount: res.revealedCards.length,
        revealedCards: res.revealedCards
      }
    );
    bumpVersion(state);
    return state;
  }

  if (effectCard && effectCard.value === 'wild_reverse4') {
    const playingCount = getPlayingPlayerCount(state.players);
    let victimIdx;
    if (playingCount === 2) {
      // Spec 5.8: At A = 2, Reverse acts as Skip so actor becomes victim (can stack back!)
      victimIdx = pIdx;
    } else {
      state.direction *= -1;
      victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    }
    const victim = state.players[victimIdx];

    if (state.config.allowStacking) {
      state.isStackingActive = true;
      state.pendingDrawCount = applyStackCapValue(state.config, state.pendingDrawCount, 4);
      state.lastStackAmount = 4;
      state.challengeEligible = false;
      state.status = 'PLAYING';
      state.currentPlayerIndex = victimIdx;
      if (playingCount === 2 && deferAutoPenalty && isUnoVulnerable(state, player.id)) {
        state.pendingUnoHold = { playerId: player.id };
      }
      recordEvent(
        state,
        'stack_wild_reverse4',
        player.id,
        playingCount === 2
          ? `${player.name} memainkan Wild Reverse +4 (${UNO_COLOR_LABELS[color]}) di duel 2 pemain! Penalti +${state.pendingDrawCount} berbalik ke ${victim.name}!`
          : `${player.name} membalik arah dengan Wild Reverse +4 (${UNO_COLOR_LABELS[color]})! Total tumpukan: +${state.pendingDrawCount} ke ${victim.name}!`,
        { color, victimId: victim.id, direction: state.direction, addedCount: 4, pendingDrawCount: state.pendingDrawCount }
      );
    } else {
      const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, 4, rng);
      if (eliminated) {
        return resolvePostElimination(state, victimIdx, rng);
      }
      state.status = 'PLAYING';
      state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
      recordEvent(
        state,
        'wild4',
        player.id,
        `${player.name} membalik arah dengan Wild Reverse +4 (${UNO_COLOR_LABELS[color]}): ${victim.name} ambil ${drawnCards.length} kartu!`,
        { color, victimId: victim.id, direction: state.direction, drawnCount: drawnCards.length }
      );
    }
    bumpVersion(state);
    return state;
  }

  if (effectCard && effectCard.value === 'wild4') {
    const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const victim = state.players[victimIdx];

    if (state.config.allowStacking) {
      const isFirstPenaltyAttack = !meta.wasStackingBefore;
      state.isStackingActive = true;
      state.pendingDrawCount = applyStackCapValue(state.config, state.pendingDrawCount, 4);
      state.lastStackAmount = 4;

      if (isFirstPenaltyAttack && state.config.wildDraw4Rule === 'challenge') {
        state.challengeEligible = true;
        state.status = 'CHALLENGE_WD4';
        state.currentPlayerIndex = victimIdx;
        state.pendingChallenge = {
          offenderId: player.id,
          victimId: victim.id,
          previousActiveColor: meta.previousActiveColor || null,
          wasIllegal: Boolean(meta.wasIllegal)
        };
        recordEvent(
          state,
          'wild4_challenge_open',
          player.id,
          `${player.name} melempar Wild +4 (${UNO_COLOR_LABELS[color]}): ${victim.name} dapat Terima, Tantang, atau Tumpuk!`,
          { color, victimId: victim.id, pendingDrawCount: state.pendingDrawCount, addedCount: 4 }
        );
      } else {
        state.challengeEligible = false;
        state.status = 'PLAYING';
        state.currentPlayerIndex = victimIdx;
        recordEvent(
          state,
          'stack_wild4',
          player.id,
          `${player.name} menumpuk Wild +4 (${UNO_COLOR_LABELS[color]})! Total penalti: +${state.pendingDrawCount} ke ${victim.name}.`,
          { color, victimId: victim.id, pendingDrawCount: state.pendingDrawCount, addedCount: 4 }
        );
      }
    } else if (state.config.wildDraw4Rule === 'challenge') {
      state.status = 'CHALLENGE_WD4';
      state.challengeEligible = false;
      state.currentPlayerIndex = victimIdx;
      state.pendingChallenge = {
        offenderId: player.id,
        victimId: victim.id,
        previousActiveColor: meta.previousActiveColor || null,
        wasIllegal: Boolean(meta.wasIllegal)
      };
      recordEvent(
        state,
        'wild4_challenge_open',
        player.id,
        `${player.name} memainkan Wild +4 dan memilih warna ${UNO_COLOR_LABELS[color]}. Menunggu keputusan ${victim.name}.`,
        { color, victimId: victim.id }
      );
    } else if (deferAutoPenalty && isUnoVulnerable(state, player.id)) {
      state.status = 'PLAYING';
      state.pendingAutoPenalty = {
        kind: 'wild4',
        offenderId: player.id,
        victimId: victim.id,
        count: 4,
        cardValue: 'wild4'
      };
      recordEvent(
        state,
        'wild4_pending',
        player.id,
        `${player.name} memainkan Wild +4 (${UNO_COLOR_LABELS[color]}) tanpa teriak UNO!`,
        { color, victimId: victim.id, pendingPenalty: true }
      );
    } else {
      const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, 4, rng);
      if (eliminated) {
        return resolvePostElimination(state, victimIdx, rng);
      }
      state.status = 'PLAYING';
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      recordEvent(
        state,
        'wild4',
        player.id,
        `${player.name} memainkan Wild +4 (${UNO_COLOR_LABELS[color]}): ${victim.name} ambil ${drawnCards.length} kartu dan dilewati!`,
        { color, victimId: victim.id, drawnCount: drawnCards.length }
      );
    }
  } else if (effectCard && getDrawCardAmount(effectCard) >= 6) {
    const amt = getDrawCardAmount(effectCard);
    const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const victim = state.players[victimIdx];

    if (state.config.allowStacking) {
      state.isStackingActive = true;
      state.pendingDrawCount = applyStackCapValue(state.config, state.pendingDrawCount, amt);
      state.lastStackAmount = amt;
      state.challengeEligible = false;
      state.status = 'PLAYING';
      state.currentPlayerIndex = victimIdx;
      recordEvent(
        state,
        'stack_wild_plus',
        player.id,
        `${player.name} melempar Wild +${amt} (${UNO_COLOR_LABELS[color]})! Total tumpukan: +${state.pendingDrawCount} ke ${victim.name}!`,
        { color, victimId: victim.id, cardValue: effectCard.value, addedCount: amt, pendingDrawCount: state.pendingDrawCount }
      );
    } else {
      const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, amt, rng);
      if (eliminated) {
        return resolvePostElimination(state, victimIdx, rng);
      }
      state.status = 'PLAYING';
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      recordEvent(
        state,
        'wild_plus',
        player.id,
        `${player.name} memainkan Wild +${amt} (${UNO_COLOR_LABELS[color]}): ${victim.name} ambil ${drawnCards.length} kartu dan dilewati!`,
        { color, victimId: victim.id, cardValue: effectCard.value, drawnCount: drawnCards.length }
      );
    }
  } else {
    // Regular Wild
    state.status = 'PLAYING';
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'wild',
      player.id,
      `${player.name} mengganti warna meja menjadi ${UNO_COLOR_LABELS[color]}.`,
      { color }
    );
  }

  bumpVersion(state);
  return state;
}

export function releasePendingUnoHold(state) {
  if (!state?.pendingUnoHold) return state;
  state.pendingUnoHold = null;
  bumpVersion(state);
  return state;
}

export function executePendingAutoPenalty(state, rng = Math.random) {
  const pending = state.pendingAutoPenalty;
  if (!pending) return state;

  state.pendingAutoPenalty = null;
  state.hasDrawnThisTurn = false;
  const victimIdx = state.players.findIndex((p) => p.id === pending.victimId);
  const offenderIdx = state.players.findIndex((p) => p.id === pending.offenderId);
  const victim = victimIdx !== -1 ? state.players[victimIdx] : null;
  const offender = offenderIdx !== -1 ? state.players[offenderIdx] : null;

  if (victim && isPlayerPlaying(victim)) {
    if (pending.kind === 'wild_roulette' || pending.kind === 'wild_gali') {
      const color = pending.targetColor || state.activeColor || 'red';
      const res = drawUntilTargetColor(state, victim, color, rng);
      state.lastRevealDraw = {
        kind: 'wild_roulette',
        offenderId: pending.offenderId,
        victimId: victim.id,
        targetColor: color,
        cards: res.revealedCards,
        eliminated: res.eliminated
      };
      if (res.eliminated) {
        return resolvePostElimination(
          state,
          victimIdx,
          rng,
          `${victim.name} menggali Roulette warna ${UNO_COLOR_LABELS[color]} hingga batas Mercy dan tersingkir!`
        );
      }
      state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
      recordEvent(
        state,
        'wild_roulette_resolved',
        pending.offenderId,
        `${victim.name} menggali ${res.revealedCards.length} kartu Roulette (${UNO_COLOR_LABELS[color]}) dan dilewati!`,
        {
          color,
          victimId: victim.id,
          drawnCount: res.revealedCards.length,
          revealedCards: res.revealedCards
        }
      );
      bumpVersion(state);
      return state;
    }

    const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, pending.count, rng);
    if (eliminated) {
      return resolvePostElimination(state, victimIdx, rng);
    }
    state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
    recordEvent(
      state,
      pending.cardValue === 'wild4' ? 'wild4' : pending.cardValue === 'draw4' ? 'draw4' : 'draw2',
      pending.offenderId,
      `${victim.name} mengambil +${drawnCards.length} kartu penalti${offender ? ` dari ${offender.name}` : ''} dan dilewati.`,
      { cardValue: pending.cardValue, victimId: victim.id, drawnCount: drawnCards.length }
    );
  } else if (offenderIdx !== -1) {
    state.currentPlayerIndex = getNextPlayerIndex(state.players, offenderIdx, state.direction, 1);
  }

  bumpVersion(state);
  return state;
}

export function drawOneCard(state, playerId, rng = Math.random) {
  if (state.status !== 'PLAYING') {
    throw new UnoRuleError('Tidak dapat mengambil kartu saat fase ini.', 409, 'INVALID_STATE');
  }
  if (state.pendingAutoPenalty) {
    throw new UnoRuleError('Penalti kartu sebelumnya sedang diproses. Tunggu sebentar.', 409, 'PENALTY_PENDING');
  }
  if (state.pendingUnoHold) {
    throw new UnoRuleError('Jendela tangkap UNO sedang berlangsung. Tunggu sebentar.', 409, 'UNO_HOLD_PENDING');
  }

  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    throw new UnoRuleError('Bukan giliran Anda untuk mengambil kartu.', 409, 'NOT_YOUR_TURN');
  }

  const player = state.players[pIdx];
  if (player.surrendered) {
    throw new UnoRuleError('Anda sudah menyerah pada ronde ini.', 403, 'PLAYER_SURRENDERED');
  }
  if (player.eliminated) {
    throw new UnoRuleError('Anda sudah tersingkir (No Mercy) pada ronde ini.', 403, 'PLAYER_ELIMINATED');
  }
  if (player.finished) {
    throw new UnoRuleError('Anda sudah menyelesaikan kartu pada ronde ini.', 403, 'PLAYER_FINISHED');
  }

  player.consecutiveTimeouts = 0;
  state.lastRevealDraw = null;

  // Stacking defense failure: take accumulated pendingDrawCount & forfeit turn
  if (state.isStackingActive) {
    const penalty = state.pendingDrawCount;
    const { drawnCards, eliminated } = drawCardsWithMercy(state, player, penalty, rng);
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
    state.lastStackAmount = 0;
    state.challengeEligible = false;
    if (eliminated) {
      return resolvePostElimination(
        state,
        pIdx,
        rng,
        `${player.name} terkena tumpukan hingga batas ${state.config.mercyLimit} kartu dan tersingkir (No Mercy)!`
      );
    }
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'stack_penalty',
      player.id,
      `${player.name} tidak menumpuk dan mengambil ${drawnCards.length} kartu penalti!`,
      { count: drawnCards.length }
    );
    bumpVersion(state);
    return state;
  }

  // Voluntary action by another player closes open UNO catch window
  closeCatchWindowIfVoluntaryByOther(state, playerId);

  if (state.hasDrawnThisTurn) {
    throw new UnoRuleError(
      'Anda sudah mengambil 1 kartu pada giliran ini. Mainkan kartu yang tersedia.',
      409,
      'ALREADY_DRAWN'
    );
  }

  if (state.config?.drawMode === 'until_playable') {
    const dugCards = [];
    let foundPlayable = null;
    for (let step = 0; step < 50; step += 1) {
      const stepRes = drawCardsWithMercy(state, player, 1, rng);
      if (stepRes.drawnCards.length === 0) {
        break;
      }
      const drawn = stepRes.drawnCards[0];
      dugCards.push(drawn);
      if (stepRes.eliminated) {
        return resolvePostElimination(state, pIdx, rng);
      }
      if (isCardPlayable(drawn, player.hand, state)) {
        foundPlayable = drawn;
        break;
      }
    }
    if (dugCards.length === 0) {
      state.hasDrawnThisTurn = false;
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      recordEvent(state, 'deck_exhausted_pass', player.id, `Tumpukan dek habis: giliran ${player.name} lewat.`);
      bumpVersion(state);
      return state;
    }
    if (foundPlayable) {
      state.hasDrawnThisTurn = true;
      state.status = 'WAITING_DRAWN_ACTION';
      state.drawnCardId = foundPlayable.id;
      recordEvent(
        state,
        'draw_playable',
        player.id,
        dugCards.length === 1
          ? `${player.name} mengambil 1 kartu yang bisa langsung dimainkan.`
          : `${player.name} menggali ${dugCards.length} kartu hingga mendapat kartu yang bisa dimainkan!`,
        { drawnCardId: foundPlayable.id, drawnCount: dugCards.length }
      );
    } else {
      const remainingPlayable = player.hand.filter((c) => isCardPlayable(c, player.hand, state));
      if (remainingPlayable.length > 0) {
        state.hasDrawnThisTurn = true;
        recordEvent(
          state,
          'draw_keep_turn',
          player.id,
          `${player.name} menggali ${dugCards.length} kartu dan masih dapat memainkan kartu di tangan.`,
          { drawnCount: dugCards.length }
        );
      } else {
        state.hasDrawnThisTurn = false;
        state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
        recordEvent(
          state,
          'draw_pass',
          player.id,
          `${player.name} menggali ${dugCards.length} kartu tanpa kartu cocok dan mengakhiri giliran.`,
          { drawnCount: dugCards.length }
        );
      }
    }
    bumpVersion(state);
    return state;
  }

  const { drawnCards, eliminated } = drawCardsWithMercy(state, player, 1, rng);
  if (eliminated) {
    return resolvePostElimination(state, pIdx, rng);
  }
  if (drawnCards.length === 0) {
    // Extreme empty drawPile + discardPile edge case (Bagian 4.C): gracefully pass
    state.hasDrawnThisTurn = false;
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(state, 'deck_exhausted_pass', player.id, `Tumpukan dek habis: giliran ${player.name} lewat.`);
    bumpVersion(state);
    return state;
  }

  const drawnCard = drawnCards[0];
  if (isCardPlayable(drawnCard, player.hand, state)) {
    state.hasDrawnThisTurn = true;
    state.status = 'WAITING_DRAWN_ACTION';
    state.drawnCardId = drawnCard.id;
    recordEvent(
      state,
      'draw_playable',
      player.id,
      `${player.name} mengambil 1 kartu yang bisa langsung dimainkan.`,
      { drawnCardId: drawnCard.id }
    );
  } else {
    const remainingPlayable = player.hand.filter((c) => isCardPlayable(c, player.hand, state));
    if (remainingPlayable.length > 0) {
      state.hasDrawnThisTurn = true;
      recordEvent(
        state,
        'draw_keep_turn',
        player.id,
        `${player.name} mengambil 1 kartu dan masih dapat memainkan kartu di tangan.`,
        { drawnCardId: drawnCard.id }
      );
    } else {
      state.hasDrawnThisTurn = false;
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      recordEvent(
        state,
        'draw_pass',
        player.id,
        `${player.name} mengambil 1 kartu dan mengakhiri giliran.`
      );
    }
  }

  bumpVersion(state);
  return state;
}

export function playDrawnCard(state, playerId, rng = Math.random, opts = {}) {
  if (state.status !== 'WAITING_DRAWN_ACTION' || !state.drawnCardId) {
    throw new UnoRuleError('Tidak ada kartu hasil pengambilan yang menunggu dimainkan.', 409, 'INVALID_STATE');
  }
  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    throw new UnoRuleError('Bukan giliran Anda.', 409, 'NOT_YOUR_TURN');
  }

  const cardId = state.drawnCardId;
  const hadDrawn = state.hasDrawnThisTurn;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  state.status = 'PLAYING';
  try {
    return playCard(state, playerId, cardId, rng, opts);
  } catch (err) {
    state.drawnCardId = cardId;
    state.hasDrawnThisTurn = hadDrawn;
    state.status = 'WAITING_DRAWN_ACTION';
    throw err;
  }
}

export function keepDrawnCard(state, playerId) {
  const canPassAfterDraw =
    state.status === 'WAITING_DRAWN_ACTION' ||
    (state.status === 'PLAYING' && Boolean(state.hasDrawnThisTurn) && !state.isStackingActive);
  if (!canPassAfterDraw) {
    throw new UnoRuleError('Tidak sedang menunggu keputusan kartu yang diambil.', 409, 'INVALID_STATE');
  }
  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    throw new UnoRuleError('Bukan giliran Anda.', 409, 'NOT_YOUR_TURN');
  }

  const player = state.players[pIdx];
  player.consecutiveTimeouts = 0;
  closeCatchWindowIfVoluntaryByOther(state, playerId);

  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  state.status = 'PLAYING';
  state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
  recordEvent(state, 'keep_drawn', player.id, `${player.name} menyimpan kartu dan melewati giliran.`);
  bumpVersion(state);
  return state;
}

export function respondToWild4(state, playerId, action, { cardId = null } = {}, rng = Math.random) {
  if (state.status !== 'CHALLENGE_WD4' || !state.pendingChallenge) {
    throw new UnoRuleError('Saat ini tidak ada tantangan Wild +4 yang aktif.', 409, 'INVALID_STATE');
  }

  const victimIdx = ensurePlayerIndex(state, playerId);
  const challenge = state.pendingChallenge;
  if (challenge.victimId !== playerId) {
    throw new UnoRuleError('Hanya pemain target serangan +4 yang dapat merespons.', 403, 'NOT_CHALLENGE_VICTIM');
  }

  const victim = state.players[victimIdx];
  const offenderIdx = state.players.findIndex((p) => p.id === challenge.offenderId);
  const offender = offenderIdx !== -1 ? state.players[offenderIdx] : null;
  victim.consecutiveTimeouts = 0;

  // Voluntary victim decision closes any prior catch window
  closeCatchWindowIfVoluntaryByOther(state, playerId);
  state.hasDrawnThisTurn = false;

  if (action === 'accept') {
    const count = state.isStackingActive ? state.pendingDrawCount : 4;
    const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, count, rng);
    state.pendingChallenge = null;
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
    state.lastStackAmount = 0;
    state.challengeEligible = false;
    if (eliminated) {
      return resolvePostElimination(state, victimIdx, rng);
    }
    state.status = 'PLAYING';
    state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
    recordEvent(
      state,
      'challenge_accept',
      victim.id,
      `${victim.name} menerima penalti +${drawnCards.length} kartu dan gilirannya dilewati.`,
      { drawnCount: drawnCards.length }
    );
    bumpVersion(state);
    return state;
  }

  if (action === 'challenge') {
    const canChallenge =
      state.config.wildDraw4Rule === 'challenge' &&
      (!state.config.allowStacking || state.challengeEligible);
    if (!canChallenge) {
      throw new UnoRuleError('Tantangan +4 tidak tersedia pada situasi ini.', 400, 'CHALLENGE_DISABLED');
    }

    const wasIllegal = Boolean(challenge.wasIllegal);
    state.pendingChallenge = null;
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
    state.lastStackAmount = 0;
    state.challengeEligible = false;
    state.status = 'PLAYING';

    if (wasIllegal) {
      // Offender guilty: offender takes 4 cards, victim keeps turn!
      const offenderRes = offender ? drawCardsWithMercy(state, offender, 4, rng) : { drawnCards: [], eliminated: false };
      if (offenderRes.eliminated && offenderIdx !== -1) {
        state.currentPlayerIndex = victimIdx;
        if (getPlayingPlayerCount(state.players) <= 1) {
          return resolvePostElimination(state, offenderIdx, rng);
        }
      }
      state.currentPlayerIndex = victimIdx;
      recordEvent(
        state,
        'challenge_success',
        victim.id,
        `Tantangan berhasil! ${offender ? offender.name : 'Pelaku'} terbukti bluff dan mengambil ${offenderRes.drawnCards.length} kartu. ${victim.name} tetap jalan!`,
        { wasIllegal: true, offenderId: challenge.offenderId, victimId: victim.id, drawnCount: offenderRes.drawnCards.length }
      );
    } else {
      // Offender innocent: victim takes 6 cards (4 + 2) and loses turn!
      const { drawnCards, eliminated } = drawCardsWithMercy(state, victim, 6, rng);
      if (eliminated) {
        return resolvePostElimination(state, victimIdx, rng);
      }
      state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
      recordEvent(
        state,
        'challenge_fail',
        victim.id,
        `Tantangan gagal! Wild +4 sah, ${victim.name} mengambil ${drawnCards.length} kartu dan kehilangan giliran.`,
        { wasIllegal: false, offenderId: challenge.offenderId, victimId: victim.id, drawnCount: drawnCards.length }
      );
    }

    bumpVersion(state);
    return state;
  }

  if (action === 'stack') {
    if (!state.config.allowStacking) {
      throw new UnoRuleError('Aturan Tumpuk (+2 s/d +25) sedang tidak aktif.', 400, 'STACKING_DISABLED');
    }
    const stackCap = getEffectiveStackCap(state.config);
    if (stackCap > 0 && (state.pendingDrawCount || 0) >= stackCap) {
      throw new UnoRuleError(`Tumpukan penalti sudah mencapai batas maksimal +${stackCap}.`, 400, 'STACK_CAP_REACHED');
    }

    const minReq = state.lastStackAmount || 4;
    const isAnyStack = state.config.stackingRule === 'any';
    const matchesStack = (c) => (isAnyStack ? getDrawCardAmount(c) > 0 : getDrawCardAmount(c) >= minReq);
    const stackIndex = cardId
      ? victim.hand.findIndex((c) => c.id === cardId && matchesStack(c))
      : victim.hand.findIndex((c) => matchesStack(c));
    if (stackIndex === -1) {
      throw new UnoRuleError('Anda tidak memiliki kartu penalti yang cukup besar untuk menumpuk.', 400, 'NO_STACK_CARD');
    }

    const stackedCard = victim.hand.splice(stackIndex, 1)[0];
    const amt = getDrawCardAmount(stackedCard);
    state.discardPile.push(stackedCard);
    state.pendingChallenge = null;
    state.challengeEligible = false;

    // Last-card win check BEFORE choosing color
    if (victim.hand.length === 0) {
      const totalPenalty = applyStackCapValue(state.config, state.pendingDrawCount, amt);
      return finishRoundWin(state, victimIdx, stackedCard, { extraPenaltyBeforeScore: totalPenalty }, rng);
    }

    if (victim.hand.length === 1 && !victim.hasCalledUno) {
      addUnoVulnerable(state, victim.id);
    }

    if (stackedCard.color !== 'wild') {
      const nextIdx = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
      state.activeColor = stackedCard.color;
      state.isStackingActive = true;
      state.pendingDrawCount = applyStackCapValue(state.config, state.pendingDrawCount, amt);
      state.lastStackAmount = amt;
      state.status = 'PLAYING';
      state.currentPlayerIndex = nextIdx;
      recordEvent(
        state,
        'stack_draw4',
        victim.id,
        `${victim.name} membalas tumpukan dengan ${formatCardLabel(stackedCard)}! Total +${state.pendingDrawCount} ke ${state.players[nextIdx].name}!`,
        { stacked: true, addedCount: amt, pendingDrawCount: state.pendingDrawCount }
      );
      bumpVersion(state);
      return state;
    }

    state.status = 'CHOOSING_COLOR';
    state.pendingEffectCardId = stackedCard.id;
    state.currentPlayerIndex = victimIdx;
    state._pendingWild4Meta = {
      wasIllegal: false,
      previousActiveColor: state.activeColor,
      wasStackingBefore: true
    };
    state.colorChoiceContext = {
      kind: stackedCard.value,
      chooserId: victim.id,
      offenderId: victim.id,
      victimId: null
    };
    recordEvent(
      state,
      'choosing_color',
      victim.id,
      `${victim.name} membalas tumpukan dengan ${formatCardLabel(stackedCard)} dan memilih warna baru!`,
      { stacked: true, addedCount: amt }
    );
    bumpVersion(state);
    return state;
  }

  throw new UnoRuleError('Keputusan Challenge +4 tidak valid.', 400, 'INVALID_ACTION');
}

export function callUno(state, playerId) {
  const pIdx = ensurePlayerIndex(state, playerId);
  const player = state.players[pIdx];
  if (player.surrendered || player.finished || player.eliminated) {
    return { state, called: false, ignored: true };
  }

  const hasPlayableForPreCall =
    state.status === 'WAITING_DRAWN_ACTION'
      ? Boolean(state.drawnCardId)
      : player.hand.some((c) => isCardPlayable(c, player.hand, state));

  const isMyPreCall =
    (state.status === 'PLAYING' || state.status === 'WAITING_DRAWN_ACTION') &&
    !state.pendingAutoPenalty &&
    state.currentPlayerIndex === pIdx &&
    player.hand.length === 2 &&
    hasPlayableForPreCall;

  const isPostCall =
    player.hand.length === 1 &&
    !player.hasCalledUno &&
    isUnoVulnerable(state, player.id);

  if (!isMyPreCall && !isPostCall) {
    // Bagian 6.1: Ignore silently without penalty outside active conditions
    return { state, called: false, ignored: true };
  }

  player.hasCalledUno = true;
  removeUnoVulnerable(state, player.id);
  if (state.pendingUnoHold?.playerId === player.id) {
    state.pendingUnoHold = null;
  }
  recordEvent(state, 'uno_call', player.id, `${player.name} berteriak "UNO!"`, { targetId: player.id });
  bumpVersion(state);
  return { state, called: true, ignored: false };
}

export function catchUno(state, catcherId, targetId = null, rng = Math.random) {
  const catcherIdx = ensurePlayerIndex(state, catcherId);
  const catcher = state.players[catcherIdx];
  if (catcher.surrendered || catcher.finished || catcher.eliminated) {
    throw new UnoRuleError('Pemain yang sudah keluar atau selesai tidak bisa menangkap UNO.', 403, 'PLAYER_SURRENDERED');
  }

  const vulnerableList = ensureVulnerableList(state);
  if (vulnerableList.length === 0) {
    throw new UnoRuleError('Tidak ada pemain yang lupa memanggil UNO saat ini.', 409, 'NO_VULNERABLE_UNO');
  }
  const resolvedTargetId =
    targetId || vulnerableList.find((id) => id !== catcherId) || vulnerableList[0];
  if (!isUnoVulnerable(state, resolvedTargetId)) {
    throw new UnoRuleError('Pemain tersebut sudah aman atau jendela tangkap telah ditutup.', 409, 'NOT_VULNERABLE');
  }
  if (catcherId === resolvedTargetId) {
    throw new UnoRuleError('Anda tidak bisa menangkap diri sendiri. Tekan tombol UNO!', 400, 'SELF_CATCH');
  }

  const targetIdx = ensurePlayerIndex(state, resolvedTargetId);
  const target = state.players[targetIdx];

  // Clear atomically BEFORE drawing so simultaneous requests can never double-catch
  removeUnoVulnerable(state, resolvedTargetId);
  if (state.pendingUnoHold?.playerId === resolvedTargetId) {
    state.pendingUnoHold = null;
  }
  const { drawnCards, eliminated } = drawCardsWithMercy(state, target, 2, rng);
  if (eliminated && getPlayingPlayerCount(state.players) <= 1) {
    return resolvePostElimination(
      state,
      targetIdx,
      rng,
      `${catcher.name} menangkap ${target.name} lupa UNO! ${target.name} melewati batas Mercy dan tersingkir!`
    );
  }

  recordEvent(
    state,
    'uno_catch',
    catcher.id,
    eliminated
      ? `${catcher.name} menangkap ${target.name} lupa UNO! ${target.name} mencapai batas Mercy dan tersingkir!`
      : `${catcher.name} menangkap ${target.name} lupa UNO! ${target.name} mengambil +${drawnCards.length} kartu penalti!`,
    { catcherId: catcher.id, targetId: target.id, drawnCount: drawnCards.length, eliminated }
  );
  bumpVersion(state);
  return state;
}

export function surrenderPlayer(state, playerId, rng = Math.random) {
  const pIdx = ensurePlayerIndex(state, playerId);
  const player = state.players[pIdx];
  if (player.surrendered || player.finished || player.eliminated) return state;

  player.surrendered = true;
  player.hasCalledUno = false;
  removeUnoVulnerable(state, player.id);
  if (state.pendingUnoHold?.playerId === player.id) {
    state.pendingUnoHold = null;
  }

  // Move remaining hand cards into asidePile / drawPile (NO Mercy +250 bonus for surrendered players)
  if (player.hand.length > 0) {
    if (!Array.isArray(state.asidePile)) state.asidePile = [];
    state.asidePile.push(...player.hand);
    player.hand = [];
  }

  // Clear pending deferred auto penalty if offender or victim left
  if (
    state.pendingAutoPenalty &&
    (state.pendingAutoPenalty.offenderId === playerId || state.pendingAutoPenalty.victimId === playerId)
  ) {
    state.pendingAutoPenalty = null;
  }

  const remainingPlaying = getPlayingPlayerCount(state.players);
  if (remainingPlaying <= 1) {
    const lastPlaying = state.players.find((p) => isPlayerPlaying(p)) || null;
    if (Array.isArray(state.finishOrder) && state.finishOrder.length > 0) {
      if (lastPlaying) {
        state.loserId = lastPlaying.id;
        lastPlaying.finishRank = state.finishOrder.length + 1;
      }
      const winnerIdx = state.players.findIndex((p) => p.id === state.finishOrder[0]);
      if (winnerIdx !== -1) {
        return finishRoundWin(state, winnerIdx, null, {}, rng);
      }
    }
    const survivor = lastPlaying;
    if (survivor) {
      survivor.wins = (survivor.wins || 0) + 1;
      if (state.config.gameMode === 'quick') {
        survivor.score = survivor.wins;
      }
    }
    state.status = 'GAME_OVER';
    state.winnerId = survivor ? survivor.id : null;
    state.roundWinnerId = state.winnerId;
    state.pendingEffectCardId = null;
    state._pendingWild4Meta = null;
    state.colorChoiceContext = null;
    state.pendingChallenge = null;
    state.drawnCardId = null;
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
    state.lastStackAmount = 0;
    state.challengeEligible = false;
    recordEvent(
      state,
      'game_over_surrender',
      player.id,
      survivor
        ? `${player.name} keluar dari ronde. ${survivor.name} memenangkan pertandingan!`
        : 'Seluruh pemain meninggalkan meja.'
    );
    bumpVersion(state);
    return state;
  }

  // Handle pending active round states cleanly for >= 2 remaining active players
  if (state.status === 'CHALLENGE_WD4' && state.pendingChallenge) {
    const ch = state.pendingChallenge;
    const victimIdx = state.players.findIndex((p) => p.id === ch.victimId);
    state.pendingChallenge = null;
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
    state.lastStackAmount = 0;
    state.challengeEligible = false;
    state.status = 'PLAYING';

    if (ch.victimId === playerId) {
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      recordEvent(
        state,
        'player_surrender',
        player.id,
        `${player.name} menyerah saat tantangan +4. Giliran lanjut ke ${state.players[state.currentPlayerIndex].name}.`
      );
    } else if (ch.offenderId === playerId) {
      // Offender forfeited: cancel penalty & let victim play normally
      state.currentPlayerIndex =
        victimIdx !== -1 && isPlayerPlaying(state.players[victimIdx])
          ? victimIdx
          : getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      recordEvent(
        state,
        'player_surrender',
        player.id,
        `${player.name} (pelaku +4) keluar dari ronde. Tantangan dibatalkan dan ${state.players[state.currentPlayerIndex].name} bermain normal.`
      );
    } else {
      recordEvent(state, 'player_surrender', player.id, `${player.name} keluar dari ronde ini.`);
    }
    bumpVersion(state);
    return state;
  }

  if (state.status === 'PLAYING' || state.status === 'CHOOSING_COLOR' || state.status === 'WAITING_DRAWN_ACTION') {
    if (state.currentPlayerIndex === pIdx) {
      if (state.status === 'CHOOSING_COLOR') {
        state.activeColor = state.activeColor || 'red';
        state.pendingEffectCardId = null;
        state._pendingWild4Meta = null;
        state.colorChoiceContext = null;
      }
      if (state.status === 'WAITING_DRAWN_ACTION') {
        state.drawnCardId = null;
      }
      state.status = 'PLAYING';
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    }
    recordEvent(state, 'player_surrender', player.id, `${player.name} keluar dari ronde dan kartunya disisihkan.`);
  } else {
    recordEvent(state, 'player_surrender', player.id, `${player.name} meninggalkan permainan.`);
  }

  bumpVersion(state);
  return state;
}

export function timeoutPlayerTurn(state, playerId, rng = Math.random, { deferAutoPenalty = false } = {}) {
  const activeStatuses = new Set(['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4']);
  if (!activeStatuses.has(state.status) || state.pendingAutoPenalty || state.pendingUnoHold) {
    return state;
  }

  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    return state;
  }

  const player = state.players[pIdx];
  if (!player || !isPlayerPlaying(player)) {
    return state;
  }

  if (state.status === 'PLAYING') {
    if (state.isStackingActive) {
      const penalty = state.pendingDrawCount || 2;
      const { drawnCards, eliminated } = drawCardsWithMercy(state, player, penalty, rng);
      state.isStackingActive = false;
      state.pendingDrawCount = 0;
      state.lastStackAmount = 0;
      state.challengeEligible = false;
      if (eliminated) {
        return resolvePostElimination(state, pIdx, rng);
      }
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      recordEvent(
        state,
        'turn_timeout',
        player.id,
        `Waktu ${player.name} habis! Penalti +${drawnCards.length} kartu dan giliran di-skip.`,
        { skippedPlayerId: player.id, victimId: player.id, drawnCount: drawnCards.length }
      );
      bumpVersion(state);
      return state;
    }

    // Standard turn timeout: play NO card, draw NO card, simply skip turn!
    closeCatchWindowIfVoluntaryByOther(state, playerId);
    state.drawnCardId = null;
    state.hasDrawnThisTurn = false;
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'turn_timeout',
      player.id,
      `Waktu ${player.name} habis! Tidak mengeluarkan kartu dan giliran di-skip.`,
      { skippedPlayerId: player.id }
    );
    bumpVersion(state);
    return state;
  }

  if (state.status === 'WAITING_DRAWN_ACTION') {
    state.drawnCardId = null;
    state.hasDrawnThisTurn = false;
    state.status = 'PLAYING';
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'turn_timeout',
      player.id,
      `Waktu ${player.name} habis! Kartu disimpan dan giliran di-skip.`,
      { skippedPlayerId: player.id }
    );
    bumpVersion(state);
    return state;
  }

  if (state.status === 'CHOOSING_COLOR') {
    const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (const c of player.hand || []) {
      if (counts[c.color] !== undefined) counts[c.color] += 1;
    }
    let bestColor = 'red';
    let bestScore = -1;
    for (const color of UNO_COLORS) {
      if (counts[color] > bestScore) {
        bestScore = counts[color];
        bestColor = color;
      }
    }
    chooseWildColor(state, player.id, bestColor, rng, { deferAutoPenalty });
    if (state.lastEvent && state.status === 'PLAYING') {
      state.lastEvent.type = 'turn_timeout';
      state.lastEvent.skippedPlayerId = player.id;
      state.lastEvent.message = `Waktu ${player.name} habis! Warna dipilih otomatis (${UNO_COLOR_LABELS[bestColor]}).`;
    }
    return state;
  }

  if (state.status === 'CHALLENGE_WD4') {
    const penCount = state.isStackingActive ? state.pendingDrawCount || 4 : 4;
    respondToWild4(state, player.id, 'accept', {}, rng);
    if (state.lastEvent && state.status === 'PLAYING') {
      state.lastEvent.type = 'turn_timeout';
      state.lastEvent.skippedPlayerId = player.id;
      state.lastEvent.victimId = player.id;
      state.lastEvent.drawnCount = penCount;
      state.lastEvent.message = `Waktu ${player.name} habis! Penalti +${penCount} diterima dan giliran di-skip.`;
    }
    return state;
  }

  return state;
}

export function decideBotAction(state, botId, rng = Math.random) {
  const bIdx = ensurePlayerIndex(state, botId);
  const bot = state.players[bIdx];
  const hand = bot.hand || [];
  const nextIdxGlobal = getNextPlayerIndex(state.players, bIdx, state.direction, 1);
  const nextPlayerGlobal = state.players[nextIdxGlobal];
  const nextDangerGlobal = Boolean(nextPlayerGlobal && nextPlayerGlobal.hand.length <= 2);

  if (state.status === 'CHOOSING_COLOR') {
    const scores = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (const c of hand) {
      if (scores[c.color] !== undefined) {
        const w = UNO_NUMBER_VALUES.includes(c.value) ? 10 + Number(c.value) * 0.25 : 14;
        scores[c.color] += w;
      }
    }
    let bestColor = UNO_COLORS[Math.floor(Math.max(0, Math.min(0.999, rng())) * UNO_COLORS.length)];
    let bestScore = -1;
    for (const color of UNO_COLORS) {
      if (scores[color] > bestScore) {
        bestScore = scores[color];
        bestColor = color;
      }
    }
    return { type: 'color', color: bestColor };
  }

  if (state.status === 'WAITING_DRAWN_ACTION') {
    const drawnCard = hand.find((c) => c.id === state.drawnCardId);
    if (!drawnCard) return { type: 'keep' };
    const isAttackWild =
      drawnCard.color === 'wild' &&
      (getDrawCardAmount(drawnCard) >= 4 || drawnCard.value === 'wild_roulette' || drawnCard.value === 'wild_gali');
    // Don't hold back an attack Wild if next player is about to win!
    if (drawnCard.color === 'wild' && hand.length > 4 && !(nextDangerGlobal && isAttackWild)) {
      return { type: 'keep' };
    }
    return { type: 'playDrawn' };
  }

  if (state.status === 'CHALLENGE_WD4') {
    const minReq = state.lastStackAmount || 4;
    const stackCap = getEffectiveStackCap(state.config);
    const isAnyStack = state.config.stackingRule === 'any';
    if (state.config.allowStacking && (stackCap === 0 || (state.pendingDrawCount || 0) < stackCap)) {
      const stackable = hand
        .filter((c) => (isAnyStack ? getDrawCardAmount(c) > 0 : getDrawCardAmount(c) >= minReq))
        .sort((a, b) => getDrawCardAmount(a) - getDrawCardAmount(b));
      if (stackable.length > 0) {
        return { type: 'challengeResponse', action: 'stack', cardId: stackable[0].id };
      }
    }
    const canChallenge =
      state.config.wildDraw4Rule === 'challenge' &&
      (!state.config.allowStacking || state.challengeEligible);
    if (canChallenge) {
      const mercyLimit = Number(state.config?.mercyLimit || 0);
      const pendingAmt = state.isStackingActive ? state.pendingDrawCount || 4 : 4;
      if (mercyLimit > 0 && hand.length + pendingAmt >= mercyLimit) {
        // Accepting would cause Mercy elimination — always challenge for survival!
        return { type: 'challengeResponse', action: 'challenge' };
      }
      const offender = state.players.find((p) => p.id === state.pendingChallenge?.offenderId);
      const challengeProb = offender && offender.hand.length >= 5 ? 0.45 : 0.35;
      if (rng() < challengeProb) {
        return { type: 'challengeResponse', action: 'challenge' };
      }
    }
    return { type: 'challengeResponse', action: 'accept' };
  }

  if (state.status !== 'PLAYING') {
    return null;
  }

  const playable = hand.filter((c) => isCardPlayable(c, hand, state));
  if (playable.length === 0) {
    return { type: 'draw' };
  }

  // Stacking mode: prefer lowest valid plus card (+2 before +4 before +6..+25)
  if (state.isStackingActive) {
    const sorted = [...playable].sort((a, b) => getDrawCardAmount(a) - getDrawCardAmount(b));
    const chosen = sorted[0];
    return {
      type: 'play',
      cardId: chosen.id,
      callUnoFirst: hand.length === 2 && rng() < 0.88
    };
  }

  const playingCount = getPlayingPlayerCount(state.players);
  const nextIdx = nextIdxGlobal;
  const nextPlayer = nextPlayerGlobal;
  const prevIdx = getNextPlayerIndex(state.players, bIdx, state.direction, -1);
  const prevPlayer = state.players[prevIdx];
  const nextPlayerDanger = nextDangerGlobal;
  const enable07 = Boolean(state.config?.enable07Rules) && hand.length > 1;
  const remainingAfterPlay = hand.length - 1;

  // Filter out wild_reverse4 in 2P unless no other option (since it rebounds to self!)
  const safePlayable =
    playingCount === 2 && playable.length > 1
      ? playable.filter((c) => c.value !== 'wild_reverse4')
      : playable;

  const colored = safePlayable.filter((c) => c.color !== 'wild');
  let chosen;

  const score07Bonus = (card) => {
    if (!enable07) return 0;
    if (card.value === '7' && nextPlayer) {
      const diff = remainingAfterPlay - nextPlayer.hand.length;
      if (diff >= 2) return 95 + diff * 12; // Steal a much smaller hand!
      if (diff <= -2) return -130; // Never sabotage a small hand by swapping for a huge one!
      if (remainingAfterPlay <= 2 && diff < 0) return -110;
    }
    if (card.value === '0' && prevPlayer) {
      const diff = remainingAfterPlay - prevPlayer.hand.length;
      if (diff >= 2) return 85 + diff * 10; // Receive a much smaller hand!
      if (diff <= -2) return -120; // Don't give away a small hand!
      if (remainingAfterPlay <= 2 && diff < 0) return -105;
    }
    return 0;
  };

  if (nextPlayerDanger) {
    // If 7-Swap steals a 1-2 card hand while bot holds >= 4 cards, grab it!
    const stealSeven =
      enable07 && remainingAfterPlay >= 3
        ? colored.find((c) => c.value === '7' && nextPlayer && nextPlayer.hand.length <= 2)
        : null;
    if (stealSeven) {
      chosen = stealSeven;
    } else {
      const offensiveOrder = ['draw4', 'draw2', 'skip_everyone', 'skip', 'reverse'];
      for (const val of offensiveOrder) {
        const hit = colored.find((c) => c.value === val);
        if (hit) {
          chosen = hit;
          break;
        }
      }
      if (!chosen) {
        const attackWilds = safePlayable
          .filter((c) => c.value === 'wild_gali' || c.value === 'wild_roulette' || getDrawCardAmount(c) >= 4)
          .sort((a, b) => getDrawCardAmount(b) - getDrawCardAmount(a));
        chosen = attackWilds[0] || colored[0] || safePlayable[0];
      }
    }
  } else if (colored.length > 0) {
    const colorCounts = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (const c of hand) {
      if (colorCounts[c.color] !== undefined) colorCounts[c.color] += 1;
    }
    colored.sort((a, b) => {
      const bonusA =
        (a.value === 'discard_all' ? colorCounts[a.color] * 8 : a.value === 'skip_everyone' ? 22 : 0) +
        score07Bonus(a);
      const bonusB =
        (b.value === 'discard_all' ? colorCounts[b.color] * 8 : b.value === 'skip_everyone' ? 22 : 0) +
        score07Bonus(b);
      const scoreA = (UNO_NUMBER_VALUES.includes(a.value) ? Number(a.value) : 15) + (colorCounts[a.color] || 0) * 3 + bonusA;
      const scoreB = (UNO_NUMBER_VALUES.includes(b.value) ? Number(b.value) : 15) + (colorCounts[b.color] || 0) * 3 + bonusB;
      return scoreB - scoreA;
    });
    chosen = colored[0];
  } else {
    chosen =
      safePlayable.find((c) => c.value === 'wild') ||
      safePlayable.find((c) => c.value === 'wild_roulette' || c.value === 'wild_gali') ||
      safePlayable[0];
  }

  // Bagian 10.E.5: 85-90% chance Bot remembers UNO when dropping from 2 -> 1 card
  return {
    type: 'play',
    cardId: chosen.id,
    callUnoFirst: hand.length === 2 && rng() < 0.88
  };
}

export function sanitizeViewerState(state, viewerId = null) {
  const viewerPlayer = viewerId ? state.players.find((p) => p.id === viewerId) : null;
  const topCard = getTopDiscardCard(state);
  const recentDiscards = state.discardPile.slice(-3).map((c) => ({ id: c.id, color: c.color, value: c.value }));

  const isViewerTurn =
    viewerPlayer &&
    state.players[state.currentPlayerIndex]?.id === viewerPlayer.id &&
    isPlayerPlaying(viewerPlayer);

  const playableCardIds =
    isPlayerPlaying(viewerPlayer) && state.status === 'PLAYING' && !state.pendingAutoPenalty && !state.pendingUnoHold
      ? viewerPlayer.hand.filter((c) => isViewerTurn ? isCardPlayable(c, viewerPlayer.hand, state) : canJumpIn(c, state)).map((c) => c.id)
      : viewerPlayer && state.status === 'WAITING_DRAWN_ACTION' && isViewerTurn && state.drawnCardId
        ? [state.drawnCardId]
        : [];

  const vulnIds = Array.isArray(state.unoVulnerablePlayerIds)
    ? [...state.unoVulnerablePlayerIds]
    : state.unoVulnerablePlayerId
      ? [state.unoVulnerablePlayerId]
      : [];

  return {
    gameId: state.gameId,
    gameName: state.gameName,
    status: state.status,
    roundNumber: state.roundNumber,
    dealerIndex: state.dealerIndex,
    currentPlayerIndex: state.currentPlayerIndex,
    currentPlayerId: state.players[state.currentPlayerIndex]?.id || null,
    direction: state.direction,
    activeColor: state.activeColor,
    pendingEffectCardId: state.pendingEffectCardId,
    colorChoiceContext: state.colorChoiceContext ? { ...state.colorChoiceContext } : null,
    drawnCardId: isViewerTurn ? state.drawnCardId : null,
    hasDrawnThisTurn: Boolean(isViewerTurn && state.hasDrawnThisTurn),
    unoVulnerablePlayerId: vulnIds[0] || null,
    unoVulnerablePlayerIds: vulnIds,
    mercyLimit: state.config?.mercyLimit || 0,
    pointTarget: getEffectiveTargetPoints(state),
    mercyEliminatedCount: Array.isArray(state.mercyEliminatedIds) ? state.mercyEliminatedIds.length : 0,
    isStackingActive: Boolean(state.isStackingActive),
    pendingDrawCount: state.pendingDrawCount || 0,
    lastStackAmount: state.lastStackAmount || 0,
    challengeEligible: Boolean(state.challengeEligible),
    pendingPenaltyActive: Boolean(state.pendingAutoPenalty),
    pendingUnoHold: Boolean(state.pendingUnoHold),
    lastRevealDraw: state.lastRevealDraw
      ? {
          ...state.lastRevealDraw,
          cards: Array.isArray(state.lastRevealDraw.cards)
            ? state.lastRevealDraw.cards.map((c) => ({ ...c }))
            : []
        }
      : null,
    // Redact wasIllegal strictly while CHALLENGE_WD4 is unresolved!
    pendingChallenge: state.pendingChallenge
      ? {
          offenderId: state.pendingChallenge.offenderId,
          victimId: state.pendingChallenge.victimId,
          previousActiveColor: state.pendingChallenge.previousActiveColor
        }
      : null,
    drawPileCount: state.drawPile.length,
    deckCount: state.deckCount || (state.config?.allowStacking ? 2 : 1),
    maxStackPenalty: getEffectiveStackCap(state.config),
    discardPileCount: state.discardPile.length,
    topCard: topCard ? { id: topCard.id, color: topCard.color, value: topCard.value } : null,
    recentDiscards,
    playableCardIds,
    finishOrder: [...(state.finishOrder || [])],
    loserId: state.loserId || null,
    winnerId: state.winnerId,
    roundWinnerId: state.roundWinnerId,
    lastRoundBreakdown: state.lastRoundBreakdown,
    stateVersion: state.stateVersion,
    lastEvent: state.lastEvent,
    config: { ...state.config },
    players: state.players.map((p) => {
      const base = {
        id: p.id,
        name: p.name,
        isBot: Boolean(p.isBot),
        cardCount: p.hand.length,
        hasCalledUno: Boolean(p.hasCalledUno),
        score: p.score,
        wins: p.wins || 0,
        surrendered: Boolean(p.surrendered),
        waitingNextRound: Boolean(p.waitingNextRound),
        eliminated: Boolean(p.eliminated),
        finished: Boolean(p.finished),
        finishRank: p.finishRank || null,
        ready: Boolean(p.ready),
        connected: Boolean(p.connected)
      };
      if (viewerId && p.id === viewerId) {
        base.hand = p.hand.map((c) => ({ id: c.id, color: c.color, value: c.value }));
      }
      return base;
    })
  };
}
