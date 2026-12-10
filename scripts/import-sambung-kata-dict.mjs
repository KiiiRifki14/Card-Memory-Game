import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';

const db = createSambungKataDictionaryDb({ autoBootstrap: false });
const bootstrap = db.bootstrapDatasets();
const stats = db.getGrowthStats();

console.log('=== Sambung Kata Dictionary Import Complete ===');
console.log('Datasets imported:', JSON.stringify(bootstrap.datasets, null, 2));
console.log('Total unique words in DB:', stats.totalWords);
console.log('Verified in memory:', stats.verifiedInMemory);
console.log('By Status:', JSON.stringify(stats.byStatus));
console.log('By Language:', JSON.stringify(stats.byLanguage));
console.log('By Category:', JSON.stringify(stats.byCategory));
db.close();
