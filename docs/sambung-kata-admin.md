# Kamus Sambung Kata

Panel **Admin Kamus** membutuhkan kunci `FEEDBACK_ADMIN_KEY` yang sama seperti sebelumnya.

## CSV

1. Pilih **Unduh Semua Kata** untuk seluruh kamus, termasuk status moderasi. Filter dan nomor halaman tidak membatasi unduhan ini.
2. Pilih **Unduh Kategori** untuk ID, nama tampilan, dan jumlah kata setiap kategori.
3. Berikan kedua berkas tersebut beserta **Template CSV** kepada penyusun kosakata. Kolom wajib adalah `word` dan `categories`.
4. Pilih berkas CSV. Panel menampilkan kesalahan baris atau ringkasan isi sebelum tombol **Impor CSV** diaktifkan.
5. Tekan **Impor CSV**. Panel melaporkan kata baru, kata diperbarui, dan kata dilewati. Jika jaringan terputus, kata yang sudah masuk tetap tersimpan; berkas yang sama boleh diimpor ulang.

CSV menggunakan UTF-8 dan header berbahasa Inggris agar mudah dikerjakan di spreadsheet atau oleh AI lain. Koma, tanda kutip, dan baris baru dalam arti kata didukung. CSV bertanda pemisah titik koma juga diterima. Beberapa kategori dipisahkan dengan `|` di dalam satu sel.

Contoh:

```csv
word,categories,language,region,meaning,status,categoryLabels,source,isSlang,isProperNoun,isOffensive
anyaman,KERAJINAN,id,,Hasil menganyam,VERIFIED,Kerajinan Tangan,admin-csv,false,false,false
ngulik,SLANG|TECH,id,,Mempelajari secara mendalam,VERIFIED,Bahasa Gaul / Slang|Teknologi,admin-csv,true,false,false
```

ID kategori menggunakan huruf kapital, angka, dan garis bawah, diawali huruf; maksimal 48 karakter. Kategori baru muncul di filter admin serta pilihan kategori Solo/Lokal/Room yang memakai backend Node. `categoryLabels` berisi nama tampilan dalam urutan yang sama dengan `categories`. Tanpa label, ID dipakai sebagai nama tampilan.

Status adalah `VERIFIED`, `PENDING`, `BLOCKED`, atau `REJECTED`. Impor memperkaya kategori dan informasi yang belum terisi pada kata lama; status moderasi kata lama tetap dipertahankan. Gunakan tombol moderasi untuk memulihkan kata yang diblokir. Impor CSV bukan cadangan database lengkap: statistik, audit, dan sesi room tidak termasuk.

Batas satu berkas: 15 MB / 50.000 kata. Permintaan impor dibagi menurut ukuran byte agar tetap di bawah batas HTTP 16 KB. Bulk JSON tetap tersedia.

## Ketikan dan hasil pertandingan

Pada room online, pemain dapat melihat draf kata pemain yang sedang mendapat giliran. Draf dikirim maksimal sekali tiap 250 ms, dibatasi panjangnya, tidak mengubah skor atau timer, dan menghilang saat giliran berubah atau tidak ada pembaruan selama 3 detik. Fitur ini tersedia pada transport Node REST/SSE maupun Rust WebSocket.

Sesi pemain yang terputus setelah hasil akhir disimpan selama room masih ada. Memasukkan kode room yang sama memakai identitas dan token sesi yang tersimpan di tab tersebut. Tombol Kembali browser saat hasil terbuka mempertahankan hasil, bukan keluar dari room. Jika host kembali ke lobi, hasil tetap terlihat sampai pemain menutupnya dengan tombol hasil.

## Penyimpanan

Backend Node memakai **SQLite** bawaan `data/sambung-kata-dictionary.sqlite` sebagai indeks lokal yang cepat. Lokasinya dapat diubah dengan `SAMBUNG_KATA_DB_PATH`. Jika `SAMBUNG_KATA_DATABASE_URL` diisi dengan URI PostgreSQL Supabase, perubahan kata, kategori, konfigurasi, audit, dan statistik pemain juga dicatat di Supabase. Saat server mulai, perubahan itu dipulihkan dari Supabase sebelum port dibuka. Impor admin menunggu konfirmasi penulisan Supabase sebelum dinyatakan berhasil. Room dan pertandingan online aktif tetap disimpan dalam memori proses dan hilang saat server dimulai ulang.

Untuk Render, tambahkan `SAMBUNG_KATA_DATABASE_URL` sebagai environment variable layanan web. Ambil URI **Session pooler** dari tombol **Connect** di Supabase, lalu isi password database di URI tersebut. Gunakan port yang tertera pada URI, biasanya 5432. Simpan URI hanya di environment variable atau `.env` lokal yang diabaikan Git. Koneksi memverifikasi sertifikat server memakai CA Supabase yang disertakan di `server/certs/`. Dockerfile memasang driver PostgreSQL saat build. Saat dijalankan langsung dengan `npm start`, server membaca `.env` lokal jika tersedia.

Tabel `sambung_kata_overlay` dibuat otomatis dan RLS diaktifkan tanpa kebijakan akses publik. File SQLite bawaan tetap berisi kamus dasar; tabel Supabase menyimpan perubahan setelah koneksi diaktifkan. Ekspor CSV lama tidak otomatis masuk ke Supabase, jadi impor ulang berkas yang sebelumnya hilang setelah koneksi diuji. Pada server produksi, perubahan admin ditolak bila penyimpanan Supabase belum terhubung agar impor tidak kembali hilang diam-diam.

Tanpa `SAMBUNG_KATA_DATABASE_URL`, berkas SQLite di filesystem deployment sementara tidak menjamin data hasil impor bertahan setelah instance diganti. Unduh CSV sebagai cadangan kosakata. Backend Rust memiliki implementasi kamus terpisah dari admin SQLite Node; fitur CSV dan sinkronisasi Supabase ini dipasang pada backend Node yang digunakan deployment saat ini.
