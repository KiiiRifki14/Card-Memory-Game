import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createAppServer } from '../server.js';
import { CaturRoomManager } from '../server/games/catur/roomManager.js';
import {
  CATUR_GAME_ID,
  ChessDomainError,
  TIME_PRESETS,
  applyAction,
  applyTimeout,
  canClaimFiftyMove,
  canClaimThreefold,
  createInitialState,
  generateLegalMoves,
  isDeadPosition,
  isTimeoutDeadPosition,
  parseFen,
  posToSquare,
  settleClock,
  toFen,
  undoMove
} from '../public/games/catur/domain.js';
import { chooseChessBotMove } from '../public/games/catur/bot.js';
import { resolvePremove, createPremove } from '../public/games/catur/premove.js';

function makeStateFromFen(fen, rules = {}, nowMs = 1000) {
  const players = [
    { id: 'w1', name: 'Putih', color: 'w' },
    { id: 'b1', name: 'Hitam', color: 'b' }
  ];
  return createInitialState(players, rules, { initialFen: fen, nowMs });
}

function makeMove(state, from, to, promotion = undefined, nowMs = 1000) {
  const actorId = state.players.find((p) => p.color === state.turn).id;
  return applyAction(
    state,
    { type: 'MOVE', actorId, from, to, promotion, expectedRevision: state.revision },
    nowMs
  ).state;
}

function httpJson(baseUrl, pathname, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${baseUrl}${pathname}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      }
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        raw += chunk;
      });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: raw ? JSON.parse(raw) : {} });
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    if (body !== null) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

describe('Catur Kayu FIDE Domain Engine & Bot AI (Addendum H.9)', () => {
  it('restores the clock of the player to move after undo, including old saves', () => {
    const start = makeStateFromFen('4k2r/8/8/8/8/8/8/R3K3 w - - 0 1', { timePreset: '2+1', allowUndo: true });
    const moved = makeMove(start, 'a1', 'a2', undefined, 2000);
    const restored = undoMove(moved, 1, 8000);
    assert.equal(restored.clocks.activeColor, restored.turn);
    assert.equal(restored.clocks.whiteRemainingMs, 119000);
    assert.equal(settleClock(restored.clocks, 9000).clock.whiteRemainingMs, 118000);
    assert.equal(makeMove(restored, 'a1', 'a3', undefined, 9000).status, 'PLAYING');
    delete moved.undoStack[0].clocks;
    assert.equal(undoMove(moved, 1, 8000).clocks.activeColor, 'w');
  });
  it('applies Armageddon clocks and tournament draw constraints', () => {
    const state = makeStateFromFen('4k2r/8/8/8/8/8/8/R3K3 w - - 99 1', {
      timePreset: 'armageddon', tournamentMode: true, allowUndo: true
    });
    assert.equal(state.clocks.whiteRemainingMs, 300_000);
    assert.equal(state.clocks.blackRemainingMs, 240_000);
    assert.equal(state.clocks.incrementMs, 0);
    assert.equal(state.rules.allowUndo, false);
    assert.throws(() => applyAction(state, { type: 'OFFER_DRAW', actorId: 'w1' }), { code: 'INVALID_ACTION' });
    assert.equal(makeMove(state, 'a1', 'a2').status, 'DRAW_FIFTY_MOVE_CLAIM');
    assert.equal(TIME_PRESETS['5+3'].incrementMs, 3000);
    assert.equal(TIME_PRESETS['10+5'].incrementMs, 5000);
  });
  it('revalidates a queued pawn capture on the immediately following turn', () => {
    const board = makeStateFromFen('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1');
    const from = { row: 3, col: 4 };
    const to = { row: 2, col: 3 };
    const queued = createPremove(board, 'w', from, to);
    assert.ok(queued);
    assert.ok(resolvePremove(makeMove(board, 'd7', 'd5'), queued)?.isEnPassant);
    assert.equal(resolvePremove(makeMove(board, 'e8', 'f7'), queued), null);
    assert.equal(resolvePremove({ ...makeMove(board, 'd7', 'd5'), matchId: 'new' }, queued), null);
  });
  it('fills an empty online seat and makes a server-side opening move as White', async () => {
    const manager = new CaturRoomManager({ botDelayMs: 1 });
    const host = manager.createRoom({ config: { fillWithBots: true, sideSelection: 'BLACK', timePreset: '2+1' } });
    const started = manager.startGame(host);
    assert.equal(started.game.players.find((player) => player.color === 'w').isBot, true);
    assert.equal(started.game.clocks.incrementMs, 1000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const room = manager.getRoomState(host);
    assert.equal(room.game.moveHistory.length, 1);
    assert.equal(room.game.turn, 'b');
    manager.surrender(host);
    const rematch = manager.rematch(host);
    assert.equal(rematch.game.players.find((player) => player.color === 'b').isBot, true);
    manager.performAction({ ...host, action: { type: 'MOVE', from: 'e2', to: 'e4' } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(manager.getRoomState(host).game.moveHistory.length, 2);
    manager.returnToLobby(host);
    assert.equal(manager.getRoomState(host).players.length, 1);
  });
  it('1. generates standard opening legal moves (20) and handles Scholar Mate (4 moves)', () => {
    let state = createInitialState([
      { id: 'w1', name: 'Putih', color: 'w' },
      { id: 'b1', name: 'Hitam', color: 'b' }
    ]);
    assert.equal(generateLegalMoves(state).length, 20);
    state = makeMove(state, 'e2', 'e4');
    state = makeMove(state, 'e7', 'e5');
    state = makeMove(state, 'f1', 'c4');
    state = makeMove(state, 'b8', 'c6');
    state = makeMove(state, 'd1', 'h5');
    state = makeMove(state, 'g8', 'f6');
    state = makeMove(state, 'h5', 'f7');
    assert.equal(state.status, 'CHECKMATE');
    assert.equal(state.winner, 'w');
    assert.equal(state.moveHistory.at(-1).san, 'Qxf7#');
  });

  it('2. blocks castling out of, through, or into check while allowing b1/b8 attacked on O-O-O', () => {
    // f1 attacked by rook on f8 -> cannot O-O
    const blockedThru = makeStateFromFen('5r2/8/8/8/8/8/8/R3K2R w KQ - 0 1');
    const legalThru = generateLegalMoves(blockedThru).filter((m) => posToSquare(m.from) === 'e1');
    assert.equal(legalThru.some((m) => posToSquare(m.to) === 'g1'), false);
    assert.equal(legalThru.some((m) => posToSquare(m.to) === 'c1'), true);

    // b1 attacked by black rook on b8, a1/c1/d1/e1 safe -> O-O-O is LEGAL under FIDE rules
    const b1Attacked = makeStateFromFen('1r4k1/8/8/8/8/8/8/R3K2R w KQ - 0 1');
    const legalB1 = generateLegalMoves(b1Attacked).filter((m) => posToSquare(m.from) === 'e1');
    assert.equal(legalB1.some((m) => posToSquare(m.to) === 'c1'), true);
    const castled = makeMove(b1Attacked, 'e1', 'c1');
    assert.equal(castled.board[7][3]?.type, 'r');
    assert.equal(castled.board[7][2]?.type, 'k');
    assert.equal(castled.moveHistory.at(-1).san, 'O-O-O');

    // Also accepts King-onto-Rook castling coordinates (e1 -> h1 for O-O, e1 -> a1 for O-O-O)
    const castleByRookClickK = makeMove(b1Attacked, 'e1', 'h1');
    assert.equal(castleByRookClickK.board[7][6]?.type, 'k');
    assert.equal(castleByRookClickK.board[7][5]?.type, 'r');
    assert.equal(castleByRookClickK.moveHistory.at(-1).san, 'O-O');

    const castleByRookClickQ = makeMove(b1Attacked, 'e1', 'a1');
    assert.equal(castleByRookClickQ.board[7][2]?.type, 'k');
    assert.equal(castleByRookClickQ.board[7][3]?.type, 'r');
    assert.equal(castleByRookClickQ.moveHistory.at(-1).san, 'O-O-O');
  });

  it('3. revokes castling rights when a rook is captured on its home square', () => {
    const state = makeStateFromFen('r3k2r/8/8/8/8/8/1B6/4K3 w kq - 0 1');
    const next = makeMove(state, 'b2', 'h8');
    assert.equal(next.castlingRights.bK, false);
    assert.equal(next.castlingRights.bQ, true);
  });

  it('4. blocks en passant that exposes horizontal pin on the king', () => {
    const state = makeStateFromFen('8/8/8/K2pP2r/8/8/8/7k w - d6 0 1');
    const moves = generateLegalMoves(state);
    assert.equal(moves.some((m) => posToSquare(m.from) === 'e5' && posToSquare(m.to) === 'd6'), false);
    assert.throws(
      () => makeMove(state, 'e5', 'd6'),
      (err) => err instanceof ChessDomainError
    );
  });

  it('5. executes valid en passant and pawn promotion with Q/R/B/N validation', () => {
    let epState = makeStateFromFen('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    epState = makeMove(epState, 'e5', 'd6');
    assert.equal(epState.board[3][3], null); // captured d5 pawn removed
    assert.equal(epState.board[2][3]?.type, 'p');

    const promoState = makeStateFromFen('7k/4P3/8/8/8/8/8/4K3 w - - 0 1');
    assert.throws(
      () => makeMove(promoState, 'e7', 'e8'),
      (err) => err instanceof ChessDomainError
    );
    assert.throws(
      () => makeMove(promoState, 'e7', 'e8', 'k'),
      (err) => err instanceof ChessDomainError
    );
    const promoted = makeMove(promoState, 'e7', 'e8', 'n');
    assert.equal(promoted.board[0][4]?.type, 'n');
    assert.equal(promoted.moveHistory.at(-1).san, 'e8=N');
  });

  it('6. detects Stalemate properly when king is not in check and has 0 legal moves', () => {
    const state = makeStateFromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    // Actually White moves Queen to f7 or let's construct a turn where Black is to move in stalemate
    const blackStale = makeStateFromFen('7k/5Q2/8/6K1/8/8/8/8 w - - 0 1');
    const after = makeMove(blackStale, 'g5', 'g6');
    assert.equal(after.status, 'STALEMATE');
    assert.equal(after.winner, null);
  });

  it('7. distinguishes FIDE dead positions (K vs K, K+B vs K, K+N vs K, same-color B vs B) from non-dead ones', () => {
    assert.equal(isDeadPosition(parseFen('4k3/8/8/8/8/8/8/4K3 w - - 0 1').board), true);
    assert.equal(isDeadPosition(parseFen('4k3/8/8/8/8/8/3B4/4K3 w - - 0 1').board), true);
    assert.equal(isDeadPosition(parseFen('4k3/8/8/8/8/8/3N4/4K3 w - - 0 1').board), true);
    // Same square color bishops: c1 (dark, 7+2=9 odd) and f8 (dark, 0+5=5 odd)
    assert.equal(isDeadPosition(parseFen('4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1').board), true);
    // Opposite square color bishops: c1 (dark) and c8 (light, 0+2=2 even) -> NOT dead
    assert.equal(isDeadPosition(parseFen('2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1').board), false);
    // K+N vs K+N -> NOT dead
    assert.equal(isDeadPosition(parseFen('4k1n1/8/8/8/8/8/8/2N1K3 w - - 0 1').board), false);

    // Capturing last pawn resulting in K vs K triggers immediate DEAD_POSITION
    const almostDead = makeStateFromFen('4k3/8/8/8/3p4/8/8/3QK3 w - - 0 1');
    const traded = makeStateFromFen('4k3/8/8/8/8/8/3p4/4K3 w - - 0 1');
    const afterCap = makeMove(traded, 'e1', 'd2');
    assert.equal(afterCap.status, 'DRAW_DEAD_POSITION');
    assert.equal(afterCap.resultReason, 'DEAD_POSITION');
  });

  it('8. keeps 3-fold repetition claim-only and auto-draws on 5-fold repetition', () => {
    let state = createInitialState([
      { id: 'w1', name: 'Putih', color: 'w' },
      { id: 'b1', name: 'Hitam', color: 'b' }
    ]);
    const cycle = () => {
      state = makeMove(state, 'g1', 'f3');
      state = makeMove(state, 'g8', 'f6');
      state = makeMove(state, 'f3', 'g1');
      state = makeMove(state, 'f6', 'g8');
    };
    cycle(); // repetition 2
    cycle(); // repetition 3
    assert.equal(state.status, 'PLAYING');
    assert.equal(canClaimThreefold(state), true);

    // Claiming 3-fold succeeds explicitly
    const claimed = applyAction(state, { type: 'CLAIM_THREEFOLD', actorId: 'w1', expectedRevision: state.revision }).state;
    assert.equal(claimed.status, 'DRAW_THREEFOLD_CLAIM');

    // Continue without claiming until repetition 5 -> auto draw
    cycle(); // repetition 4
    assert.equal(state.status, 'PLAYING');
    cycle(); // repetition 5
    assert.equal(state.status, 'DRAW_FIVEFOLD_REPETITION');
    assert.equal(state.resultReason, 'FIVEFOLD_REPETITION');
  });

  it('9. treats 50-move rule as claim-only, 75-move as auto-draw, and evaluates checkmate BEFORE 75-move auto-draw', () => {
    const fifty = makeStateFromFen('4k2r/8/8/8/8/8/8/4K2R w K - 100 70');
    assert.equal(fifty.status, 'PLAYING');
    assert.equal(canClaimFiftyMove(fifty), true);
    const claimed = applyAction(fifty, { type: 'CLAIM_FIFTY_MOVE', actorId: 'w1', expectedRevision: fifty.revision }).state;
    assert.equal(claimed.status, 'DRAW_FIFTY_MOVE_CLAIM');

    const seventyFour = makeStateFromFen('4k2r/8/8/8/8/8/8/4K2R w - - 149 95');
    const seventyFive = makeMove(seventyFour, 'h1', 'g1');
    assert.equal(seventyFive.status, 'DRAW_SEVENTY_FIVE_MOVE');
    assert.equal(seventyFive.resultReason, 'SEVENTY_FIVE_MOVE');

    // Mate on halfmoveClock 150 -> Checkmate wins!
    const mateOn75 = makeStateFromFen('6k1/8/6K1/8/8/8/8/R7 w - - 149 99');
    const afterMate = makeMove(mateOn75, 'a1', 'a8');
    assert.equal(afterMate.status, 'CHECKMATE');
    assert.equal(afterMate.winner, 'w');
  });

  it('10. handles draw offer, decline, accept, and invalidates pending draw offer on move', () => {
    let state = createInitialState([
      { id: 'w1', name: 'Putih', color: 'w' },
      { id: 'b1', name: 'Hitam', color: 'b' }
    ]);
    state = applyAction(state, { type: 'OFFER_DRAW', actorId: 'w1', expectedRevision: state.revision }).state;
    assert.equal(state.drawOfferBy, 'w');

    state = applyAction(state, { type: 'DECLINE_DRAW', actorId: 'b1', expectedRevision: state.revision }).state;
    assert.equal(state.drawOfferBy, null);

    state = applyAction(state, { type: 'OFFER_DRAW', actorId: 'w1', expectedRevision: state.revision }).state;
    // Playing a move clears the active draw offer
    state = makeMove(state, 'e2', 'e4');
    assert.equal(state.drawOfferBy, null);

    state = applyAction(state, { type: 'OFFER_DRAW', actorId: 'b1', expectedRevision: state.revision }).state;
    state = applyAction(state, { type: 'ACCEPT_DRAW', actorId: 'w1', expectedRevision: state.revision }).state;
    assert.equal(state.status, 'DRAW_AGREEMENT');
  });

  it('11. manages monotonic server clock, increment, timeout, and conservative timeout dead position', () => {
    const preset = TIME_PRESETS['3+2'];
    let state = createInitialState(
      [
        { id: 'w1', name: 'Putih', color: 'w' },
        { id: 'b1', name: 'Hitam', color: 'b' }
      ],
      { timePreset: '3+2', allowUndo: true },
      { nowMs: 10_000 }
    );
    state = makeMove(state, 'e2', 'e4', undefined, 15_000);
    assert.equal(state.clocks.whiteRemainingMs, preset.baseMs - 5_000 + preset.incrementMs);
    assert.equal(state.clocks.activeColor, 'b');

    const settled = settleClock(state.clocks, 15_000 + preset.baseMs + 5_000);
    assert.equal(settled.timedOut, true);
    assert.equal(settled.timedOutColor, 'b');

    const afterTimeout = applyTimeout(state, 'b', 15_000 + preset.baseMs + 5_000).state;
    assert.equal(afterTimeout.status, 'TIMEOUT');
    assert.equal(afterTimeout.winner, 'w');

    // Conservative timeout dead position: bare king cannot checkmate -> TIMEOUT_DEAD_POSITION
    assert.equal(isTimeoutDeadPosition(parseFen('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1').board, 'b'), true);
    const bareWin = makeStateFromFen('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1', {
      timePreset: '1+0'
    }, 1000);
    const resBare = applyTimeout(bareWin, 'w', 70_000).state;
    assert.equal(resBare.status, 'DRAW_TIMEOUT_DEAD_POSITION');
    assert.equal(resBare.resultReason, 'TIMEOUT_DEAD_POSITION');
    assert.equal(resBare.winner, null);
  });

  it('12. supports local undoMove restoring full board, castling, halfMoveClock, and repetition map', () => {
    let state = createInitialState([
      { id: 'w1', name: 'Putih', color: 'w' },
      { id: 'b1', name: 'Hitam', color: 'b' }
    ], { allowUndo: true });
    const initialFen = toFen(state);
    state = makeMove(state, 'e2', 'e4');
    state = makeMove(state, 'e7', 'e5');
    const undone = undoMove(state, 2);
    assert.equal(toFen(undone), initialFen);
    assert.equal(undone.moveHistory.length, 0);
  });

  it('13. Bot AI produces legal moves on all 4 levels and finds mate-in-1 on HARD/MASTER', () => {
    const mateIn1 = makeStateFromFen('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
    for (const diff of ['EASY', 'MEDIUM', 'HARD', 'MASTER']) {
      const res = chooseChessBotMove(mateIn1, diff);
      assert.ok(res && res.move && res.move.from && res.move.to);
      if (diff === 'HARD' || diff === 'MASTER') {
        assert.equal(posToSquare(res.move.from), 'a1');
        assert.equal(posToSquare(res.move.to), 'a8');
      }
    }
  });
});

describe('CaturRoomManager & HTTP Integration (/api/catur/rooms)', () => {
  it('supports create, join, ready, start, idempotent moves, 409 stale revision, chat, resign, and color-swapping rematch', async () => {
    const server = createAppServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const created = await httpJson(baseUrl, '/api/catur/rooms', {
        method: 'POST',
        body: { hostName: 'Budi', visibility: 'public', config: { timePreset: '3+2', sideSelection: 'WHITE' } }
      });
      assert.equal(created.status, 201);
      assert.equal(created.data.gameId, CATUR_GAME_ID);
      const { code, playerId: hostId, playerToken: hostToken } = created.data;

      const joined = await httpJson(baseUrl, `/api/catur/rooms/${code}/join`, {
        method: 'POST',
        body: { guestName: 'Sari', expectedGameId: CATUR_GAME_ID }
      });
      assert.equal(joined.status, 200);
      const { playerId: guestId, playerToken: guestToken } = joined.data;

      // Cross-game isolation: attempting to join Catur room via Meja Memori endpoint returns 404
      const wrongGame = await httpJson(baseUrl, `/api/rooms/${code}/join`, {
        method: 'POST',
        body: { guestName: 'Intruder' }
      });
      assert.equal(wrongGame.status, 404);

      await httpJson(baseUrl, `/api/catur/rooms/${code}/ready`, {
        method: 'POST',
        headers: { 'X-Player-Token': guestToken },
        body: { playerId: guestId, ready: true }
      });

      const started = await httpJson(baseUrl, `/api/catur/rooms/${code}/start`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(started.status, 200);
      assert.equal(started.data.room.status, 'playing');
      assert.equal(started.data.room.game.turn, 'w');

      const whitePlayer = started.data.room.game.players.find((p) => p.color === 'w');
      const whiteToken = whitePlayer.id === hostId ? hostToken : guestToken;
      const blackPlayer = started.data.room.game.players.find((p) => p.color === 'b');
      const blackToken = blackPlayer.id === hostId ? hostToken : guestToken;

      // Move e2-e4 with actionId
      const act1 = await httpJson(baseUrl, `/api/catur/rooms/${code}/action`, {
        method: 'POST',
        headers: { 'X-Player-Token': whiteToken },
        body: {
          playerId: whitePlayer.id,
          type: 'MOVE',
          from: 'e2',
          to: 'e4',
          expectedRevision: 0,
          actionId: 'idem-chess-1'
        }
      });
      assert.equal(act1.status, 200);
      assert.equal(act1.data.room.game.revision, 1);

      // Idempotency retry returns same revision cleanly without error
      const replay = await httpJson(baseUrl, `/api/catur/rooms/${code}/action`, {
        method: 'POST',
        headers: { 'X-Player-Token': whiteToken },
        body: {
          playerId: whitePlayer.id,
          type: 'MOVE',
          from: 'e2',
          to: 'e4',
          expectedRevision: 0,
          actionId: 'idem-chess-1'
        }
      });
      assert.equal(replay.status, 200);
      assert.equal(replay.data.room.game.revision, 1);

      // Stale revision without same actionId returns 409
      const stale = await httpJson(baseUrl, `/api/catur/rooms/${code}/action`, {
        method: 'POST',
        headers: { 'X-Player-Token': blackToken },
        body: {
          playerId: blackPlayer.id,
          type: 'MOVE',
          from: 'e7',
          to: 'e5',
          expectedRevision: 0,
          actionId: 'idem-chess-2'
        }
      });
      assert.equal(stale.status, 409);

      // Chat message
      const chatRes = await httpJson(baseUrl, `/api/catur/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'X-Player-Token': blackToken },
        body: { playerId: blackPlayer.id, message: 'Good luck!' }
      });
      assert.equal(chatRes.status, 200);
      assert.equal(chatRes.data.message.text, 'Good luck!');

      // Verify state endpoint shows top-level chatMessages
      const roomView = await httpJson(baseUrl, `/api/catur/rooms/${code}?playerId=${whitePlayer.id}`, {
        headers: { 'X-Player-Token': whiteToken }
      });
      assert.equal(roomView.status, 200);
      assert.equal(roomView.data.room.chatMessages.some((m) => m.text === 'Good luck!'), true);

      // Black resigns -> White wins (wins=1), getRoomState does not double-count, then Rematch swaps colors while keeping wins
      const resigned = await httpJson(baseUrl, `/api/catur/rooms/${code}/surrender`, {
        method: 'POST',
        headers: { 'X-Player-Token': blackToken },
        body: { playerId: blackPlayer.id }
      });
      assert.equal(resigned.status, 200);
      assert.equal(resigned.data.room.status, 'finished');
      assert.equal(resigned.data.room.game.winner, 'w');
      const whiteAfterM1 = resigned.data.room.players.find((p) => p.id === whitePlayer.id);
      const blackAfterM1 = resigned.data.room.players.find((p) => p.id === blackPlayer.id);
      assert.equal(whiteAfterM1.wins, 1);
      assert.equal(blackAfterM1.wins, 0);

      const pollAfterM1 = await httpJson(baseUrl, `/api/catur/rooms/${code}?playerId=${whitePlayer.id}`, {
        headers: { 'X-Player-Token': whiteToken }
      });
      assert.equal(pollAfterM1.data.room.players.find((p) => p.id === whitePlayer.id).wins, 1);

      const rematch = await httpJson(baseUrl, `/api/catur/rooms/${code}/rematch`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(rematch.status, 200);
      assert.equal(rematch.data.room.status, 'playing');
      const newWhite = rematch.data.room.game.players.find((p) => p.color === 'w');
      assert.equal(newWhite.id, blackPlayer.id);
      assert.equal(rematch.data.room.players.find((p) => p.id === whitePlayer.id).wins, 1);

      // Match 2: new White resigns -> original whitePlayer (now Black) reaches 2 wins, preserved across return-to-lobby
      const resigned2 = await httpJson(baseUrl, `/api/catur/rooms/${code}/surrender`, {
        method: 'POST',
        headers: { 'X-Player-Token': blackToken },
        body: { playerId: blackPlayer.id }
      });
      assert.equal(resigned2.status, 200);
      assert.equal(resigned2.data.room.game.winner, 'b');
      assert.equal(resigned2.data.room.players.find((p) => p.id === whitePlayer.id).wins, 2);

      const backLobby = await httpJson(baseUrl, `/api/catur/rooms/${code}/return-to-lobby`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(backLobby.status, 200);
      assert.equal(backLobby.data.room.status, 'lobby');
      assert.equal(backLobby.data.room.players.find((p) => p.id === whitePlayer.id).wins, 2);
    } finally {
      server.close();
      server.closeAllConnections?.();
    }
  });
});
