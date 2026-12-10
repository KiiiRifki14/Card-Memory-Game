import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createAppServer } from '../server.js';

const chrome = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(candidate => existsSync(candidate));
assert.ok(chrome, 'Set CHROME_PATH to a Chromium executable');
const profile = await mkdtemp(path.join(tmpdir(), 'meja-prepush-'));
const server = createAppServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port;
const browser = spawn(chrome, ['--headless=new','--remote-debugging-port=0','--no-first-run',
  '--disable-background-timer-throttling','--disable-renderer-backgrounding',
  '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',
  '--autoplay-policy=no-user-gesture-required','--user-data-dir='+profile],
  { stdio:'ignore', windowsHide:true });
const closed = new Promise(resolve => browser.once('exit', resolve));
let serial = 0;
let socket;
const pending = new Map();
async function connect() {
  let info;
  for (let i=0;i<100 && !info;i++) {
    try { info=await readFile(path.join(profile,'DevToolsActivePort'),'utf8'); }
    catch { await sleep(100); }
  }
  assert.ok(info,'Chromium debugging endpoint unavailable');
  const [port,endpoint]=info.trim().split(/\r?\n/);
  socket=new WebSocket('ws://127.0.0.1:'+port+endpoint);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  socket.onmessage=({data})=>{
    const reply=JSON.parse(data);
    pending.get(reply.id)?.(reply);
  };
}
function command(method, params={}, sessionId) {
  return new Promise((resolve,reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('Timeout '+method)); },12000);
    pending.set(id, reply => {
      clearTimeout(timer);
      pending.delete(id);
      if (reply.error) reject(Error(reply.error.message)); else resolve(reply.result);
    });
    socket.send(JSON.stringify({id,method,params,sessionId}));
  });
}
async function player() {
  const {browserContextId} = await command('Target.createBrowserContext');
  const {targetId} = await command('Target.createTarget',{url:'about:blank',browserContextId});
  const {sessionId} = await command('Target.attachToTarget',{targetId,flatten:true});
  await command('Page.navigate',{url},sessionId);
  return async expression => {
    const result = await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);
    if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
}
async function until(page,expression) {
  for(let i=0;i<100;i++) {
    const value = await page(expression);
    if(value) return value;
    await sleep(120);
  }
  throw Error('Condition timed out: '+expression);
}
const fab = "document.querySelector('#room-chat-fab')";
const inline = "document.querySelector('#uno-inline-chat-log-btn')";
const remote = "[...document.querySelectorAll('audio')].find(a=>a.srcObject)";
const click = (page,id) => page("document.getElementById("+JSON.stringify(id)+").click()");
try {
  await connect();
  for (const scenario of ['playing','mate','timeout']) {
    const page=await player();
    await until(page,"document.readyState==='complete'");
    await page(`(async()=>{
      const {createInitialState}=await import('/games/catur/domain.js');
      const mate=${scenario==='mate'};
      const timed=${scenario==='timeout'};
      const players=[{id:'w1',name:'Putih',color:'w',isBot:mate},{id:'b1',name:'Hitam',color:'b'}];
      const game=createInitialState(players,{timePreset:timed?'1+0':'off'},mate?{initialFen:'6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'}:{});
      if(timed) game.clocks.whiteRemainingMs=800;
      sessionStorage.setItem('catur-kayu-local-snapshot',JSON.stringify({
        game,activeMode:mate?'solo':'local_multi',humanColor:'b',config:{botDifficulty:'HARD'}
      }));
    })()`);
    await page("setTimeout(()=>location.reload(),50);true");
    await sleep(400);
    await until(page,"document.querySelector('#view-catur-play')?.getClientRects().length");
    const modal="document.querySelector('#catur-result-modal')";
    if(scenario==='playing') {
      await sleep(1200);
      assert.equal(await page(modal+'.hidden'),true);
    } else {
      await until(page,'!'+modal+'.hidden');
      assert.equal(await page("document.querySelector('#catur-result-subtitle').textContent"),scenario==='mate'?'Skakmat!':'Waktu Putih habis.');
      assert.equal(await page("document.querySelector('#catur-result-title').textContent"),scenario==='mate'?'Putih Menang!':'Hitam Menang!');
    }
    console.log('Chess result UI:',scenario);
  }
  const [host,guest] = await Promise.all([player(),player()]);
  for(const page of [host,guest]) await until(page,"document.readyState==='complete' && document.getElementById('uno-create-form')");
  await host("document.querySelector('#uno-input-host-name').value='HostQA';document.querySelector('#uno-create-form').requestSubmit()");
  const code = await until(host,"/^[A-Z0-9]{6}$/.test(document.querySelector('#uno-lobby-code').textContent) && document.querySelector('#uno-lobby-code').textContent");
  await guest("document.querySelector('#uno-input-guest-name').value='TamuQA';document.querySelector('#uno-input-room-code').value="+JSON.stringify(code)+";document.querySelector('#uno-join-form').requestSubmit()");
  await until(guest,fab+".getClientRects().length && !"+inline+".getClientRects().length");
  console.log('UNO lobby bubble visible, inline chat hidden');
  await click(host,'sound-mic');
  await until(guest,remote+"?.currentTime > 0");
  const energy = await guest(`(async()=>{
    const stream=(${remote}).srcObject;
    const ctx=new AudioContext();
    await ctx.resume();
    const source=ctx.createMediaStreamSource(stream);
    const meter=ctx.createAnalyser();
    source.connect(meter);
    const bins=new Uint8Array(meter.frequencyBinCount);
    let peak=0;
    for(let i=0;i<80 && peak<8;i++){
      meter.getByteFrequencyData(bins); peak=Math.max(...bins);
      await new Promise(r=>setTimeout(r,50));
    }
    await ctx.close();return peak;
  })()`);
  assert.ok(energy>=8,'Expected non-silent decoded audio at guest');
  await click(guest,'sound-peers');
  await until(guest,remote+"?.muted");
  await click(guest,'sound-music');
  const music = "import(performance.getEntriesByType('resource').find(e=>new URL(e.name).pathname==='/js/core/sound.js').name).then(({sound})=>sound.musicMuted)";
  const muted = await guest(music);
  await click(guest,'sound-music');
  assert.equal(await guest(music),!muted);
  assert.equal(await guest(remote+".muted"),true);
  await click(guest,'sound-peers');
  assert.equal(await guest(remote+".muted"),false);
  await until(host,"document.querySelector('#sound-mic').checked");
  await click(host,'sound-mic');
  await until(host,"!document.querySelector('#sound-mic').checked");
  console.log('Two isolated players received decoded microphone audio; speaker and music switches independent');
  await click(guest,'uno-lobby-ready-btn');
  if(await host("document.querySelector('#uno-lobby-bots-toggle').getAttribute('aria-pressed')==='false'")) await click(host,'uno-lobby-bots-toggle');
  await until(host,"!document.querySelector('#uno-lobby-start-btn').disabled");
  await click(host,'uno-lobby-start-btn');
  await until(host,inline+".getClientRects().length && !"+fab+".getClientRects().length");
  assert.ok(await host(inline+".getBoundingClientRect().x < innerWidth/2"));
  console.log('UNO match has left chat button and no floating bubble');
} finally {
  socket?.close();
  browser.kill();
  await closed;
  server.closeAllConnections();
  server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:250});
}



