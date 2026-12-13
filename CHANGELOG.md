# Changelog NatunaSakti

## v0.2 (13 Desember 2026)

Rilis **NatunaSakti v0.2** menghadirkan modul pemantauan kepatuhan SIPP real-time **Si Cepu**, integrasi notifikasi & bot WhatsApp dua arah, pengingat BHT terjadwal, serta perombakan menyeluruh antarmuka dan tabel bergaya **Persona 3 Reload (P3R)**.

### 1. Si Cepu — Sistem Informasi Cek Entri & Pengingat Urusan
- **Sinkronisasi Otomatis Tiap 10 Menit:** Membaca jadwal sidang hari berjalan & hari kerja sebelumnya (melewati akhir pekan serta hari libur nasional/cuti bersama SKB 3 Menteri terbaru), lengkap dengan klasifikasi agenda sidang toleran salah ketik (*typo-tolerant*).
- **Pemeriksaan Kepatuhan & Ketepatan Entri EIS:**
  - Kelengkapan unggahan dokumen (BAS `.pdf`, Tuntutan, Putusan/Penetapan `.rtf`/`.docx`/`.doc`/`.pdf`) beserta pill ekstensi berwarna.
  - Verifikasi penundaan jadwal sidang, penginputan amar putusan/penetapan, minutasi, serta indikator saksi & e-Litigasi.
  - **Validasi Sifat Sidang Terbuka/Tertutup & Anonimisasi 2-Arah:** Mendeteksi ketidaksesuaian sidang terbuka/tertutup (termasuk mewajibkan sidang pembacaan putusan akhir bersifat terbuka), memeriksa konsistensi flag `pihak_dipublikasikan`, mendeteksi berkas anonimisasi duplikat, dan mengecek kebocoran nama asli pihak.
- **Audit Keseluruhan EIS & Pengingat BHT:**
  - Pengelompokan temuan dalam 6 kategori EIS (*Daftar & Penetapan*, *Sidang & Tahanan*, *Putusan & Arsip*, *Banding/Kasasi/PK/Delegasi*, *Kinerja 5 Bulan*, *Kepatuhan 1×24 Jam*) dengan toggle **Per Perkara** / **Per Indikator** serta rincian item yang sudah dikerjakan.
  - **Monitoring & Pengingat BHT (08:00 & 15:00 WIB):** Menghitung jatuh tempo BHT setelah putusan & minutasi serta menampilkan indikator **Belum Waktunya BHT** pada perkara yang masih berada dalam tenggang waktu.
- **Integrasi & Bot WhatsApp (`Baileys`) + Kunci PIN Admin:**
  - Pengingat WA otomatis maupun pratinjau manual (`Cek SIPP Sekarang`, `Pratinjau & Kirim WA`), ringkasan *All-Clear*, mention petugas PP/JS (`@tag`), serta perintah bot dua arah (`!cepu`, `!cepu bht`, `!cepu saya`, dll.).
  - Pengaturan bot & kontak WA dilindungi PIN Admin, serta statistik kepatuhan harian + grafik tren 14 hari terakhir.

### 2. Antarmuka Persona 3 Reload (P3R) & Light Mode Anti-Silau
- **Dual Tema Konsisten:**
  - **Light Mode — SEES Daylight Split-Chrome:** Sidebar permanen Deep SEES Navy (`#0C1B33`) berpadu dengan kanvas slate-mist anti-silau (`#D5DFED`), TopBar porcelain, kartu `#FAFCFF`, dan aksen Cobalt/Sky P3R (`#1D4ED8` / `#0284C7`).
  - **Dark Mode — Dark Hour Midnight:** Latar navy gelap berlapis aksen Electric Sky (`#38BDF8`) & Cobalt (`#3B82F6`).
- **Navigasi Kiri & TopBar Ringkas:** Sidebar kiri yang dapat dilipat ke mode ikon, pengelompokan modul yang belum siap (*Monitoring MIS*, *Laporan Kepaniteraan*, *Kasir*) di bawah bagian **SEGERA HADIR**, identitas **MAHKAMAH AGUNG RI / Pengadilan Negeri Natuna Kelas II** yang rapat tanpa tombol garis 3 desktop, serta menu **`Aa`** untuk skala teks (`Normal` / `Besar`) dan sakelar **`Efek Gerak P3R`**.
- **Sistem Tipografi & Dokumentasi:** Penambahan font self-hosted `Barlow Semi Condensed` (`600`/`700`) bersama `IBM Plex Sans` dan `JetBrains Mono`, serta panduan desain resmi di `DESIGN.md`.

### 3. Overhaul Tabel Modern & Animasi P3R
- **Desain Tabel Modern & Garis Hairline:** Kontainer seragam ber-radius `12px`, batas atas aksen cyan, header sticky micro-uppercase, garis pemisah baris lembut, dan pergantian checkbox `Anon.` bawaan menjadi pill **`Disamarkan` / `Publik`**.
- **Eliminasi Kotak Ganda & Status Rail `3px`:** Metrik *Jumlah / Sesuai / Tidak* di Monitoring EIS digabung menjadi 1 strip terpadu, chip dokumen Si Cepu dirangkum dalam bar segmen rapi, dan setiap baris memiliki *status rail* kiri (`--danger`, `--warn`, `--success`) untuk pemindaian cepat.
- **Animasi P3R Cepat & Responsif:** Transisi halaman & tab diagonal *cut-in* (`clip-path`), *stagger* baris tabel, *kinetic row beam* saat hover, kilatan *diagonal sheen* pada tombol primer, ekspansi detail halus, serta angka KPI bergulir (`AnimatedNumber`) dan cincin skor EIS. Seluruh animasi menghormati sakelar `Efek Gerak P3R` dan preferensi OS `prefers-reduced-motion`.

### 4. Pengujian & Verifikasi
- Frontend unit tests: **39/39 lulus**
- Backend unit tests: **98/98 lulus**
- Production build Vite (`dist/`): **140 modul terbangun bersih**

---

## v0.1

Rilis awal NatunaSakti: Dashboard Data Perkara & Leaderboard Hakim, sinkronisasi cache lokal SIPP, Monitoring EIS Badilum, serta generator Laporan Akurasi SIPP Bulanan & Mingguan.
