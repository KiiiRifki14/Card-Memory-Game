import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { BoardRoomManagerBase } from '../server/shared/roomBase.js';
import { setSafeTimeout } from '../server/shared/safeTimer.js';
import { createSseWriter } from '../server/shared/sseWriter.js';
import { searchWordPage, sortWordExport } from '../server/shared/wordPage.js';
import { createWordValidator } from '../server/games/sambung-kata/wordValidator.js';
import { SambungKataRoomManager } from '../server/games/sambung-kata/roomManager.js';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { createWordMemoryCache } from '../server/games/sambung-kata/wordMemoryCache.js';

test('test-runner defaults never open the workspace dictionary file', () => {
  const db = createSambungKataDictionaryDb({ autoBootstrap: false });
  try { assert.equal(db.db.prepare('PRAGMA database_list').all()[0].file, ''); }
  finally { db.close(); }
});

test('room timers contain synchronous exceptions and async rejections and release their handles', async () => {
  const manager = new BoardRoomManagerBase({ gameId: 'test', gameName: 'test' });
  let completed = 0;
  manager._trackTimeout(() => { throw new Error('sync'); }, 1);
  manager._trackTimeout(async () => { await delay(1); throw new Error('async'); }, 1);
  setSafeTimeout(async () => { throw new Error('legacy timer'); }, 1);
  manager._trackTimeout(() => { completed++; }, 5);
  await delay(30);
  assert.equal(completed, 1);
  assert.equal(manager.timers.size, 0);
  manager.dispose();
});

for (const mode of ['error', 'timeout']) test(`validation ${mode} restores elapsed time and does not accept a late answer`, async () => {
  const db = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
  db.batchImportEntries(['makan', 'nanas', 'sapi', 'ikan']);
  let finish;
  const validator = { validateCandidateWord: async () => {
    if (mode === 'error') { await delay(25); throw new Error('DB unavailable'); }
    return new Promise(resolve => { finish = resolve; });
  } };
  const manager = new SambungKataRoomManager({ dictionaryDb: db, wordValidator: validator, validationTimeoutMs: 40, rng: () => 0.2 });
  try {
    const host = manager.createRoom({ hostName: 'Host', config: { fillWithBots: true, prefixMode: '1' } });
    manager.startGame(host);
    const room = manager.rooms.get(host.code);
    manager._clearMatchTimers(room);
    room.matchState.currentWord = 'makan'; room.matchState.requiredPrefix = 'n';
    const deadline = room.matchState.turnDeadlineAt;
    const lives = room.matchState.players[room.matchState.currentTurn].lives;
    await assert.rejects(manager.submitWord({ ...host, word: 'nalar' }));
    assert.equal(room.validatingTurn, false);
    assert.ok(room.matchState.turnDeadlineAt >= deadline + 15);
    assert.equal(room.matchState.players[room.matchState.currentTurn].lives, lives);
    assert.ok(room.turnTimer);
    const round = room.matchState.roundNumber;
    finish?.({ ok: true, entry: { word: 'nalar' } });
    await delay(5);
    assert.equal(room.matchState.roundNumber, round);
  } finally { manager.dispose(); db.close(); }
});

test('SSE disconnects slow readers once and refuses further buffer growth', () => {
  let writes = 0, closed = 0, destroyed = 0;
  const res = { write: () => { writes++; return false; }, destroy: () => { destroyed++; } };
  const write = createSseWriter(res, () => { closed++; });
  assert.equal(write('state'), false);
  assert.equal(write('state again'), false);
  assert.equal(writes, 1); assert.equal(closed, 1); assert.equal(destroyed, 1);
  let excessiveWrites = 0;
  const large = createSseWriter({ writableLength: 128 * 1024, write: () => { excessiveWrites++; }, destroy() {} }, () => {});
  large('more'); assert.equal(excessiveWrites, 0);
});

test('bounded async search preserves filtering, sorting and pagination and yields to timers', async () => {
  const entries = Array.from({ length: 2000 }, (_, i) => ({ normalizedWord: `word${String(i).padStart(4,'0')}`, status: i % 2 ? 'PENDING' : 'VERIFIED', updatedAt: `2026-12-${10+i%5}`, categories: ['TECH'], language: 'id' }));
  const compare = (a,b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING') || String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.normalizedWord.localeCompare(b.normalizedWord);
  let yielded = false; setImmediate(() => { yielded = true; });
  const page = await searchWordPage(entries, { category: 'TECH', offset: 230, limit: 40 });
  assert.equal(page.total, entries.length);
  assert.deepEqual(page.items, [...entries].sort(compare).slice(230,270));
  assert.equal(yielded, true);
  assert.deepEqual(await sortWordExport(entries), [...entries].sort((a,b) => a.normalizedWord.localeCompare(b.normalizedWord)));
});

test('gameplay skips unrelated write queues for known words and bounds persistence waits for other results', async () => {
  const db = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
  db.batchImportEntries(['makan']);
  let flushes = 0;
  db.durableFlush = () => { flushes++; return new Promise(() => {}); };
  const validator = createWordValidator({ db });
  try {
    const result = await validator.validateCandidateWord('makan', { persistenceTimeoutMs: 20 });
    assert.equal(result.ok, true); assert.equal(flushes, 0);
    await assert.rejects(validator.validateCandidateWord('nalar', { config: { allowNewWordValidation: false }, persistenceTimeoutMs: 20 }), { code: 'DICTIONARY_UNAVAILABLE' });
  } finally { db.close(); }
});

test('concurrent snapshot compression shares one buffer and invalidates on edits', async () => {
  const db = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
  try {
    const cache = await createWordMemoryCache([], db);
    const [a,b] = await Promise.all([cache.api.getCompressedSnapshot(), cache.api.getCompressedSnapshot()]);
    assert.equal(a.gzipBuffer, b.gzipBuffer);
    assert.equal(JSON.parse(gunzipSync(a.gzipBuffer)).totalWords, 0);
    cache.put({ id: 'one', word: 'makan', normalized_word: 'makan', length: 5, categories: ['FOOD'], aliases: [], status: 'VERIFIED' });
    const newer = await cache.api.getCompressedSnapshot();
    assert.notEqual(newer.etag, a.etag);
    assert.equal(JSON.parse(gunzipSync(newer.gzipBuffer)).totalWords, 1);
  } finally { db.close(); }
});
