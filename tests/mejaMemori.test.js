import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, it } from 'node:test';
import { RoomError, RoomManager } from '../server/games/meja-memori/roomManager.js';
import {
  CARD_COUNT_PRESETS,
  PEEK_PRESETS,
  TURN_PRESETS,
  calculateMatchPoints,
  computeOptimalGrid,
  computeWinners,
  createShuffledDeck,
  isValidCardCount,
  isValidMaxPlayers,
  isValidPeekSeconds,
  isValidTurnSeconds,
  normalizeCardCount,
  normalizePeekSeconds,
  normalizeTurnSeconds
} from '../public/js/shared/rules.js';
import { getSymbolMeta } from '../public/js/shared/symbols.js';
import { SKILL_CATALOG, dealRandomSkills } from '../public/games/meja-memori/skills.js';
import { createAppServer } from '../server.js';

describe('sharedRules & symbols', () => {
  it('validates card counts up to 200 and rejects invalid values', () => {
    for (const count of CARD_COUNT_PRESETS) {
      assert.equal(isValidCardCount(count), true);
    }
    assert.equal(isValidCardCount(150), true);
    assert.equal(isValidCardCount(200), true);
    assert.equal(isValidCardCount(144), true);
    assert.equal(isValidCardCount(15), false);
    assert.equal(isValidCardCount(2), false);
    assert.equal(isValidCardCount(202), false);
    assert.equal(normalizeCardCount(151), 152);
    assert.equal(normalizeCardCount(999), 200);
  });

  it('validates peek presets (0, 0.5, 1..10) and turn timer presets (0..60s)', () => {
    for (const sec of PEEK_PRESETS) {
      assert.equal(isValidPeekSeconds(sec), true);
    }
    for (const sec of TURN_PRESETS) {
      assert.equal(isValidTurnSeconds(sec), true);
    }
    assert.equal(normalizePeekSeconds(0.5), 0.5);
    assert.equal(normalizePeekSeconds(7.3), 7.5);
    assert.equal(normalizePeekSeconds(45), 30);
    assert.equal(isValidPeekSeconds(-1), false);
    assert.equal(isValidPeekSeconds(31), false);

    assert.equal(normalizeTurnSeconds(7), 7);
    assert.equal(normalizeTurnSeconds(90), 60);
    assert.equal(isValidTurnSeconds(-1), false);
    assert.equal(isValidTurnSeconds(61), false);
  });

  it('computes responsive grids that fit all cards up to 200 inside full-screen canvas', () => {
    for (const count of [12, 36, 100, 150, 200]) {
      const g = computeOptimalGrid(count, 1340, 660);
      assert.ok(g.cols * g.rows >= count);
      assert.ok(g.cardW >= 40, `Expected readable cardW for ${count}, got ${g.cardW}`);
      assert.ok(g.cardH >= 40, `Expected readable cardH for ${count}, got ${g.cardH}`);
      const usedW = g.cols * g.cardW + (g.cols - 1) * g.gap;
      const usedH = g.rows * g.cardH + (g.rows - 1) * g.gap;
      assert.ok(usedW <= 1340.5);
      assert.ok(usedH <= 660.5);
    }
  });

  it('produces 100 unique (emblem, suit) visual pairs for 200-card decks', () => {
    const deck = createShuffledDeck(200);
    assert.equal(deck.length, 200);
    const visualKeys = new Set();
    const pairCounts = new Map();
    for (const card of deck) {
      pairCounts.set(card.symbolId, (pairCounts.get(card.symbolId) || 0) + 1);
      const meta = getSymbolMeta(card.symbolId);
      visualKeys.add(`${meta.emblemIndex}-${meta.suitIndex}`);
    }
    assert.equal(pairCounts.size, 100);
    assert.equal(visualKeys.size, 100);
    for (const qty of pairCounts.values()) {
      assert.equal(qty, 2);
    }
  });

  it('calculates streak match points accurately', () => {
    assert.equal(calculateMatchPoints(1), 10);
    assert.equal(calculateMatchPoints(2), 15);
    assert.equal(calculateMatchPoints(3), 20);
  });
});

describe('RoomManager', () => {
  it('supports peek phase before play and hides cards once peek expires', async () => {
    const manager = new RoomManager({ mismatchDelayMs: 30, peekScale: 0.02 });
    try {
      const host = manager.createRoom({ hostName: 'Budi', cardCount: 150, peekSeconds: 2 });
      assert.equal(host.room.cardCount, 150);
      assert.equal(host.room.peekSeconds, 2);

      const guest = manager.joinRoom({ code: host.room.code, guestName: 'Sari' });
      const peeking = manager.startGame({
        code: host.room.code,
        playerId: host.playerId
      });

      assert.equal(peeking.status, 'peeking');
      assert.equal(peeking.deck.length, 150);
      assert.ok(peeking.peekRemainingMs > 0);
      for (const card of peeking.deck) {
        assert.equal(card.faceUp, true);
        assert.notEqual(card.symbolId, null);
      }

      // Flipping during peek must be blocked
      assert.throws(
        () =>
          manager.flipCard({
            code: host.room.code,
            playerId: host.playerId,
            cardIndex: 0
          }),
        (err) => err instanceof RoomError && err.statusCode === 409
      );

      await delay(70);

      const playing = manager.getRoomState({ code: host.room.code, playerId: guest.playerId });
      assert.equal(playing.status, 'playing');
      assert.equal(playing.peekRemainingMs, 0);
      for (const card of playing.deck) {
        assert.equal(card.faceUp, false);
        assert.equal(card.symbolId, null);
      }
    } finally {
      manager.dispose();
    }
  });

  it('keeps turn on match, switches on mismatch, and rematches with 200 cards + 0.5s peek', async () => {
    const manager = new RoomManager({ mismatchDelayMs: 35, peekScale: 0.05, rng: () => 0.42 });
    try {
      const host = manager.createRoom({ hostName: 'P1', cardCount: 12, peekSeconds: 0 });
      const guest = manager.joinRoom({ code: host.room.code, guestName: 'P2' });
      const started = manager.startGame({
        code: host.room.code,
        playerId: host.playerId
      });

      assert.equal(started.status, 'playing');
      assert.equal(started.deck.length, 12);
      assert.equal(started.currentTurn, 0);
      for (const card of started.deck) {
        assert.equal(card.symbolId, null);
      }

      const rawRoom = manager.rooms.get(host.room.code);
      const bySymbol = new Map();
      for (const c of rawRoom.deck) {
        if (!bySymbol.has(c.symbolId)) bySymbol.set(c.symbolId, []);
        bySymbol.get(c.symbolId).push(c.index);
      }
      const pairs = Array.from(bySymbol.values());

      // P1 scores 2 consecutive matches -> +10, then +15 = 25, still P1's turn
      manager.flipCard({ code: host.room.code, playerId: host.playerId, cardIndex: pairs[0][0] });
      const afterMatch1 = manager.flipCard({
        code: host.room.code,
        playerId: host.playerId,
        cardIndex: pairs[0][1]
      });
      assert.equal(afterMatch1.players[0].score, 10);
      assert.equal(afterMatch1.currentTurn, 0);

      manager.flipCard({ code: host.room.code, playerId: host.playerId, cardIndex: pairs[1][0] });
      const afterMatch2 = manager.flipCard({
        code: host.room.code,
        playerId: host.playerId,
        cardIndex: pairs[1][1]
      });
      assert.equal(afterMatch2.players[0].score, 25);
      assert.equal(afterMatch2.currentTurn, 0);

      // P1 misses -> turn switches to P2 after mismatch delay
      manager.flipCard({ code: host.room.code, playerId: host.playerId, cardIndex: pairs[2][0] });
      manager.flipCard({ code: host.room.code, playerId: host.playerId, cardIndex: pairs[3][0] });
      await delay(60);

      const switched = manager.getRoomState({ code: host.room.code, playerId: guest.playerId });
      assert.equal(switched.currentTurn, 1);
      assert.equal(switched.streak, 0);

      // P2 finishes the rest
      for (let p = 2; p < pairs.length; p += 1) {
        manager.flipCard({ code: host.room.code, playerId: guest.playerId, cardIndex: pairs[p][0] });
        manager.flipCard({ code: host.room.code, playerId: guest.playerId, cardIndex: pairs[p][1] });
      }

      const finished = manager.getRoomState({ code: host.room.code, playerId: host.playerId });
      assert.equal(finished.status, 'finished');
      assert.equal(finished.winner, 1);

      // Rematch with 200 cards and 0.5s peek
      const round2 = manager.startGame({
        code: host.room.code,
        playerId: host.playerId,
        cardCount: 200,
        peekSeconds: 0.5
      });
      assert.equal(round2.status, 'peeking');
      assert.equal(round2.round, 2);
      assert.equal(round2.cardCount, 200);
      assert.equal(round2.peekSeconds, 0.5);
      assert.equal(round2.deck.length, 200);
      assert.equal(round2.currentTurn, 1);

      await delay(50);
      const afterPeek = manager.getRoomState({ code: host.room.code, playerId: host.playerId });
      assert.equal(afterPeek.status, 'playing');
      assert.equal(afterPeek.deck[0].symbolId, null);
    } finally {
      manager.dispose();
    }
  });

  it('resets per-turn timer on correct answer and switches turn on timeout', async () => {
    // 7s * 0.015 = 105ms per turn for fast deterministic testing
    const manager = new RoomManager({
      mismatchDelayMs: 30,
      turnScale: 0.015,
      rng: () => 0.37
    });
    try {
      const host = manager.createRoom({
        hostName: 'P1',
        cardCount: 12,
        peekSeconds: 0,
        turnSeconds: 7
      });
      const guest = manager.joinRoom({ code: host.room.code, guestName: 'P2' });
      const started = manager.startGame({
        code: host.room.code,
        playerId: host.playerId
      });

      assert.equal(started.turnSeconds, 7);
      assert.equal(started.turnDurationMs, 105);
      assert.ok(started.turnRemainingMs > 50);

      const rawRoom = manager.rooms.get(host.room.code);
      const bySymbol = new Map();
      for (const c of rawRoom.deck) {
        if (!bySymbol.has(c.symbolId)) bySymbol.set(c.symbolId, []);
        bySymbol.get(c.symbolId).push(c.index);
      }
      const pairs = Array.from(bySymbol.values());

      // Wait ~65ms (more than half the turn timer), then P1 answers correctly -> timer MUST reset back near 105ms
      await delay(65);
      manager.flipCard({ code: host.room.code, playerId: host.playerId, cardIndex: pairs[0][0] });
      const afterMatch = manager.flipCard({
        code: host.room.code,
        playerId: host.playerId,
        cardIndex: pairs[0][1]
      });
      assert.equal(afterMatch.currentTurn, 0);
      assert.equal(afterMatch.players[0].score, 10);
      assert.ok(
        afterMatch.turnRemainingMs >= 80,
        `Expected turn timer to reset near 105ms, got ${afterMatch.turnRemainingMs}`
      );

      // Still P1's turn 65ms later (would have timed out without reset!)
      await delay(65);
      const midSecondTurn = manager.getRoomState({ code: host.room.code, playerId: host.playerId });
      assert.equal(midSecondTurn.currentTurn, 0);

      // Now P1 flips 1 card and lets time expire -> card closes, streak resets, turn switches to P2!
      manager.flipCard({ code: host.room.code, playerId: host.playerId, cardIndex: pairs[1][0] });
      await delay(75);

      const afterTimeout = manager.getRoomState({ code: host.room.code, playerId: guest.playerId });
      assert.equal(afterTimeout.currentTurn, 1);
      assert.equal(afterTimeout.streak, 0);
      assert.equal(afterTimeout.deck[pairs[1][0]].faceUp, false);
      assert.equal(afterTimeout.deck[pairs[1][0]].symbolId, null);
      assert.equal(afterTimeout.lastEvent.type, 'turn_timeout');
      assert.equal(afterTimeout.lastEvent.timedOutPlayer, 0);
      assert.ok(afterTimeout.turnRemainingMs > 0);
    } finally {
      manager.dispose();
    }
  });

  it('supports 3-4 player rooms with sequential turn cycling (P1->P2->P3->P4->P1), ties, and rematch rotation', async () => {
    assert.equal(isValidMaxPlayers(2), true);
    assert.equal(isValidMaxPlayers(3), true);
    assert.equal(isValidMaxPlayers(4), true);
    assert.equal(isValidMaxPlayers(1), false);
    assert.equal(isValidMaxPlayers(5), false);

    assert.deepEqual(computeWinners([{ score: 10 }, { score: 25 }, { score: 25 }, { score: 0 }]), {
      winner: 'draw',
      winners: [1, 2]
    });

    const manager = new RoomManager({
      mismatchDelayMs: 25,
      turnScale: 0.01,
      rng: () => 0.23
    });

    try {
      const p1 = manager.createRoom({
        hostName: 'Ani',
        cardCount: 12,
        peekSeconds: 0,
        turnSeconds: 0,
        maxPlayers: 4
      });
      const p2 = manager.joinRoom({ code: p1.room.code, guestName: 'Budi' });
      const p3 = manager.joinRoom({ code: p1.room.code, guestName: 'Cici' });
      const p4 = manager.joinRoom({ code: p1.room.code, guestName: 'Dodi' });

      assert.equal(p2.playerIndex, 1);
      assert.equal(p3.playerIndex, 2);
      assert.equal(p4.playerIndex, 3);

      // 5th player rejected
      assert.throws(
        () => manager.joinRoom({ code: p1.room.code, guestName: 'Eko' }),
        (err) => err instanceof RoomError && err.statusCode === 409
      );

      // Cannot shrink maxPlayers below current 4 joined players
      assert.throws(
        () =>
          manager.updateConfig({
            code: p1.room.code,
            playerId: p1.playerId,
            maxPlayers: 3
          }),
        (err) => err instanceof RoomError && err.statusCode === 409
      );

      const started = manager.startGame({ code: p1.room.code, playerId: p1.playerId });
      assert.equal(started.players.length, 4);
      assert.equal(started.currentTurn, 0);

      const rawRoom = manager.rooms.get(p1.room.code);
      const bySymbol = new Map();
      for (const c of rawRoom.deck) {
        if (!bySymbol.has(c.symbolId)) bySymbol.set(c.symbolId, []);
        bySymbol.get(c.symbolId).push(c.index);
      }
      const pairs = Array.from(bySymbol.values());

      // P1 misses -> turn moves to P2 (index 1)
      manager.flipCard({ code: p1.room.code, playerId: p1.playerId, cardIndex: pairs[0][0] });
      manager.flipCard({ code: p1.room.code, playerId: p1.playerId, cardIndex: pairs[1][0] });
      await delay(45);
      assert.equal(manager.getRoomState({ code: p1.room.code, playerId: p2.playerId }).currentTurn, 1);

      // P2 matches pair 0 (+10) and keeps turn, then misses -> turn moves to P3 (index 2)
      manager.flipCard({ code: p1.room.code, playerId: p2.playerId, cardIndex: pairs[0][0] });
      const p2Match = manager.flipCard({
        code: p1.room.code,
        playerId: p2.playerId,
        cardIndex: pairs[0][1]
      });
      assert.equal(p2Match.currentTurn, 1);
      assert.equal(p2Match.players[1].score, 10);

      manager.flipCard({ code: p1.room.code, playerId: p2.playerId, cardIndex: pairs[1][0] });
      manager.flipCard({ code: p1.room.code, playerId: p2.playerId, cardIndex: pairs[2][0] });
      await delay(45);
      assert.equal(manager.getRoomState({ code: p1.room.code, playerId: p3.playerId }).currentTurn, 2);

      // P3 misses -> turn moves to P4 (index 3)
      manager.flipCard({ code: p1.room.code, playerId: p3.playerId, cardIndex: pairs[1][0] });
      manager.flipCard({ code: p1.room.code, playerId: p3.playerId, cardIndex: pairs[2][0] });
      await delay(45);
      assert.equal(manager.getRoomState({ code: p1.room.code, playerId: p4.playerId }).currentTurn, 3);

      // P4 matches pair 1 (+10), then misses -> turn wraps back to P1 (index 0)
      manager.flipCard({ code: p1.room.code, playerId: p4.playerId, cardIndex: pairs[1][0] });
      manager.flipCard({ code: p1.room.code, playerId: p4.playerId, cardIndex: pairs[1][1] });
      manager.flipCard({ code: p1.room.code, playerId: p4.playerId, cardIndex: pairs[2][0] });
      manager.flipCard({ code: p1.room.code, playerId: p4.playerId, cardIndex: pairs[3][0] });
      await delay(45);
      assert.equal(manager.getRoomState({ code: p1.room.code, playerId: p1.playerId }).currentTurn, 0);

      // Finish remaining pairs with P1 -> P1 wins outright
      for (let i = 2; i < pairs.length; i += 1) {
        manager.flipCard({ code: p1.room.code, playerId: p1.playerId, cardIndex: pairs[i][0] });
        manager.flipCard({ code: p1.room.code, playerId: p1.playerId, cardIndex: pairs[i][1] });
      }
      const fin = manager.getRoomState({ code: p1.room.code, playerId: p1.playerId });
      assert.equal(fin.status, 'finished');
      assert.equal(fin.winner, 0);
      assert.deepEqual(fin.winners, [0]);

      // Rematch rotates starter to P2 (index 1)
      const round2 = manager.startGame({ code: p1.room.code, playerId: p1.playerId });
      assert.equal(round2.currentTurn, 1);

      // Host (P1) leaves -> P2 is promoted to Host (index 0), remaining 3 players stay in lobby
      const left = manager.leaveRoom({ code: p1.room.code, playerId: p1.playerId });
      assert.equal(left.promoted, true);
      const afterLeave = manager.getRoomState({ code: p1.room.code, playerId: p2.playerId });
      assert.equal(afterLeave.status, 'waiting');
      assert.equal(afterLeave.players.length, 3);
      assert.equal(afterLeave.players[0].name, 'Budi');
    } finally {
      manager.dispose();
    }
  });

  it('handles surrender in 2P (instant opponent win + reveal) and 3P (skip eliminated player until last survivor)', async () => {
    const manager = new RoomManager({ mismatchDelayMs: 25, rng: () => 0.19 });
    try {
      // 3-player room test
      const p1 = manager.createRoom({
        hostName: 'Ani',
        cardCount: 12,
        peekSeconds: 0,
        turnSeconds: 0,
        maxPlayers: 3
      });
      const p2 = manager.joinRoom({ code: p1.room.code, guestName: 'Budi' });
      const p3 = manager.joinRoom({ code: p1.room.code, guestName: 'Cici' });
      manager.startGame({ code: p1.room.code, playerId: p1.playerId });

      // P1 surrenders while holding turn -> game continues, turn moves to P2
      const afterP1Quit = manager.surrender({ code: p1.room.code, playerId: p1.playerId });
      assert.equal(afterP1Quit.status, 'playing');
      assert.equal(afterP1Quit.players[0].surrendered, true);
      assert.equal(afterP1Quit.currentTurn, 1);
      assert.equal(afterP1Quit.lastEvent.type, 'player_surrendered');

      // Surrendered P1 cannot flip cards anymore
      assert.throws(
        () => manager.flipCard({ code: p1.room.code, playerId: p1.playerId, cardIndex: 0 }),
        (err) => err instanceof RoomError && err.statusCode === 403
      );

      // P2 mismatches -> turn moves to P3; P3 mismatches -> turn skips P1 and returns to P2!
      const rawRoom = manager.rooms.get(p1.room.code);
      const diffIdx = rawRoom.deck.findIndex((c) => c.symbolId !== rawRoom.deck[0].symbolId);
      manager.flipCard({ code: p1.room.code, playerId: p2.playerId, cardIndex: 0 });
      manager.flipCard({ code: p1.room.code, playerId: p2.playerId, cardIndex: diffIdx });
      await delay(45);
      assert.equal(manager.getRoomState({ code: p1.room.code, playerId: p3.playerId }).currentTurn, 2);

      manager.flipCard({ code: p1.room.code, playerId: p3.playerId, cardIndex: 0 });
      manager.flipCard({ code: p1.room.code, playerId: p3.playerId, cardIndex: diffIdx });
      await delay(45);
      // Must skip surrendered P1 (0) and go to P2 (1)
      assert.equal(manager.getRoomState({ code: p1.room.code, playerId: p2.playerId }).currentTurn, 1);

      // Now P2 surrenders -> only P3 remains -> instant win for P3 & all cards revealed!
      const ended = manager.surrender({ code: p1.room.code, playerId: p2.playerId });
      assert.equal(ended.status, 'finished');
      assert.equal(ended.endedBySurrender, true);
      assert.equal(ended.winner, 2);
      assert.deepEqual(ended.winners, [2]);
      for (const card of ended.deck) {
        assert.equal(card.faceUp, true);
        assert.notEqual(card.symbolId, null);
      }

      // Next round resets surrendered flags for everyone
      const nextRound = manager.startGame({ code: p1.room.code, playerId: p1.playerId });
      assert.equal(nextRound.status, 'playing');
      assert.equal(nextRound.endedBySurrender, false);
      assert.equal(nextRound.players.every((p) => p.surrendered === false), true);
    } finally {
      manager.dispose();
    }
  });

  it('deals 3 unique random skills from 12-skill catalog and enforces private hints, double points, shield, steal, and auto-match', async () => {
    assert.equal(SKILL_CATALOG.length, 12);
    const soloHand = dealRandomSkills({ isSolo: true });
    assert.equal(soloHand.length, 3);
    assert.equal(new Set(soloHand.map((s) => s.id)).size, 3);

    const manager = new RoomManager({ mismatchDelayMs: 25, hintScale: 0.02, rng: () => 0.31 });
    try {
      const p1 = manager.createRoom({
        hostName: 'Raka',
        cardCount: 16,
        peekSeconds: 0,
        turnSeconds: 0,
        maxPlayers: 2,
        skillsEnabled: true
      });
      const p2 = manager.joinRoom({ code: p1.room.code, guestName: 'Dina' });
      const started = manager.startGame({ code: p1.room.code, playerId: p1.playerId });

      assert.equal(started.players[0].skills.length, 3);
      assert.equal(started.players[1].skills.length, 3);
      assert.equal(new Set(started.players[0].skills.map((s) => s.id)).size, 3);

      // Assign deterministic skills to P1 for thorough behavior testing
      const rawRoom = manager.rooms.get(p1.room.code);
      rawRoom.players[0].skills = [
        { id: 'radar', used: false },
        { id: 'poin_ganda', used: false },
        { id: 'buka_pasti', used: false }
      ];
      rawRoom.players[1].skills = [
        { id: 'tameng', used: false },
        { id: 'curi_poin', used: false },
        { id: 'acak_posisi', used: false }
      ];

      // 1) Radar Pasang: private hint visible ONLY to P1, hidden from P2
      const afterRadar = manager.useSkill({
        code: p1.room.code,
        playerId: p1.playerId,
        skillId: 'radar'
      });
      const p1Hinted = afterRadar.deck.filter((c) => c.hinted);
      assert.equal(p1Hinted.length, 2);
      assert.equal(p1Hinted[0].symbolId, p1Hinted[1].symbolId);

      const p2View = manager.getRoomState({ code: p1.room.code, playerId: p2.playerId });
      assert.equal(p2View.deck.filter((c) => c.hinted).length, 0);
      assert.equal(p2View.deck[p1Hinted[0].index].symbolId, null);

      // Wait for hint expiration
      await delay(70);
      const p1AfterExpire = manager.getRoomState({ code: p1.room.code, playerId: p1.playerId });
      assert.equal(p1AfterExpire.deck.filter((c) => c.hinted).length, 0);

      // 2) Poin Ganda 2x + Buka Pasti -> instant +20 points!
      manager.useSkill({ code: p1.room.code, playerId: p1.playerId, skillId: 'poin_ganda' });
      const afterAuto = manager.useSkill({
        code: p1.room.code,
        playerId: p1.playerId,
        skillId: 'buka_pasti'
      });
      assert.equal(afterAuto.players[0].score, 20);
      assert.equal(afterAuto.players[0].pairs, 1);
      assert.equal(afterAuto.currentTurn, 0);

      // P1 misses to pass turn to P2
      const hidden = rawRoom.deck.filter((c) => !c.faceUp && c.matchedBy === null);
      const diffCard = hidden.find((c) => c.symbolId !== hidden[0].symbolId);
      manager.flipCard({ code: p1.room.code, playerId: p1.playerId, cardIndex: hidden[0].index });
      manager.flipCard({ code: p1.room.code, playerId: p1.playerId, cardIndex: diffCard.index });
      await delay(45);
      assert.equal(manager.getRoomState({ code: p1.room.code, playerId: p2.playerId }).currentTurn, 1);

      // 3) P2 uses Curi Poin (steals 10 from P1's 20 -> P1=10, P2=10) + Acak Posisi + Tameng
      const afterSteal = manager.useSkill({
        code: p1.room.code,
        playerId: p2.playerId,
        skillId: 'curi_poin'
      });
      assert.equal(afterSteal.players[0].score, 10);
      assert.equal(afterSteal.players[1].score, 10);

      manager.useSkill({ code: p1.room.code, playerId: p2.playerId, skillId: 'acak_posisi' });
      manager.useSkill({ code: p1.room.code, playerId: p2.playerId, skillId: 'tameng' });

      // P2 misses with Tameng active -> turn MUST stay on P2!
      const hidden2 = rawRoom.deck.filter((c) => !c.faceUp && c.matchedBy === null);
      const diff2 = hidden2.find((c) => c.symbolId !== hidden2[0].symbolId);
      manager.flipCard({ code: p1.room.code, playerId: p2.playerId, cardIndex: hidden2[0].index });
      manager.flipCard({ code: p1.room.code, playerId: p2.playerId, cardIndex: diff2.index });
      await delay(45);

      const postShield = manager.getRoomState({ code: p1.room.code, playerId: p2.playerId });
      assert.equal(postShield.currentTurn, 1);
      assert.equal(postShield.players[1].buffs.shield, false);
      assert.equal(postShield.lastEvent.type, 'shield_saved');
    } finally {
      manager.dispose();
    }
  });
});

describe('HTTP + SSE Server Integration', () => {
  it('syncs 150-card config, peek phase, and flip events over SSE', async () => {
    const manager = new RoomManager({ mismatchDelayMs: 30, peekScale: 0.02 });
    const server = createAppServer(manager);

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    let sseReq = null;
    try {
      const createRes = await fetch(`${baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'Raka', cardCount: 100, peekSeconds: 1 })
      });
      assert.equal(createRes.status, 201);
      const created = await createRes.json();
      const playerHeaders = { 'Content-Type': 'application/json', 'X-Player-Token': created.playerToken };
      const ticketResult = await fetch(`${baseUrl}/api/rooms/${created.room.code}/sse-ticket`, {
        method: 'POST', headers: playerHeaders, body: JSON.stringify({ playerId: created.playerId })
      });
      assert.equal(ticketResult.status, 201);
      const { ticket } = await ticketResult.json();

      const receivedStates = [];
      await new Promise((resolve, reject) => {
        sseReq = http.get(
          `${baseUrl}/api/rooms/${created.room.code}/events?ticket=${ticket}`,
          (res) => {
            assert.equal(res.statusCode, 200);
            let buffer = '';
            res.setEncoding('utf-8');
            res.on('data', (chunk) => {
              buffer += chunk;
              const blocks = buffer.split('\n\n');
              buffer = blocks.pop() || '';
              for (const block of blocks) {
                const dataLine = block.split('\n').find((line) => line.startsWith('data: '));
                if (dataLine) {
                  receivedStates.push(JSON.parse(dataLine.slice(6)));
                }
              }
              if (receivedStates.length >= 1) resolve();
            });
            res.on('error', reject);
          }
        );
        sseReq.on('error', reject);
      });

      await fetch(`${baseUrl}/api/rooms/${created.room.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'Dina' })
      });

      const cfgRes = await fetch(`${baseUrl}/api/rooms/${created.room.code}/config`, {
        method: 'POST',
        headers: playerHeaders,
        body: JSON.stringify({
          playerId: created.playerId,
          cardCount: 150,
          peekSeconds: 2,
          turnSeconds: 7
        })
      });
      assert.equal(cfgRes.status, 200);
      const cfgData = await cfgRes.json();
      assert.equal(cfgData.room.turnSeconds, 7);

      const startRes = await fetch(`${baseUrl}/api/rooms/${created.room.code}/start`, {
        method: 'POST',
        headers: playerHeaders,
        body: JSON.stringify({ playerId: created.playerId })
      });
      assert.equal(startRes.status, 200);
      const startedData = await startRes.json();
      assert.equal(startedData.room.status, 'peeking');
      assert.equal(startedData.room.cardCount, 150);

      // Wait for peek timer to finish
      await delay(80);

      const flipRes = await fetch(`${baseUrl}/api/rooms/${created.room.code}/flip`, {
        method: 'POST',
        headers: playerHeaders,
        body: JSON.stringify({ playerId: created.playerId, cardIndex: 0 })
      });
      assert.equal(flipRes.status, 200);

      await delay(30);

      const latest = receivedStates[receivedStates.length - 1];
      assert.equal(latest.status, 'playing');
      assert.equal(latest.cardCount, 150);
      assert.equal(latest.deck[0].faceUp, true);
      assert.notEqual(latest.deck[0].symbolId, null);
      assert.equal(latest.deck[1].symbolId, null);
      assert.equal(latest.players[0].skills.length, 3);

      // Test POST /skill over HTTP
      const firstSkillId = latest.players[0].skills[0].id;
      const skillRes = await fetch(`${baseUrl}/api/rooms/${created.room.code}/skill`, {
        method: 'POST',
        headers: playerHeaders,
        body: JSON.stringify({ playerId: created.playerId, skillId: firstSkillId })
      });
      assert.equal(skillRes.status, 200);
      const skillData = await skillRes.json();
      assert.equal(skillData.room.players[0].skills[0].used, true);

      // Test gameId metadata + GET /info + cross-game join rejection
      assert.equal(created.room.gameId, 'meja-memori');
      const infoRes = await fetch(`${baseUrl}/api/rooms/${created.room.code}/info`);
      assert.equal(infoRes.status, 200);
      const infoBody = await infoRes.json();
      assert.equal(infoBody.info.gameId, 'meja-memori');

      const wrongGameRes = await fetch(`${baseUrl}/api/rooms/${created.room.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'SalahGame', expectedGameId: 'ular-tangga' })
      });
      assert.equal(wrongGameRes.status, 400);

      // Test POST /surrender over HTTP + SSE
      const surRes = await fetch(`${baseUrl}/api/rooms/${created.room.code}/surrender`, {
        method: 'POST',
        headers: playerHeaders,
        body: JSON.stringify({ playerId: created.playerId })
      });
      assert.equal(surRes.status, 200);
      const surData = await surRes.json();
      assert.equal(surData.room.status, 'finished');
      assert.equal(surData.room.winner, 1);
      assert.equal(surData.room.endedBySurrender, true);
    } finally {
      if (sseReq) sseReq.destroy();
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
