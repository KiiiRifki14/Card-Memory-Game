export const LUDO_GAME_ID = 'ludo-kayu';
export const RULES_VERSION = '2.0.0';
export const ENGINE_VERSION = '1.0.0';

export const PLAYER_COLORS = ['RED', 'GREEN', 'YELLOW', 'BLUE'];

export const START_OFFSETS = Object.freeze({
  RED: 0,
  GREEN: 13,
  YELLOW: 26,
  BLUE: 39
});

export const COLOR_LABELS = Object.freeze({
  RED: 'Merah',
  GREEN: 'Hijau',
  YELLOW: 'Kuning',
  BLUE: 'Biru'
});

export const SAFE_GLOBAL_INDICES = Object.freeze([0, 8, 13, 21, 26, 34, 39, 47]);

export const MAIN_TRACK = Object.freeze([
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6],
  [0, 6], [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13],
  [6, 14], [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8],
  [14, 8], [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1],
  [8, 0], [7, 0], [6, 0]
]);

export const HOME_COLUMN = Object.freeze({
  RED: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  GREEN: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  YELLOW: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  BLUE: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]]
});

export const FINISH_CELLS = Object.freeze({
  RED: [7, 6],
  GREEN: [6, 7],
  YELLOW: [7, 8],
  BLUE: [8, 7]
});

// Center coordinates (in 15x15 grid units, floating point) for base pins inside the 6x6 yards
export const BASE_SLOTS = Object.freeze({
  RED: [[1.8, 1.8], [1.8, 3.2], [3.2, 1.8], [3.2, 3.2]],
  GREEN: [[1.8, 10.8], [1.8, 12.2], [3.2, 10.8], [3.2, 12.2]],
  YELLOW: [[10.8, 10.8], [10.8, 12.2], [12.2, 10.8], [12.2, 12.2]],
  BLUE: [[10.8, 1.8], [10.8, 3.2], [12.2, 1.8], [12.2, 3.2]]
});

export class LudoDomainError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'LudoDomainError';
    this.code = code;
    this.status = status;
  }
}

export function validateRulesSnapshot(raw = {}) {
  const quickMode = Boolean(raw.quickMode);
  const tokensPerPlayer = quickMode ? 2 : raw.tokensPerPlayer === 2 ? 2 : 4;
  const turnTimerRaw = Number(raw.turnTimerSeconds);
  const turnTimerSeconds = Number.isFinite(turnTimerRaw)
    ? Math.max(0, Math.min(60, Math.round(turnTimerRaw)))
    : 0;
  const botDifficulty = ['EASY', 'MEDIUM', 'HARD'].includes(raw.botDifficulty)
    ? raw.botDifficulty
    : 'MEDIUM';

  return {
    tokensPerPlayer,
    quickMode,
    tripleSixPenalty: raw.tripleSixPenalty !== false,
    safeSameColorStack: raw.safeSameColorStack !== false,
    wajibMakan: Boolean(raw.wajibMakan),
    turnTimerSeconds,
    endOnFirstWinner: Boolean(raw.endOnFirstWinner),
    botDifficulty,
    diagonalPair: raw.diagonalPair === 'GREEN_BLUE' ? 'GREEN_BLUE' : 'RED_YELLOW'
  };
}

export function resolveColorsForPlayerCount(count, diagonalPair = 'RED_YELLOW', requestedColors = null) {
  if (Array.isArray(requestedColors) && requestedColors.length === count) {
    const validAll = requestedColors.every((c) => PLAYER_COLORS.includes(c));
    const unique = new Set(requestedColors);
    if (!validAll || unique.size !== count) {
      throw new LudoDomainError('CONFIG_INVALID', 'Warna pemain tidak boleh duplikat atau tidak dikenal.');
    }
    if (count === 2) {
      const hasRY = unique.has('RED') && unique.has('YELLOW');
      const hasGB = unique.has('GREEN') && unique.has('BLUE');
      if (!hasRY && !hasGB) {
        throw new LudoDomainError(
          'CONFIG_INVALID',
          'Mode 2 pemain wajib memakai pasangan warna diagonal (Merah-Kuning atau Hijau-Biru).'
        );
      }
    }
    // Sort clockwise according to PLAYER_COLORS
    return [...requestedColors].sort((a, b) => PLAYER_COLORS.indexOf(a) - PLAYER_COLORS.indexOf(b));
  }

  if (count === 2) {
    return diagonalPair === 'GREEN_BLUE' ? ['GREEN', 'BLUE'] : ['RED', 'YELLOW'];
  }
  if (count === 3) {
    return ['RED', 'GREEN', 'YELLOW'];
  }
  if (count === 4) {
    return ['RED', 'GREEN', 'YELLOW', 'BLUE'];
  }
  throw new LudoDomainError('CONFIG_INVALID', 'Ludo membutuhkan 2 hingga 4 pemain.');
}

export function validateLobbyConfig(players, rawRules = {}) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 4) {
    throw new LudoDomainError('CONFIG_INVALID', 'Jumlah pemain Ludo harus 2 hingga 4.');
  }
  const rules = validateRulesSnapshot(rawRules);
  const requested = players.every((p) => p.color) ? players.map((p) => p.color) : null;
  const colors = resolveColorsForPlayerCount(players.length, rules.diagonalPair, requested);
  return { rules, colors };
}

export function getGlobalTrackIndex(player, progress) {
  if (progress < 0 || progress > 50) return null;
  return (player.startOffset + progress) % 52;
}

export function getTokenGridCell(player, token, tokenIdx = 0) {
  const p = token.stepProgress;
  if (p === -1) {
    const idx = Math.max(0, Math.min(3, tokenIdx));
    return BASE_SLOTS[player.color][idx];
  }
  if (p >= 0 && p <= 50) {
    const gIdx = getGlobalTrackIndex(player, p);
    return MAIN_TRACK[gIdx];
  }
  if (p >= 51 && p <= 55) {
    return HOME_COLUMN[player.color][p - 51];
  }
  return FINISH_CELLS[player.color];
}

export function getTokenTargetProgress(state, player, token, diceValue) {
  if (!token || token.stepProgress === 56) return null;
  if (token.stepProgress === -1) {
    return diceValue === 6 ? 0 : null;
  }
  const raw = token.stepProgress + diceValue;
  if (state.rules.wajibMakan && player.captures === 0 && token.stepProgress <= 50) {
    return raw <= 50 ? raw : raw % 51;
  }
  return raw <= 56 ? raw : null;
}

export function getValidTokenIds(state, diceValue) {
  const player = state.players[state.currentPlayerIndex];
  if (!player || player.isFinished || player.forfeited) return [];
  const valid = [];
  for (const token of player.tokens) {
    const target = getTokenTargetProgress(state, player, token, diceValue);
    if (target !== null) {
      valid.push(token.id);
    }
  }
  return valid;
}

export function buildStepProgressPath(state, player, token, diceValue) {
  if (token.stepProgress === -1) {
    return diceValue === 6 ? [0] : [];
  }
  const path = [];
  let cur = token.stepProgress;
  for (let i = 0; i < diceValue; i += 1) {
    if (state.rules.wajibMakan && player.captures === 0 && cur <= 50) {
      cur = cur + 1 > 50 ? (cur + 1) % 51 : cur + 1;
    } else {
      cur += 1;
    }
    path.push(cur);
  }
  return path;
}

export function resolveCapture(state, movingPlayer, movingToken) {
  const prog = movingToken.stepProgress;
  if (prog < 0 || prog > 50) {
    return { capturedTokens: [], didCapture: false };
  }
  const globalIdx = getGlobalTrackIndex(movingPlayer, prog);
  if (globalIdx === null || SAFE_GLOBAL_INDICES.includes(globalIdx)) {
    return { capturedTokens: [], didCapture: false };
  }

  const enemyGroups = new Map();
  for (const other of state.players) {
    if (other.id === movingPlayer.id || other.forfeited) continue;
    const onTile = other.tokens.filter(
      (t) => t.stepProgress >= 0 && t.stepProgress <= 50 && getGlobalTrackIndex(other, t.stepProgress) === globalIdx
    );
    if (onTile.length > 0) {
      enemyGroups.set(other.color, { player: other, tokens: onTile });
    }
  }

  const capturedTokens = [];
  for (const { player: enemyPlayer, tokens } of enemyGroups.values()) {
    if (state.rules.safeSameColorStack && tokens.length >= 2) {
      continue;
    }
    for (const tok of tokens) {
      tok.stepProgress = -1;
      movingPlayer.captures += 1;
      capturedTokens.push({
        playerId: enemyPlayer.id,
        color: enemyPlayer.color,
        tokenId: tok.id
      });
    }
  }

  return {
    capturedTokens,
    didCapture: capturedTokens.length > 0
  };
}

export function findNextActivePlayer(state, fromIndex = state.currentPlayerIndex) {
  const len = state.players.length;
  for (let step = 1; step <= len; step += 1) {
    const idx = (fromIndex + step) % len;
    const p = state.players[idx];
    if (p && !p.isFinished && !p.forfeited) {
      return idx;
    }
  }
  return null;
}

function finalizeRankings(state) {
  const finishedOrder = [...state.rankings];
  const activeRemaining = state.players
    .filter((p) => !p.isFinished && !p.forfeited)
    .map((p) => p.id);

  if (!state.rules.endOnFirstWinner) {
    for (const pid of activeRemaining) {
      if (!finishedOrder.includes(pid)) finishedOrder.push(pid);
    }
  }

  const forfeited = state.players
    .filter((p) => p.forfeited)
    .sort((a, b) => (a.forfeitedAt || 0) - (b.forfeitedAt || 0) || a.id.localeCompare(b.id));

  for (const p of forfeited) {
    if (!finishedOrder.includes(p.id)) finishedOrder.push(p.id);
  }

  for (const p of state.players) {
    if (state.rules.endOnFirstWinner && !p.isFinished && !p.forfeited) {
      p.rank = null;
      p.rankingStatus = 'UNRANKED';
    } else {
      const idx = finishedOrder.indexOf(p.id);
      p.rank = idx >= 0 ? idx + 1 : null;
      p.rankingStatus = p.forfeited ? 'FORFEIT' : p.rank ? 'RANKED' : 'UNRANKED';
    }
  }
  state.rankings = finishedOrder;
}

function cloneLudoState(state) {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p,
      tokens: p.tokens.map((t) => ({ ...t }))
    })),
    validTokenIds: [...state.validTokenIds],
    rankings: [...state.rankings],
    activityLog: [...state.activityLog]
  };
}

export function createInitialState(rawPlayers, rawRules = {}, options = {}) {
  const { rules, colors } = validateLobbyConfig(rawPlayers, rawRules);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

  const players = rawPlayers.map((p, idx) => {
    const color = colors[idx];
    const tokens = [];
    for (let t = 0; t < rules.tokensPerPlayer; t += 1) {
      const startProg = rules.quickMode && t === 0 ? 0 : -1;
      tokens.push({
        id: `${color}_${t}`,
        color,
        stepProgress: startProg
      });
    }
    return {
      id: p.id,
      name: p.name,
      color,
      isBot: Boolean(p.isBot),
      startOffset: START_OFFSETS[color],
      tokens,
      captures: 0,
      isFinished: false,
      forfeited: false,
      forfeitedAt: null,
      rank: null,
      rankingStatus: 'ACTIVE',
      rolls: 0,
      sixesRolled: 0
    };
  });

  // Sort players clockwise to match assigned colors
  players.sort((a, b) => PLAYER_COLORS.indexOf(a.color) - PLAYER_COLORS.indexOf(b.color));

  return {
    gameId: LUDO_GAME_ID,
    matchId: options.matchId || `ludo_${nowMs}`,
    rulesVersion: RULES_VERSION,
    engineVersion: ENGINE_VERSION,
    revision: 0,
    createdAt: nowMs,
    startedAt: nowMs,
    endedAt: null,
    phase: 'WAITING_FOR_ROLL',
    resultReason: null,
    winnerId: null,
    players,
    currentPlayerIndex: 0,
    diceValue: null,
    consecutiveSixes: 0,
    validTokenIds: [],
    rankings: [],
    lastResolution: null,
    activityLog: ['Permainan Ludo Kayu dimulai!'],
    rules
  };
}

function pushLog(state, text) {
  state.activityLog = [text, ...state.activityLog].slice(0, 16);
}

export function resolveTurn(state, action, rng = Math.random, nowMs = Date.now()) {
  if (!action || !action.type) {
    throw new LudoDomainError('INVALID_ACTION', 'Aksi Ludo tidak dikenal.');
  }
  if (typeof action.expectedRevision === 'number' && action.expectedRevision !== state.revision) {
    throw new LudoDomainError('STALE_REVISION', 'State Ludo sudah berubah. Sinkronkan ulang.', 409);
  }
  if (state.phase === 'GAME_OVER') {
    throw new LudoDomainError('MATCH_FINISHED', 'Permainan Ludo sudah selesai.', 409);
  }

  const next = cloneLudoState(state);
  const currentPlayer = next.players[next.currentPlayerIndex];

  if (action.type === 'FORFEIT') {
    const target = next.players.find((p) => p.id === action.playerId);
    if (!target) {
      throw new LudoDomainError('PLAYER_NOT_IN_ROOM', 'Pemain tidak ditemukan.', 403);
    }
    if (!target.forfeited && !target.isFinished) {
      target.forfeited = true;
      target.forfeitedAt = nowMs;
      pushLog(next, `${target.name} menyerah dari pertandingan.`);
    }
    const activeCount = next.players.filter((p) => !p.isFinished && !p.forfeited).length;
    if (activeCount <= 1) {
      next.phase = 'GAME_OVER';
      next.resultReason = activeCount === 0 ? 'NO_ACTIVE_PLAYER' : 'FORFEIT_WIN';
      next.endedAt = nowMs;
      finalizeRankings(next);
      next.winnerId = next.rankings[0] || null;
    } else if (currentPlayer && currentPlayer.id === target.id) {
      const nextIdx = findNextActivePlayer(next, next.currentPlayerIndex);
      if (nextIdx === null) {
        next.phase = 'GAME_OVER';
        next.resultReason = 'NO_ACTIVE_PLAYER';
        next.endedAt = nowMs;
        finalizeRankings(next);
      } else {
        next.currentPlayerIndex = nextIdx;
        next.phase = 'WAITING_FOR_ROLL';
        next.diceValue = null;
        next.consecutiveSixes = 0;
        next.validTokenIds = [];
      }
    }
    next.revision += 1;
    return { state: next, eventType: 'FORFEIT' };
  }

  if (action.type === 'ROLL_DICE') {
    if (next.phase !== 'WAITING_FOR_ROLL') {
      throw new LudoDomainError('INVALID_PHASE', 'Belum waktunya melempar dadu.', 409);
    }
    if (!currentPlayer || currentPlayer.id !== action.playerId) {
      throw new LudoDomainError('NOT_YOUR_TURN', 'Bukan giliran Anda melempar dadu.', 403);
    }

    const rolled =
      typeof action.forcedDice === 'number' && action.forcedDice >= 1 && action.forcedDice <= 6
        ? Math.floor(action.forcedDice)
        : Math.floor(rng() * 6) + 1;

    currentPlayer.rolls += 1;
    if (rolled === 6) currentPlayer.sixesRolled += 1;
    next.diceValue = rolled;

    if (rolled === 6) {
      next.consecutiveSixes += 1;
    } else {
      next.consecutiveSixes = 0;
    }

    if (next.rules.tripleSixPenalty && next.consecutiveSixes === 3) {
      pushLog(next, `${currentPlayer.name} dapat 6 tiga kali beruntun! Giliran hangus.`);
      next.consecutiveSixes = 0;
      next.validTokenIds = [];
      next.lastResolution = {
        type: 'TRIPLE_SIX_FORFEIT',
        playerId: currentPlayer.id,
        diceValue: 6,
        stepPath: [],
        capturedTokens: []
      };
      const nextIdx = findNextActivePlayer(next, next.currentPlayerIndex);
      if (nextIdx === null) {
        next.phase = 'GAME_OVER';
        next.resultReason = 'NO_ACTIVE_PLAYER';
        next.endedAt = nowMs;
        finalizeRankings(next);
      } else {
        next.currentPlayerIndex = nextIdx;
        next.phase = 'WAITING_FOR_ROLL';
      }
      next.revision += 1;
      return { state: next, eventType: 'TRIPLE_SIX_FORFEIT' };
    }

    const validIds = getValidTokenIds(next, rolled);
    next.validTokenIds = validIds;

    if (validIds.length === 0) {
      pushLog(next, `${currentPlayer.name} melempar ${rolled}, tetapi tidak ada pion yang bisa jalan.`);
      next.consecutiveSixes = 0;
      next.lastResolution = {
        type: 'NO_VALID_MOVE',
        playerId: currentPlayer.id,
        diceValue: rolled,
        stepPath: [],
        capturedTokens: []
      };
      const nextIdx = findNextActivePlayer(next, next.currentPlayerIndex);
      if (nextIdx === null) {
        next.phase = 'GAME_OVER';
        next.resultReason = 'NO_ACTIVE_PLAYER';
        next.endedAt = nowMs;
        finalizeRankings(next);
      } else {
        next.currentPlayerIndex = nextIdx;
        next.phase = 'WAITING_FOR_ROLL';
      }
      next.revision += 1;
      return { state: next, eventType: 'NO_VALID_MOVE' };
    }

    next.phase = 'SELECTING_TOKEN';
    next.lastResolution = {
      type: 'DICE_ROLLED',
      playerId: currentPlayer.id,
      diceValue: rolled,
      validTokenIds: [...validIds]
    };
    next.revision += 1;
    return { state: next, eventType: 'DICE_ROLLED' };
  }

  if (action.type === 'MOVE_TOKEN') {
    if (next.phase !== 'SELECTING_TOKEN') {
      throw new LudoDomainError('INVALID_PHASE', 'Lempar dadu terlebih dahulu sebelum memilih pion.', 409);
    }
    if (!currentPlayer || currentPlayer.id !== action.playerId) {
      throw new LudoDomainError('NOT_YOUR_TURN', 'Bukan giliran Anda menggerakkan pion.', 403);
    }
    if (!next.validTokenIds.includes(action.tokenId)) {
      throw new LudoDomainError('INVALID_ACTION', 'Pion yang dipilih tidak memiliki langkah valid.');
    }

    const token = currentPlayer.tokens.find((t) => t.id === action.tokenId);
    const diceValue = next.diceValue;
    const fromProgress = token.stepProgress;
    const stepPath = buildStepProgressPath(next, currentPlayer, token, diceValue);
    const targetProgress = getTokenTargetProgress(next, currentPlayer, token, diceValue);

    token.stepProgress = targetProgress;
    const reachedFinish = targetProgress === 56;
    const { capturedTokens, didCapture } = resolveCapture(next, currentPlayer, token);

    if (fromProgress === -1) {
      pushLog(next, `${currentPlayer.name} mengeluarkan pion dari kandang!`);
    } else if (reachedFinish) {
      pushLog(next, `${currentPlayer.name} memasukkan 1 pion ke Finish!`);
    } else if (didCapture) {
      pushLog(
        next,
        `${currentPlayer.name} memakan ${capturedTokens.length} pion lawan! Bonus lempar dadu.`
      );
    } else {
      pushLog(next, `${currentPlayer.name} memajukan pion ${diceValue} langkah.`);
    }

    // Check player finish
    if (currentPlayer.tokens.every((t) => t.stepProgress === 56)) {
      currentPlayer.isFinished = true;
      if (!next.rankings.includes(currentPlayer.id)) {
        next.rankings.push(currentPlayer.id);
      }
      pushLog(next, `${currentPlayer.name} finis di peringkat #${next.rankings.length}!`);
    }

    const activeUnfinished = next.players.filter((p) => !p.isFinished && !p.forfeited);
    const isTwoPlayerEnd = next.players.length === 2 && currentPlayer.isFinished;
    const isEndOnFirst = next.rules.endOnFirstWinner && currentPlayer.isFinished;
    const isMultiEnd = activeUnfinished.length <= 1;

    next.lastResolution = {
      type: 'TOKEN_MOVED',
      playerId: currentPlayer.id,
      color: currentPlayer.color,
      tokenId: token.id,
      diceValue,
      fromProgress,
      toProgress: targetProgress,
      stepPath,
      reachedFinish,
      capturedTokens,
      didCapture,
      earnedExtraTurn: false
    };

    if (isTwoPlayerEnd || isEndOnFirst || isMultiEnd) {
      next.phase = 'GAME_OVER';
      next.resultReason = 'FINISHED';
      next.endedAt = nowMs;
      next.validTokenIds = [];
      next.consecutiveSixes = 0;
      finalizeRankings(next);
      next.winnerId = next.rankings[0] || null;
      next.revision += 1;
      return { state: next, eventType: 'GAME_OVER' };
    }

    // Bonus roll check (max 1 extra roll; finished player never gets bonus roll)
    const earnedExtraTurn =
      !currentPlayer.isFinished && (diceValue === 6 || didCapture || reachedFinish);
    next.lastResolution.earnedExtraTurn = earnedExtraTurn;

    if (earnedExtraTurn) {
      if (diceValue !== 6) {
        next.consecutiveSixes = 0;
      }
      next.phase = 'WAITING_FOR_ROLL';
      next.diceValue = null;
      next.validTokenIds = [];
    } else {
      next.consecutiveSixes = 0;
      next.diceValue = null;
      next.validTokenIds = [];
      const nextIdx = findNextActivePlayer(next, next.currentPlayerIndex);
      if (nextIdx === null) {
        next.phase = 'GAME_OVER';
        next.resultReason = 'NO_ACTIVE_PLAYER';
        next.endedAt = nowMs;
        finalizeRankings(next);
      } else {
        next.currentPlayerIndex = nextIdx;
        next.phase = 'WAITING_FOR_ROLL';
      }
    }

    next.revision += 1;
    return { state: next, eventType: 'TOKEN_MOVED' };
  }

  throw new LudoDomainError('INVALID_ACTION', `Aksi Ludo tidak didukung: ${action.type}`);
}
