import {
  SAFE_GLOBAL_INDICES,
  getGlobalTrackIndex,
  getTokenTargetProgress,
  getValidTokenIds
} from './domain.js?v=37';

function scoreTokenMove(state, player, token, diceValue) {
  const target = getTokenTargetProgress(state, player, token, diceValue);
  if (target === null) return -Infinity;

  let score = 0;
  const currentProg = token.stepProgress;
  const currentGlobal = currentProg >= 0 && currentProg <= 50 ? getGlobalTrackIndex(player, currentProg) : null;
  const targetGlobal = target >= 0 && target <= 50 ? getGlobalTrackIndex(player, target) : null;

  // 1. Capture opponent (+100)
  if (targetGlobal !== null && !SAFE_GLOBAL_INDICES.includes(targetGlobal)) {
    for (const enemy of state.players) {
      if (enemy.id === player.id || enemy.forfeited) continue;
      const enemiesOnTile = enemy.tokens.filter(
        (t) =>
          t.stepProgress >= 0 &&
          t.stepProgress <= 50 &&
          getGlobalTrackIndex(enemy, t.stepProgress) === targetGlobal
      );
      if (enemiesOnTile.length > 0 && !(state.rules.safeSameColorStack && enemiesOnTile.length >= 2)) {
        score += 100;
        break;
      }
    }
  }

  // 2. Finish (+85)
  if (target === 56) score += 85;

  // 3. Enter Home Column (+70)
  if (currentProg <= 50 && target >= 51 && target <= 55) score += 70;

  // 4. Exit Base (+60)
  if (currentProg === -1 && target === 0) score += 60;

  // 5. Land on Safe Tile (+50)
  if (targetGlobal !== null && SAFE_GLOBAL_INDICES.includes(targetGlobal)) score += 50;

  // 6. Escape danger / avoid leaving safe tile into danger
  const enemyThreatens = (globalIdx) => {
    if (globalIdx === null || SAFE_GLOBAL_INDICES.includes(globalIdx)) return false;
    for (const enemy of state.players) {
      if (enemy.id === player.id || enemy.forfeited) continue;
      for (const et of enemy.tokens) {
        if (et.stepProgress < 0 || et.stepProgress > 50) continue;
        const eg = getGlobalTrackIndex(enemy, et.stepProgress);
        if (eg === null) continue;
        const dist = (globalIdx - eg + 52) % 52;
        if (dist >= 1 && dist <= 6) return true;
      }
    }
    return false;
  };

  if (currentGlobal !== null && !SAFE_GLOBAL_INDICES.includes(currentGlobal) && enemyThreatens(currentGlobal)) {
    score += 45;
  }

  if (
    currentGlobal !== null &&
    SAFE_GLOBAL_INDICES.includes(currentGlobal) &&
    targetGlobal !== null &&
    !SAFE_GLOBAL_INDICES.includes(targetGlobal) &&
    enemyThreatens(targetGlobal)
  ) {
    score -= 35;
  }

  // Tie-breaker: furthest progress
  score += Math.max(0, currentProg) * 0.1;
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
        score: scoreTokenMove(state, player, token, state.diceValue)
      };
    })
    .sort((a, b) => b.score - a.score);

  if (difficulty === 'MEDIUM' && scored.length > 1 && rng() < 0.18) {
    return scored[1].id;
  }

  return scored[0].id;
}
