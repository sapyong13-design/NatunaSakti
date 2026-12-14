export const CURRENT_VERSION = 'v0.2.1'

export const APP_QUICK_NOTES = {
    summary: 'NatunaSakti adalah pusat kendali kepaniteraan & monitoring SIPP internal Pengadilan Negeri Natuna Kelas II (read-only ke SIPP, tanpa mengubah data SIPP).',
    pillars: [
        {
            title: 'Dashboard Data Perkara & Hakim',
            desc: 'Memantau register perkara, statistik tahunan/bulanan, jadwal sidang, putusan, anonimisasi publikasi, serta Leaderboard Hakim.'
        },
        {
            title: 'Monitoring EIS & Status MIS',
            desc: 'Membaca nilai resmi EIS Badilum 5 tab, mengaudit kepatuhan lokal SIPP, simulasi dampak skor, dan mendeteksi selisih tabel MIS.'
        },
        {
            title: 'Si Cepu & Pengingat WhatsApp',
            desc: 'Cek otomatis SIPP tiap 10 menit pasca-sidang, audit 6 kategori EIS, pengingat BHT 08:00/15:00 WIB, serta bot WhatsApp 2-arah.'
        },
        {
            title: 'Monitoring Sinkron',
            desc: 'Memantau riwayat & status sinkronisasi otomatis ke MA, PT-Kepri, Web SIPP, dan MIS Badilum secara real-time.'
        }
    ]
}

export const RELEASE_HISTORY = [
    {
        version: 'v0.2.1',
        date: '14 Desember 2026',
        badge: 'Terbaru',
        badgeTone: 'accent',
        summary: 'Perbaikan pembacaan SIPP live di Si Cepu, pendeteksian BAS unggah dini & selisih MIS excess di Monitoring EIS, serta modal catatan rilis interaktif.',
        changes: [
            'Memperbaiki error OperationalError (Unknown column pa.id) saat Si Cepu membaca perkara_putusan_anonim dari SIPP live.',
            'Menampilkan BAS yang diunggah sebelum tanggal sidang (early upload) dan berkas non-PDF langsung pada tab "Perlu dicek" di drawer Monitoring EIS.',
            'Menjelaskan selisih tabel MIS berstatus excess (Badilum > Lokal, seperti perkara_jadwal_sidang) langsung di bagian atas drawer EIS.',
            'Menjadikan badge versi di sidebar dapat diklik untuk membuka ringkasan fitur aplikasi (Quick Notes) dan riwayat perubahan dari v0.1 hingga versi terbaru.'
        ]
    },
    {
        version: 'v0.2',
        date: '13 Desember 2026',
        badge: 'Rilis Mayor',
        badgeTone: 'info',
        summary: 'Peluncuran penuh modul Si Cepu & Bot WhatsApp 2-arah, perombakan total antarmuka Persona 3 Reload (Light & Dark), dan overhaul tabel modern.',
        changes: [
            'Si Cepu: sinkron otomatis tiap 10 menit (hari kerja, melewati libur SKB 3 Menteri), klasifikasi agenda toleran typo, cek BAS PDF, putusan/penetapan (.rtf/.docx/.doc/.pdf), penundaan, saksi, dan e-Litigasi.',
            'Validasi sifat sidang Terbuka/Tertutup (termasuk kewajiban terbuka pada sidang putusan akhir) serta pemeriksaan anonimisasi 2-arah & deteksi kebocoran nama pihak.',
            'Audit Keseluruhan 6 kategori EIS, pengingat BHT terjadwal (08:00 & 15:00 WIB) dengan indikator Belum Waktunya BHT, serta tab Statistik tren 14 hari.',
            'Bot & notifikasi WhatsApp 2-arah (Baileys) dengan mention petugas PP/JS, notifikasi All-Clear, dan proteksi PIN Admin pada pengaturan WA.',
            'Antarmuka Persona 3 Reload: Light Mode SEES Daylight Split-Chrome anti-silau & Dark Hour Midnight, sidebar kiri collapsible (grup SEGERA HADIR), menu Aa (skala teks & Efek Gerak P3R).',
            'Overhaul tabel modern 12px dengan garis hairline, status rail kiri 3px, pill Disamarkan/Publik, unified metric strip EIS, serta animasi P3R & panduan DESIGN.md.'
        ]
    },
    {
        version: 'v0.1',
        date: 'Initial Release',
        badge: 'Initial Release',
        badgeTone: 'muted',
        summary: 'Rilis perdana NatunaSakti yang menyatukan pemantauan perkara SIPP lokal, Monitoring EIS Badilum, Monitoring Sinkron, serta fondasi laporan kepaniteraan.',
        changes: [
            'Dashboard Data Perkara lengkap dengan filter jenis/tahun/status, pencarian cepat, tampilan tabel & kanban, grafik tren, serta panel detail jadwal & putusan.',
            'Leaderboard Hakim berbasis tanggal penetapan dengan pemisahan peran Hakim Ketua, Tunggal, dan Anggota.',
            'Sinkronisasi read-only database SIPP (MariaDB sipp32) via SSH tunnel + DPAPI ke cache SQLite lokal.',
            'Monitoring EIS Badilum tanpa Chromium (Kinerja, Kepatuhan, Kelengkapan, Kesesuaian, Konversi), simulasi dampak skor, tren bulanan, dan status tabel MIS.',
            'Monitoring Sinkronisasi tujuan MA, PT-Kepri, Web SIPP, dan MIS Badilum beserta generator Laporan Akurasi SIPP Bulanan/Mingguan & modul Kasir (In Development).'
        ]
    }
]
