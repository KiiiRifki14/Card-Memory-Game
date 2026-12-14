// Local synthetic fixture only. Never opens a production connection.
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { createDurableDictionaryDb } from '../server/games/sambung-kata/durableDictionary.js';

const count = Number(process.argv[2]) || 50000;
const local = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
let queries = 0, bytes = 0, peak = 0, maxTick = 0;
let last = performance.now();
const histogram = monitorEventLoopDelay({ resolution: 10 });
histogram.enable();
const timer = setInterval(() => {
  maxTick = Math.max(maxTick, performance.now() - last); last = performance.now();
  peak = Math.max(peak, process.memoryUsage().rss);
}, 10);
function word(i) {
  const key = `kata${i.toString(26).replace(/[0-9]/g, c => String.fromCharCode(97 + Number(c))).padStart(6, 'a')}`;
  return { id: `word-${i}`, word: key, normalized_word: key, first_letter: 'k', last_letter: key.at(-1), length: key.length,
    categories: ['STANDARD_ID'], language: 'id', aliases: [], status: 'VERIFIED', source: 'fixture',
    meaning: 'Arti kata untuk fixture lokal saja.', usage_count: 0, created_at: '2026-12-12T00:00:00Z', updated_at: '2026-12-12T00:00:00Z' };
}
// Alphabetic keys are monotonic in this fixture; use a simple fixed-width base26.
function row(i) {
  const w = word(i); let n = i; let key = '';
  for (let j=0; j<6; j++) { key = String.fromCharCode(97 + n % 26) + key; n = Math.floor(n / 26); }
  w.word = w.normalized_word = `kata${key}`; w.last_letter = key.at(-1); return w;
}
const pool = { async query(sql, params = []) {
  queries++;
  let rows = [];
  if (/FROM public\.sambung_kata_words(?:\s|$)/.test(sql) && !sql.includes('NOT EXISTS')) {
    const start = params[0] ? (() => { let n=0; for (const c of params[0].slice(4)) n=n*26+c.charCodeAt(0)-97; return n+1; })() : 0;
    const limit = sql.includes('LIMIT') ? Number(params.at(-1)) : count;
    rows = Array.from({ length: Math.max(0, Math.min(count - start, limit)) }, (_,i) => row(start + i));
  } else if (sql.includes('SELECT scope, record_key, payload') && !sql.includes("scope = 'word'")) {
    // Existing code fetches duplicate audit overlay rows too.
    rows = Array.from({ length: count }, (_,i) => ({ scope:'audit', record_key:`a${i}`, payload: {id:`a${i}`, action:'import', actor:'fixture', created_at:'2026-12-12T00:00:00Z'} }));
  } else if (sql.includes('SELECT') && sql.includes('FROM public.sambung_kata_audit_logs')) {
    rows = Array.from({ length: sql.includes('LIMIT') ? Math.min(200,count) : count }, (_,i) => ({ id:`a${i}`, action:'import', actor:'fixture', created_at:'2026-12-12T00:00:00Z' }));
  }
  bytes += Buffer.byteLength(JSON.stringify(rows));
  return { rows };
}};
const start = performance.now();
try {
  const db = await createDurableDictionaryDb(local, { pool, memoryWords: true });
  await new Promise(resolve => setTimeout(resolve, 30));
  console.log(JSON.stringify({ count, loaded:db.getGrowthStats().totalWords, durationMs:Math.round(performance.now()-start), queries,
    jsonResponseBytesEstimate:bytes, peakRssMiB:Math.round(Math.max(peak,process.memoryUsage().rss)/1048576),
    maxTickMs:Math.round(maxTick), eventLoopMaxMs:Math.round(histogram.max/1e6) }));
  await db.closeDurable();
} finally { clearInterval(timer); histogram.disable(); local.close(); }
