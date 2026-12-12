import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { parseWordCsv, readCsv, writeCsv, WORD_CSV_COLUMNS, csvImportBatches } from '../public/games/sambung-kata/csv.js';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { SambungKataRoomManager } from '../server/games/sambung-kata/roomManager.js';
import { handleSambungKataRoutes } from '../server/games/sambung-kata/routes.js';
import { SambungKataOnlineClient } from '../public/games/sambung-kata/onlineClient.js';
import { bindAdminCsv } from '../public/games/sambung-kata/adminCsvUi.js';

function fixture(t) {
  const db = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
  const manager = new SambungKataRoomManager({ dictionaryDb: db, rng: () => 0.1 });
  t.after(() => { manager.dispose(); db.close(); });
  db.batchImportEntries(['makan', 'nanas', 'sapi', 'ikan', 'nasi', 'sikat', 'taman', 'nangka']);
  return { db, manager };
}

async function request(db, manager, path, method = 'GET', body = {}, key = 'admin') {
  let result = {};
  const url = new URL(path, 'http://localhost');
  const res = {
    writeHead(status, headers) { result = { status, headers }; },
    end(text) { result.text = text; }
  };
  const handled = await handleSambungKataRoutes({
    sambungKataRoomManager: manager, sambungKataDictionaryDb: db,
    pathname: url.pathname, url, method, req: { headers: { 'x-admin-key': key } }, res,
    verifyAdminKey: (value) => ({ ok: value === 'admin', status: 403 }),
    sendJson: (_res, status, data) => { result = { status, data }; },
    readJsonBody: async () => body
  });
  assert.equal(handled, true);
  return result;
}

test('bulk verification selects pending words on the server and finishes safely when empty', async (t) => {
  const { db, manager } = fixture(t);
  db.addWordAdmin({ word: 'ngulik', categories: ['SLANG'], status: 'PENDING' });
  const before = db.searchWords({ status: 'PENDING', limit: 1000 }).total;
  assert.ok(before > 0);
  const body = { pendingOnly: true, status: 'VERIFIED' };
  const denied = await request(db, manager, '/api/sambung-kata/admin/words/bulk-moderate', 'POST', body, 'wrong');
  assert.equal(denied.status, 403);
  const result = await request(db, manager, '/api/sambung-kata/admin/words/bulk-moderate', 'POST', body);
  assert.equal(result.data.updatedCount, before);
  assert.equal(db.searchWords({ status: 'PENDING' }).total, 0);
  const again = await request(db, manager, '/api/sambung-kata/admin/words/bulk-moderate', 'POST', body);
  assert.equal(again.data.updatedCount, 0);
});

test('CSV round trips commas, multiline meanings, quotes, Unicode and multiple category labels', () => {
  const csv = writeCsv(WORD_CSV_COLUMNS, [['ngulik', 'SLANG|TECH', 'id', 'Jawa', 'Mencari, "mengulik"\nlebih jauh', 'VERIFIED', 'Gaul|Teknologi', 'admin-csv', true, false, false]]);
  const parsed = parseWordCsv(csv);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.entries[0].meaning, 'Mencari, "mengulik"\nlebih jauh');
  assert.deepEqual(parsed.entries[0].categories, ['SLANG', 'TECH']);
  assert.equal(parsed.categories[1].label, 'Teknologi');
  assert.equal(readCsv('word;categories\r\nmakan;FOOD')[1][0], 'makan');
  const excelCsv = writeCsv(WORD_CSV_COLUMNS, [['ngulik', 'SLANG|TECH', 'id', '', 'Ada; lalu, lanjut', 'VERIFIED', 'Gaul|Teknologi', 'admin-csv', false, false, false]], { separator: ';', excel: true });
  assert.match(excelCsv, /^\uFEFFsep=;\r\nword;categories;/);
  assert.equal(parseWordCsv(excelCsv).entries[0].meaning, 'Ada; lalu, lanjut');
});

test('CSV reports malformed rows, invalid categories, duplicates, and missing headers before import', () => {
  assert.throws(() => parseWordCsv('kata,kategori\nmakan,FOOD'), /word dan categories/);
  assert.throws(() => parseWordCsv('word,categories\n"makan,FOOD'), /belum ditutup/);
  const result = parseWordCsv('word,categories,status\nmakan,FOOD,VERIFIED\nmakan,FOOD,VERIFIED\n<script>,FOOD,VERIFIED\nnanas,BAD-CAT,VERIFIED\nsapi,ANIMAL,UNKNOWN\nfoo,FOOD,VERIFIED,extra');
  assert.equal(result.entries.length, 1);
  assert.equal(result.errors.length, 5);
  assert.match(writeCsv(['meaning'], [['=SUM(A1)']]), /'=SUM/);
});

test('CSV batching respects the 16 KB HTTP limit, including multibyte meanings and category labels', () => {
  const entries = Array.from({ length: 100 }, (_, i) => ({ word: `word${i}`, categories: ['NEW_CATEGORY'], meaning: '字'.repeat(1000) }));
  const batches = csvImportBatches({ entries, categories: [{ id: 'NEW_CATEGORY', label: 'Kategori Baru' }] });
  assert.equal(batches.flatMap((b) => b.entries).length, entries.length);
  assert.ok(batches.every((b) => Buffer.byteLength(JSON.stringify(b)) <= 14000));
});

test('admin CSV exports complete dictionary and categories, requires authentication, and registers playable new categories', async (t) => {
  const { db, manager } = fixture(t);
  const denied = await request(db, manager, '/api/sambung-kata/admin/export', 'GET', {}, 'wrong');
  assert.equal(denied.status, 403);
  const imported = await request(db, manager, '/api/sambung-kata/admin/words/bulk-import', 'POST', {
    entries: [{ word: 'anyaman', categories: ['KERAJINAN'], meaning: 'Hasil menganyam', status: 'VERIFIED' }],
    categories: [{ id: 'KERAJINAN', label: 'Kerajinan Tangan' }]
  });
  assert.equal(imported.data.inserted, 1);
  assert.equal(manager.dictionary.has('anyaman', { gameMode: 'kategori', allowedCategories: ['KERAJINAN'] }), true);
  const categories = await request(db, manager, '/api/sambung-kata/dictionary/categories');
  assert.equal(categories.data.categories.find((c) => c.id === 'KERAJINAN').label, 'Kerajinan Tangan');
  const exported = await request(db, manager, '/api/sambung-kata/admin/export');
  assert.match(exported.headers['Content-Type'], /text\/csv/);
  assert.match(exported.text, /^\uFEFFsep=;\r\nword;categories;/);
  const parsed = parseWordCsv(exported.text);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.entries.length, db.exportWords().length);
  assert.ok(parsed.entries.some((e) => e.word === 'anyaman'));
  const categoryCsv = await request(db, manager, '/api/sambung-kata/admin/export?kind=categories');
  assert.ok(readCsv(categoryCsv.text).some((row) => row[0] === 'KERAJINAN' && row[1] === 'Kerajinan Tangan'));
  const template = await request(db, manager, '/api/sambung-kata/admin/export?kind=template');
  assert.deepEqual(parseWordCsv(template.text).errors, []);
  const repeat = await request(db, manager, '/api/sambung-kata/admin/words/bulk-import', 'POST', { entries: parsed.entries });
  assert.equal(repeat.data.inserted, 0);
  assert.equal(repeat.data.skipped, 0);
});

test('ekspor Excel berisi sheet Kata dan Kategori dengan kolom terpisah', async (t) => {
  const { db, manager } = fixture(t);
  db.registerCategories([{ id: 'KERAJINAN', label: 'Kerajinan Tangan' }]);
  db.addWordAdmin({ word: 'anyaman', categories: ['KERAJINAN'], meaning: 'Hasil menganyam' });
  const denied = await request(db, manager, '/api/sambung-kata/admin/export?format=xlsx', 'GET', {}, 'wrong');
  assert.equal(denied.status, 403);
  const response = await request(db, manager, '/api/sambung-kata/admin/export?format=xlsx');
  assert.match(response.headers['Content-Type'], /spreadsheetml/);
  assert.equal(Buffer.isBuffer(response.text), true);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(response.text);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['Kata', 'Kategori']);
  const words = workbook.getWorksheet('Kata');
  assert.equal(words.getCell('A1').value, 'Kata');
  assert.equal(words.getCell('B1').value, 'ID Kategori');
  const anyaman = words.getColumn(1).values.findIndex((value) => value === 'anyaman');
  assert.ok(anyaman > 1);
  assert.equal(words.getCell(`B${anyaman}`).value, 'KERAJINAN');
  assert.equal(words.getCell(`E${anyaman}`).value, 'Hasil menganyam');
  const categories = workbook.getWorksheet('Kategori');
  assert.ok(categories.getColumn(1).values.includes('KERAJINAN'));
});

test('the complete bundled dictionary exports to CSV that can be uploaded again', async (t) => {
  const db = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: true });
  const manager = new SambungKataRoomManager({ dictionaryDb: db });
  t.after(() => { manager.dispose(); db.close(); });
  const exported = await request(db, manager, '/api/sambung-kata/admin/export');
  const parsed = parseWordCsv(exported.text);
  assert.ok(parsed.total > 18000);
  assert.deepEqual(parsed.errors.slice(0, 10), []);
  assert.equal(parsed.entries.length, db.exportWords().length);
});

function startRoom(manager) {
  const host = manager.createRoom({ hostName: 'Host', maxPlayers: 2, config: { prefixMode: '1' } });
  const guest = manager.joinRoom({ code: host.code, guestName: 'Guest' });
  manager.setReady({ ...guest, ready: true });
  manager.startGame(host);
  return { host, guest, room: manager.rooms.get(host.code) };
}

test('typing drafts are authenticated, restricted to active player, sanitized, and never count as a submitted word', (t) => {
  const { manager } = fixture(t);
  const { host, guest, room } = startRoom(manager);
  const events = [];
  room.listeners.add({ viewerId: guest.playerId, fn: (event, data) => events.push({ event, data }) });
  assert.throws(() => manager.setTyping({ ...guest, word: 'sapi', roundNumber: 1 }), { code: 'NOT_YOUR_TURN' });
  assert.throws(() => manager.setTyping({ ...host, playerToken: 'bad', word: 'sapi', roundNumber: 1 }), { code: 'UNAUTHORIZED' });
  const before = JSON.stringify(room.matchState);
  manager.setTyping({ ...host, word: '<sapi>', roundNumber: room.matchState.roundNumber });
  assert.equal(events.at(-1).event, 'typing');
  assert.equal(events.at(-1).data.word, 'sapi');
  assert.equal(JSON.stringify(room.matchState), before);
  const count = events.length;
  manager.setTyping({ ...host, word: 'nanas', roundNumber: 999 });
  assert.equal(events.length, count);
});

test('finished match keeps a disconnected player token and result so they can rejoin and stay for rematch', (t) => {
  const { manager } = fixture(t);
  const { host, guest, room } = startRoom(manager);
  manager.surrender(guest);
  assert.equal(room.status, 'finished');
  room.players.find((p) => p.id === guest.playerId).connected = false;
  manager.onDisconnectGraceExpired(room, guest.playerId);
  assert.equal(room.tokens.get(guest.playerId), guest.playerToken);
  const rejoined = manager.joinRoom(guest);
  assert.equal(rejoined.playerId, guest.playerId);
  assert.equal(rejoined.room.game.phase, 'finished');
  assert.equal(room.players.length, 2);
  manager.returnToLobby(host);
  assert.equal(room.players.length, 2);
  assert.equal(manager.joinRoom(guest).room.status, 'lobby');
});

test('joining the same room from the form resumes the saved player instead of creating a new seat after game end', async (t) => {
  const { manager } = fixture(t);
  const { host, guest } = startRoom(manager);
  manager.surrender(guest);
  const originalDocument = globalThis.document;
  globalThis.document = { getElementById: () => null };
  t.after(() => { globalThis.document = originalDocument; });
  const client = new SambungKataOnlineClient();
  client._useWs = async () => false;
  client.loadSession = () => ({ code: guest.code, playerId: guest.playerId, playerToken: guest.playerToken });
  client.connectEvents = async () => {};
  client._request = async (url, { body }) => manager.joinRoom({ ...body, code: url.split('/').at(-2) });
  const joined = await client.joinRoom({ code: host.code.toLowerCase(), guestName: 'Guest' });
  assert.equal(client.playerId, guest.playerId);
  assert.equal(joined.players.length, 2);
  assert.equal(joined.game.phase, 'finished');
});

test('CSV upload controls preview the selected file, import into SQLite, refresh, and download the full CSV', async (t) => {
  const { db, manager } = fixture(t);
  const elements = new Map();
  function element(id) {
    const handlers = new Map();
    const el = { value: '', textContent: '', disabled: false, files: [], dataset: {}, addEventListener: (name, fn) => handlers.set(name, fn), fire: (name) => handlers.get(name)?.() };
    elements.set(id, el);
    return el;
  }
  const file = element('sambung-admin-csv-file');
  const preview = element('sambung-admin-csv-preview');
  const button = element('sambung-admin-csv-import');
  const download = element('download');
  download.dataset.sambungCsvDownload = 'words';
  const excelDownload = element('excel-download');
  excelDownload.dataset.sambungCsvDownload = 'excel';
  let clicked = false, refreshed = false, downloadedBlob;
  const link = { click: () => { clicked = true; } };
  const originalDocument = globalThis.document;
  globalThis.document = { getElementById: (id) => elements.get(id), querySelectorAll: () => [download, excelDownload], createElement: () => link };
  t.after(() => { globalThis.document = originalDocument; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const response = await request(db, manager, url, 'GET', {}, options.headers['x-admin-key']);
    return new Response(response.text, { status: response.status, headers: response.headers });
  });
  t.mock.method(URL, 'createObjectURL', (blob) => { downloadedBlob = blob; return 'blob:test-csv'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  bindAdminCsv({
    getKey: () => 'admin',
    importBatch: async (body) => (await request(db, manager, '/api/sambung-kata/admin/words/bulk-import', 'POST', body)).data,
    refresh: async () => { refreshed = true; },
    report: (message) => assert.fail(message)
  });
  const text = await fs.readFile(new URL('./fixtures/sambung-kata-admin.csv', import.meta.url), 'utf8');
  file.files = [{ size: Buffer.byteLength(text), text: async () => text }];
  await file.fire('change');
  assert.equal(button.disabled, false);
  assert.match(preview.textContent, /2 kata/);
  assert.equal(db.getWord('anyaman'), null);
  await button.fire('click');
  assert.equal(db.getWord('anyaman').status, 'VERIFIED');
  assert.equal(db.getAvailableCategories().find((c) => c.id === 'KERAJINAN').label, 'Kerajinan Tangan');
  assert.match(preview.textContent, /2 kata baru/);
  assert.equal(refreshed, true);
  assert.equal(button.disabled, true);
  await download.fire('click');
  assert.equal(clicked, true);
  assert.equal(link.download, 'sambung-kata-words.csv');
  assert.ok(parseWordCsv(await downloadedBlob.text()).entries.some((e) => e.word === 'anyaman'));
  await excelDownload.fire('click');
  assert.equal(link.download, 'sambung-kata-kamus.xlsx');
  assert.match(downloadedBlob.type, /spreadsheetml/);
  file.files = [{ size: 32, text: async () => 'word,categories\n<script>,FOOD' }];
  await file.fire('change');
  assert.equal(button.disabled, true);
  assert.match(preview.textContent, /Belum ada kata yang diimpor/);
});
