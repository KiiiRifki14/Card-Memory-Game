import test from 'node:test';
import assert from 'node:assert/strict';
import { SambungKataRoomManager } from '../server/games/sambung-kata/roomManager.js';
import { createDictionaryFromText } from '../public/games/sambung-kata/dictionary.js';

test('statistics dependency failure cannot crash a timer or double-credit a finished match on recovery',()=>{
  const counts=new Map(); let offline=true;
  const db={recordMatchStats(key){if(key==='Dua' && offline)throw new Error('database unavailable');counts.set(key,(counts.get(key)||0)+1);}};
  const manager=new SambungKataRoomManager({dictionary:createDictionaryFromText('makan\nnanas'),dictionaryDb:db,wordValidator:{}});
  const room={matchState:{phase:'finished',winnerId:'one',players:[{id:'one',name:'Satu'},{id:'two',name:'Dua'}]}};
  try {
    assert.doesNotThrow(()=>manager._recordFinishedMatchStats(room));
    assert.equal(room.matchState._statsRecorded,true);
    assert.equal(manager.pendingMatchStats.size,1);
    offline=false;
    manager._recordFinishedMatchStats(room);
    manager._recordFinishedMatchStats(room);
    assert.equal(room.matchState._statsRecorded,true);
    assert.equal(counts.get('Satu'),1); assert.equal(counts.get('Dua'),1);
    assert.equal(manager.pendingMatchStats.size,0);
  } finally {manager.dispose();}
});

test('a prolonged statistics outage applies backpressure before accepting more matches',()=>{
  const manager=new SambungKataRoomManager({dictionary:createDictionaryFromText('makan\nnanas'),dictionaryDb:null,wordValidator:{}});
  try {
    for(let i=0;i<1000;i++)manager.pendingMatchStats.set(String(i),{});
    assert.throws(()=>manager._startMatch({status:'lobby'},'lobby'),error=>error.statusCode===503 && error.code==='DICTIONARY_UNAVAILABLE');
  } finally {manager.dispose();}
});
