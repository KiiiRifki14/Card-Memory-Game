import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import { UnoRoomManager } from '../server/games/uno-klasik/roomManager.js';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  createPlayerChatTag,
  sanitizeChatText
} from '../server/shared/roomChat.js';

function openSseReader(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE status ${res.statusCode}`));
        return;
      }

      const events = [];
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let sepIdx;
        while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          if (!frame || frame.startsWith(':')) continue;
          let event = 'message';
          let dataRaw = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (dataRaw) {
            try {
              events.push({ event, data: JSON.parse(dataRaw) });
            } catch {
              events.push({ event, data: dataRaw });
            }
          }
        }
      });

      resolve({
        events,
        close: () => {
          res.destroy();
          req.destroy();
        }
      });
    });
    req.on('error', reject);
  });
}

async function waitForEvent(reader, predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = reader.events.find(predicate);
    if (match) return match;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for expected SSE event.');
}

describe('Shared Room Chat System (All Games: Lobby & In-Game)', () => {
  it('relays authenticated emotes and voice discovery in every online game', async () => {
    const manager = new RoomManager();
    const server = createAppServer(manager, { disableRateLimit: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const readers = [];
    const post = async (path, body, token = '') => {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': token },
        body: JSON.stringify(body)
      });
      return { status: res.status, payload: await res.json() };
    };
    try {
      for (const game of ['', 'uno', 'catur', 'ludo', 'ular-tangga', 'urut-kilat', 'sambung-kata']) {
        const prefix = game ? `/api/${game}/rooms` : '/api/rooms';
        const { status, payload: host } = await post(prefix, { hostName: 'Raka', maxPlayers: 2 });
        assert.equal(status, 201, prefix);
        const room = `${prefix}/${host.code || host.room.code}`;
        const { payload: guest } = await post(`${room}/join`, { guestName: 'Dina' });
        const { payload: { ticket } } = await post(`${room}/sse-ticket`, { playerId: guest.playerId }, guest.playerToken);
        const reader = await openSseReader(`${base}${room}/events?ticket=${ticket}`);
        readers.push(reader);
        const body = { playerId: host.playerId, emoteId: 'clap' };
        assert.ok((await post(`${room}/emote`, body)).status >= 400, prefix);
        const sent = await post(`${room}/emote`, body, host.playerToken);
        assert.equal(sent.status, 200, prefix);
        const sticker = await waitForEvent(reader, (item) => item.event === 'emote');
        assert.equal(sticker.data.emoteId, 'clap');
        assert.equal(sticker.data.playerName, 'Raka');
        assert.equal((await post(`${room}/emote`, body, host.playerToken)).payload.throttled, true);

        const announced = await post(`${room}/voice`, { playerId: host.playerId, kind: 'discover' }, host.playerToken);
        assert.equal(announced.status, 200, prefix);
        const signal = await waitForEvent(reader, (item) => item.event === 'voice');
        assert.equal(signal.data.kind, 'discover');
        assert.equal(signal.data.fromPeer, sticker.data.senderTag);
      }
    } finally {
      for (const reader of readers) reader.close();
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('sanitizes control/BiDi characters, normalizes whitespace, and enforces length limit', () => {
    assert.equal(sanitizeChatText('\u202EHalo\x00   teman\n\t\u200Bku!'), 'Halo teman ku!');
    assert.equal(sanitizeChatText('   \n\t  '), '');
    assert.equal(sanitizeChatText(null), '');
    const longMsg = 'a'.repeat(MAX_CHAT_MESSAGE_LENGTH + 40);
    assert.equal(sanitizeChatText(longMsg).length, MAX_CHAT_MESSAGE_LENGTH);

    const tag1 = createPlayerChatTag('salt-room-a', 'secret-id-1');
    const tag2 = createPlayerChatTag('salt-room-b', 'secret-id-1');
    assert.equal(tag1.length, 12);
    assert.notEqual(tag1, tag2);
    assert.ok(!tag1.includes('secret'));
  });

  it('supports real-time Lobby + In-Game chat in Meja Memori without exposing secret playerId', async () => {
    const memManager = new RoomManager({ mismatchDelayMs: 20, peekScale: 0.01 });
    const unoManager = new UnoRoomManager();
    const server = createAppServer(memManager, { unoRoomManager: unoManager, disableRateLimit: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const sseReaders = [];
    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      // 1. Host creates Meja Memori room & sends lobby chat before Guest joins
      const createRes = await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'Rifki', cardCount: 8, peekSeconds: 0 })
      });
      assert.equal(createRes.status, 201);
      const created = await createRes.json();
      const code = created.room.code;

      const lobbyChatRes = await fetch(`${base}/api/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': created.playerToken },
        body: JSON.stringify({ playerId: created.playerId, message: 'Halo lobby Memori!' })
      });
      assert.equal(lobbyChatRes.status, 200);
      const lobbyChatBody = await lobbyChatRes.json();
      assert.equal(lobbyChatBody.ok, true);
      assert.equal(lobbyChatBody.message.text, 'Halo lobby Memori!');
      assert.equal(lobbyChatBody.message.senderSeat, 0);
      assert.ok(!JSON.stringify(lobbyChatBody).includes(created.playerId));

      // 2. Guest joins later and must NOT see prior lobby chat in initial snapshot
      const joinRes = await fetch(`${base}/api/rooms/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'Budi', expectedGameId: 'meja-memori' })
      });
      assert.equal(joinRes.status, 200);
      const joined = await joinRes.json();
      assert.equal(joined.room.chatMessages.length, 0);
      assert.ok(joined.room.yourChatTag);
      assert.ok(!JSON.stringify(joined.room).includes(created.playerId));
      assert.ok(!JSON.stringify(joined.room).includes(joined.playerId));

      // 3. Connect SSE for Guest + Host, start Meja Memori game, then send In-Game chat
      const connect = async ({ playerId, playerToken }) => {
        const response = await fetch(`${base}/api/rooms/${code}/sse-ticket`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Player-Token': playerToken },
          body: JSON.stringify({ playerId })
        });
        assert.equal(response.status, 201);
        const { ticket } = await response.json();
        return openSseReader(`${base}/api/rooms/${code}/events?ticket=${ticket}`);
      };
      const guestReader = await connect(joined);
      const hostReader = await connect(created);
      sseReaders.push(guestReader, hostReader);
      await waitForEvent(guestReader, (e) => e.event === 'state');
      await waitForEvent(hostReader, (e) => e.event === 'state');

      const startRes = await fetch(`${base}/api/rooms/${code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': created.playerToken },
        body: JSON.stringify({ playerId: created.playerId })
      });
      assert.equal(startRes.status, 200);
      await waitForEvent(guestReader, (e) => e.event === 'state' && e.data.status === 'playing');

      const gameChatRes = await fetch(`${base}/api/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': joined.playerToken },
        body: JSON.stringify({ playerId: joined.playerId, message: 'Gas in-game Memori!' })
      });
      assert.equal(gameChatRes.status, 200);

      const chatEvent = await waitForEvent(
        hostReader,
        (e) => e.event === 'chat' && e.data.text === 'Gas in-game Memori!'
      );
      assert.equal(chatEvent.data.senderName, 'Budi');
      assert.equal(chatEvent.data.senderSeat, 1);

      // 4. Rejects unauthorized player, empty chat, code-paste injection, and rapid flood spam
      const unauthRes = await fetch(`${base}/api/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: 'fake_id', message: 'hack' })
      });
      assert.equal(unauthRes.status, 401);

      for (const payload of [
        '<script>alert(1)</script>',
        '<img src=x onerror=alert(1)>',
        'javascript:alert(1)',
        'DROP TABLE users;'
      ]) {
        const xssRes = await fetch(`${base}/api/rooms/${code}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Player-Token': joined.playerToken },
          body: JSON.stringify({ playerId: joined.playerId, message: payload })
        });
        assert.equal(xssRes.status, 400);
      }

      const emptyRes = await fetch(`${base}/api/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': joined.playerToken },
        body: JSON.stringify({ playerId: joined.playerId, message: '   ' })
      });
      assert.equal(emptyRes.status, 400);

      const spam2 = await fetch(`${base}/api/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': joined.playerToken },
        body: JSON.stringify({ playerId: joined.playerId, message: 'Pesan cepat 2' })
      });
      assert.equal(spam2.status, 429);
    } finally {
      sseReaders.forEach((r) => r.close());
      memManager.dispose();
      unoManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('supports real-time Lobby + In-Game chat in UNO Klasik with token auth, unchanged stateVersion, and kick revocation', async () => {
    const memManager = new RoomManager();
    const unoManager = new UnoRoomManager({ botDelayMs: 5000, turnTimeoutMs: 0 });
    const server = createAppServer(memManager, { unoRoomManager: unoManager, disableRateLimit: true });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const sseReaders = [];
    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      // 1. Host creates UNO room, joins Guest + Intruder
      const createRes = await fetch(`${base}/api/uno/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'HostUno', maxPlayers: 3 })
      });
      assert.equal(createRes.status, 201);
      const host = await createRes.json();
      const code = host.room.code;

      const joinGuestRes = await fetch(`${base}/api/uno/rooms/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'TemanUno', expectedGameId: 'uno-klasik' })
      });
      const guest = await joinGuestRes.json();

      const joinIntruderRes = await fetch(`${base}/api/uno/rooms/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: 'KickedUser', expectedGameId: 'uno-klasik' })
      });
      const intruder = await joinIntruderRes.json();

      // Open Guest SSE stream using single-use ticket
      const ticketRes = await fetch(`${base}/api/uno/rooms/${code}/sse-ticket`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Player-Token': guest.playerToken
        },
        body: JSON.stringify({ playerId: guest.playerId })
      });
      const { ticket } = await ticketRes.json();
      const guestReader = await openSseReader(
        `${base}/api/uno/rooms/${code}/events?ticket=${encodeURIComponent(ticket)}`
      );
      sseReaders.push(guestReader);
      await waitForEvent(guestReader, (e) => e.event === 'state');

      // 2. Host sends Lobby chat (requires X-Player-Token, keeps stateVersion unchanged)
      const beforeVersion = unoManager.getRoomState({
        code,
        playerId: host.playerId,
        playerToken: host.playerToken
      }).stateVersion;

      const badTokenChat = await fetch(`${base}/api/uno/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': 'wrong-token' },
        body: JSON.stringify({ playerId: host.playerId, message: 'Harusnya ditolak' })
      });
      assert.equal(badTokenChat.status, 401);

      const lobbyChat = await fetch(`${base}/api/uno/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': host.playerToken },
        body: JSON.stringify({ playerId: host.playerId, message: 'Ayo siapin UNO!' })
      });
      assert.equal(lobbyChat.status, 200);
      await waitForEvent(
        guestReader,
        (e) => e.event === 'chat' && e.data.text === 'Ayo siapin UNO!'
      );

      const afterVersion = unoManager.getRoomState({
        code,
        playerId: host.playerId,
        playerToken: host.playerToken
      }).stateVersion;
      assert.equal(afterVersion, beforeVersion);

      // 3. Host kicks Intruder, Guest marks Ready, Host starts UNO match -> In-Game chat works too
      await fetch(`${base}/api/uno/rooms/${code}/kick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': host.playerToken },
        body: JSON.stringify({ playerId: host.playerId, targetPlayerId: intruder.playerId })
      });

      const kickedChat = await fetch(`${base}/api/uno/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': intruder.playerToken },
        body: JSON.stringify({ playerId: intruder.playerId, message: 'Masih bisa chat?' })
      });
      assert.equal(kickedChat.status, 403);

      await fetch(`${base}/api/uno/rooms/${code}/ready`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': guest.playerToken },
        body: JSON.stringify({ playerId: guest.playerId, ready: true })
      });
      const startRes = await fetch(`${base}/api/uno/rooms/${code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': host.playerToken },
        body: JSON.stringify({ playerId: host.playerId })
      });
      assert.equal(startRes.status, 200);

      const inGameChat = await fetch(`${base}/api/uno/rooms/${code}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': guest.playerToken },
        body: JSON.stringify({ playerId: guest.playerId, message: 'Jangan lupa UNO!' })
      });
      assert.equal(inGameChat.status, 200);
      const recv = await waitForEvent(
        guestReader,
        (e) => e.event === 'chat' && e.data.text === 'Jangan lupa UNO!'
      );
      assert.equal(recv.data.senderName, 'TemanUno');

      // State snapshot preserves full lobby + in-game chat history
      const hostSnapshot = unoManager.getRoomState({
        code,
        playerId: host.playerId,
        playerToken: host.playerToken
      });
      assert.deepEqual(
        hostSnapshot.chatMessages.map((m) => m.text),
        ['Ayo siapin UNO!', 'Jangan lupa UNO!']
      );
    } finally {
      sseReaders.forEach((r) => r.close());
      memManager.dispose();
      unoManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
