import { applyMove, createInitialState, generateLegalMoves, posToSquare } from './domain.js?v=39';
import { chooseChessBotMove, evaluateBoard } from './bot.js?v=42';

const PIECE_MAT_VALUE = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0
};

const MATE_CP = 100000;

function isDraw(status) {
  return status === 'STALEMATE' || status?.startsWith('DRAW');
}

function formatEvalLabel(evalCp, status, winner) {
  if (status === 'CHECKMATE') {
    return winner === 'w' ? 'Putih Skakmat' : 'Hitam Skakmat';
  }
  if (isDraw(status)) {
    return 'Seimbang (Remis)';
  }
  const pawns = evalCp / 100;
  if (Math.abs(pawns) < 0.35) {
    return 'Seimbang (0.0)';
  }
  const signed = `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
  return pawns > 0 ? `Putih Unggul (${signed})` : `Hitam Unggul (${signed})`;
}

/**
 * Maps centipawn evaluation (White perspective) to White bar percentage [6..94] (or 100/0 on mate).
 */
export function evalToWhitePercent(evalCp, status, winner) {
  if (status === 'CHECKMATE') {
    return winner === 'w' ? 100 : 0;
  }
  if (isDraw(status)) {
    return 50;
  }
  const pawns = Math.max(-12, Math.min(12, evalCp / 100));
  const pct = 50 + (50 * Math.tanh(pawns / 4.2));
  return Math.max(6, Math.min(94, Math.round(pct)));
}

function colorNameId(color) {
  return color === 'w' ? 'Putih' : 'Hitam';
}

function sameMove(a, b) {
  return a.from.row === b.from.row && a.from.col === b.from.col &&
    a.to.row === b.to.row && a.to.col === b.to.col && (a.promotion || null) === (b.promotion || null);
}

const QUALITY = {
  brilliant: ['!!', 'Brilliant'], great: ['!', 'Great'], best: ['★', 'Best'],
  good: ['✓', 'Good'], inaccuracy: ['?!', 'Inaccuracy'], mistake: ['?', 'Mistake'],
  blunder: ['??', 'Blunder'], checkmate: ['#', 'Skakmat!']
};

function classifyMove(move, previous, next, evalCp) {
  const sign = move.color === 'w' ? 1 : -1;
  const ranked = chooseChessBotMove(previous, 'MEDIUM', { review: true, maxNodes: 3500, timeBudgetMs: Infinity });
  const played = Array.isArray(ranked) ? ranked.find((entry) => sameMove(entry.move, move)) : null;
  const bestScore = ranked?.[0]?.score * sign;
  const playedScore = next.status === 'CHECKMATE' ? MATE_CP
    : isDraw(next.status) ? 0 : (played?.score ?? evalCp) * sign;
  const loss = Number.isFinite(bestScore) ? Math.max(0, bestScore - playedScore) : 0;
  const alternative = ranked?.find?.((entry) => !sameMove(entry.move, move));
  const soleStrongMove = alternative && playedScore - alternative.score * sign >= 130;
  const sacrificedPiece = PIECE_MAT_VALUE[move.piece] - (PIECE_MAT_VALUE[move.captured] || 0) >= 2 &&
    !move.promotion && !move.isCastle && next.status === 'PLAYING' &&
    generateLegalMoves(next).some((reply) => reply.to.row === move.to.row && reply.to.col === move.to.col && reply.captured === move.piece);
  const quality = next.status === 'CHECKMATE' ? 'checkmate'
    : loss >= 260 ? 'blunder'
    : loss >= 130 ? 'mistake'
    : loss >= 60 ? 'inaccuracy'
    : loss <= 15 && soleStrongMove && sacrificedPiece && playedScore >= 50 && playedScore < MATE_CP / 2 ? 'brilliant'
    : loss <= 15 && soleStrongMove ? 'great'
    : loss <= 15 ? 'best' : 'good';
  const [badge, tagLabel] = QUALITY[quality];
  const bestWinChance = 50 + 50 * Math.tanh((Number.isFinite(bestScore) ? bestScore : playedScore) / 420);
  const playedWinChance = 50 + 50 * Math.tanh(playedScore / 420);
  const accuracy = 100 * Math.exp(-Math.max(0, bestWinChance - playedWinChance) / 35);
  const principalMove = ranked?.[0]?.move;
  const bestMove = principalMove ? `${posToSquare(principalMove.from)}–${posToSquare(principalMove.to)}` : '';
  const detail = loss >= 60 && bestMove ? ` Opsi mesin: ${bestMove}.` : '';
  return {
    quality, badge, tagLabel, accuracy, loss,
    deltaForMover: (evalCp - evaluateBoard(previous.board)) * sign,
    note: `${colorNameId(move.color)} memainkan ${move.san}. ${tagLabel}${tagLabel.endsWith('!') ? '' : '.'}${detail}`
  };
}
/**
 * Reconstructs every ply of a finished (or ongoing) chess match and produces
 * positional evaluations, per-move commentary, stats, and key turning points.
 */
export function analyzeChessMatch(finalGame) {
  if (!finalGame || !Array.isArray(finalGame.players) || finalGame.players.length !== 2) {
    return null;
  }

  const players = finalGame.players.map((p) => ({ ...p }));
  const replayRules = {
    ...(finalGame.rules || {}),
    timePreset: 'off',
    allowUndo: false
  };

  let curState = createInitialState(players, replayRules, {
    matchId: finalGame.matchId || 'analysis'
  });

  const frames = [
    {
      ply: 0,
      moveNum: 0,
      color: null,
      san: 'Awal',
      move: null,
      state: curState,
      evalCp: 0,
      whitePct: 50,
      evalLabel: 'Seimbang (0.0)',
      quality: 'start',
      badge: '',
      tagLabel: 'Posisi Awal',
      deltaForMover: 0,
      note: 'Posisi awal pertandingan. Gunakan tombol panah atau klik langkah untuk meninjau jalannya permainan.'
    }
  ];

  const stats = {
    w: { moves: 0, captures: 0, checks: 0, blunders: 0, mistakes: 0, strong: 0, accuracy: null, accuracySum: 0 },
    b: { moves: 0, captures: 0, checks: 0, blunders: 0, mistakes: 0, strong: 0, accuracy: null, accuracySum: 0 }
  };

  const history = Array.isArray(finalGame.moveHistory) ? finalGame.moveHistory : [];

  for (let i = 0; i < history.length; i += 1) {
    const m = history[i];
    if (!m?.from || !m?.to) break;

    let nextState;
    try {
      const applied = applyMove(
        curState,
        { from: m.from, to: m.to, promotion: m.promotion },
        curState.startedAt + (i + 1) * 1000
      );
      nextState = applied?.state || applied;
    } catch {
      break;
    }

    const evalCp =
      nextState.status === 'CHECKMATE'
        ? nextState.winner === 'w'
          ? MATE_CP
          : -MATE_CP
        : isDraw(nextState.status)
          ? 0
          : evaluateBoard(nextState.board);

    const lastRecorded = nextState.moveHistory[nextState.moveHistory.length - 1] || m;
    const info = classifyMove(lastRecorded, curState, nextState, evalCp);
    const moverStats = stats[lastRecorded.color];
    if (moverStats) {
      moverStats.moves += 1;
      moverStats.accuracySum += info.accuracy;
      if (lastRecorded.captured || lastRecorded.isEnPassant) moverStats.captures += 1;
      if (nextState.isCheck) moverStats.checks += 1;
      if (info.quality === 'blunder') moverStats.blunders += 1;
      else if (info.quality === 'mistake') moverStats.mistakes += 1;
      else if (['brilliant', 'great', 'checkmate'].includes(info.quality)) moverStats.strong += 1;
    }

    frames.push({
      ply: i + 1,
      moveNum: Math.floor(i / 2) + 1,
      color: lastRecorded.color,
      san: lastRecorded.san || m.san || '',
      move: lastRecorded,
      state: nextState,
      evalCp,
      whitePct: evalToWhitePercent(evalCp, nextState.status, nextState.winner),
      evalLabel: formatEvalLabel(evalCp, nextState.status, nextState.winner),
      quality: info.quality,
      accuracy: info.accuracy,
      centipawnLoss: info.loss,
      badge: info.badge,
      tagLabel: info.tagLabel,
      deltaForMover: info.deltaForMover,
      note: info.note
    });

    curState = nextState;
  }

  for (const side of Object.values(stats)) {
    side.accuracy = side.moves ? Number((side.accuracySum / side.moves).toFixed(1)) : null;
    delete side.accuracySum;
  }

  const resigned = ['RESIGN', 'RESIGNATION'].includes(finalGame.resultReason || finalGame.status);
  // If the match ended by resign/timeout/draw agreement, attach the final status note on the last frame
  const lastFrame = frames[frames.length - 1];
  if (lastFrame && finalGame.status !== 'PLAYING' && lastFrame.state.status === 'PLAYING') {
    const winColor = finalGame.winner;
    const winnerName = winColor ? (players.find((p) => p.color === winColor)?.name || colorNameId(winColor)) : null;
    if (resigned && winnerName) {
      lastFrame.note = `${lastFrame.note} Lawan menyerah — ${winnerName} menang.`;
    } else if (finalGame.resultReason === 'TIMEOUT' && winnerName) {
      lastFrame.note = `${lastFrame.note} Waktu lawan habis — ${winnerName} menang.`;
    } else if (finalGame.resultReason === 'DRAW_AGREEMENT') {
      lastFrame.note = `${lastFrame.note} Kedua pemain sepakat Remis.`;
    }
  }

  // Select up to 4 most meaningful turning points ("Momen Kunci")
  const candidateMoments = [];
  const loserColor = finalGame.winner === 'w' ? 'b' : finalGame.winner === 'b' ? 'w' : null;

  // 1. Biggest blunder by loser (or either side if draw)
  const blunders = frames
    .filter((f) => f.ply > 0 && f.quality === 'blunder' && (!loserColor || f.color === loserColor))
    .sort((a, b) => a.deltaForMover - b.deltaForMover);
  if (blunders[0]) {
    candidateMoments.push({
      ply: blunders[0].ply,
      kind: 'blunder',
      label: `#${blunders[0].moveNum} ${blunders[0].san} (Blunder)`,
      detail: blunders[0].note
    });
  }

  // 2. Biggest strong move / Queen or Rook capture by winner (or either side)
  const strongMoves = frames
    .filter(
      (f) =>
        f.ply > 0 &&
        ['brilliant', 'great'].includes(f.quality) &&
        (!finalGame.winner || f.color === finalGame.winner)
    )
    .sort((a, b) => b.deltaForMover - a.deltaForMover);
  if (strongMoves[0] && !candidateMoments.some((m) => m.ply === strongMoves[0].ply)) {
    candidateMoments.push({
      ply: strongMoves[0].ply,
      kind: 'strong',
      label: `#${strongMoves[0].moveNum} ${strongMoves[0].san} (Kuat)`,
      detail: strongMoves[0].note
    });
  }

  // 3. First major promotion or queen capture if not already listed
  const majorCapture = frames.find(
    (f) =>
      f.ply > 0 &&
      (f.move?.promotion || f.move?.captured === 'q') &&
      !candidateMoments.some((m) => m.ply === f.ply)
  );
  if (majorCapture) {
    candidateMoments.push({
      ply: majorCapture.ply,
      kind: 'strong',
      label: majorCapture.move?.promotion
        ? `#${majorCapture.moveNum} ${majorCapture.san} (Promosi)`
        : `#${majorCapture.moveNum} ${majorCapture.san} (Menteri!)`,
      detail: majorCapture.note
    });
  }

  // 4. Final decisive move
  if (frames.length > 1) {
    const fin = frames[frames.length - 1];
    if (!candidateMoments.some((m) => m.ply === fin.ply)) {
      candidateMoments.push({
        ply: fin.ply,
        kind: fin.quality === 'checkmate' ? 'checkmate' : 'final',
        label:
          fin.quality === 'checkmate'
            ? `#${fin.moveNum} ${fin.san} (Skakmat)`
            : `#${fin.moveNum} ${fin.san} (Akhir)`,
        detail: fin.note
      });
    }
  }

  const keyMoments = candidateMoments.sort((a, b) => a.ply - b.ply).slice(0, 4);

  // Build crisp Indonesian headline explaining WHY the winner won
  const winnerPlayer = finalGame.winner
    ? players.find((p) => p.color === finalGame.winner)
    : null;
  const loserPlayer = loserColor
    ? players.find((p) => p.color === loserColor)
    : null;

  let headline = '';
  if (frames.length <= 1) {
    headline = 'Pertandingan berakhir sebelum langkah dimulai.';
  } else if (winnerPlayer) {
    const winName = winnerPlayer.name || colorNameId(finalGame.winner);
    const loseName = loserPlayer?.name || colorNameId(loserColor);
    const reasonPhrase =
      finalGame.status === 'CHECKMATE'
        ? `lewat Skakmat di langkah ke-${lastFrame.moveNum}`
        : resigned
          ? `karena ${loseName} menyerah di langkah ke-${lastFrame.moveNum}`
          : finalGame.resultReason === 'TIMEOUT'
            ? `karena waktu ${loseName} habis di langkah ke-${lastFrame.moveNum}`
            : `di langkah ke-${lastFrame.moveNum}`;

    if (blunders[0]) {
      headline = `${winName} menang ${reasonPhrase}. Titik balik utama terjadi pada langkah #${blunders[0].moveNum} (${blunders[0].san}) saat ${loseName} melakukan blunder.`;
    } else if (strongMoves[0]) {
      headline = `${winName} menang ${reasonPhrase}, didorong langkah tajam #${strongMoves[0].moveNum} (${strongMoves[0].san}) yang mengunci keunggulan.`;
    } else {
      headline = `${winName} menang ${reasonPhrase} lewat permainan konsisten (${stats[finalGame.winner].captures} tangkapan, ${stats[finalGame.winner].checks} skak).`;
    }
  } else {
    headline = `Pertandingan berakhir Remis setelah ${Math.ceil(history.length / 2)} langkah (Putih: ${stats.w.captures} tangkapan, Hitam: ${stats.b.captures} tangkapan).`;
  }

  return {
    frames,
    stats,
    keyMoments,
    headline,
    totalPlies: frames.length - 1
  };
}
