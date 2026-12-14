// Local data and an in-process pg fixture only. Never loads environment files.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {createSambungKataDictionaryDb} from '../server/games/sambung-kata/dictionaryDb.js';
import {createDurableDictionaryDb} from '../server/games/sambung-kata/durableDictionary.js';
const count=Number(process.argv[2])||20000;
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mejamain-delta-'));
const baselinePath=path.join(dir,'baseline.sqlite');
const seed=createSambungKataDictionaryDb({dbPath:baselinePath,autoBootstrap:false});
const remote=new Map();
try {
  for(let start=0;start<count;start+=250) {
    seed.batchImportEntries(Array.from({length:Math.min(250,count-start)},(_,j)=>{
      let n=start+j,key='';for(let k=0;k<6;k++){key=String.fromCharCode(97+n%26)+key;n=Math.floor(n/26);}
      return {word:`kata${key}`,categories:['STANDARD_ID'],meaning:'Makna sintetis khusus benchmark lokal. '.repeat(3)};
    }));
  }
  for(const raw of seed.db.prepare('SELECT * FROM dictionary_words ORDER BY normalized_word').iterate()) {
    remote.set(raw.normalized_word,{...raw,categories:JSON.parse(raw.categories),aliases:JSON.parse(raw.aliases),is_slang:!!raw.is_slang,is_proper_noun:!!raw.is_proper_noun,is_offensive:!!raw.is_offensive});
  }
} finally {seed.close();}
const first=[...remote.keys()][0];
remote.get(first).meaning='Perubahan yang sengaja tidak mengubah updated_at.';
const ordered=[...remote.values()];
try {
  for(const useBaseline of [false,true]) {
    let responseBytes=0,baselineUploadBytes=0,readQueries=0;
    const pool={async query(sql,params=[]) {
      let rows=[];
      if(sql.includes('FROM public.sambung_kata_words')&&!sql.includes('NOT EXISTS')) {
        readQueries++;
        rows=ordered.filter(r=>!params[0]||r.normalized_word>params[0]).slice(0,params[1]);
        if(sql.includes('AS changed_row')) {
          baselineUploadBytes+=Buffer.byteLength(params[2]);
          const base=JSON.parse(params[2]);
          rows=rows.map(row=>({normalized_word:row.normalized_word,changed_row:isDeepStrictEqual(row,base[row.normalized_word])?null:row}));
        }
        responseBytes+=Buffer.byteLength(JSON.stringify(rows));
      }
      return {rows};
    }};
    const local=createSambungKataDictionaryDb({dbPath:':memory:',autoBootstrap:false});
    let metric;
    try {
      const db=await createDurableDictionaryDb(local,{pool,memoryWords:true,baselinePath:useBaseline?baselinePath:null,onMetric:m=>{if(m.phase==='dictionary-bootstrap')metric=m;}});
      assert.equal(db.getGrowthStats().totalWords,count);
      assert.equal(db.getWord(first).meaning,remote.get(first).meaning);
      if(useBaseline) {assert.equal(metric.baselineHits,count-1);assert.equal(metric.fullWordRows,1);}
      console.log(JSON.stringify({useBaseline,count,responseBytesEstimate:responseBytes,baselineUploadBytes,readQueries,baselineHits:metric.baselineHits,fullWordRows:metric.fullWordRows}));
      await db.closeDurable();
    } finally {local.close();}
  }
} finally {await fs.rm(dir,{recursive:true,force:true});}
