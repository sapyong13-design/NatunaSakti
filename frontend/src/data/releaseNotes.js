export const CURRENT_VERSION = 'v0.2.4'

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
        version: 'v0.2.4',
        date: '17 Desember 2026',
        badge: 'Terbaru',
        badgeTone: 'accent',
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
