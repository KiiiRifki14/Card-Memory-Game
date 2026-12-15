// Lapisan persistensi opsional PostgreSQL/Supabase untuk Feedback & Turnamen (Fase 2).
// Menghidrasi store in-memory saat startup dan mengirim mutasi secara asinkron agar
// penyimpanan tidak hilang ketika disk ephemeral Render di-restart.

import fs from 'node:fs';

async function openAppStoresPool(connectionString, onMetric) {
  const { Pool } = await import('pg');
  const connectionUrl = new URL(connectionString);
  connectionUrl.searchParams.delete('sslmode');
  const ca = fs.readFileSync(new URL('../certs/supabase-prod-ca-2021.crt', import.meta.url), 'utf8');
  const pool = new Pool({
    connectionString: connectionUrl.toString(),
    ssl: { ca, rejectUnauthorized: true },
    max: 1,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 15_000,
    query_timeout: 20_000
  });
  pool.on('error', () => onMetric({ phase: 'app-stores-pool', status: 'unavailable' }));
  return pool;
}

export async function attachDurableAppStores({
  connectionString = '',
  feedbackStore = null,
  tournamentStore = null,
  pool: suppliedPool = null,
  onMetric = () => {}
} = {}) {
  const conn = String(connectionString || '').trim();
  if (!conn && !suppliedPool) {
    return { enabled: false, flush: async () => {}, close: async () => {} };
  }

  let pool = suppliedPool;
  let ownsPool = false;
  if (!pool) {
    pool = await openAppStoresPool(conn, onMetric);
    ownsPool = true;
  }

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.meja_main_tournaments (
        code text PRIMARY KEY,
        status text NOT NULL,
        version integer NOT NULL DEFAULT 1,
        payload jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE public.meja_main_tournaments ENABLE ROW LEVEL SECURITY;

      CREATE TABLE IF NOT EXISTS public.meja_main_feedback (
        id text PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now(),
        payload jsonb NOT NULL
      );
      ALTER TABLE public.meja_main_feedback ENABLE ROW LEVEL SECURITY;
      CREATE INDEX IF NOT EXISTS idx_meja_main_feedback_created_at
        ON public.meja_main_feedback (created_at DESC)
    `);

    const syncedVersions = new Map();

    if (feedbackStore?.hydrateEntries) {
      const fbRes = await pool.query(
        'SELECT payload FROM public.meja_main_feedback ORDER BY created_at DESC LIMIT 2000'
      );
      const entries = (fbRes.rows || []).map((r) => r.payload).filter(Boolean).reverse();
      feedbackStore.hydrateEntries(entries);
    }

    if (tournamentStore?.hydrateTournaments) {
      const tRes = await pool.query(
        'SELECT payload FROM public.meja_main_tournaments ORDER BY updated_at DESC LIMIT 200'
      );
      const list = (tRes.rows || []).map((r) => r.payload).filter(Boolean);
      for (const t of list) {
        if (t?.code) syncedVersions.set(t.code, `${t.version || 1}:${t.updatedAt || 0}:${t.status || ''}`);
      }
      tournamentStore.hydrateTournaments(list);
    }

    let pending = Promise.resolve();
    function enqueueTask(label, taskFn) {
      pending = pending
        .then(taskFn)
        .catch((error) => {
          onMetric({
            phase: 'app-stores-write',
            target: label,
            status: 'error',
            errorClass: error?.code || error?.name || 'error'
          });
        });
    }

    if (feedbackStore?.setOnPersist) {
      feedbackStore.setOnPersist((event) => {
        if (!event) return;
        if (event.type === 'upsert' && event.entry) {
          const batch = [event.entry];
          enqueueTask('feedback-upsert', () =>
            pool.query(
              `INSERT INTO public.meja_main_feedback (id, created_at, payload)
               SELECT item->>'id',
                      to_timestamp(coalesce((item->>'createdAt')::double precision, 0) / 1000.0),
                      item
               FROM jsonb_array_elements($1::jsonb) AS item
               ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`,
              [JSON.stringify(batch)]
            )
          );
        } else if (event.type === 'upsertMany' && Array.isArray(event.entries) && event.entries.length) {
          const batch = event.entries.slice();
          enqueueTask('feedback-upsert-many', () =>
            pool.query(
              `INSERT INTO public.meja_main_feedback (id, created_at, payload)
               SELECT item->>'id',
                      to_timestamp(coalesce((item->>'createdAt')::double precision, 0) / 1000.0),
                      item
               FROM jsonb_array_elements($1::jsonb) AS item
               ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`,
              [JSON.stringify(batch)]
            )
          );
        } else if (event.type === 'delete' && event.id) {
          const targetId = event.id;
          enqueueTask('feedback-delete', () =>
            pool.query('DELETE FROM public.meja_main_feedback WHERE id = $1', [targetId])
          );
        }
      });
    }

    if (tournamentStore?.setOnPersist) {
      tournamentStore.setOnPersist((event) => {
        if (!event) return;
        if (event.type === 'delete' && event.code) {
          syncedVersions.delete(event.code);
          const targetCode = event.code;
          enqueueTask('tournament-delete', () =>
            pool.query('DELETE FROM public.meja_main_tournaments WHERE code = $1', [targetCode])
          );
          return;
        }
        if (event.type === 'syncAll' && Array.isArray(event.tournaments)) {
          const changed = [];
          for (const t of event.tournaments) {
            if (!t?.code) continue;
            const stamp = `${t.version || 1}:${t.updatedAt || 0}:${t.status || ''}`;
            if (syncedVersions.get(t.code) === stamp) continue;
            syncedVersions.set(t.code, stamp);
            changed.push(t);
          }
          if (!changed.length) return;
          enqueueTask('tournament-upsert', () =>
            pool.query(
              `INSERT INTO public.meja_main_tournaments (code, status, version, payload, updated_at)
               SELECT item->>'code',
                      coalesce(item->>'status', 'open'),
                      coalesce((item->>'version')::integer, 1),
                      item,
                      now()
               FROM jsonb_array_elements($1::jsonb) AS item
               ON CONFLICT (code) DO UPDATE SET
                 status = EXCLUDED.status,
                 version = EXCLUDED.version,
                 payload = EXCLUDED.payload,
                 updated_at = now()`,
              [JSON.stringify(changed)]
            )
          );
        }
      });
    }

    return {
      enabled: true,
      async flush() {
        await pending;
      },
      async close() {
        feedbackStore?.setOnPersist?.(null);
        tournamentStore?.setOnPersist?.(null);
        try {
          await pending;
        } finally {
          if (ownsPool) await pool.end();
        }
      }
    };
  } catch (error) {
    if (ownsPool) await pool.end().catch(() => {});
    throw error;
  }
}
