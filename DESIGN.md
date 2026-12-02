# DESIGN.md - Meja Main

## Design Read
Platform multi-permainan meja **Meja Main** (Landing Page + Arena Pilih Game + Lobi Terpisah + Kanvas **Meja Memori** & **Urut Kilat**), bergaya **Petualangan Kartu Kayu** sesuai referensi visual: latar ilustrasi kedai kayu penuh tanpa kotak pembatas di Hero, kontainer layar lebar proporsional (`width: min(94vw, 1600px)`), papan kayu walnut serat horizontal `#3A2415`, bingkai ek `#8A5A30`, kain felt hijau hutan `#1F4D36`, kertas linen anyaman `#FBF1DE`, dan tombol 3D kuning amber `#F5B83D` bebas neon, dial **ENERGY 3 / RHYTHM 3 / MOTION 3**.

## Tata Letak Layar Lebar & Anti-Kosong
- **Proporsi Laptop/Desktop Lebar**: Seluruh kontainer utama (`.site-header-inner`, `.band-inner`, `.hub-shell`, `.desk-shell`) menggunakan `width: min(94vw, 1600px)` sehingga layar laptop penuh terisi proporsional tanpa ruang kosong berlebihan di kiri-kanan.
- **Hero Full-Bleed Tanpa Kotak**: Ilustrasi `hero-mascot.png` ditempatkan menyatu penuh sebagai latar kanan Hero (`.hero-backdrop-art` dengan `mask-image` gradasi halus ke arah teks kiri dan bibir meja kayu `.hero-ledge` di bawah), menggantikan motif garis-garis kayu vertikal lama.
- **Lobi Padat & Terpisah**: `.workspace-grid` menggunakan `align-items: start` tanpa penguncian tinggi `100dvh` agar panel kiri tidak pernah melar menjadi kotak cokelat kosong panjang; halaman **Buat Room Baru** (`#online-setup-wrap`) dan **Masuk Room** (`#join-room-stage`) dipisahkan penuh.

## Aset Ilustrasi (`public/assets/`)
- `public/assets/hero-banner.webp`: Banner penuh bergaya WebP ringan (36 KB) berisi dinding kayu kedai di sisi kiri dan maskot berhoodie hijau hutan, meja felt berkaru, serta lentera kuningan di sisi kanan.
- `public/assets/perks-mascot.png`: Ilustrasi maskot bertopang dagu bersama piala emas yang bertumpu di bibir meja kayu (`.perks-table-ledge`) pada pita Keunggulan berlatar felt hijau hutan `#1F4D36`.
- `public/assets/boardgame-corner.png`: Ilustrasi sudut papan permainan kayu, bidak merah, dan dadu yang menempel rapi di pojok kanan bawah kartu **Ular Tangga & Ludo** (`Segera Hadir`).

## Palet Warna & Tekstur Material
| Peran | Token CSS | Hex | Catatan Kontras |
| --- | --- | --- | --- |
| Papan Kayu Walnut Gelap (Header, Hero, Footer) | `--wood-deep` | `#3A2415` | Serat kayu horizontal lembut; teks `--ink-on-dark` (`#FBF1DE`, >12:1) |
| Kayu Walnut Sedang & Ek | `--wood-mid` / `--wood-oak` | `#5A3A21` / `#8A5A30` | Bingkai meja, bibir meja (`.hero-ledge`, `.perks-table-ledge`), & lencana |
| Meja Felt Hijau Hutan (Arena & Pita Keunggulan) | `--felt-deep` | `#1F4D36` | Tekstur `--felt-fx` dengan sorot lampu meja |
| Kertas Linen Dasar & Kartu | `--linen-ground` / `--linen-surface` | `#FBF1DE` / `#FFFAF0` | Tekstur anyaman `--linen-fx` dengan `--ink-primary` (`#2B1A0F`, >13:1) |
| Aksen Kuning Amber 3D (CTA Utama) | `--brass` / `--brass-dark` | `#F5B83D` / `#C68A14` | Teks selalu `--brass-ink` (`#2B1A0F`, >9:1) |
| Tag Status Live & Segera Hadir | `--success-bg` / `--success-text` | `#D8ECD5` / `#1C4A2D` | Pill kontras tinggi (>7.8:1) |

## Tipografi
- **Display, Judul, Angka Skor & Nomor Kartu**: `Baloo 2` (weights 600, 700, 800), dilengkapi `font-variant-numeric: tabular-nums`.
- **Teks Isi & Kontrol**: `Nunito` (weights 400, 600, 700, 800).
- **Hirarki**: Satu `<h1>` utama di beranda dengan sorotan emas pada frasa inti (`<em>`), tanpa tanda em dash pada seluruh kode maupun antarmuka.

## Dial & Koreografi Animasi (`ENERGY 3 / RHYTHM 3 / MOTION 3`)
- **Overlay Transisi Loading (`#loading-overlay`)**: Animasi 3 kartu kayu memantul bergantian + bilah progres emas saat berpindah dari Beranda ke **Arena Pilih Game** maupun lobi permainan, otomatis dilewati bila `prefers-reduced-motion: reduce` aktif.
- **Tombol 3D Taktil & Scroll-Reveal**: Gradien lembut dengan bibir bevel bawah 4px (`0 4px 0`), kartu kipas mengambang di katalog, dan `IntersectionObserver` (`[data-reveal]`).
- **Kanvas Permainan**: Gelombang bagi kartu (`_triggerDealWave`), pantulan kilau kartu terbuka, gelombang kejut pasangan cocok, pulsa kartu `INTIP`, callout meja (`#table-callout`), dan hotkey skill `1`-`3`.
