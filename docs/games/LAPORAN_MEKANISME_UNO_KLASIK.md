# Mekanisme UNO di Meja Main

UNO tersedia untuk 2–6 kursi. Pemain dapat melawan bot, bermain bergiliran pada satu layar, atau masuk ke room online. Mode satu layar menyembunyikan tangan hingga pemain berikutnya mengonfirmasi giliran. Host mengatur kapasitas, pengisian kursi bot, dan aturan sebelum pertandingan. Server memvalidasi aksi online dan hanya mengirim identitas kartu tangan kepada pemiliknya.

## Varian

| Varian | Dek | Aturan |
| --- | --- | --- |
| Klasik | 108 kartu | Tantangan Wild +4, ambil satu, penalti UNO, dan tumpuk kartu yang bisa diaktifkan |
| No Mercy | 174 kartu pada skala penuh | Tumpuk berjenjang, aturan 0/7, batas Mercy, Skip Everyone, Discard All, dan Wild Roulette |
| Kustom | Klasik, Extreme 227, atau No Mercy | Atur kartu awal, kartu pembuka, timer, tumpuk, jumlah kartu plus, skoring dan kondisi akhir |

Skor ronde berasal dari nilai kartu yang tersisa. Kartu angka mengikuti nominalnya, kartu aksi berwarna bernilai 20 dan Wild bernilai 50. Mode batas Mercy dapat mengeliminasi pemain saat tangan mencapai batas. Mode Sisa 1 Kalah memerlukan sedikitnya tiga kursi dan melanjutkan permainan hingga hanya satu pemain tersisa.

## Alur giliran

1. Mainkan kartu yang cocok dengan warna atau nilai aktif, atau gunakan kartu Wild yang legal.
2. Jika perlu, pilih warna atau jawab tantangan Wild +4 sebelum giliran berikutnya berjalan.
3. Pemain dapat mengambil kartu, lalu memainkan atau menyimpan kartu hasil ambil jika aturan mengizinkan.
4. Deklarasikan UNO saat tersisa satu kartu. Lawan bisa menangkap deklarasi yang terlambat. Beberapa kartu aksi memberi jendela tangkap dua detik sebelum efek otomatis diterapkan.

Kartu 0 merotasi tangan pemain aktif. Saat aturan 0/7 dinyalakan, kartu 7 menukar tangan dengan pemain aktif berikutnya. Opsi pemilihan manual mengizinkan pemain memilih target aktif lain.

Opsi Jump-In tersedia di solo dan online. Pemain dapat menyela pada fase permainan yang terbuka dengan kartu berwarna yang sama persis jenis dan warnanya dengan kartu teratas. Mode satu layar menonaktifkan opsi ini untuk menjaga kerahasiaan tangan selama serah-perangkat.

Skip Everyone memberi pelaku giliran lagi, Discard All melepas seluruh kartu dengan warna yang sama, dan Wild Roulette menggali hingga warna yang dipilih muncul atau aturan Mercy menghentikannya.

## Implementasi

- [Engine JavaScript](../../public/games/uno-klasik/engine.js), [dek](../../public/games/uno-klasik/cards.js), [runner lokal](../../public/games/uno-klasik/localRunner.js), dan [kanvas meja](../../public/games/uno-klasik/tableCanvas.js).
- [Klien online](../../public/games/uno-klasik/onlineClient.js), [engine Rust](../../backend-rust/src/games/uno.rs), dan [pengelola room Node.js](../../server/games/uno-klasik/roomManager.js).
- Rust mengirim state lewat WebSocket. Node.js menerima aksi HTTP dan menggunakan tiket SSE sekali pakai untuk membuka stream. Aksi yang mengubah state membawa versi yang diharapkan saat diperlukan.
- [Tes Klasik](../../tests/unoKlasik.test.js) dan [tes No Mercy](../../tests/unoNoMercy.test.js) mencakup komposisi dek, aksi, fase khusus, dan room.

Musik latar mengikuti playlist sistem. Klip announcer UNO memakai aset di [public/assets/Audio/uno](../../public/assets/Audio/uno/).
