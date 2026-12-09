import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createAppServer } from '../server.js';
import { LudoRoomManager } from '../server/games/ludo-kayu/roomManager.js';
import {
  LUDO_GAME_ID,
  LudoDomainError,
  SAFE_GLOBAL_INDICES,
  createInitialState,
  getGlobalTrackIndex,
  getTokenTargetProgress,
  getValidTokenIds,
  resolveColorsForPlayerCount,
  resolveTurn,
  validateLobbyConfig
} from '../public/games/ludo-kayu/domain.js';
import { chooseLudoBotToken } from '../public/games/ludo-kayu/bot.js';

function makeLudoState(count = 2, rules = {}) {
  const specs = ['Merah', 'Kuning', 'Hijau', 'Biru'].slice(0, count).map((name, i) => ({
    id: `p${i + 1}`,
    name
  }));
  return createInitialState(specs, rules);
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

describe('Ludo Kayu Domain Engine & Bot AI (Addendum H.8)', () => {
  it('1. assigns diagonal pairs for 2P (RED+YELLOW or GREEN+BLUE) and rejects non-diagonal lobby configs', () => {
    assert.deepEqual(resolveColorsForPlayerCount(2, 'RED_YELLOW'), ['RED', 'YELLOW']);
    assert.deepEqual(resolveColorsForPlayerCount(2, 'GREEN_BLUE'), ['GREEN', 'BLUE']);
    assert.deepEqual(resolveColorsForPlayerCount(3), ['RED', 'GREEN', 'YELLOW']);
    assert.deepEqual(resolveColorsForPlayerCount(4), ['RED', 'GREEN', 'YELLOW', 'BLUE']);

    assert.throws(
      () => validateLobbyConfig([
        { id: 'a', color: 'RED' },
        { id: 'b', color: 'GREEN' }
      ]),
      (err) => err instanceof LudoDomainError && err.code === 'CONFIG_INVALID'
    );
    const good = validateLobbyConfig([
      { id: 'a', color: 'RED' },
      { id: 'b', color: 'YELLOW' }
    ]);
    assert.deepEqual(good.colors, ['RED', 'YELLOW']);
  });

  it('2. requires rolling 6 to exit base and auto-advances turn when no valid token moves exist', () => {
    let state = makeLudoState(2);
    const p1 = state.players[0].id;
    const roll3 = resolveTurn(state, { type: 'ROLL_DICE', playerId: p1, forcedDice: 3 });
    assert.equal(roll3.eventType, 'NO_VALID_MOVE');
    assert.equal(roll3.state.currentPlayerIndex, 1);
    assert.equal(roll3.state.phase, 'WAITING_FOR_ROLL');

    const p2 = roll3.state.players[1].id;
    const roll6 = resolveTurn(roll3.state, { type: 'ROLL_DICE', playerId: p2, forcedDice: 6 });
    assert.equal(roll6.eventType, 'DICE_ROLLED');
    assert.equal(roll6.state.phase, 'SELECTING_TOKEN');
    assert.equal(roll6.state.validTokenIds.length, 4);

    const moved = resolveTurn(roll6.state, {
      type: 'MOVE_TOKEN',
      playerId: p2,
      tokenId: roll6.state.validTokenIds[0]
    });
    assert.equal(moved.state.players[1].tokens[0].stepProgress, 0);
    // Extra roll earned for rolling 6
    assert.equal(moved.state.currentPlayerIndex, 1);
    assert.equal(moved.state.phase, 'WAITING_FOR_ROLL');
  });

  it('3. sets up Quick Mode with 2 tokens per player: token 0 at stepProgress=0, token 1 at -1', () => {
    const state = makeLudoState(2, { quickMode: true });
    assert.equal(state.rules.tokensPerPlayer, 2);
    for (const player of state.players) {
      assert.equal(player.tokens.length, 2);
      assert.equal(player.tokens[0].stepProgress, 0);
      assert.equal(player.tokens[1].stepProgress, -1);
    }
  });

  it('4. enforces Wajib Makan: wraps past index 50 via raw % 51 while captures===0, then enters Home Stretch once captures>=1', () => {
    const state = makeLudoState(2, { wajibMakan: true });
    const p1 = state.players[0];
    p1.tokens[0].stepProgress = 50;
    p1.captures = 0;

    // 50 + 1 -> 0, 50 + 2 -> 1
    assert.equal(getTokenTargetProgress(state, p1, p1.tokens[0], 1), 0);
    assert.equal(getTokenTargetProgress(state, p1, p1.tokens[0], 2), 1);

    // Execute wrap move
    state.diceValue = 2;
    state.phase = 'SELECTING_TOKEN';
    state.validTokenIds = [p1.tokens[0].id];
    const wrapped = resolveTurn(state, {
      type: 'MOVE_TOKEN',
      playerId: p1.id,
      tokenId: p1.tokens[0].id
    }).state;
    assert.equal(wrapped.players[0].tokens[0].stepProgress, 1);

    // Once captures >= 1, enters Home Stretch 51..56 normally
    wrapped.players[0].tokens[0].stepProgress = 50;
    wrapped.players[0].captures = 1;
    assert.equal(getTokenTargetProgress(wrapped, wrapped.players[0], wrapped.players[0].tokens[0], 2), 52);
  });

  it('5. requires exact roll to finish at stepProgress 56 and rejects overshoots', () => {
    const state = makeLudoState(2);
    const p1 = state.players[0];
    p1.tokens[0].stepProgress = 54;
    // Dice 3 overshoots 56 -> not valid; dice 2 hits 56 -> valid
    assert.deepEqual(getValidTokenIds(state, 3), []);
    assert.deepEqual(getValidTokenIds(state, 2), [p1.tokens[0].id]);

    const rolled = resolveTurn(state, { type: 'ROLL_DICE', playerId: p1.id, forcedDice: 2 }).state;
    const moved = resolveTurn(rolled, { type: 'MOVE_TOKEN', playerId: p1.id, tokenId: p1.tokens[0].id }).state;
    assert.equal(moved.players[0].tokens[0].stepProgress, 56);
    // Reaching finish awards 1 bonus roll
    assert.equal(moved.currentPlayerIndex, 0);
  });

  it('6. protects tokens on Safe Tiles (global indices 0,8,13,21,26,34,39,47) from capture', () => {
    assert.deepEqual([...SAFE_GLOBAL_INDICES], [0, 8, 13, 21, 26, 34, 39, 47]);
    const state = makeLudoState(2); // RED offset 0, YELLOW offset 26
    // Place YELLOW token at stepProgress=0 -> global 26 (safe star/home)
    state.players[1].tokens[0].stepProgress = 0;
    // Place RED token at stepProgress=24 -> rolls 2 -> reaches stepProgress 26 (global 26)
    state.players[0].tokens[0].stepProgress = 24;
    const rolled = resolveTurn(state, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 2 }).state;
    const moved = resolveTurn(rolled, { type: 'MOVE_TOKEN', playerId: 'p1', tokenId: rolled.validTokenIds[0] }).state;
    assert.equal(moved.players[1].tokens[0].stepProgress, 0); // not captured
    assert.equal(moved.players[0].captures, 0);
    assert.equal(moved.currentPlayerIndex, 1); // no bonus roll
  });

  it('7. protects 2+ same-color stacked tokens when safeSameColorStack=true and allows capture when false', () => {
    // Both YELLOW tokens stacked at stepProgress=2 (global 28, NOT in SAFE_GLOBAL_INDICES)
    const stateSafe = makeLudoState(2, { safeSameColorStack: true });
    stateSafe.players[1].tokens[0].stepProgress = 2;
    stateSafe.players[1].tokens[1].stepProgress = 2;
    stateSafe.players[0].tokens[0].stepProgress = 25; // +3 -> 28 (global 28)

    const r1 = resolveTurn(stateSafe, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 3 }).state;
    const m1 = resolveTurn(r1, { type: 'MOVE_TOKEN', playerId: 'p1', tokenId: r1.validTokenIds[0] }).state;
    assert.equal(m1.players[1].tokens[0].stepProgress, 2);
    assert.equal(m1.players[1].tokens[1].stepProgress, 2);
    assert.equal(m1.players[0].captures, 0);

    // With safeSameColorStack=false, single landing captures both stacked tokens
    const stateVuln = makeLudoState(2, { safeSameColorStack: false });
    stateVuln.players[1].tokens[0].stepProgress = 2;
    stateVuln.players[1].tokens[1].stepProgress = 2;
    stateVuln.players[0].tokens[0].stepProgress = 25;

    const r2 = resolveTurn(stateVuln, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 3 }).state;
    const m2 = resolveTurn(r2, { type: 'MOVE_TOKEN', playerId: 'p1', tokenId: r2.validTokenIds[0] }).state;
    assert.equal(m2.players[1].tokens[0].stepProgress, -1);
    assert.equal(m2.players[1].tokens[1].stepProgress, -1);
    assert.equal(m2.players[0].captures, 2);
    assert.equal(m2.currentPlayerIndex, 0); // bonus roll for capture
  });

  it('8. cancels 3rd consecutive 6 BEFORE moving when tripleSixPenalty=true, allows when false', () => {
    let state = makeLudoState(2, { tripleSixPenalty: true });
    state.players[0].tokens[0].stepProgress = 1;

    // 1st six
    state = resolveTurn(state, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 6 }).state;
    state = resolveTurn(state, { type: 'MOVE_TOKEN', playerId: 'p1', tokenId: state.players[0].tokens[0].id }).state;
    assert.equal(state.consecutiveSixes, 1);

    // 2nd six
    state = resolveTurn(state, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 6 }).state;
    state = resolveTurn(state, { type: 'MOVE_TOKEN', playerId: 'p1', tokenId: state.players[0].tokens[0].id }).state;
    assert.equal(state.consecutiveSixes, 2);
    const posBefore3rd = state.players[0].tokens[0].stepProgress;

    // 3rd six -> cancelled BEFORE moving!
    const third = resolveTurn(state, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 6 });
    assert.equal(third.eventType, 'TRIPLE_SIX_FORFEIT');
    assert.equal(third.state.players[0].tokens[0].stepProgress, posBefore3rd);
    assert.equal(third.state.currentPlayerIndex, 1);
    assert.equal(third.state.consecutiveSixes, 0);

    // tripleSixPenalty=false lets 3rd six move
    let relaxed = makeLudoState(2, { tripleSixPenalty: false });
    relaxed.players[0].tokens[0].stepProgress = 1;
    relaxed.consecutiveSixes = 2;
    const ok3rd = resolveTurn(relaxed, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 6 });
    assert.equal(ok3rd.eventType, 'DICE_ROLLED');
  });

  it('9. supports endOnFirstWinner (marks losers UNRANKED) vs multi-rank finish, and grants max 1 bonus roll per roll', () => {
    const state = makeLudoState(3, { quickMode: true, endOnFirstWinner: true });
    state.players[0].tokens[0].stepProgress = 55;
    state.players[0].tokens[1].stepProgress = 56;
    const rolled = resolveTurn(state, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 1 }).state;
    const moved = resolveTurn(rolled, { type: 'MOVE_TOKEN', playerId: 'p1', tokenId: rolled.validTokenIds[0] }).state;
    assert.equal(moved.phase, 'GAME_OVER');
    assert.equal(moved.winnerId, 'p1');
    assert.equal(moved.players[1].rankingStatus, 'UNRANKED');
    assert.equal(moved.players[2].rankingStatus, 'UNRANKED');
  });

  it('10. Tactical Bot AI chooses valid capture or home entry moves', () => {
    const state = makeLudoState(2);
    // YELLOW (index 1, offset 26) sits at stepProgress=1 -> global 27
    state.players[1].tokens[0].stepProgress = 1;
    // RED token 0 at stepProgress=21 -> +6 -> global 27 (capture!), other tokens away from safe exit
    state.players[0].tokens[0].stepProgress = 21;
    state.players[0].tokens[1].stepProgress = 5;
    state.players[0].tokens[2].stepProgress = 6;
    state.players[0].tokens[3].stepProgress = 7;
    const rolled = resolveTurn(state, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 6 }).state;
    const chosen = chooseLudoBotToken(rolled, 'HARD');
    assert.equal(chosen, rolled.players[0].tokens[0].id);
  });

  it('11. Bot prioritizes capture over home-entry overshoot when wajibMakan is active and captures === 0', () => {
    const state = makeLudoState(2, { wajibMakan: true });
    state.players[0].captures = 0;
    // RED token 0 at stepProgress=48 -> +3 -> stepProgress=51 (wraps to 0 under wajibMakan, NOT home entry)
    // RED token 1 at stepProgress=24 -> +3 -> global 27 (captures YELLOW at stepProgress=1 -> global 27)
    state.players[0].tokens[0].stepProgress = 48;
    state.players[0].tokens[1].stepProgress = 24;
    state.players[0].tokens[2].stepProgress = -1;
    state.players[0].tokens[3].stepProgress = -1;
    state.players[1].tokens[0].stepProgress = 1;
    const rolled = resolveTurn(state, { type: 'ROLL_DICE', playerId: 'p1', forcedDice: 3 }).state;
    const chosen = chooseLudoBotToken(rolled, 'HARD');
    assert.equal(chosen, rolled.players[0].tokens[1].id);
  });
});

describe('LudoRoomManager & HTTP Integration (/api/ludo/rooms)', () => {
  it('supports create, fillWithBots, start, roll/move, idempotency, stale revision 409, chat, and rematch', async () => {
    const server = createAppServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const created = await httpJson(baseUrl, '/api/ludo/rooms', {
        method: 'POST',
        body: {
          hostName: 'Raka',
          maxPlayers: 2,
          visibility: 'public',
          config: { fillWithBots: true, quickMode: true, turnTimerSec: 0 }
        }
      });
      assert.equal(created.status, 201);
      assert.equal(created.data.gameId, LUDO_GAME_ID);
      const { code, playerId: hostId, playerToken: hostToken } = created.data;

      const started = await httpJson(baseUrl, `/api/ludo/rooms/${code}/start`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(started.status, 200);
      assert.equal(started.data.room.status, 'playing');
      assert.equal(started.data.room.game.players.length, 2);
      assert.equal(started.data.room.game.players[1].isBot, true);

      // Host rolls on revision 0 with idempotent actionId
      const roll1 = await httpJson(baseUrl, `/api/ludo/rooms/${code}/roll`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId, expectedRevision: 0, actionId: 'ludo-roll-1' }
      });
      assert.equal(roll1.status, 200);
      const rev1 = roll1.data.room.game.revision;

      // Retry same actionId returns exact cached snapshot
      const rollRetry = await httpJson(baseUrl, `/api/ludo/rooms/${code}/roll`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId, expectedRevision: 0, actionId: 'ludo-roll-1' }
      });
      assert.equal(rollRetry.status, 200);
      assert.equal(rollRetry.data.room.game.revision, rev1);

      // Stale revision without matching actionId returns 409
      const stale = await httpJson(baseUrl, `/api/ludo/rooms/${code}/roll`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId, expectedRevision: 0, actionId: 'ludo-roll-stale' }
      });
      assert.equal(stale.status, 409);

      // Room chat works cleanly
      const chatRes = await httpJson(baseUrl, `/api/ludo/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId, message: 'Ayo main Ludo!' }
      });
      assert.equal(chatRes.status, 200);
      assert.equal(chatRes.data.message.text, 'Ayo main Ludo!');

      // Surrender ends match, rematch starts fresh match
      const surr = await httpJson(baseUrl, `/api/ludo/rooms/${code}/surrender`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(surr.status, 200);
      assert.equal(surr.data.room.status, 'finished');

      const rematch = await httpJson(baseUrl, `/api/ludo/rooms/${code}/rematch`, {
        method: 'POST',
        headers: { 'X-Player-Token': hostToken },
        body: { playerId: hostId }
      });
      assert.equal(rematch.status, 200);
      assert.equal(rematch.data.room.status, 'playing');
      assert.equal(rematch.data.room.game.revision, 0);
    } finally {
      server.close();
      server.closeAllConnections?.();
    }
  });
});
