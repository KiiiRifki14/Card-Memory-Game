import test from 'node:test';
import assert from 'node:assert/strict';
import {createDictionaryFromEntries} from '../public/games/sambung-kata/dictionary.js';
import {chooseBotWord} from '../public/games/sambung-kata/bot.js';

function fixture(n=2000) {
  const entries=Array.from({length:n},(_,i)=>{let key='',v=i;for(let j=0;j<4;j++){key=String.fromCharCode(97+v%26)+key;v=Math.floor(v/26);}return {word:'a'+key+'a',categories:[i%2?'TECH':'STANDARD_ID'],status:'VERIFIED'};});
  return createDictionaryFromEntries(entries);
}
function random(seed) {return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
test('server search preserves difficulty, prefix, filters, used words and RNG choice while yielding',async()=>{
  const {chooseServerBotWord}=await import('../server/games/sambung-kata/botSearch.js');
  const dictionary=fixture();
  for(const level of ['santai','normal','cerdas','master'])for(const prefixMode of ['1','2','auto'])for(const seed of [1,7,41]) {
    const state={phase:'playing',requiredPrefix:'a',usedWords:['aaaaaa'],roundNumber:1,turnDurationMs:15000,
      config:{prefixMode,gameMode:'kategori',allowedCategories:['TECH']}};
    const expected=chooseBotWord(state,dictionary,level,random(seed));
    let yielded=false;setImmediate(()=>{yielded=true;});
    const actual=await chooseServerBotWord(state,dictionary,level,random(seed));
    assert.equal(actual,expected);assert.equal(yielded,true);
  }
});
test('server search avoids repeated full continuation scans and abandons a stale turn',async()=>{
  const {chooseServerBotWord}=await import('../server/games/sambung-kata/botSearch.js');
  const dictionary=fixture(5000),original=dictionary.countContinuations;
  let scans=0;dictionary.countContinuations=(...args)=>{scans++;return original(...args);};
  const state={phase:'playing',requiredPrefix:'a',usedWords:[],config:{prefixMode:'1',gameMode:'bebas'}};
  const expected=chooseBotWord(state,dictionary,'master',()=>.5);
  const before=scans;scans=0;
  assert.equal(await chooseServerBotWord(state,dictionary,'master',()=>.5),expected);
  assert.ok(scans<before/10);
  assert.equal(await chooseServerBotWord(state,dictionary,'master',()=>.5,{isCurrent:()=>false}),null);
});
test('master bot prefers familiar natural-length Indonesian words over obscure long jargon',async()=>{
  const {chooseServerBotWord}=await import('../server/games/sambung-kata/botSearch.js');
  const familiar=['kamera','kelapa','karpet','kantor','kucing','kertas','kalung','kemeja','kacang'].map(w=>({word:w,categories:['DAILY_LANGUAGE'],status:'VERIFIED'}));
  const obscure=['karikaturis','kardiovaskular','katalisatoris','kartografi','kaleidoskop'].map(w=>({word:w,categories:['SCIENCE'],status:'VERIFIED'}));
  const tails=['a','r','t','g','j','s'].flatMap(c=>[c+'ana',c+'asa',c+'ita',c+'aya'].map(w=>({word:w,categories:['DAILY_LANGUAGE'],status:'VERIFIED'})));
  const dict=createDictionaryFromEntries([...familiar,...obscure,...tails]);
  const state={phase:'playing',requiredPrefix:'k',usedWords:[],roundNumber:2,turnDurationMs:15000,config:{prefixMode:'1',gameMode:'bebas'}};
  for(const seed of [1,3,9,17]) {
    const pick=chooseBotWord(state,dict,'master',random(seed));
    assert.ok(pick&&pick.length<=8,`expected familiar short/medium word, got ${pick}`);
    assert.equal(await chooseServerBotWord(state,dict,'master',random(seed)),pick);
  }
});
