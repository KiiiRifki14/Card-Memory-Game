import test from 'node:test';
import assert from 'node:assert/strict';

test('bootstrap recovery is single-flight and publishes only a complete successful load', async () => {
  const { createDictionaryLifecycle } = await import('../server/games/sambung-kata/dictionaryLifecycle.js');
  let calls = 0, release, published = 0;
  const timers = [];
  const lifecycle = createDictionaryLifecycle({
    load: async () => { calls++; if (calls === 1) throw Object.assign(new Error('unavailable'), {code:'ECONNRESET'}); await new Promise(r => { release = r; }); return {ready:true}; },
    publish: () => { published++; }, schedule: fn => { timers.push(fn); return {unref(){}}; }, cancel: () => {}, log: () => {}
  });
  await lifecycle.start();
  assert.equal(lifecycle.state.status,'unavailable');
  assert.equal(timers.length,1);
  const a = lifecycle.start(), b = lifecycle.start();
  await Promise.resolve();
  assert.equal(calls,2); assert.equal(published,0);
  release(); await Promise.all([a,b]);
  assert.equal(published,1); assert.equal(lifecycle.state.status,'ready');
  await lifecycle.stop();
});

test('quota/auth failures are classified without leaking secrets or retrying automatically', async () => {
  const { createDictionaryLifecycle } = await import('../server/games/sambung-kata/dictionaryLifecycle.js');
  for (const status of [402,401,403]) {
    const logs = [];
    const lifecycle = createDictionaryLifecycle({ load:async () => {throw Object.assign(new Error('postgres://secret'),{status});}, publish:()=>{}, schedule:()=>assert.fail('must not retry'),log:info=>logs.push(info) });
    await lifecycle.start();
    assert.equal(lifecycle.state.status,'unavailable');
    assert.equal(lifecycle.state.errorClass,status === 402 ? 'quota' : 'auth');
    assert.ok(!JSON.stringify(logs).includes('secret'));
    await lifecycle.stop();
  }
});

test('after three failed loads recovery uses a small probe before downloading a catalogue again',async()=>{
  const {createDictionaryLifecycle}=await import('../server/games/sambung-kata/dictionaryLifecycle.js');
  const timers=[];let loads=0,probes=0;
  const lifecycle=createDictionaryLifecycle({load:async()=>{if(++loads<=3)throw new Error('offline');return {};},
    probe:async()=>{probes++;},publish:()=>{},log:()=>{},random:()=>0,
    schedule:(fn,delay)=>{timers.push({fn,delay});return {unref(){}};},cancel:()=>{}});
  await lifecycle.start();await lifecycle.start();await lifecycle.start();
  assert.equal(timers.at(-1).delay,900000);
  await timers.at(-1).fn();
  await lifecycle.start();
  assert.equal(probes,1);assert.equal(loads,4);assert.equal(lifecycle.state.status,'ready');
  await lifecycle.stop();
});

test('429, timeout and 5xx use one bounded retry job and recover without a restart',async()=>{
  const {createDictionaryLifecycle}=await import('../server/games/sambung-kata/dictionaryLifecycle.js');
  for(const [error,classification] of [[{status:429},'rate_limit'],[{code:'ETIMEDOUT'},'timeout'],[{status:500},'dependency']]) {
    let attempts=0;const timers=[];
    const lifecycle=createDictionaryLifecycle({load:async()=>{if(++attempts===1)throw Object.assign(new Error('fixture'),error);return {};},publish:()=>{},log:()=>{},random:()=>0,
      schedule:(fn,delay)=>{timers.push({fn,delay});return {unref(){}};},cancel:()=>{}});
    await lifecycle.start();assert.equal(lifecycle.state.errorClass,classification);
    assert.equal(timers.length,1);assert.equal(timers[0].delay,60000);
    await timers[0].fn();assert.equal(lifecycle.state.status,'ready');assert.equal(attempts,2);
    await lifecycle.stop();
  }
});
