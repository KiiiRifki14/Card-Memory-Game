import { mkdir, readFile, writeFile } from 'node:fs/promises';

const publicDir = new URL('../public/', import.meta.url);
const source = await readFile(new URL('index.html', publicDir), 'utf8');
const modal = source.split('<!-- RULES MODAL -->')[1]?.split('<!-- CATUR PROMOTION MODAL -->')[0];
if (!modal) throw new Error('Markup buku aturan tidak ditemukan.');

const tabs = [...modal.matchAll(/data-rules-tab="([^"]+)">([^<]+)<\/button>/g)];
const panels = [...modal.matchAll(/<div class="rules-panel" data-rules-panel="([^"]+)"(?: hidden)?>([\s\S]*?)(?=<div class="rules-panel"|$)/g)];
if (!tabs.length || tabs.length !== panels.length) throw new Error('Jumlah tab dan panel aturan berbeda.');

const chapters = panels.map(([, id, body]) => {
  const tab = tabs.find(([, key]) => key === id);
  const end = body.lastIndexOf('</section>');
  if (!tab || end < 0) throw new Error(`Isi aturan tidak ditemukan: ${id}`);
  return { id, title: tab[2], content: body.slice(0, end + '</section>'.length) };
});

// Keep the actual landing navbar as the single markup source.
const header = source.slice(source.indexOf('<header class="site-header"'), source.indexOf('<!-- Themed Transition Loading Overlay -->'))
  .replace(/src="assets\//g, 'src="/assets/')
  .replace(/class="nav-link is-active"/g, 'class="nav-link"')
  .replace(/class="mobile-nav-link is-active"/g, 'class="mobile-nav-link"')
  .replace(/href="\/aturan.html" class="nav-link"/g, 'href="/aturan.html" class="nav-link is-active" aria-current="page"')
  .replace(/href="\/aturan.html" class="mobile-nav-link"/g, 'href="/aturan.html" class="mobile-nav-link is-active" aria-current="page"')
  .replace(/href="#/g, 'href="/#');
const sharedStyles = source.match(/href="(\/styles.min.css\?v=\d+)"/)[1];
const footer = `<footer><div class="bacaan-footer-inner">
  <p class="bacaan-footer-copy">&copy; 2026 Meja Main</p>
  <nav aria-label="Informasi situs"><a href="/panduan/index.html">Panduan</a><a href="/tentang.html">Tentang dan Kontak</a><a href="/privasi.html">Privasi</a></nav>
</div></footer>`;
const card = ({ id, title }) => `<a class="rules-game-card" href="/aturan/${id}.html"><span class="rules-game-mark" aria-hidden="true">✦</span><strong>${title}</strong><span>Baca aturan <span aria-hidden="true">→</span></span></a>`;
const shell = ({ title, description, canonical, content }) => `<!doctype html>
<!-- Dibuat dari public/index.html oleh scripts/build-rules-page.mjs. -->
<html lang="id"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | Meja Main</title><meta name="description" content="${description}">
  <link rel="canonical" href="https://mejamain.web.id${canonical}">
  <link rel="icon" href="/assets/logo-meja-main.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${sharedStyles}">
  <link rel="stylesheet" href="/bacaan.css?v=7">
</head><body class="rules-page"><div class="app-shell">${header}<div class="main-stage"><main>${content}</main>${footer}</div></div>
  <script type="module" src="/js/core/rulesPage.js?v=3"></script>
</body></html>`;

const index = shell({
  title: 'Aturan Permainan',
  description: 'Pilih game Meja Main dan baca cara bermain, giliran, serta efek kartunya.',
  canonical: '/aturan.html',
  content: `<div class="bacaan-hero"><span class="bacaan-eyebrow">Buku permainan</span><h1>Aturan Permainan</h1><p class="lead">Pilih satu game untuk membuka aturan lengkapnya.</p></div>
  <div class="rules-game-grid" aria-label="Pilih aturan game">${chapters.map(card).join('')}
    <a class="rules-game-card" href="/panduan/meja-properti.html"><span class="rules-game-mark" aria-hidden="true">✦</span><strong>Meja Properti</strong><span>Baca panduan <span aria-hidden="true">→</span></span></a>
  </div>`
});
await writeFile(new URL('aturan.html', publicDir), index);
await mkdir(new URL('aturan/', publicDir), { recursive: true });

for (const [index, chapter] of chapters.entries()) {
  const prev = chapters[index - 1];
  const next = chapters[index + 1];
  const content = `<nav class="rules-crumb" aria-label="Jejak halaman"><a href="/aturan.html">Aturan</a><span aria-hidden="true">›</span><span aria-current="page">${chapter.title}</span></nav>
  <div class="bacaan-hero"><span class="bacaan-eyebrow">Aturan game ${index + 1} dari ${chapters.length}</span><h1>${chapter.title}</h1><p class="lead">Cara bermain dan ketentuan ${chapter.title} di Meja Main.</p></div>
  <article class="rules-chapter">${chapter.content}</article>
  <nav class="rules-page-nav" aria-label="Aturan game lainnya">${prev ? `<a href="/aturan/${prev.id}.html">← ${prev.title}</a>` : '<span></span>'}
    <a href="/aturan.html">Semua game</a>${next ? `<a href="/aturan/${next.id}.html">${next.title} →</a>` : '<span></span>'}</nav>`;
  await writeFile(new URL(`aturan/${chapter.id}.html`, publicDir), shell({
    title: `Aturan ${chapter.title}`,
    description: `Pelajari cara bermain ${chapter.title}, aturan giliran, dan efek kartu di Meja Main.`,
    canonical: `/aturan/${chapter.id}.html`,
    content
  }));
}
