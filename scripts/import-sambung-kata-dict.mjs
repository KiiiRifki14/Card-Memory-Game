import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SNAPSHOT_OUT_PATH = path.resolve(__dirname, '../public/games/sambung-kata/dictionary-snapshot.json');

const db = createSambungKataDictionaryDb({ autoBootstrap: false });
const bootstrap = db.bootstrapDatasets();
const stats = db.getGrowthStats();

// Build a clean deterministic snapshot directly from canonical words.txt + seeds/*.json
const memDb = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
memDb.bootstrapDatasets();
const snapshotPayload = memDb.getSnapshotPayload();
fs.writeFileSync(SNAPSHOT_OUT_PATH, JSON.stringify(snapshotPayload), 'utf8');
memDb.close();

console.log('=== Sambung Kata Dictionary Import Complete ===');
console.log('Datasets imported:', JSON.stringify(bootstrap.datasets, null, 2));
console.log('Total unique words in DB:', stats.totalWords);
console.log('Verified in memory:', stats.verifiedInMemory);
console.log('Snapshot written:', SNAPSHOT_OUT_PATH, `(${snapshotPayload.entries.length} entries)`);
console.log('By Status:', JSON.stringify(stats.byStatus));
console.log('By Language:', JSON.stringify(stats.byLanguage));
console.log('By Category:', JSON.stringify(stats.byCategory));
db.close();
