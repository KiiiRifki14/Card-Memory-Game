# Studio Meja Properti 3D

Jalankan server Meja Main seperti biasa (`npm start`), lalu buka:

http://localhost:3000/prototypes/meja-properti-3d/index.html

Halaman statis ini juga dilayani backend Rust melalui URL yang sama. Tidak dimasukkan ke katalog produksi; flag dan engine Meja Properti tetap dipertahankan.

## Ruang lingkup

- Papan 40 petak mengambil metadata `BOARD` existing tanpa mengubahnya.
- Kota mini prosedural orisinal: sungai, jembatan, jalan, bangunan, menara pandang, pepohonan, bianglala, perahu, meja kayu.
- Kamera orbit/zoom dengan mouse, sentuh, tombol dan keyboard. Pilih petak lewat papan atau dropdown; warna pion, animasi penjelajahan, siang/senja, mode ringan.
- Render hanya saat tampilan berubah / pion bergerak; piksel dibatasi 2x dan mode ringan 1x. WebGL 2 diperlukan.
- Mode jelajah tetap merupakan studi visual. Tombol Buka meja bermain hanya aktif jika /api/health menunjukkan server Rust property enabled + storeReady. Mode pertandingan memakai controller dan PropertyOnlineClient existing: hasil dadu, transaksi, keputusan, bot, reconnect dan saldo tetap server-authoritative. Katalog utama masih memakai renderer 2D default.
- Renderer 3D dipasang langsung ke DOM melalui boardFactory opsional, tanpa iframe/perubahan CSP. Pion, kepemilikan, hipotek dan bangunan mengikuti public DTO. Tombol avatar membuka detail uang dan properti publik pemain; aset, kartu dan perdagangan memakai panel existing. Chat/mic tidak dipasang di studio terpisah; tombol tanpa provider disembunyikan.
- Empat karakter fullbody dari aset existing dapat dipilih dan disimpan lokal. Hanya portrait diri sendiri yang dikustom di HUD; pilihan belum disinkronkan ke lawan dan belum mencakup editor rambut/pakaian atau model karakter 3D.
- Belum merupakan tolok ukur performa HP fisik. Tetap butuh pengujian perangkat sebelum integrasi produksi.

## Dependensi terisolasi

Three.js **0.170.0**, MIT, disimpan lokal di `vendor/three.module.min.js`; lisensi di `vendor/THREE-LICENSE.txt`. Sumber: https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js dan https://cdn.jsdelivr.net/npm/three@0.170.0/LICENSE. Tidak mengubah package.json, Cargo.toml, CSP server, atau memerlukan akses CDN saat menjalankan renderer. Font mengikuti Baloo 2 / Nunito via Google Fonts dengan fallback lokal. Renderer kini membatasi pixel ratio 2x (mode ringan 1x), bayangan2048 dan kaca emissive saat senja. Belum fotorealistis atau benchmark perangkat fisik.

Pola ES module mengikuti dokumentasi https://threejs.org/manual/pages/installation.html. Library dipilih versi tetap untuk reproduksibilitas, bukan klaim sebagai versi terbaru. CSS lokal khusus prototipe, tidak mengubah styles.css global.


## HUD pertandingan ringkas (studio)

Mode pertandingan memakai opsi `presentation: 'studio'` pada controller. Katalog utama tetap memakai presentasi klasik. Referensi pengguna diambil susunannya; palet tetap kayu, hijau felt, linen, dan kuningan Meja Main. Header studio disembunyikan saat bermain. Aset, perdagangan, kartu, kode room, aturan, layar penuh, menyerah, keluar, dan kembali ke studio ada di hamburger. Kembali ke lobi hanya tersedia untuk host sesudah hasil sesuai kontrak server existing.

Lineup memakai `turnOrder`; roster memakai identitas `seat`. Panel diri menampilkan karakter dan saldo; detail lawan disimpan di disclosure Pemain dan klik avatar. Shortcut sertifikat hanya muncul ketika punya properti. Tombol lempar hanya tampil saat aksi legal dan hasil dadu berasal dari server. Panel keputusan menggunakan adapter existing. Chat/audio standalone masih belum memiliki provider, jadi tidak menampilkan tombol kosong.

Mobile memakai layout landscape: portrait memutar permukaan pertandingan melalui CSS; ketika perangkat diputar ke landscape, layout mengikuti viewport normal. Menu Layar penuh mencoba orientation lock jika browser mendukung; fallback CSS tetap tersedia. Container queries menyusun HUD sesuai ukuran permukaan game, termasuk saat diputar. Ini belum benchmark perangkat fisik.
