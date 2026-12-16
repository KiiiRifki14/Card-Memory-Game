# Kesiapan AdSense Meja Main

Email yang diberikan tidak menyebut alasan spesifik. Catat alasan dari menu **Sites** atau **Policy Center** sebelum menilai apakah perubahan ini menjawab hasil review Google.

| Temuan lokal | Perubahan dan bukti |
| --- | --- |
| Aturan lengkap sebelumnya hanya muncul dalam dialog di aplikasi. | Aturan memiliki URL publik dan HTML berisi delapan bab yang dapat dibaca tanpa JavaScript. Navbar, canonical, dan sitemap menunjuk ke `/aturan.html`. Ilustrasi kartu dirender bila JavaScript aktif. |
| Lima nama file unduhan YouTube masih ada di playlist dan direktori publik. | Playlist kini berisi lima trek bawaan. Lima file unduhan dipindahkan ke `referensi/audio-lokal/`, di luar direktori publik. URL salah satu file lama menghasilkan 404 pada server lokal. |
| File verifikasi dan halaman informasi sudah ada. | Ke-14 URL sitemap, `robots.txt`, dan `ads.txt` menghasilkan HTTP 200 di server lokal. ID di `ads.txt` cocok dengan tag akun di beranda. Jalur yang tidak dikenal menghasilkan 404. |
| Pengguna yang memuat ulang bisa kembali ke beranda atau melewati layar transisi buatan. | Uji browser memulihkan katalog, direktori server, rumah turnamen, room UNO yang sama, dan pertandingan solo Meja Memori. |

Pertahankan satu sumber isi aturan di markup dialog dalam `public/index.html`. Setelah mengubah isi tersebut, jalankan `node scripts/build-rules-page.mjs` untuk memperbarui halaman publik.

Google meminta navigasi yang mudah digunakan dan konten yang unik serta bermanfaat. Kebijakan publisher juga mencakup hak penggunaan aset dan melarang penempatan iklan pada halaman tanpa konten yang memadai. [Panduan kesiapan situs](https://support.google.com/adsense/answer/7299563) · [Kebijakan Publisher](https://support.google.com/publisherpolicies/answer/10502938)

Sebelum meminta review ulang, verifikasi hasil deploy dan metode kepemilikan di dashboard. Tinjau hak penggunaan aset yang masih ada, terutama merek, ilustrasi dan audio di luar lima file yang dipindahkan. Tinjau pula aturan pendaftaran dan hadiah turnamen sesuai mekanisme aktual. Kesiapan consent dan penempatan iklan perlu diperiksa saat penayangan disiapkan. Screenshot email dan pemeriksaan lokal belum memverifikasi status review, konfigurasi dashboard, atau hak penggunaan aset.
