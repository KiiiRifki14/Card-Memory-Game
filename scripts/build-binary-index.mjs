// Builder indeks biner kompak (SKBI v1) untuk Fase 2:
// Membaca snapshot Format 2 NDJSON-gzip (atau Format 1) dan menghasilkan:
//   - data/core.bin.gz
//   - data/manifest.json

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createGunzip, gzipSync } from 'node:zlib';
import { AVAILABLE_CATEGORIES } from '../public/games/sambung-kata/dictionary.js';
import { encodeBinaryIndex } from '../public/games/sambung-kata/binaryIndex.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const inputPath = path.resolve(process.argv[2] || path.join(ROOT_DIR, 'data', 'sambung-kata-snapshot.json.gz'));
const outDir = path.resolve(process.argv[3] || path.join(ROOT_DIR, 'data'));
const coreFilename = 'core.bin.gz';
const corePath = path.join(outDir, coreFilename);
const manifestPath = path.join(outDir, 'manifest.json');

if (!fs.existsSync(inputPath)) {
  console.error(`File snapshot tidak ditemukan: ${inputPath}`);
  process.exit(1);
}

const head = Buffer.alloc(2);
const fd = fs.openSync(inputPath, 'r');
try {
  fs.readSync(fd, head, 0, 2, 0);
} finally {
  fs.closeSync(fd);
}
const isGzip = head[0] === 0x1f && head[1] === 0x8b;
const fileStream = fs.createReadStream(inputPath);
const inputStream = isGzip ? fileStream.pipe(createGunzip()) : fileStream;
const rl = readline.createInterface({ input: inputStream, crlfDelay: Infinity });

let firstLine = null;
let isFormat2 = false;
let exportedAt = new Date().toISOString();
let lastSeq = null;
let cols = [];
const entries = [];
const legacyChunks = [];

try {
  for await (const line of rl) {
    if (!line) continue;
    if (firstLine === null) {
      firstLine = line;
      try {
        const header = JSON.parse(line);
        if (header && header.format === 2 && Array.isArray(header.columns)) {
          isFormat2 = true;
          exportedAt = header.exportedAt || exportedAt;
          lastSeq = Number.isInteger(Number(header.lastSeq)) ? Number(header.lastSeq) : null;
          cols = header.columns;
          continue;
        }
      } catch { /* legacy Format 1 */ }
    }
    if (!isFormat2) {
      legacyChunks.push(line);
      continue;
    }
    const tuple = JSON.parse(line);
    const row = {};
    for (let i = 0; i < cols.length; i++) row[cols[i]] = tuple[i];
    if (String(row.status || 'VERIFIED').toUpperCase() === 'VERIFIED' && !row.is_offensive) {
      entries.push(row);
    }
  }
} finally {
  rl.close();
  inputStream.destroy();
  fileStream.destroy();
}

if (!isFormat2) {
  const parsed = JSON.parse(legacyChunks.join('\n'));
  legacyChunks.length = 0;
  exportedAt = parsed.exportedAt || exportedAt;
  lastSeq = Number.isInteger(Number(parsed.lastSeq)) ? Number(parsed.lastSeq) : null;
  const rows = Array.isArray(parsed.rows)
    ? parsed.rows.map((tuple) => Object.fromEntries(parsed.columns.map((col, idx) => [col, tuple[idx]])))
    : (parsed.words || []);
  for (const row of rows) {
    if (String(row.status || 'VERIFIED').toUpperCase() === 'VERIFIED' && !row.is_offensive && !row.isOffensive) {
      entries.push(row);
    }
  }
}

const started = performance.now();
const rawBinary = encodeBinaryIndex(entries, {
  categories: AVAILABLE_CATEGORIES,
  exportedAt,
  lastSeq
});
const encodedCount = new DataView(rawBinary.buffer, rawBinary.byteOffset, rawBinary.byteLength).getUint32(8, true);
const gzBinary = gzipSync(Buffer.from(rawBinary), { level: 9 });
const sha256 = createHash('sha256').update(gzBinary).digest('hex');

await writeFile(corePath, gzBinary);
const manifest = {
  format: 1,
  exportedAt,
  lastSeq,
  count: encodedCount,
  core: coreFilename,
  sha256,
  rawBytes: rawBinary.byteLength,
  gzipBytes: gzBinary.length
};
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  ok: true,
  durationMs: Math.round(performance.now() - started),
  corePath,
  manifestPath,
  ...manifest
}, null, 2));
