import assert from 'node:assert/strict';
import test from 'node:test';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { createDurableDictionaryDb } from '../server/games/sambung-kata/durableDictionary.js';

function fakePool() {
  const stored = new Map();
  const words = new Map();
  const mirrors = {
    sambung_kata_datasets: new Map(),
    sambung_kata_config: new Map(),
    sambung_kata_player_stats: new Map(),
    sambung_kata_audit_logs: new Map()
  };
  const mirrorKeys = {
    sambung_kata_datasets: 'dataset_id',
    sambung_kata_config: 'key',
    sambung_kata_player_stats: 'player_key',
    sambung_kata_audit_logs: 'id'
  };
  return {
    stored,
    words,
    mirrors,
    async query(sql, params = []) {
      if (sql.includes('SELECT * FROM public.sambung_kata_words')) {
        return { rows: [...words.values()] };
      }
      if (sql.includes('INSERT INTO public.sambung_kata_words')) {
        for (const row of JSON.parse(params[0])) words.set(row.normalized_word, row);
        return { rows: [] };
      }
      for (const [table, records] of Object.entries(mirrors)) {
        if (sql.includes(`SELECT * FROM public.${table}`)) return { rows: [...records.values()] };
        if (sql.includes(`INSERT INTO public.${table}`)) {
          for (const row of JSON.parse(params[0])) records.set(row[mirrorKeys[table]], row);
          return { rows: [] };
        }
      }
      if (sql.includes('SELECT scope, record_key, payload')) {
        return { rows: [...stored.values()] };
      }
      if (sql.includes('jsonb_array_elements')) {
        for (const row of JSON.parse(params[0])) {
          stored.set(`${row.scope}:${row.recordKey}`, {
            scope: row.scope,
            record_key: row.recordKey,
            payload: row.payload
          });
        }
      }
      return { rows: [] };
    }
  };
}

function emptyDictionary() {
  return createSambungKataDictionaryDb({
    dbPath: ':memory:',
    wordsTxtPath: null,
    seedsDir: null,
    autoBootstrap: false
  });
}

test('memory catalogue restores pending words without copying the full catalogue into SQLite', async () => {
  const pool = fakePool();
  const seed = await createDurableDictionaryDb(emptyDictionary(), { pool });
  seed.batchImportEntries([
    { word: 'makan', categories: ['FOOD'], status: 'VERIFIED' },
    { word: 'ngulik', categories: ['TECH'], status: 'PENDING' }
  ]);
  await seed.durableFlush();
  const local = emptyDictionary();
  const db = await createDurableDictionaryDb(local, { pool, memoryWords: true });
  try {
    assert.equal(local.db.prepare('SELECT count(*) AS n FROM dictionary_words').get().n, 0);
    assert.equal(db.getGrowthStats().totalWords, 2);
    assert.equal(db.getGrowthStats().byStatus.PENDING, 1);
    assert.equal(db.dictionary.has('makan'), true);
    assert.equal(db.dictionary.has('ngulik'), false);
    assert.equal(db.searchWords({ status: 'PENDING' }).items[0].word, 'ngulik');
    const id = db.getWord('ngulik').id;
    assert.equal(db.bulkModerate([id], 'VERIFIED').updatedCount, 1);
    await db.durableFlush();
    assert.equal(db.dictionary.has('ngulik'), true);
    assert.equal(db.getGrowthStats().byStatus.PENDING, undefined);
    assert.equal(db.getGrowthStats().byStatus.VERIFIED, 2);
    const growth = db.getGrowthStats();
    growth.byCategory.TECH = 999;
    assert.equal(db.getGrowthStats().byCategory.TECH, 1);
    assert.equal(pool.words.get('ngulik').status, 'VERIFIED');
    assert.equal(db.getSnapshotPayload().totalWords, 2);
    const result = db.batchImportEntries([{ word: 'makan', categories: ['FOOD','DAILY_LANGUAGE'], status: 'PENDING' }]);
    assert.equal(result.inserted, 0);
    assert.equal(db.getWord('makan').status, 'VERIFIED');
    assert.ok(db.getWord('makan').categories.includes('DAILY_LANGUAGE'));
    assert.equal(db.getGrowthStats().byCategory.FOOD, 1);
    assert.equal(db.getAvailableCategories().find(c => c.id === 'DAILY_LANGUAGE').count, 1);
    assert.equal(db.exportWords().length, 2);
    await db.durableFlush();
  } finally { await db.closeDurable(); local.close(); await seed.closeDurable(); seed.close(); }
});

test('Supabase overlay restores imported words, categories, and player statistics after restart', async () => {
  const pool = fakePool();
  const firstLocal = emptyDictionary();
  const first = await createDurableDictionaryDb(firstLocal, { pool });
  try {
    const imported = first.batchImportEntries([
      { word: 'ngulik', categories: ['SLANG', 'TECH'], language: 'id', status: 'VERIFIED' },
      { word: 'merakit', categories: ['TECH'], language: 'id', status: 'VERIFIED' }
    ], { datasetId: 'test-import', source: 'test' }, 'admin');
    assert.equal(imported.inserted, 2);
    first.registerCategories([{ id: 'TECH', label: 'Teknologi' }]);
    first.recordMatchStats('Pemain Satu', 'Pemain Satu', { totalCorrectAnswers: 2, score: 10, won: true });
    await first.durableFlush();
    pool.stored.clear();

    const secondLocal = emptyDictionary();
    try {
      const second = await createDurableDictionaryDb(secondLocal, { pool });
      assert.equal(second.getWord('ngulik')?.status, 'VERIFIED');
      assert.deepEqual(second.getWord('ngulik')?.categories, ['SLANG', 'TECH']);
      assert.equal(second.getAvailableCategories().find((category) => category.id === 'TECH')?.label, 'Teknologi');
      assert.equal(second.getPlayerStats('pemain satu')?.gamesWon, 1);
      assert.equal(second.db.prepare('SELECT COUNT(*) AS n FROM dictionary_datasets').get().n, 1);
      assert.ok(second.db.prepare('SELECT COUNT(*) AS n FROM dictionary_audit_logs').get().n > 0);
      assert.equal(second.getGrowthStats().totalWords, 2);
    } finally {
      secondLocal.close();
    }
  } finally {
    firstLocal.close();
  }
});

test('failed remote write rejects the admin flush and stops further dictionary edits', async () => {
  const pool = fakePool();
  const originalQuery = pool.query.bind(pool);
  pool.query = async (sql, params) => {
    if (sql.includes('jsonb_array_elements')) throw new Error('database unavailable');
    return originalQuery(sql, params);
  };
  const local = emptyDictionary();
  try {
    const dictionary = await createDurableDictionaryDb(local, { pool });
    dictionary.addWordAdmin({ word: 'cobasimpan', categories: ['STANDARD_ID'] });
    await assert.rejects(dictionary.durableFlush(), /database unavailable/);
    assert.throws(() => dictionary.addWordAdmin({ word: 'cobalagi' }), /Sinkronisasi Supabase gagal/);
  } finally {
    local.close();
  }
});

test('kata tetap pulih dari tabel Supabase saat overlay lama kosong', async () => {
  const pool = fakePool();
  const firstLocal = emptyDictionary();
  try {
    const first = await createDurableDictionaryDb(firstLocal, { pool });
    first.addWordAdmin({ word: 'cobapulih', categories: ['TECH'] });
    await first.durableFlush();
    assert.equal(pool.words.get('cobapulih')?.word.toLowerCase(), 'cobapulih');
    pool.stored.clear();

    const secondLocal = emptyDictionary();
    try {
      const second = await createDurableDictionaryDb(secondLocal, { pool });
      assert.deepEqual(second.getWord('cobapulih')?.categories, ['TECH']);
    } finally {
      secondLocal.close();
    }
  } finally {
    firstLocal.close();
  }
});

test('perubahan dari server lama di overlay disalin ke tabel kata baru', async () => {
  const pool = fakePool();
  const firstLocal = emptyDictionary();
  try {
    const first = await createDurableDictionaryDb(firstLocal, { pool });
    first.addWordAdmin({ word: 'katatransisi', categories: ['TECH'] });
    first.addWordAdmin({ word: 'katapertama', categories: ['TECH'] });
    await first.durableFlush();
    pool.words.delete('katatransisi');

    const secondLocal = emptyDictionary();
    try {
      const second = await createDurableDictionaryDb(secondLocal, { pool });
      assert.equal(second.getWord('katatransisi')?.status, 'VERIFIED');
      assert.equal(pool.words.get('katatransisi')?.status, 'VERIFIED');
    } finally {
      secondLocal.close();
    }
  } finally {
    firstLocal.close();
  }
});

test('jumlah pemakaian kata disimpan saat statistik pertandingan dicatat', async () => {
  const pool = fakePool();
  const local = emptyDictionary();
  try {
    const dictionary = await createDurableDictionaryDb(local, { pool });
    dictionary.addWordAdmin({ word: 'katadipakai', categories: ['TECH'] });
    await dictionary.durableFlush();
    dictionary.incrementUsage('katadipakai');
    assert.equal(pool.words.get('katadipakai').usage_count, 0);
    dictionary.recordMatchStats('pemain', 'Pemain', { totalCorrectAnswers: 1, score: 5 });
    await dictionary.durableFlush();
    assert.equal(pool.words.get('katadipakai').usage_count, 1);
  } finally {
    local.close();
  }
});
