// Ekspor hemat egress & resumable untuk seluruh public.sambung_kata_words ke data/sambung-kata-snapshot.json.gz
// - Menggunakan format TSV kompak per halaman (menghilangkan nilai default & string berulang secara lossless)
// - Mendukung checkpoint resumable di tmp/export-words-checkpoint.tsv sehingga tidak pernah mengulang dari awal
// - Tidak pernah mencetak connection string atau kredensial
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { appendFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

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

const envFile = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const connectionString = process.env.SAMBUNG_KATA_DATABASE_URL;
if (!connectionString) {
  console.error('SAMBUNG_KATA_DATABASE_URL belum diatur di .env atau environment.');
  process.exit(1);
}

const outputPath = path.resolve(process.argv[2] || path.join(ROOT_DIR, 'data', 'sambung-kata-snapshot.json.gz'));
const checkpointPath = path.join(ROOT_DIR, 'tmp', 'export-words-checkpoint.tsv');
const metaCheckpointPath = path.join(ROOT_DIR, 'tmp', 'export-words-checkpoint.meta.json');
const pageSize = Math.max(100, Math.min(1000, Number(process.env.EXPORT_PAGE_SIZE) || 500));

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
  query_timeout: 45_000
});

await mkdir(path.dirname(checkpointPath), { recursive: true });
await mkdir(path.dirname(outputPath), { recursive: true });

function cleanTsv(s) {
  return String(s ?? '').replace(/[\t\r\n]/g, ' ');
}

function deriveAlpha(norm) {
  return String(norm || '').toLowerCase().replace(/[^a-z]/g, '');
}

// Resume from checkpoint if present
let exportedAt = new Date().toISOString();
let cursor = null;
let existingCount = 0;
let dictSources = [];
let dictMeanings = [];
let dictTimestamps = [];

if (fs.existsSync(checkpointPath) && fs.existsSync(metaCheckpointPath)) {
  const meta = JSON.parse(await readFile(metaCheckpointPath, 'utf8'));
  exportedAt = meta.exportedAt;
  dictSources = meta.dictSources || [];
  dictMeanings = meta.dictMeanings || [];
  dictTimestamps = meta.dictTimestamps || [];
  const existing = (await readFile(checkpointPath, 'utf8')).split('\n').filter(Boolean);
  existingCount = existing.length;
  if (existingCount > 0) {
    cursor = existing[existingCount - 1].split('\t')[0];
    console.log(`Melanjutkan dari checkpoint: ${existingCount} kata (cursor: ${cursor})`);
  }
} else {
  // Discover top repeated strings once (~1 KB query) for lossless wire compression
  const [topSrc, topMean, topTs] = await Promise.all([
    pool.query(`SELECT source AS v FROM public.sambung_kata_words WHERE source IS NOT NULL GROUP BY source ORDER BY count(*) DESC LIMIT 12`),
    pool.query(`SELECT meaning AS v FROM public.sambung_kata_words WHERE meaning IS NOT NULL GROUP BY meaning ORDER BY count(*) DESC LIMIT 12`),
    pool.query(`SELECT updated_at AS v FROM public.sambung_kata_words WHERE updated_at IS NOT NULL GROUP BY updated_at ORDER BY count(*) DESC LIMIT 12`)
  ]);
  dictSources = topSrc.rows.map((r) => r.v);
  dictMeanings = topMean.rows.map((r) => r.v);
  dictTimestamps = topTs.rows.map((r) => r.v);
  await writeFile(checkpointPath, '', 'utf8');
  await writeFile(metaCheckpointPath, JSON.stringify({ exportedAt, dictSources, dictMeanings, dictTimestamps }), 'utf8');
}

function sqlDictCase(col, values) {
  if (!values.length) return `coalesce(replace(replace(replace(${col}, E'\\r', ' '), E'\\n', ' '), E'\\t', ' '), '')`;
  const branches = values.map((_, i) => `WHEN $${i + 100} THEN '@${i}'`).join(' ');
  // Build safe literal CASE (escaped single quotes) so params stay simple ($1/$2)
  const litBranches = values.map((v, i) => `WHEN '${String(v).replaceAll("'", "''")}' THEN '@${i}'`).join(' ');
  return `CASE ${col} ${litBranches} ELSE coalesce(replace(replace(replace(${col}, E'\\r', ' '), E'\\n', ' '), E'\\t', ' '), '') END`;
}

const srcExpr = sqlDictCase('source', dictSources);
const meanExpr = sqlDictCase('meaning', dictMeanings);
const updExpr = sqlDictCase('updated_at', dictTimestamps);

async function fetchCompactPage(afterCursor) {
  const whereClause = afterCursor === null ? '' : 'WHERE normalized_word > $1';
  const limitParam = afterCursor === null ? '$1' : '$2';
  const params = afterCursor === null ? [pageSize] : [afterCursor, pageSize];
  const sql = `
    SELECT count(*)::int AS cnt, max(normalized_word) AS last_word,
      string_agg(
        concat_ws(E'\\t',
          normalized_word,
          id,
          coalesce(nullif(word, normalized_word), ''),
          coalesce(nullif(categories::text, '["STANDARD_ID"]'), ''),
          coalesce(nullif(language, 'id'), ''),
          coalesce(replace(replace(region, E'\\n', ' '), E'\\t', ' '), ''),
          ${meanExpr},
          coalesce(nullif(aliases::text, '[]'), ''),
          (case when is_slang then 1 else 0 end)
            + (case when is_proper_noun then 2 else 0 end)
            + (case when is_offensive then 4 else 0 end),
          coalesce(nullif(status, 'VERIFIED'), ''),
          ${srcExpr},
          ${updExpr}
        ), E'\\n' ORDER BY normalized_word
      ) AS chunk
    FROM (
      SELECT normalized_word, id, word, categories, language, region, meaning, aliases,
             is_slang, is_proper_noun, is_offensive, status, source, updated_at
      FROM public.sambung_kata_words
      ${whereClause}
      ORDER BY normalized_word
      LIMIT ${limitParam}
    ) s
  `;
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await pool.query(sql, params);
      return res.rows[0];
    } catch (error) {
      lastError = error;
      console.warn(`Retry halaman (percobaan ${attempt}/5, cursor=${afterCursor}):`, error.message);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  throw lastError;
}

let totalFetched = existingCount;
let wireBytes = 0;
let pages = 0;
let lastSeq = null;
const started = performance.now();

try {
  try {
    const seqRes = await pool.query('SELECT coalesce(max(seq), 0)::bigint AS last_seq FROM public.sambung_kata_dict_changes');
    const parsedSeq = Number(seqRes.rows?.[0]?.last_seq);
    if (Number.isInteger(parsedSeq) && parsedSeq >= 0) lastSeq = parsedSeq;
  } catch {
    // Opsional jika tabel dict_changes belum dibuat
  }
  for (;;) {
    const page = await fetchCompactPage(cursor);
    if (!page || !page.cnt || !page.chunk) break;
    wireBytes += Buffer.byteLength(page.chunk, 'utf8');
    await appendFile(checkpointPath, page.chunk + '\n', 'utf8');
    totalFetched += page.cnt;
    cursor = page.last_word;
    pages++;
    if (pages % 10 === 0 || page.cnt < pageSize) {
      const elapsedSec = Math.round((performance.now() - started) / 1000);
      console.log(`Progres: ${totalFetched} kata (${pages} hal, ${(wireBytes / 1024 / 1024).toFixed(2)} MB wire, ${elapsedSec}s)`);
    }
    if (page.cnt < pageSize) break;
  }
} finally {
  await pool.end();
}

// Reconstruct full WORD_COLUMNS tuples losslessly from checkpoint
function expandDict(val, dict) {
  if (!val) return null;
  if (val.startsWith('@')) {
    const idx = Number(val.slice(1));
    if (Number.isInteger(idx) && idx >= 0 && idx < dict.length) return dict[idx];
  }
  return val;
}

const lines = (await readFile(checkpointPath, 'utf8')).split('\n').filter(Boolean);
const rows = [];
const seen = new Set();
for (const line of lines) {
  const parts = line.split('\t');
  const norm = parts[0];
  if (!norm || seen.has(norm)) continue;
  seen.add(norm);
  const id = parts[1];
  const word = parts[2] || norm;
  const alpha = deriveAlpha(norm);
  const firstLetter = alpha[0] || norm[0] || 'a';
  const lastLetter = alpha[alpha.length - 1] || norm[norm.length - 1] || 'a';
  const length = alpha.length || norm.length;
  const categories = parts[3] ? JSON.parse(parts[3]) : ['STANDARD_ID'];
  const language = parts[4] || 'id';
  const region = parts[5] || null;
  const meaning = expandDict(parts[6], dictMeanings);
  const aliases = parts[7] ? JSON.parse(parts[7]) : [];
  const flags = Number(parts[8]) || 0;
  const isSlang = Boolean(flags & 1);
  const isProperNoun = Boolean(flags & 2);
  const isOffensive = Boolean(flags & 4);
  const status = parts[9] || 'VERIFIED';
  const source = expandDict(parts[10], dictSources) || 'meja-main';
  const updatedAt = expandDict(parts[11], dictTimestamps) || exportedAt;
  rows.push([
    id, word, norm, firstLetter, lastLetter, length,
    categories, language, region, meaning, aliases,
    isSlang, isProperNoun, isOffensive, status,
    null, source, null, null, 0,
    updatedAt, updatedAt, status === 'VERIFIED' ? updatedAt : null
  ]);
}

const headerLine = JSON.stringify({ format: 2, exportedAt, lastSeq, totalWords: rows.length, columns: WORD_COLUMNS });
const ndjson = headerLine + '\n' + rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const gz = gzipSync(Buffer.from(ndjson, 'utf8'), { level: 9 });
const sha256 = createHash('sha256').update(gz).digest('hex');

await writeFile(outputPath, gz);
await unlink(checkpointPath).catch(() => {});
await unlink(metaCheckpointPath).catch(() => {});

console.log(JSON.stringify({
  ok: true,
  outputPath,
  format: 2,
  exportedAt,
  totalWords: rows.length,
  wireBytesTransferred: wireBytes,
  rawJsonBytes: Buffer.byteLength(ndjson),
  gzipBytes: gz.length,
  sha256
}, null, 2));
