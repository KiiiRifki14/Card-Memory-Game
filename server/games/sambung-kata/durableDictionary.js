// Supabase stores changes to the bundled SQLite dictionary. SQLite remains the
// fast local index used by the game; remote writes are acknowledged before an
// admin request succeeds, and replayed before the server accepts traffic.

import fs from 'node:fs';

const TABLES = Object.freeze({
  word: { sqlite: 'dictionary_words', key: 'normalized_word' },
  dataset: { sqlite: 'dictionary_datasets', key: 'dataset_id' },
  config: { sqlite: 'dictionary_config', key: 'key' },
  stats: { sqlite: 'player_stats', key: 'player_key' },
  audit: { sqlite: 'dictionary_audit_logs', key: 'id' }
});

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

export async function createDurableDictionaryDb(localDb, {
  connectionString = process.env.SAMBUNG_KATA_DATABASE_URL,
  pool: suppliedPool = null
} = {}) {
  if (!localDb?.db) throw new Error('SQLite kamus wajib tersedia.');
  if (!connectionString && !suppliedPool) throw new Error('SAMBUNG_KATA_DATABASE_URL belum diatur.');

  let pool = suppliedPool;
  let ownsPool = false;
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
    const { rows } = await pool.query('SELECT scope, record_key, payload FROM public.sambung_kata_overlay ORDER BY scope, record_key');

    localDb.db.exec('BEGIN IMMEDIATE');
    try {
      for (const { scope, payload } of rows) {
        if (!TABLES[scope] || !payload || typeof payload !== 'object') continue;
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
  } catch (error) {
    if (ownsPool) await pool.end();
    throw error;
  }

  let pending = Promise.resolve();
  let failure = null;

  function ensureWritable() {
    if (failure) throw new Error(`Sinkronisasi Supabase gagal: ${failure.message}`);
  }

  function enqueue(records) {
    const unique = [...new Map(records.filter(Boolean).map((record) => [`${record.scope}\0${record.recordKey}`, record])).values()];
    if (!unique.length) return;
    pending = pending.then(async () => {
      await pool.query(`
        INSERT INTO public.sambung_kata_overlay (scope, record_key, payload, updated_at)
        SELECT item->>'scope', item->>'recordKey', item->'payload', now()
        FROM jsonb_array_elements($1::jsonb) AS item
        ON CONFLICT (scope, record_key)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()
      `, [JSON.stringify(unique)]);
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
    enqueue([...records, ...captureAudits(localDb.db, startedAt)]);
    return result;
  }

  const overrides = {
    batchImportEntries(entries, meta, actor) {
      return withAudit(() => {
        const result = localDb.batchImportEntries(entries, meta, actor);
        const records = entries.map((entry) => capture(localDb.db, 'word', normalizedWord(entry)));
        if (meta?.datasetId) records.push(capture(localDb.db, 'dataset', meta.datasetId));
        return { result, records };
      });
    },
    addWordAdmin(entry, actor) {
      return withAudit(() => {
        const result = localDb.addWordAdmin(entry, actor);
        return { result, records: result.ok ? [capture(localDb.db, 'word', result.entry.normalizedWord)] : [] };
      });
    },
    updateWordAdmin(id, patch, actor) {
      return withAudit(() => {
        const result = localDb.updateWordAdmin(id, patch, actor);
        return { result, records: result.ok ? [capture(localDb.db, 'word', result.entry.normalizedWord)] : [] };
      });
    },
    bulkModerate(ids, status, actor) {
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
      if (result) enqueue([capture(localDb.db, 'stats', result.playerKey)]);
      return result;
    },
    async durableFlush() {
      await pending;
      ensureWritable();
    },
    async closeDurable() {
      await pending;
      if (ownsPool) await pool.end();
    }
  };

  return new Proxy(localDb, {
    get(target, key) {
      if (key === 'durable') return true;
      return key in overrides ? overrides[key] : Reflect.get(target, key);
    }
  });
}
