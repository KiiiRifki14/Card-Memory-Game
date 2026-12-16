import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';

const PUBLIC_DIR = path.join(process.cwd(), 'public');

function stripChromeText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordSet(text) {
  return new Set(
    text
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
  );
}

function jaccardSimilarity(textA, textB) {
  const a = wordSet(textA);
  const b = wordSet(textB);
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

describe('Google AdSense & Crawlability Readiness', () => {
  it('serves all 24 sitemap URLs with HTTP 200, valid metadata, low duplication, and zero broken internal links', async () => {
    const manager = new RoomManager();
    const server = createAppServer(manager);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const sitemapRes = await fetch(`${base}/sitemap.xml`);
      assert.equal(sitemapRes.status, 200);
      const sitemapXml = await sitemapRes.text();
      const locs = [...sitemapXml.matchAll(/<loc>(https:\/\/mejamain\.web\.id([^<]*))<\/loc>/g)].map((m) => ({
        full: m[1],
        path: m[2] || '/'
      }));

      assert.equal(locs.length, 24, `Expected 24 sitemap URLs, got ${locs.length}`);
      assert.ok(!locs.some((l) => l.path.includes('meja-properti')), 'Unreleased meja-properti must not be in sitemap.xml');
      assert.ok(!locs.some((l) => l.path.includes('404.html')), '404.html must not be in sitemap.xml');

      const internalLinks = new Set();
      const pageTexts = new Map();

      for (const { full, path: routePath } of locs) {
        const res = await fetch(`${base}${routePath}`);
        assert.equal(res.status, 200, `Expected 200 for ${routePath}`);
        const html = await res.text();
        assert.match(html, /<title>[^<]+<\/title>/i, `${routePath} missing <title>`);
        assert.match(html, /<meta\s+name="description"\s+content="[^"]+"/i, `${routePath} missing meta description`);
        assert.match(html, /<h1[\s>]/i, `${routePath} missing <h1>`);
        assert.ok(
          html.includes(`href="${full}"`),
          `${routePath} missing self-referencing canonical ${full}`
        );
        assert.ok(
          html.includes('content="ca-pub-8407690253451748"'),
          `${routePath} missing google-adsense-account meta tag`
        );
        assert.ok(!/<meta\s+name="robots"\s+content="[^"]*noindex/i.test(html), `${routePath} must not be noindex`);

        pageTexts.set(routePath, stripChromeText(html));

        for (const match of html.matchAll(/href="(\/[^"#]*)/g)) {
          const hrefPath = match[1].split('#')[0];
          if (hrefPath && !hrefPath.startsWith('/assets/') && !hrefPath.endsWith('.css') && !hrefPath.endsWith('.js') && !hrefPath.endsWith('.svg')) {
            internalLinks.add(hrefPath);
          }
        }
      }

      // Check guide word counts & low overlap against rules pages
      const guideRulePairs = [
        ['/panduan/meja-memori.html', '/aturan/memori.html'],
        ['/panduan/urut-kilat.html', '/aturan/urut.html'],
        ['/panduan/uno-klasik.html', '/aturan/uno-klasik.html'],
        ['/panduan/uno-no-mercy.html', '/aturan/uno-mercy.html'],
        ['/panduan/catur.html', '/aturan/catur.html'],
        ['/panduan/ludo-kayu.html', '/aturan/ludo.html'],
        ['/panduan/ular-tangga.html', '/aturan/snakes.html'],
        ['/panduan/sambung-kata.html', '/aturan/sambung-kata.html']
      ];

      for (const [guidePath, rulePath] of guideRulePairs) {
        const guideText = pageTexts.get(guidePath) || '';
        const ruleText = pageTexts.get(rulePath) || '';
        const words = guideText.split(/\s+/).filter(Boolean).length;
        assert.ok(words >= 450, `${guidePath} should have substantial guide content (>=450 words), got ${words}`);
        const sim = jaccardSimilarity(guideText, ruleText);
        assert.ok(sim < 0.40, `${guidePath} vs ${rulePath} Jaccard overlap too high: ${sim.toFixed(2)}`);
      }

      // Check every internal link across all sitemap pages resolves to 200 or 301
      for (const href of internalLinks) {
        const linkRes = await fetch(`${base}${href}`, { redirect: 'manual' });
        assert.ok(
          linkRes.status === 200 || linkRes.status === 301,
          `Broken internal link ${href} -> status ${linkRes.status}`
        );
      }
    } finally {
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('enforces robots.txt, ads.txt, 301 redirects, true HTML 404, and non-canonical query noindex/OG hygiene', async () => {
    const manager = new RoomManager();
    const server = createAppServer(manager);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const robotsRes = await fetch(`${base}/robots.txt`);
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      assert.ok(robotsTxt.includes('Disallow: /api/'));
      assert.ok(robotsTxt.includes('Disallow: /prototypes/'));
      assert.ok(robotsTxt.includes('Sitemap: https://mejamain.web.id/sitemap.xml'));

      const adsRes = await fetch(`${base}/ads.txt`);
      assert.equal(adsRes.status, 200);
      assert.equal((await adsRes.text()).trim(), 'google.com, pub-8407690253451748, DIRECT, f08c47fec0942fa0');

      const redirectChecks = [
        ['/aturan', '/aturan.html'],
        ['/panduan', '/panduan/index.html'],
        ['/privasi', '/privasi.html'],
        ['/tentang', '/tentang.html'],
        ['/bantuan', '/bantuan.html'],
        ['/syarat-ketentuan', '/syarat-ketentuan.html'],
        ['/kredit', '/kredit.html']
      ];
      for (const [fromPath, toPath] of redirectChecks) {
        const res = await fetch(`${base}${fromPath}`, { redirect: 'manual' });
        assert.equal(res.status, 301, `${fromPath} should redirect with 301`);
        assert.equal(res.headers.get('location'), toPath);
      }

      // True HTML 404 without AdSense tags
      const html404Res = await fetch(`${base}/halaman-tidak-ada-audit`, {
        headers: { Accept: 'text/html' }
      });
      assert.equal(html404Res.status, 404);
      assert.match(html404Res.headers.get('content-type') || '', /text\/html/);
      assert.equal(html404Res.headers.get('x-robots-tag'), 'noindex, nofollow');
      const html404 = await html404Res.text();
      assert.match(html404, /name="robots" content="noindex, nofollow"/i);
      assert.ok(!html404.includes('google-adsense-account'), '404 page must not include AdSense account meta');
      assert.ok(!html404.includes('adsbygoogle'), '404 page must not include AdSense script');

      // API 404 remains JSON
      const api404Res = await fetch(`${base}/api/endpoint-tidak-ada-audit`, {
        headers: { Accept: 'text/html' }
      });
      assert.equal(api404Res.status, 404);
      assert.match(api404Res.headers.get('content-type') || '', /application\/json/);

      // Unreleased pages keep noindex
      const propertiRes = await fetch(`${base}/panduan/meja-properti.html`);
      assert.equal(propertiRes.status, 200);
      assert.match(await propertiRes.text(), /noindex, nofollow/i);

      const protoRes = await fetch(`${base}/prototypes/meja-properti-3d/index.html`);
      assert.equal(protoRes.status, 200);
      assert.match(await protoRes.text(), /noindex, nofollow/i);

      // Dynamic query URLs must have noindex and must not leak sensitive tokens to og:url
      for (const query of ['/?room=ABC123&game=catur', '/?admin=turnamen', '/?tournament=TEST12&claim=secretTok']) {
        const res = await fetch(`${base}${query}`);
        assert.equal(res.status, 200);
        const body = await res.text();
        assert.match(body, /<meta\s+name="robots"\s+content="noindex,\s*nofollow"/i, `${query} must emit noindex`);
        const ogUrlMatch = body.match(/<meta\s+property="og:url"\s+content="([^"]+)"/i);
        assert.ok(ogUrlMatch, `${query} missing og:url`);
        assert.ok(!ogUrlMatch[1].includes('ABC123'), 'Room code leaked into og:url');
        assert.ok(!ogUrlMatch[1].includes('secretTok'), 'Claim token leaked into og:url');
        assert.ok(!ogUrlMatch[1].includes('admin=turnamen'), 'Admin query leaked into og:url');
      }
    } finally {
      manager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('denies AdSense loader by default on non-prod hosts, active gameplay, private queries, kill switch, and essential-only consent', async () => {
    const fontsSrc = await fs.readFile(path.join(PUBLIC_DIR, 'js/core/fonts.js'), 'utf8');
    const context = {
      globalThis: {},
      document: { getElementById: () => null },
      URLSearchParams
    };
    vm.runInNewContext(fontsSrc, context);
    const guard = context.globalThis.__mejaAdsGuard;
    assert.ok(guard && typeof guard.evaluateAdSenseEligibility === 'function');

    const { evaluateAdSenseEligibility } = guard;
    const prodLanding = evaluateAdSenseEligibility({
      hostname: 'mejamain.web.id',
      pathname: '/',
      search: '',
      isPlaying: false,
      isLanding: true
    });
    assert.equal(prodLanding.allowed, true);
    assert.equal(prodLanding.reason, 'eligible_landing');
    assert.equal(evaluateAdSenseEligibility({ hostname: 'localhost', pathname: '/', search: '' }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', search: '?room=XYZ999' }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', search: '?admin=turnamen' }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', search: '?tournament=CUP1' }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', search: '?main=catur' }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', search: '?game=catur' }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', isPlaying: true, isLanding: false }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', isPlaying: false, isLanding: false }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', disableFlag: true }).allowed, false);
    assert.equal(evaluateAdSenseEligibility({ hostname: 'mejamain.web.id', pathname: '/', consentPref: 'essential_only' }).allowed, false);
  });

  it('aligns all frontend sound.js?v= imports to one single cache-buster version', async () => {
    const versions = new Set();
    async function walk(dir) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (/\.(js|html)$/.test(entry.name)) {
          const text = await fs.readFile(fullPath, 'utf8');
          for (const match of text.matchAll(/sound\.js\?v=(\d+)/g)) {
            versions.add(match[1]);
          }
        }
      }
    }
    await walk(PUBLIC_DIR);
    assert.equal(versions.size, 1, `Expected all sound.js?v= imports to share 1 version, found: ${[...versions].join(', ')}`);
  });
});
