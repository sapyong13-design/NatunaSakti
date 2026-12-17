# NatunaSakti v0.2.4

NatunaSakti adalah aplikasi kerja internal untuk membantu Pengadilan Negeri Natuna memantau data perkara, jadwal sidang, putusan, laporan akurasi SIPP, dan administrasi kasir.

Aplikasi ini dibuat agar pekerjaan yang sebelumnya perlu dicek satu per satu dapat dikumpulkan dalam satu tempat. Pengguna dapat melihat data perkara, memperbarui data dari SIPP, membuka detail jadwal sidang dan putusan, lalu membuat laporan bulanan atau mingguan dari template yang sudah disiapkan.

> **Panduan deploy, akses server CentOS, bind mount `/home/opt`, sertifikat HTTPS, dan operasional lengkap ada di [HANDOFF.md](HANDOFF.md).**

## Untuk Apa Aplikasi Ini?

NatunaSakti membantu petugas kepaniteraan dan administrasi untuk:

- melihat daftar perkara yang tersimpan;
- menyinkronkan data perkara dari SIPP PN Natuna;
- memantau jadwal sidang setiap perkara;
- melihat ringkasan putusan, seperti tanggal putusan, status putusan, denda, lama penjara, dan apakah data pihak disamarkan;
- membuat laporan akurasi SIPP bulanan dan mingguan;
- menyimpan riwayat laporan yang pernah dibuat;
- mengelola rekap kasir dan dokumen penutupan kas.

## Fitur Utama

### Dashboard Perkara

Dashboard menampilkan ringkasan perkara dalam bentuk yang mudah dipantau. Pengguna dapat mencari perkara, memfilter berdasarkan jenis atau status, melihat statistik, dan membuka detail perkara tanpa berpindah halaman.

Register perkara memakai delapan kolom terpisah: nomor urut, nomor/jenis perkara, nama pihak, klasifikasi, tanggal register singkat, status, hari proses, dan checklist anonimisasi. Baris utama tetap ringkas; tombol **Semua pihak** membuka rincian nama lengkap per peran dalam baris lebar di bawahnya, tanpa mengganti nama atau membuka panel detail. Klik nomor untuk detail perkara. Header tetap terlihat saat tabel digulir; layar kecil mengubah setiap baris menjadi susunan berlabel tanpa gulir horizontal. Mode rapat/lega tetap tersedia.

Pada detail perkara tersedia:

- informasi pokok perkara;
- jadwal sidang;
- status sidang;
- tab putusan;
- tombol refresh jadwal dan putusan dari SIPP.

### Sinkronisasi SIPP

Aplikasi membaca seluruh data perkara, jadwal sidang, dan putusan dari database SIPP lokal melalui SSH tunnel dengan akun khusus read-only. Nama pihak ditampilkan sesuai sumber DB; checklist Anonimisasi mengikuti flag publikasi terpisah, tanpa mengganti nama. Sinkron tidak menulis ke database SIPP dan tidak memakai scraping publik.

Hasil sinkron disimpan atomik di database lokal. Jika sumber tidak terjangkau, cache sebelumnya dipertahankan. Persyaratan akses dan batas keamanan tersedia di [docs/SIPP_SYNC.md](docs/SIPP_SYNC.md).

### Monitoring EIS

Di sidebar **Monitoring**, pilih **Monitoring EIS** untuk membuka penilaian resmi [EIS Badilum PN v3](https://evaluasi.badilum.mahkamahagung.go.id/evaluasi3) untuk PN Natuna, PT Kepulauan Riau, seluruh kategori dan kelas. Satu periode selalu satu bulan, default bulan berjalan (WIB). Backend membaca data publik Badilum tanpa Chromium, satu kali percobaan otomatis per hari untuk bulan berjalan. Tombol **Muat Ulang** juga bisa mengambil periode lampau. Jika pengambilan gagal, snapshot terakhir periode yang sama tetap tersedia.

Di tab **Kinerja**, **Kepatuhan**, **Kelengkapan**, dan **Kesesuaian**, klik angka **Tidak** untuk melihat pemeriksaan cache SIPP lokal dan membuka detail perkara. Tab **Konversi** menampilkan nilai resmi. Temuan lokal bukan daftar perkara resmi EIS; indikator tanpa data pendukung yang cukup ditandai belum dapat diperiksa, bukan nol. Modul EIS hanya membaca situs resmi untuk angka agregat dan tidak mengirim data perkara lokal ke situs tersebut. Sinkronisasi database SIPP melalui SSH tetap terpisah.

Untuk **Pencatatan Saksi** dan **Dokumen Elektronik Berita Acara Sidang (BAS)**, rincian membaca langsung SIPP lokal lewat SSH. Daftar saksi memakai tanggal input awal dan memisahkan kelengkapan kolom inti dari catatan tanya-jawab; bila `Jumlah` sama dengan EIS dan seluruh perkara sudah bersaksi di lokal sementara `Sesuai` EIS lebih rendah, drawer memberi keterangan bahwa data menunggu sinkronisasi ke web EIS. Daftar BAS memakai tanggal sidang, menampilkan nama berkas, status format (`PDF` vs non-PDF), isian terstruktur, dan rujukan unggahan secara terpisah, serta menandai jadwal hari ini dan mendatang. Jumlah BAS dihitung dari berkas yang tanggal unggahnya tidak melewati waktu snapshot EIS, dan BAS untuk sidang yang belum terlaksana dihitung `Tidak`; aturan ini cocok dengan angka resmi 12 bulan 2026 dan tetap cocok saat waktu unggah digeser ±12 jam. Waktu unggah diambil dari epoch pada nama berkas SIPP karena SIPP tidak menyimpan kolomnya; sekitar 5% berkas (33 dari 617 pada 2026) membawa epoch tepat 12 jam lebih awal dari jam SIPP, sehingga jamnya ditampilkan sebagai perkiraan. Rujukan unggahan tidak membuktikan keberadaan fisik berkas atau penerimaan oleh MIS. Jika koneksi gagal, daftar jadwal cache tetap ditampilkan sebagai pembanding, tanpa menebak status.

Penghitung **Jumlah / Sesuai / Tidak** di dialog selalu berasal dari snapshot resmi Badilum. Untuk saksi, pembanding lokal memakai jadwal pada bulan terpilih yang agendanya menyebut saksi dan mengecek apakah perkara tersebut punya catatan saksi bernama. Angka bisa cocok tanpa membuktikan identitas perkara resmi. Daftar semua entri yang diinput bulan itu tersedia terpisah dan tidak dihitung sebagai jumlah EIS.

Filter **Ada ‘Tidak’** menampilkan indikator yang mempunyai angka ketidaksesuaian di snapshot resmi, dan filter **Belum sama** menampilkan indikator/sub-bagian yang masih bertier **Mendekati** (kuning) atau **Belum sama** (merah) pada peta keselarasan `backend/lib/eisParity.js` (selisih hitung ulang juga diringkas pada tab **Konversi** lewat `GET /api/eis/score`). Daftar lokal saksi dan BAS memisahkan **Perlu dicek** (tanggal sudah lewat dan bukti lokal belum tercatat atau tidak dikenali, BAS yang diunggah sebelum tanggal sidang / *early upload*, BAS bukan PDF, ditambah BAS yang diunggah untuk sidang yang belum terlaksana), **Sudah lewat**, **Hari ini**, dan **Mendatang**. Apabila terjadi selisih karena jumlah baris MIS di Badilum lebih besar dari SIPP lokal (`excess`, misalnya pada `perkara_jadwal_sidang`), drawer langsung menampilkan banner penjelasannya. Pengelompokan ini bukan kriteria Badilum: waktu pengambilan snapshot bukan batas waktu data yang dinilai EIS, dan tanggal lewat tidak membuktikan sidang terlaksana.

**Kepatuhan** memiliki pembanding SIPP lokal untuk 27 indikator (35 rincian termasuk subindikator banding, kasasi, dan PK). Rincian tetap bisa dibuka ketika angka resmi nol atau kosong. NatunaSakti membaca data bulan terpilih saat dialog dibuka dan memisahkan **Perlu dicek**, **Memenuhi cek lokal**, dan **Belum bisa dinilai**. Setiap catatan menunjukkan tanggal acuan dan pembanding. Pembacaan memakai data SIPP langsung, bukan batas sinkron cache lokal; peristiwa yang bertanggal sama atau sesudah snapshot EIS ditandai **Belum bisa dinilai**, dan batas tanggal manual tersedia lewat parameter `asOf=YYYY-MM-DD`. Aturan 1×24 jam tidak menebak jam yang hilang; penerbitan salinan tidak dianggap bukti TTE. Unggah putusan dan penundaan sidang menggunakan log tindakan SIPP yang bisa dihubungkan ke perkara, bukan timestamp perubahan umum. Pembanding lokal tidak mengubah angka resmi dan tidak membuktikan identitas temuan MIS.

**Kelengkapan** dan **Kesesuaian** memakai pola rincian yang sama untuk pemeriksaan rujukan dokumen, laporan mediasi/diversi, relaas, kalender persidangan, anonimisasi, agenda, publikasi pihak (SK KMA 2-144/2022 berdasarkan tanggal pendaftaran), BHT, penahanan, sisa biaya, dan arsip. Untuk unggahan **Kelengkapan**, drawer menampilkan nama berkas dan memeriksa ekstensinya agar berkas non-PDF (`.docx`/`.doc`/`.rtf`) langsung terlihat pada banner peringatan maupun tiap baris tanpa mengubah angka `Sesuai`/`Tidak` EIS. Pemeriksaan hanya menyatakan data lokal memenuhi syarat yang bisa dibuktikan, misalnya rujukan dokumen ada atau sisa panjar sudah nol; isi dokumen dan dasar anonimisasi tidak disimpulkan; kohort anonimisasi memakai putusan bertanda tidak dipublikasikan atau perkara anak (wajib anonimisasi). Sinkronisasi SIPP Web dan Data Center MARI adalah penilaian tingkat satker, bukan daftar perkara, dan tidak lagi ditandai sebagai ketidaksamaan.

**Verifikasi Dokumen Elektronik E-Litigasi** hanya menampilkan angka resmi. Badilum tidak menampilkan rincian entri pada indikator itu; hitungan bundel SIPP berdasarkan tanggal input tidak mereproduksi jumlah EIS Januari–Oktober 2026. Bundel tidak memuat tanggal verifikasi dan tidak ditampilkan sebagai daftar yang dinilai.

### Si Cepu (Sistem Informasi Cek Entri dan Pengingat Urusan)

Pilih **Monitoring → Si Cepu** untuk memantau kelengkapan input SIPP perkara yang bersidang hari ini (`H+0`) dan hari kerja sebelumnya (`H-1`). NatunaSakti menyinkronkan jadwal sidang beserta status entrinya dari SIPP setiap **10 menit** pada hari kerja (Senin–Jumat jam kerja, melewati hari libur nasional) dan dapat sekaligus memperbarui cache perkara penuh.

- **Aturan pasca-sidang yang diperiksa:** penundaan/jadwal sidang berikutnya (`1×24 jam`), unggah Dokumen Elektronik BAS wajib `.pdf` (tidak lebih awal dari hari sidang), pencatatan saksi & tanya-jawab (bila agenda menyebut saksi), input & e-doc (`.pdf`/`.rtf`/`.doc`/`.docx`) tuntutan, putusan akhir + e-doc (`.pdf`/`.rtf`/`.doc`/`.docx`) + anonimisasi 2-arah (termasuk deteksi berkas duplikat & kebocoran nama), validasi sifat sidang Terbuka/Tertutup (termasuk kewajiban terbuka pada sidang putusan akhir), pengecekan jam selesai sidang (`sampai_jam`) + jeda 30 menit, serta relaas (termasuk perkara Perdata `relaas_total = 0`) & court calendar pada sidang pertama.
- **Audit Keseluruhan EIS (Kelompok A–F), BHT, Inzage & Tenggat:** ikut disinkronkan otomatis setiap 10 menit bersama jadwal sidang melalui `--sicepu-full` — mencakup **A** (dakwaan/petitum `.pdf`/`.rtf`/`.doc`/`.docx`, publikasi pihak SK KMA 2-144 dengan penjelasan `NULL` dari e-Berpadu, barang bukti opsional, nilai sengketa, penetapan hakim/PP/JS/PHS, kode satker), **B** (sidang terlewat belum ditunda, akumulasi BAS `.pdf` & saksi bulan berjalan, masa penahanan kritis termasuk tingkat kasasi, mediasi/diversi), **C** (tenggat minutasi H-2/H-1 & 7/14 hari, e-doc putusan & anonimisasi, agenda/tanggal sidang terakhir, BHT & status tunggu PBT Verstek, sisa panjar, arsip >3 hari), **D** (Inzage 3 tingkat Banding/Kasasi/PK beserta pantauan per sisi pihak, banding, kasasi `H-4`/`SK TMS`, PK, telaah eksekusi perdata, & delegasi masuk dengan atribusi Jurusita), **E** (peringatan dini perkara mendekati batas 5 bulan), dan **F** (kepatuhan input 1×24 jam). Termasuk pengingat Jadwal Pagi (`07:45 WIB`), BHT & Inzage Pagi (`08:00 WIB`), H+1 (`08:30 WIB`), Cek Sore (`15:00` & `16:00 WIB`), dan Rekap Mingguan Jumat (`16:15 WIB`).
- **Screenshot PNG WASM, Bot WhatsApp 2-Arah & Pengaman Operasional:** menggunakan `@whiskeysockets/baileys` dengan auto-reconnect tanpa batas + watchdog 5 menit (sesi disimpan di luar Git pada `wa-auth/`) dan renderer SVG-to-PNG `@resvg/resvg-wasm` + font `Geist` TTF terbundel tanpa ketergantungan Chromium/Puppeteer. Pengingat dikirim dalam bentuk screenshot kartu PNG berpaginasi tinggi piksel dengan pengantar fokus PP dan `@mention`, mendukung *quoted bump* ringan di `16:00 WIB` bila temuan sama, eskalasi DM sore opsional, notifikasi kesehatan sistem & sinkronisasi ke DM Admin IT, tombol tes dry-run Admin IT, pencocok anggota grup WA (termasuk resolusi `@lid`), peringatan waktu kirim di luar jam kerja/libur, notifikasi **All-Clear**, serta perintah bot 2-arah (`!cepu`, `!cepu jadwal`, `!cepu saya`, `!cepu bht`, `!cepu inzage`, `!cepu tahanan`, `!cepu upaya`, `!cepu sore`, `!cepu rekap`, `!cepu <nomor>`, `!cepu ok <nomor>`, `!cepu tunda <nomor> <alasan>`, `!cepu help`) lengkap dengan reaksi emoji & *quoted reply*. Pengaturan Bot WA, daftar kontak, snooze, dan kirim manual dapat dikunci dengan **PIN Admin** (`NATUNASAKTI_SICEPU_ADMIN_PIN` atau atur langsung dari UI).

### Monitoring Sinkron

Pilih **Monitoring → Monitoring Sinkron** untuk melihat 30 pelaksanaan terbaru untuk MA, PT-Kepri, Web SIPP, dan MIS Badilum. Jam mulai dan selesai ditampilkan dalam WIB. Rincian MIS mencatat jumlah Badilum sebelum dan sesudah; rincian SJA menampilkan jumlah dan operasi sebagaimana dicatat di log, tanpa menebak jumlah akhir. **Muat ulang** hanya membaca laporan, tidak menjalankan sinkron.

Di PC Windows yang menjalankan NatunaSakti lewat `Jalankan-NatunaSakti.cmd`, pilih **Jalankan semua** untuk urutan MA → PT-Kepri → Web SIPP → MIS atau pilih tujuan lalu tekan **Jalankan [tujuan]**. Keduanya meminta konfirmasi. MIS tidak melakukan reset pada pelaksanaan lokal ini. Jangan jalankan batch yang sama dari luar NatunaSakti secara bersamaan. Jika aplikasi ditutup paksa saat sinkron, periksa proses dan laporan terakhir sebelum petugas melepas `manual-sync-private/run.lock`.

Job sinkron Windows menggunakan konfigurasi di folder masing-masing dalam `D:\Sinkron`. Untuk pembaruan, ganti `job.xml` atau `delegasi.xml` dengan nama yang sama saat sinkron tidak berjalan. Tidak perlu restart NatunaSakti. Console mengikuti baris tabel saat ditulis ke log; gulir ke atas untuk berhenti mengikuti, atau pilih **Ke baris terakhir** untuk lanjut. Kolom **Keterangan / Error** menampilkan rincian yang dicatat untuk masing-masing tabel, misalnya perbedaan tipe atau jumlah kolom. Jika log belum mencatat tabel, monitor menunggu tanpa menebak kemajuan.

**Terakhir dijalankan** menunjukkan upaya terbaru, sedangkan **Terakhir sukses** dicatat per tujuan dari riwayat yang tersedia. Pilih tujuan di **Perlu diperiksa** untuk membuka error, lalu **Detail log** untuk membaca atau menyalin pesannya. Console mendukung pencarian tabel dan filter **Gagal**, **Selisih jumlah**, serta **Berubah**. Saat runner aktif, monitor menunjukkan umur output terakhir dan durasi langkah yang tercatat; koneksi monitor yang putus tidak berarti job berhenti. Membuka ulang halaman tidak memulai pengiriman baru.

Di CentOS, folder sinkron operasional dan salinan XML berada di `/opt/sipp-auto-sinkron/jobs/` (fisik di `/home/opt/sipp-auto-sinkron/jobs/`), di luar Git. Jadwal otomatis berjalan setiap hari pukul **00.00, 01.00, 02.00, 04.00, 06.00, 10.00, dan 22.00 WIB** tanpa reset MIS (`--no-reset`). Sinkron manual dari monitor memakai kunci yang sama; slot terjadwal dilewati jika sinkron sebelumnya masih aktif. Gunakan WinSCP/SFTP untuk memperbarui `job.xml` atau `delegasi.xml`.

### Laporan Bulanan

Laporan bulanan dibuat berdasarkan bulan dan tahun yang dipilih. Pengguna juga dapat menentukan tanggal akhir laporan, misalnya jika akhir bulan jatuh pada hari libur atau cuti bersama.

Jenis laporan yang tersedia:

- Pidana
- Perdata
- Perikanan
- Hukum

Untuk laporan Pidana, bagian laporan diisi dengan aturan berikut:

- bagian A: perkara pidana yang masuk pada periode laporan;
- bagian B: perkara tilang;
- bagian C: perkara yang putusannya memuat denda;
- bagian D: perkara minutasi yang datanya disamarkan;
- bagian E: perkara pidana yang memiliki sidang pada periode laporan.

Jika suatu bagian tidak memiliki data, aplikasi tetap mengisi tanda `-` agar format laporan tetap rapi.

### Laporan Mingguan

Laporan mingguan dibuat berdasarkan rentang tanggal yang dipilih. Aturan pengisian laporan mengikuti kebutuhan laporan mingguan, termasuk pengisian bagian Pidana seperti pada laporan bulanan.

Laporan dapat dibuat dalam format:

- DOCX
- PDF

### Riwayat Laporan

Setiap laporan yang dibuat dapat disimpan dalam riwayat. Fitur ini memudahkan pengguna melihat laporan yang pernah dibuat sebelumnya tanpa harus mengingat tanggal atau periode secara manual.

### Kasir

Menu **Kasir (In Development)** membantu pengelolaan data kasir dan dokumen pendukung, antara lain:

- rekap kasir;
- pemeriksaan mendadak;
- penutupan kas;
- export rekap;
- pembuatan dokumen dari template yang tersedia.

## Alur Penggunaan Singkat

1. Buka aplikasi NatunaSakti.
2. Masuk ke menu Data Perkara.
3. Klik sinkronisasi SIPP jika ingin memperbarui data.
4. Buka detail perkara untuk melihat jadwal sidang dan putusan.
5. Buka **Laporan Kepaniteraan**, lalu pilih **Mingguan** atau **Bulanan**.
6. Pilih jenis kepaniteraan dan periode laporan.
7. Generate laporan dalam format DOCX atau PDF.
8. Cek riwayat laporan jika ingin melihat hasil yang pernah dibuat.

## Cara Menjalankan Aplikasi

### Menjalankan Backend

```bash
cd backend
npm install
python -m pip install -r requirements.txt
npm run dev
```

Backend berjalan di:

```text
http://127.0.0.1:3000
```

### Menjalankan Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend berjalan di:

```text
http://127.0.0.1:5173
```

Di Windows, backend membutuhkan Python 3 dan kredensial SSH/DB khusus yang sudah disiapkan di `%LOCALAPPDATA%\NatunaSakti\access`. Kredensial dilindungi DPAPI dan tidak disimpan di repo. Aplikasi tidak memakai login, sehingga frontend/API dibatasi ke loopback; jangan mengekspos port ke LAN/internet. File DB sensitif tidak boleh di-commit ke Git.

### CentOS SIPP (`192.168.1.2`): LAN kantor, PuTTY, dan Update

1. **Akses kantor (tanpa PuTTY, tanpa login):** buka **`https://192.168.1.2/natunasakti/`** dari subnet `192.168.1.0/24` atau `192.168.3.0/24`. PC kantor perlu memasang sertifikat internal sekali memakai paket `NatunaSakti-HTTPS.zip` (`Pasang-NatunaSakti-HTTPS.cmd`). Port backend `3017` tetap terikat ke loopback; jangan perluas subnet ke jaringan tamu atau internet.
2. **Akses admin via PuTTY:** pasang tunnel **Local** source `3017` → `127.0.0.1:3017` (tanpa membuka ke host lain), lalu buka `http://127.0.0.1:3017/natunasakti/`.
3. **Update kode dari GitHub `main`:** setelah `git push origin main` dari PC dev, jalankan di PuTTY:
   ```sh
   sudo sh /opt/natunasakti/app/deploy/update-centos.sh
   ```
   Perintah itu menarik branch `main` (`git pull --ff-only`), menginstal dependensi, mem-build frontend `--base=/natunasakti/`, menguji `better-sqlite3` & renderer PNG `@resvg/resvg-wasm`, menyinkronkan skrip MIS (`auto-sinkron.mjs`), lalu me-restart `natunasakti.service` (dan `natunasakti-sync-runner.service` bila aktif). Jika `deploy/natunasakti.service` atau `deploy/natunasakti-lan.conf` berubah, salin ulang unit/config tersebut sesuai [HANDOFF.md](HANDOFF.md).
4. **Lokasi penyimpanan di server:** data fisik `/opt/natunasakti`, `/opt/sipp-auto-sinkron`, dan `/opt/cctvntx` berada di partisi `/home` (`/home/opt/*`) dan di-bind-mount ke `/opt/*` via `/etc/fstab` (`x-systemd.requires-mounts-for=/home`). Cache SQLite dan kredensial DB ada di `/opt/natunasakti/state` di luar checkout Git. Produksi memakai akun baca `natunasakti_ro`, sinkron otomatis tiap 10 menit aktif untuk Dashboard SIPP, Monitoring EIS, dan Si Cepu (`NATUNASAKTI_BACKGROUND=1`), dan ekspor PDF di Linux memakai LibreOffice. Jadwal sinkron keluar ada di bagian [Monitoring Sinkron](#monitoring-sinkron).
5. **Deploy dari nol di server baru:** ikuti langkah lengkap di [HANDOFF.md](HANDOFF.md#7-deploy-dari-nol-di-server-centos-7-baru).

## Data yang Disimpan

Aplikasi menyimpan data secara lokal di:

```text
backend/data/akurasi.db
```

Data yang disimpan meliputi:

- data perkara;
- jadwal sidang;
- data putusan;
- riwayat laporan;
- data pendukung kasir.

## Catatan Teknis Singkat

Bagian backend menangani pengambilan data dari SIPP, penyimpanan database, pembuatan laporan, dan dokumen kasir.

Bagian frontend adalah tampilan aplikasi yang digunakan oleh pengguna sehari-hari.

Teknologi utama yang digunakan:

- Node.js dan Express untuk backend;
- SQLite untuk database lokal;
- Vue untuk tampilan aplikasi;
- template DOCX/RTF/XLSX untuk pembuatan dokumen.

## Antarmuka, Quick Notes & Riwayat Rilis

- **Desain UI Modern & Responsif Mobile:** Mendukung **Light Mode** anti-silau dan **Dark Mode** berkontras tinggi, sidebar kiri collapsible, navigasi bawah mobile (`MobileBottomNav`), kontrol **`Aa`** (*Teks Normal/Besar* dan sakelar *Animasi Antarmuka*), tabel *hairline* + *status rail* kiri `3px`, Leaderboard **Hakim & Panitera Pengganti**, tipografi `Geist` & `Geist Mono`, serta logo **Natuna SAKTI**.
- **Catatan Rilis Interaktif di Aplikasi:** Klik label versi (**`v0.2.4`**) pada footer sidebar kiri untuk melihat *Quick Notes* fitur aplikasi dan riwayat lengkap perubahan dari dalam UI.

Ringkasan riwayat rilis (rincian lengkap tersedia di [CHANGELOG.md](CHANGELOG.md)):

- **`v0.2.4` (17 Des 2026):** Migrasi penuh renderer kartu PNG WhatsApp Si Cepu ke `@resvg/resvg-wasm` + font `Geist` TTF terbundel tanpa Chromium/Puppeteer, paginasi dinamis tinggi piksel, chip tahapan upaya hukum & pemisahan Delegasi Masuk, banner *Selesai sejak pagi* & *quoted bump* `16:00 WIB`, perluasan deteksi Si Cepu (Inzage 3 tingkat per sisi pihak, Memori/Kontra & Kasasi `H-4`/`SK TMS`, PBT Verstek, tahanan kasasi, eksekusi perdata, atribusi Jurusita delegasi, dan Perdata `relaas_total = 0`), rekonsiliasi & perbaikan kroscek Relaas Sidang Pertama di Monitoring EIS, penguatan Monitoring Sinkron (lanjut parsial PT-Kepri, reset MIS berproteksi PIN, preflight & statistik 14 hari), serta pemolesan UI & animasi modern.

- **`v0.2.3` (15 Des 2026):** Screenshot WA Si Cepu PNG multi-halaman dengan sapaan fokus PP, 20 peningkatan bot WA 2-arah & pengingat (reaksi emoji, quoted reply, cooldown per sender+perintah, `!cepu <nomor>`, `!cepu ok`, `!cepu tunda`/snooze, Penahanan Kritis, Inzage Banding, Minutasi H-2/H-1, Upaya Hukum, `URGENT < 6 JAM`, Jadwal Pagi `07:45`, Rekap Jumat `16:15`, watchdog auto-reconnect, alert Admin IT, dry-run Admin, group matcher, safety warning), Leaderboard **Hakim & Panitera Pengganti**, dan overhaul tampilan mobile.
- **`v0.2.2` (14 Des 2026):** Auto-sinkron SIPP terpadu tiap 10 menit (Dashboard, Monitoring EIS, Si Cepu + pembaruan UI otomatis), perbaikan aturan sifat sidang KDRT (non-seksual fleksibel sesuai Majelis), rebranding logo **Natuna SAKTI** ramah Dark & Light Mode, tipografi `Geist`/`Geist Mono`, rombak modal Catatan Rilis + kredit PN Natuna, serta peningkatan efisiensi UI/UX lintas modul.
- **`v0.2.1` (14 Des 2026):** Fix SQL `perkara_putusan_anonim` pada Si Cepu live, deteksi BAS unggah dini & non-PDF + diagnosa MIS `excess` di drawer Monitoring EIS, modal catatan rilis interaktif, dan aturan rilis otomatis di [AGENTS.md](AGENTS.md).
- **`v0.2` (13 Des 2026):** Modul **Si Cepu** real-time (sinkron 10 menit, bot WA 2-arah `Baileys`, BHT, validasi Terbuka/Tertutup & anonimisasi 2-arah, hari libur SKB 3 Menteri), redesign UI modern (Light & Dark), serta pembaruan tata letak tabel & animasi halus.
- **`v0.1` (Initial Release):** Dashboard Data Perkara & Leaderboard Hakim, sinkronisasi cache read-only SIPP via SSH + DPAPI, Monitoring EIS Badilum 5 tab, Monitoring Sinkron, dan fondasi Laporan Akurasi SIPP & Kasir.

## Lisensi

Copyright 2026 Pengadilan Negeri Natuna Kelas II.
