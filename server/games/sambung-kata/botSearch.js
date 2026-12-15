import {setImmediate as yieldTurn} from 'node:timers/promises';
import {createBotWordSearch} from '../../../public/games/sambung-kata/bot.js';

// Cache only within one immutable turn search. Each simulated used set is the
// original set plus one candidate. Counts can subtract that candidate exactly;
// no approximate search or reduction in bot skill is necessary.
function memoizedDictionary(dictionary) {
  let baseUsed,baseConfig;
  const records=new Map(),deltas=new WeakMap();
  function lookup(prefix,used,minLen,config) {
    if(!baseUsed) {baseUsed=used;baseConfig=config;}
    if(config!==baseConfig)return null;
    let excluded=null;
    if(used!==baseUsed) {
      if(deltas.has(used))excluded=deltas.get(used);
      else {
        if(used.size!==baseUsed.size+1)return null;
        for(const word of baseUsed)if(!used.has(word))return null;
        for(const word of used)if(!baseUsed.has(word)) {excluded=word;break;}
        deltas.set(used,excluded);
      }
    }
    const key=`${prefix}\0${minLen}`;
    let record=records.get(key);
    if(!record) {
      const items=dictionary.getCandidates(prefix,baseUsed,minLen,config);
      record={items,members:new Set(items)};records.set(key,record);
    }
    return {record,excluded};
  }
  return {
    getEntry(word) {
      return dictionary.getEntry ? dictionary.getEntry(word) : null;
    },
    getCandidates(prefix,used,minLen,config) {
      const cached=lookup(prefix,used,minLen,config);
      return !cached ? dictionary.getCandidates(prefix,used,minLen,config)
        : !cached.excluded ? cached.record.items : cached.record.items.filter(word=>word!==cached.excluded);
    },
    countContinuations(prefix,used,minLen,config) {
      const cached=lookup(prefix,used,minLen,config);
      return !cached ? dictionary.countContinuations(prefix,used,minLen,config)
        : cached.record.items.length-Number(cached.record.members.has(cached.excluded));
    }
  };
}

export async function chooseServerBotWord(state,dictionary,difficulty,rng,{isCurrent=()=>true}={}) {
  await yieldTurn();
  if(!isCurrent())return null;
  const search=createBotWordSearch(state,memoizedDictionary(dictionary),difficulty,rng);
  let sliceStarted=performance.now();
  for(;;) {
    if(!isCurrent())return null;
    const step=search.next();
    if(step.done)return isCurrent()?step.value:null;
    if(performance.now()-sliceStarted>=5) {await yieldTurn();sliceStarted=performance.now();}
  }
}
