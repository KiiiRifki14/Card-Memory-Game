import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';

describe('Security Hardening', () => {
  it('issues temporary TURN credentials without publishing the relay secret', async () => {
    const manager = new RoomManager();
    const server = createAppServer(manager);
    const previousUrls = process.env.TURN_URLS;
    const previousSecret = process.env.TURN_SHARED_SECRET;
    process.env.TURN_URLS = 'turn:relay.example.test,invalid,turns:relay.example.test';
    process.env.TURN_SHARED_SECRET = 'test-relay-secret';
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/voice/ice`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const { iceServers, expiresIn } = await res.json();
      assert.equal(expiresIn, 3600);
      assert.deepEqual(iceServers[0].urls, ['turn:relay.example.test', 'turns:relay.example.test']);
      const { username, credential } = iceServers[0];
      assert.ok(Number(username.split(':')[0]) > Date.now() / 1000);
      assert.equal(credential, createHmac('sha1', 'test-relay-secret').update(username).digest('base64'));
    } finally {
      if (previousUrls === undefined) delete process.env.TURN_URLS;
      else process.env.TURN_URLS = previousUrls;
      if (previousSecret === undefined) delete process.env.TURN_SHARED_SECRET;
      else process.env.TURN_SHARED_SECRET = previousSecret;
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('sets strict security headers on HTML, API, and HTTPS proxy requests', async () => {
    const manager = new RoomManager({ mismatchDelayMs: 20, peekScale: 0.02 });
    const server = createAppServer(manager);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const htmlRes = await fetch(`${base}/`);
      assert.equal(htmlRes.status, 200);
      assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(htmlRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      const csp = htmlRes.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("script-src 'self'"));
      assert.ok(csp.includes('https://*.googlesyndication.com'));
      assert.ok(csp.includes('frame-src'));
      assert.ok(!csp.includes("'unsafe-eval'"));
      assert.equal(htmlRes.headers.get('strict-transport-security'), null);

      const htmlBody = await htmlRes.text();
      assert.ok(htmlBody.includes('content="ca-pub-8407690253451748"'));
      assert.ok(htmlBody.includes('/js/core/fonts.js'));
      const fontsRes = await fetch(`${base}/js/core/fonts.js`);
      assert.equal(fontsRes.status, 200);
      const fontsBody = await fontsRes.text();
      assert.ok(fontsBody.includes('pagead/js/adsbygoogle.js?client=ca-pub-8407690253451748'));

      const adsTxtRes = await fetch(`${base}/ads.txt`);
      assert.equal(adsTxtRes.status, 200);
      assert.ok((adsTxtRes.headers.get('content-type') || '').includes('text/plain'));
      const adsTxtBody = await adsTxtRes.text();
      assert.equal(adsTxtBody.trim(), 'google.com, pub-8407690253451748, DIRECT, f08c47fec0942fa0');

      const httpsRes = await fetch(`${base}/api/health`, {
        headers: { 'X-Forwarded-Proto': 'https' }
      });
      assert.equal(httpsRes.status, 200);
      assert.ok((httpsRes.headers.get('strict-transport-security') || '').includes('max-age=31536000'));
      assert.ok((httpsRes.headers.get('strict-transport-security') || '').includes('preload'));
    } finally {
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('blocks path traversal, null bytes, and directory root access', async () => {
    const manager = new RoomManager();
    const server = createAppServer(manager);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      for (const badPath of ['/../server.js', '/%2e%2e/server.js', '/assets/%00test.png', '/.env', '/.git/config']) {
        const status = await new Promise((resolve, reject) => {
          const req = http.request(
            { host: '127.0.0.1', port, path: badPath, method: 'GET' },
            (res) => resolve(res.statusCode)
          );
          req.on('error', reject);
          req.end();
        });
        assert.ok(status === 400 || status === 403 || status === 404, `Unexpected ${status} for ${badPath}`);
        assert.notEqual(status, 200);
      }
    } finally {
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('rejects cross-origin POST, non-object JSON, oversized JSON, and sanitizes form inputs', async () => {
    const manager = new RoomManager();
    const server = createAppServer(manager);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      // Cross-origin browser POST blocked
      const crossOriginRes = await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example'
        },
        body: JSON.stringify({ hostName: 'Attacker' })
      });
      assert.equal(crossOriginRes.status, 403);

      // Non-object JSON rejected
      const arrRes = await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '["not","an","object"]'
      });
      assert.equal(arrRes.status, 400);

      // Oversized payload > 16KB rejected with 413
      const bigRes = await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'A'.repeat(20000) })
      });
      assert.equal(bigRes.status, 413);

      // Control/BiDi characters stripped & prototype pollution keys ignored safely
      const okRes = await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostName: '\u202EBudi\x00   \x1FSantoso\u200B',
          __proto__: { polluted: true }
        })
      });
      assert.equal(okRes.status, 201);
      const created = await okRes.json();
      assert.equal(created.room.players[0].name, 'Budi Santoso');
      assert.equal(({}).polluted, undefined);
    } finally {
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('enforces room capacity limit and rate limits burst room creation', async () => {
    const manager = new RoomManager({ maxRooms: 2 });
    manager.createRoom({ hostName: 'A' });
    manager.createRoom({ hostName: 'B' });
    assert.throws(() => manager.createRoom({ hostName: 'C' }), { statusCode: 503 });
    manager.dispose();

    const rateManager = new RoomManager();
    const server = createAppServer(rateManager);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      let hit429 = false;
      for (let i = 0; i < 18; i += 1) {
        const res = await fetch(`${base}/api/rooms`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostName: `P${i}` })
        });
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true);
    } finally {
      rateManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('uses rightmost X-Forwarded-For IP against spoofing and enforces per-IP SSE limit', async () => {
    const manager = new RoomManager();
    const server = createAppServer(manager, { maxSsePerIp: 2 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const openReaders = [];
    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      const createRes = await fetch(`${base}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostName: 'HostSSE' })
      });
      const created = await createRes.json();
      const code = created.room.code;
      const pid = created.playerId;
      const getTicket = () => manager.createSseTicket(code, pid, created.playerToken).ticket;

      for (let i = 0; i < 2; i += 1) {
        const res = await fetch(`${base}/api/rooms/${code}/events?ticket=${getTicket()}`, {
          headers: { 'X-Forwarded-For': `1.1.1.${i}, 203.0.113.77` }
        });
        assert.equal(res.status, 200);
        openReaders.push(res.body?.getReader?.());
      }

      // Same rightmost proxy IP (203.0.113.77) even with spoofed leftmost IP must hit 429
      const blocked = await fetch(`${base}/api/rooms/${code}/events?ticket=${getTicket()}`, {
        headers: { 'X-Forwarded-For': '8.8.8.8, 203.0.113.77' }
      });
      assert.equal(blocked.status, 429);
    } finally {
      for (const r of openReaders) {
        await r?.cancel?.().catch(() => {});
      }
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('stores user feedback safely, blocks XSS/short input, and protects owner inbox with X-Admin-Key', async () => {
    const os = await import('node:os');
    const path = await import('node:path');
    const fs = await import('node:fs');
    const { createFeedbackStore } = await import('../server/shared/feedbackStore.js');

    const tmpFile = path.join(os.tmpdir(), `mm_fb_test_${Date.now()}.jsonl`);
    const manager = new RoomManager();
    const feedbackStore = createFeedbackStore({ storePath: tmpFile, adminKey: 'owner-secret-99' });
    const server = createAppServer(manager, { disableRateLimit: true, feedbackStore });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const badXss = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'bug', name: 'Tester', message: '<script>alert(1)</script>' })
      });
      assert.equal(badXss.status, 400);

      const badShort = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'saran', message: 'hi' })
      });
      assert.equal(badShort.status, 400);

      const good = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'ui', name: 'Rifki', message: 'Landing page mobile makin rapi!', page: 'landing' })
      });
      assert.equal(good.status, 201);
      const created = await good.json();
      assert.equal(created.ok, true);

      const unauth = await fetch(`${base}/api/feedback/admin`, {
        headers: { 'X-Admin-Key': 'wrong-key' }
      });
      assert.equal(unauth.status, 401);

      const listRes = await fetch(`${base}/api/feedback/admin`, {
        headers: { 'X-Admin-Key': 'owner-secret-99' }
      });
      assert.equal(listRes.status, 200);
      const listData = await listRes.json();
      assert.equal(listData.total, 1);
      assert.equal(listData.items[0].message, 'Landing page mobile makin rapi!');

      const delRes = await fetch(`${base}/api/feedback/admin/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'owner-secret-99' },
        body: JSON.stringify({ id: created.entry.id })
      });
      assert.equal(delRes.status, 200);
      const delData = await delRes.json();
      assert.equal(delData.deleted, true);
    } finally {
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpFile, { force: true });
    }
  });
});
