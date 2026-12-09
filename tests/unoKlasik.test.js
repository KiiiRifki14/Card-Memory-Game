import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import { UnoRoomManager } from '../server/games/uno-klasik/roomManager.js';
import { UnoLocalRunner } from '../public/games/uno-klasik/localRunner.js';
import {
  UNO_COLORS,
  UNO_GAME_ID,
  callUno,
  catchUno,
  chooseWildColor,
  createUnoDeck,
  createUnoMatch,
  drawOneCard,
  getNextPlayerIndex,
  isCardPlayable,
  keepDrawnCard,
  playCard,
  playDrawnCard,
  respondToWild4,
  sanitizeViewerState,
  startUnoRound,
  surrenderPlayer,
  timeoutPlayerTurn
} from '../public/games/uno-klasik/engine.js';

function makePlayingState(playersSpec, { config = {}, topCard = { id: 'top-r5', color: 'red', value: '5' }, activeColor = 'red', currentPlayerIndex = 0, direction = 1 } = {}) {
  const match = createUnoMatch({
    players: playersSpec.map((p, i) => ({ id: p.id || `p${i + 1}`, name: p.name || `P${i + 1}`, isBot: Boolean(p.isBot) })),
    config
  });
  match.status = 'PLAYING';
  match.roundNumber = 1;
  match.activeColor = activeColor;
  match.currentPlayerIndex = currentPlayerIndex;
  match.direction = direction;
  match.discardPile = [{ ...topCard }];
  match.drawPile = createUnoDeck().slice(0, 30);
  playersSpec.forEach((spec, idx) => {
    match.players[idx].hand = (spec.hand || []).map((c) => ({ ...c }));
    match.players[idx].surrendered = Boolean(spec.surrendered);
    match.players[idx].hasCalledUno = Boolean(spec.hasCalledUno);
    match.players[idx].score = Number(spec.score) || 0;
  });
  return match;
}

describe('UNO Klasik Engine (Official Spec 10.G)', () => {
  it('allows an exact colored duplicate to jump in and advances from the jumping seat', () => {
    const exact = { id: 'exact', color: 'red', value: '5' };
    const wrongColor = { id: 'wrong-color', color: 'blue', value: '5' };
    const wrongValue = { id: 'wrong-value', color: 'red', value: '6' };
    const makeState = (enableJumpIn) => makePlayingState([
      { hand: [{ id: 'a', color: 'red', value: '1' }] },
      { hand: [exact, wrongColor, wrongValue] },
      { hand: [{ id: 'c', color: 'red', value: '3' }] }
    ], { config: { enableJumpIn } });
    assert.throws(() => playCard(makeState(false), 'p2', 'exact'), { code: 'NOT_YOUR_TURN' });
    const state = makeState(true);
    assert.deepEqual(sanitizeViewerState(state, 'p2').playableCardIds, ['exact']);
    assert.throws(() => playCard(state, 'p2', 'wrong-color'), { code: 'NOT_YOUR_TURN' });
    assert.throws(() => playCard(state, 'p2', 'wrong-value'), { code: 'NOT_YOUR_TURN' });
    state.isStackingActive = true;
    assert.throws(() => playCard(state, 'p2', 'exact'), { code: 'NOT_YOUR_TURN' });
    state.isStackingActive = false;
    playCard(state, 'p2', 'exact');
    assert.equal(state.currentPlayerIndex, 2);
    assert.equal(state.discardPile.at(-1).id, 'exact');
  });

  it('swaps with a validated manual target and uses the next active seat when omitted', () => {
    const seven = { id: 'seven', color: 'red', value: '7' };
    const makeState = (manualSevenSwap) => makePlayingState([
      { hand: [seven, { id: 'a', color: 'green', value: '1' }] },
      { hand: [{ id: 'b', color: 'blue', value: '2' }] },
      { hand: [{ id: 'c', color: 'yellow', value: '3' }] }
    ], { config: { enable07Rules: true, manualSevenSwap } });
    const state = makeState(true);
    state.status = 'WAITING_DRAWN_ACTION';
    state.drawnCardId = seven.id;
    assert.throws(() => playDrawnCard(state, 'p1', Math.random, { swapTargetId: 'p1' }), { code: 'INVALID_SWAP_TARGET' });
    assert.equal(state.status, 'WAITING_DRAWN_ACTION');
    assert.equal(state.drawnCardId, seven.id);
    playDrawnCard(state, 'p1', Math.random, { swapTargetId: 'p3' });
    assert.equal(state.lastEvent.targetId, 'p3');
    assert.equal(state.players[0].hand[0].id, 'c');
    assert.equal(state.currentPlayerIndex, 1);
    const legacy = makeState(false);
    playCard(legacy, 'p1', seven.id);
    assert.equal(legacy.lastEvent.targetId, 'p2');
  });

  it('requires each local player to reveal their hand after receiving the device', () => {
    const runner = new UnoLocalRunner();
    try {
      runner.start({ seatCount: 3, playerNames: ['Ayu', 'Bima', 'Citra'], turnSeconds: 30 });
      const concealed = runner.getViewerState();
      assert.equal(concealed.handoffPending, true);
      assert.equal(concealed.turnRemainingMs, 0);
      assert.ok(concealed.players.every((p) => !p.isBot && !('hand' in p)));
      assert.throws(() => runner.drawCard(), /Serahkan perangkat/);
      const activeId = concealed.currentPlayerId;
      runner.revealHand();
      const visible = runner.getViewerState();
      assert.deepEqual(visible.players.filter((p) => 'hand' in p).map((p) => p.id), [activeId]);
      assert.ok(visible.turnRemainingMs > 0);
      // A restored pass-and-play game hides all hands before drawing the table again.
      runner.restore(runner.state);
      assert.ok(runner.getViewerState().players.every((p) => !('hand' in p)));

      runner.restore(makePlayingState([
        { hand: [{ id: 'a', color: 'red', value: '1' }, { id: 'b', color: 'blue', value: '2' }] },
        { hand: [{ id: 'c', color: 'green', value: '3' }] }
      ]));
      runner.revealHand();
      runner.playCard('a');
      const nextTurn = runner.getViewerState();
      assert.equal(nextTurn.currentPlayerId, 'p2');
      assert.equal(nextTurn.handoffPending, true);
      assert.ok(nextTurn.players.every((p) => !('hand' in p)));
    } finally {
      runner.stop();
    }
  });

  it('1. generates exact 108-card standard deck with unique IDs', () => {
    const deck = createUnoDeck();
    assert.equal(deck.length, 108);
    assert.equal(new Set(deck.map((c) => c.id)).size, 108);

    for (const color of UNO_COLORS) {
      const ofColor = deck.filter((c) => c.color === color);
      assert.equal(ofColor.length, 25);
      assert.equal(ofColor.filter((c) => c.value === '0').length, 1);
      for (let n = 1; n <= 9; n += 1) {
        assert.equal(ofColor.filter((c) => c.value === String(n)).length, 2);
      }
      assert.equal(ofColor.filter((c) => c.value === 'skip').length, 2);
      assert.equal(ofColor.filter((c) => c.value === 'reverse').length, 2);
      assert.equal(ofColor.filter((c) => c.value === 'draw2').length, 2);
    }

    assert.equal(deck.filter((c) => c.color === 'wild' && c.value === 'wild').length, 4);
    assert.equal(deck.filter((c) => c.color === 'wild' && c.value === 'wild4').length, 4);
  });

  it('2. handles all opening card edge cases (no +4 opener, Wild, Skip, Reverse, Draw Two classic & stacking)', () => {
    // Verify across many RNG seeds that wild4 NEVER opens a round
    for (let s = 0; s < 30; s += 1) {
      let seed = s + 1;
      const seededRng = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      const match = createUnoMatch({
        players: [
          { id: 'p1', name: 'P1' },
          { id: 'p2', name: 'P2' },
          { id: 'p3', name: 'P3' }
        ]
      });
      startUnoRound(match, seededRng);
      assert.notEqual(match.discardPile[0].value, 'wild4');
      assert.equal(match.players[0].hand.length >= 7, true);
    }

    // Controlled opener tests via deck-end placement (shuffle returns unshuffled when rng = () => 0.999999 -> swap i with i!)
    // Since createUnoDeck ends with wild4-4..wild-1..blue-draw2-2.. we can test startUnoRound directly on known RNG or inspect firstActive rules:
    // Verify identity shuffle preserves deck order:
    const identityRng = () => 0.999999;

    // Case A: Wild4 at top -> returned, reshuffled, non-wild4 chosen
    const mNoWild4 = createUnoMatch({ players: [{ id: 'p1' }, { id: 'p2' }] });
    startUnoRound(mNoWild4, identityRng);
    assert.notEqual(mNoWild4.discardPile[0].value, 'wild4');

    // Now test exact opener state helpers by injecting non-mutating predictable shuffles? Better: seed-search or verify deterministic deck behavior.
    // Let's find seeds yielding each opener type in a fast loop!
    const found = {};
    for (let k = 1; k < 4000 && Object.keys(found).length < 5; k += 1) {
      let st = k;
      const rng = () => {
        st = (st * 48271) % 2147483647;
        return st / 2147483647;
      };
      const m = createUnoMatch({
        players: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }],
        config: { allowStacking: false }
      });
      startUnoRound(m, rng);
      const val = m.discardPile[0].value;
      if (['wild', 'skip', 'reverse', 'draw2'].includes(val) && !found[val]) {
        found[val] = m;
      } else if (!['wild', 'skip', 'reverse', 'draw2', 'wild4'].includes(val) && !found.num) {
        found.num = m;
      }
    }
    assert.ok(found.num && found.wild && found.skip && found.reverse && found.draw2, 'Found all opener archetypes');

    assert.equal(found.num.status, 'PLAYING');
    assert.equal(found.num.currentPlayerIndex, 0);

    assert.equal(found.wild.status, 'CHOOSING_COLOR');
    assert.equal(found.wild.activeColor, null);
    assert.equal(found.wild.currentPlayerIndex, 0);
    chooseWildColor(found.wild, 'p1', 'blue');
    assert.equal(found.wild.status, 'PLAYING');
    assert.equal(found.wild.activeColor, 'blue');
    assert.equal(found.wild.currentPlayerIndex, 0);

    assert.equal(found.skip.status, 'PLAYING');
    assert.equal(found.skip.currentPlayerIndex, 1); // p1 skipped -> p2

    assert.equal(found.reverse.status, 'PLAYING');
    assert.equal(found.reverse.direction, -1);
    assert.equal(found.reverse.currentPlayerIndex, 2); // dealer (idx 2) goes first

    assert.equal(found.draw2.status, 'PLAYING');
    assert.equal(found.draw2.players[0].hand.length, 9); // first player took 2
    assert.equal(found.draw2.currentPlayerIndex, 1); // first player skipped

    // Test Draw Two opener with allowStacking: true using same RNG seed as found.draw2
    // Verify via fresh search for draw2 with allowStacking: true
    let stackDraw2State = null;
    for (let k = 1; k < 2000; k += 1) {
      let st = k;
      const rng = () => {
        st = (st * 48271) % 2147483647;
        return st / 2147483647;
      };
      const m = createUnoMatch({
        players: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }],
        config: { allowStacking: true }
      });
      startUnoRound(m, rng);
      if (m.discardPile[0].value === 'draw2') {
        stackDraw2State = m;
        break;
      }
    }
    assert.ok(stackDraw2State);
    assert.equal(stackDraw2State.isStackingActive, true);
    assert.equal(stackDraw2State.pendingDrawCount, 2);
    assert.equal(stackDraw2State.currentPlayerIndex, 0);
    assert.equal(stackDraw2State.players[0].hand.length, 7);
  });

  it('3. treats Reverse as Skip in 2-player games AND when 1 of 3 players surrendered', () => {
    const twoP = makePlayingState([
      { id: 'p1', hand: [{ id: 'r-rev', color: 'red', value: 'reverse' }, { id: 'r1', color: 'red', value: '1' }] },
      { id: 'p2', hand: [{ id: 'r2', color: 'red', value: '2' }] }
    ]);
    playCard(twoP, 'p1', 'r-rev');
    assert.equal(twoP.currentPlayerIndex, 0); // P1 plays again!

    const threeWithSurrender = makePlayingState([
      { id: 'p1', hand: [{ id: 'r-rev', color: 'red', value: 'reverse' }, { id: 'r1', color: 'red', value: '1' }] },
      { id: 'p2', surrendered: true, hand: [] },
      { id: 'p3', hand: [{ id: 'r3', color: 'red', value: '3' }] }
    ]);
    playCard(threeWithSurrender, 'p1', 'r-rev');
    assert.equal(threeWithSurrender.currentPlayerIndex, 0); // Only 2 active (p1 & p3) -> Reverse = Skip!
  });

  it('4. enforces Draw 1 card + WAITING_DRAWN_ACTION (only drawn card playable or Keep/Pass)', () => {
    const state = makePlayingState([
      {
        id: 'p1',
        hand: [
          { id: 'r2', color: 'red', value: '2' },
          { id: 'g9', color: 'green', value: '9' }
        ]
      },
      { id: 'p2', hand: [{ id: 'b1', color: 'blue', value: '1' }] }
    ]);
    // Push playable blue 5 on top of drawPile, and unplayable blue 8 under it
    state.drawPile = [
      { id: 'b8', color: 'blue', value: '8' },
      { id: 'r7', color: 'red', value: '7' }
    ];

    drawOneCard(state, 'p1');
    assert.equal(state.status, 'WAITING_DRAWN_ACTION');
    assert.equal(state.drawnCardId, 'r7');

    // Trying to play another hand card ('r2') while WAITING_DRAWN_ACTION must fail
    assert.throws(() => playCard(state, 'p1', 'r2'), { statusCode: 409 });

    // Playing drawn card succeeds and moves turn
    playDrawnCard(state, 'p1');
    assert.equal(state.status, 'PLAYING');
    assert.equal(state.discardPile[state.discardPile.length - 1].id, 'r7');
    assert.equal(state.currentPlayerIndex, 1);

    // P2 draws unplayable yellow 4 -> auto-ends turn back to P1
    state.drawPile.push({ id: 'y4', color: 'yellow', value: '4' });
    drawOneCard(state, 'p2');
    assert.equal(state.status, 'PLAYING');
    assert.equal(state.currentPlayerIndex, 0);

    // P1 draws playable green 7 -> chooses Keep
    state.drawPile.push({ id: 'g7', color: 'green', value: '7' });
    drawOneCard(state, 'p1');
    assert.equal(state.status, 'WAITING_DRAWN_ACTION');
    keepDrawnCard(state, 'p1');
    assert.equal(state.status, 'PLAYING');
    assert.equal(state.currentPlayerIndex, 1);
    assert.ok(state.players[0].hand.some((c) => c.id === 'g7'));
  });

  it('5. reshuffles card-by-card during penalties and stops safely if draw + discard completely exhausted', () => {
    const state = makePlayingState([
      { id: 'p1', hand: [{ id: 'r2', color: 'red', value: 'draw2' }, { id: 'g1', color: 'green', value: '1' }] },
      { id: 'p2', hand: [{ id: 'b1', color: 'blue', value: '1' }] }
    ]);
    // Only 1 card in drawPile and 2 discarded beneath topCard -> +2 must trigger reshuffle cleanly
    state.discardPile = [
      { id: 'old-1', color: 'blue', value: '3' },
      { id: 'top-r5', color: 'red', value: '5' }
    ];
    state.drawPile = [{ id: 'only-draw', color: 'yellow', value: '4' }];

    playCard(state, 'p1', 'r2');
    assert.equal(state.players[1].hand.length, 3); // 1 original + 2 drawn
    assert.equal(state.discardPile.length, 1); // Reshuffled old discards leaving only topCard ('r2')
    assert.equal(state.drawPile.length, 1); // 1 recycled card left in drawPile

    // Extreme exhaustion: drawPile empty AND discardPile has only 1 topCard -> drawOneCard passes without crash!
    state.drawPile = [];
    state.discardPile = [{ id: 'sole-top', color: 'red', value: '9' }];
    state.activeColor = 'red';
    state.currentPlayerIndex = 1;
    drawOneCard(state, 'p2');
    assert.equal(state.status, 'PLAYING');
    assert.equal(state.currentPlayerIndex, 0);
  });

  it('6. enforces +4 Challenge (classic & stacking) plus immediate win on last card +4', () => {
    // Classic bluff caught (P1 holds active red card before playing wild4)
    const classicBluff = makePlayingState(
      [
        {
          id: 'p1',
          hand: [
            { id: 'w4', color: 'wild', value: 'wild4' },
            { id: 'r3', color: 'red', value: '3' },
            { id: 'b2', color: 'blue', value: '2' }
          ]
        },
        { id: 'p2', hand: [{ id: 'y1', color: 'yellow', value: '1' }, { id: 'g1', color: 'green', value: '1' }] }
      ],
      { config: { wildDraw4Rule: 'challenge', allowStacking: false }, activeColor: 'red' }
    );
    playCard(classicBluff, 'p1', 'w4');
    assert.equal(classicBluff.status, 'CHOOSING_COLOR');
    chooseWildColor(classicBluff, 'p1', 'green');
    assert.equal(classicBluff.status, 'CHALLENGE_WD4');
    assert.equal(classicBluff.challengeEligible, false); // strict spec 9.1: challengeEligible stays false in classic mode

    // Redacted viewer view for victim hides wasIllegal!
    const redactedForP2 = sanitizeViewerState(classicBluff, 'p2');
    assert.equal(redactedForP2.pendingChallenge.wasIllegal, undefined);

    respondToWild4(classicBluff, 'p2', 'challenge');
    assert.equal(classicBluff.status, 'PLAYING');
    assert.equal(classicBluff.players[0].hand.length, 6); // offender caught -> +4 penalty!
    assert.equal(classicBluff.currentPlayerIndex, 1); // victim plays!

    // Legal +4 challenged -> victim fails & draws 6 cards
    const legalFail = makePlayingState(
      [
        {
          id: 'p1',
          hand: [
            { id: 'w4', color: 'wild', value: 'wild4' },
            { id: 'b2', color: 'blue', value: '2' } // NO red card!
          ]
        },
        { id: 'p2', hand: [{ id: 'y1', color: 'yellow', value: '1' }] }
      ],
      { config: { wildDraw4Rule: 'challenge', allowStacking: false }, activeColor: 'red' }
    );
    playCard(legalFail, 'p1', 'w4');
    chooseWildColor(legalFail, 'p1', 'blue');
    respondToWild4(legalFail, 'p2', 'challenge');
    assert.equal(legalFail.players[1].hand.length, 7); // 1 + 6 penalty
    assert.equal(legalFail.currentPlayerIndex, 0); // p2 skipped -> back to p1

    // Last card +4 wins immediately with NO Challenge or Color pick
    const lastCardW4 = makePlayingState(
      [
        { id: 'p1', hand: [{ id: 'w4', color: 'wild', value: 'wild4' }] },
        { id: 'p2', hand: [{ id: 'y9', color: 'yellow', value: '9' }] }
      ],
      { config: { wildDraw4Rule: 'challenge', gameMode: 'quick' } }
    );
    playCard(lastCardW4, 'p1', 'w4');
    assert.equal(lastCardW4.status, 'GAME_OVER');
    assert.equal(lastCardW4.winnerId, 'p1');

    // Stacking +4 from CHALLENGE_WD4 transitions CHALLENGE_WD4 -> CHOOSING_COLOR -> PLAYING with pendingDrawCount=8
    const stackWd4 = makePlayingState(
      [
        { id: 'p1', hand: [{ id: 'w4-a', color: 'wild', value: 'wild4' }, { id: 'b2', color: 'blue', value: '2' }] },
        { id: 'p2', hand: [{ id: 'w4-b', color: 'wild', value: 'wild4' }, { id: 'y2', color: 'yellow', value: '2' }] },
        { id: 'p3', hand: [{ id: 'g3', color: 'green', value: '3' }] }
      ],
      { config: { wildDraw4Rule: 'challenge', allowStacking: true }, activeColor: 'red' }
    );
    playCard(stackWd4, 'p1', 'w4-a');
    chooseWildColor(stackWd4, 'p1', 'blue');
    assert.equal(stackWd4.status, 'CHALLENGE_WD4');
    assert.equal(stackWd4.challengeEligible, true);
    respondToWild4(stackWd4, 'p2', 'stack');
    assert.equal(stackWd4.status, 'CHOOSING_COLOR');
    chooseWildColor(stackWd4, 'p2', 'yellow');
    assert.equal(stackWd4.status, 'PLAYING');
    assert.equal(stackWd4.pendingDrawCount, 8);
    assert.equal(stackWd4.challengeEligible, false);
    assert.equal(stackWd4.currentPlayerIndex, 2);
  });

  it('7. enforces strict +4 lock normally while allowing +4 defense in Stacking mode', () => {
    const strictState = makePlayingState(
      [
        {
          id: 'p1',
          hand: [
            { id: 'w4', color: 'wild', value: 'wild4' },
            { id: 'r8', color: 'red', value: '8' }
          ]
        },
        { id: 'p2', hand: [{ id: 'b1', color: 'blue', value: '1' }] }
      ],
      { config: { wildDraw4Rule: 'strict', allowStacking: true }, activeColor: 'red' }
    );
    assert.equal(isCardPlayable({ id: 'w4', color: 'wild', value: 'wild4' }, strictState.players[0].hand, strictState), false);
    assert.throws(() => playCard(strictState, 'p1', 'w4'), { statusCode: 400 });

    // During active stacking penalty, +4 IS allowed even under strict rule!
    strictState.isStackingActive = true;
    strictState.pendingDrawCount = 2;
    strictState.discardPile.push({ id: 'b-d2', color: 'blue', value: 'draw2' });
    assert.equal(isCardPlayable({ id: 'w4', color: 'wild', value: 'wild4' }, strictState.players[0].hand, strictState), true);
  });

  it('8. preserves 2-card UNO pre-call, resets on draw, closes catch window, and holds 2s auto-penalty', () => {
    const unoState = makePlayingState([
      {
        id: 'p1',
        hand: [
          { id: 'r4', color: 'red', value: '4' },
          { id: 'g7', color: 'green', value: '7' }
        ]
      },
      { id: 'p2', hand: [{ id: 'r9', color: 'red', value: '9' }, { id: 'b1', color: 'blue', value: '1' }] },
      { id: 'p3', hand: [{ id: 'r1', color: 'red', value: '1' }, { id: 'r2', color: 'red', value: '2' }] }
    ]);

    // Pre-call at 2 cards MUST survive discarding to 1 card
    callUno(unoState, 'p1');
    assert.equal(unoState.players[0].hasCalledUno, true);
    playCard(unoState, 'p1', 'r4');
    assert.equal(unoState.players[0].hand.length, 1);
    assert.equal(unoState.players[0].hasCalledUno, true);
    assert.equal(unoState.unoVulnerablePlayerId, null);

    // P2 plays without UNO -> vulnerable! Self-catch blocked; P1 catches -> +2 penalty & reset hasCalledUno
    playCard(unoState, 'p2', 'r9');
    assert.equal(unoState.unoVulnerablePlayerId, 'p2');
    assert.throws(() => catchUno(unoState, 'p2', 'p2'), { statusCode: 400 });

    catchUno(unoState, 'p1', 'p2');
    assert.equal(unoState.players[1].hand.length, 3);
    assert.equal(unoState.players[1].hasCalledUno, false);
    assert.equal(unoState.unoVulnerablePlayerId, null);

    // Next voluntary action by P1 closes P3's catch window automatically if un-caught
    playCard(unoState, 'p3', 'r1'); // P3 drops to 1 card & forgets UNO
    assert.equal(unoState.unoVulnerablePlayerId, 'p3');
    drawOneCard(unoState, 'p1');
    assert.equal(unoState.unoVulnerablePlayerId, null);
    assert.equal(unoState.players[0].hasCalledUno, false); // Reset hasCalledUno when drawing card!
  });

  it('9. calculates 500-point scoring including last-card penalty & stops on single remaining active player', () => {
    const scoreState = makePlayingState(
      [
        { id: 'p1', score: 420, hand: [{ id: 'r-d2', color: 'red', value: 'draw2' }] },
        { id: 'p2', score: 100, hand: [{ id: 'b1', color: 'blue', value: '1' }] }
      ],
      { config: { gameMode: 'points500', allowStacking: false } }
    );
    scoreState.drawPile = [
      { id: 'p-skip', color: 'blue', value: 'skip' }, // 20 pts
      { id: 'p-w4', color: 'wild', value: 'wild4' } // 50 pts
    ];
    // Last card +2 forces p2 to draw 2 before counting: 1 + 50 + 20 = 71 pts -> total 491 (< 500 -> ROUND_OVER)
    playCard(scoreState, 'p1', 'r-d2');
    assert.equal(scoreState.status, 'ROUND_OVER');
    assert.equal(scoreState.players[0].score, 491);

    // Next round starts with rotated dealer & 108 fresh cards
    startUnoRound(scoreState, Math.random, { rotateDealer: true });
    assert.equal(scoreState.roundNumber, 2);

    // If 1 active player remains during points500 after surrender -> entire match GAME_OVER
    surrenderPlayer(scoreState, 'p2');
    assert.equal(scoreState.status, 'GAME_OVER');
    assert.equal(scoreState.winnerId, 'p1');
  });

  it('10. enforces Stacking chain rules (+2 -> +2/+4, rejects +2 on +4, challengeEligible once) & allowStacking=false', () => {
    const st = makePlayingState(
      [
        { id: 'p1', hand: [{ id: 'r-d2', color: 'red', value: 'draw2' }, { id: 'g1', color: 'green', value: '1' }] },
        {
          id: 'p2',
          hand: [
            { id: 'b-d2', color: 'blue', value: 'draw2' },
            { id: 'w4-a', color: 'wild', value: 'wild4' },
            { id: 'y5', color: 'yellow', value: '5' }
          ]
        },
        {
          id: 'p3',
          hand: [
            { id: 'g-d2', color: 'green', value: 'draw2' },
            { id: 'w4-b', color: 'wild', value: 'wild4' },
            { id: 'r9', color: 'red', value: '9' }
          ]
        }
      ],
      { config: { allowStacking: true, wildDraw4Rule: 'challenge' } }
    );

    playCard(st, 'p1', 'r-d2');
    assert.equal(st.isStackingActive, true);
    assert.equal(st.pendingDrawCount, 2);
    assert.equal(st.challengeEligible, false);

    // P2 escalates +2 with +4
    playCard(st, 'p2', 'w4-a');
    assert.equal(st.status, 'CHOOSING_COLOR');
    chooseWildColor(st, 'p2', 'green');
    // Since chain already started (+2 -> +4), Challenge MUST be disabled!
    assert.equal(st.status, 'PLAYING');
    assert.equal(st.pendingDrawCount, 6);
    assert.equal(st.challengeEligible, false);

    // P3 CANNOT stack +2 on top of +4, CAN stack +4 on top of +4!
    assert.throws(() => playCard(st, 'p3', 'g-d2'), { statusCode: 400 });
    playCard(st, 'p3', 'w4-b');
    chooseWildColor(st, 'p3', 'yellow');
    assert.equal(st.pendingDrawCount, 10);

    // When allowStacking: false, isStackingActive NEVER becomes true
    const classic = makePlayingState(
      [
        { id: 'p1', hand: [{ id: 'r-d2', color: 'red', value: 'draw2' }, { id: 'r1', color: 'red', value: '1' }] },
        { id: 'p2', hand: [{ id: 'b-d2', color: 'blue', value: 'draw2' }] }
      ],
      { config: { allowStacking: false } }
    );
    playCard(classic, 'p1', 'r-d2');
    assert.equal(classic.isStackingActive, false);
  });

  it('11. never produces negative index when direction=-1 from 0 and skips surrendered seats cleanly', () => {
    const players = [
      { id: 'p1', surrendered: false },
      { id: 'p2', surrendered: true },
      { id: 'p3', surrendered: false },
      { id: 'p4', surrendered: false }
    ];
    const prevFromZero = getNextPlayerIndex(players, 0, -1, 1);
    assert.equal(prevFromZero, 3);
    const skipReverseFromZero = getNextPlayerIndex(players, 0, -1, 2);
    assert.equal(skipReverseFromZero, 2); // p0 -> p3 (1) -> p2 (2)
    const forwardSkipSurrendered = getNextPlayerIndex(players, 0, 1, 1);
    assert.equal(forwardSkipSurrendered, 2); // Skips surrendered p2 (idx 1)
  });
});

describe('UNO Klasik Online Server, Security, Tickets & Timeouts', () => {
  it('honors Jump-In and manual 7 Swap through the authenticated room action', () => {
    const manager = new UnoRoomManager();
    try {
      const host = manager.createRoom({
        hostName: 'Host', maxPlayers: 3, variant: 'custom', turnSeconds: 0,
        enable07Rules: true, enableJumpIn: true, manualSevenSwap: true
      });
      const code = host.room.code;
      const player = manager.joinRoom({ code, guestName: 'Bima' });
      const opponent = manager.joinRoom({ code, guestName: 'Citra' });
      const room = manager.rooms.get(code);
      const fixture = makePlayingState([
        { id: host.playerId, hand: [{ id: 'a', color: 'red', value: '1' }] },
        { id: player.playerId, hand: [{ id: 'exact', color: 'red', value: '7' }, { id: 'b', color: 'blue', value: '2' }] },
        { id: opponent.playerId, hand: [{ id: 'c', color: 'green', value: '3' }] }
      ], { config: room.state.config, topCard: { id: 'top', color: 'red', value: '7' } });
      room.state = fixture;
      const args = { code, playerId: player.playerId, playerToken: player.playerToken, cardId: 'exact', swapTargetId: host.playerId };
      assert.throws(() => manager.play({ ...args, expectedVersion: fixture.stateVersion - 1 }), { code: 'VERSION_CONFLICT' });
      const updated = manager.play({ ...args, expectedVersion: fixture.stateVersion });
      assert.equal(updated.currentPlayerId, opponent.playerId);
      assert.equal(updated.lastEvent.targetId, host.playerId);
      assert.deepEqual(updated.players.find((p) => p.id === player.playerId).hand.map((c) => c.id), ['a']);
      assert.ok(updated.players.filter((p) => p.id !== player.playerId).every((p) => !('hand' in p)));
    } finally {
      manager.dispose();
    }
  });

  it('12. requires X-Player-Token, enforces single-use 30s SSE tickets, and redacts secret state', async () => {
    const memManager = new RoomManager();
    const unoManager = new UnoRoomManager({ sseTicketTtlMs: 35, botDelayMs: 25, turnTimeoutMs: 0 });
    const server = createAppServer(memManager, { unoRoomManager: unoManager, disableRateLimit: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    let sseReq = null;
    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const createRes = await fetch(`${base}/api/uno/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'Alice', maxPlayers: 2 })
      });
      assert.equal(createRes.status, 201);
      const host = await createRes.json();
      assert.ok(host.playerToken && host.playerToken.length >= 24);

      const joinRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'Bob', expectedGameId: UNO_GAME_ID })
      });
      assert.equal(joinRes.status, 200);
      const guest = await joinRes.json();

      // Mark guest ready before starting
      const readyRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/ready`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': guest.playerToken },
        body: JSON.stringify({ playerId: guest.playerId, ready: true })
      });
      assert.equal(readyRes.status, 200);

      // Start game
      const startRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': host.playerToken },
        body: JSON.stringify({ playerId: host.playerId })
      });
      assert.equal(startRes.status, 200);

      // Missing token or using Bob's token to impersonate Alice MUST fail
      const noTokenRes = await fetch(`${base}/api/uno/rooms/${host.room.code}?playerId=${host.playerId}`);
      assert.equal(noTokenRes.status, 401);
      const stolenIdRes = await fetch(`${base}/api/uno/rooms/${host.room.code}?playerId=${host.playerId}`, {
        headers: { 'X-Player-Token': guest.playerToken }
      });
      assert.equal(stolenIdRes.status, 401);

      // URL ?token=... MUST be rejected
      const tokenInQueryRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/events?token=${guest.playerToken}`);
      assert.equal(tokenInQueryRes.status, 401);

      // Expired SSE ticket MUST be rejected
      const expTicketRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/sse-ticket`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': guest.playerToken },
        body: JSON.stringify({ playerId: guest.playerId })
      });
      const expTicket = await expTicketRes.json();
      await delay(55);

      const expStreamStates = [];
      await new Promise((resolve) => {
        http.get(`${base}/api/uno/rooms/${host.room.code}/events?ticket=${encodeURIComponent(expTicket.ticket)}`, (res) => {
          let buf = '';
          res.setEncoding('utf8');
          res.on('data', (c) => { buf += c; });
          res.on('end', () => {
            expStreamStates.push(buf);
            resolve();
          });
        });
      });
      assert.ok(expStreamStates[0].includes('event: error'), 'Expired SSE ticket rejected');

      // Valid ticket works ONCE and reveals ONLY Bob's hand (never Alice's hand or drawPile or seed)
      const ticketRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/sse-ticket`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': guest.playerToken },
        body: JSON.stringify({ playerId: guest.playerId })
      });
      const { ticket } = await ticketRes.json();

      const ssePayloads = [];
      await new Promise((resolve, reject) => {
        sseReq = http.get(`${base}/api/uno/rooms/${host.room.code}/events?ticket=${encodeURIComponent(ticket)}`, (res) => {
          assert.equal(res.statusCode, 200);
          let buf = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            buf += chunk;
            const blocks = buf.split('\n\n');
            buf = blocks.pop() || '';
            for (const block of blocks) {
              const line = block.split('\n').find((l) => l.startsWith('data: '));
              if (line) ssePayloads.push(JSON.parse(line.slice(6)));
            }
            if (ssePayloads.length >= 1) resolve();
          });
          res.on('error', reject);
        });
        sseReq.on('error', reject);
      });

      const bobView = ssePayloads[0];
      assert.equal(bobView.drawPile, undefined);
      assert.equal(bobView.seed, undefined);
      assert.equal(bobView.players[0].hand, undefined); // Alice's hand hidden!
      assert.ok(Array.isArray(bobView.players[1].hand)); // Bob sees own hand!

      // Second use of the exact same ticket MUST fail
      const reuseOutput = [];
      await new Promise((resolve) => {
        http.get(`${base}/api/uno/rooms/${host.room.code}/events?ticket=${encodeURIComponent(ticket)}`, (res) => {
          let buf = '';
          res.setEncoding('utf8');
          res.on('data', (c) => { buf += c; });
          res.on('end', () => {
            reuseOutput.push(buf);
            resolve();
          });
        });
      });
      assert.ok(reuseOutput[0].includes('event: error'), 'Reused SSE ticket rejected');
    } finally {
      if (sseReq) sseReq.destroy();
      memManager.dispose();
      unoManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('13. blocks double-click expectedVersion conflicts (409) while catch succeeds even after stateVersion bumps', async () => {
    const memManager = new RoomManager();
    const unoManager = new UnoRoomManager({ autoPenaltyDelayMs: 45, turnTimeoutMs: 0 });
    const server = createAppServer(memManager, { unoRoomManager: unoManager, disableRateLimit: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      const host = await (await fetch(`${base}/api/uno/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'Host', maxPlayers: 2 })
      })).json();
      const guest = await (await fetch(`${base}/api/uno/rooms/${host.room.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'Guest' })
      })).json();
      await fetch(`${base}/api/uno/rooms/${host.room.code}/ready`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': guest.playerToken },
        body: JSON.stringify({ playerId: guest.playerId, ready: true })
      });
      await fetch(`${base}/api/uno/rooms/${host.room.code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': host.playerToken },
        body: JSON.stringify({ playerId: host.playerId })
      });

      const rawRoom = unoManager.rooms.get(host.room.code);
      rawRoom.state.status = 'PLAYING';
      rawRoom.state.activeColor = 'red';
      rawRoom.state.currentPlayerIndex = 0;
      rawRoom.state.discardPile = [{ id: 'top-r1', color: 'red', value: '1' }];
      rawRoom.state.players[0].hand = [
        { id: 'r-d2', color: 'red', value: 'draw2' },
        { id: 'r3', color: 'red', value: '3' }
      ];
      rawRoom.state.players[1].hand = [{ id: 'b5', color: 'blue', value: '5' }];
      const staleVersion = rawRoom.state.stateVersion;

      // Play classic +2 dropping Host to 1 card without UNO -> 2s auto-penalty deferred!
      const pRes1 = await fetch(`${base}/api/uno/rooms/${host.room.code}/play`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': host.playerToken },
        body: JSON.stringify({ playerId: host.playerId, cardId: 'r-d2', expectedVersion: staleVersion })
      });
      assert.equal(pRes1.status, 200);

      // Duplicate tap with staleVersion MUST hit 409 Conflict
      const dupRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/play`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': host.playerToken },
        body: JSON.stringify({ playerId: host.playerId, cardId: 'r3', expectedVersion: staleVersion })
      });
      assert.equal(dupRes.status, 409);

      // Guest taps Catch UNO during auto-penalty window (WITHOUT expectedVersion!) -> succeeds even though stateVersion already bumped!
      const catchRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/catch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': guest.playerToken },
        body: JSON.stringify({ playerId: guest.playerId, targetId: host.playerId })
      });
      assert.equal(catchRes.status, 200);
      assert.equal(rawRoom.state.players[0].hand.length, 3); // Host got +2 caught penalty

      // Wait for deferred auto-penalty timer to finish -> Guest takes +2 from classic draw2 and turn advances
      await delay(75);
      assert.equal(rawRoom.state.players[1].hand.length, 3);
    } finally {
      memManager.dispose();
      unoManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('14. prevents frozen tables on disconnected timeout, handles both CHALLENGE_WD4 exit cases, and migrates Host for nextRound/rematch', async () => {
    const unoManager = new UnoRoomManager({ turnTimeoutMs: 45, autoPenaltyDelayMs: 25, botDelayMs: 20 });
    try {
      const p1 = unoManager.createRoom({ hostName: 'HostA', maxPlayers: 3, gameMode: 'points500', allowStacking: false });
      const p2 = unoManager.joinRoom({ code: p1.room.code, guestName: 'GuestB' });
      const p3 = unoManager.joinRoom({ code: p1.room.code, guestName: 'GuestC' });
      unoManager.setReady({ code: p1.room.code, playerId: p2.playerId, playerToken: p2.playerToken, ready: true });
      unoManager.setReady({ code: p1.room.code, playerId: p3.playerId, playerToken: p3.playerToken, ready: true });

      unoManager.startGame({ code: p1.room.code, playerId: p1.playerId, playerToken: p1.playerToken });
      const room = unoManager.rooms.get(p1.room.code);
      room.state.status = 'PLAYING';
      room.state.direction = 1;
      room.state.pendingEffectCardId = null;
      room.state.activeColor = 'red';
      room.state.currentPlayerIndex = 1; // P2's turn while connected: false
      room.state.players[1].connected = false;
      room.state.players[1].hand = [{ id: 'g1', color: 'green', value: '1' }];
      room.state.drawPile = [{ id: 'g2', color: 'green', value: '2' }, { id: 'b3', color: 'blue', value: '3' }];
      unoManager._syncTimers(room);

      // Timeout #1: auto draw+keep moves turn cleanly to P3
      await delay(70);
      assert.equal(room.state.players[1].consecutiveTimeouts, 1);
      assert.equal(room.state.currentPlayerIndex, 2);

      // Force back to P2 to verify Timeout #2 escalates to surrendered!
      room.state.currentPlayerIndex = 1;
      unoManager._syncTimers(room);
      await delay(70);
      assert.equal(room.state.players[1].surrendered, true);

      // Test both CHALLENGE_WD4 exit cases in a fresh 3P room
      const r2Host = unoManager.createRoom({ hostName: 'H1', maxPlayers: 3, wildDraw4Rule: 'challenge' });
      const r2P2 = unoManager.joinRoom({ code: r2Host.room.code, guestName: 'H2' });
      const r2P3 = unoManager.joinRoom({ code: r2Host.room.code, guestName: 'H3' });
      unoManager.setReady({ code: r2Host.room.code, playerId: r2P2.playerId, playerToken: r2P2.playerToken, ready: true });
      unoManager.setReady({ code: r2Host.room.code, playerId: r2P3.playerId, playerToken: r2P3.playerToken, ready: true });
      unoManager.startGame({ code: r2Host.room.code, playerId: r2Host.playerId, playerToken: r2Host.playerToken });
      const room2 = unoManager.rooms.get(r2Host.room.code);
      room2.state.status = 'PLAYING';
      room2.state.direction = 1;
      room2.state.pendingEffectCardId = null;
      room2.state._pendingWild4Meta = null;
      room2.state.isStackingActive = false;
      room2.state.pendingDrawCount = 0;
      room2.state.activeColor = 'red';
      room2.state.currentPlayerIndex = 0;
      room2.state.discardPile = [{ id: 'top-r1', color: 'red', value: '1' }];
      room2.state.players[0].hand = [{ id: 'w4-1', color: 'wild', value: 'wild4' }, { id: 'b9', color: 'blue', value: '9' }];
      room2.state.players[1].hand = [{ id: 'y1', color: 'yellow', value: '1' }, { id: 'y2', color: 'yellow', value: '2' }];
      room2.state.players[2].hand = [{ id: 'g1', color: 'green', value: '1' }];

      // Case A: Offender surrenders during CHALLENGE_WD4 -> victim plays normal with 0 penalty!
      unoManager.play({ code: r2Host.room.code, playerId: r2Host.playerId, playerToken: r2Host.playerToken, cardId: 'w4-1' });
      unoManager.chooseColor({ code: r2Host.room.code, playerId: r2Host.playerId, playerToken: r2Host.playerToken, color: 'green' });
      assert.equal(room2.state.status, 'CHALLENGE_WD4');

      // Host leaves mid-CHALLENGE_WD4 -> H2 becomes new Host, CHALLENGE_WD4 cancels with 0 penalty for H2, and Host is removed from room players!
      unoManager.leaveRoom({ code: r2Host.room.code, playerId: r2Host.playerId, playerToken: r2Host.playerToken });
      assert.equal(room2.state.status, 'PLAYING');
      assert.equal(room2.state.players.some((p) => p.id === r2Host.playerId), false);
      assert.equal(room2.state.players.length, 2);
      assert.equal(room2.state.players[room2.state.currentPlayerIndex].id, r2P2.playerId); // Victim H2 plays!
      assert.equal(room2.state.players[0].hand.length, 2); // No penalty taken!
      assert.equal(room2.hostPlayerId, r2P2.playerId); // Host migrated to H2!

      // Non-host H3 cannot start nextRound or rematch; promoted Host H2 can!
      room2.state.status = 'ROUND_OVER';
      assert.throws(
        () => unoManager.nextRound({ code: r2Host.room.code, playerId: r2P3.playerId, playerToken: r2P3.playerToken }),
        { statusCode: 403 }
      );
      const nextR = unoManager.nextRound({ code: r2Host.room.code, playerId: r2P2.playerId, playerToken: r2P2.playerToken });
      assert.equal(nextR.roundNumber, 2);

      // In 2-player live match (round 2 already PLAYING), leaving counts as surrender (survivor wins -> GAME_OVER) AND removes leaver from room players
      unoManager.leaveRoom({ code: r2Host.room.code, playerId: r2P3.playerId, playerToken: r2P3.playerToken });
      assert.equal(room2.state.status, 'GAME_OVER');
      assert.equal(room2.state.winnerId, r2P2.playerId);
      assert.equal(room2.state.players.length, 1);
      assert.equal(room2.state.players[0].id, r2P2.playerId);

      // End game -> rematch transitions GAME_OVER -> LOBBY
      const backToLobby = unoManager.rematch({ code: r2Host.room.code, playerId: r2P2.playerId, playerToken: r2P2.playerToken });
      assert.equal(backToLobby.status, 'LOBBY');
    } finally {
      unoManager.dispose();
    }
  });

  it('15. rate-limits info/join lookups, limits info metadata, and blocks cross-game joins', async () => {
    const memManager = new RoomManager();
    const unoManager = new UnoRoomManager({ turnTimeoutMs: 0 });
    const server = createAppServer(memManager, { unoRoomManager: unoManager });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      const host = await (await fetch(`${base}/api/uno/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'RahasiaHost', gameMode: 'points500' })
      })).json();

      // Verify minimal metadata (no player names, no config)
      const infoRes = await fetch(`${base}/api/uno/rooms/${host.room.code}/info`);
      assert.equal(infoRes.status, 200);
      const { info } = await infoRes.json();
      assert.deepEqual(Object.keys(info).sort(), ['code', 'gameId', 'gameName', 'maxPlayers', 'playerCount', 'status']);
      assert.equal(info.gameId, UNO_GAME_ID);

      // Cross-game join rejection: Meja Memori code into UNO join -> 400
      const memHost = await (await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'MemHost' })
      })).json();
      const crossJoinRes = await fetch(`${base}/api/uno/rooms/${memHost.room.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'Tamu', expectedGameId: UNO_GAME_ID })
      });
      assert.equal(crossJoinRes.status, 400);

      // Rate limit lookup/join bursts (> 20 hits/min -> 429)
      let hit429 = false;
      for (let i = 0; i < 25; i += 1) {
        const res = await fetch(`${base}/api/uno/rooms/${host.room.code}/info`);
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true);
    } finally {
      memManager.dispose();
      unoManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('16. skips turn without playing or drawing on turn timeout even when player has playable cards', () => {
    const state = makePlayingState(
      [
        {
          id: 'p1',
          name: 'P1',
          hand: [
            { id: 'r7', color: 'red', value: '7' }, // playable matching red
            { id: 'w1', color: 'wild', value: 'wild' } // playable wild
          ]
        },
        { id: 'p2', name: 'P2', hand: [{ id: 'b2', color: 'blue', value: '2' }] },
        { id: 'p3', name: 'P3', hand: [{ id: 'g3', color: 'green', value: '3' }] }
      ],
      { topCard: { id: 'top-r5', color: 'red', value: '5' }, activeColor: 'red', currentPlayerIndex: 0 }
    );

    const viewBefore = sanitizeViewerState(state, 'p1');
    assert.equal(viewBefore.playableCardIds.length, 2);

    timeoutPlayerTurn(state, 'p1');
    assert.equal(state.players[0].hand.length, 2); // No card played, no card drawn
    assert.equal(state.discardPile[state.discardPile.length - 1].id, 'top-r5');
    assert.equal(state.currentPlayerIndex, 1); // Skipped cleanly to P2
    assert.equal(state.lastEvent.type, 'turn_timeout');
    assert.equal(state.lastEvent.skippedPlayerId, 'p1');
  });

  it('17. validates and broadcasts player emotes over SSE without mutating game stateVersion', () => {
    const unoManager = new UnoRoomManager();
    try {
      const host = unoManager.createRoom({ hostName: 'Kyra', maxPlayers: 2 });
      const guest = unoManager.joinRoom({ code: host.room.code, guestName: 'Sahwa' });
      const versionBefore = unoManager.rooms.get(host.room.code).state.stateVersion;

      const received = [];
      const ticket = unoManager.issueSseTicket({
        code: host.room.code,
        playerId: guest.playerId,
        playerToken: guest.playerToken
      });
      unoManager.subscribeWithTicket(host.room.code, ticket.ticket, (eventName, payload) => {
        received.push({ eventName, payload });
      });

      // Invalid emote rejected
      assert.throws(
        () =>
          unoManager.sendEmote({
            code: host.room.code,
            playerId: host.playerId,
            playerToken: host.playerToken,
            emoteId: 'hack_script'
          }),
        { statusCode: 400 }
      );

      // Valid taunt emote broadcasts over SSE without changing stateVersion
      const res = unoManager.sendEmote({
        code: host.room.code,
        playerId: host.playerId,
        playerToken: host.playerToken,
        emoteId: 'mock'
      });
      assert.equal(res.ok, true);
      assert.equal(unoManager.rooms.get(host.room.code).state.stateVersion, versionBefore);
      const emoteEvents = received.filter((r) => r.eventName === 'emote');
      assert.equal(emoteEvents.length, 1);
      assert.equal(emoteEvents[0].payload.playerId, host.playerId);
      assert.equal(emoteEvents[0].payload.emoteId, 'mock');
    } finally {
      unoManager.dispose();
    }
  });

  it('18. supports 2-deck Mega Plus (+6/+8/+10/+25) stacking and clean penalty draw', () => {
    const megaDeck = createUnoDeck({ deckCount: 2, includeMegaPlus: true });
    assert.equal(megaDeck.length, 227);
    assert.equal(new Set(megaDeck.map((c) => c.id)).size, 227);
    assert.equal(megaDeck.filter((c) => c.value === 'wild6').length, 4);
    assert.equal(megaDeck.filter((c) => c.value === 'wild8').length, 3);
    assert.equal(megaDeck.filter((c) => c.value === 'wild10').length, 2);
    assert.equal(megaDeck.filter((c) => c.value === 'wild25').length, 2);

    // Round with allowStacking: true uses 2 decks (227 cards) and never opens on +4/+6/+8/+10/+25
    const roundMatch = createUnoMatch({
      players: [{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }, { id: 'p3', name: 'P3' }],
      config: { allowStacking: true }
    });
    startUnoRound(roundMatch);
    assert.equal(roundMatch.deckCount, 2);
    const allRoundCards = [
      ...roundMatch.drawPile,
      ...roundMatch.discardPile,
      ...roundMatch.players.flatMap((p) => p.hand)
    ];
    assert.equal(allRoundCards.length, 227);
    assert.equal(allRoundCards.filter((c) => c.value === 'wild25').length, 2);
    assert.equal(['wild4', 'wild6', 'wild8', 'wild10', 'wild25'].includes(roundMatch.discardPile[0].value), false);

    // Full chain +2 -> +4 -> +6 -> +8 -> +10 -> +25 (total +55!) then victim takes +55
    const st = makePlayingState(
      [
        {
          id: 'p1',
          hand: [
            { id: 'c-d2', color: 'red', value: 'draw2' },
            { id: 'c-w8', color: 'wild', value: 'wild8' },
            { id: 'c-keep1', color: 'blue', value: '1' }
          ]
        },
        {
          id: 'p2',
          hand: [
            { id: 'c-w4', color: 'wild', value: 'wild4' },
            { id: 'c-w10', color: 'wild', value: 'wild10' },
            { id: 'c-keep2', color: 'green', value: '2' }
          ]
        },
        {
          id: 'p3',
          hand: [
            { id: 'c-w6', color: 'wild', value: 'wild6' },
            { id: 'c-w25', color: 'wild', value: 'wild25' },
            { id: 'c-keep3', color: 'yellow', value: '3' }
          ]
        }
      ],
      {
        config: { allowStacking: true, wildDraw4Rule: 'challenge' },
        topCard: { id: 'top-r5', color: 'red', value: '5' },
        activeColor: 'red',
        currentPlayerIndex: 0
      }
    );
    st.drawPile = createUnoDeck({ deckCount: 2, includeMegaPlus: true }).slice(0, 70);

    // P1 plays +2 -> pendingDrawCount = 2
    playCard(st, 'p1', 'c-d2');
    assert.equal(st.isStackingActive, true);
    assert.equal(st.pendingDrawCount, 2);
    assert.equal(st.currentPlayerIndex, 1);

    // P2 stacks +4 -> pendingDrawCount = 6
    playCard(st, 'p2', 'c-w4');
    chooseWildColor(st, 'p2', 'blue');
    assert.equal(st.pendingDrawCount, 6);
    assert.equal(st.currentPlayerIndex, 2);

    // P3 stacks +6 -> pendingDrawCount = 12
    playCard(st, 'p3', 'c-w6');
    chooseWildColor(st, 'p3', 'green');
    assert.equal(st.pendingDrawCount, 12);
    assert.equal(st.currentPlayerIndex, 0);

    // P1 stacks +8 -> pendingDrawCount = 20
    playCard(st, 'p1', 'c-w8');
    chooseWildColor(st, 'p1', 'yellow');
    assert.equal(st.pendingDrawCount, 20);
    assert.equal(st.currentPlayerIndex, 1);

    // P2 stacks +10 -> pendingDrawCount = 30 (no artificial 25 cap!)
    playCard(st, 'p2', 'c-w10');
    chooseWildColor(st, 'p2', 'red');
    assert.equal(st.pendingDrawCount, 30);
    assert.equal(st.currentPlayerIndex, 2);

    // P3 stacks Wild +25 -> pendingDrawCount = 55!
    const viewP3 = sanitizeViewerState(st, 'p3');
    assert.deepEqual(viewP3.playableCardIds, ['c-w25']);
    assert.equal(viewP3.deckCount, 2);
    assert.equal(viewP3.maxStackPenalty, 100);
    playCard(st, 'p3', 'c-w25');
    chooseWildColor(st, 'p3', 'blue');
    assert.equal(st.pendingDrawCount, 55);
    assert.equal(st.currentPlayerIndex, 0);

    // P1 draws penalty -> receives exact +55 cards and turn advances to P2
    const beforeLen = st.players[0].hand.length;
    drawOneCard(st, 'p1');
    assert.equal(st.players[0].hand.length, beforeLen + 55);
    assert.equal(st.isStackingActive, false);
    assert.equal(st.pendingDrawCount, 0);
    assert.equal(st.currentPlayerIndex, 1);
  });

  it('19. blocks UNO pre-call when holding 2 unplayable cards under +2 stack, allows when stackable', () => {
    const st = makePlayingState(
      [
        {
          id: 'p1',
          hand: [
            { id: 'g-d2', color: 'green', value: 'draw2' },
            { id: 'r1', color: 'red', value: '1' }
          ]
        },
        {
          id: 'p2',
          hand: [
            { id: 'y3', color: 'yellow', value: '3' },
            { id: 'g4', color: 'green', value: '4' }
          ]
        },
        {
          id: 'p3',
          hand: [
            { id: 'r-d2', color: 'red', value: 'draw2' },
            { id: 'b7', color: 'blue', value: '7' }
          ]
        }
      ],
      {
        config: { allowStacking: true, wildDraw4Rule: 'challenge' },
        topCard: { id: 'top-g9', color: 'green', value: '9' },
        activeColor: 'green',
        currentPlayerIndex: 0
      }
    );

    // P1 plays +2 -> P2 has 2 cards (Yellow 3, Green 4), NEITHER can stack
    playCard(st, 'p1', 'g-d2');
    assert.equal(st.isStackingActive, true);
    assert.equal(st.pendingDrawCount, 2);
    assert.equal(st.currentPlayerIndex, 1);

    const viewP2 = sanitizeViewerState(st, 'p2');
    assert.equal(viewP2.playableCardIds.length, 0);

    // P2 attempting pre-call UNO MUST be ignored because no card is playable
    const blockedRes = callUno(st, 'p2');
    assert.equal(blockedRes.called, false);
    assert.equal(blockedRes.ignored, true);
    assert.equal(st.players[1].hasCalledUno, false);

    // Give P3 the turn under active +2: P3 has Red +2 (stackable!) + Blue 7 -> pre-call UNO allowed
    st.currentPlayerIndex = 2;
    const viewP3 = sanitizeViewerState(st, 'p3');
    assert.deepEqual(viewP3.playableCardIds, ['r-d2']);
    const allowedRes = callUno(st, 'p3');
    assert.equal(allowedRes.called, true);
    assert.equal(st.players[2].hasCalledUno, true);
  });

  it('20. supports custom initialHandSize (5..20) with safe 2-deck scaling and turnSeconds normalization', () => {
    const matchMax = createUnoMatch({
      players: [
        { id: 'p1', name: 'P1' },
        { id: 'p2', name: 'P2' },
        { id: 'p3', name: 'P3' },
        { id: 'p4', name: 'P4' }
      ],
      config: { initialHandSize: 99, allowStacking: false, turnSeconds: 0, finishMode: 'last_loser' }
    });
    assert.equal(matchMax.config.initialHandSize, 20);
    assert.equal(matchMax.config.turnSeconds, 0);
    assert.equal(matchMax.config.finishMode, 'last_loser');

    startUnoRound(matchMax, () => 0.25);
    const totalHands = matchMax.players.reduce((sum, p) => sum + p.hand.length, 0);
    for (const p of matchMax.players) {
      assert.equal(p.hand.length, 20);
    }
    // 4 x 20 = 80 cards > 56 -> auto-scaled to 2 standard decks (216 cards)
    assert.equal(matchMax.deckCount, 2);
    assert.equal(matchMax.drawPile.length + matchMax.discardPile.length + totalHands, 216);

    const matchMin = createUnoMatch({
      players: [
        { id: 'p1', name: 'P1' },
        { id: 'p2', name: 'P2' }
      ],
      config: { initialHandSize: 2, turnSeconds: 5 }
    });
    assert.equal(matchMin.config.initialHandSize, 5);
    assert.equal(matchMin.config.turnSeconds, 10);
  });

  it('21. plays last_loser mode smoothly through 3 winners until 1 final loser remains, then resets cleanly on next round', () => {
    const st = makePlayingState(
      [
        { id: 'p1', hand: [{ id: 'p1-w4', color: 'wild', value: 'wild4' }] },
        { id: 'p2', hand: [{ id: 'p2-r5', color: 'red', value: '5' }] },
        {
          id: 'p3',
          hand: [
            { id: 'p3-rrev', color: 'red', value: 'reverse' },
            { id: 'p3-r7', color: 'red', value: '7' }
          ]
        },
        {
          id: 'p4',
          hand: [
            { id: 'p4-g1', color: 'green', value: '1' },
            { id: 'p4-b2', color: 'blue', value: '2' }
          ]
        }
      ],
      {
        config: { gameMode: 'points500', finishMode: 'last_loser', allowStacking: false, wildDraw4Rule: 'challenge' },
        topCard: { id: 'top-r3', color: 'red', value: '3' },
        activeColor: 'red',
        currentPlayerIndex: 0
      }
    );
    st.drawPile = createUnoDeck({ deckCount: 1 }).slice(0, 30);

    // 1) P1 finishes with Wild +4 -> Juara 1! Game continues, P2 gets +4 and is skipped -> turn moves to P3
    playCard(st, 'p1', 'p1-w4');
    assert.equal(st.status, 'PLAYING');
    assert.equal(st.players[0].finished, true);
    assert.equal(st.players[0].finishRank, 1);
    assert.deepEqual(st.finishOrder, ['p1']);
    assert.equal(st.players[1].hand.length, 5); // 1 + 4 penalty
    assert.equal(st.currentPlayerIndex, 2); // P3's turn (P2 skipped, P1 finished)

    // Finished P1 cannot draw, call UNO, or catch UNO
    assert.throws(() => drawOneCard(st, 'p1'), { statusCode: 409 });
    assert.equal(callUno(st, 'p1').ignored, true);

    // 2) Give P2 back a single Red card and let P2 finish as Juara 2
    st.players[1].hand = [{ id: 'p2-win', color: 'red', value: '9' }];
    st.currentPlayerIndex = 1;
    playCard(st, 'p2', 'p2-win');
    assert.equal(st.status, 'PLAYING');
    assert.equal(st.players[1].finished, true);
    assert.equal(st.players[1].finishRank, 2);
    assert.deepEqual(st.finishOrder, ['p1', 'p2']);
    assert.equal(st.currentPlayerIndex, 2); // P3's turn

    // 3) Only 2 playing players left (P3 and P4): Reverse by P3 acts as Skip -> P3 keeps turn!
    playCard(st, 'p3', 'p3-rrev');
    assert.equal(st.status, 'PLAYING');
    assert.equal(st.currentPlayerIndex, 2);

    // 4) P3 plays final card -> Juara 3, P4 is final loser -> ROUND_OVER with P1 as Round Winner!
    playCard(st, 'p3', 'p3-r7');
    assert.equal(st.status, 'ROUND_OVER');
    assert.equal(st.players[2].finished, true);
    assert.equal(st.players[2].finishRank, 3);
    assert.equal(st.loserId, 'p4');
    assert.equal(st.players[3].finishRank, 4);
    assert.equal(st.roundWinnerId, 'p1');
    assert.deepEqual(st.finishOrder, ['p1', 'p2', 'p3']);

    // 5) Next round resets finished & finishOrder cleanly for all 4 seats
    let rngSeed = 42;
    const detRng = () => {
      rngSeed = (rngSeed * 16807) % 2147483647;
      return (rngSeed - 1) / 2147483646;
    };
    startUnoRound(st, detRng, { rotateDealer: true });
    assert.ok(st.status === 'PLAYING' || st.status === 'CHOOSING_COLOR');
    assert.deepEqual(st.finishOrder, []);
    assert.equal(st.loserId, null);
    for (const p of st.players) {
      assert.equal(p.finished, false);
      assert.equal(p.finishRank, null);
      assert.equal(p.hand.length, 7);
    }
  });

  it('22. syncs custom UNO room rules (initialHandSize, finishMode, turnSeconds) across create, updateConfig, and startGame', () => {
    const manager = new UnoRoomManager({ turnTimeoutMs: 20_000 });
    try {
      const created = manager.createRoom({
        hostName: 'Host',
        maxPlayers: 3,
        gameMode: 'quick',
        wildDraw4Rule: 'strict',
        allowStacking: true,
        initialHandSize: 15,
        finishMode: 'last_loser',
        turnSeconds: 30,
        fillWithBots: true
      });
      assert.equal(created.room.config.initialHandSize, 15);
      assert.equal(created.room.config.finishMode, 'last_loser');
      assert.equal(created.room.config.turnSeconds, 30);

      const updated = manager.updateConfig({
        code: created.room.code,
        playerId: created.playerId,
        playerToken: created.playerToken,
        initialHandSize: 20,
        turnSeconds: 0
      });
      assert.equal(updated.config.initialHandSize, 20);
      assert.equal(updated.config.turnSeconds, 0);
      assert.equal(updated.config.finishMode, 'last_loser');

      const started = manager.startGame({
        code: created.room.code,
        playerId: created.playerId,
        playerToken: created.playerToken
      });
      assert.equal(started.players.length, 3);
      for (const p of started.players) {
        assert.equal(p.cardCount, 20);
      }
      assert.equal(started.turnDurationMs, 0);
    } finally {
      manager.dispose();
    }
  });

  it('23. enforces lobby Ready toggle before startGame and supports Host Kick with SSE notification & token revocation', () => {
    const manager = new UnoRoomManager({ turnTimeoutMs: 20_000 });
    try {
      const host = manager.createRoom({ hostName: 'HostA', maxPlayers: 4 });
      const guest1 = manager.joinRoom({ code: host.room.code, guestName: 'Tamu1' });
      const guest2 = manager.joinRoom({ code: host.room.code, guestName: 'Tamu2' });

      // Guests start unready; Host cannot start yet
      assert.equal(guest1.room.players[0].ready, true);
      assert.equal(guest1.room.players[1].ready, false);
      assert.throws(
        () => manager.startGame({ code: host.room.code, playerId: host.playerId, playerToken: host.playerToken }),
        { statusCode: 409, code: 'PLAYERS_NOT_READY' }
      );

      // Non-host cannot kick
      assert.throws(
        () =>
          manager.kickPlayer({
            code: host.room.code,
            playerId: guest1.playerId,
            playerToken: guest1.playerToken,
            targetPlayerId: guest2.playerId
          }),
        { statusCode: 403 }
      );

      // Host cannot kick self
      assert.throws(
        () =>
          manager.kickPlayer({
            code: host.room.code,
            playerId: host.playerId,
            playerToken: host.playerToken,
            targetPlayerId: host.playerId
          }),
        { statusCode: 400 }
      );

      // Subscribe guest2 listener and verify kick notifies SSE & revokes token
      const kickedEvents = [];
      const ticket = manager.issueSseTicket({
        code: host.room.code,
        playerId: guest2.playerId,
        playerToken: guest2.playerToken
      });
      manager.subscribeWithTicket(host.room.code, ticket.ticket, (evName, payload) => {
        if (evName === 'kicked') kickedEvents.push(payload);
      });

      const kickRes = manager.kickPlayer({
        code: host.room.code,
        playerId: host.playerId,
        playerToken: host.playerToken,
        targetPlayerId: guest2.playerId
      });
      assert.equal(kickRes.kickedPlayerId, guest2.playerId);
      assert.equal(kickRes.room.players.length, 2);
      assert.equal(kickedEvents.length, 1);
      assert.throws(
        () =>
          manager.setReady({
            code: host.room.code,
            playerId: guest2.playerId,
            playerToken: guest2.playerToken,
            ready: true
          }),
        { statusCode: 403 }
      );

      // Guest1 toggles Ready -> Host can now start!
      const readyRoom = manager.setReady({
        code: host.room.code,
        playerId: guest1.playerId,
        playerToken: guest1.playerToken,
        ready: true
      });
      assert.equal(readyRoom.players[1].ready, true);

      const started = manager.startGame({
        code: host.room.code,
        playerId: host.playerId,
        playerToken: host.playerToken
      });
      assert.equal(['PLAYING', 'CHOOSING_COLOR'].includes(started.status), true);
      assert.equal(started.players.length, 2);
    } finally {
      manager.dispose();
    }
  });

  it('24. restricts last_loser mode to rooms with >=3 players and accepts expanded chibi emote IDs', () => {
    const manager = new UnoRoomManager({ botDelayMs: 5000, turnTimeoutMs: 0 });
    try {
      assert.throws(
        () => manager.createRoom({ hostName: 'Host', maxPlayers: 2, finishMode: 'last_loser' }),
        { statusCode: 400, code: 'INVALID_FINISH_MODE' }
      );

      const created = manager.createRoom({ hostName: 'Host', maxPlayers: 3, finishMode: 'last_loser' });
      assert.equal(created.room.config.finishMode, 'last_loser');

      const g1 = manager.joinRoom({ code: created.room.code, guestName: 'G1', expectedGameId: 'uno-klasik' });
      manager.setReady({ code: created.room.code, playerId: g1.playerId, playerToken: g1.playerToken, ready: true });

      // Cannot start last_loser with only 2 seated players and bots off
      assert.throws(
        () => manager.startGame({ code: created.room.code, playerId: created.playerId, playerToken: created.playerToken }),
        { statusCode: 400, code: 'MIN_PLAYERS_LAST_LOSER' }
      );

      // Lowering maxPlayers down to 2 auto-resets finishMode to first_win
      const lowered = manager.updateConfig({
        code: created.room.code,
        playerId: created.playerId,
        playerToken: created.playerToken,
        maxPlayers: 2
      });
      assert.equal(lowered.maxPlayers, 2);
      assert.equal(lowered.config.finishMode, 'first_win');

      // Trying to force last_loser while maxPlayers is 2 is rejected
      assert.throws(
        () =>
          manager.updateConfig({
            code: created.room.code,
            playerId: created.playerId,
            playerToken: created.playerToken,
            finishMode: 'last_loser'
          }),
        { statusCode: 400, code: 'INVALID_FINISH_MODE' }
      );

      // Expanded chibi emote IDs work cleanly
      const emoteRes = manager.sendEmote({
        code: created.room.code,
        playerId: created.playerId,
        playerToken: created.playerToken,
        emoteId: 'cry'
      });
      assert.equal(emoteRes.ok, true);
      assert.equal(emoteRes.emote.emoteId, 'cry');
    } finally {
      manager.dispose();
    }
  });

  it('25. keeps player turn and existing playable cards when drawing an unplayable card if hand already had playable cards', () => {
    const state = makePlayingState([
      {
        id: 'p1',
        hand: [
          { id: 'r2', color: 'red', value: '2' },
          { id: 'g9', color: 'green', value: '9' }
        ]
      },
      { id: 'p2', hand: [{ id: 'b1', color: 'blue', value: '1' }] }
    ]);

    // Top of drawPile is Blue 8 (unplayable against Red 5), while P1 already holds Red 2
    state.drawPile = [{ id: 'b8', color: 'blue', value: '8' }];

    drawOneCard(state, 'p1');
    assert.equal(state.status, 'PLAYING');
    assert.equal(state.currentPlayerIndex, 0);
    assert.equal(state.hasDrawnThisTurn, true);
    assert.equal(state.lastEvent?.type, 'draw_keep_turn');

    const viewerView = sanitizeViewerState(state, 'p1');
    assert.equal(viewerView.hasDrawnThisTurn, true);
    assert.ok(viewerView.playableCardIds.includes('r2'));
    assert.ok(viewerView.players[0].hand.some((c) => c.id === 'b8'));

    // Cannot keep drawing infinitely during the same turn
    assert.throws(() => drawOneCard(state, 'p1'), { statusCode: 409, code: 'ALREADY_DRAWN' });

    // Playing existing playable card works and resets hasDrawnThisTurn for next player
    playCard(state, 'p1', 'r2');
    assert.equal(state.status, 'PLAYING');
    assert.equal(state.currentPlayerIndex, 1);
    assert.equal(state.hasDrawnThisTurn, false);

    // Player can also choose to keep cards and pass turn after voluntary draw of an unplayable card
    const passState = makePlayingState([
      {
        id: 'p1',
        hand: [
          { id: 'r2', color: 'red', value: '2' },
          { id: 'g9', color: 'green', value: '9' }
        ]
      },
      { id: 'p2', hand: [{ id: 'b1', color: 'blue', value: '1' }] }
    ]);
    passState.drawPile = [{ id: 'b8', color: 'blue', value: '8' }];
    drawOneCard(passState, 'p1');
    assert.equal(passState.status, 'PLAYING');
    assert.equal(passState.hasDrawnThisTurn, true);

    keepDrawnCard(passState, 'p1');
    assert.equal(passState.status, 'PLAYING');
    assert.equal(passState.hasDrawnThisTurn, false);
    assert.equal(passState.currentPlayerIndex, 1);
    assert.equal(passState.players[0].hand.length, 3);
  });

  it('26. tracks cumulative Quick Match wins per player across matches in the same room and on opponent surrender', () => {
    const manager = new UnoRoomManager({ botDelayMs: 5000, turnTimeoutMs: 0 });
    try {
      const created = manager.createRoom({ hostName: 'Host', maxPlayers: 2, gameMode: 'quick' });
      const guest = manager.joinRoom({ code: created.room.code, guestName: 'Guest', expectedGameId: 'uno-klasik' });
      manager.setReady({ code: created.room.code, playerId: guest.playerId, playerToken: guest.playerToken, ready: true });

      const started = manager.startGame({
        code: created.room.code,
        playerId: created.playerId,
        playerToken: created.playerToken
      });
      assert.equal(started.players[0].wins, 0);
      assert.equal(started.players[1].wins, 0);

      // Match 1: Host surrenders -> Guest wins by surrender -> Guest wins increments to 1
      const afterSurrender = manager.surrender({
        code: created.room.code,
        playerId: created.playerId,
        playerToken: created.playerToken
      });
      assert.equal(afterSurrender.status, 'GAME_OVER');
      assert.equal(afterSurrender.winnerId, guest.playerId);
      const guestSeatAfterM1 = afterSurrender.players.find((p) => p.id === guest.playerId);
      assert.equal(guestSeatAfterM1.wins, 1);

      // When Host surrenders in online room, host role transfers to the surviving Guest
      assert.equal(afterSurrender.hostPlayerId, guest.playerId);

      // Rematch back to same room lobby preserves cumulative room wins while resetting score
      const backLobby = manager.rematch({
        code: created.room.code,
        playerId: guest.playerId,
        playerToken: guest.playerToken,
        expectedVersion: afterSurrender.stateVersion
      });
      assert.equal(backLobby.status, 'LOBBY');
      assert.equal(backLobby.players.find((p) => p.id === guest.playerId).wins, 1);
      assert.equal(backLobby.players.find((p) => p.id === created.playerId).wins, 0);
      assert.equal(backLobby.players.find((p) => p.id === guest.playerId).score, 0);
    } finally {
      manager.dispose();
    }
  });
});
