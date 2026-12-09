import { generateLegalMoves, generatePseudoLegalMoves, inBounds, PROMOTION_PIECES } from './domain.js?v=39';

const sameSquare = (a, b) => a.row === b.row && a.col === b.col;

export function generatePremoveCandidates(state, color) {
  const moves = generatePseudoLegalMoves({ ...state, enPassantTarget: null }, color);
  const step = color === 'w' ? -1 : 1;
  for (let row = 1; row <= 6; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const piece = state.board[row][col];
      if (piece?.type !== 'p' || piece.color !== color) continue;
      for (const targetCol of [col - 1, col + 1]) {
        const targetRow = row + step;
        if (!inBounds(targetRow, targetCol) || state.board[targetRow][targetCol]) continue;
        const candidate = { from: { row, col }, to: { row: targetRow, col: targetCol } };
        if (targetRow === 0 || targetRow === 7) {
          for (const promotion of PROMOTION_PIECES) moves.push({ ...candidate, promotion });
        } else {
          moves.push(candidate);
        }
      }
    }
  }
  return moves;
}

export function createPremove(state, color, from, to, promotion = null) {
  if (state.status !== 'PLAYING' || state.turn === color) return null;
  const possible = generatePremoveCandidates(state, color).some((move) =>
    sameSquare(move.from, from) && sameSquare(move.to, to) && (move.promotion || null) === promotion
  );
  if (!possible) return null;
  return { matchId: state.matchId, ply: state.moveHistory.length, color, from, to, promotion };
}

export function resolvePremove(state, queued) {
  if (state.status !== 'PLAYING' || state.matchId !== queued.matchId ||
      state.turn !== queued.color || state.moveHistory.length !== queued.ply + 1) return null;
  return generateLegalMoves(state).find((move) =>
    sameSquare(move.from, queued.from) && sameSquare(move.to, queued.to) &&
    (move.promotion || null) === queued.promotion
  ) || null;
}
