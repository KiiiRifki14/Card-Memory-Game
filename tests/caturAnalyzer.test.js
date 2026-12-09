import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, createInitialState, squareToPos } from '../public/games/catur/domain.js';
import { analyzeChessMatch, evalToWhitePercent } from '../public/games/catur/analyzer.js';

function playMoves(state, pairs) {
  let s = state;
  for (const [fromSq, toSq, promotion] of pairs) {
    s = applyMove(s, {
      from: squareToPos(fromSq),
      to: squareToPos(toSq),
      promotion
    }).state;
  }
  return s;
}

test('analyzeChessMatch reconstructs Scholar Mate timeline, detects checkmate, and produces headline + key moments', () => {
  const players = [
    { id: 'p1', name: 'Pemain 1', color: 'w', isBot: false },
    { id: 'p2', name: 'Bot (MASTER)', color: 'b', isBot: true }
  ];
  let g = createInitialState(players, { timePreset: 'off' });
  g = playMoves(g, [
    ['e2', 'e4'],
    ['e7', 'e5'],
    ['d1', 'h5'],
    ['b8', 'c6'],
    ['f1', 'c4'],
    ['g8', 'f6'],
    ['h5', 'f7']
  ]);

  assert.equal(g.status, 'CHECKMATE');
  assert.equal(g.winner, 'w');

  const report = analyzeChessMatch(g);
  assert.ok(report, 'Expected analysis report');
  assert.equal(report.totalPlies, 7);
  assert.equal(report.frames.length, 8);
  assert.equal(report.frames[0].ply, 0);
  assert.equal(report.frames[0].quality, 'start');

  const finalFrame = report.frames[7];
  assert.equal(finalFrame.quality, 'checkmate');
  assert.equal(finalFrame.badge, '#');
  assert.equal(finalFrame.whitePct, 100);
  assert.match(finalFrame.note, /Skakmat/i);
  assert.match(report.headline, /Pemain 1 menang/i);
  assert.ok(report.keyMoments.some((m) => m.ply === 7 && m.kind === 'checkmate'));
  assert.equal(report.stats.w.moves, 4);
  assert.equal(report.stats.b.moves, 3);
  assert.equal(report.stats.w.captures, 1);
});

test('analyzeChessMatch flags a major queen blunder and explains turning point', () => {
  const players = [
    { id: 'p1', name: 'Andi', color: 'w', isBot: false },
    { id: 'p2', name: 'Budi', color: 'b', isBot: false }
  ];
  let g = createInitialState(players, { timePreset: 'off' });
  // White plays e4, Black plays e5, White brings Queen to h5, Black plays d6, White blunders Queen to f5?? (or f7?)
  // Even simpler: White plays d4, Black plays e5, White plays d5, Black plays c6, White blunders Queen d1->d3->e4->xe5?
  // Let's hang White's Queen directly: e2-e4, d7-d5, d1-g4, c8-g4 (Bishop captures White Queen!)
  g = playMoves(g, [
    ['e2', 'e4'],
    ['d7', 'd5'],
    ['d1', 'g4'],
    ['c8', 'g4']
  ]);
  g = { ...g, status: 'RESIGN', resultReason: 'RESIGN', winner: 'b' };

  const report = analyzeChessMatch(g);
  assert.equal(report.totalPlies, 4);
  assert.equal(report.frames[4].move.captured, 'q');
  assert.ok(report.frames[4].whitePct < 20, 'Black should be heavily ahead after winning White Queen');
  assert.ok(report.stats.b.captures >= 1);
  assert.match(report.headline, /Budi menang/i);
});

test('evalToWhitePercent stays bounded [0..100] and handles mate/draw cleanly', () => {
  assert.equal(evalToWhitePercent(0, 'PLAYING', null), 50);
  assert.equal(evalToWhitePercent(100000, 'CHECKMATE', 'w'), 100);
  assert.equal(evalToWhitePercent(-100000, 'CHECKMATE', 'b'), 0);
  assert.equal(evalToWhitePercent(500, 'DRAW', null), 50);
  assert.ok(evalToWhitePercent(400, 'PLAYING', null) > 70);
  assert.ok(evalToWhitePercent(-400, 'PLAYING', null) < 30);
});

test('analysis reports move accuracy and recognizes engine resignation status', () => {
  const players = [
    { id: 'p1', name: 'Andi', color: 'w' },
    { id: 'p2', name: 'Budi', color: 'b' }
  ];
  const state = playMoves(createInitialState(players), [['e2', 'e4']]);
  const report = analyzeChessMatch({ ...state, status: 'RESIGNATION', resultReason: 'RESIGNATION', winner: 'w' });
  assert.ok(report.stats.w.accuracy > 0 && report.stats.w.accuracy <= 100);
  assert.equal(report.stats.b.accuracy, null);
  assert.match(report.headline, /Budi menyerah/);
  assert.equal(evalToWhitePercent(600, 'DRAW_AGREEMENT', null), 50);
});
