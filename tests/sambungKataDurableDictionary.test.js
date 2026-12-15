import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gzipSync } from 'node:zlib';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { createDurableDictionaryDb, createSnapshotDictionaryDb } from '../server/games/sambung-kata/durableDictionary.js';
import { classifyDictionaryError } from '../server/games/sambung-kata/dictionaryLifecycle.js';

function fakePool({ simulateMissingOverlay = false } = {}) {
  const stored = new Map();
  const words = new Map();
  const wordUsage = new Map();
  const usageBatches = new Set();
  const dictChanges = [];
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
    wordUsage,
    usageBatches,
    dictChanges,
    mirrors,
    async query(sql, params = []) {
      if (sql.includes('INSERT INTO public.sambung_kata_usage_batches') && sql.includes('INSERT INTO public.sambung_kata_word_usage')) {
        const batchId = params[0];
        const deltas = JSON.parse(params[1] || '[]');
        if (!usageBatches.has(batchId)) {
          usageBatches.add(batchId);
          for (const item of deltas) {
            if (!item?.normalized_word) continue;
            const inc = Math.max(1, Number(item.delta) || 1);
            wordUsage.set(item.normalized_word, (wordUsage.get(item.normalized_word) || 0) + inc);
          }
        }
        return { rows: [] };
      }
      if (sql.includes('FROM public.sambung_kata_dict_changes')) {
        const afterSeq = Number(params[0]) || 0;
        const limit = Number(params[1]) || 250;
        const rows = dictChanges
          .filter((row) => Number(row.seq) > afterSeq)
          .sort((a, b) => Number(a.seq) - Number(b.seq))
          .slice(0, limit);
        return { rows };
      }
      if (sql.includes('FROM public.sambung_kata_words') && !sql.includes('NOT EXISTS')) {
        const ordered = [...words.values()].sort((a,b) => a.normalized_word.localeCompare(b.normalized_word));
        let rows;
        if (sql.includes('WHERE updated_at >= $1')) {
          rows = ordered
            .filter((w) => String(w.updated_at || '') >= String(params[0] || '') && (!params[1] || w.normalized_word > params[1]))
            .slice(0, params[2]);
        } else {
          rows = sql.includes('LIMIT') ? ordered.filter(w => !params[0] || w.normalized_word > params[0]).slice(0, params[1]) : ordered;
        }
        if(sql.includes('AS changed_row')) {
          const baseline=new Map(Object.values(JSON.parse(params[2])).map(row=>[row.normalized_word,row]));
          rows=rows.map(row=>({normalized_word:row.normalized_word,changed_row:isDeepStrictEqual(row,baseline.get(row.normalized_word))?null:row}));
        }
        return { rows };
      }
      if (sql.includes('INSERT INTO public.sambung_kata_words')) {
        for (const row of JSON.parse(params[0])) words.set(row.normalized_word, row);
        return { rows: [] };
      }
      for (const [table, records] of Object.entries(mirrors)) {
        if (sql.includes('SELECT') && sql.includes(`FROM public.${table}`) && !sql.includes('NOT EXISTS')) {
          const items = [...records.values()].sort((a,b) => String(a[mirrorKeys[table]]).localeCompare(String(b[mirrorKeys[table]])));
          return { rows: sql.includes('LIMIT') ? (table.endsWith('audit_logs') ? items.slice(-200) : items.filter(r => !params[0] || String(r[mirrorKeys[table]]) > params[0]).slice(0,params[1])) : items };
        }
        if (sql.includes(`INSERT INTO public.${table}`)) {
          for (const row of JSON.parse(params[0])) records.set(row[mirrorKeys[table]], row);
          return { rows: [] };
        }
      }
      if (sql.includes('SELECT scope, record_key, payload')) {
        if (simulateMissingOverlay) {
          throw Object.assign(new Error('relation "public.sambung_kata_overlay" does not exist'), { code: '42P01' });
        }
        let rows=[...stored.values()].sort((a,b)=>a.scope.localeCompare(b.scope)||a.record_key.localeCompare(b.record_key));
        if(sql.includes('NOT EXISTS')) rows=rows.filter(r=>{
          const table={dataset:'sambung_kata_datasets',config:'sambung_kata_config',stats:'sambung_kata_player_stats',audit:'sambung_kata_audit_logs'}[r.scope];
          const remote=r.scope==='word'?words.get(r.record_key):mirrors[table]?.get(r.record_key);
          const timestamp=r.scope==='audit'?'created_at':r.scope==='dataset'?'imported_at':'updated_at';
          return !remote || !(new Date(remote[timestamp]).getTime()>=new Date(r.payload[timestamp]).getTime());
        });
        if(sql.includes('LIMIT')) rows=rows.filter(r=>r.scope>params[0]||(r.scope===params[0]&&r.record_key>params[1])).slice(0,params[2]);
        return { rows };
      }
      if (sql.includes('sambung_kata_overlay') && sql.includes('jsonb_array_elements')) {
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

test('bootstrap uses bounded pages', async () => {
  const pool = fakePool();
  const original = pool.query.bind(pool);
  const reads = [];
  pool.query = async (sql, params) => {
    if (/FROM public\.sambung_kata_words/.test(sql) && !sql.includes('NOT EXISTS')) reads.push({sql, params});
    return original(sql, params);
  };
  const seed = emptyDictionary();
  seed.batchImportEntries(['makan', 'nanas', 'ikan']);
  const source = await createDurableDictionaryDb(seed, { pool });
  const local = emptyDictionary();
  try {
    reads.length = 0;
    const loaded = await createDurableDictionaryDb(local, { pool, memoryWords:true, pageSize:2 });
    assert.equal(loaded.getGrowthStats().totalWords,3);
    assert.equal(reads.length,2);
    assert.ok(reads.every(r => r.sql.includes('LIMIT') && r.params[1] === 2));
    assert.ok(reads.every(r => !r.sql.includes('SELECT *')));
    await loaded.closeDurable();
  } finally { local.close(); await source.closeDurable(); seed.close(); }
});

test('bundled baseline downloads only changed records, detects same-timestamp edits and respects remote deletion',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mejamain-baseline-'));
  const baselinePath=path.join(dir,'baseline.sqlite');
  const baseline=createSambungKataDictionaryDb({dbPath:baselinePath,autoBootstrap:false});
  baseline.batchImportEntries(['makan','nanas','ikan']);
  const pool=fakePool(),source=await createDurableDictionaryDb(baseline,{pool});
  await source.closeDurable();baseline.close();
  pool.stored.clear();
  pool.words.get('makan').meaning='Edit dengan timestamp yang tetap sama';
  pool.words.delete('nanas');
  pool.words.set('baru',{...pool.words.get('ikan'),id:'word-baru',word:'baru',normalized_word:'baru',first_letter:'b',last_letter:'u'});
  const workspace=emptyDictionary(),metrics=[];
  try {
    const db=await createDurableDictionaryDb(workspace,{pool,memoryWords:true,baselinePath,pageSize:2,onMetric:m=>metrics.push(m)});
    assert.equal(db.getWord('nanas'),null);
    assert.equal(db.getWord('makan').meaning,'Edit dengan timestamp yang tetap sama');
    assert.equal(db.getWord('baru').word,'baru');assert.equal(db.dictionary.has('ikan'),true);
    const result=metrics.find(m=>m.phase==='dictionary-bootstrap');
    assert.equal(result.baselineHits,1);assert.equal(result.fullWordRows,2);
    await db.closeDurable();
  } finally {workspace.close();await fs.rm(dir,{recursive:true,force:true});}
});

test('stale baseline with low hit rate stops uploading baseline JSON and falls back cleanly to plain paged reads', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mejamain-bailout-'));
  const baselinePath = path.join(dir, 'stale-baseline.sqlite');
  const baseline = createSambungKataDictionaryDb({ dbPath: baselinePath, autoBootstrap: false });
  const words = ['apel', 'buku', 'cinta', 'daun', 'elang', 'foto', 'gajah', 'hujan', 'ikan', 'jalan'];
  baseline.batchImportEntries(words);
  const pool = fakePool(), source = await createDurableDictionaryDb(baseline, { pool });
  await source.closeDurable(); baseline.close();
  pool.stored.clear();
  // Mutate every remote row so baseline hit rate is 0%.
  for (const row of pool.words.values()) row.meaning = 'Berubah di remote';
  let baselineUploads = 0, plainReads = 0;
  const originalQuery = pool.query.bind(pool);
  pool.query = async (sql, params) => {
    if (sql.includes('FROM public.sambung_kata_words') && !sql.includes('NOT EXISTS')) {
      if (sql.includes('AS changed_row')) baselineUploads++;
      else plainReads++;
    }
    return originalQuery(sql, params);
  };
  const workspace = emptyDictionary(), metrics = [];
  try {
    const db = await createDurableDictionaryDb(workspace, {
      pool, memoryWords: true, baselinePath, pageSize: 2, baselineMinCheckRows: 4, onMetric: (m) => metrics.push(m)
    });
    assert.equal(db.getGrowthStats().totalWords, words.length);
    for (const w of words) assert.equal(db.getWord(w).meaning, 'Berubah di remote');
    const summary = metrics.find((m) => m.phase === 'dictionary-bootstrap');
    assert.equal(summary.baselineBailedOut, true);
    assert.equal(summary.baselineHits, 0);
    assert.equal(summary.fullWordRows, words.length);
    assert.equal(baselineUploads, 2); // Only first 2 pages (4 rows) uploaded baseline JSON
    assert.ok(plainReads >= 3); // Remaining pages used plain paged SELECT without baseline upload
    await db.closeDurable();
  } finally { workspace.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('Phase 1 snapshot-only and snapshot+delta boot minimize DB queries and respect kill-switches', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mejamain-snap-'));
  const snapshotPath = path.join(dir, 'sambung-kata-snapshot.json.gz');
  const seed = emptyDictionary();
  seed.batchImportEntries(['makan', 'nanas', 'ikan']);
  const pool = fakePool();
  const source = await createDurableDictionaryDb(seed, { pool });
  await source.closeDurable();
  seed.close();
  pool.stored.clear();

  const cols = Object.keys([...pool.words.values()][0]);
  const exportedAt = new Date(Date.now() + 60_000).toISOString();
  const rows = [...pool.words.values()].map((r) => cols.map((c) => r[c] ?? null));
  await fs.writeFile(snapshotPath, gzipSync(Buffer.from(JSON.stringify({ format: 1, exportedAt, totalWords: rows.length, columns: cols, rows }))));

  // 1) Snapshot-only mode (0 DB dependency)
  const offlineLocal = emptyDictionary();
  const offlineMetrics = [];
  try {
    const offlineDb = await createSnapshotDictionaryDb(offlineLocal, snapshotPath, { onMetric: (m) => offlineMetrics.push(m) });
    assert.equal(offlineDb.durable, false);
    assert.equal(offlineDb.snapshotOnly, true);
    assert.equal(offlineDb.getGrowthStats().totalWords, 3);
    assert.equal(offlineDb.dictionary.has('makan'), true);
    assert.equal(offlineMetrics[0].mode, 'snapshot-only');
    assert.equal(offlineMetrics[0].jsonBytesEstimate, 0);
    const gz = await offlineDb.getCompressedSnapshot();
    assert.ok(Buffer.isBuffer(gz.gzipBuffer) && gz.gzipBuffer.length > 0 && gz.etag.startsWith('"'));
  } finally { offlineLocal.close(); }

  // 2) Snapshot + delta mode fetches only words with updated_at >= exportedAt - 5s
  const newerAt = new Date(Date.now() + 120_000).toISOString();
  pool.words.set('baru', { ...pool.words.get('ikan'), id: 'skw_baru', word: 'baru', normalized_word: 'baru', first_letter: 'b', last_letter: 'u', updated_at: newerAt });
  const deltaLocal = emptyDictionary();
  const deltaMetrics = [];
  let wordReads = 0;
  const origQuery = pool.query.bind(pool);
  pool.query = async (sql, params) => {
    if (sql.includes('FROM public.sambung_kata_words') && !sql.includes('NOT EXISTS')) wordReads++;
    return origQuery(sql, params);
  };
  try {
    const db = await createDurableDictionaryDb(deltaLocal, {
      pool, memoryWords: true, snapshotPath, pauseUsageWrites: true, onMetric: (m) => deltaMetrics.push(m)
    });
    assert.equal(db.getGrowthStats().totalWords, 4);
    assert.equal(db.getWord('baru')?.word, 'baru');
    const summary = deltaMetrics.find((m) => m.phase === 'dictionary-bootstrap');
    assert.equal(summary.mode, 'snapshot-delta');
    assert.equal(summary.snapshotWords, 3);
    assert.equal(summary.deltaWordRows, 1);
    assert.equal(wordReads, 1);

    // pauseUsageWrites keeps usage local without writing to Supabase
    let wordWrites = 0;
    pool.query = async (sql, params) => {
      if (sql.includes('INSERT INTO public.sambung_kata_words')) wordWrites++;
      return origQuery(sql, params);
    };
    db.incrementUsage('makan');
    await db.durableFlush();
    assert.equal(wordWrites, 0);
    await db.closeDurable();
  } finally { deltaLocal.close(); }

  // 3) Kill-switch rejects full bootstrap when snapshot is missing
  const blockedLocal = emptyDictionary();
  try {
    await assert.rejects(
      createDurableDictionaryDb(blockedLocal, { pool, memoryWords: true, snapshotPath: null, disableFullBootstrap: true }),
      (err) => err.code === 'DICTIONARY_BOOTSTRAP_DISABLED' && classifyDictionaryError(err) === 'disabled'
    );
  } finally { blockedLocal.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('a non-progressing overlay page aborts instead of looping forever', async () => {
  const pool = fakePool(), original = pool.query.bind(pool);
  const local = emptyDictionary();
  pool.query = async (sql, params) => sql.includes('SELECT scope, record_key, payload')
    ? { rows: [{scope:'audit',record_key:'a',payload:{id:'a',action:'fixture',actor:'test',created_at:'2026-12-12T00:00:00Z'}}] }
    : original(sql,params);
  try { await assert.rejects(createDurableDictionaryDb(local,{pool,memoryWords:true,pageSize:1}), /made no progress/); }
  finally { local.close(); }
});

test('cancellation aborts bootstrap before any remote query', async () => {
  const local = emptyDictionary();
  const controller = new AbortController(); controller.abort();
  const pool = fakePool();
  try { await assert.rejects(createDurableDictionaryDb(local,{pool,memoryWords:true,signal:controller.signal}), {name:'AbortError'}); }
  finally { local.close(); }
});

test('bootstrap resource budget fails closed instead of exhausting the entire server', async()=>{
  const local=emptyDictionary();
  try { await assert.rejects(createDurableDictionaryDb(local,{pool:fakePool(),memoryWords:true,maxRssMiB:1}),error=>error.code==='DICTIONARY_CAPACITY'); }
  finally {local.close();}
});

test('failed bootstrap can recover without rebuilding the process', async () => {
  const local = emptyDictionary(), pool = fakePool();
  const original = pool.query.bind(pool);
  pool.query = async () => { throw new Error('offline'); };
  await assert.rejects(createDurableDictionaryDb(local,{pool,memoryWords:true}), /offline/);
  pool.query = original;
  try { const ready = await createDurableDictionaryDb(local,{pool,memoryWords:true}); await ready.closeDurable(); }
  finally { local.close(); }
});

test('the same local database has only one concurrent bootstrap', async () => {
  const pool = fakePool();
  let reads = 0;
  const original = pool.query.bind(pool);
  pool.query = async (sql, params) => {
    if (sql.includes('FROM public.sambung_kata_words') && !sql.includes('NOT EXISTS')) reads++;
    return original(sql,params);
  };
  const local = emptyDictionary();
  try {
    const [a,b] = await Promise.all([createDurableDictionaryDb(local,{pool,memoryWords:true}),createDurableDictionaryDb(local,{pool,memoryWords:true})]);
    assert.equal(a,b);
    assert.equal(reads,1);
    await a.closeDurable();
  } finally { local.close(); }
});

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

test('editing cached word metadata updates gameplay filters and snapshot without stale categories', async () => {
  const pool=fakePool(), seed=emptyDictionary();
  seed.addWordAdmin({word:'anyaman',categories:['TECH'],meaning:'Lama'});
  const first=await createDurableDictionaryDb(seed,{pool});
  const local=emptyDictionary();
  try {
    const db=await createDurableDictionaryDb(local,{pool,memoryWords:true});
    db.getSnapshotPayload();
    db.updateWordAdmin(db.getWord('anyaman').id,{categories:['KERAJINAN'],meaning:'Baru'});
    await db.durableFlush();
    assert.equal(db.dictionary.has('anyaman',{gameMode:'kategori',allowedCategories:['TECH']}),false);
    assert.equal(db.dictionary.getEntry('anyaman').meaning,'Baru');
    db.registerCategories([{id:'KERAJINAN',label:'Kerajinan Baru'}]);
    await db.durableFlush();
    assert.equal(db.getSnapshotPayload().categories.find(c=>c.id==='KERAJINAN').label,'Kerajinan Baru');
    await db.closeDurable();
  } finally {local.close();await first.closeDurable();seed.close();}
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

test('five cold starts preserve durable imports, player stats and moderation without rewriting history', async()=>{
  const pool=fakePool(),local=emptyDictionary();
  const first=await createDurableDictionaryDb(local,{pool});
  first.addWordAdmin({word:'tetapada',categories:['TECH'],status:'PENDING'});
  first.recordMatchStats('fixture','Fixture',{won:true,totalCorrectAnswers:3});
  await first.durableFlush();
  const originalRows=pool.words.size, originalAudits=pool.mirrors.sambung_kata_audit_logs.size;
  await first.closeDurable();local.close();
  for(let n=0;n<5;n++) {
    const workspace=emptyDictionary();
    try {
      const db=await createDurableDictionaryDb(workspace,{pool,memoryWords:true,pageSize:2});
      assert.equal(db.getWord('tetapada').status,'PENDING');
      assert.equal(db.dictionary.has('tetapada'),false);
      assert.equal(db.getPlayerStats('fixture').gamesWon,1);
      assert.equal(pool.words.size,originalRows);
      assert.equal(pool.mirrors.sambung_kata_audit_logs.size,originalAudits);
      await db.closeDurable();
    } finally {workspace.close();}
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

test('an idempotent failed write can recover without losing queued data or restarting', async () => {
  const pool = fakePool(), original = pool.query.bind(pool), local=emptyDictionary();
  const db=await createDurableDictionaryDb(local,{pool,memoryWords:true});
  let offline=true;
  pool.query=async(sql,params)=>{ if(offline && sql.includes('jsonb_array_elements')) throw new Error('database unavailable'); return original(sql,params); };
  try {
    db.addWordAdmin({word:'pulihotomatis',categories:['TECH']});
    await assert.rejects(db.durableFlush(),/database unavailable/);
    assert.equal(db.durableStatus().writable,false);
    offline=false;
    await Promise.all([db.durableRecover(),db.durableRecover()]);
    assert.equal(db.durableStatus().writable,true);
    assert.equal(pool.words.get('pulihotomatis').word,'pulihotomatis');
    assert.ok(pool.stored.has('word:pulihotomatis'));
    db.addWordAdmin({word:'setelahpulih',categories:['TECH']});
    await db.durableFlush();
    assert.equal(pool.words.get('setelahpulih').status,'VERIFIED');
  } finally { offline=false; await db.closeDurable().catch(()=>{}); local.close(); }
});

test('usage arriving during recovery is persisted before the queue is declared healthy', async()=>{
  const local=emptyDictionary(),pool=fakePool(),original=pool.query.bind(pool);
  const db=await createDurableDictionaryDb(local,{pool,memoryWords:true});
  let offline=true;
  pool.query=async(sql,params)=>{if(offline && sql.includes('jsonb_array_elements'))throw new Error('offline');return original(sql,params);};
  db.addWordAdmin({word:'selamapulih',categories:['TECH']});
  await assert.rejects(db.durableFlush());offline=false;
  let release,started;
  const waiting=new Promise(r=>{started=r;});let hold=true;
  pool.query=async(sql,params)=>{if(hold && sql.includes('INSERT INTO public.sambung_kata_words')){hold=false;started();await new Promise(r=>{release=r;});}return original(sql,params);};
  try {
    const recovery=db.durableRecover();await waiting;
    db.incrementUsage('selamapulih');await assert.rejects(db.durableFlush());
    release();await recovery;
    assert.equal(pool.words.get('selamapulih').usage_count,1);
    assert.equal(db.durableStatus().pendingRecords,0);
  } finally {release?.();await db.closeDurable().catch(()=>{});local.close();}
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

test('Fase 2: writeOverlay=false menonaktifkan tulis sambung_kata_overlay dan tahan tabel tidak ada (42P01)', async () => {
  const pool = fakePool({ simulateMissingOverlay: true });
  const seed = emptyDictionary();
  seed.batchImportEntries(['makan', 'nanas']);
  const local = emptyDictionary();
  try {
    // Seed sambung_kata_words secara langsung
    for (const w of seed.exportWords()) {
      pool.words.set(w.normalizedWord, {
        id: w.id, word: w.word, normalized_word: w.normalizedWord,
        first_letter: w.firstLetter, last_letter: w.lastLetter, length: w.length,
        categories: w.categories, language: w.language, region: w.region,
        meaning: w.meaning, aliases: w.aliases, is_slang: w.isSlang,
        is_proper_noun: w.isProperNoun, is_offensive: w.isOffensive,
        status: w.status, confidence_score: null, source: w.source,
        verification_method: null, submitted_by: null, usage_count: 0,
        created_at: '2026-12-14T10:00:00.000Z', updated_at: '2026-12-14T10:00:00.000Z', verified_at: null
      });
    }
    const db = await createDurableDictionaryDb(local, { pool, memoryWords: true, writeOverlay: false });
    db.addWordAdmin({ word: 'katatanpaoverlay', categories: ['TECH'] });
    await db.durableFlush();
    assert.equal(pool.stored.size, 0);
    assert.equal(pool.words.get('katatanpaoverlay')?.status, 'VERIFIED');
    await db.closeDurable();
  } finally {
    local.close();
    seed.close();
  }
});

test('Fase 2: separateUsageTable menyimpan pemakaian ke sambung_kata_word_usage tanpa mengotori sambung_kata_words', async () => {
  const pool = fakePool({ simulateMissingOverlay: true });
  const local = emptyDictionary();
  try {
    const db = await createDurableDictionaryDb(local, {
      pool,
      writeOverlay: false,
      separateUsageTable: true,
      usageFlushIntervalMs: 0
    });
    db.addWordAdmin({ word: 'katapopuler', categories: ['TECH'] });
    await db.durableFlush();
    const initialUpdatedAt = pool.words.get('katapopuler').updated_at;
    db.incrementUsage('katapopuler');
    db.incrementUsage('katapopuler');
    await db.durableFlush();
    assert.equal(pool.wordUsage.get('katapopuler'), 2);
    assert.equal(pool.usageBatches.size, 1);
    assert.equal(pool.words.get('katapopuler').usage_count, 0);
    assert.equal(pool.words.get('katapopuler').updated_at, initialUpdatedAt);
    await db.closeDurable();
  } finally {
    local.close();
  }
});

test('Fase 2: snapshot lastSeq memuat delta upsert & delete dari sambung_kata_dict_changes', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mejamain-seq-delta-'));
  const snapshotPath = path.join(dir, 'snapshot.json.gz');
  const pool = fakePool({ simulateMissingOverlay: true });
  const local = emptyDictionary();
  const cols = [
    'id', 'word', 'normalized_word', 'first_letter', 'last_letter', 'length',
    'categories', 'language', 'region', 'meaning', 'aliases', 'is_slang',
    'is_proper_noun', 'is_offensive', 'status', 'confidence_score', 'source',
    'verification_method', 'submitted_by', 'usage_count', 'created_at',
    'updated_at', 'verified_at'
  ];
  const ndjson = [
    JSON.stringify({ format: 2, exportedAt: '2026-12-14T10:00:00.000Z', lastSeq: 10, totalWords: 2, columns: cols }),
    JSON.stringify(['w1', 'makan', 'makan', 'm', 'n', 5, ['STANDARD_ID'], 'id', null, null, [], false, false, false, 'VERIFIED', null, 'seed', null, null, 0, '2026-12-14T09:00:00.000Z', '2026-12-14T09:00:00.000Z', null]),
    JSON.stringify(['w2', 'hapusaku', 'hapusaku', 'h', 'u', 8, ['STANDARD_ID'], 'id', null, null, [], false, false, false, 'VERIFIED', null, 'seed', null, null, 0, '2026-12-14T09:00:00.000Z', '2026-12-14T09:00:00.000Z', null])
  ].join('\n') + '\n';
  await fs.writeFile(snapshotPath, gzipSync(Buffer.from(ndjson, 'utf8')));

  pool.dictChanges.push(
    {
      seq: 9,
      normalized_word: 'lama',
      op: 'upsert',
      payload: {
        id: 'w0', word: 'lama', normalized_word: 'lama', first_letter: 'l', last_letter: 'a', length: 4,
        categories: ['STANDARD_ID'], language: 'id', region: null, meaning: null, aliases: [],
        is_slang: false, is_proper_noun: false, is_offensive: false, status: 'VERIFIED',
        confidence_score: null, source: 'seed', verification_method: null, submitted_by: null, usage_count: 0,
        created_at: '2026-12-14T08:00:00.000Z', updated_at: '2026-12-14T08:00:00.000Z', verified_at: null
      }
    },
    { seq: 11, normalized_word: 'hapusaku', op: 'delete', payload: null },
    {
      seq: 12,
      normalized_word: 'segara',
      op: 'upsert',
      payload: {
        id: 'w3', word: 'segara', normalized_word: 'segara', first_letter: 's', last_letter: 'a', length: 6,
        categories: ['STANDARD_ID'], language: 'id', region: null, meaning: 'laut', aliases: [],
        is_slang: false, is_proper_noun: false, is_offensive: false, status: 'VERIFIED',
        confidence_score: null, source: 'delta', verification_method: null, submitted_by: null, usage_count: 0,
        created_at: '2026-12-14T10:05:00.000Z', updated_at: '2026-12-14T10:05:00.000Z', verified_at: null
      }
    }
  );

  const metrics = [];
  try {
    const db = await createDurableDictionaryDb(local, {
      pool,
      memoryWords: true,
      snapshotPath,
      writeOverlay: false,
      separateUsageTable: true,
      onMetric: (m) => metrics.push(m)
    });
    assert.equal(db.dictionary.has('makan'), true);
    assert.equal(db.dictionary.has('segara'), true);
    assert.equal(db.dictionary.has('hapusaku'), false);
    assert.equal(db.dictionary.has('lama'), false);
    const boot = metrics.find((m) => m.phase === 'dictionary-bootstrap');
    assert.equal(boot.mode, 'snapshot-seq-delta');
    assert.equal(boot.deltaWordRows, 2);
    assert.equal(boot.lastSeq, 12);
    let now = Date.now(), reads = 0;
    t.mock.method(Date, 'now', () => now);
    const originalQuery = pool.query.bind(pool);
    let offline = false;
    pool.query = async (sql, args) => {
      if (sql.includes('FROM public.sambung_kata_dict_changes')) {
        reads++;
        assert.match(sql, /WHERE seq > \$1 ORDER BY seq LIMIT 250/);
        if (offline) throw new Error('offline');
      } else assert.doesNotMatch(sql, /SELECT \* FROM public.sambung_kata_words/);
      return originalQuery(sql, args);
    };
    pool.dictChanges.push({ seq: 13, normalized_word: 'makan', op: 'delete', payload: null });
    const [sync] = await Promise.all([db.syncDictionaryDelta(), db.syncDictionaryDelta()]);
    assert.equal(sync.rows, 1);
    assert.equal(reads, 1);
    assert.equal(db.dictionary.has('makan'), false);
    assert.equal(db.dictionary.has('segara'), true);
    await db.syncDictionaryDelta();
    assert.equal(reads, 1, 'no polling before five minutes');
    now += 300_001;
    offline = true;
    assert.equal((await db.syncDictionaryDelta()).ok, false);
    assert.equal(db.dictionary.has('segara'), true, 'dependency errors leave the playable cache intact');
    assert.equal(db.durableStatus().writable, true);
    await db.closeDurable();
  } finally {
    local.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
