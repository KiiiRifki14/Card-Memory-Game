import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createAppServer } from '../server.js';
import { RoomManager as MemoriRoomManager } from '../server/games/meja-memori/roomManager.js';
import { UnoRoomManager } from '../server/games/uno-klasik/roomManager.js';
import { CaturRoomManager } from '../server/games/catur/roomManager.js';
import { LudoRoomManager } from '../server/games/ludo-kayu/roomManager.js';
import { UlarTanggaRoomManager } from '../server/games/ular-tangga/roomManager.js';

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

describe('Host Return to Lobby (all 5 online games)', () => {
  it('Board games (Catur, Ludo, Ular Tangga): host returnToLobby resets active match to lobby and keeps guests', () => {
    const managers = [
      { name: 'Catur Kayu', create: () => new CaturRoomManager() },
      { name: 'Ludo Kayu', create: () => new LudoRoomManager() },
      { name: 'Ular Tangga', create: () => new UlarTanggaRoomManager() }
    ];

    for (const { name, create } of managers) {
      const manager = create();
      const host = manager.createRoom({ hostName: 'HostA', config: {} });
      const guest = manager.joinRoom({ code: host.code, guestName: 'TamuB' });
      manager.setReady({ code: host.code, playerId: guest.playerId, playerToken: guest.playerToken, ready: true });

      const guestUpdates = [];
      const { ticket } = manager.issueSseTicket({ code: host.code, playerId: guest.playerId, playerToken: guest.playerToken });
      manager.subscribeWithTicket(host.code, ticket, (eventName, payload) => {
        if (eventName === 'state') guestUpdates.push(payload);
      });

      const started = manager.startGame({ code: host.code, playerId: host.playerId, playerToken: host.playerToken });
      assert.equal(started.status, 'playing', `${name} should start playing`);

      assert.throws(
        () => manager.returnToLobby({ code: host.code, playerId: guest.playerId, playerToken: guest.playerToken }),
        (err) => err.statusCode === 403,
        `${name} must reject non-host returnToLobby with 403`
      );

      const resetRoom = manager.returnToLobby({ code: host.code, playerId: host.playerId, playerToken: host.playerToken });
      assert.equal(resetRoom.status, 'lobby', `${name} host should be in lobby`);
      assert.equal(resetRoom.game, null);
      assert.equal(resetRoom.players.length, 2, `${name} should preserve both players`);

      const lastGuestRoom = guestUpdates[guestUpdates.length - 1];
      assert.equal(lastGuestRoom.status, 'lobby', `${name} guest listener must receive lobby state`);
      assert.equal(lastGuestRoom.players.length, 2);

      // Idempotent if called again in lobby
      const idem = manager.returnToLobby({ code: host.code, playerId: host.playerId, playerToken: host.playerToken });
      assert.equal(idem.status, 'lobby');

      // Can start a fresh match immediately in the same room
      manager.setReady({ code: host.code, playerId: guest.playerId, playerToken: guest.playerToken, ready: true });
      const restarted = manager.startGame({ code: host.code, playerId: host.playerId, playerToken: host.playerToken });
      assert.equal(restarted.status, 'playing', `${name} should allow restarting in same room`);

      manager.deleteRoom(host.code);
    }
  });

  it('UNO Klasik: host returnToLobby resets mid-game (with bots stripped) to LOBBY and allows rematch start', () => {
    const manager = new UnoRoomManager();
    const host = manager.createRoom({
      hostName: 'HostUno', maxPlayers: 4, fillWithBots: true, variant: 'custom', openingCardRule: 'number_only'
    });
    const code = host.room.code;
    const guest = manager.joinRoom({ code, guestName: 'GuestUno' });
    manager.setReady({ code, playerId: guest.playerId, playerToken: guest.playerToken, ready: true });

    const guestEvents = [];
    const { ticket } = manager.issueSseTicket({ code, playerId: guest.playerId, playerToken: guest.playerToken });
    manager.subscribeWithTicket(code, ticket, (eventName, payload) => {
      if (eventName === 'state') guestEvents.push(payload);
    });

    const started = manager.startGame({ code, playerId: host.playerId, playerToken: host.playerToken });
    assert.equal(started.status, 'PLAYING');
    assert.equal(started.players.length, 4);

    assert.throws(
      () => manager.returnToLobby({ code, playerId: guest.playerId, playerToken: guest.playerToken }),
      (err) => err.statusCode === 403
    );

    const returned = manager.returnToLobby({ code, playerId: host.playerId, playerToken: host.playerToken });
    assert.equal(returned.status, 'LOBBY');
    assert.equal(returned.players.length, 2);
    assert.equal(guestEvents[guestEvents.length - 1].status, 'LOBBY');

    // Guest marks ready again and host starts a new game without recreating room
    manager.setReady({ code, playerId: guest.playerId, playerToken: guest.playerToken, ready: true });
    const restarted = manager.startGame({ code, playerId: host.playerId, playerToken: host.playerToken });
    assert.equal(restarted.status, 'PLAYING');

    manager._clearRoomTimers(manager.rooms.get(code));
  });

  it('Meja Memori: host returnToLobby resets active match to waiting and notifies guests', () => {
    const manager = new MemoriRoomManager();
    const host = manager.createRoom({ hostName: 'HostMem', maxPlayers: 2, cardCount: 16, peekSeconds: 2, turnSeconds: 15 });
    const code = host.room.code;
    const guest = manager.joinRoom({ code, guestName: 'GuestMem' });

    const guestEvents = [];
    manager.subscribe(code, guest.playerId, (eventName, payload) => {
      if (eventName === 'state') guestEvents.push(payload);
    });

    const started = manager.startGame({ code, playerId: host.playerId });
    assert.ok(started.status === 'peeking' || started.status === 'playing');

    assert.throws(
      () => manager.returnToLobby({ code, playerId: guest.playerId }),
      (err) => err.statusCode === 403
    );

    const returned = manager.returnToLobby({ code, playerId: host.playerId });
    assert.equal(returned.status, 'waiting');
    assert.equal(returned.players.length, 2);
    assert.equal(returned.lastEvent.type, 'host_return_lobby');

    const lastGuest = guestEvents[guestEvents.length - 1];
    assert.equal(lastGuest.status, 'waiting');
    assert.equal(lastGuest.players.length, 2);

    const restarted = manager.startGame({ code, playerId: host.playerId });
    assert.ok(restarted.status === 'peeking' || restarted.status === 'playing');

    manager._clearRoomTimers(manager.rooms.get(code));
  });

  it('HTTP endpoints POST /return-to-lobby work across all 5 games', async () => {
    const server = createAppServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Meja Memori
      const memCreate = await httpJson(baseUrl, '/api/rooms', {
        method: 'POST',
        body: { hostName: 'HostM', cardCount: 16, peekSeconds: 1, turnSeconds: 15, maxPlayers: 2 }
      });
      assert.equal(memCreate.status, 201);
      const memCode = memCreate.data.room.code;
      const memGuest = await httpJson(baseUrl, `/api/rooms/${memCode}/join`, {
        method: 'POST',
        body: { guestName: 'GuestM' }
      });
      assert.equal(memGuest.status, 200);
      await httpJson(baseUrl, `/api/rooms/${memCode}/start`, {
        method: 'POST',
        headers: { 'X-Player-Token': memCreate.data.playerToken },
        body: { playerId: memCreate.data.playerId }
      });
      const memDeny = await httpJson(baseUrl, `/api/rooms/${memCode}/return-to-lobby`, {
        method: 'POST',
        headers: { 'X-Player-Token': memGuest.data.playerToken },
        body: { playerId: memGuest.data.playerId }
      });
      assert.equal(memDeny.status, 403);
      const memRet = await httpJson(baseUrl, `/api/rooms/${memCode}/return-to-lobby`, {
        method: 'POST',
        headers: { 'X-Player-Token': memCreate.data.playerToken },
        body: { playerId: memCreate.data.playerId }
      });
      assert.equal(memRet.status, 200);
      assert.equal(memRet.data.room.status, 'waiting');

      // 2. UNO Klasik
      const unoCreate = await httpJson(baseUrl, '/api/uno/rooms', {
        method: 'POST',
        body: { hostName: 'HostU', maxPlayers: 2 }
      });
      assert.equal(unoCreate.status, 201);
      const unoCode = unoCreate.data.room.code;
      const unoGuest = await httpJson(baseUrl, `/api/uno/rooms/${unoCode}/join`, {
        method: 'POST',
        body: { guestName: 'GuestU' }
      });
      await httpJson(baseUrl, `/api/uno/rooms/${unoCode}/ready`, {
        method: 'POST',
        headers: { 'X-Player-Token': unoGuest.data.playerToken },
        body: { playerId: unoGuest.data.playerId, ready: true }
      });
      await httpJson(baseUrl, `/api/uno/rooms/${unoCode}/start`, {
        method: 'POST',
        headers: { 'X-Player-Token': unoCreate.data.playerToken },
        body: { playerId: unoCreate.data.playerId }
      });
      const unoDeny = await httpJson(baseUrl, `/api/uno/rooms/${unoCode}/return-to-lobby`, {
        method: 'POST',
        headers: { 'X-Player-Token': unoGuest.data.playerToken },
        body: { playerId: unoGuest.data.playerId }
      });
      assert.equal(unoDeny.status, 403);
      const unoRet = await httpJson(baseUrl, `/api/uno/rooms/${unoCode}/return-to-lobby`, {
        method: 'POST',
        headers: { 'X-Player-Token': unoCreate.data.playerToken },
        body: { playerId: unoCreate.data.playerId }
      });
      assert.equal(unoRet.status, 200);
      assert.equal(unoRet.data.room.status, 'LOBBY');

      // 3-5. Catur, Ludo Kayu, Ular Tangga
      for (const prefix of ['/api/catur/rooms', '/api/ludo/rooms', '/api/ular-tangga/rooms']) {
        const cr = await httpJson(baseUrl, prefix, {
          method: 'POST',
          body: { hostName: 'HostB', maxPlayers: 2 }
        });
        assert.equal(cr.status, 201);
        const code = cr.data.code;
        const jn = await httpJson(baseUrl, `${prefix}/${code}/join`, {
          method: 'POST',
          body: { guestName: 'GuestB' }
        });
        await httpJson(baseUrl, `${prefix}/${code}/ready`, {
          method: 'POST',
          headers: { 'X-Player-Token': jn.data.playerToken },
          body: { playerId: jn.data.playerId, ready: true }
        });
        await httpJson(baseUrl, `${prefix}/${code}/start`, {
          method: 'POST',
          headers: { 'X-Player-Token': cr.data.playerToken },
          body: { playerId: cr.data.playerId }
        });
        const deny = await httpJson(baseUrl, `${prefix}/${code}/return-to-lobby`, {
          method: 'POST',
          headers: { 'X-Player-Token': jn.data.playerToken },
          body: { playerId: jn.data.playerId }
        });
        assert.equal(deny.status, 403);
        const ret = await httpJson(baseUrl, `${prefix}/${code}/return-to-lobby`, {
          method: 'POST',
          headers: { 'X-Player-Token': cr.data.playerToken },
          body: { playerId: cr.data.playerId }
        });
        assert.equal(ret.status, 200);
        assert.equal(ret.data.room.status, 'lobby');
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
