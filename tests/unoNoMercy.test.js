import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  NO_MERCY_DECK_COUNTS,
  UNO_COLORS,
  UNO_DECK_TYPES,
  UNO_MERCY_BONUS_POINTS,
  UNO_MERCY_DEFAULT,
  UNO_NO_MERCY_POINT_TARGET,
  UNO_NUMBER_VALUES,
  UNO_VARIANTS,
  calculateHandPoints,
  catchUno,
  chooseWildColor,
  createNoMercyDeck,
  createUnoMatch,
  decideBotAction,
  drawOneCard,
  getDrawCardAmount,
  getNextPlayerIndex,
  isCardPlayable,
  normalizeUnoConfig,
  playCard,
  playDrawnCard,
  releasePendingUnoHold,
  respondToWild4,
  sanitizeViewerState,
  startUnoRound,
  surrenderPlayer
} from '../public/games/uno-klasik/engine.js';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import { UnoRoomManager } from '../server/games/uno-klasik/roomManager.js';

function makeNoMercyState(
  playersSpec,
  {
    config = {},
    topCard = { id: 'top-r5', color: 'red', value: '5' },
    activeColor = 'red',
    currentPlayerIndex = 0,
    direction = 1,
    drawPile = null
  } = {}
) {
  const match = createUnoMatch({
    players: playersSpec.map((p, i) => ({
      id: p.id || `p${i + 1}`,
      name: p.name || `P${i + 1}`,
      isBot: Boolean(p.isBot)
    })),
    config: { variant: 'no_mercy', ...config }
  });
  match.status = 'PLAYING';
  match.roundNumber = 1;
  match.activeColor = activeColor;
  match.currentPlayerIndex = currentPlayerIndex;
  match.direction = direction;
  match.discardPile = [{ ...topCard }];
  match.asidePile = [];
  match.drawPile = drawPile ? drawPile.map((c) => ({ ...c })) : createNoMercyDeck().slice(0, 40);
  playersSpec.forEach((spec, idx) => {
    match.players[idx].hand = (spec.hand || []).map((c) => ({ ...c }));
    match.players[idx].surrendered = Boolean(spec.surrendered);
    match.players[idx].eliminated = Boolean(spec.eliminated);
    if (spec.eliminated && spec.eliminationReason === 'mercy' && !match.mercyEliminatedIds.includes(match.players[idx].id)) {
      match.mercyEliminatedIds.push(match.players[idx].id);
    }
    match.players[idx].finished = Boolean(spec.finished);
    match.players[idx].finishOrder = spec.finishOrder || null;
    match.players[idx].hasCalledUno = Boolean(spec.hasCalledUno);
    match.players[idx].score = Number(spec.score) || 0;
  });
  return match;
}

function makeCards(count, prefix = 'filler', color = 'blue', value = '3') {
  return Array.from({ length: count }, (_, idx) => ({
    id: `${prefix}-${idx + 1}`,
    color,
    value
  }));
}

describe('UNO No Mercy & Custom Variants Engine', () => {
  it('1. generates exact 174-card No Mercy deck with unique IDs and expected card counts', () => {
    const deck = createNoMercyDeck();
    assert.equal(deck.length, 174);
    assert.equal(new Set(deck.map((c) => c.id)).size, 174);
    assert.ok(UNO_VARIANTS.includes('no_mercy'));
    assert.ok(UNO_DECK_TYPES.includes('no_mercy'));
    assert.equal(UNO_MERCY_DEFAULT, 25);
    assert.equal(UNO_MERCY_BONUS_POINTS, 250);
    assert.equal(UNO_NO_MERCY_POINT_TARGET, 1000);
    assert.ok(NO_MERCY_DECK_COUNTS);

    for (const color of UNO_COLORS) {
      const ofColor = deck.filter((c) => c.color === color);
      assert.equal(ofColor.length, 37);
      assert.equal(ofColor.filter((c) => c.value === '0').length, 2);
      for (let n = 1; n <= 9; n += 1) {
        assert.equal(ofColor.filter((c) => c.value === String(n)).length, 2);
      }
      assert.equal(ofColor.filter((c) => c.value === 'skip').length, 3);
      assert.equal(ofColor.filter((c) => c.value === 'reverse').length, 3);
      assert.equal(ofColor.filter((c) => c.value === 'draw2').length, 3);
      assert.equal(ofColor.filter((c) => c.value === 'draw4').length, 3);
      assert.equal(ofColor.filter((c) => c.value === 'skip_everyone').length, 2);
      assert.equal(ofColor.filter((c) => c.value === 'discard_all').length, 3);
    }

    const wilds = deck.filter((c) => c.color === 'wild');
    assert.equal(wilds.length, 26);
    assert.equal(wilds.filter((c) => c.value === 'wild_reverse4').length, 4);
    assert.equal(wilds.filter((c) => c.value === 'wild6').length, 4);
    assert.equal(wilds.filter((c) => c.value === 'wild8').length, 3);
    assert.equal(wilds.filter((c) => c.value === 'wild10').length, 4);
    assert.equal(wilds.filter((c) => c.value === 'wild15').length, 2);
    assert.equal(wilds.filter((c) => c.value === 'wild25').length, 1);
    assert.equal(wilds.filter((c) => c.value === 'wild_roulette').length, 8);
    assert.equal(wilds.filter((c) => c.value === 'wild_gali').length, 0);
  });

  it('2. normalizes variant presets cleanly (classic, no_mercy, custom) and supports 2 to 6 players', () => {
    const classicCfg = normalizeUnoConfig({ variant: 'classic', mercyLimit: 25, deckType: 'no_mercy' }, 4);
    assert.equal(classicCfg.variant, 'classic');
    assert.equal(classicCfg.mercyLimit, 0);
    assert.equal(classicCfg.enable07Rules, false);
    assert.equal(classicCfg.pointTarget, 500);

    const noMercyCfg = normalizeUnoConfig({ variant: 'no_mercy', allowStacking: false, wildDraw4Rule: 'strict' }, 6);
    assert.equal(noMercyCfg.variant, 'no_mercy');
    assert.equal(noMercyCfg.deckType, 'no_mercy');
    assert.equal(noMercyCfg.mercyLimit, 25);
    assert.equal(noMercyCfg.enable07Rules, true);
    assert.equal(noMercyCfg.allowStacking, true);
    assert.equal(noMercyCfg.wildDraw4Rule, 'none');
    assert.equal(noMercyCfg.pointTarget, 1000);

    const customCfg = normalizeUnoConfig({
      variant: 'custom',
      deckType: 'no_mercy',
      mercyLimit: 50,
      enable07Rules: false,
      allowStacking: true,
      finishMode: 'last_loser',
      initialHandSize: 10
    }, 6);
    assert.equal(customCfg.variant, 'custom');
    assert.equal(customCfg.deckType, 'no_mercy');
    assert.equal(customCfg.mercyLimit, 50);
    assert.equal(customCfg.enable07Rules, false);
    assert.equal(customCfg.finishMode, 'last_loser');
    assert.equal(customCfg.initialHandSize, 10);

    const sixPlayerMatch = createUnoMatch({
      players: [
        { id: 'p1', name: 'A' },
        { id: 'p2', name: 'B' },
        { id: 'p3', name: 'C' },
        { id: 'p4', name: 'D' },
        { id: 'p5', name: 'E' },
        { id: 'p6', name: 'F' }
      ],
      config: { variant: 'no_mercy', gameMode: 'quick' }
    });
    assert.equal(sixPlayerMatch.players.length, 6);
    assert.equal(sixPlayerMatch.config.variant, 'no_mercy');
  });

  it('3. enforces No Mercy opening card number-only rule and treats 0/7 opener as plain numbers', () => {
    for (let s = 0; s < 25; s += 1) {
      let seed = s + 101;
      const seededRng = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      const match = createUnoMatch({
        players: [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }, { id: 'p3', name: 'C' }],
        config: { variant: 'no_mercy', gameMode: 'quick' }
      });
      startUnoRound(match, seededRng);
      const top = match.discardPile[match.discardPile.length - 1];
      assert.ok(/^[0-9]$/.test(top.value), `Expected numeric opener, got ${top.value}`);
      assert.notEqual(top.color, 'wild');
      assert.equal(match.pendingDrawCount, 0);
      assert.equal(match.colorChoiceContext, null);
      assert.equal(match.currentPlayerIndex, getNextPlayerIndex(match.players, match.dealerIndex, 1, 1));
    }
  });

  it('4. enforces No Mercy stacking hierarchy (+2 <= +4 <= +6 <= +8 <= +10 <= +15 <= +25), rejects lower or Roulette/Gali/DiscardAll', () => {
    const state = makeNoMercyState([
      { id: 'p1', hand: [{ id: 'c-d4', color: 'red', value: 'draw4' }, { id: 'c-gali', color: 'wild', value: 'wild_gali' }] },
      {
        id: 'p2',
        hand: [
          { id: 'p2-d2', color: 'red', value: 'draw2' },
          { id: 'p2-w4r', color: 'wild', value: 'wild_reverse4' },
          { id: 'p2-w6', color: 'wild', value: 'wild6' },
          { id: 'p2-w8', color: 'wild', value: 'wild8' },
          { id: 'p2-w10', color: 'wild', value: 'wild10' },
          { id: 'p2-w15', color: 'wild', value: 'wild15' },
          { id: 'p2-w25', color: 'wild', value: 'wild25' },
          { id: 'p2-rlt', color: 'wild', value: 'wild_roulette' },
          { id: 'p2-gali', color: 'wild', value: 'wild_gali' },
          { id: 'p2-dall', color: 'red', value: 'discard_all' }
        ]
      }
    ]);
    state.isStackingActive = true;
    state.pendingDrawCount = 10;
    state.lastStackAmount = 10;

    const p2 = state.players[1];
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-d2'), p2.hand, state), false);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w4r'), p2.hand, state), false);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w6'), p2.hand, state), false);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w8'), p2.hand, state), false);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-rlt'), p2.hand, state), false);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-gali'), p2.hand, state), false);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-dall'), p2.hand, state), false);

    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w10'), p2.hand, state), true);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w15'), p2.hand, state), true);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w25'), p2.hand, state), true);

    assert.equal(getDrawCardAmount({ color: 'wild', value: 'wild15' }), 15);
    assert.equal(getDrawCardAmount({ color: 'wild', value: 'wild25' }), 25);

    // +25 can only be stacked by another +25
    state.lastStackAmount = 25;
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w15'), p2.hand, state), false);
    assert.equal(isCardPlayable(p2.hand.find((c) => c.id === 'p2-w25'), p2.hand, state), true);
  });

  it('5. handles Skip Everyone with UNO hold protection and Discard All placing extras beneath top card', () => {
    const state = makeNoMercyState([
      {
        id: 'p1',
        hand: [
          { id: 'p1-se', color: 'red', value: 'skip_everyone' },
          { id: 'p1-num', color: 'red', value: '9' }
        ]
      },
      { id: 'p2', hand: makeCards(4, 'p2') },
      { id: 'p3', hand: makeCards(4, 'p3') }
    ]);

    playCard(state, 'p1', 'p1-se', Math.random, { deferAutoPenalty: true });
    assert.equal(state.currentPlayerIndex, 0);
    assert.equal(state.players[0].hand.length, 1);
    assert.equal(state.pendingUnoHold?.playerId, 'p1');
    // Actor cannot rush final card while catch hold window is active
    assert.throws(() => playCard(state, 'p1', 'p1-num'), { code: 'UNO_HOLD_PENDING' });
    // Opponent catches P1 during hold window -> +2 penalty and hold clears
    catchUno(state, 'p2', 'p1');
    assert.equal(state.pendingUnoHold, null);
    assert.equal(state.players[0].hand.length, 3);

    // Separate state: releasing hold manually allows actor to proceed with final card
    const stateRel = makeNoMercyState([
      {
        id: 'p1',
        hand: [
          { id: 'p1-se', color: 'red', value: 'skip_everyone' },
          { id: 'p1-num', color: 'red', value: '9' }
        ]
      },
      { id: 'p2', hand: makeCards(4, 'p2') }
    ], { config: { gameMode: 'quick' } });
    playCard(stateRel, 'p1', 'p1-se', Math.random, { deferAutoPenalty: true });
    assert.equal(stateRel.pendingUnoHold?.playerId, 'p1');
    releasePendingUnoHold(stateRel);
    assert.equal(stateRel.pendingUnoHold, null);
    playCard(stateRel, 'p1', 'p1-num');
    assert.equal(stateRel.status, 'GAME_OVER');
    assert.equal(stateRel.winnerId, 'p1');

    // Discard All removes all same-color cards, keeping Discard All visible on top
    const state2 = makeNoMercyState([
      {
        id: 'p1',
        hand: [
          { id: 'p1-dall', color: 'green', value: 'discard_all' },
          { id: 'p1-g1', color: 'green', value: '1' },
          { id: 'p1-g2', color: 'green', value: '8' },
          { id: 'p1-b4', color: 'blue', value: '4' }
        ]
      },
      { id: 'p2', hand: makeCards(4, 'p2') }
    ], { topCard: { id: 'top-g5', color: 'green', value: '5' }, activeColor: 'green' });

    playCard(state2, 'p1', 'p1-dall');
    assert.deepEqual(state2.players[0].hand.map((c) => c.id), ['p1-b4']);
    const topAfter = state2.discardPile[state2.discardPile.length - 1];
    assert.equal(topAfter.id, 'p1-dall');
    assert.equal(state2.activeColor, 'green');
  });

  it('6. handles Wild Reverse Draw 4 with 3P direction flip and 2P self-hit stackable', () => {
    // 3 players: P1 plays wild_reverse4 -> chooses blue -> direction flips to -1 -> P3 faces +4
    const state3 = makeNoMercyState([
      { id: 'p1', hand: [{ id: 'p1-r4', color: 'wild', value: 'wild_reverse4' }, { id: 'p1-b2', color: 'blue', value: '2' }] },
      { id: 'p2', hand: makeCards(3, 'p2') },
      { id: 'p3', hand: makeCards(3, 'p3') }
    ]);
    playCard(state3, 'p1', 'p1-r4');
    assert.equal(state3.status, 'CHOOSING_COLOR');
    chooseWildColor(state3, 'p1', 'blue');
    assert.equal(state3.direction, -1);
    assert.equal(state3.currentPlayerIndex, 2);
    assert.equal(state3.pendingDrawCount, 4);
    assert.equal(state3.lastStackAmount, 4);

    // 2 players: P1 plays wild_reverse4 -> self-hit on P1, who stacks back with +6 onto P2
    const state2 = makeNoMercyState([
      {
        id: 'p1',
        hand: [
          { id: 'p1-r4', color: 'wild', value: 'wild_reverse4' },
          { id: 'p1-w6', color: 'wild', value: 'wild6' },
          { id: 'p1-b2', color: 'blue', value: '2' }
        ]
      },
      { id: 'p2', hand: makeCards(3, 'p2') }
    ]);
    playCard(state2, 'p1', 'p1-r4');
    chooseWildColor(state2, 'p1', 'yellow');
    assert.equal(state2.currentPlayerIndex, 0);
    assert.equal(state2.pendingDrawCount, 4);

    playCard(state2, 'p1', 'p1-w6');
    chooseWildColor(state2, 'p1', 'green');
    assert.equal(state2.currentPlayerIndex, 1);
    assert.equal(state2.pendingDrawCount, 10);
    assert.equal(state2.lastStackAmount, 6);
  });

  it('7. handles 0 Pass (3P wrap & 2P swap) and 7 Swap with multi-player UNO vulnerability and no swap on final card', () => {
    // 0 Pass across 3 players leaving 2 players with 1 card -> both vulnerable and hasCalledUno reset
    const state0 = makeNoMercyState([
      { id: 'p1', hasCalledUno: true, hand: [{ id: 'p1-z', color: 'red', value: '0' }, { id: 'p1-r1', color: 'red', value: '1' }] },
      { id: 'p2', hasCalledUno: true, hand: [{ id: 'p2-b2', color: 'blue', value: '2' }, { id: 'p2-b3', color: 'blue', value: '3' }] },
      { id: 'p3', hasCalledUno: true, hand: [{ id: 'p3-g4', color: 'green', value: '4' }] }
    ]);
    playCard(state0, 'p1', 'p1-z');
    // Direction +1: P1->P2, P2->P3, P3->P1
    assert.deepEqual(state0.players[0].hand.map((c) => c.id), ['p3-g4']);
    assert.deepEqual(state0.players[1].hand.map((c) => c.id), ['p1-r1']);
    assert.deepEqual(state0.players[2].hand.map((c) => c.id), ['p2-b2', 'p2-b3']);
    assert.equal(state0.players[0].hasCalledUno, false);
    assert.equal(state0.players[1].hasCalledUno, false);
    assert.ok(state0.unoVulnerablePlayerIds.includes('p1'));
    assert.ok(state0.unoVulnerablePlayerIds.includes('p2'));
    assert.deepEqual(state0.lastEvent.cycleIds, ['p1', 'p2', 'p3']);

    // 7 Swap with next active player (skipping eliminated player)
    const state7 = makeNoMercyState([
      { id: 'p1', hand: [{ id: 'p1-s7', color: 'red', value: '7' }, { id: 'p1-y1', color: 'yellow', value: '1' }, { id: 'p1-y2', color: 'yellow', value: '2' }] },
      { id: 'p2', eliminated: true, hand: [] },
      { id: 'p3', hand: [{ id: 'p3-g9', color: 'green', value: '9' }] }
    ]);
    playCard(state7, 'p1', 'p1-s7');
    assert.deepEqual(state7.players[0].hand.map((c) => c.id), ['p3-g9']);
    assert.deepEqual(state7.players[2].hand.map((c) => c.id), ['p1-y1', 'p1-y2']);
    assert.equal(state7.lastEvent.targetId, 'p3');
    assert.equal(state7.lastEvent.actorCountBefore, 2);
    assert.equal(state7.lastEvent.targetCountBefore, 1);

    // Playing 7 as last card wins immediately without swapping
    const stateLast7 = makeNoMercyState([
      { id: 'p1', hand: [{ id: 'p1-s7', color: 'red', value: '7' }] },
      { id: 'p2', hand: makeCards(3, 'p2') }
    ], { config: { gameMode: 'quick' } });
    playCard(stateLast7, 'p1', 'p1-s7');
    assert.equal(stateLast7.status, 'GAME_OVER');
    assert.equal(stateLast7.winnerId, 'p1');
    assert.equal(stateLast7.players[0].hand.length, 0);
  });

  it('8. handles Wild Color Roulette (actor chooses color, victim digs ignoring hand) including Wild bypass and Mercy stop', () => {
    // Wild Color Roulette: P1 plays roulette & chooses green -> P2 (victim) draws Wild (kept) -> blue -> green (stops)
    const rouletteState = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-rlt', color: 'wild', value: 'wild_roulette' }, { id: 'p1-b1', color: 'blue', value: '1' }] },
        { id: 'p2', hand: [{ id: 'p2-y1', color: 'yellow', value: '1' }] },
        { id: 'p3', hand: [{ id: 'p3-r1', color: 'red', value: '1' }] }
      ],
      {
        drawPile: [
          { id: 'd-top-stop', color: 'green', value: '8' },
          { id: 'd-mid', color: 'blue', value: '4' },
          { id: 'd-wild', color: 'wild', value: 'wild6' }
        ]
      }
    );
    playCard(rouletteState, 'p1', 'p1-rlt');
    assert.equal(rouletteState.status, 'CHOOSING_COLOR');
    assert.equal(rouletteState.colorChoiceContext?.kind, 'wild_roulette');
    assert.equal(rouletteState.colorChoiceContext?.chooserId, 'p1');
    assert.equal(rouletteState.colorChoiceContext?.victimId, 'p2');
    assert.equal(rouletteState.currentPlayerIndex, 0);

    chooseWildColor(rouletteState, 'p1', 'green');
    assert.equal(rouletteState.activeColor, 'green');
    assert.equal(rouletteState.players[1].hand.length, 4);
    assert.equal(rouletteState.currentPlayerIndex, 2);

    // Victim ALREADY holds a red card; still must dig until deck gives red
    const digExistingState = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-rlt', color: 'wild', value: 'wild_roulette' }, { id: 'p1-b1', color: 'blue', value: '1' }] },
        { id: 'p2', hand: [{ id: 'p2-red-existing', color: 'red', value: '7' }] },
        { id: 'p3', hand: [{ id: 'p3-r1', color: 'red', value: '1' }] }
      ],
      {
        drawPile: [
          { id: 'g-stop', color: 'red', value: '9' },
          { id: 'g-skip', color: 'yellow', value: '3' }
        ]
      }
    );
    playCard(digExistingState, 'p1', 'p1-rlt');
    chooseWildColor(digExistingState, 'p1', 'red');
    assert.equal(digExistingState.activeColor, 'red');
    assert.equal(digExistingState.players[1].hand.length, 3);
    assert.equal(digExistingState.currentPlayerIndex, 2);

    // Roulette Mercy limit stop mid-dig: mercyLimit 15, P2 starts at 13, draws 2 non-red -> eliminated at 15 and stops!
    const rouletteMercy = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-rlt', color: 'wild', value: 'wild_roulette' }, { id: 'p1-b1', color: 'blue', value: '1' }] },
        { id: 'p2', hand: makeCards(13, 'p2-m') },
        { id: 'p3', hand: makeCards(3, 'p3-m') }
      ],
      {
        config: { mercyLimit: 15 },
        drawPile: [
          { id: 'gm-4', color: 'green', value: '4' },
          { id: 'gm-3', color: 'blue', value: '3' },
          { id: 'gm-2', color: 'yellow', value: '2' },
          { id: 'gm-1', color: 'green', value: '1' }
        ]
      }
    );
    playCard(rouletteMercy, 'p1', 'p1-rlt');
    chooseWildColor(rouletteMercy, 'p1', 'red');
    assert.equal(rouletteMercy.players[1].eliminated, true);
    assert.ok(rouletteMercy.mercyEliminatedIds.includes('p2'));
    assert.equal(rouletteMercy.players[1].hand.length, 0);
    assert.equal(rouletteMercy.asidePile.length, 15);
    assert.equal(rouletteMercy.drawPile.length, 2);
  });

  it('9. eliminates players at mercyLimit (25 default, configurable 50), reshuffles asidePile, and awards +250 Mercy bonus toward 1000 points', () => {
    // +25 at Mercy 25 eliminates victim; at Mercy 50 victim survives
    const state25 = makeNoMercyState([
      { id: 'p1', hand: [{ id: 'p1-w25', color: 'wild', value: 'wild25' }, { id: 'p1-r2', color: 'red', value: '2' }] },
      { id: 'p2', hand: makeCards(3, 'p2-h') },
      { id: 'p3', hand: [{ id: 'p3-r9', color: 'red', value: '9' }] }
    ]);
    playCard(state25, 'p1', 'p1-w25');
    chooseWildColor(state25, 'p1', 'red');
    drawOneCard(state25, 'p2');
    assert.equal(state25.players[1].eliminated, true);
    assert.ok(state25.mercyEliminatedIds.includes('p2'));
    assert.ok(state25.asidePile.length >= 25);

    const state50 = makeNoMercyState([
      { id: 'p1', hand: [{ id: 'p1-w25', color: 'wild', value: 'wild25' }, { id: 'p1-r2', color: 'red', value: '2' }] },
      { id: 'p2', hand: makeCards(3, 'p2-h') },
      { id: 'p3', hand: [{ id: 'p3-r9', color: 'red', value: '9' }] }
    ], { config: { mercyLimit: 50 } });
    playCard(state50, 'p1', 'p1-w25');
    chooseWildColor(state50, 'p1', 'red');
    drawOneCard(state50, 'p2');
    assert.equal(state50.players[1].eliminated, false);
    assert.equal(state50.players[1].hand.length, 28);

    // asidePile reshuffles back into drawPile when both drawPile and discard body are empty
    const reshuffleState = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-r1', color: 'blue', value: '1' }] },
        { id: 'p2', hand: [{ id: 'p2-b2', color: 'green', value: '2' }] }
      ],
      { drawPile: [] }
    );
    reshuffleState.asidePile = [{ id: 'aside-a', color: 'yellow', value: '6' }];
    drawOneCard(reshuffleState, 'p1');
    assert.equal(reshuffleState.asidePile.length, 0);
    assert.equal(reshuffleState.players[0].hand.length, 2);

    // Points 1000 scoring: winner gets hand points of remaining active opponents + 250 * Mercy eliminated count, 0 for surrender
    const scoreState = makeNoMercyState([
      { id: 'p1', score: 700, hand: [{ id: 'p1-r5', color: 'red', value: '5' }] },
      { id: 'p2', eliminated: true, eliminationReason: 'mercy', hand: [] },
      { id: 'p3', surrendered: true, eliminationReason: 'surrender', hand: [] },
      { id: 'p4', hand: [{ id: 'p4-w25', color: 'wild', value: 'wild25' }, { id: 'p4-skip', color: 'red', value: 'skip' }] }
    ], { config: { gameMode: 'points500' } });
    assert.equal(scoreState.config.pointTarget, 1000);
    assert.equal(calculateHandPoints([{ color: 'wild', value: 'wild25' }, { color: 'red', value: 'skip' }]), 70);
    playCard(scoreState, 'p1', 'p1-r5');
    // 70 (P4 hand) + 250 (P2 mercy, P3 surrender ignored) = 320 -> 700 + 320 = 1020 >= 1000 -> GAME_OVER
    assert.equal(scoreState.players[0].score, 1020);
    assert.equal(scoreState.status, 'GAME_OVER');
    assert.equal(scoreState.winnerId, 'p1');
  });

  it('10. handles first_empty survivor win, last_holder loser + surrender fallback, and bot AI decisions in No Mercy', () => {
    const surrState = makeNoMercyState([
      { id: 'p1', hand: makeCards(4, 'p1') },
      { id: 'p2', hand: makeCards(4, 'p2') },
      { id: 'p3', eliminated: true, eliminationReason: 'mercy', hand: [] }
    ], { config: { gameMode: 'quick', finishMode: 'first_win' } });
    surrenderPlayer(surrState, 'p2');
    assert.equal(surrState.status, 'GAME_OVER');
    assert.equal(surrState.winnerId, 'p1');

    // last_holder with 3 players: P1 finishes -> P2 finishes -> P3 becomes single last loser
    const lhState = makeNoMercyState([
      { id: 'p1', hand: [{ id: 'p1-r5', color: 'red', value: '5' }] },
      { id: 'p2', hand: [{ id: 'p2-b5', color: 'blue', value: '5' }] },
      { id: 'p3', hand: [{ id: 'p3-w10', color: 'wild', value: 'wild10' }, { id: 'p3-g3', color: 'green', value: '3' }] }
    ], { config: { gameMode: 'points500', finishMode: 'last_loser' } });
    playCard(lhState, 'p1', 'p1-r5');
    assert.equal(lhState.status, 'PLAYING');
    assert.equal(lhState.players[0].finished, true);
    assert.equal(lhState.currentPlayerIndex, 1);

    // P2 empties hand -> P3 is single remaining holder -> P3 loses, P1 gets P3 hand points (50 + 3 = 53)
    playCard(lhState, 'p2', 'p2-b5');
    assert.equal(lhState.status, 'ROUND_OVER');
    assert.equal(lhState.roundWinnerId, 'p1');
    assert.equal(lhState.loserId, 'p3');
    assert.equal(lhState.players[0].score, 53);

    // Bot AI chooses dominant color when CHOOSING_COLOR (Roulette actor)
    const botState = makeNoMercyState([
      { id: 'b1', isBot: true, hand: [{ id: 'b1-rlt', color: 'wild', value: 'wild_roulette' }, { id: 'b1-g1', color: 'green', value: '1' }, { id: 'b1-g2', color: 'green', value: '2' }] },
      { id: 'p2', hand: [{ id: 'p2-b1', color: 'blue', value: '1' }] }
    ]);
    playCard(botState, 'b1', 'b1-rlt');
    const action = decideBotAction(botState, 'b1');
    assert.equal(action.type, 'color');
    assert.equal(action.color, 'green');

    // sanitizeViewerState exposes mercyLimit, variant, unoVulnerablePlayerIds
    const viewer = sanitizeViewerState(botState, 'p2');
    assert.equal(viewer.config.variant, 'no_mercy');
    assert.equal(viewer.config.mercyLimit, 25);
    assert.ok(Array.isArray(viewer.unoVulnerablePlayerIds));
  });
});

describe('UNO Online RoomManager 6-Player & Variant Presets', () => {
  it('11. supports 6-player online room creation, preset switching (classic -> no_mercy -> custom), and startGame', () => {
    const manager = new UnoRoomManager({ turnTimeoutMs: 0 });
    try {
      const host = manager.createRoom({
        hostName: 'HostOne',
        maxPlayers: 6,
        variant: 'classic'
      });
      assert.equal(host.room.maxPlayers, 6);
      assert.equal(host.room.config.variant, 'classic');
      assert.equal(host.room.config.mercyLimit, 0);

      const nmRoom = manager.updateConfig({
        code: host.room.code,
        playerId: host.playerId,
        playerToken: host.playerToken,
        variant: 'no_mercy'
      });
      assert.equal(nmRoom.config.variant, 'no_mercy');
      assert.equal(nmRoom.config.deckType, 'no_mercy');
      assert.equal(nmRoom.config.mercyLimit, 25);
      assert.equal(nmRoom.config.enable07Rules, true);

      const customRoom = manager.updateConfig({
        code: host.room.code,
        playerId: host.playerId,
        playerToken: host.playerToken,
        variant: 'custom',
        mercyLimit: 40,
        enable07Rules: false,
        deckType: 'extreme',
        maxPlayers: 6
      });
      assert.equal(customRoom.config.variant, 'custom');
      assert.equal(customRoom.config.mercyLimit, 40);
      assert.equal(customRoom.config.enable07Rules, false);
      assert.equal(customRoom.config.deckType, 'extreme');

      for (let i = 2; i <= 6; i += 1) {
        const joined = manager.joinRoom({ code: host.room.code, guestName: `Player${i}` });
        manager.setReady({
          code: host.room.code,
          playerId: joined.playerId,
          playerToken: joined.playerToken,
          ready: true
        });
      }

      assert.throws(() => manager.joinRoom({ code: host.room.code, guestName: 'Player7' }));

      const started = manager.startGame({
        code: host.room.code,
        playerId: host.playerId,
        playerToken: host.playerToken
      });
      assert.equal(started.players.length, 6);
      assert.equal(started.config.mercyLimit, 40);
    } finally {
      manager.dispose();
    }
  });

  it('12. accepts UNO No Mercy config fields over HTTP POST /api/uno/rooms and PATCH /config', async () => {
    const memManager = new RoomManager();
    const unoManager = new UnoRoomManager({ turnTimeoutMs: 0 });
    const server = createAppServer(memManager, { unoRoomManager: unoManager });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const createRes = await new Promise((resolve, reject) => {
        const req = http.request(
          `${baseUrl}/api/uno/rooms`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          },
          (res) => {
            let raw = '';
            res.on('data', (chunk) => {
              raw += chunk;
            });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
          }
        );
        req.on('error', reject);
        req.end(
          JSON.stringify({
            hostName: 'ApiHost',
            maxPlayers: 6,
            variant: 'no_mercy',
            gameMode: 'quick'
          })
        );
      });

      assert.equal(createRes.status, 201);
      assert.equal(createRes.body.room.maxPlayers, 6);
      assert.equal(createRes.body.room.config.variant, 'no_mercy');
      assert.equal(createRes.body.room.config.mercyLimit, 25);
      assert.equal(createRes.body.room.config.deckType, 'no_mercy');

      const code = createRes.body.room.code;
      const patchRes = await new Promise((resolve, reject) => {
        const req = http.request(
          `${baseUrl}/api/uno/rooms/${code}/config`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Player-Token': createRes.body.playerToken
            }
          },
          (res) => {
            let raw = '';
            res.on('data', (chunk) => {
              raw += chunk;
            });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
          }
        );
        req.on('error', reject);
        req.end(
          JSON.stringify({
            playerId: createRes.body.playerId,
            variant: 'custom',
            mercyLimit: 40,
            enable07Rules: false
          })
        );
      });

      assert.equal(patchRes.status, 200);
      assert.equal(patchRes.body.room.config.variant, 'custom');
      assert.equal(patchRes.body.room.config.mercyLimit, 40);
      assert.equal(patchRes.body.room.config.enable07Rules, false);

      // Test plusCardScale over HTTP /config as well as createNoMercyDeck
      const scalePatch = await new Promise((resolve, reject) => {
        const req = http.request(
          `${baseUrl}/api/uno/rooms/${code}/config`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Player-Token': createRes.body.playerToken
            }
          },
          (res) => {
            let raw = '';
            res.on('data', (chunk) => {
              raw += chunk;
            });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
          }
        );
        req.on('error', reject);
        req.end(
          JSON.stringify({
            playerId: createRes.body.playerId,
            variant: 'custom',
            deckType: 'no_mercy',
            plusCardScale: 50
          })
        );
      });
      assert.equal(scalePatch.status, 200);
      assert.equal(scalePatch.body.room.config.plusCardScale, 50);

      const countPlus = (scale) =>
        createNoMercyDeck({ deckCount: 1, plusCardScale: scale }).filter(
          (c) => getDrawCardAmount(c) > 0
        ).length;
      assert.equal(countPlus(100), 42);
      assert.equal(countPlus(80), 34);
      assert.equal(countPlus(50), 22);
      assert.equal(countPlus(25), 11);
    } finally {
      memManager.dispose();
      unoManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('13. preserves custom + no_mercy deck across partial UnoRoomManager.updateConfig patches', () => {
    const unoManager = new UnoRoomManager();
    try {
      const created = unoManager.createRoom({
        hostName: 'HostNM',
        maxPlayers: 4,
        variant: 'custom',
        deckType: 'no_mercy'
      });
      const auth = {
        code: created.room.code,
        playerId: created.playerId,
        playerToken: created.playerToken
      };
      assert.equal(created.room.config.variant, 'custom');
      assert.equal(created.room.config.deckType, 'no_mercy');
      assert.equal(created.room.config.openingCardRule, 'number_only');

      const partialPatches = [
        { mercyLimit: 50 },
        { initialHandSize: 15 },
        { plusCardScale: 80 },
        { turnSeconds: 60 },
        { enable07Rules: true },
        { drawMode: 'until_playable' },
        { stackingRule: 'any' },
        { openingCardRule: 'classic' },
        { unoPenalty: 'off' },
        { maxStackPenalty: 50 },
        { gameMode: 'points500', pointTarget: 250 }
      ];
      let latest = created.room;
      for (const patch of partialPatches) {
        latest = unoManager.updateConfig({ ...auth, ...patch });
        assert.equal(latest.config.variant, 'custom');
        assert.equal(latest.config.deckType, 'no_mercy');
      }
      assert.equal(latest.config.mercyLimit, 50);
      assert.equal(latest.config.initialHandSize, 15);
      assert.equal(latest.config.plusCardScale, 80);
      assert.equal(latest.config.turnSeconds, 60);
      assert.equal(latest.config.enable07Rules, true);
      assert.equal(latest.config.drawMode, 'until_playable');
      assert.equal(latest.config.stackingRule, 'any');
      assert.equal(latest.config.openingCardRule, 'classic');
      assert.equal(latest.config.unoPenalty, 'off');
      assert.equal(latest.config.maxStackPenalty, 50);
      assert.equal(latest.config.pointTarget, 250);
    } finally {
      unoManager.dispose();
    }
  });

  it('14. enforces all new custom UNO rules (drawMode, stackingRule, openingCardRule, unoPenalty, maxStackPenalty, pointTarget, wd4 none)', () => {
    // a) drawMode = until_playable digs until playable card & stops on Mercy limit
    const digState = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-g1', color: 'green', value: '1' }] },
        { id: 'p2', hand: [{ id: 'p2-b2', color: 'blue', value: '2' }] }
      ],
      {
        config: {
          variant: 'custom',
          deckType: 'classic',
          drawMode: 'until_playable',
          mercyLimit: 0,
          unoPenalty: 'off'
        },
        topCard: { id: 'top-r5', color: 'red', value: '5' },
        activeColor: 'red',
        drawPile: [
          { id: 'hit-r9', color: 'red', value: '9' },
          { id: 'miss-y3', color: 'yellow', value: '3' },
          { id: 'miss-b7', color: 'blue', value: '7' }
        ]
      }
    );
    drawOneCard(digState, 'p1');
    assert.equal(digState.status, 'WAITING_DRAWN_ACTION');
    assert.equal(digState.drawnCardId, 'hit-r9');
    assert.equal(digState.players[0].hand.length, 4);
    playDrawnCard(digState, 'p1');

    // Mercy elimination mid-dig
    const digMercy = makeNoMercyState(
      [
        { id: 'p1', hand: makeCards(14, 'p1m', 'green', '1') },
        { id: 'p2', hand: [{ id: 'p2-b2', color: 'blue', value: '2' }] },
        { id: 'p3', hand: [{ id: 'p3-r3', color: 'red', value: '3' }] }
      ],
      {
        config: {
          variant: 'custom',
          deckType: 'no_mercy',
          drawMode: 'until_playable',
          mercyLimit: 15
        },
        topCard: { id: 'top-r5', color: 'red', value: '5' },
        activeColor: 'red',
        drawPile: [
          { id: 'm-r9', color: 'red', value: '9' },
          { id: 'm-b1', color: 'blue', value: '1' }
        ]
      }
    );
    drawOneCard(digMercy, 'p1');
    assert.equal(digMercy.players[0].eliminated, true);

    // b) unoPenalty = off skips vulnerability when playing down to 1 card
    const penaltyOff = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-r1', color: 'red', value: '1' }, { id: 'p1-b2', color: 'blue', value: '2' }] },
        { id: 'p2', hand: [{ id: 'p2-r2', color: 'red', value: '2' }] }
      ],
      {
        config: { variant: 'custom', deckType: 'classic', unoPenalty: 'off', mercyLimit: 0 },
        topCard: { id: 'top-r5', color: 'red', value: '5' },
        activeColor: 'red'
      }
    );
    playCard(penaltyOff, 'p1', 'p1-r1');
    assert.equal(penaltyOff.unoVulnerablePlayerIds.length, 0);

    // c) stackingRule = any allows +2 on +10, and maxStackPenalty = 25 caps stack
    const stackAny = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-w10', color: 'wild', value: 'wild10' }, { id: 'p1-r1', color: 'red', value: '1' }] },
        { id: 'p2', hand: [{ id: 'p2-rd2', color: 'red', value: 'draw2' }, { id: 'p2-g3', color: 'green', value: '3' }] },
        { id: 'p3', hand: [{ id: 'p3-w25', color: 'wild', value: 'wild25' }, { id: 'p3-b4', color: 'blue', value: '4' }] },
        { id: 'p4', hand: [{ id: 'p4-bd2', color: 'blue', value: 'draw2' }, { id: 'p4-y2', color: 'yellow', value: '2' }] }
      ],
      {
        config: {
          variant: 'custom',
          deckType: 'no_mercy',
          allowStacking: true,
          stackingRule: 'any',
          maxStackPenalty: 25,
          mercyLimit: 0
        },
        topCard: { id: 'top-r5', color: 'red', value: '5' },
        activeColor: 'red'
      }
    );
    playCard(stackAny, 'p1', 'p1-w10');
    chooseWildColor(stackAny, 'p1', 'red');
    playCard(stackAny, 'p2', 'p2-rd2');
    assert.equal(stackAny.pendingDrawCount, 12);
    playCard(stackAny, 'p3', 'p3-w25');
    chooseWildColor(stackAny, 'p3', 'blue');
    assert.equal(stackAny.pendingDrawCount, 25);
    assert.equal(isCardPlayable({ id: 'p4-bd2', color: 'blue', value: 'draw2' }, stackAny.players[3].hand, stackAny), false);

    // d) openingCardRule = number_only forces numeric colored opener on classic deck
    for (let i = 0; i < 8; i += 1) {
      const openingMatch = createUnoMatch({
        players: [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }],
        config: { variant: 'custom', deckType: 'classic', openingCardRule: 'number_only' }
      });
      startUnoRound(openingMatch);
      const top = openingMatch.discardPile[openingMatch.discardPile.length - 1];
      assert.ok(UNO_NUMBER_VALUES.includes(top.value));
      assert.ok(UNO_COLORS.includes(top.color));
    }

    // e) wildDraw4Rule = none applies +4 directly without challenge, and pointTarget = 250 ends game at 250+
    const wd4None = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-w4', color: 'wild', value: 'wild4' }], score: 210 },
        { id: 'p2', hand: [{ id: 'p2-w', color: 'wild', value: 'wild' }] }
      ],
      {
        config: {
          variant: 'custom',
          deckType: 'classic',
          allowStacking: false,
          wildDraw4Rule: 'none',
          gameMode: 'points500',
          pointTarget: 250,
          mercyLimit: 0
        },
        topCard: { id: 'top-r5', color: 'red', value: '5' },
        activeColor: 'red',
        drawPile: makeCards(10, 'pt', 'red', '2')
      }
    );
    playCard(wd4None, 'p1', 'p1-w4');
    // P1 wins immediately: victim P2 holds 1 wild (50) + 4 drawn '2' cards (8) -> 210 + 58 = 268 >= 250
    assert.equal(wd4None.status, 'GAME_OVER');
    assert.equal(wd4None.players[0].score, 268);
    assert.equal(wd4None.config.pointTarget, 250);

    // Also verify wildDraw4Rule = none mid-hand skips challenge phase
    const wd4NoneMid = makeNoMercyState(
      [
        { id: 'p1', hand: [{ id: 'p1-w4', color: 'wild', value: 'wild4' }, { id: 'p1-r1', color: 'red', value: '1' }] },
        { id: 'p2', hand: [{ id: 'p2-b2', color: 'blue', value: '2' }] }
      ],
      {
        config: {
          variant: 'custom',
          deckType: 'classic',
          allowStacking: false,
          wildDraw4Rule: 'none',
          mercyLimit: 0
        },
        topCard: { id: 'top-r5', color: 'red', value: '5' },
        activeColor: 'red'
      }
    );
    playCard(wd4NoneMid, 'p1', 'p1-w4');
    chooseWildColor(wd4NoneMid, 'p1', 'green');
    assert.equal(wd4NoneMid.status, 'PLAYING');
    assert.equal(wd4NoneMid.players[1].hand.length, 5);
  });
});
