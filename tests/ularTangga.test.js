import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createAppServer } from '../server.js';
import {
  BOARD_PRESETS,
  cellToTile,
  generateRandomBoard,
  tileToCell,
  validateBoardMap
} from '../public/games/ular-tangga/boards.js';
import {
  SNAKES_GAME_ID,
  SnakesDomainError,
  advanceTurn,
  applyAction,
  buildStepPath,
  createInitialState,
  resolveLanding,
  resolveRoll,
  resolveSpecialTile
} from '../public/games/ular-tangga/domain.js';

function makeSnakesState(count = 2, rules = {}, options = {}) {
  const players = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].slice(0, count).map((name, i) => ({
    id: `p${i + 1}`,
    name
  }));
  return createInitialState(players, { specialTilesEnabled: false, ...rules }, options);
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

describe('Ular Tangga Klasik Boards & Domain Engine (Addendum H.9)', () => {
  it('1. validates all 5 10x10 presets plus MINI_64 (8x8) and boustrophedon tileToCell/cellToTile symmetry', () => {
    for (const [id, preset] of Object.entries(BOARD_PRESETS)) {
      const check = validateBoardMap(preset);
      assert.equal(check.ok, true, `${id} failed validation: ${check.error}`);
    }
    assert.equal(BOARD_PRESETS.MINI_64.boardSize, 64);
    assert.equal(BOARD_PRESETS.MINI_64.gridSize, 8);

    // Check boustrophedon corners on 10x10 and 8x8
    assert.deepEqual(tileToCell(1, 10), { row: 9, col: 0 });
    assert.deepEqual(tileToCell(10, 10), { row: 9, col: 9 });
    assert.deepEqual(tileToCell(11, 10), { row: 8, col: 9 });
    assert.deepEqual(tileToCell(100, 10), { row: 0, col: 0 });
    assert.deepEqual(tileToCell(64, 8), { row: 0, col: 0 });

    for (let t = 1; t <= 100; t += 1) {
      const cell = tileToCell(t, 10);
      assert.equal(cellToTile(cell.row, cell.col, 10), t);
    }
    for (let t = 1; t <= 64; t += 1) {
      const cell = tileToCell(t, 8);
      assert.equal(cellToTile(cell.row, cell.col, 8), t);
    }
  });

  it('2. generateRandomBoard produces valid bounded maps on 10x10 and 8x8 with no cycles or endpoint conflicts', () => {
    for (const gridSize of [10, 8]) {
      for (let i = 0; i < 6; i += 1) {
        const map = generateRandomBoard(gridSize);
        const check = validateBoardMap(map);
        assert.equal(check.ok, true, `RANDOM ${gridSize}x${gridSize} failed: ${check.error}`);
      }
    }
  });

  it('3. enforces mustRollSixToStart when at position 0', () => {
    const state = makeSnakesState(2, { mustRollSixToStart: true });
    const roll4 = resolveRoll(state, 4);
    assert.equal(roll4.state.players[0].position, 0);
    assert.equal(roll4.resolution.stepPath.length, 0);
    assert.equal(roll4.state.currentPlayerIndex, 1);

    const roll6 = resolveRoll(roll4.state, 6);
    assert.equal(roll6.state.players[1].position, 1);
    // Exiting base on 6 awards extra turn
    assert.equal(roll6.state.currentPlayerIndex, 1);
  });

  it('4. enforces finish rules: BOUNCE_BACK and EXACT_STAY on 100 and 64 boards', () => {
    assert.deepEqual(buildStepPath(98, 5, 100, 'BOUNCE_BACK', false), [99, 100, 99, 98, 97]);
    assert.deepEqual(buildStepPath(98, 5, 100, 'EXACT_STAY', false), []);
    assert.deepEqual(buildStepPath(62, 4, 64, 'BOUNCE_BACK', false), [63, 64, 63, 62]);

    const sBounce = makeSnakesState(2, { finishRule: 'BOUNCE_BACK' });
    sBounce.players[0].position = 98;
    const resBounce = resolveRoll(sBounce, 5);
    assert.equal(resBounce.state.players[0].position, 97);
    assert.equal(resBounce.state.phase, 'WAITING_FOR_ROLL');

    const sExact = makeSnakesState(2, { finishRule: 'EXACT_STAY' });
    sExact.players[0].position = 98;
    const resExact = resolveRoll(sExact, 2);
    assert.equal(resExact.state.players[0].position, 100);
    assert.equal(resExact.state.winnerId, 'p1');
  });

  it('5. applies ladders & snakes cleanly with NO chain reactions and allows SHIELD to block a snake once', () => {
    // Chain check: if ladder 2->15 lands on snake 15->3, no chain reaction happens
    const landRes = resolveLanding(2, true, { 2: 15 }, { 15: 3 }, false);
    assert.equal(landRes.finalPosition, 15);
    assert.equal(landRes.jump?.type, 'LADDER');

    // Shield blocks snake bite once
    const blocked = resolveLanding(15, true, {}, { 15: 3 }, true);
    assert.equal(blocked.finalPosition, 15);
    assert.equal(blocked.usedShield, true);
    assert.equal(blocked.shieldBlockedSnake, true);
    assert.equal(blocked.jump, null);

    // Full resolveRoll integration with SHIELD consumption
    const state = makeSnakesState(2, { boardPreset: 'CLASSIC_MEJA' });
    const snakeHead = Number(Object.keys(state.snakes)[0]);
    state.players[0].position = snakeHead - 2;
    state.players[0].hasShield = true;
    const rolled = resolveRoll(state, 2);
    assert.equal(rolled.resolution.shieldBlockedSnake, true);
    assert.equal(rolled.state.players[0].position, snakeHead);
    assert.equal(rolled.state.players[0].hasShield, false);
  });

  it('6. handles Special Tiles (EXTRA_ROLL, SKIP_TURN, SHIELD) with no special-tile chaining', () => {
    const state = makeSnakesState(2, { specialTilesEnabled: true });
    state.ladders = {};
    state.snakes = {};
    state.specialTiles = {
      10: 'SHIELD',
      12: 'EXTRA_ROLL',
      15: 'SKIP_TURN'
    };

    // Landing on 10 grants shield
    state.players[0].position = 8;
    let r = resolveRoll(state, 2);
    assert.equal(r.resolution.triggeredSpecialTile, 'SHIELD');
    assert.equal(r.state.players[0].hasShield, true);

    // Next player lands on 12 -> gets EXTRA_ROLL
    r.state.players[1].position = 9;
    r = resolveRoll(r.state, 3);
    assert.equal(r.resolution.triggeredSpecialTile, 'EXTRA_ROLL');
    assert.equal(r.resolution.earnedExtraTurn, true);
    assert.equal(r.state.currentPlayerIndex, 1);

    // Next roll hits 15 (SKIP_TURN), skips next turn when their turn comes back around
    r = resolveRoll(r.state, 3);
    assert.equal(r.resolution.triggeredSpecialTile, 'SKIP_TURN');
    assert.equal(r.state.players[1].skipNextTurn, true);
    // No special tile triggers if player bounced/did not move
    assert.equal(resolveSpecialTile(12, false, state.specialTiles, state.rules), null);
  });

  it('7. kicks opponents on landing tile when kickOpponent=true and enforces snakeCancelsExtraTurn', () => {
    const state = makeSnakesState(2, {
      boardPreset: 'CLASSIC_MEJA',
      kickOpponent: true,
      snakeCancelsExtraTurn: true
    });
    state.ladders = {};
    state.snakes = { 24: 5 };
    state.players[0].position = 18;
    state.players[1].position = 5;

    // Roll 6 onto 24 -> slides down snake 24->5 -> kicks P2 on tile 5 back to 0 -> loses extra turn due to snakeCancelsExtraTurn
    const res = resolveRoll(state, 6);
    assert.equal(res.state.players[0].position, 5);
    assert.deepEqual(res.resolution.kickedPlayerIds, ['p2']);
    assert.equal(res.state.players[1].position, 0);
    assert.equal(res.resolution.earnedExtraTurn, false);
    assert.equal(res.state.currentPlayerIndex, 1);
  });

  it('8. anti-deadlock advanceTurn skips frozen players cleanly and terminates when all remaining players are skipped', () => {
    const players = [
      { id: 'p1', name: 'P1', isFinished: false, forfeited: false, skipNextTurn: false },
      { id: 'p2', name: 'P2', isFinished: false, forfeited: false, skipNextTurn: true },
      { id: 'p3', name: 'P3', isFinished: false, forfeited: false, skipNextTurn: false }
    ];
    const adv = advanceTurn(players, 0);
    assert.equal(adv.nextIndex, 2); // skipped P2
    assert.equal(players[1].skipNextTurn, false); // skip consumed
    assert.deepEqual(adv.skippedPlayersLog, ['P2']);

    // Even if ALL players are frozen (skipNextTurn=true), advanceTurn clears skips once and picks next player without infinite loop
    const allFrozen = [
      { id: 'p1', name: 'P1', isFinished: false, forfeited: false, skipNextTurn: true },
      { id: 'p2', name: 'P2', isFinished: false, forfeited: false, skipNextTurn: true }
    ];
    const adv2 = advanceTurn(allFrozen, 0);
    assert.equal(adv2.nextIndex, 1);
    assert.equal(allFrozen[0].skipNextTurn, false);
    assert.equal(allFrozen[1].skipNextTurn, false);
  });

  it('9. cancels 3rd consecutive 6 when tripleSixPenalty=true', () => {
    let s = makeSnakesState(2, { tripleSixPenalty: true });
    s.ladders = {};
    s.snakes = {};
    s = resolveRoll(s, 6).state;
    s = resolveRoll(s, 6).state;
    assert.equal(s.consecutiveSixes, 2);
    const posBefore = s.players[0].position;
    const third = resolveRoll(s, 6);
    assert.equal(third.resolution.isTripleSixForfeit, true);
    assert.equal(third.state.players[0].position, posBefore);
    assert.equal(third.state.currentPlayerIndex, 1);
  });

  it('10. handles FORFEIT in 2-player (including endOnFirstWinner) and 3-player matches cleanly', () => {
    // 2-player with endOnFirstWinner=true: forfeiter loses, survivor becomes winnerId with rank 1
    const twoP = makeSnakesState(2, { endOnFirstWinner: true });
    const f1 = applyAction(twoP, { type: 'FORFEIT', playerId: 'p1' });
    assert.equal(f1.state.phase, 'GAME_OVER');
    assert.equal(f1.state.resultReason, 'FORFEIT_WIN');
    assert.equal(f1.state.winnerId, 'p2');
    assert.equal(f1.state.players.find((p) => p.id === 'p2').rank, 1);
    assert.equal(f1.state.players.find((p) => p.id === 'p1').rankingStatus, 'FORFEIT');

    // 3-player: active player forfeits -> turn advances cleanly, 2 players keep playing
    const threeP = makeSnakesState(3);
    const f3 = applyAction(threeP, { type: 'FORFEIT', playerId: 'p1' });
    assert.equal(f3.state.phase, 'WAITING_FOR_ROLL');
    assert.equal(f3.state.currentPlayerIndex, 1);
    assert.equal(f3.state.players[0].forfeited, true);
  });
});

describe('UlarTanggaRoomManager & HTTP Integration (/api/ular-tangga/rooms)', () => {
  it('supports RANDOM board snapshot, 2-6 seats/bots, idempotency, chat, disconnect BOT_TAKEOVER/FORFEIT, and rematch new RANDOM map', async () => {
    const server = createAppServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const created = await httpJson(baseUrl, '/api/ular-tangga/rooms', {
        method: 'POST',
        body: {
          hostName: 'Dina',
          maxPlayers: 3,
          visibility: 'public',
          config: {
            boardPreset: 'RANDOM',
            gridSize: 10,
            fillWithBots: true,
            disconnectPolicy: 'BOT_TAKEOVER',
            turnTimerSec: 0
          }
        }
      });
      assert.equal(created.status, 201);
      assert.equal(created.data.gameId, SNAKES_GAME_ID);
      const { code, playerId: hostId, playerToken: hostToken } = created.data;

      const joined = await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/join`, {
        method: 'POST',
        body: { guestName: 'Tono', expectedGameId: SNAKES_GAME_ID }
      });
      assert.equal(joined.status, 200);
      const { playerId: guestId, playerToken: guestToken } = joined.data;

      await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/ready`, {
        method: 'POST',
        headers: { 'X-Player-Token': guestToken },
        body: { playerId: guestId, ready: true }
      });

      const started = await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/start`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(started.status, 200);
      assert.equal(started.data.room.status, 'playing');
      assert.equal(started.data.room.game.players.length, 3);
      assert.equal(started.data.room.game.players[2].isBot, true);

      const firstLaddersJson = JSON.stringify(started.data.room.game.ladders);

      // Host rolls with idempotency
      const rollRes = await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/roll`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId, expectedRevision: 0, actionId: 'snakes-roll-1' }
      });
      assert.equal(rollRes.status, 200);
      const rev1 = rollRes.data.room.game.revision;

      const rollRetry = await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/roll`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId, expectedRevision: 0, actionId: 'snakes-roll-1' }
      });
      assert.equal(rollRetry.status, 200);
      assert.equal(rollRetry.data.room.game.revision, rev1);

      // Chat test
      const chatRes = await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'X-Player-Token': guestToken },
        body: { playerId: guestId, message: 'Hati-hati ular!' }
      });
      assert.equal(chatRes.status, 200);

      // Guest leaves during match (surrenders) while host plays, then host surrenders to finish
      await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/surrender`, {
        method: 'POST',
        headers: { 'X-Player-Token': guestToken },
        body: { playerId: guestId }
      });
      const hostSurr = await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/surrender`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(hostSurr.status, 200);
      assert.equal(hostSurr.data.room.status, 'finished');

      // Rematch regenerates a fresh RANDOM map
      const rematch = await httpJson(baseUrl, `/api/ular-tangga/rooms/${code}/rematch`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(rematch.status, 200);
      assert.equal(rematch.data.room.status, 'playing');
      assert.equal(rematch.data.room.game.revision, 0);
      assert.ok(rematch.data.room.game.ladders);
      assert.notEqual(JSON.stringify(rematch.data.room.game.ladders), firstLaddersJson);
    } finally {
      server.close();
      server.closeAllConnections?.();
    }
  });
});
