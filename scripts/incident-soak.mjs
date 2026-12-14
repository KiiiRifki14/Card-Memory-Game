// LOCAL ONLY. No .env loading, real PG pool, or production request.
import assert from 'node:assert/strict';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import { SambungKataRoomManager } from '../server/games/sambung-kata/roomManager.js';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { createDurableDictionaryDb } from '../server/games/sambung-kata/durableDictionary.js';
import { createFeedbackStore } from '../server/shared/feedbackStore.js';
import {isDeepStrictEqual} from 'node:util';
import {chooseServerBotWord} from '../server/games/sambung-kata/botSearch.js';

const seconds = Math.max(1, Number(process.argv[2]) || 1800);
const count = Number(process.argv[3]) || 100000;
const withBaseline=process.argv.includes('--baseline-bot');
let fixtureRows=null,baselineUploadBytes=0,baselineHits=0;
function word(i) {
  let key = '', n = i;
  for (let j=0;j<6;j++) { key=String.fromCharCode(97+n%26)+key; n=Math.floor(n/26); }
  key = `kata${key}`;
  return { id:`word-${i}`, word:key, normalized_word:key, first_letter:'k', last_letter:key.at(-1), length:10,
    categories:['STANDARD_ID'], aliases:[], language:'id', status:'VERIFIED', source:'local-fixture',
    meaning:'Fixture beban lokal, bukan data pengguna.', usage_count:0,
    created_at:'2026-12-12T00:00:00Z', updated_at:'2026-12-12T00:00:00Z' };
}
let readRows=0, readBytes=0, queryCount=0;
const durableWords = new Map();
const pool = { async query(sql,params=[]) {
  queryCount++;
  let rows=[];
  if (sql.includes('FROM public.sambung_kata_words') && !sql.includes('NOT EXISTS')) {
    let start=0;
    if (params[0]) { for (const c of params[0].slice(4)) start=start*26+c.charCodeAt(0)-97; start++; }
    rows=fixtureRows ? fixtureRows.slice(start,start+(params[1]||count)) : Array.from({length:Math.max(0,Math.min(count-start,params[1]||count))},(_,i)=>word(start+i));
    if(sql.includes('AS changed_row')) {
      const baseline=JSON.parse(params[2]);baselineUploadBytes+=Buffer.byteLength(params[2]);
      rows=rows.map(row=>{const hit=isDeepStrictEqual(row,baseline[row.normalized_word]);if(hit)baselineHits++;return {normalized_word:row.normalized_word,changed_row:hit?null:row};});
    }
  } else if (sql.includes('INSERT INTO public.sambung_kata_words')) {
    for (const row of JSON.parse(params[0])) durableWords.set(row.normalized_word,row);
  }
  readRows+=rows.length; readBytes+=Buffer.byteLength(JSON.stringify(rows));
  return {rows};
}};
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mejamain-incident-'));
const baselinePath=path.join(dir,'baseline.sqlite');
if(withBaseline) {
  const seed=createSambungKataDictionaryDb({dbPath:baselinePath,autoBootstrap:false});
  try {
    for(let i=0;i<count;i+=250)seed.batchImportEntries(Array.from({length:Math.min(250,count-i)},(_,j)=>({word:word(i+j).word,categories:['STANDARD_ID'],meaning:'Fixture beban lokal, bukan data pengguna.',source:'local-fixture'})));
    fixtureRows=seed.db.prepare('SELECT * FROM dictionary_words ORDER BY normalized_word').all().map(row=>({...row,categories:JSON.parse(row.categories),aliases:JSON.parse(row.aliases),is_slang:!!row.is_slang,is_proper_noun:!!row.is_proper_noun,is_offensive:!!row.is_offensive}));
  } finally {seed.close();}
}
const local=createSambungKataDictionaryDb({dbPath:':memory:',autoBootstrap:false});
const manager=new RoomManager(), kata=new SambungKataRoomManager({dictionaryDb:local});
kata.durableUnavailable=true;
const server=createAppServer(manager, {sambungKataRoomManager:kata,
  feedbackStore:createFeedbackStore({adminKey:'local-fixture-key',storePath:path.join(dir,'feedback.jsonl')}),
  tournamentStorePath:path.join(dir,'tournaments.json')});
const histogram=monitorEventLoopDelay({resolution:20}); histogram.enable();
let db, done=false, samples=[], failed=0, peakRss=0, samplesByMinute=[], imports=0, botSearches=0;
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const started=performance.now();
const healthTask=(async()=>{
  while(!done) {
    const start=performance.now();
    try { const res=await fetch(`${base}/api/health`,{signal:AbortSignal.timeout(5000)}); assert.equal(res.status,200); await res.json(); samples.push(performance.now()-start); }
    catch { failed++; }
    peakRss=Math.max(peakRss,process.memoryUsage().rss);
    await new Promise(resolve=>setTimeout(resolve,500));
  }
})();
try {
  db=await createDurableDictionaryDb(local,{pool,memoryWords:true,baselinePath:withBaseline?baselinePath:null});
  kata.dictionaryDb=db; kata.durableUnavailable=false;
  // Exercise a genuine second game/room while dictionary work runs.
  const room=manager.createRoom({hostName:'Soak host',maxPlayers:2});
  const guest=manager.joinRoom({code:room.room.code,guestName:'Soak guest'});
  assert.ok(guest.playerId);
  while(performance.now()-started < seconds*1000) {
    const entry=word(imports%Math.min(count,1000));
    const res=await fetch(`${base}/api/sambung-kata/admin/words/bulk-import`, {method:'POST',headers:{'Content-Type':'application/json','x-admin-key':'local-fixture-key'},
      body:JSON.stringify({entries:[{word:entry.word,categories:['STANDARD_ID'],meaning:entry.meaning}],datasetId:'soak-fixture'})});
    assert.equal(res.status,200,await res.text()); imports++;
    const stats=await fetch(`${base}/api/sambung-kata/admin/stats`,{headers:{'x-admin-key':'local-fixture-key'}});
    assert.equal(stats.status,200); await stats.json();
    if(withBaseline) {
      const chosen=await chooseServerBotWord({phase:'playing',requiredPrefix:'k',usedWords:[],config:{prefixMode:'1',gameMode:'bebas'}},db.dictionary,'master',()=>.5);
      if(chosen)assert.equal(db.dictionary.has(chosen),true);
      botSearches++;
    }
    const elapsed=Math.round((performance.now()-started)/1000);
    const mem=process.memoryUsage();
    samplesByMinute.push({seconds:elapsed,rssMiB:Math.round(mem.rss/1048576),heapUsedMiB:Math.round(mem.heapUsed/1048576)});
    if(imports%6===0) console.log(JSON.stringify({progressSeconds:elapsed,imports,rssMiB:Math.round(mem.rss/1048576)}));
    await new Promise(resolve=>setTimeout(resolve,Math.min(10000,Math.max(1,seconds*1000-(performance.now()-started)))));
  }
  done=true; await healthTask;
  samples.sort((a,b)=>a-b);
  const report={seconds:Math.round((performance.now()-started)/1000),count,imports,healthSamples:samples.length,failed,
    healthP95Ms:Math.round(samples[Math.floor(samples.length*.95)]||0),healthMaxMs:Math.round(samples.at(-1)||0),
    eventLoopMaxMs:Math.round(histogram.max/1e6),peakRssMiB:Math.round(peakRss/1048576),queryCount,readRows,jsonBytesEstimate:readBytes,
    baselineHits,baselineUploadBytes,botSearches,memorySamples:samplesByMinute};
  console.log(JSON.stringify(report));
  assert.equal(failed,0); assert.ok(report.healthP95Ms<500); assert.ok(report.healthMaxMs<5000);
  assert.ok(report.peakRssMiB<410,'RSS exceeds 80% of a 512 MiB budget');
} finally {
  done=true; await healthTask; histogram.disable(); manager.dispose(); kata.dispose();
  await new Promise(resolve=>server.close(resolve)); await db?.closeDurable(); local.close();
  // This exact path was returned by mkdtemp; remove only this task's fixture.
  await fs.rm(dir,{recursive:true,force:true});
}
