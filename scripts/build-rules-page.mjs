import { mkdir, readFile, writeFile } from 'node:fs/promises';

const publicDir = new URL('../public/', import.meta.url);
const source = await readFile(new URL('index.html', publicDir), 'utf8');
const modal = source.split('<!-- RULES MODAL -->')[1]?.split('<!-- CATUR PROMOTION MODAL -->')[0];
if (!modal) throw new Error('Markup buku aturan tidak ditemukan.');

const tabs = [...modal.matchAll(/data-rules-tab="([^"]+)">([^<]+)<\/button>/g)];
const panels = [...modal.matchAll(/<div class="rules-panel" data-rules-panel="([^"]+)"(?: hidden)?>([\s\S]*?)(?=<div class="rules-panel"|$)/g)];
if (!tabs.length || tabs.length !== panels.length) throw new Error('Jumlah tab dan panel aturan berbeda.');

const GAME_SLUGS = {
  memori: 'meja-memori',
  urut: 'urut-kilat',
  'uno-klasik': 'uno-klasik',
  'uno-mercy': 'uno-no-mercy',
  catur: 'catur',
  ludo: 'ludo-kayu',
  snakes: 'ular-tangga',
  'sambung-kata': 'sambung-kata'
};

const chapters = panels.map(([, id, body]) => {
  const tab = tabs.find(([, key]) => key === id);
  const end = body.lastIndexOf('</section>');
  if (!tab || end < 0) throw new Error(`Isi aturan tidak ditemukan: ${id}`);
  return { id, title: tab[2], slug: GAME_SLUGS[id] || id, content: body.slice(0, end + '</section>'.length) };
});

// Keep the actual landing navbar as the single markup source.
const header = source.slice(source.indexOf('<header class="site-header"'), source.indexOf('<!-- Themed Transition Loading Overlay -->'))
  .replace(/src="assets\//g, 'src="/assets/')
  .replace(/class="nav-link is-active"/g, 'class="nav-link"')
  .replace(/class="mobile-nav-link is-active"/g, 'class="mobile-nav-link"')
  .replace(/href="\/aturan.html" class="nav-link"/g, 'href="/aturan.html" class="nav-link is-active" aria-current="page"')
  .replace(/href="\/aturan.html" class="mobile-nav-link"/g, 'href="/aturan.html" class="mobile-nav-link is-active" aria-current="page"')
  .replace(/href="#/g, 'href="/#');
const sharedStyles = source.match(/href="(\/styles\.min\.css\?v=\d+)"/)[1];
const footer = `<footer><div class="bacaan-footer-inner">
  <p class="bacaan-footer-copy">&copy; 2026 Meja Main &middot; Dibuat oleh M Rifki H.</p>
  <nav aria-label="Informasi situs"><a href="/panduan/index.html">Panduan</a><a href="/aturan.html">Aturan</a><a href="/bantuan.html">Bantuan &amp; Kontak</a><a href="/tentang.html">Tentang</a><a href="/privasi.html">Privasi</a><a href="/syarat-ketentuan.html">Syarat &amp; Ketentuan</a><a href="/kredit.html">Kredit &amp; Lisensi</a></nav>
</div></footer>`;
const card = ({ id, title }) => `<a class="rules-game-card" href="/aturan/${id}.html"><span class="rules-game-mark" aria-hidden="true">✦</span><strong>${title}</strong><span>Baca aturan <span aria-hidden="true">→</span></span></a>`;
const breadcrumbJson = (crumbs) => JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: crumbs.map((c, idx) => ({
    '@type': 'ListItem',
    position: idx + 1,
    name: c.name,
    item: `https://mejamain.web.id${c.path}`
  }))
});
const shell = ({ title, description, canonical, content, crumbs }) => `<!doctype html>
<!-- Dibuat dari public/index.html oleh scripts/build-rules-page.mjs. -->
<html lang="id"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="google-adsense-account" content="ca-pub-8407690253451748">
  <title>${title} | Meja Main</title><meta name="description" content="${description}">
  <link rel="canonical" href="https://mejamain.web.id${canonical}">
  <link rel="icon" href="/assets/logo-meja-main.svg" type="image/svg+xml">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Meja Main">
  <meta property="og:title" content="${title} | Meja Main">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="https://mejamain.web.id${canonical}">
  <meta property="og:image" content="https://mejamain.web.id/assets/Bocah%20Chibi/perks-mascot.png">
  <link rel="stylesheet" href="${sharedStyles}">
  <link rel="stylesheet" href="/bacaan.css?v=8">
  <script type="application/ld+json">${breadcrumbJson(crumbs)}</script>
</head><body class="rules-page"><div class="app-shell">${header}<div class="main-stage"><main>${content}</main>${footer}</div></div>
  <script type="module" src="/js/core/rulesPage.js?v=4"></script>
</body></html>`;

const index = shell({
  title: 'Aturan Permainan',
  description: 'Pilih dari 8 permainan aktif Meja Main untuk membaca aturan lengkap, efek kartu, sistem giliran, dan kondisional meja.',
  canonical: '/aturan.html',
  crumbs: [
    { name: 'Beranda', path: '/' },
    { name: 'Aturan Permainan', path: '/aturan.html' }
  ],
  content: `<div class="bacaan-hero"><span class="bacaan-eyebrow">Buku Permainan</span><h1>Aturan 8 Permainan Meja Main</h1><p class="lead">Pilih satu game untuk membuka aturan lengkap dan ilustrasi kartu/bidaknya. Ingin tips menang &amp; contoh ronde? Buka <a href="/panduan/index.html" style="color:#FFE7A6">Panduan Strategi</a>.</p></div>
  <div class="rules-game-grid" aria-label="Pilih aturan game">${chapters.map(card).join('')}</div>`
});
await writeFile(new URL('aturan.html', publicDir), index);
await mkdir(new URL('aturan/', publicDir), { recursive: true });

for (const [index, chapter] of chapters.entries()) {
  const prev = chapters[index - 1];
  const next = chapters[index + 1];
  const content = `<nav class="rules-crumb" aria-label="Jejak halaman"><a href="/">Beranda</a><span aria-hidden="true">›</span><a href="/aturan.html">Aturan</a><span aria-hidden="true">›</span><span aria-current="page">${chapter.title}</span></nav>
  <div class="bacaan-hero"><span class="bacaan-eyebrow">Aturan game ${index + 1} dari ${chapters.length}</span><h1>Aturan ${chapter.title}</h1><p class="lead">Daftar aturan teknis, efek kartu atau bidak, dan ketentuan ${chapter.title} di Meja Main.</p></div>
  <article class="rules-chapter">${chapter.content}<div class="bacaan-actions"><a class="play" href="/?main=${chapter.slug}">Main ${chapter.title}</a><a class="bacaan-secondary-btn" href="/panduan/${chapter.slug}.html">Baca Panduan &amp; Strategi</a></div></article>
  <nav class="rules-page-nav" aria-label="Aturan game lainnya">${prev ? `<a href="/aturan/${prev.id}.html">← ${prev.title}</a>` : '<span></span>'}
    <a href="/aturan.html">Semua aturan</a>${next ? `<a href="/aturan/${next.id}.html">${next.title} →</a>` : '<span></span>'}</nav>`;
  await writeFile(new URL(`aturan/${chapter.id}.html`, publicDir), shell({
    title: `Aturan ${chapter.title}`,
    description: `Pelajari aturan resmi meja ${chapter.title}, aturan giliran, dan daftar efek kartu di Meja Main.`,
    canonical: `/aturan/${chapter.id}.html`,
    crumbs: [
      { name: 'Beranda', path: '/' },
      { name: 'Aturan', path: '/aturan.html' },
      { name: chapter.title, path: `/aturan/${chapter.id}.html` }
    ],
    content
  }));
}
