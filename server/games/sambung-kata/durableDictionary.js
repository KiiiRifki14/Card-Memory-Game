// Supabase stores changes to the bundled SQLite dictionary. SQLite remains the
// fast local index used by the game; remote writes are acknowledged before an
// admin request succeeds, and replayed before the server accepts traffic.

import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { createGunzip, gunzipSync } from 'node:zlib';
import { createWordMemoryCache } from './wordMemoryCache.js';
import { classifyDictionaryError } from './dictionaryLifecycle.js';

const bootstraps = new WeakMap();

async function openDictionaryPool(connectionString, onMetric = () => {}) {
  const { Pool } = await import('pg');
  const connectionUrl = new URL(connectionString);
  connectionUrl.searchParams.delete('sslmode');
  const ca = fs.readFileSync(new URL('../../certs/supabase-prod-ca-2021.crt', import.meta.url), 'utf8');
  const pool = new Pool({
    connectionString:connectionUrl.toString(), ssl:{ca,rejectUnauthorized:true},
    max:2, connectionTimeoutMillis:10_000, idleTimeoutMillis:30_000,
    statement_timeout:15_000, query_timeout:20_000
  });
  // Idle-client errors are emitted outside query promises. The next query
  // still fails normally; no credentials are written to logs.
  pool.on('error',()=>onMetric({phase:'dictionary-idle-connection',status:'unavailable'}));
  return pool;
}

export async function probeDurableDictionary(signal) {
  signal?.throwIfAborted();
  const pool = await openDictionaryPool(process.env.SAMBUNG_KATA_DATABASE_URL);
  try {
    await pool.query('SELECT normalized_word FROM public.sambung_kata_words LIMIT 1');
    signal?.throwIfAborted();
  } finally { await pool.end(); }
}

// One bootstrap per workspace, including concurrent callers. A failed attempt
// may be retried; a successful workspace must not be wrapped a second time.
export function createDurableDictionaryDb(localDb, options = {}) {
  if (bootstraps.has(localDb)) return bootstraps.get(localDb);
  const pending = openDurableDictionaryDb(localDb, options).catch(error => {
    bootstraps.delete(localDb);
    throw error;
  });
  bootstraps.set(localDb, pending);
  return pending;
}

const TABLES = Object.freeze({
  word: { sqlite: 'dictionary_words', key: 'normalized_word' },
  dataset: { sqlite: 'dictionary_datasets', key: 'dataset_id' },
  config: { sqlite: 'dictionary_config', key: 'key' },
  stats: { sqlite: 'player_stats', key: 'player_key' },
  audit: { sqlite: 'dictionary_audit_logs', key: 'id' }
});

const MIRRORS = Object.freeze({
  dataset: {
    postgres: 'sambung_kata_datasets', key: 'dataset_id',
    columns: ['dataset_id', 'name', 'source', 'license', 'version', 'entry_count', 'imported_at']
  },
  config: {
    postgres: 'sambung_kata_config', key: 'key', json: ['value_json'],
    columns: ['key', 'value_json', 'updated_at']
  },
  stats: {
    postgres: 'sambung_kata_player_stats', key: 'player_key',
    json: ['categories_json', 'languages_json', 'achievements_json'],
    columns: [
      'player_key', 'display_name', 'total_correct', 'total_wrong', 'highest_streak',
      'total_streak_bonus', 'new_words_found', 'approved_contributions',
      'total_points', 'personal_best', 'games_won', 'games_played',
      'categories_json', 'languages_json', 'achievements_json', 'updated_at'
    ]
  },
  audit: {
    postgres: 'sambung_kata_audit_logs', key: 'id',
    columns: ['id', 'word_id', 'normalized_word', 'action', 'actor', 'prev_status', 'next_status', 'details', 'created_at']
  }
});

function toRemoteMirror(scope, row) {
  const out = { ...row };
  for (const column of MIRRORS[scope].json || []) out[column] = JSON.parse(out[column] || 'null');
  return out;
}

function toLocalMirror(scope, row) {
  const out = { ...row };
  for (const column of MIRRORS[scope].json || []) out[column] = JSON.stringify(out[column]);
  return out;
}

async function upsertMirror(pool, scope, rows) {
  if (!rows.length) return;
  const { postgres, key, columns } = MIRRORS[scope];
  const sql = `INSERT INTO public.${postgres} (${columns.join(', ')})
    SELECT ${columns.join(', ')}
    FROM jsonb_populate_recordset(NULL::public.${postgres}, $1::jsonb)
    ON CONFLICT (${key}) DO UPDATE SET ${columns.filter((column) => column !== key)
      .map((column) => `${column} = EXCLUDED.${column}`).join(', ')}`;
  for (let offset = 0; offset < rows.length; offset += 250) {
    await pool.query(sql, [JSON.stringify(rows.slice(offset, offset + 250).map((row) => toRemoteMirror(scope, row)))]);
  }
}

function normalizedWord(raw) {
  return String(typeof raw === 'string' ? raw : raw?.word || '')
    .normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function makeSqliteUpsert(db, scope, row) {
  const { sqlite, key } = TABLES[scope];
  const allowed = new Set(db.prepare(`PRAGMA table_info(${sqlite})`).all().map((c) => c.name));
  const columns = Object.keys(row).filter((column) => allowed.has(column));
  if (!columns.includes(key)) throw new Error(`Supabase row missing ${key}`);
  const quoted = columns.map((column) => `"${column}"`);
  const assignments = columns.filter((column) => column !== key)
    .map((column) => `"${column}" = excluded."${column}"`);
  return {
    sql: `INSERT INTO ${sqlite} (${quoted.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ON CONFLICT("${key}") DO UPDATE SET ${assignments.join(', ')}`,
    values: columns.map((column) => row[column])
  };
}

function capture(db, scope, key) {
  if (!key) return null;
  const table = TABLES[scope];
  const row = db.prepare(`SELECT * FROM ${table.sqlite} WHERE ${table.key} = ?`).get(key);
  return row ? { scope, recordKey: String(key), payload: { ...row } } : null;
}

function captureAudits(db, since) {
  return db.prepare('SELECT * FROM dictionary_audit_logs WHERE created_at >= ?').all(since)
    .map((row) => ({ scope: 'audit', recordKey: row.id, payload: { ...row } }));
}

const WORD_COLUMNS = [
  'id', 'word', 'normalized_word', 'first_letter', 'last_letter', 'length',
  'categories', 'language', 'region', 'meaning', 'aliases', 'is_slang',
  'is_proper_noun', 'is_offensive', 'status', 'confidence_score', 'source',
  'verification_method', 'submitted_by', 'usage_count', 'created_at',
  'updated_at', 'verified_at'
];

const WORD_UPSERT_SQL = `
  INSERT INTO public.sambung_kata_words (${WORD_COLUMNS.join(', ')})
  SELECT ${WORD_COLUMNS.join(', ')}
  FROM jsonb_populate_recordset(NULL::public.sambung_kata_words, $1::jsonb)
  ON CONFLICT (normalized_word) DO UPDATE SET
    ${WORD_COLUMNS.filter((column) => column !== 'normalized_word')
      .map((column) => `${column} = EXCLUDED.${column}`).join(', ')}
`;

function toRemoteWord(row) {
  return {
    ...row,
    categories: JSON.parse(row.categories || '[]'),
    aliases: JSON.parse(row.aliases || '[]'),
    is_slang: Boolean(row.is_slang),
    is_proper_noun: Boolean(row.is_proper_noun),
    is_offensive: Boolean(row.is_offensive)
  };
}

function toLocalWord(row) {
  return {
    ...row,
    categories: JSON.stringify(row.categories || []),
    aliases: JSON.stringify(row.aliases || []),
    is_slang: Number(Boolean(row.is_slang)),
    is_proper_noun: Number(Boolean(row.is_proper_noun)),
    is_offensive: Number(Boolean(row.is_offensive))
  };
}

async function upsertWords(pool, rows) {
  for (let offset = 0; offset < rows.length; offset += 250) {
    await pool.query(WORD_UPSERT_SQL, [JSON.stringify(rows.slice(offset, offset + 250).map(toRemoteWord))]);
  }
}

async function syncCategories(pool, localDb) {
  const categories = localDb.getAvailableCategories().map((category) => ({
    id: category.id,
    label: category.label
  }));
  await pool.query(`
    INSERT INTO public.sambung_kata_categories (id, label)
    SELECT id, label
    FROM jsonb_populate_recordset(NULL::public.sambung_kata_categories, $1::jsonb)
    ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label
  `, [JSON.stringify(categories)]);
}

async function seedCatalog(pool, localDb, ownsPool) {
  const client = ownsPool ? await pool.connect() : pool;
  try {
    if (ownsPool) await client.query('BEGIN');
    await upsertWords(client, localDb.db.prepare('SELECT * FROM dictionary_words ORDER BY normalized_word').all());
    await syncCategories(client, localDb);
    for (const scope of Object.keys(MIRRORS)) {
      await upsertMirror(client, scope, localDb.db.prepare(`SELECT * FROM ${TABLES[scope].sqlite}`).all());
    }
    if (ownsPool) await client.query('COMMIT');
  } catch (error) {
    if (ownsPool) await client.query('ROLLBACK');
    throw error;
  } finally {
    if (ownsPool) client.release();
  }
}

async function seedMirrors(pool, localDb, ownsPool) {
  const client = ownsPool ? await pool.connect() : pool;
  try {
    if (ownsPool) await client.query('BEGIN');
    for (const scope of Object.keys(MIRRORS)) {
      await upsertMirror(client, scope, localDb.db.prepare(`SELECT * FROM ${TABLES[scope].sqlite}`).all());
    }
    if (ownsPool) await client.query('COMMIT');
  } catch (error) {
    if (ownsPool) await client.query('ROLLBACK');
    throw error;
  } finally {
    if (ownsPool) client.release();
  }
}

async function populateWordCacheFromSnapshot(cache, snapshotPath, { signal, maxRssMiB = 350 } = {}) {
  signal?.throwIfAborted();
  // Peek first bytes to detect gzip and NDJSON (format 2) vs monolithic JSON (format 1)
  const fileStream = fs.createReadStream(snapshotPath);
  const headBuf = await new Promise((resolve, reject) => {
    const fd = fs.openSync(snapshotPath, 'r');
    try {
      const buf = Buffer.alloc(2);
      const n = fs.readSync(fd, buf, 0, 2, 0);
      resolve(buf.subarray(0, n));
    } catch (e) { reject(e); } finally { fs.closeSync(fd); }
  });
  const isGzip = headBuf.length >= 2 && headBuf[0] === 0x1f && headBuf[1] === 0x8b;
  const inputStream = isGzip ? fileStream.pipe(createGunzip()) : fileStream;
  const rl = readline.createInterface({ input: inputStream, crlfDelay: Infinity });

  let firstLine = null;
  let exportedAt = null;
  let cols = null;
  let snapshotWords = 0;
  let isFormat2 = false;
  const legacyChunks = [];

  try {
    for await (const line of rl) {
      if (!line) continue;
      if (firstLine === null) {
        firstLine = line;
        try {
          const header = JSON.parse(line);
          if (header && header.format === 2 && typeof header.exportedAt === 'string' && Array.isArray(header.columns)) {
            isFormat2 = true;
            exportedAt = header.exportedAt;
            cols = header.columns;
            continue;
          }
        } catch { /* Not single-line NDJSON header; fall through to format 1 */ }
      }
      if (!isFormat2) {
        legacyChunks.push(line);
        continue;
      }
      const tuple = JSON.parse(line);
      const row = {};
      for (let c = 0; c < cols.length; c++) row[cols[c]] = tuple[c];
      cache.put(row);
      snapshotWords++;
      if (snapshotWords % 500 === 0) {
        signal?.throwIfAborted();
        if (process.memoryUsage().rss > maxRssMiB * 1048576) {
          throw Object.assign(new Error('Dictionary bootstrap exceeds its memory budget'), { code: 'DICTIONARY_CAPACITY' });
        }
        await yieldTurn();
      }
    }
  } finally {
    rl.close();
    inputStream.destroy();
    fileStream.destroy();
  }

  if (isFormat2) {
    return { exportedAt, snapshotWords };
  }

  // Legacy format 1 (monolithic JSON, kept for backwards compatibility & small test fixtures)
  const parsed = JSON.parse(legacyChunks.join('\n'));
  legacyChunks.length = 0;
  if (!parsed || typeof parsed.exportedAt !== 'string') {
    throw new Error('Format snapshot kamus tidak valid (exportedAt tidak ditemukan).');
  }
  exportedAt = parsed.exportedAt;
  if (Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) {
    cols = parsed.columns;
    for (let i = 0; i < parsed.rows.length; i++) {
      const tuple = parsed.rows[i];
      parsed.rows[i] = null;
      const row = {};
      for (let c = 0; c < cols.length; c++) row[cols[c]] = tuple[c];
      cache.put(row);
      snapshotWords++;
      if ((i + 1) % 500 === 0) {
        signal?.throwIfAborted();
        if (process.memoryUsage().rss > maxRssMiB * 1048576) {
          throw Object.assign(new Error('Dictionary bootstrap exceeds its memory budget'), { code: 'DICTIONARY_CAPACITY' });
        }
        await yieldTurn();
      }
    }
  } else if (Array.isArray(parsed.words)) {
    for (let i = 0; i < parsed.words.length; i++) {
      const w = parsed.words[i];
      parsed.words[i] = null;
      cache.put(w);
      snapshotWords++;
      if ((i + 1) % 500 === 0) {
        signal?.throwIfAborted();
        if (process.memoryUsage().rss > maxRssMiB * 1048576) {
          throw Object.assign(new Error('Dictionary bootstrap exceeds its memory budget'), { code: 'DICTIONARY_CAPACITY' });
        }
        await yieldTurn();
      }
    }
  } else {
    throw new Error('Format snapshot kamus tidak valid (rows/words tidak ditemukan).');
  }
  return { exportedAt, snapshotWords };
}

// Loads a read-only playable dictionary directly from a local compressed snapshot
// with zero PostgreSQL / Supabase dependency. Production writes remain blocked
// because `durable` stays false.
export async function createSnapshotDictionaryDb(localDb, snapshotPath, {
  maxRssMiB = 350,
  signal,
  onMetric = () => {}
} = {}) {
  if (!localDb?.db) throw new Error('SQLite kamus wajib tersedia.');
  const started = performance.now();
  const cpu = process.cpuUsage();
  const cache = await createWordMemoryCache([], localDb);
  const { exportedAt, snapshotWords } = await populateWordCacheFromSnapshot(cache, snapshotPath, { signal, maxRssMiB });
  const used = process.cpuUsage(cpu);
  const memory = process.memoryUsage();
  onMetric({
    phase: 'dictionary-bootstrap',
    mode: 'snapshot-only',
    exportedAt,
    snapshotWords,
    deltaWordRows: 0,
    pages: 0,
    rows: 0,
    jsonBytesEstimate: 0,
    durationMs: Math.round(performance.now() - started),
    cpuMs: Math.round((used.user + used.system) / 1000),
    rssMiB: Math.round(memory.rss / 1048576),
    heapUsedMiB: Math.round(memory.heapUsed / 1048576)
  });
  return new Proxy(localDb, {
    get(target, key) {
      if (key === 'durable') return false;
      if (key === 'snapshotOnly') return true;
      if (key in cache.api) return cache.api[key];
      return Reflect.get(target, key);
    }
  });
}

// A bounded page is decoded and indexed before asking for another page. Avoid
// retaining pg's whole result + a catalogue Map + converted rows simultaneously.
async function loadPagedCatalogue(pool, localDb, {
  pageSize, signal, onMetric, ownsPool, maxRssMiB, bootstrapDeadlineMs,
  baselinePath, baselineMinCheckRows = Math.max(pageSize * 4, 1000),
  snapshotPath = null, disableFullBootstrap = false
}) {
  const started = performance.now();
  const cpu = process.cpuUsage();
  const metrics = {
    phase: 'dictionary-bootstrap', pages: 0, rows: 0, jsonBytesEstimate: 0,
    baselineHits: 0, fullWordRows: 0, baselineBailedOut: false,
    snapshotWords: 0, deltaWordRows: 0, mode: 'paged'
  };
  const cache = await createWordMemoryCache([], localDb);
  let snapshotExportedAt = null;
  if (snapshotPath) {
    try {
      const loaded = await populateWordCacheFromSnapshot(cache, snapshotPath, { signal, maxRssMiB });
      snapshotExportedAt = loaded.exportedAt;
      metrics.snapshotWords = loaded.snapshotWords;
      metrics.mode = 'snapshot-delta';
    } catch (error) {
      if (signal?.aborted || error?.code === 'DICTIONARY_CAPACITY') throw error;
      snapshotExportedAt = null;
      metrics.snapshotWords = 0;
      onMetric({ phase: 'dictionary-snapshot', status: 'miss' });
    }
  }
  if (!snapshotExportedAt && disableFullBootstrap) {
    throw Object.assign(
      new Error('Full dictionary bootstrap is disabled because no valid local snapshot is available'),
      { code: 'DICTIONARY_BOOTSTRAP_DISABLED' }
    );
  }
  let bundled = null;
  let baselineStmt = null;
  function closeBaseline() {
    baselineStmt = null;
    if (bundled) {
      try { bundled.close(); } catch { /* ignore close error */ }
      bundled = null;
    }
  }
  if (!snapshotExportedAt && baselinePath) {
    try {
      bundled = new DatabaseSync(baselinePath, { readOnly: true });
      const hasAny = bundled.prepare('SELECT 1 FROM dictionary_words LIMIT 1').get();
      if (hasAny) {
        baselineStmt = bundled.prepare(
          `SELECT ${WORD_COLUMNS.join(', ')} FROM dictionary_words WHERE (? IS NULL OR normalized_word > ?) ORDER BY normalized_word LIMIT ?`
        );
      } else {
        closeBaseline();
      }
    } catch (error) {
      closeBaseline();
      if (signal?.aborted) throw error;
      onMetric({ phase: 'dictionary-baseline', status: 'miss' });
    }
  }
  function readBaselinePage(cursor) {
    if (!baselineStmt) return null;
    const pageMap = new Map();
    for (const row of baselineStmt.all(cursor, cursor, pageSize)) {
      pageMap.set(row.normalized_word, toRemoteWord(row));
    }
    return pageMap;
  }
  const sqliteStatements = new Map();
  function apply(scope, payload) {
    const { sqlite, key } = TABLES[scope];
    let statement = sqliteStatements.get(scope);
    if (!statement) {
      const columns = localDb.db.prepare(`PRAGMA table_info(${sqlite})`).all().map(c => c.name);
      const assignments = columns.filter(c => c !== key).map(c => `"${c}" = excluded."${c}"`);
      statement = { columns, prepared: localDb.db.prepare(`INSERT INTO ${sqlite} (${columns.map(c => `"${c}"`)}) VALUES (${columns.map(() => '?')}) ON CONFLICT("${key}") DO UPDATE SET ${assignments}`) };
      sqliteStatements.set(scope, statement);
    }
    statement.prepared.run(...statement.columns.map(c => payload[c] ?? null));
  }
  async function query(sql, params, executor = pool) {
    signal?.throwIfAborted();
    if (process.memoryUsage().rss > maxRssMiB*1048576) throw Object.assign(new Error('Dictionary bootstrap exceeds its memory budget'),{code:'DICTIONARY_CAPACITY'});
    if (performance.now()-started > bootstrapDeadlineMs) throw Object.assign(new Error('Dictionary bootstrap exceeds its time budget'),{code:'DICTIONARY_DEADLINE'});
    const result = await executor.query(sql, params);
    signal?.throwIfAborted();
    metrics.pages++;
    metrics.rows += result.rows.length;
    // JSON size is an estimate, not PostgreSQL wire bytes or provider billing.
    metrics.jsonBytesEstimate += Buffer.byteLength(JSON.stringify(result.rows));
    return result.rows;
  }
  async function* pages(table, key, columns) {
    let cursor = null;
    for (;;) {
      const rows = await query(`SELECT ${columns.join(', ')} FROM public.${table} WHERE ($1::text IS NULL OR ${key} > $1) ORDER BY ${key} LIMIT $2`, [cursor, pageSize]);
      if (!rows.length) return;
      const next = String(rows.at(-1)[key]);
      if (next === cursor) throw new Error('Dictionary pagination made no progress');
      yield rows;
      cursor = next;
      await yieldTurn();
      if (rows.length < pageSize) return;
    }
  }
  let wordCount = metrics.snapshotWords;
  let wordCursor = null;
  let reader = null;
  try {
    reader = ownsPool ? await pool.connect() : pool;
    if (ownsPool) await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    if (snapshotExportedAt) {
      // Subtract a 5-second safety overlap so concurrent edits near export time
      // are never missed by the timestamp delta scan.
      const parsedMs = Date.parse(snapshotExportedAt);
      const deltaSince = Number.isFinite(parsedMs)
        ? new Date(Math.max(0, parsedMs - 5000)).toISOString()
        : snapshotExportedAt;
      for (;;) {
        const rows = await query(
          `SELECT ${WORD_COLUMNS.join(', ')} FROM public.sambung_kata_words WHERE updated_at >= $1 AND ($2::text IS NULL OR normalized_word > $2) ORDER BY normalized_word LIMIT $3`,
          [deltaSince, wordCursor, pageSize],
          reader
        );
        if (!rows.length) break;
        const next = rows.at(-1).normalized_word;
        if (next === wordCursor) throw new Error('Dictionary pagination made no progress');
        for (const row of rows) {
          cache.put(row);
          metrics.deltaWordRows++;
          metrics.fullWordRows++;
        }
        wordCount = cache.api.getGrowthStats().totalWords;
        wordCursor = next;
        await yieldTurn();
        if (rows.length < pageSize) break;
      }
    } else {
      for (;;) {
        // Stream one bounded page from readonly SQLite so we never retain two full
        // copies of the catalogue in RAM. The server compares complete typed records
        // (including status/metadata/IDs), not an unreliable updated_at watermark.
        const pageMap = readBaselinePage(wordCursor);
        const useBaselinePage = pageMap !== null && pageMap.size > 0;
        const rows = useBaselinePage
          ? await query(`SELECT w.normalized_word,
            CASE WHEN to_jsonb(w) = to_jsonb(jsonb_populate_record(NULL::public.sambung_kata_words, $3::jsonb -> w.normalized_word))
              THEN NULL ELSE to_jsonb(w) END AS changed_row
            FROM public.sambung_kata_words w WHERE ($1::text IS NULL OR w.normalized_word > $1)
            ORDER BY w.normalized_word LIMIT $2`, [wordCursor, pageSize, JSON.stringify(Object.fromEntries(pageMap))], reader)
          : await query(`SELECT ${WORD_COLUMNS.join(', ')} FROM public.sambung_kata_words WHERE ($1::text IS NULL OR normalized_word > $1) ORDER BY normalized_word LIMIT $2`, [wordCursor, pageSize], reader);
        if (!rows.length) break;
        const next = rows.at(-1).normalized_word;
        if (next === wordCursor) throw new Error('Dictionary pagination made no progress');
        for (const row of rows) {
          if (!useBaselinePage) {
            cache.put(row);
            metrics.fullWordRows++;
          } else if (row.changed_row) {
            cache.put(row.changed_row);
            metrics.fullWordRows++;
          } else {
            const cached = pageMap.get(row.normalized_word);
            if (!cached) throw new Error('Dictionary baseline comparison returned an unknown key');
            cache.put(cached);
            metrics.baselineHits++;
          }
        }
        wordCount += rows.length;
        wordCursor = next;
        // If baseline hit rate is too low (e.g. stale bundled SQLite or collation drift),
        // stop uploading baseline JSON for the remaining pages.
        if (baselineStmt && wordCount >= baselineMinCheckRows && (metrics.baselineHits / wordCount) < 0.25) {
          closeBaseline();
          metrics.baselineBailedOut = true;
          onMetric({ phase: 'dictionary-baseline', status: 'low-hit-fallback', checkedRows: wordCount, baselineHits: metrics.baselineHits });
        }
        await yieldTurn();
        if (rows.length < pageSize) break;
      }
    }
    if (ownsPool) await reader.query('COMMIT');
  } catch (error) {
    if (ownsPool && reader) {
      try { await reader.query('ROLLBACK'); } catch { /* Preserve the original dependency failure. */ }
    }
    throw error;
  } finally {
    closeBaseline();
    if (ownsPool && reader) reader.release();
  }
  let hasMirrorData = false;
  for (const [scope, mirror] of Object.entries(MIRRORS)) {
    // The existing API exposes at most 200 audit entries. History remains in
    // PostgreSQL; a cold start need not download every historical import audit.
    if (scope === 'audit') {
      const rows = await query(`SELECT ${mirror.columns.join(', ')} FROM public.${mirror.postgres} ORDER BY created_at DESC, id DESC LIMIT 200`, []);
      if (rows.length) { hasMirrorData = true; localDb.db.exec(`DELETE FROM ${TABLES[scope].sqlite}`); }
      for (const row of rows) apply(scope, toLocalMirror(scope, row));
      continue;
    }
    let cleared = false;
    for await (const rows of pages(mirror.postgres, mirror.key, mirror.columns)) {
      if (!cleared) { localDb.db.exec(`DELETE FROM ${TABLES[scope].sqlite}`); cleared = true; hasMirrorData = true; }
      for (const row of rows) apply(scope, toLocalMirror(scope, row));
    }
  }
  // Overlay is a compatibility journal, not a second copy to replay on every
  // boot. Read only missing/newer records, using each mirror's real timestamp.
  const checks = [['word', 'sambung_kata_words', 'normalized_word', 'updated_at'],
    ...Object.entries(MIRRORS).map(([scope,m]) => [scope,m.postgres,m.key,scope === 'audit' ? 'created_at' : scope === 'dataset' ? 'imported_at' : 'updated_at'])];
  const needsReplay = checks.map(([scope,table,key,stamp]) => `(o.scope = '${scope}' AND NOT EXISTS (SELECT 1 FROM public.${table} m WHERE m.${key} = o.record_key AND m.${stamp}::timestamptz >= (o.payload->>'${stamp}')::timestamptz))`).join(' OR ');
  let scopeCursor = '', keyCursor = '';
  for (;;) {
    const rows = await query(`SELECT scope, record_key, payload FROM public.sambung_kata_overlay o WHERE (o.scope, o.record_key) > ($1::text, $2::text) AND (${needsReplay}) ORDER BY scope, record_key LIMIT $3`, [scopeCursor,keyCursor,pageSize]);
    if (!rows.length) break;
    const next = rows.at(-1);
    if (next.scope === scopeCursor && next.record_key === keyCursor) throw new Error('Dictionary overlay pagination made no progress');
    const wordsToSync = [], mirrorsToSync = Object.fromEntries(Object.keys(MIRRORS).map(s => [s,[]]));
    for (const { scope, payload } of rows) {
      if (!TABLES[scope] || !payload) continue;
      if (scope === 'word') {
        const old = cache.api.getWord(payload.normalized_word);
        if (old && new Date(old.updatedAt).getTime() >= new Date(payload.updated_at).getTime()) continue;
        cache.put(payload); wordsToSync.push(payload);
      } else {
        apply(scope,payload); mirrorsToSync[scope].push(payload);
      }
    }
    await upsertWords(pool,wordsToSync);
    for (const scope of Object.keys(MIRRORS)) await upsertMirror(pool,scope,mirrorsToSync[scope]);
    scopeCursor = next.scope; keyCursor = next.record_key;
    await yieldTurn();
    if (rows.length < pageSize) break;
  }
  if (!wordCount) {
    // Preserve bootstrap semantics for a new, empty remote catalogue.
    await seedCatalog(pool, localDb, ownsPool);
    for (const row of localDb.db.prepare('SELECT * FROM dictionary_words').iterate()) cache.put(row);
  } else {
    await syncCategories(pool,localDb);
    if (!hasMirrorData) await seedMirrors(pool,localDb,ownsPool);
  }
  const used = process.cpuUsage(cpu), memory = process.memoryUsage();
  onMetric({ ...metrics, durationMs: Math.round(performance.now()-started), cpuMs: Math.round((used.user+used.system)/1000), rssMiB: Math.round(memory.rss/1048576), heapUsedMiB: Math.round(memory.heapUsed/1048576) });
  return cache;
}

async function openDurableDictionaryDb(localDb, {
  connectionString = process.env.SAMBUNG_KATA_DATABASE_URL,
  pool: suppliedPool = null,
  memoryWords = false,
  pageSize = 250,
  maxRssMiB = 350,
  bootstrapDeadlineMs = 300_000,
  baselinePath = null,
  baselineMinCheckRows = undefined,
  snapshotPath = null,
  disableFullBootstrap = false,
  pauseUsageWrites = false,
  signal,
  onMetric = () => {}
} = {}) {
  if (!localDb?.db) throw new Error('SQLite kamus wajib tersedia.');
  if (!connectionString && !suppliedPool) throw new Error('SAMBUNG_KATA_DATABASE_URL belum diatur.');
  signal?.throwIfAborted();

  let pool = suppliedPool;
  let ownsPool = false;
  let wordCache = null;
  if (!pool) {
    pool = await openDictionaryPool(connectionString,onMetric);
    ownsPool = true;
  }

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.sambung_kata_overlay (
        scope text NOT NULL,
        record_key text NOT NULL,
        payload jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (scope, record_key)
      )
    `);
    await pool.query('ALTER TABLE public.sambung_kata_overlay ENABLE ROW LEVEL SECURITY');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.sambung_kata_words (
        id text NOT NULL UNIQUE,
        word text NOT NULL,
        normalized_word text PRIMARY KEY,
        first_letter text NOT NULL,
        last_letter text NOT NULL,
        length integer NOT NULL,
        categories jsonb NOT NULL DEFAULT '["STANDARD_ID"]'::jsonb,
        language text NOT NULL DEFAULT 'id',
        region text,
        meaning text,
        aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
        is_slang boolean NOT NULL DEFAULT false,
        is_proper_noun boolean NOT NULL DEFAULT false,
        is_offensive boolean NOT NULL DEFAULT false,
        status text NOT NULL DEFAULT 'VERIFIED',
        confidence_score double precision,
        source text NOT NULL,
        verification_method text,
        submitted_by text,
        usage_count integer NOT NULL DEFAULT 0,
        created_at text NOT NULL,
        updated_at text NOT NULL,
        verified_at text
      )
    `);
    await pool.query('ALTER TABLE public.sambung_kata_words ENABLE ROW LEVEL SECURITY');
    try {
      await pool.query('CREATE INDEX IF NOT EXISTS idx_sambung_kata_words_updated_at ON public.sambung_kata_words (updated_at)');
    } catch { /* Non-fatal if role lacks index permission or mock pool ignores DDL */ }
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.sambung_kata_categories (
        id text PRIMARY KEY,
        label text NOT NULL
      )
    `);
    await pool.query('ALTER TABLE public.sambung_kata_categories ENABLE ROW LEVEL SECURITY');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.sambung_kata_datasets (
        dataset_id text PRIMARY KEY, name text NOT NULL, source text NOT NULL,
        license text NOT NULL, version text NOT NULL,
        entry_count integer NOT NULL DEFAULT 0, imported_at text NOT NULL
      );
      CREATE TABLE IF NOT EXISTS public.sambung_kata_config (
        key text PRIMARY KEY, value_json jsonb NOT NULL, updated_at text NOT NULL
      );
      CREATE TABLE IF NOT EXISTS public.sambung_kata_player_stats (
        player_key text PRIMARY KEY, display_name text NOT NULL,
        total_correct integer NOT NULL DEFAULT 0, total_wrong integer NOT NULL DEFAULT 0,
        highest_streak integer NOT NULL DEFAULT 0, total_streak_bonus integer NOT NULL DEFAULT 0,
        new_words_found integer NOT NULL DEFAULT 0, approved_contributions integer NOT NULL DEFAULT 0,
        total_points integer NOT NULL DEFAULT 0, personal_best integer NOT NULL DEFAULT 0,
        games_won integer NOT NULL DEFAULT 0, games_played integer NOT NULL DEFAULT 0,
        categories_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        languages_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        achievements_json jsonb NOT NULL DEFAULT '[]'::jsonb,
        updated_at text NOT NULL
      );
      CREATE TABLE IF NOT EXISTS public.sambung_kata_audit_logs (
        id text PRIMARY KEY, word_id text, normalized_word text,
        action text NOT NULL, actor text NOT NULL, prev_status text,
        next_status text, details text, created_at text NOT NULL
      )
    `);
    for (const { postgres } of Object.values(MIRRORS)) {
      await pool.query(`ALTER TABLE public.${postgres} ENABLE ROW LEVEL SECURITY`);
    }

    if (memoryWords) {
      wordCache = await loadPagedCatalogue(pool, localDb, {
        pageSize: Math.max(1, Math.min(1000, Number(pageSize) || 250)),
        signal, onMetric, ownsPool, maxRssMiB, bootstrapDeadlineMs,
        baselinePath, baselineMinCheckRows, snapshotPath, disableFullBootstrap
      });
    } else {
    const { rows: remoteWords } = await pool.query('SELECT * FROM public.sambung_kata_words ORDER BY normalized_word');
    const { rows } = await pool.query(memoryWords
      ? `SELECT scope, record_key, payload FROM public.sambung_kata_overlay o
         WHERE scope <> 'word' OR NOT EXISTS (
           SELECT 1 FROM public.sambung_kata_words w
           WHERE w.normalized_word = o.record_key
           AND w.updated_at::timestamptz >= (o.payload->>'updated_at')::timestamptz
         ) ORDER BY scope, record_key`
      : 'SELECT scope, record_key, payload FROM public.sambung_kata_overlay ORDER BY scope, record_key');
    const remoteMirrors = {};
    for (const [scope, mirror] of Object.entries(MIRRORS)) {
      remoteMirrors[scope] = (await pool.query(`SELECT * FROM public.${mirror.postgres}`)).rows;
    }
    const hasMirrorData = Object.values(remoteMirrors).some((items) => items.length > 0);
    const remoteByWord = new Map(remoteWords.map((word) => [word.normalized_word, word]));
    const legacyWordsToSync = [];
    const legacyMirrorsToSync = Object.fromEntries(Object.keys(MIRRORS).map((scope) => [scope, []]));
    const remoteMirrorMaps = Object.fromEntries(Object.entries(MIRRORS).map(([scope, mirror]) => [
      scope,
      new Map(remoteMirrors[scope].map((item) => [String(item[mirror.key]), item]))
    ]));

    localDb.db.exec('BEGIN IMMEDIATE');
    try {
      if (remoteWords.length && !memoryWords) {
        localDb.db.exec('DELETE FROM dictionary_word_categories; DELETE FROM dictionary_words');
        for (const remoteWord of remoteWords) {
          const payload = toLocalWord(remoteWord);
          const statement = makeSqliteUpsert(localDb.db, 'word', payload);
          localDb.db.prepare(statement.sql).run(...statement.values);
          for (const category of remoteWord.categories || []) {
            localDb.db.prepare('INSERT OR IGNORE INTO dictionary_word_categories (word_id, category) VALUES (?, ?)').run(remoteWord.id, category);
          }
        }
      }
      if (hasMirrorData) {
        for (const scope of Object.keys(MIRRORS)) {
          localDb.db.exec(`DELETE FROM ${TABLES[scope].sqlite}`);
          for (const remoteRow of remoteMirrors[scope]) {
            const statement = makeSqliteUpsert(localDb.db, scope, toLocalMirror(scope, remoteRow));
            localDb.db.prepare(statement.sql).run(...statement.values);
          }
        }
      }
      for (const { scope, payload } of rows) {
        if (!TABLES[scope] || !payload || typeof payload !== 'object') continue;
        if (scope === 'word' && memoryWords) {
          const previous = remoteByWord.get(payload.normalized_word);
          if (!previous || new Date(payload.updated_at).getTime() > new Date(previous.updated_at).getTime()) {
            remoteByWord.set(payload.normalized_word, toRemoteWord(payload));
            legacyWordsToSync.push(payload);
          }
          continue;
        }
        if (scope === 'word' && remoteWords.length) {
          const remoteWord = remoteByWord.get(payload.normalized_word);
          if (remoteWord && String(remoteWord.updated_at) >= String(payload.updated_at || '')) continue;
          legacyWordsToSync.push(payload);
        }
        if (MIRRORS[scope] && hasMirrorData) {
          const remoteRow = remoteMirrorMaps[scope].get(String(payload[MIRRORS[scope].key]));
          const timestamp = scope === 'dataset' ? 'imported_at' : scope === 'audit' ? 'created_at' : 'updated_at';
          if (remoteRow && String(remoteRow[timestamp]) >= String(payload[timestamp] || '')) continue;
          legacyMirrorsToSync[scope].push(payload);
        }
        if (scope === 'word') {
          const previous = localDb.db.prepare('SELECT id FROM dictionary_words WHERE normalized_word = ?').get(payload.normalized_word);
          if (previous) localDb.db.prepare('DELETE FROM dictionary_word_categories WHERE word_id = ?').run(previous.id);
        }
        const statement = makeSqliteUpsert(localDb.db, scope, payload);
        localDb.db.prepare(statement.sql).run(...statement.values);
        if (scope === 'word') {
          for (const category of JSON.parse(payload.categories || '[]')) {
            localDb.db.prepare('INSERT OR IGNORE INTO dictionary_word_categories (word_id, category) VALUES (?, ?)').run(payload.id, category);
          }
        }
      }
      localDb.db.exec('COMMIT');
    } catch (error) {
      localDb.db.exec('ROLLBACK');
      throw error;
    }
    localDb.rebuildHotDictionary();
    if (!remoteWords.length) {
      await seedCatalog(pool, localDb, ownsPool);
    } else {
      if (legacyWordsToSync.length) await upsertWords(pool, legacyWordsToSync);
      await syncCategories(pool, localDb);
      if (!hasMirrorData) {
        await seedMirrors(pool, localDb, ownsPool);
      } else {
        for (const scope of Object.keys(MIRRORS)) {
          await upsertMirror(pool, scope, legacyMirrorsToSync[scope]);
        }
      }
    }
    }
  } catch (error) {
    if (ownsPool) await pool.end();
    throw error;
  }

  let pending = Promise.resolve();
  let failure = null;
  let recovering = null;
  const outstanding = new Map();
  const dirtyUsage = new Set();

  function ensureWritable() {
    if (failure) throw Object.assign(new Error(`Sinkronisasi Supabase gagal: ${failure.message}`), { code:'DICTIONARY_UNAVAILABLE' });
    if (outstanding.size >= 5000) throw Object.assign(new Error('Antrean penyimpanan kamus penuh.'), {code:'DICTIONARY_UNAVAILABLE'});
  }

  function enqueue(records) {
    const unique = [...new Map(records.filter(Boolean).map((record) => [`${record.scope}\0${record.recordKey}`, record])).values()];
    if (!unique.length) return;
    for (const record of unique) outstanding.set(`${record.scope}\0${record.recordKey}`,record);
    if (failure) return; // Recovery drains the retained records; do not chain onto a rejected promise.
    pending = pending.then(() => writeRecords(unique)).catch((error) => {
      failure = error;
      throw error;
    });
    pending.catch(() => {}); // Room callbacks cannot await; surface failure on the next write/flush.
  }

  async function writeRecords(unique) {
      const words = unique.filter((record) => record.scope === 'word').map((record) => record.payload);
      if (words.length) await upsertWords(pool, words);
      for (const scope of Object.keys(MIRRORS)) {
        await upsertMirror(pool, scope, unique.filter((record) => record.scope === scope).map((record) => record.payload));
      }
      await pool.query(`
        INSERT INTO public.sambung_kata_overlay (scope, record_key, payload, updated_at)
        SELECT item->>'scope', item->>'recordKey', item->'payload', now()
        FROM jsonb_array_elements($1::jsonb) AS item
        ON CONFLICT (scope, record_key)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()
      `, [JSON.stringify(unique)]);
      if (unique.some((record) => record.scope === 'config' && record.recordKey === 'availableCategories')) {
        await syncCategories(pool, localDb);
      }
      for (const record of unique) {
        const key = `${record.scope}\0${record.recordKey}`;
        if (outstanding.get(key) === record) outstanding.delete(key);
      }
  }

  function withAudit(action) {
    ensureWritable();
    const startedAt = new Date().toISOString();
    const { result, records } = action();
    for (const record of records) if (record?.scope === 'word') wordCache?.put(record.payload);
    if (records.some(record=>record?.scope === 'config')) wordCache?.invalidateSnapshot();
    enqueue([...records, ...captureAudits(localDb.db, startedAt)]);
    return result;
  }

  const overrides = {
    durableStatus() {
      return { writable:!failure, errorClass:failure ? classifyDictionaryError(failure) : null, pendingRecords:outstanding.size };
    },
    durableRecover() {
      if (recovering) return recovering;
      if (!failure) return Promise.resolve();
      // These are absolute-value UPSERTs with stable IDs, so replay does not
      // increment counters or create a second audit row. No blind write retry.
      recovering = pending.catch(()=>{}).then(async()=>{
        while (outstanding.size) {
          await writeRecords([...outstanding.values()].slice(0,250));
          await yieldTurn();
        }
      }).then(()=>{
        failure = null; pending = Promise.resolve();
      }).catch(error=>{ failure=error; throw error; }).finally(()=>{recovering=null;});
      return recovering;
    },
    incrementUsage(word) {
      wordCache?.hydrate(word);
      localDb.incrementUsage(word);
      if (wordCache) wordCache.put(capture(localDb.db, 'word', String(word).trim().toLowerCase())?.payload);
      if (pauseUsageWrites) return;
      const key = String(word || '').trim().toLowerCase();
      if (key) dirtyUsage.add(key);
    },
    batchImportEntries(entries, meta, actor) {
      for (const entry of entries) wordCache?.hydrate(normalizedWord(entry));
      return withAudit(() => {
        const result = localDb.batchImportEntries(entries, meta, actor);
        const records = entries.map((entry) => capture(localDb.db, 'word', normalizedWord(entry)));
        if (meta?.datasetId) records.push(capture(localDb.db, 'dataset', meta.datasetId));
        return { result, records };
      });
    },
    addWordAdmin(entry, actor) {
      wordCache?.hydrate(normalizedWord(entry));
      return withAudit(() => {
        const result = localDb.addWordAdmin(entry, actor);
        return { result, records: result.ok ? [capture(localDb.db, 'word', result.entry.normalizedWord)] : [] };
      });
    },
    updateWordAdmin(id, patch, actor) {
      wordCache?.hydrate(id);
      return withAudit(() => {
        const result = localDb.updateWordAdmin(id, patch, actor);
        return { result, records: result.ok ? [capture(localDb.db, 'word', result.entry.normalizedWord)] : [] };
      });
    },
    bulkModerate(ids, status, actor) {
      for (const id of ids) wordCache?.hydrate(id);
      return withAudit(() => {
        const result = localDb.bulkModerate(ids, status, actor);
        const records = ids.map((id) => {
          const word = localDb.getWordById(id) || localDb.getWord(id);
          return word ? capture(localDb.db, 'word', word.normalizedWord) : null;
        });
        return { result, records };
      });
    },
    registerDiscoveredWordAtomic(entry, actor) {
      wordCache?.hydrate(normalizedWord(entry));
      return withAudit(() => {
        const result = localDb.registerDiscoveredWordAtomic(entry, actor);
        return { result, records: result.ok ? [capture(localDb.db, 'word', result.entry.normalizedWord)] : [] };
      });
    },
    setConfig(key, value, actor) {
      return withAudit(() => {
        const result = localDb.setConfig(key, value, actor);
        return { result, records: [capture(localDb.db, 'config', key)] };
      });
    },
    registerCategories(categories, actor) {
      return withAudit(() => {
        const result = localDb.registerCategories(categories, actor);
        return { result, records: [capture(localDb.db, 'config', 'availableCategories')] };
      });
    },
    recordMatchStats(key, displayName, summary) {
      ensureWritable();
      const result = localDb.recordMatchStats(key, displayName, summary);
      if (result) {
        const usage = [...dirtyUsage].map((word) => capture(localDb.db, 'word', word));
        dirtyUsage.clear();
        enqueue([capture(localDb.db, 'stats', result.playerKey), ...usage]);
      }
      return result;
    },
    async durableFlush() {
      if (dirtyUsage.size) {
        const usage = [...dirtyUsage].map((word) => capture(localDb.db, 'word', word));
        dirtyUsage.clear();
        enqueue(usage);
      }
      try { await pending; } catch(error) { throw Object.assign(new Error(error.message, {cause:error}), {code:'DICTIONARY_UNAVAILABLE'}); }
      ensureWritable();
    },
    async closeDurable() {
      try { await overrides.durableFlush(); }
      finally { if (ownsPool) await pool.end(); }
    }
  };

  return new Proxy(localDb, {
    get(target, key) {
      if (key === 'durable') return true;
      if (wordCache && key in wordCache.api) return wordCache.api[key];
      return key in overrides ? overrides[key] : Reflect.get(target, key);
    }
  });
}
