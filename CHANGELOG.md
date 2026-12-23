# Changelog NatunaSakti

## v0.2.5 (23 Desember 2026)

Rilis **NatunaSakti v0.2.5** merombak kartu bukti PNG Si Cepu agar jauh lebih tajam dan ramah layar HP, menyederhanakan bot WhatsApp 2-arah (jadwal otomatis `08:00` & `15:00`, notifikasi Tuntas seketika di jam berapa pun, skip `15:00` saat nihil, DM & reply cepat, graceful shutdown tanpa pairing ulang), mempercepat sinkronisasi keluar & auto-sync 10 menit tanpa menyentuh file vendor SJA/XML, menambah diagnostik selisih Monitoring EIS, serta merapikan UI desktop dan mobile lintas modul.

- **Bot WhatsApp Si Cepu — Bukti Gambar PNG & Simplicity (`sicepuCardRenderer`, `sicepuService`, `whatsappService`, `SiCepuSettingsTab`):**
  - Menghapus dead-code HTML Puppeteer sehingga renderer murni SVG + `@resvg/resvg-wasm` dan lebih ramping.
  - Tata letak kartu bukti PNG portrait-friendly (`760px × 2x = 1520px`) dengan checklist bukti faktual `OK` / `BELUM` per perkara, pengelompokan per Panitera Pengganti (`PP`), cap waktu `DATA SIPP: HH:MM WIB`, stempel **`BELUM ADA UPDATE SEJAK PENGINGAT PAGI`**, dan penghapusan section pasif dari alarm grup utama.
  - Pengingat otomatis **`08:00` & `15:00 WIB`** melalui preset **Ringkas · 08:00 & 15:00** (plus preset **Ketat EIS** & **Manual Saja**); notifikasi hijau PNG **Tuntas / All-Clear** otomatis di jam berapa pun untuk seluruh tunggakan harian (sidang + BHT/Inzage/Tahanan/Minutasi/Upaya Hukum, termasuk di hari 0 sidang); dan otomatis melewati slot `15:00` bila sudah tuntas lebih awal.
  - Penyederhanaan menjadi **4 perintah utama** (`!cepu`, `!cepu saya`, `!cepu ok <nomor>`, `!cepu tunda <nomor> <alasan>`), dukungan japri **DM langsung** bagi pegawai terdaftar, **reply langsung ke gambar bot** (`ok 62`, `sudah 62`, `saya`, `cek`), anti-spam duplikat `< 30 menit`, eskalasi DM sore via PNG, tombol **Salin Gambar** & tombol **`PNG`** per perkara (`POST /api/sicepu/case-image`), serta *graceful shutdown* (`SIGTERM`/`SIGINT`) agar restart/update tidak memicu konflik sesi WA `440`.
- **Percepatan & Keandalan Monitoring Sinkron (Zero Data Loss, tanpa ubah SJA.exe/XML vendor):**
  - Jalur paralel 2 gelombang di `sequence.cjs` (`(MA + Web SIPP) → (PT-Kepri + MIS Badilum)`), dengan pelacakan `activeChildren` dan penulisan laporan paralel yang aman di `windows.cjs` & `run.cjs`.
  - **MIS Badilum *newest-first*:** mengirim bulan berjalan dulu untuk selisih kecil (`≤ 20` baris) lalu kuartal terbaru→terlama, langsung berhenti saat jumlah cocok; ditambah *split-queue concurrency* untuk tabel kecil non-reset (`concurrency: 2`, jeda dasar `150–200 ms`).
  - Mode **Sinkron Kilat EIS** (~33 tabel inti via XML temporer *read-only* di folder privat, melewati `delegasi.xml`), auto-retry selektif tabel gagal hingga tuntas, pre-warm `Xvfb`/`wineserver` di CentOS, ping target spesifik, cooldown adaptif, perbaikan *false-alarm* selisih SJA, dan penghapusan kartu ekspor XML/CSV.
- **Auto-Sync 10 Menit Lokal Lebih Cepat & Real-Time (`sippSyncService.js`, `server.js`):**
  - *Content-hash diffing* (`sipp_content_hash`) di SQLite dengan prepared statement tunggal sehingga perkara identik tidak ditulis ulang, sementara perubahan sekecil apa pun (termasuk perkara tahun lama) langsung ter-update.
  - Penyatuan siklus 10 menit Dashboard + Si Cepu + Monitoring EIS (fetch HTTP EIS dijalankan paralel dengan baca DB SIPP) dan pembaruan real-time UI.
- **Diagnostik Selisih Monitoring EIS:**
  - Pemetaan langsung penyebab selisih antara angka resmi EIS Badilum dan SIPP lokal serta penataan tab **Bisa Diperbaiki** sebagai default pintar.
- **Overhaul UI Mobile & Decluttering Lintas Modul:**
  - Penyederhanaan tampilan Dashboard, Si Cepu, Monitoring EIS, Monitoring Sinkron, Laporan, dan Kasir bebas kotak clutter; perbaikan `z-index` modal di HP, *bottom sheet* aman area bawah, guard anti-zoom iOS (`16px`), serta kartu vertikal responsif.
- **Peningkatan Bot WA Natural, Keandalan & Upgrade Kartu PNG:**
  - Bahasa natural & perintah baru: singkatan (`sdh`/`udh`/`dah`/`beres semua`), multi-perkara (`sudah 56 57`), balas emoji (`👍`/`✅`/`👌`), sapaan DM (`halo`/`menu`/`p`), perintah `!cepu besok`, `!cepu kemarin`, `!cepu bas`, `!cepu putusan`, `!cepu kritis`, `!cepu cari`, `!cepu daftar` (+ approval Admin DM), `!cepu batal`, `!cepu jeda`/`lanjut`, dan `!cepu tunda` (daftar & multi-hari `1-5h`).
  - Keandalan & pengaturan: *pairing code* 8 digit, *catch-up* jadwal 30 menit + *auto-retry* saat reconnect, persistensi peta `@lid` di SQLite, deteksi kick grup, filter pesan basi & dedup 500 ID, cooldown 15 detik perintah verifikasi, DM Admin 1×/24 jam untuk PP tanpa nomor WA, banner global WA offline + webhook out-of-band, serta toggle fitur metrik positif rekap mingguan (`weekly_recap_positive_metrics_enabled`).
  - Upgrade kartu PNG: *hero banner* ringkas (`86px`), highlight nomor perkara inti (`56/Pid.Sus` tebal + `/2026/PN Ntn` muted), tanpa chip `BELUM` ganda di baris list, header `[PP]` rapi, dan mode *auto-compact* (`>5` baris, hingga 10 baris/halaman).
- **29 Penyempurnaan Declutter, Keterbacaan & Animasi UI:**
  - Modal Pratinjau WA (`SiCepuPreviewModal`): sembunyikan pill renderer saat sehat, `<optgroup>` cakupan (`Utama` & `Filter Khusus`), tautan ringkas toggle PNG/teks, dan header 1 baris kompak.
  - `DetailPanel` & `PerkaraTable`: header drawer flat dengan aksen atas `3px`, pill ringkas `N Sidang · Selesai` untuk perkara `Minutasi`, jadwal tanpa tanggal di bawah label `Tanggal belum diisi`, transisi slide vertikal `140ms` (`↑`/`↓`), kolom `Anon.` & `No` lebih tenang, serta popup `JadwalQuickPreview` `140ms` yang tertutup otomatis saat scroll.
  - Shell, Laporan & Kasir: watermark sidebar redup & tersembunyi saat collapsed (bagian `SEGERA HADIR` tetap dipertahankan), cross-fade judul `TopBar` saat scroll, `LiveIndicator` ringkas (`HH:mm WIB`), penyatuan filter & chip ringkasan Laporan + shimmer Export + highlight riwayat baru `600ms`, serta bar saldo horizontal tunggal + `<optgroup>` buku + animasi konfirmasi `Kosongkan` di `KasirView`.
  - Token & loading: penyeragaman tombol (`36px`/`30px`, radius `8px`), kartu statis flat hairline, micro-press taktil `:active { scale(0.97) }`, transisi warna tema `200ms`, cincin `:focus-visible` `2px`, dan *shape-matched skeleton loaders* pada Laporan, Si Cepu, dan Monitoring Sinkron.

---

## v0.2.4 (17 Desember 2026)

Rilis **NatunaSakti v0.2.4** memigrasikan renderer kartu WhatsApp Si Cepu sepenuhnya ke `@resvg/resvg-wasm` tanpa ketergantungan Chromium/Puppeteer, memperdalam akurasi pendeteksian SQL & aturan hukum Si Cepu, menambahkan rekonsiliasi Monitoring EIS serta perbaikan kroscek Relaas Sidang Pertama, memperkuat keandalan Monitoring Sinkron, dan menyempurnakan antarmuka serta animasi modern.

- **Renderer PNG `@resvg/resvg-wasm` & Pengiriman Cerdas WA Si Cepu (`sicepuCardRenderer`, `sicepuService`):**
  - Penggantian Puppeteer/Chromium dengan SVG-to-PNG via `@resvg/resvg-wasm` + font `Geist` / `Geist Mono` TTF terbundel agar proses render kartu WA identik, cepat, dan bebas error Chrome di Windows maupun CentOS 7.
  - Paginasi dinamis berbasis anggaran tinggi piksel (`DEFAULT_MAX_PAGE_HEIGHT_PX = 1380`), chip tahapan upaya hukum (`Akta`, `Memori`, `Inzage`, `Kirim`), pemisahan tabel **Delegasi Masuk & Eksekusi** lengkap dengan `PN Asal`, penanda `SIDANG < 24J` / `URGEN 24J`, status `Sudah Inzage` + nama PP, serta banner **Selesai sejak pagi** (`resolvedSinceMorning`).
  - Pengingat sore `16:00 WIB` mengirim *quoted text bump* ringan apabila daftar temuan (`fingerprint`) masih identik dengan `15:00 WIB`, serta dukungan resolusi `@lid` anggota grup WA untuk perintah `!cepu saya` dan notifikasi kesehatan sinkronisasi ke DM Admin IT.
- **Peningkatan Akurasi SQL & Aturan Deteksi Si Cepu (`sicepu_sipp.py`, `sicepuRules.js`, `sicepuAudit.js`):**
  - Dukungan **Inzage 3 tingkat** (Banding *Wajib EIS 7 HK*, Kasasi & PK *Kontrol Pra-Kirim*) dengan deteksi parsial per sisi pihak (`Pembanding`/`Terbanding`, `Pemohon`/`Termohon`), pembatasan `pk_id` pada `perkara_pk_detil`, serta pemantauan masa baca Inzage 14 hari.
  - Pelacakan Memori/Kontra Banding, Kasasi (`H-4 Memori` & peringatan `SK TMS` >14 hari), dan PK; penahanan tingkat kasasi (`perkara_kasasi_penahanan`); telaah eksekusi perdata (`perkara_eksekusi` + `perkara_eksekusi_telaah`); status tunggu PBT pada putusan Verstek; atribusi Jurusita pada e-doc & tanggal pengiriman Delegasi Masuk; pengabaian perkara cabut/gugur/TMS; serta pemeriksaan sidang pertama Perdata yang belum memiliki baris relaas (`relaas_total = 0`).
- **Rekonsiliasi Monitoring EIS & Perbaikan Kroscek Relaas Sidang Pertama (`eis_compliance_fit.py`, `eisReconcile.js`):**
  - Menambahkan cabang kedua (`UNION ALL`) pada kueri `relaas-pertama` agar perkara Perdata yang belum memiliki entri di `perkara_pelaksanaan_relaas` tetap muncul saat kroscek lokal, beserta peringatan UI apabila jumlah populasi lokal masih di bawah angka EIS.
  - Menambahkan panel rekonsiliasi selisih EIS vs SIPP lokal, deteksi perubahan antar-snapshot, ekspor temuan, serta pengiriman pengingat WA per perkara langsung dari drawer EIS.
- **Penguatan Monitoring Sinkron (`deploy/sync-nightly/`):**
  - Tanpa mengubah file XML asli SJA: validasi preflight paket, tetap melanjutkan tahap Delegasi & Sinkron Data meski persiapan `before.xml` PT-Kepri gagal (ditandai parsial), retry otomatis saat macet, pemulihan *stale lock*, statistik 14 hari, *run diff*, ekspor log CSV, serta Reset & Sinkron Ulang MIS Badilum berproteksi PIN Admin bila baris Badilum berlebih (`excess`).
- **Pemolesan Antarmuka & Animasi Modern:**
  - Simplifikasi kotak berlebih di berbagai halaman, komponen ilustrasi status bersih & keadaan kosong, peningkatan transisi tab/tema, serta pembaruan skrip `deploy/update-centos.sh` untuk ikut me-restart `natunasakti-sync-runner.service`.

---

## v0.2.3 (15 Desember 2026)

Rilis **NatunaSakti v0.2.3** menghadirkan pengiriman & pratinjau WhatsApp Si Cepu berbasis screenshot kartu PNG multi-halaman, **20 peningkatan bot WhatsApp 2-arah & sistem pengingat** (rule-based tanpa AI tambahan), pemisahan **Leaderboard Hakim & Panitera Pengganti**, serta overhaul tampilan mobile dan keterbacaan tabel lintas modul.

- **Pengiriman & Pratinjau WhatsApp Berbasis Screenshot PNG (`sicepuCardRenderer`):**
  - Mode default `image` merender ringkasan Si Cepu menjadi gambar kartu PNG beresolusi tinggi dan otomatis membagi halaman (maks. 7 baris per gambar, hingga 5 halaman) agar tetap tajam dibaca di ponsel tanpa terpotong teks panjang.
  - Pengantar WA menggunakan sapaan fokus kepada **PP masing-masing perkara** beserta `@mention` dan fallback otomatis ke teks bila renderer offline.
- **20 Peningkatan Bot WhatsApp 2-Arah & Pengingat Si Cepu:**
  - **Interaksi & Perintah Baru:** Reaksi emoji progres (`⏳` → `✅`/`❌`), *quoted reply* atas pesan perintah, cooldown per-(pengirim + perintah) 60 detik, inspeksi langsung 1 perkara (`!cepu <nomor>`), verifikasi ulang pasca-input (`!cepu ok <nomor>` / `!cepu cek <nomor>`), serta penundaan harian dengan alasan (`!cepu tunda <nomor> <alasan>` pada tabel SQLite `sicepu_snoozes`).
  - **Cakupan Alarm Lebih Lengkap:** Penambahan alarm prioritas **Penahanan Kritis**, **Inzage Banding (7 hari kerja)**, **Minutasi H-2/H-1**, dan **Upaya Hukum & Delegasi**; penanda **`URGENT < 6 JAM`** & pengurutan teratas untuk kewajiban 1×24 jam; slot **Jadwal Sidang Pagi (`07:45 WIB`)**; **Pengingat Ulang Sore (`16:00 WIB`)** beserta banner progres sejak pagi; serta **Rekap Kepatuhan Mingguan (`16:15 WIB` khusus Jumat)**.
  - **Keandalan, Admin IT & Pengaman Operasional:** Perhitungan jam selesai sidang (`sampai_jam`) + jeda configurable (`hearing_grace_minutes`, default `30` menit), eskalasi DM sore opsional ke PP (`dm_escalation_enabled`), auto-reconnect WhatsApp tanpa batas + watchdog 5 menit, notifikasi kesehatan sistem ke DM **Admin IT** (`admin_it_phone`, setelah 3× gagal baca SIPP berturut-turut atau WA pulih), tombol **Kirim Tes ke WA Admin** (dry-run), pencocok anggota grup WA dengan Kontak Pegawai, serta banner peringatan waktu kirim (`safetyNotice`) di modal pratinjau saat hari libur/akhir pekan atau di luar jam kerja.
- **Leaderboard Hakim & Panitera Pengganti:** Tab **Leaderboard** di Dashboard kini memisahkan peringkat **Hakim** dan **Panitera Pengganti** dalam 2 sub-tab khusus.
- **Overhaul Tampilan Mobile & Penyempurnaan UI/UX:**
  - Penambahan `MobileBottomNav` dan penyesuaian layout kartu/tabel yang nyaman di orientasi potret maupun lanskap pada ponsel.
  - Penyeragaman format tabel **Audit EIS** & **BHT** dengan kolom Petugas 1 baris yang bersih, perbaikan garis bawah tab aktif, serta penjelasan status `pihak_dipublikasikan = NULL` untuk perkara elektronik e-Berpadu.

---

## v0.2.2 (14 Desember 2026)

Rilis **NatunaSakti v0.2.2** menyatukan siklus auto-sinkron SIPP 10 menit lintas modul, memperbaiki logika aturan sifat sidang KDRT di Si Cepu, meluncurkan rebranding logo & tipografi modern **Geist**, serta merombak antarmuka catatan rilis dan efisiensi navigasi harian.

- **Auto-Sinkron Terpadu 10 Menit (Dashboard, Monitoring EIS, & Si Cepu):** Penjadwal backend (`*/10 * * * *` WIB) kini memperbarui Si Cepu, cache penuh SIPP untuk Dashboard/Leaderboard, dan snapshot Monitoring EIS Badilum dalam satu siklus terkoordinasi tanpa menimpa proses *Monitoring Sinkron* manual. Frontend otomatis menyegarkan data tiap perubahan sinkronisasi tanpa reload manual.
- **Perbaikan Logika Sifat Sidang KDRT (Si Cepu):**
  - Pemeriksaan perkara KDRT umum (non-seksual) kini menerima status **Terbuka** maupun **Tertutup** sesuai penetapan Majelis Hakim (tidak lagi menghasilkan temuan palsu).
  - KDRT dengan unsur kekerasan seksual / TPKS / kesusilaan / anak tetap wajib **Tertutup** saat pemeriksaan.
  - Sidang pembacaan putusan akhir tetap **wajib Terbuka untuk Umum** untuk semua perkara, dan kewajiban anonimisasi pihak (`pihak_dipublikasikan = 'T'`) sesuai SK KMA 2-144/2022 tetap berlaku.
- **Rebranding Logo & Tipografi Modern (`Geist` & `Geist Mono`):** Pembaruan logo **Natuna SAKTI** resolusi tinggi (varian permukaan gelap, terang, dan ikon sidebar/favicon) serta font variable WOFF2 self-hosted agar angka, nomor perkara, dan daftar temuan lebih nyaman dibaca.
- **Overhaul Modal Catatan Rilis & Tentang Aplikasi:** Header hero memakai logo resmi, rilis terbaru terbuka penuh sementara versi lama (`v0.2`, `v0.1`) dapat dilipat-buka, tab **Ringkasan Fitur & Info** berikon, serta footer permanen **Dibuat oleh Faris · © 2026 Pengadilan Negeri Natuna Kelas II**.
- **Penyempurnaan UI & Efisiensi Lintas Modul:**
  - Sidebar ringkas kini menampilkan pil versi yang rata tengah dengan tombol buka serta tooltip instan saat kursor diarahkan ke ikon.
  - Konsolidasi kontrol Dashboard ke menu `Tampilan` & `Ekspor`, kartu **Rasio Minutasi**, sorotan baris aktif + tombol salin nomor perkara 1-klik, dan status pill `Disamarkan (T)` / `Publik (Y)` pada panel detail.
  - Pengelompokan temuan berulang per perkara (`×N sidang`) di Audit EIS, tombol `+ Isi WA` langsung ke pegawai terkait, filter `Belum ada WA`, toggle switch modern, serta tata letak 2-baris mini-card **Slot Jam Alarm WhatsApp**.
  - Perbaikan ikon & klik-langsung di **Notifikasi Perkara Baru**, daftar **Pintasan Cepat** bawaan di `Ctrl+K`, pengelompokan label file (`PDF`/`DOCX`/`RTF`) di drawer Monitoring EIS, serta peralihan Mode Terang ↔ Gelap yang instan (`120ms`).

---

## v0.2.1 (14 Desember 2026)

Rilis pemeliharaan & akurasi **v0.2.1** memperbaiki pembacaan SIPP live pada Si Cepu, memperjelas pelacakan temuan BAS & MIS di drawer Monitoring EIS, serta menambahkan jendela catatan rilis interaktif di aplikasi.

- **Perbaikan Si Cepu SIPP Live:** Menghapus klausa `ORDER BY pa.id DESC` pada subquery `perkara_putusan_anonim` di `backend/scripts/sicepu_sipp.py` karena tabel tersebut di SIPP tidak memiliki kolom `id` (mengatasi `OperationalError` saat menekan **Cek SIPP Sekarang** atau sinkron 10 menit di server produksi & lokal).
- **Drawer Monitoring EIS — Deteksi BAS Unggah Dini & Non-PDF:** `backend/services/eisSippAudit.js` dan `EisScheduleList.vue` kini menandai BAS yang diunggah sebelum tanggal sidang (`uploadDay < tanggal_sidang`) serta berkas non-PDF dan langsung memasukkannya ke tab **Perlu dicek** (`invalidCounted`).
- **Drawer Monitoring EIS — Penjelasan MIS `excess`:** `MonitoringEisView.vue` kini menampilkan banner diagnosa apabila tabel MIS terkait berstatus **`excess`** (`Badilum > Lokal`, mis. `perkara_jadwal_sidang`), sehingga selisih jumlah baris langsung terjelaskan di bagian atas drawer.
- **Modal Catatan Rilis Interaktif & Quick Notes:** Mengklik badge versi (**`v0.2.1`**) di footer sidebar kini membuka `ReleaseNotesModal` berisi *Quick Notes* fitur aplikasi serta riwayat perubahan dari **`v0.1` (Initial Release)** sampai **`v0.2.1`**.
- **Aturan Otomatisasi Rilis (`AGENTS.md`):** Menambahkan panduan tetap di root repositori agar setiap pembaruan/rilis berikutnya otomatis memperbarui `releaseNotes.js`, `CHANGELOG.md`, `README.md`, `HANDOFF.md`, dan versi paket tanpa perlu diingatkan ulang.

---

## v0.2 (13 Desember 2026)

Rilis **NatunaSakti v0.2** menghadirkan modul pemantauan kepatuhan SIPP real-time **Si Cepu**, integrasi notifikasi & bot WhatsApp dua arah, pengingat BHT terjadwal, serta perombakan menyeluruh antarmuka dan tata letak tabel modern.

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

### 2. Redesign Antarmuka Modern & Light Mode Anti-Silau
- **Dual Tema Konsisten:**
  - **Light Mode (Anti-Silau):** Sidebar permanen Navy Gelap (`#0C1B33`) berpadu dengan kanvas slate-mist anti-silau (`#D5DFED`), TopBar bersih, kartu `#FAFCFF`, dan aksen Cobalt/Sky (`#1D4ED8` / `#0284C7`).
  - **Dark Mode (Kontras Tinggi):** Latar navy gelap berlapis aksen Electric Sky (`#38BDF8`) & Cobalt (`#3B82F6`).
- **Navigasi Kiri & TopBar Ringkas:** Sidebar kiri yang dapat dilipat ke mode ikon, pengelompokan modul yang belum siap (*Monitoring MIS*, *Laporan Kepaniteraan*, *Kasir*) di bawah bagian **SEGERA HADIR**, identitas **MAHKAMAH AGUNG RI / Pengadilan Negeri Natuna Kelas II** yang rapat tanpa tombol garis 3 desktop, serta menu **`Aa`** untuk skala teks (`Normal` / `Besar`) dan sakelar **`Animasi Antarmuka`**.
- **Sistem Tipografi & Dokumentasi:** Pembaruan tipografi modern `Geist` & `Geist Mono`, serta panduan desain resmi di `DESIGN.md`.

### 3. Overhaul Tabel Modern & Animasi Halus
- **Desain Tabel Modern & Garis Hairline:** Kontainer seragam ber-radius `12px`, batas atas aksen cyan, header sticky micro-uppercase, garis pemisah baris lembut, dan pergantian checkbox `Anon.` bawaan menjadi pill **`Disamarkan` / `Publik`**.
- **Eliminasi Kotak Ganda & Status Rail `3px`:** Metrik *Jumlah / Sesuai / Tidak* di Monitoring EIS digabung menjadi 1 strip terpadu, chip dokumen Si Cepu dirangkum dalam bar segmen rapi, dan setiap baris memiliki *status rail* kiri (`--danger`, `--warn`, `--success`) untuk pemindaian cepat.
- **Animasi Cepat & Responsif:** Transisi halaman & tab yang mulus, *stagger* baris tabel, sorotan kiri saat hover, kilatan halus pada tombol primer, ekspansi detail lancar, serta angka KPI bergulir (`AnimatedNumber`) dan cincin skor EIS. Seluruh animasi menghormati sakelar `Animasi Antarmuka` dan preferensi OS `prefers-reduced-motion`.

---

## v0.1 (Initial Release)

Rilis awal **NatunaSakti** yang menyatukan operasional pemantauan perkara dan akurasi SIPP Pengadilan Negeri Natuna dalam satu aplikasi web:

- **Dashboard Data Perkara & Leaderboard Hakim:** Daftar register perkara tersinkron SIPP (Pidana, Perdata, Perikanan), grafik tren pendaftaran, pencarian/filter cepat, modal detail jadwal & putusan, serta papan penunjukan hakim berbasis tanggal penetapan.
- **Sinkronisasi SIPP Read-Only (`SSH + DPAPI`):** Pembacaan aman dari MariaDB `sipp32` ke cache SQLite lokal (`backend/data/akurasi.db`) tanpa mengubah database SIPP.
- **Monitoring EIS Badilum:** Pengambilan snapshot 5 tab EIS tanpa Chromium, pembandingan kepatuhan SIPP lokal (27 indikator), simulasi dampak skor, tren bulanan, dan status sinkronisasi tabel MIS.
- **Monitoring Sinkron & Laporan/Kasir:** Pemantau eksekusi sinkronisasi MA, PT-Kepri, Web SIPP, dan MIS Badilum, plus fondasi modul Laporan Akurasi SIPP Bulanan/Mingguan dan Kasir.
