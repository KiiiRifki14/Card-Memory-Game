import {
  generateLegalMoves,
  isInCheck,
  oppositeColor,
  posToSquare,
  simulateMoveOnBoard,
  squareToPos
} from './domain.js?v=37';

const PIECE_VALUES = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000
};

// Piece-Square Tables from White's perspective (row 0 = rank 8, row 7 = rank 1)
const PST_PAWN = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [50, 50, 50, 50, 50, 50, 50, 50],
  [10, 10, 20, 30, 30, 20, 10, 10],
  [5, 5, 10, 27, 27, 10, 5, 5],
  [0, 0, 0, 24, 24, 0, 0, 0],
  [5, -5, -10, 0, 0, -10, -5, 5],
  [5, 10, 10, -22, -22, 10, 10, 5],
  [0, 0, 0, 0, 0, 0, 0, 0]
];

const PST_KNIGHT = [
  [-50, -40, -30, -30, -30, -30, -40, -50],
  [-40, -20, 0, 0, 0, 0, -20, -40],
  [-30, 0, 10, 15, 15, 10, 0, -30],
  [-30, 5, 15, 20, 20, 15, 5, -30],
  [-30, 0, 15, 20, 20, 15, 0, -30],
  [-30, 5, 10, 15, 15, 10, 5, -30],
  [-40, -20, 0, 5, 5, 0, -20, -40],
  [-50, -40, -30, -30, -30, -30, -40, -50]
];

const PST_BISHOP = [
  [-20, -10, -10, -10, -10, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 5, 10, 10, 5, 0, -10],
  [-10, 5, 5, 10, 10, 5, 5, -10],
  [-10, 0, 10, 10, 10, 10, 0, -10],
  [-10, 10, 10, 10, 10, 10, 10, -10],
  [-10, 5, 0, 0, 0, 0, 5, -10],
  [-20, -10, -10, -10, -10, -10, -10, -20]
];

const PST_ROOK = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [5, 10, 10, 10, 10, 10, 10, 5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [-5, 0, 0, 0, 0, 0, 0, -5],
  [0, 0, 0, 5, 5, 0, 0, 0]
];

const PST_QUEEN = [
  [-20, -10, -10, -5, -5, -10, -10, -20],
  [-10, 0, 0, 0, 0, 0, 0, -10],
  [-10, 0, 5, 5, 5, 5, 0, -10],
  [-5, 0, 5, 5, 5, 5, 0, -5],
  [0, 0, 5, 5, 5, 5, 0, -5],
  [-10, 5, 5, 5, 5, 5, 0, -10],
  [-10, 0, 5, 0, 0, 0, 0, -10],
  [-20, -10, -10, -5, -5, -10, -10, -20]
];

const PST_KING_MID = [
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-30, -40, -40, -50, -50, -40, -40, -30],
  [-20, -30, -30, -40, -40, -30, -30, -20],
  [-10, -20, -20, -20, -20, -20, -20, -10],
  [20, 20, 0, 0, 0, 0, 20, 20],
  [20, 30, 10, 0, 0, 10, 30, 20]
];

const PST_KING_END = [
  [-50, -40, -30, -20, -20, -30, -40, -50],
  [-30, -20, -10, 0, 0, -10, -20, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -30, 0, 0, 0, 0, -30, -30],
  [-50, -30, -30, -30, -30, -30, -30, -50]
];

// Compact Opening Book keyed by move sequence (from-to)
const OPENING_BOOK = {
  '': ['e2e4', 'd2d4', 'c2c4', 'g1f3'],
  e2e4: ['e7e5', 'c7c5', 'e7e6', 'c7c6'],
  d2d4: ['d7d5', 'g8f6', 'e7e6'],
  'e2e4 e7e5': ['g1f3', 'f1c4'],
  'e2e4 e7e5 g1f3': ['b8c6', 'g8f6'],
  'e2e4 e7e5 g1f3 b8c6': ['f1c4', 'f1b5'],
  'e2e4 c7c5': ['g1f3', 'c2c3'],
  'e2e4 c7c5 g1f3': ['d7d6', 'b8c6'],
  'd2d4 d7d5': ['c2c4', 'g1f3'],
  'd2d4 d7d5 c2c4': ['e7e6', 'c7c6']
};

function isEndgame(board) {
  let nonKingMat = 0;
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (!p || p.type === 'k' || p.type === 'p') continue;
      nonKingMat += PIECE_VALUES[p.type];
    }
  }
  return nonKingMat <= 2600;
}

export function evaluateBoard(board) {
  const endgame = isEndgame(board);
  let score = 0;

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (!p) continue;
      const pstRow = p.color === 'w' ? r : 7 - r;
      let pst = 0;
      switch (p.type) {
        case 'p':
          pst = PST_PAWN[pstRow][c];
          break;
        case 'n':
          pst = PST_KNIGHT[pstRow][c];
          break;
        case 'b':
          pst = PST_BISHOP[pstRow][c];
          break;
        case 'r':
          pst = PST_ROOK[pstRow][c];
          break;
        case 'q':
          pst = PST_QUEEN[pstRow][c];
          break;
        case 'k':
          pst = (endgame ? PST_KING_END : PST_KING_MID)[pstRow][c];
          break;
        default:
          break;
      }
      const val = PIECE_VALUES[p.type] + pst;
      score += p.color === 'w' ? val : -val;
    }
  }

  return score;
}

function orderMoves(moves) {
  return [...moves].sort((a, b) => {
    const scoreOf = (m) => {
      let s = 0;
      if (m.promotion) s += 900 + PIECE_VALUES[m.promotion];
      if (m.captured) s += 10 * PIECE_VALUES[m.captured] - PIECE_VALUES[m.piece];
      if (m.isCastle) s += 60;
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

function quiescence(state, alpha, beta, maximizingWhite, qDepth, deadline) {
  const standPat = evaluateBoard(state.board);
  if (qDepth <= 0 || Date.now() >= deadline) return standPat;

  if (maximizingWhite) {
    if (standPat >= beta) return beta;
    let a = Math.max(alpha, standPat);
    const captures = orderMoves(generateLegalMoves(state, 'w').filter((m) => m.captured || m.promotion));
    for (const move of captures) {
      const score = quiescence(makeChildState(state, move), a, beta, false, qDepth - 1, deadline);
      if (score >= beta) return beta;
      if (score > a) a = score;
    }
    return a;
  }

  if (standPat <= alpha) return alpha;
  let b = Math.min(beta, standPat);
  const captures = orderMoves(generateLegalMoves(state, 'b').filter((m) => m.captured || m.promotion));
  for (const move of captures) {
    const score = quiescence(makeChildState(state, move), alpha, b, true, qDepth - 1, deadline);
    if (score <= alpha) return alpha;
    if (score < b) b = score;
  }
  return b;
}

function alphaBeta(state, depth, ply, alpha, beta, maximizingWhite, useQuiescence, deadline) {
  if (Date.now() >= deadline) {
    return evaluateBoard(state.board);
  }
  const legal = generateLegalMoves(state, state.turn);
  if (legal.length === 0) {
    if (isInCheck(state.board, state.turn)) {
      return state.turn === 'w' ? -100000 + ply : 100000 - ply;
    }
    return 0; // Stalemate
  }

  if (depth <= 0) {
    return useQuiescence
      ? quiescence(state, alpha, beta, maximizingWhite, 3, deadline)
      : evaluateBoard(state.board);
  }

  const ordered = orderMoves(legal);
  if (maximizingWhite) {
    let value = -Infinity;
    let a = alpha;
    for (const move of ordered) {
      const childScore = alphaBeta(
        makeChildState(state, move),
        depth - 1,
        ply + 1,
        a,
        beta,
        false,
        useQuiescence,
        deadline
      );
      if (childScore > value) value = childScore;
      if (value > a) a = value;
      if (a >= beta) break;
    }
    return value;
  }

  let value = Infinity;
  let b = beta;
  for (const move of ordered) {
    const childScore = alphaBeta(
      makeChildState(state, move),
      depth - 1,
      ply + 1,
      alpha,
      b,
      true,
      useQuiescence,
      deadline
    );
    if (childScore < value) value = childScore;
    if (value < b) b = value;
    if (alpha >= b) break;
  }
  return value;
}

function tryOpeningBook(state, legal, rng) {
  const history = state.moveHistory || [];
  if (history.length > 4) return null;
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

export function chooseChessBotMove(state, difficulty = 'MEDIUM', options = {}) {
  const legal = generateLegalMoves(state, state.turn);
  if (legal.length === 0) return null;
  if (legal.length === 1) return { move: legal[0], evalCp: 0 };

  const rng = typeof options.rng === 'function' ? options.rng : Math.random;
  const timeBudgetMs = Number(options.timeBudgetMs) || 1400;
  const deadline = Date.now() + timeBudgetMs;

  if (difficulty === 'HARD' || difficulty === 'MASTER') {
    const bookMove = tryOpeningBook(state, legal, rng);
    if (bookMove) return { move: bookMove, evalCp: 0 };
  }

  const configMap = {
    EASY: { depth: 1, quiescence: false, jitter: 0, topKRandom: true },
    MEDIUM: { depth: 2, quiescence: false, jitter: 15, topKRandom: false },
    HARD: { depth: 3, quiescence: true, jitter: 0, topKRandom: false },
    MASTER: { depth: 4, quiescence: true, jitter: 0, topKRandom: false }
  };
  const cfg = configMap[difficulty] || configMap.MEDIUM;
  const maximizingWhite = state.turn === 'w';
  const ordered = orderMoves(legal);

  const scored = [];
  try {
    for (const move of ordered) {
      if (Date.now() >= deadline && scored.length > 0) break;
      const rawScore = alphaBeta(
        makeChildState(state, move),
        cfg.depth - 1,
        1,
        -Infinity,
        Infinity,
        !maximizingWhite,
        cfg.quiescence,
        deadline
      );
      const jitter = cfg.jitter ? (rng() * 2 - 1) * cfg.jitter : 0;
      scored.push({ move, score: rawScore + jitter });
    }
  } catch {
    return { move: legal[0], evalCp: 0 };
  }

  if (scored.length === 0) {
    return { move: legal[0], evalCp: 0 };
  }

  scored.sort((a, b) => (maximizingWhite ? b.score - a.score : a.score - b.score));

  if (cfg.topKRandom && rng() < 0.3) {
    const pool = scored.slice(0, Math.min(4, scored.length));
    const chosen = pool[Math.floor(rng() * pool.length)];
    return { move: chosen.move, evalCp: Math.round(chosen.score) };
  }

  return { move: scored[0].move, evalCp: Math.round(scored[0].score) };
}
