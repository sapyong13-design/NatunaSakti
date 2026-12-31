export const CURRENT_VERSION = 'v0.3.3'

export const APP_CREDITS = {
    author: 'Faris',
    org: 'Pengadilan Negeri Natuna Kelas II',
    year: '2026',
    architecture: 'Vue 3 · Express · SQLite · Read-Only SIPP'
}

export const APP_QUICK_NOTES = {
    summary: 'NatunaSakti adalah pusat kendali kepaniteraan & monitoring SIPP internal Pengadilan Negeri Natuna Kelas II (akses read-only ke SIPP, tanpa mengubah data SIPP).',
    pillars: [
        {
            icon: 'chartBar',
            tag: 'DASHBOARD',
            title: 'Data Perkara & Leaderboard',
            desc: 'Memantau register perkara, statistik tahunan/bulanan, jadwal sidang, putusan, anonimisasi publikasi, serta Leaderboard Hakim & Panitera Pengganti.'
        },
        {
            icon: 'wallet',
            tag: 'ANGGARAN',
            title: 'Realisasi Anggaran DIPA 01 & 03',
            desc: 'Pantauan serapan DIPA 01 & DIPA 03 PN Natuna otomatis dari Google Drive tiap 10 menit lengkap dengan ringkasan eksekutif dan rincian per kegiatan.'
        },
        {
            icon: 'activity',
            tag: 'EIS BADILUM',
            title: 'Monitoring EIS & Status MIS',
            desc: 'Membaca nilai resmi EIS Badilum 5 tab, mengaudit kepatuhan lokal SIPP, simulasi dampak skor, dan mendeteksi selisih tabel MIS.'
        },
        {
            icon: 'bell',
            tag: 'SI CEPU + WA',
            title: 'Cek Entri & Bot WhatsApp',
            desc: 'Cek otomatis SIPP tiap 10 menit, kartu PNG WASM (tanpa Chromium), Inzage 3 tingkat (Banding/Kasasi/PK), BHT, Penahanan, Minutasi, Eksekusi/Delegasi, dan bot WA 2-arah.'
        },
        {
            icon: 'sync',
            tag: 'SINKRON',
            title: 'Monitoring Sinkron',
            desc: 'Memantau riwayat & status sinkronisasi otomatis ke MA, PT-Kepri, Web SIPP, dan MIS Badilum secara real-time.'
        }
    ]
}

export const RELEASE_HISTORY = [
    {
        version: 'v0.3.3',
        date: '31 Desember 2026',
        badge: 'Terbaru',
        badgeTone: 'accent',
        summary: 'Penambahan grafik & rincian angka interaktif Dashboard Data Perkara Bulanan & Triwulan (TW I–IV), perbaikan parser tanggal ISO tren perkara, dukungan PDF "Laporan Ketersediaan Dana Detail", pembersihan file Drive terganti, serta perbaikan error toast.warn.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Dashboard Perkara Bulanan & Triwulan Interaktif: switcher Bulanan | Triwulan | Tahunan + pemilih tahun di TrendCard, angka total langsung di atas setiap batang grafik (TrendChart), grid rincian 12 bulan (6×2 desktop / 3×4 mobile) & 4 kartu eksekutif Triwulan (TW I–IV) lengkap dengan % porsi, delta antar-triwulan, rata-rata, puncak, serta filter tabel 1-klik (Triwulan I–IV / bulan).' },
            { tag: 'FIX', tone: 'success', text: 'Perbaikan Parser Tanggal ISO Tren Perkara: menambahkan parseSippRegisterDate di backend (/api/perkara/trend & /api/perkara/trend/monthly) dan parsing tanggal kalender lokal di parseDateIndo agar data bulanan/triwulan terbaca akurat tanpa nol atau pergeseran zona waktu.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Dukungan PDF "Laporan Ketersediaan Dana Detail" & Pembersihan File Drive: anggaranPdfParser kini mengenali laporan SAKTI berjudul LAPORAN KETERSEDIAAN DANA DETAIL TA YYYY, dan anggaranService otomatis menghapus cache file_id lama saat file di folder Google Drive dihapus/diganti.' },
            { tag: 'FIX', tone: 'success', text: 'Perbaikan Crash toast.warn & Pesan Sinkron Parsial: menambahkan alias warn: warning di useToast.js (memperbaiki error r.warn is not a function) serta menampilkan nama file & alasan kendala asli saat sinkron Realisasi Anggaran parsial.' }
        ]
    },
    {
        version: 'v0.3.2',
        date: '30 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Leaderboard Hakim & Panitera Pengganti interaktif dengan laci rincian perkara & redesign podium 3 besar yang adil, perbaikan sinkronisasi MIS Badilum (102/102 tabel), optimasi aset visual (-74,7%), serta overhaul navigasi & pengalaman mobile.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Leaderboard Hakim & Panitera Pengganti Interaktif: klik angka/nama untuk membuka laci rincian perkara & susunan majelis (bisa klik kolega untuk loncat antar-personel), default Penugasan Utama (aktif = Y) yang tepat cocok dengan total perkara tahunan + opsi Sertakan pengganti & rincian +X pengganti beserta atribusi Digantikan oleh, tahap Upaya Hukum (Banding/Kasasi/PK) bertanda ungu terpisah dari perkara berjalan, sparkline 6 bulan, perbandingan periode, dan deep-link URL.' },
            { tag: 'UI', tone: 'cyan', text: 'Redesign Podium 3 Besar & Tie-Breaker Adil: pemecah seri berbasis peran dominan (Ketua → Tunggal → Anggota 1 → berjalan) dengan badge Seri, podium rata alas tanpa melayang, warna medali murni (Emas/Perak/Perunggu), bar peran tersegmentasi + tooltip mikro instan, highlight silang podium ↔ tabel, serta modal pratinjau potret.' },
            { tag: 'SYNC', tone: 'success', text: 'Perbaikan MIS Badilum & 20 Peningkatan Sinkronisasi: perbaikan handshake sesi GET /mis/sinkronisasi (atasi HTTP 403), verifikasi sinkronisasi 102/102 tabel, serta peningkatan stabilitas & diagnostik Monitoring Sinkron dan skrip deploy/sync-nightly.' },
            { tag: 'MOBILE', tone: 'cobalt', text: 'Overhaul Navigasi & UX Mobile: bottom bar dinamis mengikuti sidebarItems.js (5 menu aktif: Data, Anggaran, EIS, Si Cepu berikon perisai, Sinkron + tombol drawer ☰ di TopBar), perbaikan bottom sheet Notifikasi via Teleport ke body lengkap dengan swipe-to-dismiss & format nama pihak rapi, declutter Si Cepu mobile (Pantau, tanpa duplikasi tab & potongan tanggal), kontrol periode 2-baris di Leaderboard mobile, dan fade mask triage Dashboard.' },
            { tag: 'PERF', tone: 'success', text: 'Optimasi Aset Visual & Performa Mobile: kompresi aset gambar dari 4,46 MB menjadi 1,13 MB (-74,7%), penghapusan backdrop-filter berat di TopBar/bottom bar/backdrop mobile, dan peningkatan ruang aman bawah layar (safe-area-inset + dvh).' }
        ]
    },
    {
        version: 'v0.3.1',
        date: '29 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Tab Kemarin (H-1) Si Cepu lengkap dengan status BHT & Inzage, sinkronisasi & optimasi menyeluruh Bot WhatsApp beserta logo Natuna Sakti pada kartu PNG, foto resmi & gelar akademik lengkap Hakim dan Panitera Pengganti, peningkatan animasi SVG background, serta polish UI/UX Desktop & Mobile.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Si Cepu · Tab Kemarin (H-1) & Status BHT/Inzage Terpadu: status BHT dan Inzage kini tampil jelas pada tab Kemarin, Hari Ini, dan tanggal pilihan (BHT Lengkap, BHT Diinput · Batas Arsip, Arsip Lewat, dan Belum Diinput), tersinkron penuh dengan perintah !cepu kemarin, kartu bukti PNG hijau, serta pratinjau WA otomatis.' },
            { tag: 'BOT', tone: 'success', text: 'Sinkronisasi & Optimasi Bot WhatsApp: penambahan logo Natuna Sakti pada kartu PNG, perbaikan crash softReconnect, timeout kirim (15s/25s) & batas antrean aman, dedupe nama PP dan lookup kontak lintas peran, cache konfigurasi/evaluasi SIPP & LRU kartu PNG, rate limit 6 perintah/menit, filter DM khusus nomor terdaftar, backup otomatis creds.json, serta metrik kesehatan bot live.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Foto Resmi & Gelar Lengkap Hakim / Panitera Pengganti: seluruh 12 Hakim dan 4 Panitera Pengganti PN Natuna kini tampil dengan foto resmi serta gelar akademik lengkap di Leaderboard Dashboard dan avatar petugas di seluruh tab Si Cepu.' },
            { tag: 'UI', tone: 'cyan', text: 'Upgrade Animasi SVG Background (20 Peningkatan): ombak ambient dual-layer dengan garis kontur maritim Natuna dan tint warna adaptif per halaman, efek blueprint draw-in & status aktif/semantik pada siluet gedung pengadilan, kompas sidebar multi-lapisan, jalur aliran relay sinkronisasi live, serta auto-pause saat tab tersembunyi, transisi tema (0-lag), dan mode mobile.' },
            { tag: 'POLISH', tone: 'success', text: 'Penyempurnaan UI/UX & Declutter Menyeluruh: perapian 8 sesi pada seluruh fitur aktif (Dashboard, Realisasi Anggaran, Monitoring EIS, Si Cepu, dan Monitoring Sinkron) dengan penghapusan keyframe mati & double-masking CSS.' }
        ]
    },
    {
        version: 'v0.3.0',
        date: '28 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Hadirnya tab Realisasi Anggaran DIPA 01 & 03, penyederhanaan antarmuka & filter harian Bot WA Si Cepu, pemolesan kartu bukti PNG dengan sorotan merah deadline BHT hari ini, serta optimasi performa dan penyempurnaan UI/UX global Desktop & Mobile.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Tab Realisasi Anggaran DIPA 01 & 03: sinkron otomatis tiap 10 menit dari Google Drive dengan parser PDF murni Node (tanpa dependensi baru), deteksi otomatis tahun/bulan, ringkasan eksekutif untuk pimpinan, perbandingan DIPA 01 vs DIPA 03, serta laci rincian kegiatan tanpa tombol ekspor ulang.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Si Cepu · Mode Tunggal, 5 Perintah Utama & Pratinjau Langsung: 3 kartu preset disederhanakan menjadi 1 Mode Card (Otomatis 08:00 & 15:00 vs Manual / Pantau) dengan alur visual Tuntas otomatis. Kalender & Rencana Aksi Bot kini menampilkan gelembung pratinjau pesan grup WA berisi gambar PNG asli beserta teksnya.' },
            { tag: 'EIS', tone: 'success', text: 'Sidang & BHT Hari Ini Terpadu: seluruh jadwal sidang hari ini langsung tampil tanpa menunggu jam mulai lewat (only_after_hearing_time default nonaktif). Filter baru alarm_deadline_scope default Tepat Hari Ini Saja (due_today_only) agar hanya BHT & Inzage jatuh tempo hari ini yang tampil di Tab 1, !cepu, dan WA otomatis, sementara data lewat/mendatang tetap lengkap di tab Audit serta !cepu inzage / !cepu bht.' },
            { tag: 'UI', tone: 'cyan', text: 'Pemolesan Kartu PNG Si Cepu: pil status simetris rata tengah, kolom temuan sejajar vertikal, kapitalisasi nama ruang & agenda dirapikan, format tanggal Indonesia singkat, serta penekanan merah mencolok (header, garis kiri 5px, badge & pil DEADLINE HARI INI) untuk BHT jatuh tempo hari ini.' },
            { tag: 'PERF', tone: 'success', text: 'Optimasi Performa & Polish UI/UX Global: menghilangkan lag saat berganti Light/Dark Mode serta declutter menyeluruh di Dashboard, Realisasi Anggaran, Monitoring EIS, Si Cepu, dan Monitoring Sinkron untuk Desktop maupun Mobile.' }
        ]
    },
    {
        version: 'v0.2.6',
        date: '27 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Peningkatan kelincahan & keandalan bot WA Si Cepu (25 upgrade teknis), pengaman hari libur & cuti bersama kedap di seluruh jalur otomatis, modal daftar libur SKB 2026–2027 & libur lokal, serta kalender mini simulasi rencana aksi bot jam demi jam.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: '25 Peningkatan Teknis Bot WA Si Cepu: query 1 perkara cepat (--sicepu-case), LRU cache PNG & warm-up WASM saat boot, antrean WA 2-prioritas (balasan interaktif didahulukan), heartbeat deteksi zombie socket + auto-reconnect, cache versi Baileys 24 jam, listener perubahan anggota grup ter-debounce, pre-warm 2 menit sebelum slot, mutex per-slot, retry backoff [2, 5, 10, 15] menit, antrean outbox saat WA offline + auto-flush saat reconnect, circuit-breaker media PNG 15 menit, konteks 1 perkara via reply quotedStanzaId, pengalihan DM saat jam tenang, scheduler adaptif 5/10/30 menit dengan mutex terpisah, serta housekeeping mingguan Minggu 03:00 WIB dengan WAL checkpoint.' },
            { tag: 'EIS', tone: 'success', text: 'Pengaman Hari Libur & Cuti Bersama Kedap: seluruh jalur otomatis (slot alarm, All-Clear, DM sore, pre-warm, outbox, suggestUntaggedStaffMatches, notifyScheduledSyncResult, notifyAdminHealth, checkSyncMonitorHealth, dan Digest Senin) senyap total pada akhir pekan, Libur Nasional & Cuti Bersama SKB 3 Menteri (2026–2027), serta libur lokal (custom_holidays / perintah !cepu libur & !cepu batal-libur). Pada hari kerja tanpa jadwal sidang, slot 07:45 otomatis senyap sementara BHT, Inzage, Memori/Upaya Hukum, Minutasi, dan Penahanan tetap diingatkan.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Modal Daftar Hari Libur & Cuti Bersama (GET /api/sicepu/holidays): bisa dibuka dari strip status Si Cepu maupun tab Pengaturan WA → Jadwal & Riwayat dengan filter tahun (2026/2027), kategori (Libur Nasional, Cuti Bersama, Lokal), dan Mendatang saja. Admin dapat menambah/menghapus libur lokal yang langsung menggeser perhitungan hari kerja BHT, Inzage (7 HK), Kasasi, dan Delegasi.' },
            { tag: 'UI', tone: 'cyan', text: 'Kalender Mini & Rencana Aksi Bot (GET /api/sicepu/planner): tampil di Si Cepu → Pengaturan WA → Jadwal & Riwayat dengan indikator titik sidang, tenggat jatuh tempo tepat di tanggal tersebut, rekap Jumat, dan warna libur/akhir pekan. Klik tanggal mana pun untuk memeriksa prediksi aksi bot jam demi jam, rincian perkara & tenggat, serta tombol 1-klik Tandai/Batalkan Libur Lokal.' }
        ]
    },
    {
        version: 'v0.2.5',
        date: '23 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Overhaul kartu bukti PNG Si Cepu ramah layar HP & bot WA 2-arah (08:00 & 15:00, All-Clear seketika, DM & reply cepat), percepatan sinkron paralel 2 gelombang tanpa ubah file vendor SJA/XML, content-hash diffing auto-sync 10 menit, diagnostik selisih EIS, serta overhaul UI mobile & decluttering menyeluruh.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Bot WhatsApp Si Cepu (Bukti Gambar PNG & Simplicity): kartu bukti PNG portrait-friendly (760px × 2x) dengan checklist faktual OK/BELUM per perkara, pengelompokan per Panitera Pengganti, cap waktu DATA SIPP, stempel belum update sejak pagi, kartu hijau PNG All-Clear otomatis di jam berapa pun (sidang + BHT/Inzage/Tahanan/Minutasi/Upaya Hukum), skip otomatis slot 15:00 bila sudah tuntas, 4 perintah utama + japri DM + reply cepat (ok <nomor>), 3 preset (Ringkas 08:00 & 15:00, Ketat EIS, Manual Saja), tombol Salin Gambar & Unduh PNG per perkara, penghapusan dead-code HTML Puppeteer, serta graceful shutdown WA pada SIGTERM/SIGINT.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Percepatan & Keandalan Monitoring Sinkron (tanpa mengubah SJA.exe maupun XML vendor): jalur paralel 2 gelombang (MA + Web) → (PT-Kepri + MIS), MIS Badilum newest-first + fast probe bulan berjalan + split-queue concurrency, mode Sinkron Kilat EIS (~33 tabel inti via XML temporer read-only), auto-retry selektif tabel gagal hingga tuntas, pre-warm Xvfb/wineserver CentOS, perbaikan false-alarm selisih SJA, dan penghapusan kartu ekspor XML/CSV.' },
            { tag: 'EIS', tone: 'success', text: 'Auto-Sync 10 Menit Lokal Lebih Cepat & Real-Time: content-hash diffing di SQLite (sippSyncService) melewati penulisan ulang perkara identik tanpa melewatkan 1 perubahan pun termasuk perkara lama, penyatuan jadwal 10 menit Dashboard + Si Cepu + Monitoring EIS secara paralel, serta pembaruan real-time di antarmuka.' },
            { tag: 'EIS', tone: 'success', text: 'Diagnostik Selisih Monitoring EIS: pemetaan langsung penyebab selisih antara angka resmi EIS Badilum dan SIPP lokal serta penataan tab Bisa Diperbaiki sebagai tampilan utama.' },
            { tag: 'UI', tone: 'cyan', text: 'Overhaul UI Mobile & Decluttering Lintas Modul: penyederhanaan Dashboard, Si Cepu, Monitoring EIS, Monitoring Sinkron, Laporan, dan Kasir bebas kotak clutter, z-index modal aman di HP, guard anti-zoom iOS 16px, serta tata letak kartu vertikal responsif.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Peningkatan Bot WA Natural & Kartu PNG: singkatan (sdh/udh/beres semua), multi-perkara (sudah 56 57), balas emoji (👍/✅), sapaan DM, perintah baru (!cepu besok, kemarin, bas, putusan, kritis, cari, daftar, batal, jeda), pairing code 8 digit, snooze multi-hari (1-5h), catch-up 30 menit + auto-retry, webhook admin offline, toggle metrik positif mingguan, serta upgrade kartu PNG (hero banner ringkas, nomor perkara ter-highlight, mode auto-compact >5 baris).' },
            { tag: 'UI', tone: 'cyan', text: '29 Penyempurnaan Declutter & Animasi UI: header modal pratinjau WA 1 baris + optgroup cakupan, DetailPanel header flat aksen atas 3px + transisi ↑/↓ + Minutasi ringkas, PerkaraTable kolom Anon & No lebih tenang + quick preview 140ms, TopBar cross-fade + LiveIndicator ringkas, penyatuan filter & chip ringkasan Laporan + highlight riwayat export, bar saldo horizontal tunggal + optgroup buku di KasirView, kartu statis flat hairline, micro-press taktil, transisi tema 200ms, dan shape-matched skeleton loaders.' }
        ]
    },
    {
        version: 'v0.2.4',
        date: '17 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Migrasi penuh renderer kartu WA Si Cepu ke @resvg/resvg-wasm (tanpa Chromium/Puppeteer), pendeteksian Inzage/Upaya Hukum/Verstek/Delegasi/Eksekusi yang lebih akurat, panel rekonsiliasi Monitoring EIS, penguatan Monitoring Sinkron, serta pemolesan UI dan animasi.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Renderer kartu PNG WhatsApp Si Cepu berbasis @resvg/resvg-wasm + font Geist TTF terbundel tanpa ketergantungan Puppeteer/Chromium (identik & ringan di Windows maupun CentOS 7), dilengkapi paginasi dinamis berbasis tinggi piksel, chip tahapan upaya hukum, tabel terpisah Delegasi Masuk, banner Selesai sejak pagi, dan pengingat ulang 16:00 WIB pintar (quoted bump bila temuan identik dengan 15:00 WIB).' },
            { tag: 'EIS', tone: 'success', text: 'Perluasan logika deteksi Si Cepu: Inzage 3 tingkat (Banding Wajib EIS 7 HK, Kasasi & PK Kontrol Pra-Kirim) dengan deteksi parsial per sisi pihak & pantauan masa baca 14 hari, tenggat Memori/Kontra (termasuk Kasasi H-4 & SK TMS >14 hari), status tunggu PBT Putusan Verstek, penahanan tingkat kasasi, telaah eksekusi perdata, atribusi Jurusita pada e-doc/pengiriman Delegasi Masuk, pengabaian otomatis perkara cabut/gugur/TMS, serta deteksi sidang pertama Perdata tanpa entri relaas (relaas_total = 0).' },
            { tag: 'EIS', tone: 'success', text: 'Rekonsiliasi & kroscek Monitoring EIS Badilum: panel rekonsiliasi selisih EIS vs SIPP lokal (eisReconcile), pelacakan perubahan antar-snapshot, ekspor temuan, kirim pengingat WA per perkara langsung dari drawer EIS, serta perbaikan kroscek Dokumen Elektronik Relaas Panggilan Sidang Pertama untuk perkara Perdata yang belum memiliki baris relaas.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Penguatan Monitoring Sinkron tanpa mengubah file XML asli SJA: validasi preflight paket, tetap melanjutkan tahap Delegasi & Sinkron Data saat persiapan before.xml PT-Kepri gagal (status parsial), retry otomatis saat macet, pemulihan stale lock, dukungan Reset & Sinkron Ulang MIS Badilum berproteksi PIN Admin saat baris Badilum berlebih (excess), statistik 14 hari, run diff, dan ekspor log CSV.' },
            { tag: 'UI', tone: 'cyan', text: 'Pemolesan menyeluruh antarmuka, keterbacaan, dan animasi modern di seluruh halaman: penyederhanaan tata letak bebas kotak berlebih, ilustrasi status bersih & keadaan kosong, transisi tab/tema yang mulus, resolusi @lid grup WA untuk !cepu saya, serta alert kesehatan sinkronisasi ke DM Admin IT.' }
        ]
    },
    {
        version: 'v0.2.3',
        date: '15 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Pratinjau & pengiriman WhatsApp Si Cepu berbasis screenshot PNG multi-halaman, 20 peningkatan bot WA 2-arah & sistem pengingat (tanpa AI), Leaderboard Hakim & Panitera Pengganti, serta overhaul tampilan mobile.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Pratinjau & pengiriman WhatsApp Si Cepu berbasis screenshot kartu PNG resolusi tinggi (terbagi otomatis maks. 7 baris/halaman) dengan pengantar fokus PP dan @mention otomatis.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Peningkatan bot WhatsApp 2-arah: reaksi emoji (⏳ → ✅/❌), quoted reply, cooldown per-(pengirim + perintah) 60 detik, cek 1 perkara (!cepu <nomor>), verifikasi pasca-input (!cepu ok <nomor>), serta snooze harian (!cepu tunda <nomor> <alasan>).' },
            { tag: 'EIS', tone: 'success', text: 'Pengingat baru & prioritas: Penahanan Kritis, Inzage Banding 7 hari kerja, Minutasi H-2/H-1, Upaya Hukum & Delegasi, badge URGENT < 6 JAM untuk batas 1×24 jam, Jadwal Sidang Pagi (07:45 WIB), Pengingat Ulang Sore (16:00 WIB) dengan progres, dan Rekap Mingguan Jumat (16:15 WIB).' },
            { tag: 'BARU', tone: 'cobalt', text: 'Keandalan & pengaman operasional: waktu selesai sidang (sampai_jam) + jeda (default 30 menit), eskalasi DM sore opsional, auto-reconnect tanpa batas + watchdog 5 menit, notifikasi kesehatan sistem ke DM Admin IT, tombol tes dry-run Admin IT, pencocok anggota grup WA, dan peringatan waktu kirim (libur/luar jam kerja).' },
            { tag: 'UI', tone: 'cyan', text: 'Leaderboard Dashboard kini terbagi 2 sub-tab (Hakim dan Panitera Pengganti), overhaul tampilan mobile (navigasi bawah & tata letak potret/lanskap yang rapi), penyeragaman tabel Audit EIS & BHT (petugas 1 baris), perbaikan batas tab aktif, serta kejelasan status pihak_dipublikasikan = NULL dari e-Berpadu.' }
        ]
    },
    {
        version: 'v0.2.2',
        date: '14 Desember 2026',
        badge: 'Rilis',
        badgeTone: 'muted',
        summary: 'Rebranding logo Natuna SAKTI, auto-sinkron SIPP terpadu tiap 10 menit, perbaikan logika sifat sidang KDRT, perombakan tipografi Geist & modal catatan rilis, serta penyempurnaan antarmuka menyeluruh.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Auto-sinkron terpadu tiap 10 menit WIB untuk Dashboard SIPP, Monitoring EIS, dan Si Cepu dengan pembaruan layar otomatis tanpa muat ulang (sinkron manual tetap terpisah).' },
            { tag: 'EIS', tone: 'success', text: 'Perbaikan logika sifat sidang KDRT di Si Cepu: pemeriksaan KDRT non-seksual mengikuti penetapan Majelis (Terbuka/Tertutup), sementara KDRT berunsur kekerasan seksual/anak tetap wajib Tertutup dan sidang putusan akhir wajib Terbuka.' },
            { tag: 'UI', tone: 'cyan', text: 'Rebranding logo Natuna SAKTI beresolusi tinggi (varian permukaan gelap, terang, dan ikon sidebar/favicon) serta peningkatan keterbacaan tipografi dengan font Geist & Geist Mono.' },
            { tag: 'UI', tone: 'cyan', text: 'Perombakan modal Catatan Rilis & Tentang Aplikasi dengan logo resmi, riwayat versi lipat-buka, tab Ringkasan Fitur berikon, serta footer kredit pengembang PN Natuna.' },
            { tag: 'UI', tone: 'cyan', text: 'Penyempurnaan UX lintas halaman: pengelompokan temuan berulang per perkara, tombol salin nomor perkara 1-klik, toggle switch modern di Pengaturan WA, mini-card Slot Jam Alarm, filter Belum ada WA, Pintasan Cepat Ctrl+K, perbaikan ikon & klik notifikasi, serta perbaikan pil versi & tooltip instan di sidebar ringkas.' }
        ]
    },
    {
        version: 'v0.2.1',
        date: '14 Desember 2026',
        badge: 'Pemeliharaan',
        badgeTone: 'muted',
        summary: 'Perbaikan pembacaan SIPP live di Si Cepu, pelacakan BAS unggah dini & selisih MIS excess di Monitoring EIS, serta rombak antarmuka catatan rilis.',
        changes: [
            { tag: 'FIX', tone: 'danger', text: 'Memperbaiki error OperationalError (Unknown column pa.id) saat Si Cepu membaca perkara_putusan_anonim dari SIPP live.' },
            { tag: 'EIS', tone: 'success', text: 'Menampilkan BAS yang diunggah sebelum tanggal sidang (early upload) dan berkas non-PDF langsung pada tab "Perlu dicek" di drawer Monitoring EIS.' },
            { tag: 'EIS', tone: 'success', text: 'Menjelaskan selisih tabel MIS berstatus excess (Badilum > Lokal, seperti perkara_jadwal_sidang) langsung di bagian atas drawer EIS.' },
            { tag: 'UI', tone: 'cyan', text: 'Menghadirkan modal Catatan Rilis interaktif dengan tab Riwayat Perubahan, Ringkasan Fitur, serta label kategori terstruktur.' }
        ]
    },
    {
        version: 'v0.2',
        date: '13 Desember 2026',
        badge: 'Rilis Mayor',
        badgeTone: 'info',
        summary: 'Peluncuran penuh modul Si Cepu & Bot WhatsApp 2-arah, redesign antarmuka modern (Mode Terang & Mode Gelap), serta pembaruan tata letak tabel.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Si Cepu: sinkron otomatis tiap 10 menit (hari kerja, melewati libur SKB 3 Menteri), klasifikasi agenda toleran typo, cek BAS PDF, putusan (.rtf/.docx/.doc/.pdf), saksi, & e-Litigasi.' },
            { tag: 'EIS', tone: 'success', text: 'Validasi sifat sidang Terbuka/Tertutup (termasuk kewajiban terbuka pada sidang putusan akhir) serta pemeriksaan anonimisasi 2-arah & deteksi kebocoran nama pihak.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Audit Keseluruhan 6 kategori EIS, pengingat BHT terjadwal (08:00 & 15:00 WIB) dengan indikator Belum Waktunya BHT, plus tab Statistik tren 14 hari.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Bot & notifikasi WhatsApp 2-arah (Baileys) dengan mention petugas PP/JS, notifikasi All-Clear, dan proteksi PIN Admin pada pengaturan WA.' },
            { tag: 'UI', tone: 'cyan', text: 'Redesign UI modern: Mode Terang anti-silau & Mode Gelap berkontras tinggi, sidebar kiri yang dapat dilipat, serta menu Aa (skala teks & pengatur animasi).' },
            { tag: 'UI', tone: 'cyan', text: 'Perbaikan tata letak tabel modern, indikator status kiri, label Disamarkan/Publik, ringkasan metrik EIS terpadu, serta transisi antarmuka yang halus.' }
        ]
    },
    {
        version: 'v0.1',
        date: 'Initial Release',
        badge: 'Initial Release',
        badgeTone: 'muted',
        summary: 'Rilis perdana NatunaSakti yang menyatukan pemantauan perkara SIPP lokal, Monitoring EIS Badilum, Monitoring Sinkron, serta fondasi laporan kepaniteraan.',
        changes: [
            { tag: 'BARU', tone: 'cobalt', text: 'Dashboard Data Perkara lengkap dengan filter jenis/tahun/status, pencarian cepat, tampilan tabel & kanban, grafik tren, serta panel detail jadwal & putusan.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Leaderboard Hakim berbasis tanggal penetapan dengan pemisahan peran Hakim Ketua, Tunggal, dan Anggota.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Sinkronisasi read-only database SIPP (MariaDB sipp32) via SSH tunnel + DPAPI ke cache SQLite lokal.' },
            { tag: 'EIS', tone: 'success', text: 'Monitoring EIS Badilum tanpa Chromium (Kinerja, Kepatuhan, Kelengkapan, Kesesuaian, Konversi), simulasi dampak skor, tren bulanan, dan status tabel MIS.' },
            { tag: 'BARU', tone: 'cobalt', text: 'Monitoring Sinkronisasi MA, PT-Kepri, Web SIPP, & MIS Badilum beserta generator Laporan Akurasi SIPP Bulanan/Mingguan.' }
        ]
    }
]
