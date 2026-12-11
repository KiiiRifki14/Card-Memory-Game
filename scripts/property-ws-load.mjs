import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const port = Number(process.argv[2] || 10123);
const count = Number(process.argv[3] || 20);
const base = `http://127.0.0.1:${port}`;
assert([1, 5, 10, 20].includes(count));
const clients = [];
let failed;
let created = 0;
let peakHealthMs = 0;
const fail = error => { failed ||= error instanceof Error ? error : new Error(String(error)); };

async function health() {
  const started = performance.now();
  const result = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) });
  assert.equal(result.status, 200);
  peakHealthMs = Math.max(peakHealthMs, performance.now() - started);
  return result.json();
}

async function create(game, index) {
  // Respect the existing 15 creations/minute/IP policy without changing server code.
  if (created === 15) {
    console.log('Waiting 61s for the existing room creation rate window');
    await sleep(61_000);
  }
  if (failed) throw failed;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const client = { ws, game, botEvents: 0, infoReplies: 0, surrendered: false, revisions: new Set() };
  clients.push(client);
  let joinedResolve;
  const joined = new Promise(resolve => { joinedResolve = resolve; });
  ws.addEventListener('error', () => fail(new Error(`Socket error: ${game}`)));
  ws.addEventListener('message', event => {
    try {
      const message = JSON.parse(event.data);
      const p = message.payload;
      if (message.type === 'Error') throw new Error(`${game}: ${p.code}: ${p.message}`);
      if (message.type === 'property.receipt' && !p.accepted) throw new Error(`${game}: ${p.errorCode}`);
      if (message.type === 'RoomJoined') {
        client.code = p.code;
        client.playerId = p.playerId;
        joinedResolve();
      }
      if (message.type === 'RoomInfo') client.infoReplies++;
      if (message.type === 'property.event' && p.eventType === 'BOT_TAKEOVER_ACTION') {
        assert(!client.revisions.has(p.revision), 'Duplicate bot event revision');
        client.revisions.add(p.revision);
        client.botEvents++;
      }
      const state = message.type === 'property.snapshot' ? p : message.type === 'RoomState' ? p : null;
      if (!state?.publicState) return;
      const publicState = state.publicState;
      const privateState = state.privateState;
      assert(Buffer.byteLength(JSON.stringify(publicState)) < 100 * 1024);
      if (privateState?.legalActions.includes('SURRENDER') && !client.surrendered) {
        client.surrendered = true;
        ws.send(JSON.stringify({ type: 'property.action', payload: {
          roomId: client.code, matchId: publicState.matchId, actionId: `load-surrender-${index}`,
          expectedRevision: publicState.revision, turnId: publicState.turnId,
          decisionId: publicState.decisionId, type: 'SURRENDER', payload: {},
        } }));
      }
    } catch (error) { fail(error); }
  });
  await Promise.race([
    new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    }), sleep(5000).then(() => { throw new Error('Socket open timeout'); }),
  ]);
  ws.send(JSON.stringify({ type: 'CreateRoom', payload: {
    game, playerName: `Load ${index}`, visibility: 'public', maxPlayers: game === 'meja-properti' ? 6 : 2,
    config: game === 'meja-properti' ? { fillWithBots: true, botDifficulty: ['Easy', 'Medium', 'Hard'][index % 3] } : {},
  } }));
  await Promise.race([joined, sleep(5000).then(() => { throw failed || new Error('Room creation timeout'); })]);
  created++;
  if (game === 'meja-properti') {
    ws.send(JSON.stringify({ type: 'StartGame', payload: { config: {} } }));
  }
  return client;
}

const heartbeat = setInterval(() => {
  for (const { ws } of clients) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'Ping' }));
}, 10_000);
try {
  const legacy = ['meja-memori', 'uno-klasik', 'urut-kilat', 'catur', 'ludo-kayu', 'ular-tangga', 'sambung-kata'];
  for (const [i, game] of legacy.entries()) await create(game, i);
  const properties = [];
  for (let i = 0; i < count; i++) properties.push(await create('meja-properti', i));
  const end = performance.now() + 15_000;
  let lastInfo = Date.now();
  while (performance.now() < end) {
    if (failed) throw failed;
    assert.equal((await health()).rooms, count + 7);
    if (Date.now() - lastInfo >= 4000) {
      // Actual messages routed through all seven existing room actors.
      for (const client of clients.slice(0, 7)) client.ws.send(JSON.stringify({ type: 'GetRoomInfo', payload: { code: client.code } }));
      lastInfo = Date.now();
    }
    await sleep(500);
  }
  for (const client of properties) assert(client.botEvents > 0, `No bot event: ${client.code}`);
  for (const client of clients.slice(0, 7)) assert(client.infoReplies > 0, `Existing actor did not respond: ${client.game}`);
  for (const client of clients) client.ws.send(JSON.stringify({ type: 'LeaveRoom' }));
  let remaining;
  for (let i = 0; i < 50; i++) {
    remaining = (await health()).rooms;
    if (remaining === 0) break;
    await sleep(100);
  }
  assert.equal(remaining, 0, 'Registry eviction failed');
  if (failed) throw failed;
  console.log(JSON.stringify({ propertyRooms: count, existingRooms: 7, botEvents: properties.reduce((n, c) => n + c.botEvents, 0), peakHealthMs: Math.round(peakHealthMs), eviction: 'OK', transport: 'real localhost /ws', store: 'in-memory' }));
} finally {
  clearInterval(heartbeat);
  for (const { ws } of clients) ws.close();
}
