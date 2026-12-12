import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoardOnlineClientBase } from '../public/games/shared/boardOnlineBase.js';

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const oldDocument = globalThis.document;
  const oldEventSource = globalThis.EventSource;
  globalThis.document = { getElementById: () => null };
  const streams = [];
  globalThis.EventSource = class {
    constructor() { streams.push(this); }
    addEventListener() {}
    close() { this.closed = true; }
  };
  const client = new BoardOnlineClientBase({ gameId: 'sambung-kata', apiPrefix: '/rooms', storageKey: 'test' });
  client._useWs = async () => false;
  client.code = 'ROOM';
  client.playerId = 'guest';
  client.playerToken = 'token';
  t.after(() => {
    client.disconnect();
    globalThis.document = oldDocument;
    globalThis.EventSource = oldEventSource;
  });
  return { client, streams };
}

async function flush() { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }

test('room event recovery retries again when fetching the replacement ticket fails', async (t) => {
  const { client, streams } = setup(t);
  let attempts = 0;
  client._request = async () => {
    attempts += 1;
    if (attempts === 2) throw new Error('Temporary mobile connection failure');
    return { ticket: 'ticket' };
  };
  await client.connectEvents();
  streams[0].onerror();
  t.mock.timers.tick(900);
  await flush();
  assert.equal(attempts, 2);
  t.mock.timers.tick(1800);
  await flush();
  assert.equal(attempts, 3);
  assert.equal(streams.length, 2);
  assert.equal(streams[0].closed, true);
});

test('leaving during recovery prevents another room connection', async (t) => {
  const { client, streams } = setup(t);
  client._request = async () => ({ ticket: 'ticket' });
  await client.connectEvents();
  streams[0].onerror();
  client.disconnect();
  t.mock.timers.tick(9000);
  await flush();
  assert.equal(streams.length, 1);
});

test('room request times out instead of leaving the join/start action pending', async (t) => {
  const { client } = setup(t);
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const pending = client._request('/rooms/ROOM/start', { method: 'POST' });
  const rejected = assert.rejects(pending, /terlalu lama/i);
  t.mock.timers.tick(15000);
  await rejected;
});

test('backend detection can recover after an interrupted health check', async (t) => {
  const { detectBackendTransport } = await import('../public/js/core/wsClient.js?connection-test');
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('Offline');
    return { ok: true, json: async () => ({ ok: true, ws: true }) };
  });
  await assert.rejects(detectBackendTransport(), /Server belum dapat dihubungi/);
  assert.equal(await detectBackendTransport(), 'ws');
  assert.equal(await detectBackendTransport(), 'ws');
  assert.equal(attempts, 2);
});

test('backend detection bounds a hung health check', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { detectBackendTransport } = await import('../public/js/core/wsClient.js?health-timeout-test');
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const rejected = assert.rejects(detectBackendTransport(), /Server belum dapat dihubungi/);
  t.mock.timers.tick(15000);
  await rejected;
});
