export const UNO_GAME_ID = 'uno-klasik';
export const UNO_GAME_NAME = 'UNO Klasik';
export const UNO_COLORS = Object.freeze(['red', 'yellow', 'green', 'blue']);
export const UNO_NUMBER_VALUES = Object.freeze(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
export const UNO_ACTION_VALUES = Object.freeze(['skip', 'reverse', 'draw2']);
export const UNO_WILD_VALUES = Object.freeze(['wild', 'wild4', 'wild6', 'wild8', 'wild10', 'wild25']);
export const UNO_MEGA_PLUS_VALUES = Object.freeze(['wild6', 'wild8', 'wild10', 'wild25']);
export const UNO_MAX_STACK_PENALTY = 100;
export const UNO_POINT_TARGET = 500;
export const UNO_MIN_INITIAL_HAND = 5;
export const UNO_MAX_INITIAL_HAND = 20;
export const UNO_DEFAULT_INITIAL_HAND = 7;
export const UNO_DEFAULT_TURN_SECONDS = 20;

export const UNO_COLOR_LABELS = Object.freeze({
  red: 'Merah',
  yellow: 'Kuning',
  green: 'Hijau',
  blue: 'Biru',
  wild: 'Liar'
});

export const UNO_CONFIG_DEFAULTS = Object.freeze({
  wildDraw4Rule: 'challenge', // 'challenge' | 'strict'
  gameMode: 'quick', // 'quick' | 'points500'
  allowStacking: false, // Default: UNO Klasik Murni (OFF)
  initialHandSize: UNO_DEFAULT_INITIAL_HAND, // 5..20 kartu awal
  finishMode: 'first_win', // 'first_win' | 'last_loser'
  turnSeconds: UNO_DEFAULT_TURN_SECONDS // 0 (tanpa batas) atau 10..60 detik
});

export class UnoRuleError extends Error {
  constructor(message, statusCode = 400, code = 'UNO_RULE_ERROR') {
    super(message);
    this.name = 'UnoRuleError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function normalizeUnoConfig(rawConfig = {}) {
  const src = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const wildDraw4Rule = src.wildDraw4Rule === 'strict' ? 'strict' : 'challenge';
  const gameMode = src.gameMode === 'points500' ? 'points500' : 'quick';
  const allowStacking = Boolean(src.allowStacking);
  const rawHand = Number(src.initialHandSize);
  const initialHandSize = Number.isFinite(rawHand)
    ? Math.max(UNO_MIN_INITIAL_HAND, Math.min(UNO_MAX_INITIAL_HAND, Math.round(rawHand)))
    : UNO_DEFAULT_INITIAL_HAND;
  const finishMode = src.finishMode === 'last_loser' ? 'last_loser' : 'first_win';
  const rawTurn = src.turnSeconds === undefined || src.turnSeconds === null ? UNO_DEFAULT_TURN_SECONDS : Number(src.turnSeconds);
  const turnSeconds = !Number.isFinite(rawTurn)
    ? UNO_DEFAULT_TURN_SECONDS
    : rawTurn <= 0
      ? 0
      : Math.max(10, Math.min(60, Math.round(rawTurn)));
  return { wildDraw4Rule, gameMode, allowStacking, initialHandSize, finishMode, turnSeconds };
}

export function createUnoDeck({ deckCount = 1, includeMegaPlus = false } = {}) {
  const copies = Math.max(1, Math.min(3, Math.floor(Number(deckCount) || 1)));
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
      for (const action of UNO_ACTION_VALUES) {
        deck.push({ id: `${prefix}${color}-${action}-1`, color, value: action });
        deck.push({ id: `${prefix}${color}-${action}-2`, color, value: action });
      }
    }
    for (let i = 1; i <= 4; i += 1) {
      deck.push({ id: `${prefix}wild-${i}`, color: 'wild', value: 'wild' });
    }
    for (let i = 1; i <= 4; i += 1) {
      deck.push({ id: `${prefix}wild4-${i}`, color: 'wild', value: 'wild4' });
    }
  }

  if (includeMegaPlus) {
    for (let i = 1; i <= 4; i += 1) {
      deck.push({ id: `mega-wild6-${i}`, color: 'wild', value: 'wild6' });
    }
    for (let i = 1; i <= 3; i += 1) {
      deck.push({ id: `mega-wild8-${i}`, color: 'wild', value: 'wild8' });
    }
    for (let i = 1; i <= 2; i += 1) {
      deck.push({ id: `mega-wild10-${i}`, color: 'wild', value: 'wild10' });
    }
    for (let i = 1; i <= 2; i += 1) {
      deck.push({ id: `mega-wild25-${i}`, color: 'wild', value: 'wild25' });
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
  return Boolean(player && !player.surrendered && !player.finished);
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
  if (card.value === 'skip' || card.value === 'reverse' || card.value === 'draw2') return 20;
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
    case 'wild4':
      return 4;
    case 'wild6':
      return 6;
    case 'wild8':
      return 8;
    case 'wild10':
      return 10;
    case 'wild25':
      return 25;
    default:
      return 0;
  }
}

export function canStackCard(card, topCard) {
  const cardAmt = getDrawCardAmount(card);
  const topAmt = getDrawCardAmount(topCard);
  return cardAmt > 0 && topAmt > 0 && cardAmt >= topAmt;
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
    if ((state.pendingDrawCount || 0) >= UNO_MAX_STACK_PENALTY) return false;
    return canStackCard(card, topCard);
  }

  if (card.color === 'wild') {
    if (card.value === 'wild4' && state.config?.wildDraw4Rule === 'strict') {
      if (!state.activeColor) return true;
      return !Array.isArray(hand) || !hand.some((c) => c.color === state.activeColor);
    }
    return true;
  }

  return card.color === state.activeColor || card.value === topCard.value;
}

export function formatCardLabel(card) {
  if (!card) return '';
  const colorLabel = UNO_COLOR_LABELS[card.color] || card.color;
  switch (card.value) {
    case 'skip':
      return `${colorLabel} Skip`;
    case 'reverse':
      return `${colorLabel} Reverse`;
    case 'draw2':
      return `${colorLabel} +2`;
    case 'wild':
      return 'Wild Ganti Warna';
    case 'wild4':
      return 'Wild +4';
    case 'wild6':
      return 'Wild +6';
    case 'wild8':
      return 'Wild +8';
    case 'wild10':
      return 'Wild +10';
    case 'wild25':
      return 'Wild +25';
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

export function drawCardsFromPile(state, player, count, rng = Math.random) {
  let drawnCards = [];
  for (let i = 0; i < count; i += 1) {
    if (state.drawPile.length === 0) {
      if (state.discardPile.length <= 1) {
        break;
      }
      const topCard = state.discardPile[state.discardPile.length - 1];
      const recycled = state.discardPile.slice(0, -1);
      state.discardPile = [topCard];
      state.drawPile = shuffleDeck(recycled, rng);
      if (state.drawPile.length === 0) {
        break;
      }
    }
    const card = state.drawPile.pop();
    if (!card) break;
    player.hand.push(card);
    drawnCards.push(card);
  }
  if (drawnCards.length > 0) {
    // Bagian 6.2: Reset to false whenever hand count increases
    player.hasCalledUno = false;
  }
  return drawnCards;
}

function closeCatchWindowIfVoluntaryByOther(state, actorId) {
  if (state.unoVulnerablePlayerId && state.unoVulnerablePlayerId !== actorId) {
    state.unoVulnerablePlayerId = null;
  }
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

  // Bagian 7.A: Last card +2/+4/+6/+8/+10 in 500-point mode forces victim to draw before tallying points
  const lastPlusAmt = getDrawCardAmount(lastCard);
  if (
    state.config.gameMode === 'points500' &&
    lastPlusAmt > 0 &&
    getPlayingPlayerCount(state.players) >= 1
  ) {
    const drawCount = extraPenaltyBeforeScore > 0 ? extraPenaltyBeforeScore : lastPlusAmt;
    const victimIdx = getNextPlayerIndex(state.players, winnerIdx, state.direction, 1);
    const victim = state.players[victimIdx];
    if (victim && victim.id !== winner.id && isPlayerPlaying(victim)) {
      const drawn = drawCardsFromPile(state, victim, drawCount, rng);
      penaltyApplied = { victimId: victim.id, victimName: victim.name, drawnCount: drawn.length };
    }
  }

  let roundPoints = 0;
  for (let i = 0; i < state.players.length; i += 1) {
    const p = state.players[i];
    if (i === winnerIdx || p.surrendered || p.finished) continue;
    roundPoints += calculateHandPoints(p.hand);
  }

  if (state.config.gameMode === 'points500') {
    winner.score += roundPoints;
  } else {
    winner.score += 1;
  }
  if (state.config.gameMode === 'quick' || winner.score >= UNO_POINT_TARGET) {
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
    roundPoints,
    totalScore: winner.score,
    penaltyApplied,
    perPlayer: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: Boolean(p.isBot),
      surrendered: Boolean(p.surrendered),
      finished: Boolean(p.finished),
      finishRank: p.finishRank || null,
      isLoser: Boolean(state.loserId && p.id === state.loserId),
      cardsLeft: p.hand.length,
      handPoints: p.id === winner.id || p.surrendered || p.finished ? 0 : calculateHandPoints(p.hand),
      totalScore: p.score,
      wins: p.wins || 0
    }))
  };

  state.pendingEffectCardId = null;
  state._pendingWild4Meta = null;
  state.pendingChallenge = null;
  state.pendingAutoPenalty = null;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  state.unoVulnerablePlayerId = null;
  state.isStackingActive = false;
  state.pendingDrawCount = 0;
  state.challengeEligible = false;
  state.roundWinnerId = winner.id;

  const isLastLoser = state.config.finishMode === 'last_loser';
  if (state.config.gameMode === 'quick' || winner.score >= UNO_POINT_TARGET) {
    state.status = 'GAME_OVER';
    state.winnerId = winner.id;
    recordEvent(
      state,
      'game_over',
      winner.id,
      state.config.gameMode === 'points500'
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
        : `${winner.name} memenangkan Ronde ${state.roundNumber} (+${roundPoints} poin, total ${winner.score}/500).`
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
    activeColor: null,
    pendingEffectCardId: null,
    drawnCardId: null,
    unoVulnerablePlayerId: null,
    isStackingActive: false,
    pendingDrawCount: 0,
    challengeEligible: false,
    pendingChallenge: null,
    pendingAutoPenalty: null,
    _pendingWild4Meta: null,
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
  state.activeColor = null;
  state.pendingEffectCardId = null;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  state.unoVulnerablePlayerId = null;
  state.isStackingActive = false;
  state.pendingDrawCount = 0;
  state.challengeEligible = false;
  state.pendingChallenge = null;
  state.pendingAutoPenalty = null;
  state._pendingWild4Meta = null;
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

  // Reset per-round finished state BEFORE resolving next dealer!
  for (const p of state.players) {
    p.hand = [];
    p.hasCalledUno = false;
    p.finished = false;
    p.finishRank = null;
  }

  state.roundNumber = (state.roundNumber || 0) + 1;
  state.dealerIndex = resolveDealerForRound(state.players, state.dealerIndex, rotateDealer);
  state.direction = 1;
  state.pendingEffectCardId = null;
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  state.unoVulnerablePlayerId = null;
  state.isStackingActive = false;
  state.pendingDrawCount = 0;
  state.challengeEligible = false;
  state.pendingChallenge = null;
  state.pendingAutoPenalty = null;
  state._pendingWild4Meta = null;
  state.finishOrder = [];
  state.loserId = null;
  state.winnerId = null;
  state.roundWinnerId = null;

  const initialHandSize = state.config?.initialHandSize || UNO_DEFAULT_INITIAL_HAND;
  const useMultiDeck = Boolean(state.config?.allowStacking);
  state.deckCount = useMultiDeck || activeCount * initialHandSize > 56 ? 2 : 1;
  let deck = shuffleDeck(
    createUnoDeck({ deckCount: state.deckCount, includeMegaPlus: useMultiDeck }),
    rng
  );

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

  // Pick opening card; Wild Draw Four / Mega Plus may never open a round
  let opener = deck.pop();
  let safety = 0;
  while (opener && getDrawCardAmount(opener) >= 4 && safety < 25) {
    deck.unshift(opener);
    deck = shuffleDeck(deck, rng);
    opener = deck.pop();
    safety += 1;
  }

  state.drawPile = deck;
  state.discardPile = opener ? [opener] : [];

  const firstActive = getNextPlayerIndex(state.players, state.dealerIndex, 1, 1);

  if (!opener) {
    state.status = 'PLAYING';
    state.activeColor = 'red';
    state.currentPlayerIndex = firstActive;
  } else if (opener.value === 'wild') {
    state.status = 'CHOOSING_COLOR';
    state.activeColor = null;
    state.pendingEffectCardId = opener.id;
    state._pendingWild4Meta = { isOpenerWild: true };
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
      state.challengeEligible = false;
      state.currentPlayerIndex = firstActive;
      recordEvent(
        state,
        'opener_draw2_stack',
        victim.id,
        `Kartu pembuka ${formatCardLabel(opener)}: ${victim.name} dapat menumpuk +2/+4 atau mengambil 2 kartu.`
      );
    } else {
      drawCardsFromPile(state, victim, 2, rng);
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

export function playCard(state, playerId, cardId, rng = Math.random, { deferAutoPenalty = false } = {}) {
  if (state.status !== 'PLAYING') {
    throw new UnoRuleError('Sedang menunggu aksi khusus sebelum dapat memainkan kartu.', 409, 'INVALID_STATE');
  }
  if (state.pendingAutoPenalty) {
    throw new UnoRuleError('Penalti kartu sebelumnya sedang diproses. Tunggu sebentar.', 409, 'PENALTY_PENDING');
  }

  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    throw new UnoRuleError('Bukan giliran Anda.', 409, 'NOT_YOUR_TURN');
  }

  const player = state.players[pIdx];
  if (player.surrendered) {
    throw new UnoRuleError('Anda sudah menyerah pada ronde ini.', 403, 'PLAYER_SURRENDERED');
  }
  if (player.finished) {
    throw new UnoRuleError('Anda sudah menyelesaikan kartu pada ronde ini.', 403, 'PLAYER_FINISHED');
  }

  const cardIndex = player.hand.findIndex((c) => c.id === cardId);
  if (cardIndex === -1) {
    throw new UnoRuleError('Kartu tidak ditemukan di tangan Anda.', 400, 'CARD_NOT_IN_HAND');
  }
  const card = player.hand[cardIndex];

  // Bagian 10.B.1: Validate before anything moves
  if (!isCardPlayable(card, player.hand, state)) {
    throw new UnoRuleError('Kartu ini tidak cocok dengan warna, simbol, atau status meja saat ini.', 400, 'CARD_NOT_PLAYABLE');
  }

  player.consecutiveTimeouts = 0;
  state.hasDrawnThisTurn = false;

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

  // Bagian 10.B.3: Move card from hand to discardPile
  player.hand.splice(cardIndex, 1);
  state.discardPile.push(card);

  // Bagian 10.B.4: Check win / podium finish BEFORE color choice or Challenge
  if (player.hand.length === 0) {
    const isLastLoserMode = state.config.finishMode === 'last_loser';
    const otherPlayingCount = state.players.filter((p, idx) => idx !== pIdx && isPlayerPlaying(p)).length;

    if (isLastLoserMode) {
      if (!Array.isArray(state.finishOrder)) state.finishOrder = [];
      player.finished = true;
      player.hasCalledUno = false;
      player.finishRank = state.finishOrder.length + 1;
      state.finishOrder.push(player.id);
      if (state.unoVulnerablePlayerId === player.id) {
        state.unoVulnerablePlayerId = null;
      }

      if (otherPlayingCount >= 2) {
        // Round continues until only 1 loser remains!
        const plusAmt = getDrawCardAmount(card);
        if (card.color === 'wild') {
          state.activeColor = state.activeColor || 'red';
          if (plusAmt > 0) {
            const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
            const victim = state.players[victimIdx];
            if (state.config.allowStacking) {
              state.isStackingActive = true;
              state.pendingDrawCount = Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + plusAmt);
              state.challengeEligible = false;
              state.currentPlayerIndex = victimIdx;
            } else {
              drawCardsFromPile(state, victim, plusAmt, rng);
              state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
            }
          } else {
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
          }
        } else {
          state.activeColor = card.color;
          if (card.value === 'skip') {
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
          } else if (card.value === 'reverse') {
            state.direction *= -1;
            state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
          } else if (card.value === 'draw2') {
            const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
            const victim = state.players[victimIdx];
            if (state.config.allowStacking) {
              state.isStackingActive = true;
              state.pendingDrawCount = Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + 2);
              state.challengeEligible = false;
              state.currentPlayerIndex = victimIdx;
            } else {
              drawCardsFromPile(state, victim, 2, rng);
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
          ? Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + plusAmt)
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
        ? Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + plusAmt)
        : 0;
    return finishRoundWin(state, pIdx, card, { extraPenaltyBeforeScore: extraPenalty }, rng);
  }

  // Bagian 10.B.7 (checked cleanly before next player's turn/actions): Check UNO vulnerability
  if (player.hand.length === 1 && !player.hasCalledUno) {
    state.unoVulnerablePlayerId = player.id;
  }

  // Bagian 10.B.5: Color handling
  if (card.color === 'wild') {
    state.status = 'CHOOSING_COLOR';
    state.pendingEffectCardId = card.id;
    state._pendingWild4Meta = wild4Meta || {
      wasIllegal: false,
      previousActiveColor: state.activeColor,
      wasStackingBefore: Boolean(state.isStackingActive)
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

  // Bagian 10.B.6: Action effects
  if (card.value === 'skip') {
    const skippedIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const nextIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
    state.currentPlayerIndex = nextIdx;
    recordEvent(
      state,
      'skip',
      player.id,
      `${player.name} memainkan ${formatCardLabel(card)}: ${state.players[skippedIdx].name} dilewati!`,
      { cardValue: 'skip', skippedPlayerId: state.players[skippedIdx].id }
    );
  } else if (card.value === 'reverse') {
    const playingCount = getPlayingPlayerCount(state.players);
    if (playingCount === 2) {
      const skippedIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      const nextIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      state.currentPlayerIndex = nextIdx;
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
  } else if (card.value === 'draw2') {
    const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const victim = state.players[victimIdx];
    if (state.config.allowStacking) {
      state.isStackingActive = true;
      state.pendingDrawCount = Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + 2);
      state.challengeEligible = false;
      state.currentPlayerIndex = victimIdx;
      recordEvent(
        state,
        'stack_draw2',
        player.id,
        `${player.name} menaikkan tumpukan +2! Total penalti: +${state.pendingDrawCount} ke ${victim.name}.`,
        { cardValue: 'draw2', pendingDrawCount: state.pendingDrawCount, addedCount: 2 }
      );
    } else if (deferAutoPenalty && state.unoVulnerablePlayerId === player.id) {
      // Bagian 6.3: Wait 1.5-3s before auto-drawing penalty so human victim/others can Catch UNO!
      state.pendingAutoPenalty = {
        offenderId: player.id,
        victimId: victim.id,
        count: 2,
        cardValue: 'draw2'
      };
      recordEvent(
        state,
        'draw2_pending',
        player.id,
        `${player.name} melempar ${formatCardLabel(card)} ke ${victim.name} (lupa teriak UNO!).`,
        { cardValue: 'draw2', victimId: victim.id, pendingPenalty: true }
      );
    } else {
      drawCardsFromPile(state, victim, 2, rng);
      const nextIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      state.currentPlayerIndex = nextIdx;
      recordEvent(
        state,
        'draw2',
        player.id,
        `${player.name} melempar ${formatCardLabel(card)}: ${victim.name} ambil 2 kartu dan dilewati!`,
        { cardValue: 'draw2', victimId: victim.id, drawnCount: 2 }
      );
    }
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

  if (effectCard && effectCard.value === 'wild4') {
    const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const victim = state.players[victimIdx];

    if (state.config.allowStacking) {
      const isFirstPenaltyAttack = !meta.wasStackingBefore;
      state.isStackingActive = true;
      state.pendingDrawCount = Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + 4);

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
    } else if (deferAutoPenalty && state.unoVulnerablePlayerId === player.id) {
      state.status = 'PLAYING';
      state.pendingAutoPenalty = {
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
      drawCardsFromPile(state, victim, 4, rng);
      state.status = 'PLAYING';
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      recordEvent(
        state,
        'wild4',
        player.id,
        `${player.name} memainkan Wild +4 (${UNO_COLOR_LABELS[color]}): ${victim.name} ambil 4 kartu dan dilewati!`,
        { color, victimId: victim.id, drawnCount: 4 }
      );
    }
  } else if (effectCard && getDrawCardAmount(effectCard) >= 6) {
    const amt = getDrawCardAmount(effectCard);
    const victimIdx = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    const victim = state.players[victimIdx];

    if (state.config.allowStacking) {
      state.isStackingActive = true;
      state.pendingDrawCount = Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + amt);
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
      const drawn = drawCardsFromPile(state, victim, amt, rng);
      state.status = 'PLAYING';
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 2);
      recordEvent(
        state,
        'wild_plus',
        player.id,
        `${player.name} memainkan Wild +${amt} (${UNO_COLOR_LABELS[color]}): ${victim.name} ambil ${drawn.length} kartu dan dilewati!`,
        { color, victimId: victim.id, cardValue: effectCard.value, drawnCount: drawn.length }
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
    drawCardsFromPile(state, victim, pending.count, rng);
    state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
    recordEvent(
      state,
      pending.cardValue === 'wild4' ? 'wild4' : 'draw2',
      pending.offenderId,
      `${victim.name} mengambil +${pending.count} kartu penalti${offender ? ` dari ${offender.name}` : ''} dan dilewati.`,
      { cardValue: pending.cardValue, victimId: victim.id, drawnCount: pending.count }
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

  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    throw new UnoRuleError('Bukan giliran Anda untuk mengambil kartu.', 409, 'NOT_YOUR_TURN');
  }

  const player = state.players[pIdx];
  if (player.surrendered) {
    throw new UnoRuleError('Anda sudah menyerah pada ronde ini.', 403, 'PLAYER_SURRENDERED');
  }
  if (player.finished) {
    throw new UnoRuleError('Anda sudah menyelesaikan kartu pada ronde ini.', 403, 'PLAYER_FINISHED');
  }

  player.consecutiveTimeouts = 0;

  // Stacking defense failure: take accumulated pendingDrawCount & forfeit turn
  if (state.isStackingActive) {
    const penalty = state.pendingDrawCount;
    const drawn = drawCardsFromPile(state, player, penalty, rng);
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
    state.challengeEligible = false;
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(
      state,
      'stack_penalty',
      player.id,
      `${player.name} tidak menumpuk dan mengambil ${drawn.length} kartu penalti!`,
      { count: drawn.length }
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

  const drawn = drawCardsFromPile(state, player, 1, rng);
  if (drawn.length === 0) {
    // Extreme empty drawPile + 1-card discardPile edge case (Bagian 4.C): gracefully pass
    state.hasDrawnThisTurn = false;
    state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    recordEvent(state, 'deck_exhausted_pass', player.id, `Tumpukan dek habis: giliran ${player.name} lewat.`);
    bumpVersion(state);
    return state;
  }

  const drawnCard = drawn[0];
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
  state.drawnCardId = null;
  state.hasDrawnThisTurn = false;
  state.status = 'PLAYING';
  return playCard(state, playerId, cardId, rng, opts);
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

  // Voluntary victim decision closes any prior catch window (unless victim wasn't the vulnerable actor, already ensured)
  closeCatchWindowIfVoluntaryByOther(state, playerId);
  state.hasDrawnThisTurn = false;

  if (action === 'accept') {
    const count = state.isStackingActive ? state.pendingDrawCount : 4;
    const drawn = drawCardsFromPile(state, victim, count, rng);
    state.pendingChallenge = null;
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
    state.challengeEligible = false;
    state.status = 'PLAYING';
    state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
    recordEvent(
      state,
      'challenge_accept',
      victim.id,
      `${victim.name} menerima penalti +${drawn.length} kartu dan gilirannya dilewati.`,
      { drawnCount: drawn.length }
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
    state.challengeEligible = false;
    state.status = 'PLAYING';

    if (wasIllegal) {
      // Offender guilty: offender takes 4 cards, victim keeps turn!
      const offenderDrawn = offender ? drawCardsFromPile(state, offender, 4, rng) : [];
      state.currentPlayerIndex = victimIdx;
      recordEvent(
        state,
        'challenge_success',
        victim.id,
        `Tantangan berhasil! ${offender ? offender.name : 'Pelaku'} terbukti bluff dan mengambil ${offenderDrawn.length} kartu. ${victim.name} tetap jalan!`,
        { wasIllegal: true, offenderId: challenge.offenderId, victimId: victim.id, drawnCount: offenderDrawn.length }
      );
    } else {
      // Offender innocent: victim takes 6 cards (4 + 2) and loses turn!
      const victimDrawn = drawCardsFromPile(state, victim, 6, rng);
      state.currentPlayerIndex = getNextPlayerIndex(state.players, victimIdx, state.direction, 1);
      recordEvent(
        state,
        'challenge_fail',
        victim.id,
        `Tantangan gagal! Wild +4 sah, ${victim.name} mengambil ${victimDrawn.length} kartu dan kehilangan giliran.`,
        { wasIllegal: false, offenderId: challenge.offenderId, victimId: victim.id, drawnCount: victimDrawn.length }
      );
    }

    bumpVersion(state);
    return state;
  }

  if (action === 'stack') {
    if (!state.config.allowStacking) {
      throw new UnoRuleError('Aturan Tumpuk (+2 s/d +25) sedang tidak aktif.', 400, 'STACKING_DISABLED');
    }
    if ((state.pendingDrawCount || 0) >= UNO_MAX_STACK_PENALTY) {
      throw new UnoRuleError(`Tumpukan penalti sudah mencapai batas maksimal +${UNO_MAX_STACK_PENALTY}.`, 400, 'STACK_CAP_REACHED');
    }

    const stackIndex = cardId
      ? victim.hand.findIndex((c) => c.id === cardId && getDrawCardAmount(c) >= 4)
      : victim.hand.findIndex((c) => getDrawCardAmount(c) >= 4);
    if (stackIndex === -1) {
      throw new UnoRuleError('Anda tidak memiliki kartu Wild +4/+6/+8/+10 untuk menumpuk.', 400, 'NO_STACK_CARD');
    }

    const stackedCard = victim.hand.splice(stackIndex, 1)[0];
    const amt = getDrawCardAmount(stackedCard);
    state.discardPile.push(stackedCard);
    state.pendingChallenge = null;
    state.challengeEligible = false;

    // Last-card win check BEFORE choosing color
    if (victim.hand.length === 0) {
      const totalPenalty = Math.min(UNO_MAX_STACK_PENALTY, state.pendingDrawCount + amt);
      return finishRoundWin(state, victimIdx, stackedCard, { extraPenaltyBeforeScore: totalPenalty }, rng);
    }

    if (victim.hand.length === 1 && !victim.hasCalledUno) {
      state.unoVulnerablePlayerId = victim.id;
    }

    state.status = 'CHOOSING_COLOR';
    state.pendingEffectCardId = stackedCard.id;
    state.currentPlayerIndex = victimIdx;
    state._pendingWild4Meta = {
      wasIllegal: false,
      previousActiveColor: state.activeColor,
      wasStackingBefore: true
    };
    recordEvent(
      state,
      'choosing_color',
      victim.id,
      `${victim.name} membalas tumpukan dengan Wild +${amt} dan memilih warna baru!`,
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
  if (player.surrendered || player.finished) {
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
    state.unoVulnerablePlayerId === player.id;

  if (!isMyPreCall && !isPostCall) {
    // Bagian 6.1: Ignore silently without penalty outside active conditions
    return { state, called: false, ignored: true };
  }

  player.hasCalledUno = true;
  if (state.unoVulnerablePlayerId === player.id) {
    state.unoVulnerablePlayerId = null;
  }
  recordEvent(state, 'uno_call', player.id, `${player.name} berteriak "UNO!"`, { targetId: player.id });
  bumpVersion(state);
  return { state, called: true, ignored: false };
}

export function catchUno(state, catcherId, targetId = null, rng = Math.random) {
  const catcherIdx = ensurePlayerIndex(state, catcherId);
  const catcher = state.players[catcherIdx];
  if (catcher.surrendered || catcher.finished) {
    throw new UnoRuleError('Pemain yang sudah keluar atau selesai tidak bisa menangkap UNO.', 403, 'PLAYER_SURRENDERED');
  }

  const vulnerableId = state.unoVulnerablePlayerId;
  if (!vulnerableId) {
    throw new UnoRuleError('Tidak ada pemain yang lupa memanggil UNO saat ini.', 409, 'NO_VULNERABLE_UNO');
  }
  const resolvedTargetId = targetId || vulnerableId;
  if (resolvedTargetId !== vulnerableId) {
    throw new UnoRuleError('Pemain tersebut sudah aman atau jendela tangkap telah ditutup.', 409, 'NOT_VULNERABLE');
  }
  if (catcherId === resolvedTargetId) {
    throw new UnoRuleError('Anda tidak bisa menangkap diri sendiri. Tekan tombol UNO!', 400, 'SELF_CATCH');
  }

  const targetIdx = ensurePlayerIndex(state, resolvedTargetId);
  const target = state.players[targetIdx];

  // Clear atomically BEFORE drawing so simultaneous requests can never double-catch
  state.unoVulnerablePlayerId = null;
  const drawn = drawCardsFromPile(state, target, 2, rng);

  recordEvent(
    state,
    'uno_catch',
    catcher.id,
    `${catcher.name} menangkap ${target.name} lupa UNO! ${target.name} mengambil +${drawn.length} kartu penalti!`,
    { catcherId: catcher.id, targetId: target.id, drawnCount: drawn.length }
  );
  bumpVersion(state);
  return state;
}

export function surrenderPlayer(state, playerId, rng = Math.random) {
  const pIdx = ensurePlayerIndex(state, playerId);
  const player = state.players[pIdx];
  if (player.surrendered || player.finished) return state;

  player.surrendered = true;
  player.hasCalledUno = false;

  if (state.unoVulnerablePlayerId === player.id) {
    state.unoVulnerablePlayerId = null;
  }

  // Return remaining hand cards into drawPile and reshuffle
  if (player.hand.length > 0) {
    state.drawPile.push(...player.hand);
    player.hand = [];
    state.drawPile = shuffleDeck(state.drawPile, rng);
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
    state.pendingChallenge = null;
    state.drawnCardId = null;
    state.isStackingActive = false;
    state.pendingDrawCount = 0;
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
      }
      if (state.status === 'WAITING_DRAWN_ACTION') {
        state.drawnCardId = null;
      }
      state.status = 'PLAYING';
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
    }
    recordEvent(state, 'player_surrender', player.id, `${player.name} keluar dari ronde dan kartunya dikembalikan ke dek.`);
  } else {
    recordEvent(state, 'player_surrender', player.id, `${player.name} meninggalkan permainan.`);
  }

  bumpVersion(state);
  return state;
}

export function timeoutPlayerTurn(state, playerId, rng = Math.random, { deferAutoPenalty = false } = {}) {
  const activeStatuses = new Set(['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4']);
  if (!activeStatuses.has(state.status) || state.pendingAutoPenalty) {
    return state;
  }

  const pIdx = ensurePlayerIndex(state, playerId);
  if (pIdx !== state.currentPlayerIndex) {
    return state;
  }

  const player = state.players[pIdx];
  if (!player || player.surrendered || player.finished) {
    return state;
  }

  if (state.status === 'PLAYING') {
    if (state.isStackingActive) {
      const penalty = state.pendingDrawCount || 2;
      const drawn = drawCardsFromPile(state, player, penalty, rng);
      state.isStackingActive = false;
      state.pendingDrawCount = 0;
      state.challengeEligible = false;
      state.currentPlayerIndex = getNextPlayerIndex(state.players, pIdx, state.direction, 1);
      recordEvent(
        state,
        'turn_timeout',
        player.id,
        `Waktu ${player.name} habis! Penalti +${drawn.length} kartu dan giliran di-skip.`,
        { skippedPlayerId: player.id, victimId: player.id, drawnCount: drawn.length }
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
    if (state.lastEvent) {
      state.lastEvent.type = 'turn_timeout';
      state.lastEvent.skippedPlayerId = player.id;
      state.lastEvent.message = `Waktu ${player.name} habis! Warna dipilih otomatis (${UNO_COLOR_LABELS[bestColor]}).`;
    }
    return state;
  }

  if (state.status === 'CHALLENGE_WD4') {
    const penCount = state.isStackingActive ? state.pendingDrawCount || 4 : 4;
    respondToWild4(state, player.id, 'accept', {}, rng);
    if (state.lastEvent) {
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

  if (state.status === 'CHOOSING_COLOR') {
    const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (const c of hand) {
      if (counts[c.color] !== undefined) counts[c.color] += 1;
    }
    let bestColor = UNO_COLORS[Math.floor(Math.max(0, Math.min(0.999, rng())) * UNO_COLORS.length)];
    let bestScore = -1;
    for (const color of UNO_COLORS) {
      if (counts[color] > bestScore) {
        bestScore = counts[color];
        bestColor = color;
      }
    }
    return { type: 'color', color: bestColor };
  }

  if (state.status === 'WAITING_DRAWN_ACTION') {
    const drawnCard = hand.find((c) => c.id === state.drawnCardId);
    if (!drawnCard) return { type: 'keep' };
    if (drawnCard.color === 'wild' && hand.length > 4) {
      return { type: 'keep' };
    }
    return { type: 'playDrawn' };
  }

  if (state.status === 'CHALLENGE_WD4') {
    if (state.config.allowStacking && (state.pendingDrawCount || 0) < UNO_MAX_STACK_PENALTY) {
      const stackable = hand
        .filter((c) => getDrawCardAmount(c) >= 4)
        .sort((a, b) => getDrawCardAmount(a) - getDrawCardAmount(b));
      if (stackable.length > 0) {
        return { type: 'challengeResponse', action: 'stack', cardId: stackable[0].id };
      }
    }
    const canChallenge =
      state.config.wildDraw4Rule === 'challenge' &&
      (!state.config.allowStacking || state.challengeEligible);
    if (canChallenge) {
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

  // Stacking mode: prefer lowest valid plus card (+2 before +4 before +6/+8/+10)
  if (state.isStackingActive) {
    const sorted = [...playable].sort((a, b) => getDrawCardAmount(a) - getDrawCardAmount(b));
    const chosen = sorted[0];
    return {
      type: 'play',
      cardId: chosen.id,
      callUnoFirst: hand.length === 2 && rng() < 0.88
    };
  }

  const nextIdx = getNextPlayerIndex(state.players, bIdx, state.direction, 1);
  const nextPlayerDanger = state.players[nextIdx] && state.players[nextIdx].hand.length <= 2;

  const colored = playable.filter((c) => c.color !== 'wild');
  let chosen;

  if (nextPlayerDanger) {
    const offensiveOrder = ['draw2', 'skip', 'reverse'];
    for (const val of offensiveOrder) {
      const hit = colored.find((c) => c.value === val);
      if (hit) {
        chosen = hit;
        break;
      }
    }
    if (!chosen) {
      const plusWilds = playable
        .filter((c) => getDrawCardAmount(c) >= 4)
        .sort((a, b) => getDrawCardAmount(b) - getDrawCardAmount(a));
      chosen = plusWilds[0] || colored[0] || playable[0];
    }
  } else if (colored.length > 0) {
    const colorCounts = { red: 0, yellow: 0, green: 0, blue: 0 };
    for (const c of hand) {
      if (colorCounts[c.color] !== undefined) colorCounts[c.color] += 1;
    }
    colored.sort((a, b) => {
      const scoreA = (UNO_NUMBER_VALUES.includes(a.value) ? Number(a.value) : 15) + (colorCounts[a.color] || 0) * 3;
      const scoreB = (UNO_NUMBER_VALUES.includes(b.value) ? Number(b.value) : 15) + (colorCounts[b.color] || 0) * 3;
      return scoreB - scoreA;
    });
    chosen = colored[0];
  } else {
    chosen = playable.find((c) => c.value === 'wild') || playable[0];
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
    !viewerPlayer.surrendered &&
    !viewerPlayer.finished;

  const playableCardIds =
    viewerPlayer && state.status === 'PLAYING' && isViewerTurn && !state.pendingAutoPenalty
      ? viewerPlayer.hand.filter((c) => isCardPlayable(c, viewerPlayer.hand, state)).map((c) => c.id)
      : viewerPlayer && state.status === 'WAITING_DRAWN_ACTION' && isViewerTurn && state.drawnCardId
        ? [state.drawnCardId]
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
    drawnCardId: isViewerTurn ? state.drawnCardId : null,
    hasDrawnThisTurn: Boolean(isViewerTurn && state.hasDrawnThisTurn),
    unoVulnerablePlayerId: state.unoVulnerablePlayerId,
    isStackingActive: Boolean(state.isStackingActive),
    pendingDrawCount: state.pendingDrawCount || 0,
    challengeEligible: Boolean(state.challengeEligible),
    pendingPenaltyActive: Boolean(state.pendingAutoPenalty),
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
    maxStackPenalty: UNO_MAX_STACK_PENALTY,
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
