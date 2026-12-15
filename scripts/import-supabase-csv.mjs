// Impor file CSV berformat 23-kolom Supabase ke public.sambung_kata_words secara aman
// - Default: ON CONFLICT (normalized_word) DO NOTHING agar tidak pernah menimpa kata VERIFIED yang sudah ada
// - Gunakan --overwrite jika memang ingin memperbarui kata yang sudah ada
// - Tidak pernah mencetak connection string atau kredensial

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function parseBool(v) {
  if (typeof v === 'boolean') return v;
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 't' || s === 'yes';
}

function parseJsonArray(v, fallback) {
  const s = String(v ?? '').trim();
  if (!s) return fallback;
  const parsed = JSON.parse(s);
  return Array.isArray(parsed) ? parsed : fallback;
}

function rowObjectToPg(obj) {
  const norm = String(obj.normalized_word || obj.word || '').trim().toLowerCase();
  if (!norm) return null;
  const alpha = norm.replace(/[^a-z]/g, '');
  const nowIso = new Date().toISOString();
  const createdAt = obj.created_at?.trim() || nowIso;
  const updatedAt = obj.updated_at?.trim() || nowIso;
  const status = (obj.status?.trim() || 'PENDING').toUpperCase();
  return {
    id: obj.id?.trim() || `w_${norm}`,
    word: obj.word?.trim() || norm,
    normalized_word: norm,
    first_letter: obj.first_letter?.trim() || alpha[0] || norm[0] || 'a',
    last_letter: obj.last_letter?.trim() || alpha[alpha.length - 1] || norm[norm.length - 1] || 'a',
    length: Number(obj.length) || alpha.length || norm.length,
    categories: parseJsonArray(obj.categories, ['STANDARD_ID']),
    language: obj.language?.trim() || 'id',
    region: obj.region?.trim() || null,
    meaning: obj.meaning?.trim() || null,
    aliases: parseJsonArray(obj.aliases, []),
    is_slang: parseBool(obj.is_slang),
    is_proper_noun: parseBool(obj.is_proper_noun),
    is_offensive: parseBool(obj.is_offensive),
    status,
    confidence_score: obj.confidence_score?.trim() ? Number(obj.confidence_score) : null,
    source: obj.source?.trim() || 'csv-import',
    verification_method: obj.verification_method?.trim() || null,
    submitted_by: obj.submitted_by?.trim() || null,
    usage_count: Number(obj.usage_count) || 0,
    created_at: createdAt,
    updated_at: updatedAt,
    verified_at: obj.verified_at?.trim() || (status === 'VERIFIED' ? updatedAt : null)
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const overwrite = argv.includes('--overwrite');
  const csvArg = argv.find((a) => !a.startsWith('--'));
  if (!csvArg) {
    console.error('Pemakaian: node scripts/import-supabase-csv.mjs <path-file.csv> [--overwrite]');
    process.exit(1);
  }
  const csvPath = path.resolve(csvArg);
  if (!fs.existsSync(csvPath)) {
    console.error(`File CSV tidak ditemukan: ${csvPath}`);
    process.exit(1);
  }

  const envFile = path.join(ROOT_DIR, '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }
  const connectionString = (process.env.TARGET_DATABASE_URL || process.env.SAMBUNG_KATA_DATABASE_URL || '').trim();
  if (!connectionString) {
    console.error('SAMBUNG_KATA_DATABASE_URL / TARGET_DATABASE_URL belum diatur.');
    process.exit(1);
  }

  const rawText = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '');
  const matrix = parseCsvText(rawText);
  if (matrix.length < 2) {
    console.error('File CSV kosong atau tidak memiliki data.');
    process.exit(1);
  }
  const headers = matrix[0].map((h) => h.trim());
  const records = [];
  const seen = new Set();
  for (let i = 1; i < matrix.length; i++) {
    const obj = {};
    for (let c = 0; c < headers.length; c++) obj[headers[c]] = matrix[i][c] ?? '';
    const pgRow = rowObjectToPg(obj);
    if (!pgRow || seen.has(pgRow.normalized_word)) continue;
    seen.add(pgRow.normalized_word);
    records.push(pgRow);
  }

  const { Pool } = await import('pg');
  const connectionUrl = new URL(connectionString);
  connectionUrl.searchParams.delete('sslmode');
  const ca = fs.readFileSync(path.join(ROOT_DIR, 'server', 'certs', 'supabase-prod-ca-2021.crt'), 'utf8');
  const pool = new Pool({
    connectionString: connectionUrl.toString(),
    ssl: { ca, rejectUnauthorized: true },
    max: 2,
    connectionTimeoutMillis: 15_000,
    query_timeout: 45_000
  });

  const conflictClause = overwrite
    ? `ON CONFLICT (normalized_word) DO UPDATE SET ${WORD_COLUMNS.filter((c) => c !== 'normalized_word').map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`
    : `ON CONFLICT (normalized_word) DO NOTHING`;

  const sql = `
    INSERT INTO public.sambung_kata_words (${WORD_COLUMNS.join(', ')})
    SELECT ${WORD_COLUMNS.join(', ')}
    FROM jsonb_populate_recordset(NULL::public.sambung_kata_words, $1::jsonb)
    ${conflictClause}
    RETURNING normalized_word
  `;

  let inserted = 0;
  try {
    for (let offset = 0; offset < records.length; offset += 250) {
      const batch = records.slice(offset, offset + 250);
      const res = await pool.query(sql, [JSON.stringify(batch)]);
      inserted += res.rowCount || res.rows.length;
    }
    const counts = await pool.query(`
      SELECT
        count(*)::bigint AS total_words,
        count(*) FILTER (WHERE status = 'PENDING')::bigint AS pending_words,
        (SELECT count(*)::bigint FROM public.sambung_kata_dict_changes) AS dict_changes
      FROM public.sambung_kata_words
    `);
    console.log(JSON.stringify({
      ok: true,
      file: csvPath,
      mode: overwrite ? 'overwrite' : 'skip-existing',
      parsedUniqueWords: records.length,
      insertedOrUpdated: inserted,
      skippedDuplicates: records.length - inserted,
      databaseSummary: counts.rows[0]
    }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Import CSV gagal:', err.message);
  process.exit(1);
});
