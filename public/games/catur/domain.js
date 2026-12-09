export const CATUR_GAME_ID = 'catur';
export const RULES_VERSION = '2.0.0';
export const ENGINE_VERSION = '1.0.0';
export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
export const PROMOTION_PIECES = ['q', 'r', 'b', 'n'];

export const TIME_PRESETS = Object.freeze({
  off: { id: 'off', label: 'Santai (Tanpa Jam)', enabled: false, baseMs: 0, incrementMs: 0 },
  '1+0': { id: '1+0', label: 'Bullet 1+0', enabled: true, baseMs: 60_000, incrementMs: 0 },
  '2+1': { id: '2+1', label: 'Bullet 2+1', enabled: true, baseMs: 120_000, incrementMs: 1_000 },
  '3+0': { id: '3+0', label: 'Blitz 3+0', enabled: true, baseMs: 180_000, incrementMs: 0 },
  '3+2': { id: '3+2', label: 'Blitz 3+2', enabled: true, baseMs: 180_000, incrementMs: 2_000 },
  '5+0': { id: '5+0', label: 'Blitz 5+0', enabled: true, baseMs: 300_000, incrementMs: 0 },
  '5+3': { id: '5+3', label: 'Blitz 5+3', enabled: true, baseMs: 300_000, incrementMs: 3_000 },
  '10+0': { id: '10+0', label: 'Rapid 10+0', enabled: true, baseMs: 600_000, incrementMs: 0 },
  '10+5': { id: '10+5', label: 'Rapid 10+5', enabled: true, baseMs: 600_000, incrementMs: 5_000 },
  '15+10': { id: '15+10', label: 'Rapid 15+10', enabled: true, baseMs: 900_000, incrementMs: 10_000 },
  armageddon: { id: 'armageddon', label: 'Armageddon', enabled: true, baseMs: 300_000, blackBaseMs: 240_000, incrementMs: 0 }
});

export class ChessDomainError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'ChessDomainError';
    this.code = code;
    this.status = status;
  }
}

export function oppositeColor(color) {
  return color === 'w' ? 'b' : 'w';
}

export function inBounds(row, col) {
  return row >= 0 && row < 8 && col >= 0 && col < 8;
}

export function posToSquare(pos) {
  if (!pos || !inBounds(pos.row, pos.col)) return '-';
  return `${FILES[pos.col]}${8 - pos.row}`;
}

export function squareToPos(sq) {
  if (typeof sq !== 'string' || sq.length !== 2) return null;
  const col = FILES.indexOf(sq[0].toLowerCase());
  const rank = Number(sq[1]);
  if (col < 0 || !Number.isInteger(rank) || rank < 1 || rank > 8) return null;
  return { row: 8 - rank, col };
}

export function cloneBoard(board) {
  return board.map((row) => row.map((cell) => (cell ? { color: cell.color, type: cell.type } : null)));
}

export function parseFen(fen = INITIAL_FEN) {
  if (typeof fen !== 'string') {
    throw new ChessDomainError('CONFIG_INVALID', 'Format FEN tidak valid.');
  }
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) {
    throw new ChessDomainError('CONFIG_INVALID', 'FEN harus memiliki minimal 4 bagian.');
  }

  const [placement, turnPart, castlingPart, epPart, halfPart = '0', fullPart = '1'] = parts;
  const rows = placement.split('/');
  if (rows.length !== 8) {
    throw new ChessDomainError('CONFIG_INVALID', 'FEN harus terdiri dari 8 baris.');
  }

  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let r = 0; r < 8; r += 1) {
    let c = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') {
        c += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        if (!['p', 'r', 'n', 'b', 'q', 'k'].includes(lower)) {
          throw new ChessDomainError('CONFIG_INVALID', `Simbol bidak FEN tidak dikenal: ${ch}`);
        }
        if (c >= 8) {
          throw new ChessDomainError('CONFIG_INVALID', 'Kolom FEN melebihi 8 petak.');
        }
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        board[r][c] = { color, type: lower };
        c += 1;
      }
    }
    if (c !== 8) {
      throw new ChessDomainError('CONFIG_INVALID', `Baris FEN ${r + 1} tidak berjumlah 8 petak.`);
    }
  }

  if (turnPart !== 'w' && turnPart !== 'b') {
    throw new ChessDomainError('CONFIG_INVALID', 'Giliran FEN harus w atau b.');
  }

  const castlingRights = {
    wK: castlingPart.includes('K'),
    wQ: castlingPart.includes('Q'),
    bK: castlingPart.includes('k'),
    bQ: castlingPart.includes('q')
  };

  const enPassantTarget = epPart === '-' ? null : squareToPos(epPart);
  if (epPart !== '-' && !enPassantTarget) {
    throw new ChessDomainError('CONFIG_INVALID', 'Petak en passant FEN tidak valid.');
  }

  const halfMoveClock = Math.max(0, Math.floor(Number(halfPart) || 0));
  const fullMoveNumber = Math.max(1, Math.floor(Number(fullPart) || 1));

  return {
    board,
    turn: turnPart,
    castlingRights,
    enPassantTarget,
    halfMoveClock,
    fullMoveNumber
  };
}

export function boardToPlacement(board) {
  const rows = [];
  for (let r = 0; r < 8; r += 1) {
    let rowStr = '';
    let empty = 0;
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece) {
        empty += 1;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        rowStr += piece.color === 'w' ? piece.type.toUpperCase() : piece.type.toLowerCase();
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }
  return rows.join('/');
}

export function castlingToFenString(rights) {
  let str = '';
  if (rights.wK) str += 'K';
  if (rights.wQ) str += 'Q';
  if (rights.bK) str += 'k';
  if (rights.bQ) str += 'q';
  return str || '-';
}

export function toFen(state) {
  const placement = boardToPlacement(state.board);
  const castling = castlingToFenString(state.castlingRights);
  const ep = state.enPassantTarget ? posToSquare(state.enPassantTarget) : '-';
  return `${placement} ${state.turn} ${castling} ${ep} ${state.halfMoveClock} ${state.fullMoveNumber}`;
}

export function findKing(board, color) {
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'k') {
        return { row: r, col: c };
      }
    }
  }
  return null;
}

const KNIGHT_OFFSETS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1]
];
const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ALL_DIRS = [...ORTHO_DIRS, ...DIAG_DIRS];

/**
 * Checks whether `targetPos` is attacked by any piece of `byColor`.
 * Raw attack geometry: pinned pieces still attack squares!
 */
export function isSquareAttacked(board, targetPos, byColor) {
  const { row: r, col: c } = targetPos;

  // 1. Pawn attacks (reverse direction from target square)
  const pawnOriginRow = byColor === 'w' ? r + 1 : r - 1;
  if (pawnOriginRow >= 0 && pawnOriginRow < 8) {
    for (const dc of [-1, 1]) {
      const pc = c + dc;
      if (pc >= 0 && pc < 8) {
        const piece = board[pawnOriginRow][pc];
        if (piece && piece.color === byColor && piece.type === 'p') return true;
      }
    }
  }

  // 2. Knight attacks
  for (const [dr, dc] of KNIGHT_OFFSETS) {
    const nr = r + dr;
    const nc = c + dc;
    if (inBounds(nr, nc)) {
      const piece = board[nr][nc];
      if (piece && piece.color === byColor && piece.type === 'n') return true;
    }
  }

  // 3. Orthogonal rays (Rook / Queen)
  for (const [dr, dc] of ORTHO_DIRS) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const piece = board[nr][nc];
      if (piece) {
        if (piece.color === byColor && (piece.type === 'r' || piece.type === 'q')) {
          return true;
        }
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  // 4. Diagonal rays (Bishop / Queen)
  for (const [dr, dc] of DIAG_DIRS) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const piece = board[nr][nc];
      if (piece) {
        if (piece.color === byColor && (piece.type === 'b' || piece.type === 'q')) {
          return true;
        }
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  // 5. Adjacent King
  for (const [dr, dc] of ALL_DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (inBounds(nr, nc)) {
      const piece = board[nr][nc];
      if (piece && piece.color === byColor && piece.type === 'k') return true;
    }
  }

  return false;
}

export function isInCheck(board, color) {
  const kingPos = findKing(board, color);
  if (!kingPos) return false;
  return isSquareAttacked(board, kingPos, oppositeColor(color));
}

export function generatePseudoLegalMoves(state, color = state.turn) {
  const { board, castlingRights, enPassantTarget } = state;
  const moves = [];
  const enemy = oppositeColor(color);

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece || piece.color !== color) continue;

      const from = { row: r, col: c };

      if (piece.type === 'p') {
        const dir = color === 'w' ? -1 : 1;
        const startRow = color === 'w' ? 6 : 1;
        const promoRow = color === 'w' ? 0 : 7;
        const oneRow = r + dir;

        if (inBounds(oneRow, c) && !board[oneRow][c]) {
          if (oneRow === promoRow) {
            for (const promo of PROMOTION_PIECES) {
              moves.push({ from, to: { row: oneRow, col: c }, piece: 'p', color, promotion: promo });
            }
          } else {
            moves.push({ from, to: { row: oneRow, col: c }, piece: 'p', color });
            const twoRow = r + dir * 2;
            if (r === startRow && inBounds(twoRow, c) && !board[twoRow][c]) {
              moves.push({ from, to: { row: twoRow, col: c }, piece: 'p', color });
            }
          }
        }

        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (!inBounds(oneRow, nc)) continue;
          const target = board[oneRow][nc];
          if (target && target.color === enemy && target.type !== 'k') {
            if (oneRow === promoRow) {
              for (const promo of PROMOTION_PIECES) {
                moves.push({
                  from,
                  to: { row: oneRow, col: nc },
                  piece: 'p',
                  color,
                  captured: target.type,
                  promotion: promo
                });
              }
            } else {
              moves.push({
                from,
                to: { row: oneRow, col: nc },
                piece: 'p',
                color,
                captured: target.type
              });
            }
          } else if (
            enPassantTarget &&
            enPassantTarget.row === oneRow &&
            enPassantTarget.col === nc &&
            !target
          ) {
            const adj = board[r][nc];
            if (adj && adj.color === enemy && adj.type === 'p') {
              moves.push({
                from,
                to: { row: oneRow, col: nc },
                piece: 'p',
                color,
                captured: 'p',
                isEnPassant: true
              });
            }
          }
        }
        continue;
      }

      if (piece.type === 'n') {
        for (const [dr, dc] of KNIGHT_OFFSETS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const target = board[nr][nc];
          if (!target) {
            moves.push({ from, to: { row: nr, col: nc }, piece: 'n', color });
          } else if (target.color === enemy && target.type !== 'k') {
            moves.push({ from, to: { row: nr, col: nc }, piece: 'n', color, captured: target.type });
          }
        }
        continue;
      }

      if (piece.type === 'b' || piece.type === 'r' || piece.type === 'q') {
        const dirs = piece.type === 'b' ? DIAG_DIRS : piece.type === 'r' ? ORTHO_DIRS : ALL_DIRS;
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBounds(nr, nc)) {
            const target = board[nr][nc];
            if (!target) {
              moves.push({ from, to: { row: nr, col: nc }, piece: piece.type, color });
            } else {
              if (target.color === enemy && target.type !== 'k') {
                moves.push({
                  from,
                  to: { row: nr, col: nc },
                  piece: piece.type,
                  color,
                  captured: target.type
                });
              }
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
        continue;
      }

      if (piece.type === 'k') {
        for (const [dr, dc] of ALL_DIRS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const target = board[nr][nc];
          if (!target) {
            moves.push({ from, to: { row: nr, col: nc }, piece: 'k', color });
          } else if (target.color === enemy && target.type !== 'k') {
            moves.push({ from, to: { row: nr, col: nc }, piece: 'k', color, captured: target.type });
          }
        }

        // Castling candidates (must be on home square e1/e8)
        const homeRow = color === 'w' ? 7 : 0;
        if (r === homeRow && c === 4) {
          const canK = color === 'w' ? castlingRights.wK : castlingRights.bK;
          const canQ = color === 'w' ? castlingRights.wQ : castlingRights.bQ;

          const rookK = board[homeRow][7];
          if (
            canK &&
            rookK &&
            rookK.color === color &&
            rookK.type === 'r' &&
            !board[homeRow][5] &&
            !board[homeRow][6]
          ) {
            moves.push({
              from,
              to: { row: homeRow, col: 6 },
              piece: 'k',
              color,
              isCastle: 'K'
            });
          }

          const rookQ = board[homeRow][0];
          if (
            canQ &&
            rookQ &&
            rookQ.color === color &&
            rookQ.type === 'r' &&
            !board[homeRow][1] &&
            !board[homeRow][2] &&
            !board[homeRow][3]
          ) {
            moves.push({
              from,
              to: { row: homeRow, col: 2 },
              piece: 'k',
              color,
              isCastle: 'Q'
            });
          }
        }
      }
    }
  }

  return moves;
}

export function simulateMoveOnBoard(board, move) {
  const next = cloneBoard(board);
  const moving = next[move.from.row][move.from.col];
  next[move.from.row][move.from.col] = null;

  if (move.isEnPassant) {
    next[move.from.row][move.to.col] = null;
  }

  if (move.isCastle === 'K') {
    const rook = next[move.from.row][7];
    next[move.from.row][7] = null;
    next[move.from.row][5] = rook;
  } else if (move.isCastle === 'Q') {
    const rook = next[move.from.row][0];
    next[move.from.row][0] = null;
    next[move.from.row][3] = rook;
  }

  next[move.to.row][move.to.col] = {
    color: moving.color,
    type: move.promotion || moving.type
  };
  return next;
}

export function generateLegalMoves(state, color = state.turn) {
  const candidates = generatePseudoLegalMoves(state, color);
  const enemy = oppositeColor(color);
  const legal = [];

  for (const move of candidates) {
    if (move.isCastle) {
      const row = move.from.row;
      if (isSquareAttacked(state.board, { row, col: 4 }, enemy)) continue;
      const transitCol = move.isCastle === 'K' ? 5 : 3;
      const destCol = move.isCastle === 'K' ? 6 : 2;
      if (isSquareAttacked(state.board, { row, col: transitCol }, enemy)) continue;
      if (isSquareAttacked(state.board, { row, col: destCol }, enemy)) continue;
    }

    const simulated = simulateMoveOnBoard(state.board, move);
    const kingPos = findKing(simulated, color);
    if (!kingPos) continue;
    if (!isSquareAttacked(simulated, kingPos, enemy)) {
      legal.push(move);
    }
  }

  return legal;
}

/**
 * Repetition key (4 parts):
 * 1) piece placement
 * 2) side-to-move
 * 3) castling rights
 * 4) en-passant target ONLY if at least one legal en-passant capture exists
 */
export function getPositionKey(state, cachedLegalMoves = null) {
  const placement = boardToPlacement(state.board);
  const castling = castlingToFenString(state.castlingRights);
  let epPart = '-';
  if (state.enPassantTarget) {
    const legal = cachedLegalMoves || generateLegalMoves(state, state.turn);
    if (legal.some((m) => m.isEnPassant)) {
      epPart = posToSquare(state.enPassantTarget);
    }
  }
  return `${placement} ${state.turn} ${castling} ${epPart}`;
}

export function getSan(stateBefore, move, stateAfter, legalMovesBefore = null) {
  let base = '';
  if (move.isCastle === 'K') {
    base = 'O-O';
  } else if (move.isCastle === 'Q') {
    base = 'O-O-O';
  } else if (move.piece === 'p') {
    const dest = posToSquare(move.to);
    if (move.captured || move.isEnPassant) {
      base = `${FILES[move.from.col]}x${dest}`;
    } else {
      base = dest;
    }
    if (move.promotion) {
      base += `=${move.promotion.toUpperCase()}`;
    }
  } else {
    const pieceLetter = move.piece.toUpperCase();
    const legal = legalMovesBefore || generateLegalMoves(stateBefore, move.color);
    const others = legal.filter(
      (m) =>
        m.piece === move.piece &&
        m.to.row === move.to.row &&
        m.to.col === move.to.col &&
        (m.from.row !== move.from.row || m.from.col !== move.from.col)
    );
    let disambig = '';
    if (others.length > 0) {
      const sameFile = others.some((m) => m.from.col === move.from.col);
      const sameRank = others.some((m) => m.from.row === move.from.row);
      if (!sameFile) {
        disambig = FILES[move.from.col];
      } else if (!sameRank) {
        disambig = String(8 - move.from.row);
      } else {
        disambig = `${FILES[move.from.col]}${8 - move.from.row}`;
      }
    }
    const captureMark = move.captured ? 'x' : '';
    base = `${pieceLetter}${disambig}${captureMark}${posToSquare(move.to)}`;
  }

  const nextLegal = generateLegalMoves(stateAfter, stateAfter.turn);
  const inCheckNow = isInCheck(stateAfter.board, stateAfter.turn);
  if (inCheckNow) {
    base += nextLegal.length === 0 ? '#' : '+';
  }
  return base;
}

function collectMaterialSummary(board) {
  const pieces = { w: [], b: [] };
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const p = board[r][c];
      if (!p || p.type === 'k') continue;
      pieces[p.color].push({ type: p.type, row: r, col: c, squareColor: (r + c) % 2 });
    }
  }
  return pieces;
}

/**
 * FIDE Dead Position baseline (proven impossible to checkmate by any legal sequence):
 * - K vs K
 * - K+B vs K
 * - K+N vs K
 * - Bishop-only where every bishop on the board stands on the exact same square color
 */
export function isDeadPosition(board) {
  const mat = collectMaterialSummary(board);
  const all = [...mat.w, ...mat.b];
  if (all.length === 0) return true;
  if (all.length === 1 && (all[0].type === 'b' || all[0].type === 'n')) return true;
  if (all.every((p) => p.type === 'b')) {
    const firstColor = all[0].squareColor;
    if (all.every((p) => p.squareColor === firstColor)) return true;
  }
  return false;
}

/**
 * Conservative FIDE Timeout vs Dead Position check:
 * Returns true if `winningColor` cannot possibly deliver checkmate via ANY sequence of legal moves
 * given the opponent's cooperation (e.g. winning side has K only, K+B only, K+N only,
 * or only same-color bishops while opponent also cannot help create a self-blockade).
 */
export function isTimeoutDeadPosition(board, winningColor) {
  if (isDeadPosition(board)) return true;
  const mat = collectMaterialSummary(board);
  const winnerPieces = mat[winningColor];
  const loserPieces = mat[oppositeColor(winningColor)];

  if (winnerPieces.length === 0) return true;

  // If winner has only K+B or K+N: checkmate is ONLY possible if loser has a piece that can block king
  // (for K+N vs K+N/B/R/P, or K+B vs K+other-color-B/N/P). If loser has nothing, impossible.
  if (winnerPieces.length === 1 && (winnerPieces[0].type === 'b' || winnerPieces[0].type === 'n')) {
    if (loserPieces.length === 0) return true;
    // K+B vs K+same-color-B is impossible to checkmate
    if (
      winnerPieces[0].type === 'b' &&
      loserPieces.every((p) => p.type === 'b' && p.squareColor === winnerPieces[0].squareColor)
    ) {
      return true;
    }
  }

  return false;
}

export function evaluateAutomaticDraws(state, nextLegalMoves = null) {
  const legal = nextLegalMoves || generateLegalMoves(state, state.turn);
  const checked = isInCheck(state.board, state.turn);

  if (legal.length === 0) {
    if (checked) {
      return {
        terminal: true,
        status: 'CHECKMATE',
        reason: 'CHECKMATE',
        winner: oppositeColor(state.turn)
      };
    }
    return {
      terminal: true,
      status: 'STALEMATE',
      reason: 'STALEMATE',
      winner: null
    };
  }

  if (isDeadPosition(state.board)) {
    return {
      terminal: true,
      status: 'DRAW_DEAD_POSITION',
      reason: 'DEAD_POSITION',
      winner: null
    };
  }

  const key = getPositionKey(state, legal);
  const count = state.positionCounts[key] || 0;
  if (count >= 5) {
    return {
      terminal: true,
      status: 'DRAW_FIVEFOLD_REPETITION',
      reason: 'FIVEFOLD_REPETITION',
      winner: null
    };
  }

  // Note: Checkmate was already checked above, so halfMoveClock >= 150 never overrides checkmate on the 150th ply.
  if (state.halfMoveClock >= 150) {
    return {
      terminal: true,
      status: 'DRAW_SEVENTY_FIVE_MOVE',
      reason: 'SEVENTY_FIVE_MOVE',
      winner: null
    };
  }

  if (state.rules?.tournamentMode && count >= 3) {
    return { terminal: true, status: 'DRAW_THREEFOLD_CLAIM', reason: 'THREEFOLD_REPETITION', winner: null };
  }
  if (state.rules?.tournamentMode && state.halfMoveClock >= 100) {
    return { terminal: true, status: 'DRAW_FIFTY_MOVE_CLAIM', reason: 'FIFTY_MOVE_RULE', winner: null };
  }

  return { terminal: false, status: 'PLAYING', reason: null, winner: null };
}

export function settleClock(clock, nowMs) {
  if (!clock || !clock.enabled || !clock.activeColor || clock.activeSinceServerTime == null) {
    return { timedOut: false, timedOutColor: null, clock: clock ? { ...clock } : null };
  }
  const nextClock = { ...clock };
  const elapsed = Math.max(0, Math.round(nowMs - nextClock.activeSinceServerTime));
  if (nextClock.activeColor === 'w') {
    nextClock.whiteRemainingMs = Math.max(0, nextClock.whiteRemainingMs - elapsed);
    nextClock.activeSinceServerTime = nowMs;
    if (nextClock.whiteRemainingMs <= 0) {
      return { timedOut: true, timedOutColor: 'w', clock: nextClock };
    }
  } else {
    nextClock.blackRemainingMs = Math.max(0, nextClock.blackRemainingMs - elapsed);
    nextClock.activeSinceServerTime = nowMs;
    if (nextClock.blackRemainingMs <= 0) {
      return { timedOut: true, timedOutColor: 'b', clock: nextClock };
    }
  }
  return { timedOut: false, timedOutColor: null, clock: nextClock };
}

function buildSnapshotForUndo(state) {
  return {
    board: cloneBoard(state.board),
    turn: state.turn,
    clocks: state.clocks?.enabled ? { ...state.clocks } : null,
    castlingRights: { ...state.castlingRights },
    enPassantTarget: state.enPassantTarget ? { ...state.enPassantTarget } : null,
    halfMoveClock: state.halfMoveClock,
    fullMoveNumber: state.fullMoveNumber,
    positionCounts: { ...state.positionCounts },
    lastMove: state.lastMove ? { from: { ...state.lastMove.from }, to: { ...state.lastMove.to } } : null,
    capturedPieces: {
      w: [...state.capturedPieces.w],
      b: [...state.capturedPieces.b]
    },
    isCheck: state.isCheck,
    drawOfferBy: state.drawOfferBy,
    fen: state.fen
  };
}

function normalizePosInput(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') return squareToPos(raw);
  const row = Number(raw.row);
  const col = Number(raw.col);
  if (!Number.isInteger(row) || !Number.isInteger(col) || !inBounds(row, col)) return null;
  return { row, col };
}

function findMatchingLegalMove(state, moveInput) {
  const from = normalizePosInput(moveInput?.from);
  const to = normalizePosInput(moveInput?.to);
  if (!from || !to) {
    throw new ChessDomainError('INVALID_ACTION', 'Koordinat langkah catur tidak valid.');
  }
  const legal = generateLegalMoves(state, state.turn);
  const promo = moveInput?.promotion ? String(moveInput.promotion).toLowerCase() : undefined;
  let candidates = legal.filter(
    (m) => m.from.row === from.row && m.from.col === from.col && m.to.row === to.row && m.to.col === to.col
  );
  // Also accept King-onto-Rook castling coordinates (e.g. e1->h1 / e1->a1)
  if (candidates.length === 0 && from.row === to.row && from.col === 4 && (to.col === 7 || to.col === 0)) {
    const castleSide = to.col === 7 ? 'K' : 'Q';
    candidates = legal.filter(
      (m) => m.from.row === from.row && m.from.col === from.col && m.isCastle === castleSide
    );
  }
  if (candidates.length === 0) {
    throw new ChessDomainError('INVALID_ACTION', 'Langkah tersebut ilegal menurut aturan catur FIDE.');
  }
  if (candidates.some((m) => m.promotion)) {
    if (!promo || !PROMOTION_PIECES.includes(promo)) {
      throw new ChessDomainError('PROMOTION_REQUIRED', 'Pilih bidak promosi (q, r, b, atau n).');
    }
    const chosen = candidates.find((m) => m.promotion === promo);
    if (!chosen) {
      throw new ChessDomainError('INVALID_ACTION', 'Pilihan bidak promosi tidak sah.');
    }
    return { move: chosen, legal };
  }
  return { move: candidates[0], legal };
}

function executeMoveOnState(state, move, legalBefore, nowMs) {
  const nextBoard = simulateMoveOnBoard(state.board, move);
  const nextRights = { ...state.castlingRights };

  // Permanent castling rights revocation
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
  // If an unmoved rook on its starting corner is captured, revoke that corner's castling right
  if (move.to.row === 7 && move.to.col === 7) nextRights.wK = false;
  if (move.to.row === 7 && move.to.col === 0) nextRights.wQ = false;
  if (move.to.row === 0 && move.to.col === 7) nextRights.bK = false;
  if (move.to.row === 0 && move.to.col === 0) nextRights.bQ = false;

  // En passant target valid for strictly 1 ply
  let nextEp = null;
  if (move.piece === 'p' && Math.abs(move.to.row - move.from.row) === 2) {
    nextEp = { row: (move.from.row + move.to.row) / 2, col: move.from.col };
  }

  const nextHalfMove = move.piece === 'p' || move.captured || move.isEnPassant ? 0 : state.halfMoveClock + 1;
  const nextFullMove = move.color === 'b' ? state.fullMoveNumber + 1 : state.fullMoveNumber;
  const nextTurn = oppositeColor(state.turn);

  const capturedPieces = {
    w: [...state.capturedPieces.w],
    b: [...state.capturedPieces.b]
  };
  if (move.captured || move.isEnPassant) {
    const capType = move.captured || 'p';
    // Track pieces lost by each color (white pieces captured by black go under w, black under b)
    capturedPieces[nextTurn].push(capType);
  }

  const nextState = {
    ...state,
    board: nextBoard,
    turn: nextTurn,
    castlingRights: nextRights,
    enPassantTarget: nextEp,
    halfMoveClock: nextHalfMove,
    fullMoveNumber: nextFullMove,
    capturedPieces,
    lastMove: { from: { ...move.from }, to: { ...move.to } },
    drawOfferBy: null,
    positionCounts: { ...state.positionCounts },
    moveHistory: [...state.moveHistory],
    undoStack: [...(state.undoStack || [])]
  };

  const nextLegal = generateLegalMoves(nextState, nextTurn);
  const posKey = getPositionKey(nextState, nextLegal);
  nextState.positionCounts[posKey] = (nextState.positionCounts[posKey] || 0) + 1;
  nextState.isCheck = isInCheck(nextBoard, nextTurn);
  nextState.fen = toFen(nextState);

  const san = getSan(state, move, nextState, legalBefore);
  const recordedMove = { ...move, san };
  nextState.moveHistory.push(recordedMove);
  nextState.undoStack.push(buildSnapshotForUndo(state));

  // Settle clock + increment AFTER legal move completes
  if (nextState.clocks?.enabled) {
    const c = { ...nextState.clocks };
    if (move.color === 'w') {
      c.whiteRemainingMs += c.incrementMs;
    } else {
      c.blackRemainingMs += c.incrementMs;
    }
    c.activeColor = nextTurn;
    c.activeSinceServerTime = nowMs;
    nextState.clocks = c;
  }

  const outcome = evaluateAutomaticDraws(nextState, nextLegal);
  if (outcome.terminal) {
    nextState.status = outcome.status;
    nextState.resultReason = outcome.reason;
    nextState.winner = outcome.winner;
    nextState.endedAt = nowMs;
    if (nextState.clocks?.enabled) {
      nextState.clocks = { ...nextState.clocks, activeColor: null, activeSinceServerTime: null };
    }
  } else {
    nextState.status = 'PLAYING';
    nextState.resultReason = null;
    nextState.winner = null;
  }

  return { state: nextState, move: recordedMove };
}

export function applyMove(state, moveInput, nowMs = Date.now()) {
  if (state.status !== 'PLAYING') {
    throw new ChessDomainError('MATCH_FINISHED', 'Pertandingan sudah berakhir.', 409);
  }
  const working = { ...state };
  if (working.clocks?.enabled) {
    const settled = settleClock(working.clocks, nowMs);
    working.clocks = settled.clock;
    if (settled.timedOut) {
      return applyTimeout(working, settled.timedOutColor, nowMs);
    }
  }
  const { move, legal } = findMatchingLegalMove(working, moveInput);
  return executeMoveOnState(working, move, legal, nowMs);
}

export function applyTimeout(state, timedOutColor = state.turn, nowMs = Date.now()) {
  if (state.status !== 'PLAYING') {
    return { state, timedOut: false };
  }
  const winnerCandidate = oppositeColor(timedOutColor);
  const isDead = isTimeoutDeadPosition(state.board, winnerCandidate);
  const next = {
    ...state,
    status: isDead ? 'DRAW_TIMEOUT_DEAD_POSITION' : 'TIMEOUT',
    resultReason: isDead ? 'TIMEOUT_DEAD_POSITION' : 'TIMEOUT',
    winner: isDead ? null : winnerCandidate,
    endedAt: nowMs,
    drawOfferBy: null
  };
  if (next.clocks?.enabled) {
    next.clocks = {
      ...next.clocks,
      whiteRemainingMs: timedOutColor === 'w' ? 0 : next.clocks.whiteRemainingMs,
      blackRemainingMs: timedOutColor === 'b' ? 0 : next.clocks.blackRemainingMs,
      activeColor: null,
      activeSinceServerTime: null
    };
  }
  return { state: next, timedOut: true };
}

export function canClaimThreefold(state, intendedMove = null) {
  if (state.status !== 'PLAYING') return false;
  const currentKey = getPositionKey(state);
  if ((state.positionCounts[currentKey] || 0) >= 3) return true;
  if (!intendedMove) return false;
  try {
    const { move, legal } = findMatchingLegalMove(state, intendedMove);
    const { state: after } = executeMoveOnState(state, move, legal, Date.now());
    const afterKey = getPositionKey(after);
    return (after.positionCounts[afterKey] || 0) >= 3;
  } catch {
    return false;
  }
}

export function canClaimFiftyMove(state, intendedMove = null) {
  if (state.status !== 'PLAYING') return false;
  if (state.halfMoveClock >= 100) return true;
  if (!intendedMove) return false;
  try {
    const { move, legal } = findMatchingLegalMove(state, intendedMove);
    const { state: after } = executeMoveOnState(state, move, legal, Date.now());
    return after.halfMoveClock >= 100;
  } catch {
    return false;
  }
}

export function undoMove(state, plies = 1, nowMs = Date.now()) {
  if (!state.rules?.allowUndo) {
    throw new ChessDomainError('INVALID_ACTION', 'Undo tidak diizinkan pada mode ini.');
  }
  if (state.status !== 'PLAYING') {
    throw new ChessDomainError('MATCH_FINISHED', 'Tidak bisa undo setelah permainan selesai.');
  }
  const stack = state.undoStack || [];
  if (stack.length === 0) {
    throw new ChessDomainError('INVALID_ACTION', 'Belum ada langkah untuk dibatalkan.');
  }
  const count = Math.max(1, Math.min(stack.length, Math.floor(Number(plies) || 1)));
  const targetIdx = stack.length - count;
  const snap = stack[targetIdx];
  return {
    ...state,
    clocks: state.clocks?.enabled
      ? { ...(snap.clocks || settleClock(state.clocks, nowMs).clock), activeColor: snap.turn, activeSinceServerTime: nowMs }
      : state.clocks,
    board: cloneBoard(snap.board),
    turn: snap.turn,
    castlingRights: { ...snap.castlingRights },
    enPassantTarget: snap.enPassantTarget ? { ...snap.enPassantTarget } : null,
    halfMoveClock: snap.halfMoveClock,
    fullMoveNumber: snap.fullMoveNumber,
    positionCounts: { ...snap.positionCounts },
    lastMove: snap.lastMove ? { from: { ...snap.lastMove.from }, to: { ...snap.lastMove.to } } : null,
    capturedPieces: {
      w: [...snap.capturedPieces.w],
      b: [...snap.capturedPieces.b]
    },
    isCheck: snap.isCheck,
    drawOfferBy: snap.drawOfferBy,
    fen: snap.fen,
    moveHistory: state.moveHistory.slice(0, state.moveHistory.length - count),
    undoStack: stack.slice(0, targetIdx)
  };
}

export function validateRulesSnapshot(raw = {}) {
  const presetId = typeof raw.timePreset === 'string' && Object.hasOwn(TIME_PRESETS, raw.timePreset) ? raw.timePreset : 'off';
  const preset = TIME_PRESETS[presetId];
  const sideSelection = ['WHITE', 'BLACK', 'RANDOM'].includes(raw.sideSelection) ? raw.sideSelection : 'WHITE';
  const botDifficulty = ['EASY', 'MEDIUM', 'HARD', 'MASTER'].includes(raw.botDifficulty)
    ? raw.botDifficulty
    : 'MEDIUM';
  const boardTheme = ['walnut', 'felt', 'slate'].includes(raw.boardTheme) ? raw.boardTheme : 'walnut';
  const tournamentMode = raw.tournamentMode === true;

  return {
    timePreset: preset.id,
    timeControlEnabled: preset.enabled,
    baseMs: preset.baseMs,
    incrementMs: preset.incrementMs,
    sideSelection,
    botDifficulty,
    allowUndo: !tournamentMode && Boolean(raw.allowUndo),
    tournamentMode,
    autoFlipLocal: Boolean(raw.autoFlipLocal),
    showLegalHints: raw.showLegalHints !== false,
    autoQueen: Boolean(raw.autoQueen),
    casualBotTakeover: Boolean(raw.casualBotTakeover),
    boardTheme
  };
}

export function createInitialState(players, rawRules = {}, options = {}) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new ChessDomainError('CONFIG_INVALID', 'Catur membutuhkan tepat 2 pemain.');
  }
  const rules = validateRulesSnapshot(rawRules);
  const startFen = options.initialFen || INITIAL_FEN;
  const parsed = parseFen(startFen);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

  const state = {
    gameId: CATUR_GAME_ID,
    matchId: options.matchId || `catur_${nowMs}`,
    rulesVersion: RULES_VERSION,
    engineVersion: ENGINE_VERSION,
    revision: 0,
    createdAt: nowMs,
    startedAt: nowMs,
    endedAt: null,
    players: players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      color: p.color === 'b' ? 'b' : p.color === 'w' ? 'w' : idx === 0 ? 'w' : 'b',
      isBot: Boolean(p.isBot)
    })),
    rules,
    board: parsed.board,
    turn: parsed.turn,
    castlingRights: parsed.castlingRights,
    enPassantTarget: parsed.enPassantTarget,
    halfMoveClock: parsed.halfMoveClock,
    fullMoveNumber: parsed.fullMoveNumber,
    positionCounts: {},
    moveHistory: [],
    undoStack: [],
    lastMove: null,
    capturedPieces: { w: [], b: [] },
    isCheck: isInCheck(parsed.board, parsed.turn),
    status: 'PLAYING',
    resultReason: null,
    winner: null,
    drawOfferBy: null,
    fen: startFen,
    clocks: {
      enabled: rules.timeControlEnabled,
      incrementMs: rules.incrementMs,
      whiteRemainingMs: rules.baseMs,
      blackRemainingMs: TIME_PRESETS[rules.timePreset].blackBaseMs ?? rules.baseMs,
      activeColor: rules.timeControlEnabled ? parsed.turn : null,
      activeSinceServerTime: rules.timeControlEnabled ? nowMs : null
    }
  };

  const initialLegal = generateLegalMoves(state, state.turn);
  const key = getPositionKey(state, initialLegal);
  state.positionCounts[key] = 1;
  state.fen = toFen(state);

  const outcome = evaluateAutomaticDraws(state, initialLegal);
  if (outcome.terminal) {
    state.status = outcome.status;
    state.resultReason = outcome.reason;
    state.winner = outcome.winner;
    state.endedAt = nowMs;
    if (state.clocks.enabled) {
      state.clocks.activeColor = null;
      state.clocks.activeSinceServerTime = null;
    }
  }

  return state;
}

export function applyAction(state, action, nowMs = Date.now()) {
  if (!action || !action.type) {
    throw new ChessDomainError('INVALID_ACTION', 'Aksi tidak dikenal.');
  }
  if (
    typeof action.expectedRevision === 'number' &&
    action.expectedRevision !== state.revision
  ) {
    throw new ChessDomainError('STALE_REVISION', 'State permainan sudah berubah. Sinkronkan ulang.', 409);
  }
  if (state.status !== 'PLAYING') {
    throw new ChessDomainError('MATCH_FINISHED', 'Pertandingan sudah berakhir.', 409);
  }

  const actor = state.players.find((p) => p.id === action.actorId);
  if (!actor) {
    throw new ChessDomainError('PLAYER_NOT_IN_ROOM', 'Pemain tidak terdaftar di pertandingan ini.', 403);
  }

  if (state.rules?.tournamentMode && ['OFFER_DRAW', 'ACCEPT_DRAW', 'DECLINE_DRAW'].includes(action.type)) {
    throw new ChessDomainError('INVALID_ACTION', 'Tawaran remis tidak tersedia pada mode turnamen.');
  }

  if (action.type === 'RESIGN') {
    const next = {
      ...state,
      revision: state.revision + 1,
      status: 'RESIGNATION',
      resultReason: 'RESIGNATION',
      winner: oppositeColor(actor.color),
      endedAt: nowMs,
      drawOfferBy: null,
      clocks: state.clocks.enabled
        ? { ...state.clocks, activeColor: null, activeSinceServerTime: null }
        : state.clocks
    };
    return { state: next, eventType: 'RESIGN' };
  }

  if (action.type === 'ABANDONMENT') {
    const next = {
      ...state,
      revision: state.revision + 1,
      status: 'ABANDONMENT',
      resultReason: 'ABANDONMENT',
      winner: oppositeColor(actor.color),
      endedAt: nowMs,
      drawOfferBy: null,
      clocks: state.clocks.enabled
        ? { ...state.clocks, activeColor: null, activeSinceServerTime: null }
        : state.clocks
    };
    return { state: next, eventType: 'ABANDONMENT' };
  }

  if (action.type === 'OFFER_DRAW') {
    if (state.drawOfferBy === actor.color) {
      throw new ChessDomainError('INVALID_ACTION', 'Tawaran remis Anda sudah aktif.');
    }
    const next = {
      ...state,
      revision: state.revision + 1,
      drawOfferBy: actor.color
    };
    return { state: next, eventType: 'OFFER_DRAW' };
  }

  if (action.type === 'ACCEPT_DRAW') {
    if (!state.drawOfferBy || state.drawOfferBy === actor.color) {
      throw new ChessDomainError('INVALID_ACTION', 'Tidak ada tawaran remis dari lawan untuk diterima.');
    }
    const next = {
      ...state,
      revision: state.revision + 1,
      status: 'DRAW_AGREEMENT',
      resultReason: 'DRAW_AGREEMENT',
      winner: null,
      endedAt: nowMs,
      drawOfferBy: null,
      clocks: state.clocks.enabled
        ? { ...state.clocks, activeColor: null, activeSinceServerTime: null }
        : state.clocks
    };
    return { state: next, eventType: 'ACCEPT_DRAW' };
  }

  if (action.type === 'DECLINE_DRAW') {
    if (!state.drawOfferBy || state.drawOfferBy === actor.color) {
      throw new ChessDomainError('INVALID_ACTION', 'Tidak ada tawaran remis dari lawan untuk ditolak.');
    }
    const next = {
      ...state,
      revision: state.revision + 1,
      drawOfferBy: null
    };
    return { state: next, eventType: 'DECLINE_DRAW' };
  }

  if (actor.color !== state.turn) {
    throw new ChessDomainError('NOT_YOUR_TURN', 'Bukan giliran Anda melangkah.', 403);
  }

  if (action.type === 'CLAIM_THREEFOLD') {
    if (action.intendedMove) {
      const { move, legal } = findMatchingLegalMove(state, action.intendedMove);
      const { state: afterMove } = executeMoveOnState(state, move, legal, nowMs);
      if (afterMove.status !== 'PLAYING') {
        afterMove.revision = state.revision + 1;
        return { state: afterMove, eventType: 'MOVE' };
      }
      const key = getPositionKey(afterMove);
      if ((afterMove.positionCounts[key] || 0) < 3) {
        throw new ChessDomainError('INVALID_ACTION', 'Langkah tersebut belum menghasilkan pengulangan posisi ke-3.');
      }
      const next = {
        ...afterMove,
        revision: state.revision + 1,
        status: 'DRAW_THREEFOLD_CLAIM',
        resultReason: 'THREEFOLD_CLAIM',
        winner: null,
        endedAt: nowMs,
        clocks: afterMove.clocks.enabled
          ? { ...afterMove.clocks, activeColor: null, activeSinceServerTime: null }
          : afterMove.clocks
      };
      return { state: next, eventType: 'CLAIM_THREEFOLD' };
    }
    if (!canClaimThreefold(state)) {
      throw new ChessDomainError('INVALID_ACTION', 'Posisi saat ini belum berulang 3 kali.');
    }
    const next = {
      ...state,
      revision: state.revision + 1,
      status: 'DRAW_THREEFOLD_CLAIM',
      resultReason: 'THREEFOLD_CLAIM',
      winner: null,
      endedAt: nowMs,
      drawOfferBy: null,
      clocks: state.clocks.enabled
        ? { ...state.clocks, activeColor: null, activeSinceServerTime: null }
        : state.clocks
    };
    return { state: next, eventType: 'CLAIM_THREEFOLD' };
  }

  if (action.type === 'CLAIM_FIFTY_MOVE') {
    if (action.intendedMove) {
      const { move, legal } = findMatchingLegalMove(state, action.intendedMove);
      const { state: afterMove } = executeMoveOnState(state, move, legal, nowMs);
      if (afterMove.status !== 'PLAYING') {
        afterMove.revision = state.revision + 1;
        return { state: afterMove, eventType: 'MOVE' };
      }
      if (afterMove.halfMoveClock < 100) {
        throw new ChessDomainError('INVALID_ACTION', 'Langkah tersebut belum mencapai 50 langkah tanpa pion/makan.');
      }
      const next = {
        ...afterMove,
        revision: state.revision + 1,
        status: 'DRAW_FIFTY_MOVE_CLAIM',
        resultReason: 'FIFTY_MOVE_CLAIM',
        winner: null,
        endedAt: nowMs,
        clocks: afterMove.clocks.enabled
          ? { ...afterMove.clocks, activeColor: null, activeSinceServerTime: null }
          : afterMove.clocks
      };
      return { state: next, eventType: 'CLAIM_FIFTY_MOVE' };
    }
    if (!canClaimFiftyMove(state)) {
      throw new ChessDomainError('INVALID_ACTION', 'Belum memenuhi syarat klaim 50 langkah.');
    }
    const next = {
      ...state,
      revision: state.revision + 1,
      status: 'DRAW_FIFTY_MOVE_CLAIM',
      resultReason: 'FIFTY_MOVE_CLAIM',
      winner: null,
      endedAt: nowMs,
      drawOfferBy: null,
      clocks: state.clocks.enabled
        ? { ...state.clocks, activeColor: null, activeSinceServerTime: null }
        : state.clocks
    };
    return { state: next, eventType: 'CLAIM_FIFTY_MOVE' };
  }

  if (action.type === 'MOVE') {
    const res = applyMove(state, action, nowMs);
    res.state.revision = state.revision + 1;
    return { state: res.state, move: res.move, eventType: res.timedOut ? 'TIMEOUT' : 'MOVE' };
  }

  throw new ChessDomainError('INVALID_ACTION', `Aksi catur tidak didukung: ${action.type}`);
}
