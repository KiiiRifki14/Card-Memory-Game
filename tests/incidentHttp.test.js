import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import { SambungKataRoomManager } from '../server/games/sambung-kata/roomManager.js';
import { createSambungKataDictionaryDb } from '../server/games/sambung-kata/dictionaryDb.js';
import { createFeedbackStore } from '../server/shared/feedbackStore.js';

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mejamain-http-'));
  const db=createSambungKataDictionaryDb({dbPath:':memory:',autoBootstrap:false});
  const manager=new RoomManager(), kata=new SambungKataRoomManager({dictionaryDb:db});
  const server=createAppServer(manager,{sambungKataRoomManager:kata,
    feedbackStore:createFeedbackStore({adminKey:'test-only-key',storePath:path.join(dir,'feedback.jsonl')}),tournamentStorePath:path.join(dir,'tournaments.json')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{manager.dispose(); kata.dispose(); await new Promise(resolve=>server.close(resolve)); db.close(); await fs.rm(dir,{recursive:true,force:true});});
  return {base:`http://127.0.0.1:${server.address().port}`, kata, db};
}

test('admin has a bounded independent quota; bad keys and spoofed forwarded IPs do not bypass limits', async t=>{
  const {base}=await fixture(t);
  const call=(suffix='',headers={})=>fetch(`${base}/api/sambung-kata/admin/${suffix||'stats'}`,{headers:{'X-Forwarded-For':'203.0.113.7',...headers}});
  let status;
  for(let i=0;i<241;i++) {const r=await call('',{'x-admin-key':'wrong'});status=r.status;await r.text();}
  assert.equal(status,429);
  const good={'x-admin-key':'test-only-key'};
  for(let i=0;i<120;i++) {const r=await call('',good);assert.equal(r.status,200);await r.text();}
  const limited=await call('',{...good,'X-Forwarded-For':'attacker-controlled, 203.0.113.7'});
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('x-ratelimit-source'),'mejamain');
  assert.equal(limited.headers.get('retry-after'),'60');
  const body=await limited.json();
  assert.equal(body.code,'RATE_LIMITED');
  assert.equal(body.requestId,limited.headers.get('x-request-id'));
  const health=await fetch(`${base}/api/health`,{headers:{'X-Forwarded-For':'203.0.113.7'}});
  assert.equal(health.status,200);
});

test('degraded dictionary rejects only its routes while health, home and other rooms work', async t=>{
  const {base,kata}=await fixture(t);
  kata.durableUnavailable=true;
  let r=await fetch(`${base}/api/health`);
  assert.equal(r.status,200); assert.equal((await r.json()).status,'degraded');
  r=await fetch(`${base}/api/ready`); assert.equal(r.status,503);
  r=await fetch(`${base}/api/sambung-kata/dictionary/snapshot`); assert.equal(r.status,503);
  r=await fetch(`${base}/`); assert.equal(r.status,200);
  r=await fetch(`${base}/api/rooms`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hostName:'Test host'})});
  assert.equal(r.status,201);
  kata.durableUnavailable=false;
  r=await fetch(`${base}/api/ready`); assert.equal(r.status,200);
});

test('dictionary snapshot and static assets support gzip, ETag 304, CSV streaming, and XLSX OOM guard', async (t) => {
  const { base, db } = await fixture(t);
  db.batchImportEntries(['makan', 'nanas', 'sapi', 'ikan']);

  // 1) Snapshot gzip + ETag + 304
  const snap1 = await fetch(`${base}/api/sambung-kata/dictionary/snapshot`, {
    headers: { 'Accept-Encoding': 'gzip' }
  });
  assert.equal(snap1.status, 200);
  const etag = snap1.headers.get('etag');
  assert.ok(etag && etag.startsWith('"'));
  assert.match(snap1.headers.get('cache-control') || '', /max-age=300/);
  const snapBody = await snap1.json();
  assert.equal(snapBody.entries.length, 4);

  const snap304 = await fetch(`${base}/api/sambung-kata/dictionary/snapshot`, {
    headers: { 'If-None-Match': etag, 'Accept-Encoding': 'gzip' }
  });
  assert.equal(snap304.status, 304);

  // 2) Static asset ETag + 304
  const css1 = await fetch(`${base}/styles.min.css`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(css1.status, 200);
  const cssEtag = css1.headers.get('etag');
  assert.ok(cssEtag);
  await css1.text();
  const css304 = await fetch(`${base}/styles.min.css`, { headers: { 'If-None-Match': cssEtag } });
  assert.equal(css304.status, 304);

  // 3) Admin CSV streaming works over real HTTP & XLSX guard blocks when disabled
  const csvRes = await fetch(`${base}/api/sambung-kata/admin/export`, {
    headers: { 'x-admin-key': 'test-only-key' }
  });
  assert.equal(csvRes.status, 200);
  const csvText = Buffer.from(await csvRes.arrayBuffer()).toString('utf8');
  assert.match(csvText, /^\uFEFFsep=;\r\nword;categories;/);
  assert.match(csvText, /\bmakan\b/);

  process.env.SAMBUNG_KATA_DISABLE_XLSX_EXPORT = 'true';
  try {
    const xlsxRes = await fetch(`${base}/api/sambung-kata/admin/export?format=xlsx`, {
      headers: { 'x-admin-key': 'test-only-key' }
    });
    assert.equal(xlsxRes.status, 503);
    const errBody = await xlsxRes.json();
    assert.equal(errBody.code, 'XLSX_EXPORT_DISABLED');
  } finally {
    delete process.env.SAMBUNG_KATA_DISABLE_XLSX_EXPORT;
  }
});
