import assert from 'node:assert/strict';
import test from 'node:test';
import { SequenceRoomManager } from '../server/games/urut-kilat/roomManager.js';
import { handleSequenceRoutes } from '../server/games/urut-kilat/routes.js';

test('Urut Kilat keeps the pattern server-side and restores the same room after a match', async (t) => {
  const manager = new SequenceRoomManager({ randomTile: () => 0 });
  t.after(() => manager.dispose());
  const host = manager.createRoom({ hostName: 'Host', config: { tileCount: 4, speedMode: 'kilat' } });
  const guest = manager.joinRoom({ code: host.code, guestName: 'Guest' });
  const starting = manager.startGame(host);
  assert.equal(starting.game.phase, 'showing');
  assert.equal(starting.game.sequenceLength, 2);
  assert.equal(Object.hasOwn(starting.game, 'sequence'), false);
  assert.throws(() => manager.pressTile({ ...host, tileIndex: 0 }), { code: 'NOT_INPUT_PHASE' });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Input phase timed out')), 3000);
    const { ticket } = manager.issueSseTicket(host);
    manager.subscribeWithTicket(host.code, ticket, (event, room) => {
      if (event !== 'state' || room.game?.phase !== 'input') return;
      clearTimeout(timer);
      resolve();
    });
  });
  assert.throws(() => manager.pressTile({ ...guest, tileIndex: 0 }), { code: 'NOT_YOUR_TURN' });
  manager.pressTile({ ...host, tileIndex: 0 });
  const completed = manager.pressTile({ ...host, tileIndex: 0 });
  assert.equal(completed.game.players[0].score, 20);
  assert.equal(manager.surrender(guest).game.winner, 0);
  assert.equal(manager.rematch(host).game.phase, 'showing');
  assert.equal(manager.returnToLobby(host).status, 'lobby');
  assert.equal(manager.joinRoom(guest).room.players.length, 2);
});

test('Urut Kilat routes approve private room guests and relay voice to authenticated streams', async (t) => {
  const manager = new SequenceRoomManager();
  t.after(() => manager.dispose());
  const prefix = '/api/urut-kilat/rooms';
  const request = async (method, pathname, body = {}) => {
    let response;
    const handled = await handleSequenceRoutes({
      sequenceRoomManager: manager,
      req: { headers: {} },
      res: {},
      url: new URL(pathname, 'http://localhost'),
      pathname,
      method,
      sendJson: (_res, status, data) => { response = { status, ...data }; },
      readJsonBody: async () => body
    });
    assert.equal(handled, true);
    return response;
  };

  const host = await request('POST', prefix, { hostName: 'Host', visibility: 'private' });
  assert.equal(host.status, 201);
  const roomPath = `${prefix}/${host.code}`;
  assert.equal((await request('GET', prefix)).rooms[0].visibility, 'private');
  await assert.rejects(request('POST', `${roomPath}/join`, { guestName: 'Guest' }), { code: 'PRIVATE_ROOM' });
  const approval = await request('POST', `${roomPath}/request-join`, { guestName: 'Guest' });
  const response = await request('POST', `${roomPath}/respond-request`, { ...host, ...approval, accept: true });
  assert.equal(response.room.players.length, 2);
  const guest = await request('POST', `${roomPath}/request-status`, approval);
  assert.equal(guest.status, 'approved');

  const signals = [];
  const { ticket } = await request('POST', `${roomPath}/sse-ticket`, guest);
  const subscription = manager.subscribeWithTicket(host.code, ticket, (type, payload) => {
    if (type === 'voice') signals.push(payload);
  });
  const voice = await request('POST', `${roomPath}/voice`, { ...host, kind: 'join' });
  assert.equal(voice.ok, true);
  assert.equal(signals[0].fromPeer, voice.fromPeer);
  manager.unsubscribe(host.code, subscription.record);
  assert.equal(manager.getRoomState(host).players[1].connected, false);
  const reconnected = await request('POST', `${roomPath}/join`, guest);
  assert.equal(reconnected.playerId, guest.playerId);
  assert.equal(reconnected.room.players[1].connected, true);
});
