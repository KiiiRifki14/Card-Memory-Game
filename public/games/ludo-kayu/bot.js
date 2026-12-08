import {
  SAFE_GLOBAL_INDICES,
  getGlobalTrackIndex,
  getTokenTargetProgress,
  getValidTokenIds
} from './domain.js?v=37';

function countEnemyThreatsAt(state, player, globalIdx) {
  if (globalIdx === null || SAFE_GLOBAL_INDICES.includes(globalIdx)) return 0;
  let threats = 0;
  for (const enemy of state.players) {
    if (enemy.id === player.id || enemy.forfeited) continue;
    for (const et of enemy.tokens) {
      if (et.stepProgress < 0 || et.stepProgress > 50) continue;
      const eg = getGlobalTrackIndex(enemy, et.stepProgress);
      if (eg === null) continue;
      const dist = (globalIdx - eg + 52) % 52;
      if (dist >= 1 && dist <= 6) threats += 1;
    }
  }
  return threats;
}

function countFriendlyAt(player, globalIdx, excludeTokenId) {
  if (globalIdx === null) return 0;
  let count = 0;
  for (const t of player.tokens) {
    if (t.id === excludeTokenId || t.stepProgress < 0 || t.stepProgress > 50) continue;
    if (getGlobalTrackIndex(player, t.stepProgress) === globalIdx) count += 1;
  }
  return count;
}

function scoreTokenMove(state, player, token, diceValue, difficulty = 'MEDIUM') {
  const target = getTokenTargetProgress(state, player, token, diceValue);
  if (target === null) return -Infinity;

  const isHard = difficulty === 'HARD';
  const needsCapture = Boolean(state.rules?.mustCaptureToEnterHome) && (player.captures || 0) === 0;
  const safeStackRule = Boolean(state.rules?.safeSameColorStack);

  let score = 0;
  const currentProg = token.stepProgress;
  const currentGlobal = currentProg >= 0 && currentProg <= 50 ? getGlobalTrackIndex(player, currentProg) : null;
  const targetGlobal = target >= 0 && target <= 50 ? getGlobalTrackIndex(player, target) : null;

  const currentSafeTile = currentGlobal !== null && SAFE_GLOBAL_INDICES.includes(currentGlobal);
  const targetSafeTile = targetGlobal !== null && SAFE_GLOBAL_INDICES.includes(targetGlobal);

  // 1. Capture opponent (prefer high-progress victims, huge boost under Wajib Makan!)
  if (targetGlobal !== null && !targetSafeTile) {
    let bestVictimProg = -1;
    for (const enemy of state.players) {
      if (enemy.id === player.id || enemy.forfeited) continue;
      const enemiesOnTile = enemy.tokens.filter(
        (t) =>
          t.stepProgress >= 0 &&
          t.stepProgress <= 50 &&
          getGlobalTrackIndex(enemy, t.stepProgress) === targetGlobal
      );
      if (enemiesOnTile.length > 0 && !(safeStackRule && enemiesOnTile.length >= 2)) {
        const maxProg = Math.max(...enemiesOnTile.map((t) => t.stepProgress));
        if (maxProg > bestVictimProg) bestVictimProg = maxProg;
      }
    }
    if (bestVictimProg >= 0) {
      score += needsCapture ? 190 : 105;
      if (isHard) score += bestVictimProg * 0.7;
    }
  }

  // 2. Finish token (+90)
  if (target === 56) score += 90;

  // 3. Enter Home Column (+74) — safe forever
  if (currentProg <= 50 && target >= 51 && target <= 55) score += 74;

  // 4. Exit Base (+60, even stronger when few tokens are out)
  if (currentProg === -1 && target === 0) {
    const activeOnBoard = player.tokens.filter((t) => t.stepProgress >= 0 && t.stepProgress < 56).length;
    score += activeOnBoard === 0 ? 78 : 60;
  }

  // 5. Land on Safe Tile (+50)
  if (targetSafeTile) score += 50;

  // 6. Same-color Safe Stack protection (if rule enabled)
  const currentFriendlyPeers = countFriendlyAt(player, currentGlobal, token.id);
  const targetFriendlyPeers = countFriendlyAt(player, targetGlobal, token.id);
  const currentlySafeByStack = safeStackRule && currentFriendlyPeers >= 1;
  const targetSafeByStack = safeStackRule && targetFriendlyPeers >= 1;

  if (targetGlobal !== null && !targetSafeTile && targetSafeByStack) {
    score += 32;
  }

  // 7. Threat & Escape evaluation (works for BOTH safe tiles and open tiles!)
  const curThreats = currentSafeTile || currentlySafeByStack ? 0 : countEnemyThreatsAt(state, player, currentGlobal);
  const tgtThreats = targetSafeTile || targetSafeByStack ? 0 : countEnemyThreatsAt(state, player, targetGlobal);

  if (curThreats > 0 && tgtThreats === 0) {
    // Escaping danger — prioritize saving furthest-along token!
    score += 45 + (isHard ? currentProg * 0.75 + curThreats * 12 : currentProg * 0.25);
  } else if (curThreats === 0 && tgtThreats > 0) {
    // Walking from safety (safe tile, safe stack, or unthreatened square) into enemy fire!
    const riskBase = currentSafeTile || currentlySafeByStack ? 40 : 26;
    const progressRisk = Math.max(0, currentProg) * (isHard ? 0.85 : 0.45);
    score -= riskBase + progressRisk + (isHard ? (tgtThreats - 1) * 18 : 0);
  } else if (curThreats > 0 && tgtThreats > curThreats) {
    score -= (tgtThreats - curThreats) * 14;
  }

  // 8. Stalking bonus (HARD or Wajib Makan): position 1..6 steps behind an exposed enemy token
  if ((isHard || needsCapture) && targetGlobal !== null) {
    let stalkingBonus = 0;
    for (const enemy of state.players) {
      if (enemy.id === player.id || enemy.forfeited) continue;
      for (const et of enemy.tokens) {
        if (et.stepProgress < 0 || et.stepProgress > 50) continue;
        const eg = getGlobalTrackIndex(enemy, et.stepProgress);
        if (eg === null || SAFE_GLOBAL_INDICES.includes(eg)) continue;
        const distAhead = (eg - targetGlobal + 52) % 52;
        if (distAhead >= 1 && distAhead <= 6) {
          const val = needsCapture ? 36 : 16;
          if (val > stalkingBonus) stalkingBonus = val;
        }
      }
    }
    score += stalkingBonus;
  }

  // 9. Advance Home Stretch tokens cleanly when safe
  if (currentProg >= 51 && target < 56) {
    score += 12;
  }

  // Tie-breaker: favor advancing furthest token slightly
  score += Math.max(0, currentProg) * 0.15;
  return score;
}

export function chooseLudoBotToken(state, difficulty = 'MEDIUM', rng = Math.random) {
  const validIds = state.validTokenIds?.length
    ? state.validTokenIds
    : getValidTokenIds(state, state.diceValue);
  if (validIds.length === 0) return null;
  if (validIds.length === 1) return validIds[0];

  if (difficulty === 'EASY' && rng() < 0.45) {
    return validIds[Math.floor(rng() * validIds.length)];
  }

  const player = state.players[state.currentPlayerIndex];
  const scored = validIds
    .map((id) => {
      const token = player.tokens.find((t) => t.id === id);
      return {
        id,
        score: scoreTokenMove(state, player, token, state.diceValue, difficulty)
      };
    })
    .sort((a, b) => b.score - a.score);

  if (difficulty === 'MEDIUM' && scored.length > 1 && rng() < 0.18) {
    return scored[1].id;
  }

  return scored[0].id;
}
