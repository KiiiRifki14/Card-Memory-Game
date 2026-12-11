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

## Komponen UI bersama

`public/js/core/uiComponents.js` mengaktifkan pola bersama pada halaman persiapan, lobi, dan Cari Server melalui `initializeSharedUi()`. Elemen dinamis juga diproses saat masuk DOM. Gunakan markup berikut untuk halaman baru:

- `.desk-subbar` untuk navigasi halaman; tombol di dalamnya menerima `.ui-back-button`.
- `.game-lobby-header` untuk judul halaman; heading memakai Baloo 2 dengan skala 1.4–1.8rem.
- `.config-block` dengan `.block-label` untuk satu pengaturan; tata letak dan jarak memakai `.ui-setting`.
- `.field select` di dalam `.desk-shell` untuk dropdown bertema; di luar shell gunakan `data-ui-select`. Komponen mempertahankan select asli, nilai, status disabled, dan event input/change. Multiple select tetap native. Opsi baru otomatis disinkronkan; setelah mengubah `.value` melalui JavaScript kirim event change agar label ikut diperbarui.

Dropdown memakai Tab/Enter untuk membuka dan memilih, panah atas/bawah serta Home/End untuk berpindah opsi, dan Escape untuk menutup. Untuk markup dinamis yang harus segera siap panggil `applySharedUi(root)`. Aturan visual berada di `public/styles.css`; hindari menambahkan salinan dropdown atau ukuran heading khusus per game.

[public/index.html](public/index.html) memuat layar, dialog, dan CSS kritis. [public/styles.css](public/styles.css) adalah sumber CSS. `node scripts/minify-css.mjs` membentuk stylesheet yang dipakai browser. [ruleCardsRenderer.js](public/js/core/ruleCardsRenderer.js) menggambar ilustrasi kartu katalog dan buku aturan.

[heroPreview.js](public/js/core/heroPreview.js) menyimpan implementasi pratinjau kanvas lama. Hero aktif menggunakan ilustrasi WebP dan markup di `index.html`. [registry.js](public/games/registry.js) menyediakan metadata yang dipakai filter Arena.
