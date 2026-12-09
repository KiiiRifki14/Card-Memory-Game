# Sistem Visual Meja Main

Identitas Petualangan Kartu Kayu membingkai enam permainan, Arena, dan Mini Turnamen. Kayu walnut, kain felt hijau, kertas linen, dan aksen kuningan membedakan permukaan permainan, konten baca, dan kontrol utama.

| Peran | Contoh token | Warna |
| --- | --- | --- |
| Kayu gelap | `--wood-deep` | `#3A2415` |
| Bingkai ek | `--wood-oak` | `#8A5A30` |
| Felt | `--felt-deep` | `#1F4D36` |
| Linen | `--linen-ground` | `#FBF1DE` |
| Kuningan | `--brass` | `#F5B83D` |

Baloo 2 dipakai untuk judul dan angka. Nunito dipakai untuk teks dan kontrol. Font fallback memuat penyesuaian metrik. [fonts.js](public/js/core/fonts.js) mengaktifkan stylesheet secara bertahap.

## Layar dan aset

- Beranda memakai ilustrasi maskot dan kedai kayu. Arena menampilkan enam permainan aktif. Ilustrasi hero berformat WebP ada di [Bocah Chibi](public/assets/Bocah%20Chibi/), termasuk versi lanskap dan potret.
- Setiap permainan memakai halaman persiapan dan meja sendiri. Game dengan room online memiliki direktori, alur masuk, dan lobi. Turnamen memakai halaman detail dengan tab ringkasan, peserta, bagan, hasil, dan hadiah.
- Layar sempit menggunakan drawer navigasi. Meja bermain mengecilkan bilah atas agar kanvas tetap luas. Permainan kartu menyediakan tata letak lanskap.
- Fokus keyboard terlihat, dialog menyediakan label, perubahan penting memakai status yang dapat diumumkan, dan UNO menggabungkan warna dengan ikon geometris. Reduced motion menekan animasi non-esensial.

## Sumber implementasi

[public/index.html](public/index.html) memuat layar, dialog, dan CSS kritis. [public/styles.css](public/styles.css) adalah sumber CSS. `node scripts/minify-css.mjs` membentuk stylesheet yang dipakai browser. [ruleCardsRenderer.js](public/js/core/ruleCardsRenderer.js) menggambar ilustrasi kartu katalog dan buku aturan.

[heroPreview.js](public/js/core/heroPreview.js) menyimpan implementasi pratinjau kanvas lama. Hero aktif menggunakan ilustrasi WebP dan markup di `index.html`. [registry.js](public/games/registry.js) menyediakan metadata yang dipakai filter Arena.
