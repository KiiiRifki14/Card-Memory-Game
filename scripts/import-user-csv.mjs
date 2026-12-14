import fs from 'node:fs';
import { Pool } from 'pg';
import { readCsv, parseWordCsv, writeCsv, WORD_CSV_COLUMNS } from '../public/games/sambung-kata/csv.js';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
const dir = 'C:/Users/Muhammad_Rifki/Downloads/Kata Baru/';
const names = ['sambung-kata-baru-batch-3-kbbi-sampel-supabase.csv','sambung-kata-baru-batch-2-fixed-supabase.csv','sambung-kata-baru-batch-3-kbbi-sampel.csv','sambung-kata-baru-batch-3-kbbi.csv','sambung-kata-baru-batch-2.csv','sambung-kata-baru-batch-2-fixed.csv'];
const unique = new Map(), categories = new Map();
for (const name of names) {
  let text = fs.readFileSync(dir + name, 'utf8');
  const rows = readCsv(text), headers = rows[0];
  if (headers.includes('normalized_word')) {
    const entries = rows.slice(1).map(row => Object.fromEntries(headers.map((h,i) => [h,row[i]])));
    text = writeCsv(WORD_CSV_COLUMNS, entries.map(e => [e.word, JSON.parse(e.categories).join('|'),e.language,e.region,e.meaning,e.status,'',e.source,e.is_slang,e.is_proper_noun,e.is_offensive]));
  }
  const parsed = parseWordCsv(text);
  if (parsed.errors.length) console.log(JSON.stringify({file:name,invalid:parsed.errors}));
  for (const e of parsed.entries) if (!unique.has(e.word)) unique.set(e.word,e);
  for (const c of parsed.categories) if (!categories.has(c.id) || c.label !== c.id) categories.set(c.id,c);
  console.log(JSON.stringify({file:name,rows:parsed.entries.length}));
}
process.loadEnvFile('.env');
const url = new URL(process.env.SAMBUNG_KATA_DATABASE_URL); url.searchParams.delete('sslmode');
const pool = new Pool({connectionString:url.toString(),ssl:{ca:fs.readFileSync('server/certs/supabase-prod-ca-2021.crt','utf8'),rejectUnauthorized:true},max:1,connectionTimeoutMillis:15000});
const db = createSambungKataDictionaryDb({dbPath:':memory:',autoBootstrap:false});
try {
  const existing = new Set((await pool.query('SELECT normalized_word FROM public.sambung_kata_words')).rows.map(r=>r.normalized_word));
  const fresh = [...unique.values()].filter(e=>!existing.has(e.word));
  console.log(JSON.stringify({unique:unique.size,alreadyPresent:unique.size-fresh.length,newWords:fresh.length}));
  if (!process.argv.includes('--apply')) process.exitCode = 0;
  else {
    let inserted = 0;
    for (let i=0;i<fresh.length;i+=250) {
      const batch=fresh.slice(i,i+250);
      db.batchImportEntries(batch);
      const rows=batch.map(e=>db.db.prepare('SELECT * FROM dictionary_words WHERE normalized_word = ?').get(e.word)).map(r=>({...r,categories:JSON.parse(r.categories),aliases:JSON.parse(r.aliases),is_slang:!!r.is_slang,is_proper_noun:!!r.is_proper_noun,is_offensive:!!r.is_offensive}));
      const result=await pool.query('INSERT INTO public.sambung_kata_words SELECT * FROM jsonb_populate_recordset(NULL::public.sambung_kata_words, $1::jsonb) ON CONFLICT (normalized_word) DO NOTHING RETURNING normalized_word',[JSON.stringify(rows)]);
      inserted+=result.rowCount;
      if (i%2500===0) console.log(JSON.stringify({processed:i+batch.length,inserted}));
    }
    await pool.query('INSERT INTO public.sambung_kata_categories (id,label) SELECT id,label FROM jsonb_populate_recordset(NULL::public.sambung_kata_categories,$1::jsonb) ON CONFLICT (id) DO NOTHING',[JSON.stringify([...categories.values()])]);
    const missing=await pool.query('SELECT count(*)::int AS count FROM jsonb_array_elements_text($1::jsonb) w WHERE NOT EXISTS (SELECT 1 FROM public.sambung_kata_words d WHERE d.normalized_word=w.value)',[JSON.stringify([...unique.keys()])]);
    console.log(JSON.stringify({inserted,missing:missing.rows[0].count,total:(await pool.query('SELECT count(*)::int AS count FROM public.sambung_kata_words')).rows[0].count}));
  }
} finally { db.close(); await pool.end(); }
