import {
  BOARD_PRESETS,
  cellToTile,
  generateRandomBoard,
  generateSpecialTiles,
  tileToCell,
  validateBoardMap
} from './boards.js';

export { BOARD_PRESETS, cellToTile, generateRandomBoard, generateSpecialTiles, tileToCell, validateBoardMap };

export const SNAKES_GAME_ID = 'ular-tangga';
export const RULES_VERSION = '2.0.0';
export const ENGINE_VERSION = '1.0.0';

export const PLAYER_COLORS = ['#C6422C', '#275D85', '#1F6844', '#D99B26', '#7A3B5E', '#1C7C7B'];

export class SnakesDomainError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'SnakesDomainError';
    this.code = code;
    this.status = status;
  }
}

export function validateRulesSnapshot(raw = {}) {
  const validPresets = [
    'CLASSIC_MEJA',
    'SANTAI_TAMAN',
    'SARANG_KOBRA',
    'ESKALATOR_RUSH',
    'LEMBAH_TAKTIS',
    'RANDOM',
    'MINI_64'
  ];
  const boardPreset = validPresets.includes(raw.boardPreset) ? raw.boardPreset : 'CLASSIC_MEJA';
  const gridSize = boardPreset === 'MINI_64' ? 8 : 10;
  const boardSize = gridSize * gridSize;
  const finishRule = raw.finishRule === 'EXACT_STAY' ? 'EXACT_STAY' : 'BOUNCE_BACK';
  const turnRaw = Number(raw.turnTimerSeconds);
  const turnTimerSeconds = Number.isFinite(turnRaw) ? Math.max(0, Math.min(60, Math.round(turnRaw))) : 0;
  const disconnectPolicy = raw.disconnectPolicy === 'FORFEIT' ? 'FORFEIT' : 'BOT_TAKEOVER';

  return {
    boardPreset,
    gridSize,
    boardSize,
    finishRule,
    tripleSixPenalty: raw.tripleSixPenalty !== false,
    mustRollSixToStart: Boolean(raw.mustRollSixToStart),
    extraTurnOnSix: raw.extraTurnOnSix !== false,
    snakeCancelsExtraTurn: Boolean(raw.snakeCancelsExtraTurn),
    kickOpponent: Boolean(raw.kickOpponent),
    specialTilesEnabled: Boolean(raw.specialTilesEnabled),
    endOnFirstWinner: Boolean(raw.endOnFirstWinner),
    turnTimerSeconds,
    disconnectPolicy,
    keepRoomWithBots: Boolean(raw.keepRoomWithBots)
  };
}

export function buildStepPath(startPosition, diceValue, boardSize, finishRule, mustRollSixToStart) {
  if (startPosition === 0 && mustRollSixToStart) {
    return diceValue === 6 ? [1] : [];
  }
  if (startPosition + diceValue <= boardSize) {
    const path = [];
    for (let s = 1; s <= diceValue; s += 1) {
      path.push(startPosition + s);
    }
    return path;
  }
  if (finishRule === 'EXACT_STAY') {
    return [];
  }
  // BOUNCE_BACK: simulate step by step forward to boardSize, then backward for remaining steps
  const path = [];
  let pos = startPosition;
  let dir = 1;
  for (let s = 0; s < diceValue; s += 1) {
    if (pos === boardSize) {
      dir = -1;
    }
    pos += dir;
    path.push(pos);
  }
  return path;
}

export function resolveLanding(landingPosition, moved, laddersMap, snakesMap, hasShield) {
  if (!moved || landingPosition <= 0) {
    return {
      finalPosition: landingPosition,
      jump: null,
      shieldBlockedSnake: false,
      usedShield: false
    };
  }
  if (laddersMap[landingPosition]) {
    const to = laddersMap[landingPosition];
    return {
      finalPosition: to,
      jump: { from: landingPosition, to, type: 'LADDER' },
      shieldBlockedSnake: false,
      usedShield: false
    };
  }
  if (snakesMap[landingPosition]) {
    if (hasShield) {
      return {
        finalPosition: landingPosition,
        jump: null,
        shieldBlockedSnake: true,
        usedShield: true
      };
    }
    const to = snakesMap[landingPosition];
    return {
      finalPosition: to,
      jump: { from: landingPosition, to, type: 'SNAKE' },
      shieldBlockedSnake: false,
      usedShield: false
    };
  }
  return {
    finalPosition: landingPosition,
    jump: null,
    shieldBlockedSnake: false,
    usedShield: false
  };
}

export function resolveSpecialTile(finalPosition, moved, specialTilesMap, rules) {
  if (!moved || !rules.specialTilesEnabled || !specialTilesMap) {
    return null;
  }
  return specialTilesMap[finalPosition] || null;
}

export function resolveKicks(players, moverId, finalPosition, moved, boardSize, rules) {
  if (!moved || !rules.kickOpponent || finalPosition <= 0 || finalPosition >= boardSize) {
    return [];
  }
  const kickedIds = [];
  for (const p of players) {
    if (p.id === moverId || p.isFinished || p.forfeited) continue;
    if (p.position === finalPosition) {
      p.position = 0;
      kickedIds.push(p.id);
    }
  }
  return kickedIds;
}

export function advanceTurn(players, currentIndex) {
  const len = players.length;
  const skippedPlayersLog = [];

  for (let step = 1; step <= len; step += 1) {
    const idx = (currentIndex + step) % len;
    const cand = players[idx];
    if (!cand || cand.isFinished || cand.forfeited) continue;
    if (cand.skipNextTurn) {
      cand.skipNextTurn = false;
      skippedPlayersLog.push(cand.name);
      continue;
    }
    return { nextIndex: idx, nextPlayerId: cand.id, skippedPlayersLog };
  }

  // If all remaining active players had skipNextTurn=true, all flags were consumed in 1 cycle above; pick first active now
  for (let step = 1; step <= len; step += 1) {
    const idx = (currentIndex + step) % len;
    const cand = players[idx];
    if (cand && !cand.isFinished && !cand.forfeited) {
      return { nextIndex: idx, nextPlayerId: cand.id, skippedPlayersLog };
    }
  }

  return { nextIndex: null, nextPlayerId: null, skippedPlayersLog };
}

function finalizeSnakesRankings(state) {
  const order = [...state.rankings];
  if (!state.rules.endOnFirstWinner || state.resultReason === 'FORFEIT_WIN') {
    const activeLeft = state.players.filter((p) => !p.isFinished && !p.forfeited);
    for (const p of activeLeft) {
      if (!order.includes(p.id)) order.push(p.id);
    }
  }
  const forfeited = state.players
    .filter((p) => p.forfeited)
    .sort((a, b) => (a.forfeitedAt || 0) - (b.forfeitedAt || 0) || a.id.localeCompare(b.id));
  for (const p of forfeited) {
    if (!order.includes(p.id)) order.push(p.id);
  }

  for (const p of state.players) {
    if (state.rules.endOnFirstWinner && state.resultReason !== 'FORFEIT_WIN' && !p.isFinished && !p.forfeited) {
      p.rank = null;
      p.rankingStatus = 'UNRANKED';
    } else {
      const idx = order.indexOf(p.id);
      p.rank = idx >= 0 ? idx + 1 : null;
      p.rankingStatus = p.forfeited ? 'FORFEIT' : p.rank ? 'RANKED' : 'UNRANKED';
    }
  }
  state.rankings = order;
}

function cloneSnakesState(state) {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p,
      stats: { ...p.stats }
    })),
    ladders: { ...state.ladders },
    snakes: { ...state.snakes },
    specialTiles: { ...state.specialTiles },
    rankings: [...state.rankings],
    activityLog: [...state.activityLog]
  };
}

export function createInitialState(rawPlayers, rawRules = {}, options = {}) {
  if (!Array.isArray(rawPlayers) || rawPlayers.length < 2 || rawPlayers.length > 6) {
    throw new SnakesDomainError('CONFIG_INVALID', 'Ular Tangga membutuhkan 2 hingga 6 pemain.');
  }
  const rules = validateRulesSnapshot(rawRules);
  const rng = typeof options.rng === 'function' ? options.rng : Math.random;
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

  let boardDef;
  if (options.boardSnapshot) {
    boardDef = options.boardSnapshot;
  } else if (rules.boardPreset === 'RANDOM') {
    boardDef = generateRandomBoard(rules.gridSize, rng);
  } else {
    boardDef = BOARD_PRESETS[rules.boardPreset] || BOARD_PRESETS.CLASSIC_MEJA;
  }

  const check = validateBoardMap(boardDef);
  if (!check.ok) {
    throw new SnakesDomainError('CONFIG_INVALID', check.error);
  }

  const ladders = {};
  for (const l of boardDef.ladders) ladders[l.from] = l.to;
  const snakes = {};
  for (const s of boardDef.snakes) snakes[s.from] = s.to;

  const specialTiles =
    options.specialTilesSnapshot ||
    (rules.specialTilesEnabled ? generateSpecialTiles(boardDef, rng) : {});

  const players = rawPlayers.map((p, idx) => ({
    id: p.id,
    name: p.name,
    color: p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
    isBot: Boolean(p.isBot),
    position: 0,
    isFinished: false,
    forfeited: false,
    forfeitedAt: null,
    rank: null,
    rankingStatus: 'ACTIVE',
    skipNextTurn: false,
    hasShield: false,
    stats: {
      rolls: 0,
      sixesRolled: 0,
      laddersClimbed: 0,
      snakesBitten: 0,
      opponentsKicked: 0
    }
  }));

  return {
    gameId: SNAKES_GAME_ID,
    matchId: options.matchId || `snakes_${nowMs}`,
    rulesVersion: RULES_VERSION,
    engineVersion: ENGINE_VERSION,
    revision: 0,
    createdAt: nowMs,
    startedAt: nowMs,
    endedAt: null,
    phase: 'WAITING_FOR_ROLL',
    resultReason: null,
    winnerId: null,
    boardPreset: rules.boardPreset,
    boardName: boardDef.name,
    boardTheme: boardDef.theme || 'walnut-cream',
    gridSize: boardDef.gridSize,
    boardSize: boardDef.boardSize,
    laddersList: boardDef.ladders,
    snakesList: boardDef.snakes,
    ladders,
    snakes,
    specialTiles,
    players,
    currentPlayerIndex: 0,
    consecutiveSixes: 0,
    turnCounter: 0,
    lastResolution: null,
    rankings: [],
    activityLog: [`Papan "${boardDef.name}" siap. Giliran ${players[0].name} melempar dadu!`],
    rules
  };
}

function pushLog(state, text) {
  state.activityLog = [text, ...state.activityLog].slice(0, 18);
}

export function resolveRoll(state, diceValue, nowMs = Date.now()) {
  if (state.phase === 'GAME_OVER') {
    throw new SnakesDomainError('MATCH_FINISHED', 'Permainan Ular Tangga sudah berakhir.', 409);
  }
  const next = cloneSnakesState(state);
  const player = next.players[next.currentPlayerIndex];
  if (!player || player.isFinished || player.forfeited) {
    throw new SnakesDomainError('INVALID_PHASE', 'Tidak ada pemain aktif pada giliran ini.');
  }

  const rolled = Math.max(1, Math.min(6, Math.floor(Number(diceValue) || 1)));
  next.turnCounter += 1;
  player.stats.rolls += 1;
  if (rolled === 6) {
    player.stats.sixesRolled += 1;
    next.consecutiveSixes += 1;
  } else {
    next.consecutiveSixes = 0;
  }

  const startPosition = player.position;

  // Step 1: Triple-6 check before moving
  if (next.rules.tripleSixPenalty && next.consecutiveSixes === 3) {
    next.consecutiveSixes = 0;
    const adv = advanceTurn(next.players, next.currentPlayerIndex);
    const payload = {
      turnId: next.turnCounter,
      playerId: player.id,
      diceValue: rolled,
      isTripleSixForfeit: true,
      startPosition,
      stepPath: [],
      landingPosition: startPosition,
      jump: null,
      shieldBlockedSnake: false,
      triggeredSpecialTile: null,
      finalPosition: startPosition,
      kickedPlayerIds: [],
      earnedExtraTurn: false,
      isPlayerFinished: false,
      skippedPlayersLog: adv.skippedPlayersLog,
      nextPlayerIndex: adv.nextIndex,
      nextPlayerId: adv.nextPlayerId
    };
    pushLog(next, `${player.name} melempar 6 tiga kali beruntun! Giliran hangus.`);
    for (const skipped of adv.skippedPlayersLog) {
      pushLog(next, `${skipped} sedang beku, giliran dilewati!`);
    }
    next.lastResolution = payload;
    if (adv.nextIndex === null) {
      next.phase = 'GAME_OVER';
      next.resultReason = 'NO_ACTIVE_PLAYER';
      next.endedAt = nowMs;
      finalizeSnakesRankings(next);
    } else {
      next.currentPlayerIndex = adv.nextIndex;
      next.phase = 'WAITING_FOR_ROLL';
    }
    next.revision += 1;
    return { state: next, resolution: payload };
  }

  // Step 2: Movement & bounce path
  const stepPath = buildStepPath(
    startPosition,
    rolled,
    next.boardSize,
    next.rules.finishRule,
    next.rules.mustRollSixToStart
  );
  const moved = stepPath.length > 0;
  const landingPosition = moved ? stepPath[stepPath.length - 1] : startPosition;

  // Step 3: Ladder / Snake (at most one, with Shield check)
  const landingRes = resolveLanding(
    landingPosition,
    moved,
    next.ladders,
    next.snakes,
    player.hasShield
  );
  if (landingRes.usedShield) {
    player.hasShield = false;
  }
  const finalPosition = landingRes.finalPosition;
  player.position = finalPosition;

  if (landingRes.jump?.type === 'LADDER') {
    player.stats.laddersClimbed += 1;
  } else if (landingRes.jump?.type === 'SNAKE') {
    player.stats.snakesBitten += 1;
  }

  // Step 4: Special Tile on finalPosition
  const special = resolveSpecialTile(finalPosition, moved, next.specialTiles, next.rules);
  let earnedSpecialExtra = false;
  let triggeredSkip = false;
  if (special === 'EXTRA_ROLL') {
    earnedSpecialExtra = true;
  } else if (special === 'SKIP_TURN') {
    player.skipNextTurn = true;
    triggeredSkip = true;
  } else if (special === 'SHIELD') {
    player.hasShield = true;
  }

  // Step 5: Kick opponents on finalPosition
  const kickedPlayerIds = resolveKicks(
    next.players,
    player.id,
    finalPosition,
    moved,
    next.boardSize,
    next.rules
  );
  if (kickedPlayerIds.length > 0) {
    player.stats.opponentsKicked += kickedPlayerIds.length;
  }

  // Step 6: Finish & Extra turn & Turn rotation
  const isPlayerFinished = moved && finalPosition === next.boardSize;
  if (isPlayerFinished) {
    player.isFinished = true;
    if (!next.rankings.includes(player.id)) {
      next.rankings.push(player.id);
    }
  }

  const bittenBySnake = landingRes.jump?.type === 'SNAKE';
  const sixGrantsBonus =
    next.rules.extraTurnOnSix &&
    rolled === 6 &&
    !(next.rules.snakeCancelsExtraTurn && bittenBySnake);

  const earnedExtraTurn =
    !isPlayerFinished && !triggeredSkip && (earnedSpecialExtra || sixGrantsBonus);

  // Build readable log messages
  if (!moved) {
    if (startPosition === 0 && next.rules.mustRollSixToStart) {
      pushLog(next, `${player.name} melempar ${rolled}. Butuh angka 6 untuk mulai!`);
    } else {
      pushLog(next, `${player.name} melempar ${rolled} (kelebihan), tetap di petak ${startPosition}.`);
    }
  } else if (landingRes.jump?.type === 'LADDER') {
    pushLog(next, `${player.name} dapat ${rolled}, naik tangga ${landingPosition} -> ${finalPosition}!`);
  } else if (landingRes.jump?.type === 'SNAKE') {
    pushLog(next, `${player.name} dapat ${rolled}, digigit ular ${landingPosition} -> ${finalPosition}!`);
  } else if (landingRes.shieldBlockedSnake) {
    pushLog(next, `${player.name} dapat ${rolled}, Perisai menahan gigitan ular di petak ${landingPosition}!`);
  } else {
    pushLog(next, `${player.name} melempar ${rolled} ke petak ${finalPosition}.`);
  }

  if (special === 'EXTRA_ROLL') pushLog(next, `${player.name} mendapat Petak Dadu Emas (Lempar Lagi)!`);
  if (special === 'SKIP_TURN') pushLog(next, `${player.name} kena Petak Beku (Lewati 1 giliran)!`);
  if (special === 'SHIELD') pushLog(next, `${player.name} memperoleh Perisai Anti-Ular!`);
  if (kickedPlayerIds.length > 0) {
    pushLog(next, `${player.name} menendang ${kickedPlayerIds.length} lawan balik ke Start!`);
  }
  if (isPlayerFinished) {
    pushLog(next, `${player.name} mencapai petak ${next.boardSize} (Juara #${next.rankings.length})!`);
  }

  // Check game over conditions
  const activeUnfinished = next.players.filter((p) => !p.isFinished && !p.forfeited);
  const gameEnded =
    (next.players.length === 2 && isPlayerFinished) ||
    (next.rules.endOnFirstWinner && isPlayerFinished) ||
    activeUnfinished.length <= 1;

  let nextPlayerIndex = next.currentPlayerIndex;
  let nextPlayerId = player.id;
  let skippedPlayersLog = [];

  if (gameEnded) {
    next.phase = 'GAME_OVER';
    next.resultReason = 'FINISHED';
    next.endedAt = nowMs;
    next.consecutiveSixes = 0;
    finalizeSnakesRankings(next);
    next.winnerId = next.rankings[0] || null;
    nextPlayerIndex = null;
    nextPlayerId = null;
  } else if (earnedExtraTurn) {
    next.phase = 'WAITING_FOR_ROLL';
  } else {
    next.consecutiveSixes = 0;
    const adv = advanceTurn(next.players, next.currentPlayerIndex);
    skippedPlayersLog = adv.skippedPlayersLog;
    for (const skipped of skippedPlayersLog) {
      pushLog(next, `${skipped} sedang beku, giliran dilewati!`);
    }
    nextPlayerIndex = adv.nextIndex;
    nextPlayerId = adv.nextPlayerId;
    if (adv.nextIndex === null) {
      next.phase = 'GAME_OVER';
      next.resultReason = 'NO_ACTIVE_PLAYER';
      next.endedAt = nowMs;
      finalizeSnakesRankings(next);
    } else {
      next.currentPlayerIndex = adv.nextIndex;
      next.phase = 'WAITING_FOR_ROLL';
    }
  }

  const payload = {
    turnId: next.turnCounter,
    playerId: player.id,
    diceValue: rolled,
    isTripleSixForfeit: false,
    startPosition,
    stepPath,
    landingPosition,
    jump: landingRes.jump,
    shieldBlockedSnake: landingRes.shieldBlockedSnake,
    triggeredSpecialTile: special,
    finalPosition,
    kickedPlayerIds,
    earnedExtraTurn,
    isPlayerFinished,
    skippedPlayersLog,
    nextPlayerIndex,
    nextPlayerId
  };

  next.lastResolution = payload;
  next.revision += 1;
  return { state: next, resolution: payload };
}

export function applyAction(state, action, rng = Math.random, nowMs = Date.now()) {
  if (!action || !action.type) {
    throw new SnakesDomainError('INVALID_ACTION', 'Aksi Ular Tangga tidak dikenal.');
  }
  if (typeof action.expectedRevision === 'number' && action.expectedRevision !== state.revision) {
    throw new SnakesDomainError('STALE_REVISION', 'State Ular Tangga sudah berubah.', 409);
  }
  if (state.phase === 'GAME_OVER') {
    throw new SnakesDomainError('MATCH_FINISHED', 'Pertandingan Ular Tangga sudah berakhir.', 409);
  }

  if (action.type === 'FORFEIT') {
    const next = cloneSnakesState(state);
    const target = next.players.find((p) => p.id === action.playerId);
    if (!target) {
      throw new SnakesDomainError('PLAYER_NOT_IN_ROOM', 'Pemain tidak terdaftar.', 403);
    }
    if (!target.forfeited && !target.isFinished) {
      target.forfeited = true;
      target.forfeitedAt = nowMs;
      pushLog(next, `${target.name} keluar / menyerah.`);
    }
    const activeCount = next.players.filter((p) => !p.isFinished && !p.forfeited).length;
    if (activeCount <= 1) {
      next.phase = 'GAME_OVER';
      next.resultReason = activeCount === 0 ? 'NO_ACTIVE_PLAYER' : 'FORFEIT_WIN';
      next.endedAt = nowMs;
      finalizeSnakesRankings(next);
      next.winnerId = activeCount === 0 ? null : (next.rankings[0] || null);
    } else if (next.players[next.currentPlayerIndex]?.id === target.id) {
      const adv = advanceTurn(next.players, next.currentPlayerIndex);
      if (adv.nextIndex === null) {
        next.phase = 'GAME_OVER';
        next.resultReason = 'NO_ACTIVE_PLAYER';
        next.endedAt = nowMs;
        finalizeSnakesRankings(next);
      } else {
        next.currentPlayerIndex = adv.nextIndex;
        next.consecutiveSixes = 0;
        next.phase = 'WAITING_FOR_ROLL';
      }
    }
    next.revision += 1;
    return { state: next, eventType: 'FORFEIT' };
  }

  if (action.type === 'ROLL_DICE') {
    const active = state.players[state.currentPlayerIndex];
    if (!active || active.id !== action.playerId) {
      throw new SnakesDomainError('NOT_YOUR_TURN', 'Bukan giliran Anda melempar dadu.', 403);
    }
    const rolled =
      typeof action.forcedDice === 'number' && action.forcedDice >= 1 && action.forcedDice <= 6
        ? Math.floor(action.forcedDice)
        : Math.floor(rng() * 6) + 1;
    const { state: next, resolution } = resolveRoll(state, rolled, nowMs);
    return { state: next, resolution, eventType: 'ROLL_DICE' };
  }

  throw new SnakesDomainError('INVALID_ACTION', `Aksi tidak didukung: ${action.type}`);
}
