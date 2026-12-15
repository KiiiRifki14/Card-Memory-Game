// Skrip restore bersih untuk akun Supabase baru (tanpa tabel warisan sambung_kata_overlay)
// - Membaca backup Format 2 NDJSON-gzip + metadata categories/config/player_stats
// - Memasang skema Phase 2: word_usage + usage_batches, dict_changes + trigger, meja_main_tournaments & meja_main_feedback
// - Trigger dict_changes dipasang SETELAH bulk insert agar seed awal tidak membanjiri log delta
// - Tidak pernah mencetak connection string atau kredensial ke terminal

import fs from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGunzip, gunzipSync } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const WORD_COLUMNS = [
  'id', 'word', 'normalized_word', 'first_letter', 'last_letter', 'length',
  'categories', 'language', 'region', 'meaning', 'aliases', 'is_slang',
  'is_proper_noun', 'is_offensive', 'status', 'confidence_score', 'source',
  'verification_method', 'submitted_by', 'usage_count', 'created_at',
  'updated_at', 'verified_at'
];

const DEFAULT_WORDS_CANDIDATES = [
  path.join(ROOT_DIR, 'tmp', 'backup-2026-12-14', 'meja-main-words-121111-2026-12-14.json.gz'),
  path.join(ROOT_DIR, 'data', 'sambung-kata-snapshot.json.gz')
];
const DEFAULT_META_PATH = path.join(ROOT_DIR, 'tmp', 'backup-2026-12-14', 'meja-main-meta-2026-12-14.json.gz');

function parseArgs(argv) {
  const args = {
    dryRun: false,
    allowDefaultEnv: false,
    wordsPath: null,
    metaPath: null,
    url: null,
    batchSize: 500
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dry-run') args.dryRun = true;
    else if (token === '--allow-default-env') args.allowDefaultEnv = true;
    else if (token === '--words' && argv[i + 1]) args.wordsPath = path.resolve(argv[++i]);
    else if (token === '--meta' && argv[i + 1]) args.metaPath = path.resolve(argv[++i]);
    else if (token === '--url' && argv[i + 1]) args.url = argv[++i];
    else if (token === '--batch-size' && argv[i + 1]) {
      args.batchSize = Math.max(50, Math.min(1000, Number(argv[++i]) || 500));
    }
  }
  if (!args.wordsPath) {
    args.wordsPath = DEFAULT_WORDS_CANDIDATES.find((candidate) => fs.existsSync(candidate)) || DEFAULT_WORDS_CANDIDATES[0];
  }
  if (!args.metaPath && fs.existsSync(DEFAULT_META_PATH)) {
    args.metaPath = DEFAULT_META_PATH;
  }
  return args;
}

function loadEnvSafely() {
  const envFile = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envFile) || typeof process.loadEnvFile !== 'function') return;
  const previousDefault = process.env.SAMBUNG_KATA_DATABASE_URL;
  process.loadEnvFile(envFile);
  return previousDefault;
}

function resolveTargetConnectionString(args) {
  const preEnvDefault = process.env.SAMBUNG_KATA_DATABASE_URL || '';
  const targetFromEnv = process.env.TARGET_DATABASE_URL || '';
  loadEnvSafely();

  if (args.url) return args.url.trim();
  if (process.env.TARGET_DATABASE_URL) return process.env.TARGET_DATABASE_URL.trim();
  if (targetFromEnv) return targetFromEnv.trim();

  const defaultDbUrl = process.env.SAMBUNG_KATA_DATABASE_URL || preEnvDefault;
  if (args.allowDefaultEnv && defaultDbUrl) {
    return defaultDbUrl.trim();
  }
  if (defaultDbUrl) {
    throw new Error(
      'Demi keamanan, skrip menolak memakai SAMBUNG_KATA_DATABASE_URL dari .env secara default. ' +
      'Atur TARGET_DATABASE_URL=<url-supabase-baru> atau --url <url>, atau tambahkan --allow-default-env jika memang sengaja.'
    );
  }
  throw new Error('TARGET_DATABASE_URL atau --url belum diberikan.');
}

function toPgWordRow(raw) {
  const categories = Array.isArray(raw.categories)
    ? raw.categories
    : typeof raw.categories === 'string'
      ? JSON.parse(raw.categories || '["STANDARD_ID"]')
      : ['STANDARD_ID'];
  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases
    : typeof raw.aliases === 'string'
      ? JSON.parse(raw.aliases || '[]')
      : [];
  const norm = String(raw.normalized_word || raw.word || '').trim().toLowerCase();
  const alpha = norm.replace(/[^a-z]/g, '');
  const nowIso = new Date().toISOString();
  const createdAt = raw.created_at || nowIso;
  const updatedAt = raw.updated_at || createdAt;
  return {
    id: String(raw.id || `w_${norm}`),
    word: String(raw.word || norm),
    normalized_word: norm,
    first_letter: String(raw.first_letter || alpha[0] || norm[0] || 'a'),
    last_letter: String(raw.last_letter || alpha[alpha.length - 1] || norm[norm.length - 1] || 'a'),
    length: Number(raw.length) || alpha.length || norm.length,
    categories,
    language: String(raw.language || 'id'),
    region: raw.region || null,
    meaning: raw.meaning || null,
    aliases,
    is_slang: Boolean(raw.is_slang),
    is_proper_noun: Boolean(raw.is_proper_noun),
    is_offensive: Boolean(raw.is_offensive),
    status: String(raw.status || 'VERIFIED'),
    confidence_score: raw.confidence_score ?? null,
    source: String(raw.source || 'meja-main'),
    verification_method: raw.verification_method || null,
    submitted_by: raw.submitted_by || null,
    usage_count: Number(raw.usage_count) || 0,
    created_at: createdAt,
    updated_at: updatedAt,
    verified_at: raw.verified_at ?? (String(raw.status || 'VERIFIED') === 'VERIFIED' ? updatedAt : null)
  };
}

async function streamBackupWords(filePath, { batchSize, onBatch }) {
  const head = Buffer.alloc(2);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, head, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  const isGzip = head[0] === 0x1f && head[1] === 0x8b;
  const fileStream = fs.createReadStream(filePath);
  const inputStream = isGzip ? fileStream.pipe(createGunzip()) : fileStream;
  const rl = readline.createInterface({ input: inputStream, crlfDelay: Infinity });

  let firstLine = null;
  let format = 1;
  let exportedAt = null;
  let cols = WORD_COLUMNS;
  let totalWords = 0;
  let batch = [];
  const legacyChunks = [];

  try {
    for await (const line of rl) {
      if (!line) continue;
      if (firstLine === null) {
        firstLine = line;
        try {
          const header = JSON.parse(line);
          if (header && header.format === 2 && Array.isArray(header.columns)) {
            format = 2;
            exportedAt = header.exportedAt || null;
            cols = header.columns;
            continue;
          }
        } catch {
          // Format 1 multi-line JSON
        }
      }
      if (format !== 2) {
        legacyChunks.push(line);
        continue;
      }
      const tuple = JSON.parse(line);
      const raw = {};
      for (let i = 0; i < cols.length; i++) raw[cols[i]] = tuple[i];
      batch.push(toPgWordRow(raw));
      totalWords++;
      if (batch.length >= batchSize) {
        await onBatch(batch, totalWords);
        batch = [];
      }
    }

    if (format === 2) {
      if (batch.length) await onBatch(batch, totalWords);
      return { format, exportedAt, totalWords };
    }

    const parsed = JSON.parse(legacyChunks.join('\n'));
    legacyChunks.length = 0;
    exportedAt = parsed?.exportedAt || null;
    const list = Array.isArray(parsed?.rows)
      ? parsed.rows.map((tuple) => {
          const raw = {};
          const columns = parsed.columns || WORD_COLUMNS;
          for (let i = 0; i < columns.length; i++) raw[columns[i]] = tuple[i];
          return raw;
        })
      : Array.isArray(parsed?.words)
        ? parsed.words
        : [];
    for (const raw of list) {
      batch.push(toPgWordRow(raw));
      totalWords++;
      if (batch.length >= batchSize) {
        await onBatch(batch, totalWords);
        batch = [];
      }
    }
    if (batch.length) await onBatch(batch, totalWords);
    return { format: 1, exportedAt, totalWords };
  } finally {
    rl.close();
    inputStream.destroy();
    fileStream.destroy();
  }
}

function readMetaBackup(metaPath) {
  if (!metaPath || !fs.existsSync(metaPath)) return null;
  const rawBuf = fs.readFileSync(metaPath);
  const isGzip = rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b;
  const jsonText = (isGzip ? gunzipSync(rawBuf) : rawBuf).toString('utf8');
  return JSON.parse(jsonText);
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_words (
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
  )`,
  `ALTER TABLE public.sambung_kata_words ENABLE ROW LEVEL SECURITY`,
  `CREATE INDEX IF NOT EXISTS idx_sambung_kata_words_updated_at ON public.sambung_kata_words (updated_at)`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_categories (
    id text PRIMARY KEY,
    label text NOT NULL
  )`,
  `ALTER TABLE public.sambung_kata_categories ENABLE ROW LEVEL SECURITY`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_datasets (
    dataset_id text PRIMARY KEY,
    name text NOT NULL,
    source text NOT NULL,
    license text NOT NULL,
    version text NOT NULL,
    entry_count integer NOT NULL DEFAULT 0,
    imported_at text NOT NULL
  )`,
  `ALTER TABLE public.sambung_kata_datasets ENABLE ROW LEVEL SECURITY`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_config (
    key text PRIMARY KEY,
    value_json jsonb NOT NULL,
    updated_at text NOT NULL
  )`,
  `ALTER TABLE public.sambung_kata_config ENABLE ROW LEVEL SECURITY`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_player_stats (
    player_key text PRIMARY KEY,
    display_name text NOT NULL,
    total_correct integer NOT NULL DEFAULT 0,
    total_wrong integer NOT NULL DEFAULT 0,
    highest_streak integer NOT NULL DEFAULT 0,
    total_streak_bonus integer NOT NULL DEFAULT 0,
    new_words_found integer NOT NULL DEFAULT 0,
    approved_contributions integer NOT NULL DEFAULT 0,
    total_points integer NOT NULL DEFAULT 0,
    personal_best integer NOT NULL DEFAULT 0,
    games_won integer NOT NULL DEFAULT 0,
    games_played integer NOT NULL DEFAULT 0,
    categories_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    languages_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    achievements_json jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_at text NOT NULL
  )`,
  `ALTER TABLE public.sambung_kata_player_stats ENABLE ROW LEVEL SECURITY`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_audit_logs (
    id text PRIMARY KEY,
    word_id text,
    normalized_word text,
    action text NOT NULL,
    actor text NOT NULL,
    prev_status text,
    next_status text,
    details text,
    created_at text NOT NULL
  )`,
  `ALTER TABLE public.sambung_kata_audit_logs ENABLE ROW LEVEL SECURITY`,
  `CREATE INDEX IF NOT EXISTS idx_sambung_kata_audit_logs_created_at ON public.sambung_kata_audit_logs (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_word_usage (
    normalized_word text PRIMARY KEY,
    usage_count bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE public.sambung_kata_word_usage ENABLE ROW LEVEL SECURITY`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_usage_batches (
    batch_id text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE public.sambung_kata_usage_batches ENABLE ROW LEVEL SECURITY`,
  `CREATE OR REPLACE FUNCTION public.apply_sambung_kata_usage_batch(p_batch_id text, p_deltas jsonb)
   RETURNS integer
   LANGUAGE plpgsql
   AS $$
   DECLARE
     inserted_count integer := 0;
   BEGIN
     INSERT INTO public.sambung_kata_usage_batches (batch_id)
     VALUES (p_batch_id)
     ON CONFLICT (batch_id) DO NOTHING;
     IF NOT FOUND THEN
       RETURN 0;
     END IF;
     INSERT INTO public.sambung_kata_word_usage (normalized_word, usage_count, updated_at)
     SELECT item->>'normalized_word', GREATEST(1, coalesce((item->>'delta')::bigint, 1)), now()
     FROM jsonb_array_elements(coalesce(p_deltas, '[]'::jsonb)) AS item
     WHERE coalesce(item->>'normalized_word', '') <> ''
     ON CONFLICT (normalized_word) DO UPDATE SET
       usage_count = public.sambung_kata_word_usage.usage_count + EXCLUDED.usage_count,
       updated_at = now();
     GET DIAGNOSTICS inserted_count = ROW_COUNT;
     RETURN inserted_count;
   END;
   $$`,
  `CREATE TABLE IF NOT EXISTS public.sambung_kata_dict_changes (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    normalized_word text NOT NULL,
    op text NOT NULL CHECK (op IN ('upsert', 'delete')),
    payload jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE public.sambung_kata_dict_changes ENABLE ROW LEVEL SECURITY`,
  `CREATE OR REPLACE FUNCTION public.log_sambung_kata_dict_change()
   RETURNS trigger
   LANGUAGE plpgsql
   AS $$
   BEGIN
     -- Urutan commit sejajar dengan seq agar delta tidak terlewat
     PERFORM pg_advisory_xact_lock(742001);
     INSERT INTO public.sambung_kata_dict_changes (normalized_word, op, payload)
     VALUES (
       coalesce(NEW.normalized_word, OLD.normalized_word),
       CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END,
       CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
     );
     RETURN NULL;
   END;
   $$`,
  `CREATE TABLE IF NOT EXISTS public.meja_main_tournaments (
    code text PRIMARY KEY,
    status text NOT NULL,
    version integer NOT NULL DEFAULT 1,
    payload jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE public.meja_main_tournaments ENABLE ROW LEVEL SECURITY`,
  `CREATE TABLE IF NOT EXISTS public.meja_main_feedback (
    id text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    payload jsonb NOT NULL
  )`,
  `ALTER TABLE public.meja_main_feedback ENABLE ROW LEVEL SECURITY`,
  `CREATE INDEX IF NOT EXISTS idx_meja_main_feedback_created_at ON public.meja_main_feedback (created_at DESC)`
];

const WORD_UPSERT_SQL = `
  INSERT INTO public.sambung_kata_words (${WORD_COLUMNS.join(', ')})
  SELECT ${WORD_COLUMNS.join(', ')}
  FROM jsonb_populate_recordset(NULL::public.sambung_kata_words, $1::jsonb)
  ON CONFLICT (normalized_word) DO UPDATE SET
    ${WORD_COLUMNS.filter((column) => column !== 'normalized_word')
      .map((column) => `${column} = EXCLUDED.${column}`).join(', ')}
`;

async function queryWithRetry(pool, sql, params, label = 'query') {
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      return await pool.query(sql, params);
    } catch (error) {
      lastError = error;
      console.warn(`Retry ${label} (${attempt}/5):`, error.message);
      await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  throw lastError;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.wordsPath)) {
    console.error(`File backup kata tidak ditemukan: ${args.wordsPath}`);
    process.exit(1);
  }

  const meta = readMetaBackup(args.metaPath);

  if (args.dryRun) {
    const wordStats = await streamBackupWords(args.wordsPath, {
      batchSize: args.batchSize,
      onBatch: async () => {}
    });
    console.log(JSON.stringify({
      ok: true,
      dryRun: true,
      wordsFile: args.wordsPath,
      metaFile: args.metaPath || null,
      wordsSummary: wordStats,
      metaSummary: meta
        ? {
            exportedAt: meta.exportedAt || null,
            categories: Array.isArray(meta.categories) ? meta.categories.length : 0,
            config: Array.isArray(meta.config) ? meta.config.length : 0,
            player_stats: Array.isArray(meta.player_stats) ? meta.player_stats.length : 0
          }
        : null,
      schemaTables: [
        'public.sambung_kata_words',
        'public.sambung_kata_categories',
        'public.sambung_kata_datasets',
        'public.sambung_kata_config',
        'public.sambung_kata_player_stats',
        'public.sambung_kata_audit_logs',
        'public.sambung_kata_word_usage',
        'public.sambung_kata_usage_batches',
        'public.sambung_kata_dict_changes',
        'public.meja_main_tournaments',
        'public.meja_main_feedback'
      ],
      excludedLegacyTables: ['public.sambung_kata_overlay']
    }, null, 2));
    return;
  }

  const connectionString = resolveTargetConnectionString(args);
  const { Pool } = await import('pg');
  const connectionUrl = new URL(connectionString);
  connectionUrl.searchParams.delete('sslmode');
  const ca = fs.readFileSync(path.join(ROOT_DIR, 'server', 'certs', 'supabase-prod-ca-2021.crt'), 'utf8');
  const pool = new Pool({
    connectionString: connectionUrl.toString(),
    ssl: { ca, rejectUnauthorized: true },
    max: 2,
    connectionTimeoutMillis: 20_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 60_000
  });

  const started = performance.now();
  try {
    console.log('Memasang skema Phase 2 di Supabase target...');
    for (const stmt of SCHEMA_STATEMENTS) {
      await queryWithRetry(pool, stmt, [], 'ddl');
    }

    // Matikan trigger sebelum bulk insert agar 121K baris tidak membanjiri dict_changes
    await queryWithRetry(pool, 'DROP TRIGGER IF EXISTS trg_sambung_kata_dict_change ON public.sambung_kata_words', [], 'drop-trigger');

    let batchesSent = 0;
    const wordStats = await streamBackupWords(args.wordsPath, {
      batchSize: args.batchSize,
      onBatch: async (batch, totalSoFar) => {
        await queryWithRetry(pool, WORD_UPSERT_SQL, [JSON.stringify(batch)], `words-batch-${batchesSent + 1}`);
        batchesSent++;
        if (batchesSent % 20 === 0) {
          const sec = Math.round((performance.now() - started) / 1000);
          console.log(`Restore kata: ${totalSoFar} baris (${batchesSent} batch, ${sec}s)`);
        }
      }
    });
    console.log(`Restore kata selesai: ${wordStats.totalWords} kata dalam ${batchesSent} batch.`);

    if (meta) {
      if (Array.isArray(meta.categories) && meta.categories.length) {
        await queryWithRetry(
          pool,
          `INSERT INTO public.sambung_kata_categories (id, label)
           SELECT id, label FROM jsonb_populate_recordset(NULL::public.sambung_kata_categories, $1::jsonb)
           ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label`,
          [JSON.stringify(meta.categories)],
          'restore-categories'
        );
      }
      if (Array.isArray(meta.config) && meta.config.length) {
        await queryWithRetry(
          pool,
          `INSERT INTO public.sambung_kata_config (key, value_json, updated_at)
           SELECT key, value_json, updated_at FROM jsonb_populate_recordset(NULL::public.sambung_kata_config, $1::jsonb)
           ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = EXCLUDED.updated_at`,
          [JSON.stringify(meta.config)],
          'restore-config'
        );
      }
      if (Array.isArray(meta.player_stats) && meta.player_stats.length) {
        await queryWithRetry(
          pool,
          `INSERT INTO public.sambung_kata_player_stats (
             player_key, display_name, total_correct, total_wrong, highest_streak,
             total_streak_bonus, new_words_found, approved_contributions, total_points,
             personal_best, games_won, games_played, categories_json, languages_json,
             achievements_json, updated_at
           )
           SELECT
             player_key, display_name, total_correct, total_wrong, highest_streak,
             total_streak_bonus, new_words_found, approved_contributions, total_points,
             personal_best, games_won, games_played, categories_json, languages_json,
             achievements_json, updated_at
           FROM jsonb_populate_recordset(NULL::public.sambung_kata_player_stats, $1::jsonb)
           ON CONFLICT (player_key) DO UPDATE SET
             display_name = EXCLUDED.display_name,
             total_correct = EXCLUDED.total_correct,
             total_wrong = EXCLUDED.total_wrong,
             highest_streak = EXCLUDED.highest_streak,
             total_streak_bonus = EXCLUDED.total_streak_bonus,
             new_words_found = EXCLUDED.new_words_found,
             approved_contributions = EXCLUDED.approved_contributions,
             total_points = EXCLUDED.total_points,
             personal_best = EXCLUDED.personal_best,
             games_won = EXCLUDED.games_won,
             games_played = EXCLUDED.games_played,
             categories_json = EXCLUDED.categories_json,
             languages_json = EXCLUDED.languages_json,
             achievements_json = EXCLUDED.achievements_json,
             updated_at = EXCLUDED.updated_at`,
          [JSON.stringify(meta.player_stats)],
          'restore-player-stats'
        );
      }
    }

    // Aktifkan trigger dict_changes setelah semua kata selesai direstore
    await queryWithRetry(
      pool,
      `CREATE TRIGGER trg_sambung_kata_dict_change
       AFTER INSERT OR UPDATE OR DELETE ON public.sambung_kata_words
       FOR EACH ROW EXECUTE FUNCTION public.log_sambung_kata_dict_change()`,
      [],
      'create-trigger'
    );

    const summary = await pool.query(`
      SELECT
        (SELECT count(*)::bigint FROM public.sambung_kata_words) AS words,
        (SELECT count(*)::bigint FROM public.sambung_kata_categories) AS categories,
        (SELECT count(*)::bigint FROM public.sambung_kata_config) AS config,
        (SELECT count(*)::bigint FROM public.sambung_kata_player_stats) AS player_stats,
        (SELECT count(*)::bigint FROM public.sambung_kata_dict_changes) AS dict_changes,
        (SELECT count(*)::bigint FROM public.sambung_kata_word_usage) AS word_usage
    `);
    const sizes = await pool.query(`
      SELECT relname AS table_name,
             pg_size_pretty(pg_total_relation_size(relid)) AS total_size
      FROM pg_catalog.pg_statio_user_tables
      ORDER BY pg_total_relation_size(relid) DESC
    `);
    console.log(JSON.stringify({
      ok: true,
      durationSeconds: Math.round((performance.now() - started) / 1000),
      counts: summary.rows[0],
      tableSizes: sizes.rows
    }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Restore gagal:', error.message);
  process.exit(1);
});
