import {
  generateLegalMoves,
  isInCheck,
  oppositeColor,
  posToSquare,
  simulateMoveOnBoard,
  squareToPos
} from './domain.js?v=39';

const PIECE_VALUES = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000
};

const MATE_SCORE = 100000;
const MATE_THRESHOLD = 90000;

// Piece-Square Tables from White's perspective (row 0 = rank 8, row 7 = rank 1)
const PST_PAWN = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [55, 55, 55, 55, 55, 55, 55, 55],
  [12, 12, 22, 32, 32, 22, 12, 12],
  [6, 6, 12, 28, 28, 12, 6, 6],
  [0, 0, 4, 25, 25, 4, 0, 0],
  [5, -4, -8, 2, 2, -8, -4, 5],
  [5, 10, 10, -22, -22, 10, 10, 5],
  [0, 0, 0, 0, 0, 0, 0, 0]
];

const PST_KNIGHT = [
  [-50, -40, -30, -30, -30, -30, -40, -50],
  [-40, -20, 0, 0, 0, 0, -20, -40],
  [-30, 0, 12, 16, 16, 12, 0, -30],
  [-30, 6, 16, 22, 22, 16, 6, -30],
  [-30, 2, 16, 22, 22, 16, 2, -30],
  [-30, 5, 12, 15, 15, 12, 5, -30],
  [-40, -20, 0, 5, 5, 0, -20, -40],
  [-50, -40, -30, -30, -30, -30, -40, -50]
];

const PST_BISHOP = [
  [-20, -10, -10, -10, -10, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 6, 12, 12, 6, 0, -10],
  [-10, 6, 6, 12, 12, 6, 6, -10],
  [-10, 0, 10, 12, 12, 10, 0, -10],
  [-10, 10, 10, 10, 10, 10, 10, -10],
  [-10, 6, 0, 0, 0, 0, 6, -10],
  [-20, -10, -10, -10, -10, -10, -10, -20]
];

const PST_ROOK = [
  [0, 0, 0, 2, 2, 0, 0, 0],
  [8, 14, 14, 14, 14, 14, 14, 8],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [0, 0, 2, 8, 8, 2, 0, 0]
];

const PST_QUEEN = [
  [-20, -10, -10, -5, -5, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 6, 6, 6, 6, 0, -10],
  [-5, 0, 6, 6, 6, 6, 0, -5],
  [0, 0, 6, 6, 6, 6, 0, -5],
  [-10, 5, 6, 6, 6, 6, 0, -10],
  [-10, 0, 4, 0, 0, 0, 0, -10],
  [-20, -10, -10, -5, -5, -10, -10, -20]
];

const PST_KING_MID = [
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-20, -30, -30, -40, -40, -30, -30, -20],
  [-10, -20, -20, -20, -20, -20, -20, -10],
  [20, 22, 0, 0, 0, 0, 22, 20],
  [20, 32, 12, 0, 0, 12, 32, 20]
];

const PST_KING_END = [
  [-50, -35, -25, -20, -20, -25, -35, -50],
  [-30, -15, -5, 0, 0, -5, -15, -30],
  [-25, -5, 20, 30, 30, 20, -5, -25],
  [-25, -5, 30, 42, 42, 30, -5, -25],
  [-25, -5, 30, 42, 42, 30, -5, -25],
  [-25, -5, 20, 30, 30, 20, -5, -25],
  [-30, -20, 0, 5, 5, 0, -20, -30],
  [-50, -35, -25, -20, -20, -25, -35, -50]
];

const PASSED_PAWN_BONUS = [0, 16, 26, 46, 78, 122, 185, 0];

// Opening Book keyed by UCI move sequence (up to 6 plies)
const OPENING_BOOK = {
  '': ['e2e4', 'd2d4', 'c2c4', 'g1f3'],
  e2e4: ['e7e5', 'c7c5', 'e7e6', 'c7c6'],
  d2d4: ['d7d5', 'g8f6', 'e7e6'],
  c2c4: ['e7e5', 'g8f6', 'c7c5'],
  g1f3: ['d7d5', 'g8f6', 'c7c5'],
  'e2e4 e7e5': ['g1f3', 'f1c4', 'b1c3'],
  'e2e4 e7e5 g1f3': ['b8c6', 'g8f6'],
  'e2e4 e7e5 g1f3 b8c6': ['f1b5', 'f1c4', 'd2d4'],
  'e2e4 e7e5 g1f3 b8c6 f1c4': ['f8c5', 'g8f6'],
  'e2e4 e7e5 g1f3 b8c6 f1b5': ['a7a6', 'g8f6'],
  'e2e4 c7c5': ['g1f3', 'b1c3'],
  'e2e4 c7c5 g1f3': ['d7d6', 'b8c6', 'e7e6'],
  'e2e4 c7c5 g1f3 d7d6': ['d2d4', 'f1b5'],
  'e2e4 c7c5 g1f3 b8c6': ['d2d4', 'f1b5'],
  'e2e4 e7e6': ['d2d4'],
  'e2e4 e7e6 d2d4': ['d7d5'],
  'e2e4 c7c6': ['d2d4'],
  'e2e4 c7c6 d2d4': ['d7d5'],
  'd2d4 d7d5': ['c2c4', 'g1f3', 'c1f4'],
  'd2d4 d7d5 c2c4': ['e7e6', 'c7c6'],
  'd2d4 d7d5 c2c4 e7e6': ['b1c3', 'g1f3'],
  'd2d4 g8f6': ['c2c4', 'g1f3', 'c1f4'],
  'd2d4 g8f6 c2c4': ['e7e6', 'g7g6']
};

function getPstValue(type, color, r, c, endgame) {
  const pstRow = color === 'w' ? r : 7 - r;
  switch (type) {
    case 'p':
      return PST_PAWN[pstRow][c];
    case 'n':
      return PST_KNIGHT[pstRow][c];
    case 'b':
      return PST_BISHOP[pstRow][c];
    case 'r':
      return PST_ROOK[pstRow][c];
    case 'q':
      return PST_QUEEN[pstRow][c];
    case 'k':
      return (endgame ? PST_KING_END : PST_KING_MID)[pstRow][c];
    default:
      return 0;
  }
}

export function evaluateBoard(board) {
  let wNonKingMat = 0;
  let bNonKingMat = 0;
  let wBishops = 0;
  let bBishops = 0;
  let wKing = null;
  let bKing = null;

  const wPawnFiles = [0, 0, 0, 0, 0, 0, 0, 0];
  const bPawnFiles = [0, 0, 0, 0, 0, 0, 0, 0];
  const wPawns = [];
  const bPawns = [];
  const wRooks = [];
  const bRooks = [];

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (!p) continue;
      if (p.type === 'k') {
        if (p.color === 'w') wKing = { r, c };
        else bKing = { r, c };
      } else {
        const val = PIECE_VALUES[p.type];
        if (p.color === 'w') {
          if (p.type !== 'p') wNonKingMat += val;
          if (p.type === 'b') wBishops += 1;
          else if (p.type === 'p') {
            wPawnFiles[c] += 1;
            wPawns.push({ r, c });
          } else if (p.type === 'r') {
            wRooks.push({ r, c });
          }
        } else {
          if (p.type !== 'p') bNonKingMat += val;
          if (p.type === 'b') bBishops += 1;
          else if (p.type === 'p') {
            bPawnFiles[c] += 1;
            bPawns.push({ r, c });
          } else if (p.type === 'r') {
            bRooks.push({ r, c });
          }
        }
      }
    }
  }

  const endgame = wNonKingMat + bNonKingMat <= 2600;
  let score = 0;

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (!p) continue;
      const val = PIECE_VALUES[p.type] + getPstValue(p.type, p.color, r, c, endgame);
      score += p.color === 'w' ? val : -val;
    }
  }

  // Bishop pair bonus
  if (wBishops >= 2) score += 32;
  if (bBishops >= 2) score -= 32;

  // Pawn structure: doubled, isolated, and passed pawns
  for (let c = 0; c < 8; c += 1) {
    if (wPawnFiles[c] > 1) score -= (wPawnFiles[c] - 1) * 14;
    if (bPawnFiles[c] > 1) score += (bPawnFiles[c] - 1) * 14;

    if (wPawnFiles[c] > 0) {
      const left = c > 0 ? wPawnFiles[c - 1] : 0;
      const right = c < 7 ? wPawnFiles[c + 1] : 0;
      if (left === 0 && right === 0) score -= 12 * wPawnFiles[c];
    }
    if (bPawnFiles[c] > 0) {
      const left = c > 0 ? bPawnFiles[c - 1] : 0;
      const right = c < 7 ? bPawnFiles[c + 1] : 0;
      if (left === 0 && right === 0) score += 12 * bPawnFiles[c];
    }
  }

  for (let i = 0; i < wPawns.length; i += 1) {
    const wp = wPawns[i];
    let blocked = false;
    for (let j = 0; j < bPawns.length; j += 1) {
      const bp = bPawns[j];
      if (bp.r < wp.r && Math.abs(bp.c - wp.c) <= 1) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      const rankFromStart = 7 - wp.r;
      const bonus = PASSED_PAWN_BONUS[rankFromStart] || 0;
      score += endgame ? bonus : Math.round(bonus * 0.55);
    }
  }

  for (let i = 0; i < bPawns.length; i += 1) {
    const bp = bPawns[i];
    let blocked = false;
    for (let j = 0; j < wPawns.length; j += 1) {
      const wp = wPawns[j];
      if (wp.r > bp.r && Math.abs(wp.c - bp.c) <= 1) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      const rankFromStart = bp.r;
      const bonus = PASSED_PAWN_BONUS[rankFromStart] || 0;
      score -= endgame ? bonus : Math.round(bonus * 0.55);
    }
  }

  // Rooks on open / semi-open files
  for (let i = 0; i < wRooks.length; i += 1) {
    const f = wRooks[i].c;
    if (wPawnFiles[f] === 0) {
      score += bPawnFiles[f] === 0 ? 22 : 11;
    }
  }
  for (let i = 0; i < bRooks.length; i += 1) {
    const f = bRooks[i].c;
    if (bPawnFiles[f] === 0) {
      score -= wPawnFiles[f] === 0 ? 22 : 11;
    }
  }

  // Middlegame King Pawn Shield
  if (!endgame && wKing && wKing.r >= 6) {
    for (let dc = -1; dc <= 1; dc += 1) {
      const fc = wKing.c + dc;
      if (fc >= 0 && fc < 8) {
        const shield = board[wKing.r - 1]?.[fc];
        if (shield && shield.color === 'w' && shield.type === 'p') score += 12;
      }
    }
  }
  if (!endgame && bKing && bKing.r <= 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      const fc = bKing.c + dc;
      if (fc >= 0 && fc < 8) {
        const shield = board[bKing.r + 1]?.[fc];
        if (shield && shield.color === 'b' && shield.type === 'p') score -= 12;
      }
    }
  }

  // Endgame mop-up evaluation: push enemy King to edge & bring own King closer when up material
  if (endgame && wKing && bKing) {
    const matDiff = (wNonKingMat + wPawns.length * 100) - (bNonKingMat + bPawns.length * 100);
    const kingDist = Math.abs(wKing.r - bKing.r) + Math.abs(wKing.c - bKing.c);
    if (matDiff >= 250) {
      const edgeDist = Math.max(3 - bKing.r, bKing.r - 4) + Math.max(3 - bKing.c, bKing.c - 4);
      score += edgeDist * 14 + (14 - kingDist) * 7;
    } else if (matDiff <= -250) {
      const edgeDist = Math.max(3 - wKing.r, wKing.r - 4) + Math.max(3 - wKing.c, wKing.c - 4);
      score -= edgeDist * 14 + (14 - kingDist) * 7;
    }
  }

  return score;
}

function moveKey(m) {
  if (!m) return '';
  return `${m.from.row}${m.from.col}${m.to.row}${m.to.col}${m.promotion || ''}`;
}

function positionHash(state) {
  const b = state.board;
  let s = '';
  for (let r = 0; r < 8; r += 1) {
    const row = b[r];
    for (let c = 0; c < 8; c += 1) {
      const p = row[c];
      if (!p) {
        s += '.';
      } else {
        s += p.color === 'w' ? p.type.toUpperCase() : p.type;
      }
    }
  }
  const cr = state.castlingRights;
  s += state.turn;
  if (cr) {
    if (cr.wK) s += 'K';
    if (cr.wQ) s += 'Q';
    if (cr.bK) s += 'k';
    if (cr.bQ) s += 'q';
  }
  if (state.enPassantTarget) {
    s += `${state.enPassantTarget.row}${state.enPassantTarget.col}`;
  }
  return s;
}

function orderMoves(moves, pvMoveKey = '', killers = null) {
  const k0 = killers?.[0] || '';
  const k1 = killers?.[1] || '';

  return [...moves].sort((a, b) => {
    const scoreOf = (m) => {
      const mk = moveKey(m);
      if (pvMoveKey && mk === pvMoveKey) return 2_000_000;
      let s = 0;
      if (m.promotion) s += 900_000 + PIECE_VALUES[m.promotion];
      if (m.captured || m.isEnPassant) {
        const victim = PIECE_VALUES[m.captured || 'p'];
        const attacker = PIECE_VALUES[m.piece];
        s += 100_000 + victim * 10 - attacker;
      } else if (mk === k0) {
        s += 60_000;
      } else if (mk === k1) {
        s += 50_000;
      }
      if (m.isCastle) s += 15_000;
      // Subtle PST delta for quiet move ordering
      s +=
        getPstValue(m.piece, m.color, m.to.row, m.to.col, false) -
        getPstValue(m.piece, m.color, m.from.row, m.from.col, false);
      return s;
    };
    return scoreOf(b) - scoreOf(a);
  });
}

function makeChildState(state, move) {
  const nextBoard = simulateMoveOnBoard(state.board, move);
  const nextRights = { ...state.castlingRights };
  if (move.piece === 'k') {
    if (move.color === 'w') {
      nextRights.wK = false;
      nextRights.wQ = false;
    } else {
      nextRights.bK = false;
      nextRights.bQ = false;
    }
  }
  if (move.piece === 'r') {
    if (move.color === 'w' && move.from.row === 7 && move.from.col === 7) nextRights.wK = false;
    if (move.color === 'w' && move.from.row === 7 && move.from.col === 0) nextRights.wQ = false;
    if (move.color === 'b' && move.from.row === 0 && move.from.col === 7) nextRights.bK = false;
    if (move.color === 'b' && move.from.row === 0 && move.from.col === 0) nextRights.bQ = false;
  }
  // Revoke enemy castling rights if a rook is captured on its home square
  if (move.to.row === 7 && move.to.col === 7) nextRights.wK = false;
  if (move.to.row === 7 && move.to.col === 0) nextRights.wQ = false;
  if (move.to.row === 0 && move.to.col === 7) nextRights.bK = false;
  if (move.to.row === 0 && move.to.col === 0) nextRights.bQ = false;

  let nextEp = null;
  if (move.piece === 'p' && Math.abs(move.to.row - move.from.row) === 2) {
    nextEp = { row: (move.from.row + move.to.row) / 2, col: move.from.col };
  }
  return {
    board: nextBoard,
    turn: oppositeColor(state.turn),
    castlingRights: nextRights,
    enPassantTarget: nextEp
  };
}

function checkDeadline(ctx) {
  ctx.nodes += 1;
  if (ctx.nodes >= ctx.maxNodes || ((ctx.nodes & 31) === 0 && Date.now() >= ctx.deadline)) {
    ctx.aborted = true;
  }
  return ctx.aborted;
}

function quiescence(state, alpha, beta, maximizingWhite, ply, qDepth, ctx) {
  if (checkDeadline(ctx)) return 0;

  const inCheck = isInCheck(state.board, state.turn);
  if (qDepth <= 0 && !inCheck) {
    return evaluateBoard(state.board);
  }

  let a = alpha;
  let b = beta;

  if (!inCheck) {
    const standPat = evaluateBoard(state.board);
    if (maximizingWhite) {
      if (standPat >= b) return b;
      if (standPat > a) a = standPat;
    } else {
      if (standPat <= a) return a;
      if (standPat < b) b = standPat;
    }
  }

  const legal = generateLegalMoves(state, state.turn);
  if (legal.length === 0) {
    if (inCheck) {
      return state.turn === 'w' ? -MATE_SCORE + ply : MATE_SCORE - ply;
    }
    return 0;
  }

  // When in check, search all evasions (if qDepth allows); otherwise only captures & promotions
  const candidates = inCheck
    ? qDepth <= -2
      ? []
      : orderMoves(legal)
    : orderMoves(legal.filter((m) => m.captured || m.isEnPassant || m.promotion));

  if (candidates.length === 0) {
    return evaluateBoard(state.board);
  }

  if (maximizingWhite) {
    let best = inCheck ? -Infinity : a;
    for (let i = 0; i < candidates.length; i += 1) {
      const move = candidates[i];
      const score = quiescence(makeChildState(state, move), a, b, false, ply + 1, qDepth - 1, ctx);
      if (ctx.aborted) return 0;
      if (score > best) best = score;
      if (best > a) a = best;
      if (a >= b) return b;
    }
    return best;
  }

  let best = inCheck ? Infinity : b;
  for (let i = 0; i < candidates.length; i += 1) {
    const move = candidates[i];
    const score = quiescence(makeChildState(state, move), a, b, true, ply + 1, qDepth - 1, ctx);
    if (ctx.aborted) return 0;
    if (score < best) best = score;
    if (best < b) b = best;
    if (a >= b) return a;
  }
  return best;
}

function recordKiller(ctx, ply, mk) {
  let slot = ctx.killers[ply];
  if (!slot) {
    slot = ['', ''];
    ctx.killers[ply] = slot;
  }
  if (slot[0] !== mk) {
    slot[1] = slot[0];
    slot[0] = mk;
  }
}

function alphaBeta(state, depth, ply, alpha, beta, maximizingWhite, ctx) {
  if (checkDeadline(ctx)) return 0;

  const hash = positionHash(state);

  // Repetition detection inside search path or historical positions
  if (ply > 0 && (ctx.pathCounts.get(hash) || 0) >= 1) {
    return 0;
  }

  const origAlpha = alpha;
  const origBeta = beta;
  let ttMoveKey = '';

  const ttEntry = ctx.tt.get(hash);
  if (ttEntry) {
    ttMoveKey = ttEntry.bestMoveKey || '';
    if (ttEntry.depth >= depth) {
      if (ttEntry.flag === 'EXACT') return ttEntry.score;
      if (ttEntry.flag === 'LOWER' && ttEntry.score > alpha) alpha = ttEntry.score;
      else if (ttEntry.flag === 'UPPER' && ttEntry.score < beta) beta = ttEntry.score;
      if (alpha >= beta) return ttEntry.score;
    }
  }

  const inCheck = isInCheck(state.board, state.turn);
  // Check extension (limited to avoid explosion)
  let nextDepth = depth;
  if (inCheck && ctx.useCheckExt && ply < 10 && nextDepth === 0) {
    nextDepth = 1;
  }

  // Evaluate leaf BEFORE calling generateLegalMoves (avoids double movegen in quiescence & massive speedup!)
  if (nextDepth <= 0) {
    if (ctx.useQuiescence) {
      return quiescence(state, alpha, beta, maximizingWhite, ply, ctx.qDepth, ctx);
    }
    if (inCheck) {
      const evasions = generateLegalMoves(state, state.turn);
      if (evasions.length === 0) {
        return state.turn === 'w' ? -MATE_SCORE + ply : MATE_SCORE - ply;
      }
    }
    return evaluateBoard(state.board);
  }

  const legal = generateLegalMoves(state, state.turn);
  if (legal.length === 0) {
    if (inCheck) {
      return state.turn === 'w' ? -MATE_SCORE + ply : MATE_SCORE - ply;
    }
    return 0; // Stalemate
  }

  const ordered = orderMoves(legal, ttMoveKey, ctx.killers[ply]);
  ctx.pathCounts.set(hash, (ctx.pathCounts.get(hash) || 0) + 1);

  let bestScore = maximizingWhite ? -Infinity : Infinity;
  let bestMoveKey = '';

  if (maximizingWhite) {
    let a = alpha;
    for (let i = 0; i < ordered.length; i += 1) {
      const move = ordered[i];
      const childScore = alphaBeta(
        makeChildState(state, move),
        nextDepth - 1,
        ply + 1,
        a,
        beta,
        false,
        ctx
      );
      if (ctx.aborted) {
        ctx.pathCounts.set(hash, ctx.pathCounts.get(hash) - 1);
        return 0;
      }
      if (childScore > bestScore) {
        bestScore = childScore;
        bestMoveKey = moveKey(move);
      }
      if (bestScore > a) a = bestScore;
      if (a >= beta) {
        if (!move.captured && !move.promotion) recordKiller(ctx, ply, moveKey(move));
        break;
      }
    }
  } else {
    let b = beta;
    for (let i = 0; i < ordered.length; i += 1) {
      const move = ordered[i];
      const childScore = alphaBeta(
        makeChildState(state, move),
        nextDepth - 1,
        ply + 1,
        alpha,
        b,
        true,
        ctx
      );
      if (ctx.aborted) {
        ctx.pathCounts.set(hash, ctx.pathCounts.get(hash) - 1);
        return 0;
      }
      if (childScore < bestScore) {
        bestScore = childScore;
        bestMoveKey = moveKey(move);
      }
      if (bestScore < b) b = bestScore;
      if (alpha >= b) {
        if (!move.captured && !move.promotion) recordKiller(ctx, ply, moveKey(move));
        break;
      }
    }
  }

  ctx.pathCounts.set(hash, ctx.pathCounts.get(hash) - 1);

  if (ctx.tt.size < 60000 && Math.abs(bestScore) < MATE_THRESHOLD) {
    let flag = 'EXACT';
    if (bestScore <= origAlpha) flag = 'UPPER';
    else if (bestScore >= origBeta) flag = 'LOWER';
    ctx.tt.set(hash, { depth: nextDepth, score: bestScore, flag, bestMoveKey });
  }

  return bestScore;
}

function tryOpeningBook(state, legal, rng) {
  const history = state.moveHistory || [];
  if (history.length > 6) return null;
  if (history.length === 0) {
    if (!state.fen || !state.fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')) {
      return null;
    }
  } else if (state.fullMoveNumber && state.fullMoveNumber !== Math.floor(history.length / 2) + 1) {
    return null;
  }
  const key = history.map((m) => `${posToSquare(m.from)}${posToSquare(m.to)}`).join(' ');
  const options = OPENING_BOOK[key];
  if (!options || options.length === 0) return null;
  const pick = options[Math.floor(rng() * options.length)];
  const from = squareToPos(pick.slice(0, 2));
  const to = squareToPos(pick.slice(2, 4));
  if (!from || !to) return null;
  return (
    legal.find((m) => m.from.row === from.row && m.from.col === from.col && m.to.row === to.row && m.to.col === to.col) ||
    null
  );
}

function buildInitialPathCounts(state) {
  const map = new Map();
  // Seed root position so repeating it in the search tree is recognized as repetition
  const rootHash = positionHash(state);
  map.set(rootHash, 1);
  // If undoStack snapshots are present (local games), seed previously visited positions too
  if (Array.isArray(state.undoStack)) {
    for (let i = Math.max(0, state.undoStack.length - 12); i < state.undoStack.length; i += 1) {
      const snap = state.undoStack[i];
      if (snap?.board) {
        const h = positionHash(snap);
        map.set(h, (map.get(h) || 0) + 1);
      }
    }
  }
  return map;
}

export function chooseChessBotMove(state, difficulty = 'MEDIUM', options = {}) {
  const legal = generateLegalMoves(state, state.turn);
  if (legal.length === 0) return null;
  const review = options.review === true;
  if (!review && legal.length === 1) return { move: legal[0], evalCp: 0 };

  const rng = typeof options.rng === 'function' ? options.rng : Math.random;

  const configMap = {
    EASY: {
      maxDepth: 1,
      quiescence: false,
      qDepth: 0,
      checkExt: false,
      useBook: false,
      jitter: 140,
      topKChance: 0.35,
      topKSize: 4,
      defaultBudgetMs: 350
    },
    MEDIUM: {
      maxDepth: 2,
      quiescence: false,
      qDepth: 0,
      checkExt: false,
      useBook: false,
      jitter: 40,
      topKChance: 0.12,
      topKSize: 3,
      defaultBudgetMs: 600
    },
    HARD: {
      maxDepth: 3,
      quiescence: true,
      qDepth: 4,
      checkExt: false,
      useBook: true,
      jitter: 0,
      topKChance: 0,
      topKSize: 1,
      defaultBudgetMs: 1100
    },
    MASTER: {
      maxDepth: 5,
      quiescence: true,
      qDepth: 6,
      checkExt: true,
      useBook: true,
      jitter: 0,
      topKChance: 0,
      topKSize: 1,
      defaultBudgetMs: 1800
    }
  };

  const cfg = review ? { ...configMap.MEDIUM, jitter: 0, topKChance: 0 } : configMap[difficulty] || configMap.MEDIUM;
  const timeBudgetMs = Number(options.timeBudgetMs) || cfg.defaultBudgetMs;
  const deadline = Date.now() + timeBudgetMs;

  if (cfg.useBook) {
    const bookMove = tryOpeningBook(state, legal, rng);
    if (bookMove) return { move: bookMove, evalCp: 0 };
  }

  const maximizingWhite = state.turn === 'w';
  const ctx = {
    deadline,
    maxNodes: options.maxNodes ?? Infinity,
    aborted: false,
    nodes: 0,
    useQuiescence: cfg.quiescence,
    qDepth: cfg.qDepth,
    useCheckExt: cfg.checkExt,
    tt: new Map(),
    killers: [],
    pathCounts: buildInitialPathCounts(state)
  };

  let bestCompletedScored = null;
  let bestCompletedMove = null;
  let bestCompletedScore = 0;
  let pvMoveKey = '';

  try {
    // Iterative deepening: guarantees we ALWAYS return a 100% completed depth's move,
    // never a corrupted mid-timeout evaluation!
    for (let depth = 1; depth <= cfg.maxDepth; depth += 1) {
      const ordered = orderMoves(legal, pvMoveKey, ctx.killers[0]);
      const depthScored = [];
      let alpha = -Infinity;
      let beta = Infinity;
      let depthBestMove = null;
      let depthBestScore = maximizingWhite ? -Infinity : Infinity;

      for (let i = 0; i < ordered.length; i += 1) {
        const move = ordered[i];
        const child = makeChildState(state, move);
        // For EASY/MEDIUM with jitter/topK, search full window so we get accurate rankings for top-K.
        // For HARD/MASTER, use full root alpha-beta pruning for maximum depth & speed!
        const useRootWindow = !review && cfg.topKChance === 0 && cfg.jitter === 0;
        const score = alphaBeta(
          child,
          depth - 1,
          1,
          useRootWindow ? alpha : -Infinity,
          useRootWindow ? beta : Infinity,
          !maximizingWhite,
          ctx
        );
        if (ctx.aborted) break;

        depthScored.push({ move, score });

        if (maximizingWhite) {
          if (score > depthBestScore) {
            depthBestScore = score;
            depthBestMove = move;
          }
          if (score > alpha) alpha = score;
        } else {
          if (score < depthBestScore) {
            depthBestScore = score;
            depthBestMove = move;
          }
          if (score < beta) beta = score;
        }
      }

      if (ctx.aborted) {
        // Discard incomplete iteration so we never pick a corrupted partial search!
        break;
      }

      depthScored.sort((a, b) => (maximizingWhite ? b.score - a.score : a.score - b.score));
      bestCompletedScored = depthScored;
      if (depthBestMove) {
        bestCompletedMove = depthBestMove;
        bestCompletedScore = depthBestScore;
        pvMoveKey = moveKey(depthBestMove);
      }

      // If we already found a forced checkmate, stop searching deeper immediately
      if (Math.abs(depthBestScore) >= MATE_THRESHOLD) {
        break;
      }

      // Don't start a deeper iteration if less than 25% of budget remains (after depth >= 2)
      if (depth >= 2 && Date.now() >= deadline - timeBudgetMs * 0.25) {
        break;
      }
    }
  } catch {
    // Fallback to completed depth or first ordered move
  }

  if (!bestCompletedScored || bestCompletedScored.length === 0) {
    const fallback = orderMoves(legal)[0];
    return { move: fallback, evalCp: 0 };
  }

  if (review) return bestCompletedScored;

  if (cfg.jitter === 0 && cfg.topKChance === 0 && bestCompletedMove) {
    return { move: bestCompletedMove, evalCp: Math.round(bestCompletedScore) };
  }

  if (difficulty === 'MEDIUM' && Math.abs(bestCompletedScore) >= MATE_THRESHOLD) {
    return { move: bestCompletedMove, evalCp: bestCompletedScore };
  }

  // Apply controlled skill jitter for lower tiers while keeping forced mates sharp
  let ranked = bestCompletedScored;
  if (cfg.jitter > 0) {
    ranked = bestCompletedScored
      .map((item) => ({
        move: item.move,
        score:
          Math.abs(item.score) >= MATE_THRESHOLD
            ? item.score
            : item.score + (rng() * 2 - 1) * cfg.jitter
      }))
      .sort((a, b) => (maximizingWhite ? b.score - a.score : a.score - b.score));
  }

  if (cfg.topKChance > 0 && rng() < cfg.topKChance) {
    const pool = ranked.slice(0, cfg.topKSize).filter(item =>
      difficulty !== 'MEDIUM' || Math.abs(ranked[0].score - item.score) <= 60
    );
    const chosen = pool[Math.floor(rng() * pool.length)];
    return { move: chosen.move, evalCp: Math.round(chosen.score) };
  }

  return { move: ranked[0].move, evalCp: Math.round(ranked[0].score) };
}
