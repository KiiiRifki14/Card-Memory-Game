import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, createInitialState, posToSquare } from '../public/games/catur/domain.js';
import { chooseChessBotMove, evaluateBoard } from '../public/games/catur/bot.js';
import { createInitialState as createLudoState } from '../public/games/ludo-kayu/domain.js';
import { chooseLudoBotToken } from '../public/games/ludo-kayu/bot.js';
import { createUnoMatch, decideBotAction } from '../public/games/uno-klasik/engine.js';

function fromFen(fen) {
  return createInitialState(
    [
      { id: 'w1', name: 'Putih', color: 'w' },
      { id: 'b1', name: 'Hitam', color: 'b' }
    ],
    { timePreset: 'off' },
    { initialFen: fen }
  );
}

test('MEDIUM takes mate in one even when random variation picks another candidate', () => {
  const state = fromFen('7k/8/5K2/8/8/8/8/6Q1 w - - 0 1');
  let draw = 0;
  const count = chooseChessBotMove(state, 'MEDIUM', { review: true, timeBudgetMs: 2000 }).filter(item => Math.abs(item.score) < 90000).length;
  const rng = () => ++draw <= count ? 0.5 : draw === count + 1 ? 0 : 0.99;
  const { move } = chooseChessBotMove(state, 'MEDIUM', { rng, timeBudgetMs: 2000 });
  assert.equal(applyAction(state, { ...move, type: 'MOVE', actorId: 'w1' }).state.status, 'CHECKMATE');
});

test('MASTER finds forced Mate-in-2 (back-rank Rxd8+ Rxd8 Re8#)', () => {
  // 3r2k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1
  // 1. Rxd8+ Rxd8 2. Re8# (or 1. Re8+ Rxe8 2. Rxe8#)
  const state = fromFen('3r2k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1');
  const res = chooseChessBotMove(state, 'MASTER', { timeBudgetMs: 1500 });
  assert.ok(res && res.move);
  const uci = `${posToSquare(res.move.from)}${posToSquare(res.move.to)}`;
  assert.ok(
    uci === 'd1d8' || uci === 'e1e8',
    `Expected forced mate-in-2 (d1d8 or e1e8), got ${uci} (eval ${res.evalCp})`
  );
  assert.ok(res.evalCp > 90000, `Expected mate score, got ${res.evalCp}`);
});

test('MASTER does not hang its Queen even under tight time budget (atomic iterative deepening)', () => {
  // White Queen on d5 can capture defended Black pawn on e5 (protected by d6 pawn) or retreat safely.
  // 4k3/ppp2ppp/3p4/3Qp3/8/8/PPP2PPP/4K3 w - - 0 1
  const state = fromFen('4k3/ppp2ppp/3p4/3Qp3/8/8/PPP2PPP/4K3 w - - 0 1');
  const res = chooseChessBotMove(state, 'MASTER', { timeBudgetMs: 120 });
  assert.ok(res && res.move);
  const uci = `${posToSquare(res.move.from)}${posToSquare(res.move.to)}`;
  assert.notEqual(uci, 'd5e5', 'MASTER must never blunder Queen by taking defended pawn on e5');
});

test('MASTER captures an undefended enemy Queen immediately', () => {
  // Black Queen hanging on d5, White Rook on d1 can capture it cleanly
  const state = fromFen('4k3/ppp2ppp/8/3q4/8/8/PPP2PPP/3RK3 w - - 0 1');
  const res = chooseChessBotMove(state, 'MASTER', { timeBudgetMs: 800 });
  assert.ok(res && res.move);
  assert.equal(`${posToSquare(res.move.from)}${posToSquare(res.move.to)}`, 'd1d5');
});

test('MASTER delivers K+Q vs K checkmate instead of stalemating or wandering', () => {
  // White K on f6, Q on g1, Black K on h8 -> Qg7# is mate in 1!
  const state = fromFen('7k/8/5K2/8/8/8/8/6Q1 w - - 0 1');
  const res = chooseChessBotMove(state, 'MASTER', { timeBudgetMs: 800 });
  assert.ok(res && res.move);
  const after = applyAction(state, {
    type: 'MOVE',
    actorId: 'w1',
    from: res.move.from,
    to: res.move.to
  }).state;
  assert.equal(after.status, 'CHECKMATE', `Expected CHECKMATE, got ${after.status} after ${after.moveHistory.at(-1)?.san}`);
});

test('Endgame mop-up heuristic prefers cornering enemy King when up material', () => {
  const centerKing = fromFen('8/8/8/3k4/8/4K3/8/7R w - - 0 1');
  const cornerKing = fromFen('k7/8/2K5/8/8/8/8/7R w - - 0 1');
  assert.ok(
    evaluateBoard(cornerKing.board) > evaluateBoard(centerKing.board),
    'Cornered enemy king with close friendly king should evaluate higher in endgame'
  );
});

test('MASTER does not fire opening book on custom/midgame FEN and captures hanging Rook', () => {
  const state = fromFen('4k3/ppp2ppp/8/8/3r4/8/PPP2PPP/3RK3 w - - 0 1');
  const res = chooseChessBotMove(state, 'MASTER', { timeBudgetMs: 900 });
  assert.ok(res && res.move);
  assert.equal(`${posToSquare(res.move.from)}${posToSquare(res.move.to)}`, 'd1d4');
});

test('Ludo HARD bot avoids walking high-progress token into enemy range when safe alternative exists', () => {
  const st = createLudoState(
    [
      { id: 'p1', name: 'Bot', color: 'RED', isBot: true },
      { id: 'p2', name: 'Enemy', color: 'YELLOW', isBot: false }
    ],
    { mustCaptureToEnterHome: false }
  );
  // RED token 0 at stepProgress 44 (global 44). Moving +3 lands on 47 (safe tile) -> wait let's test +2 -> 46!
  // Enemy YELLOW starts at global 26, so stepProgress 17 = global 43! Enemy at 43 threatens 44..49.
  // Put RED token 0 at stepProgress 40 (global 40, SAFE from enemy at 43) -> +4 lands on 44 (THREATENED by 43!)
  // Put RED token 1 at stepProgress 5 (global 5, safe from enemy) -> +4 lands on 9 (unthreatened!)
  st.players[0].tokens[0].stepProgress = 40;
  st.players[0].tokens[1].stepProgress = 5;
  st.players[1].tokens[0].stepProgress = 17; // global (26+17)%52 = 43
  st.diceValue = 4;
  st.validTokenIds = [st.players[0].tokens[0].id, st.players[0].tokens[1].id];

  const picked = chooseLudoBotToken(st, 'HARD', () => 0.5);
  assert.equal(picked, st.players[0].tokens[1].id, 'HARD bot should not walk step-40 token right in front of enemy');
});

test('UNO bot refuses to sabotage 2-card hand with 7-Swap against 8-card opponent', () => {
  const st = createUnoMatch({
    players: [
      { id: 'bot1', name: 'Bot', isBot: true },
      { id: 'p2', name: 'Lawan', isBot: false }
    ],
    config: { variant: 'no_mercy', enable07Rules: true }
  });
  st.status = 'PLAYING';
  st.currentPlayerIndex = 0;
  st.activeColor = 'red';
  st.discardPile = [{ id: 'top', color: 'red', value: '3' }];
  st.players[0].hand = [
    { id: 'c7', color: 'red', value: '7' },
    { id: 'c4', color: 'red', value: '4' }
  ];
  st.players[1].hand = Array.from({ length: 8 }, (_, i) => ({ id: `e${i}`, color: 'blue', value: '2' }));

  const action = decideBotAction(st, 'bot1', () => 0.5);
  assert.equal(action.type, 'play');
  assert.equal(action.cardId, 'c4', 'Bot should play 4 instead of sabotaging its 2-card hand with 7-Swap');
});

test('UNO bot eagerly plays 7-Swap when holding 7 cards against 1-card opponent', () => {
  const st = createUnoMatch({
    players: [
      { id: 'bot1', name: 'Bot', isBot: true },
      { id: 'p2', name: 'Lawan', isBot: false }
    ],
    config: { variant: 'no_mercy', enable07Rules: true }
  });
  st.status = 'PLAYING';
  st.currentPlayerIndex = 0;
  st.activeColor = 'red';
  st.discardPile = [{ id: 'top', color: 'red', value: '3' }];
  st.players[0].hand = [
    { id: 'c7', color: 'red', value: '7' },
    { id: 'c9', color: 'red', value: '9' },
    { id: 'b1', color: 'blue', value: '1' },
    { id: 'b2', color: 'blue', value: '2' },
    { id: 'g3', color: 'green', value: '3' },
    { id: 'y4', color: 'yellow', value: '4' },
    { id: 'y5', color: 'yellow', value: '5' }
  ];
  st.players[1].hand = [{ id: 'e0', color: 'blue', value: '2' }];

  const action = decideBotAction(st, 'bot1', () => 0.5);
  assert.equal(action.type, 'play');
  assert.equal(action.cardId, 'c7', 'Bot should play 7-Swap to steal opponent 1-card hand');
});
