// Read-only preflight. Never prints credentials or provider error messages.
import fs from 'node:fs';
import { Pool } from 'pg';

const root = new URL('../', import.meta.url);
if (fs.existsSync(new URL('.env', root))) process.loadEnvFile(new URL('.env', root));
let pool;
try {
  const raw = process.env.SAMBUNG_KATA_DATABASE_URL || '';
  if (!raw || raw.includes('[YOUR-DATABASE-PASSWORD]')) {
    throw Object.assign(new Error(), { code: 'DATABASE_PASSWORD_NOT_CONFIGURED' });
  }
  const url = new URL(raw);
  url.searchParams.delete('sslmode');
  pool = new Pool({
    connectionString: url.toString(), max: 1,
    ssl: { ca: fs.readFileSync(new URL('server/certs/supabase-prod-ca-2021.crt', root), 'utf8'), rejectUnauthorized: true },
    connectionTimeoutMillis: 10000, statement_timeout: 10000, query_timeout: 12000
  });
  pool.on('error', () => {});
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const tables = ['sambung_kata_words', 'sambung_kata_categories', 'sambung_kata_datasets',
      'sambung_kata_config', 'sambung_kata_player_stats', 'sambung_kata_audit_logs',
      'sambung_kata_word_usage', 'sambung_kata_usage_batches', 'sambung_kata_dict_changes',
      'meja_main_tournaments', 'meja_main_feedback'];
    const result = await client.query(`SELECT name, to_regclass('public.' || name) IS NOT NULL AS present
      FROM unnest($1::text[]) AS name`, [tables]);
    const missing = result.rows.filter(r => !r.present).map(r => r.name);
    let hasWords = false;
    if (!missing.includes('sambung_kata_words')) {
      const words = await client.query('SELECT EXISTS (SELECT 1 FROM public.sambung_kata_words LIMIT 1) AS populated');
      hasWords = words.rows[0].populated;
    }
    await client.query('ROLLBACK');
    console.log(JSON.stringify({ connected: true, readOnly: true, missingTables: missing, hasWords }, null, 2));
    if (missing.length || !hasWords) process.exitCode = 1;
  } finally { client.release(); }
} catch (error) {
  console.error(JSON.stringify({ connected: false, errorClass: error.code || error.name }));
  process.exitCode = 1;
} finally { await pool?.end(); }
