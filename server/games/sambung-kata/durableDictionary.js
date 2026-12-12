// Supabase stores changes to the bundled SQLite dictionary. SQLite remains the
// fast local index used by the game; remote writes are acknowledged before an
// admin request succeeds, and replayed before the server accepts traffic.

import fs from 'node:fs';
import { createWordMemoryCache } from './wordMemoryCache.js';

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

export async function createDurableDictionaryDb(localDb, {
  connectionString = process.env.SAMBUNG_KATA_DATABASE_URL,
  pool: suppliedPool = null,
  memoryWords = false
} = {}) {
  if (!localDb?.db) throw new Error('SQLite kamus wajib tersedia.');
  if (!connectionString && !suppliedPool) throw new Error('SAMBUNG_KATA_DATABASE_URL belum diatur.');

  let pool = suppliedPool;
  let ownsPool = false;
  let wordCache = null;
  if (!pool) {
    const { Pool } = await import('pg');
    const connectionUrl = new URL(connectionString);
    connectionUrl.searchParams.delete('sslmode');
    const ca = fs.readFileSync(new URL('../../certs/supabase-prod-ca-2021.crt', import.meta.url), 'utf8');
    pool = new Pool({
      connectionString: connectionUrl.toString(),
      ssl: { ca, rejectUnauthorized: true },
      max: 2,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000
    });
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
    if (memoryWords && remoteWords.length) {
      wordCache = await createWordMemoryCache([...remoteByWord.values()], localDb);
    }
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
  } catch (error) {
    if (ownsPool) await pool.end();
    throw error;
  }

  let pending = Promise.resolve();
  let failure = null;
  const dirtyUsage = new Set();

  function ensureWritable() {
    if (failure) throw new Error(`Sinkronisasi Supabase gagal: ${failure.message}`);
  }

  function enqueue(records) {
    const unique = [...new Map(records.filter(Boolean).map((record) => [`${record.scope}\0${record.recordKey}`, record])).values()];
    if (!unique.length) return;
    pending = pending.then(async () => {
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
    }).catch((error) => {
      failure = error;
      throw error;
    });
    pending.catch(() => {}); // Room callbacks cannot await; surface failure on the next write/flush.
  }

  function withAudit(action) {
    ensureWritable();
    const startedAt = new Date().toISOString();
    const { result, records } = action();
    for (const record of records) if (record?.scope === 'word') wordCache?.put(record.payload);
    enqueue([...records, ...captureAudits(localDb.db, startedAt)]);
    return result;
  }

  const overrides = {
    incrementUsage(word) {
      wordCache?.hydrate(word);
      localDb.incrementUsage(word);
      if (wordCache) wordCache.put(capture(localDb.db, 'word', String(word).trim().toLowerCase())?.payload);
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
      await pending;
      ensureWritable();
    },
    async closeDurable() {
      await overrides.durableFlush();
      if (ownsPool) await pool.end();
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
