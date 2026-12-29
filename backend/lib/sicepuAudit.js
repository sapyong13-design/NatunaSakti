const { isHoliday } = require('./holidays');
const { classifyAgenda } = require('./sicepuAgenda');
const {
    todayJakarta,
    currentTimeJakarta,
    formatIndoDate,
    formatShortIndoDate,
    shiftIsoDate,
    isWorkday,
    addWorkdaysIso,
    normalizeName,
    stripAcademicTitles,
    normalizePhone,
    toWhatsAppJid,
    parseTimeHHMM,
    summarizeFindingShort,
    resolveEscalationHeader,
    formatDashboardFooter,
    buildContactLookup,
    resolveStaffRecipients,
    isFinalDecisionAgenda,
    isWitnessPostponed,
    classifyCaseConfidentiality,
    requiresCaseAnonymization,
    evaluateHearingVisibility,
    evaluateAnonymizationQuality,
    basUploadedDateJakarta
} = require('./sicepuRules');

const AUDIT_CATEGORIES = [
    {
        id: 'A_pendaftaran',
        label: 'A. Daftar & Penetapan Awal',
        shortLabel: 'Daftar & Penetapan',
        description: 'Dakwaan/petitum, publikasi pihak SK KMA 2-144, barang bukti, nilai sengketa, penetapan majelis/PP/JS/PHS.'
    },
    {
        id: 'B_sidang',
        label: 'B. Persidangan & Penahanan',
        shortLabel: 'Sidang & Tahanan',
        description: 'Sidang belum ditunda, sifat sidang (terbuka/tertutup), BAS PDF, saksi 7 kolom, tuntutan, relaas I, court calendar, penahanan, mediasi/diversi.'
    },
    {
        id: 'C_putusan',
        label: 'C. Putusan, Minutasi & Arsip',
        shortLabel: 'Putusan & Arsip',
        description: 'Tenggat minutasi 7/14 hari, e-doc putusan & kesesuaian anonimisasi, penahanan putus, agenda/sifat sidang terakhir wajib terbuka, tanggal putusan, BHT, sisa biaya, arsip.'
    },
    {
        id: 'D_upaya_hukum',
        label: 'D. Upaya Hukum & Delegasi',
        shortLabel: 'Upaya Hukum & Delegasi',
        description: 'Batas pemberitahuan, inzage, memori, kirim berkas banding/kasasi/PK serta relaas delegasi masuk.'
    },
    {
        id: 'E_kinerja',
        label: 'E. Peringatan Kinerja 5 Bulan',
        shortLabel: 'Kinerja 5 Bulan',
        description: 'Perkara aktif yang mendekati atau melewati batas penyelesaian 5 bulan.'
    },
    {
        id: 'F_kepatuhan_24jam',
        label: 'F. Kepatuhan Input 1×24 Jam',
        shortLabel: 'Kepatuhan 1×24 Jam',
        description: 'Evaluasi ketepatan waktu input ≤ 1×24 jam bulan berjalan (penundaan, daftar, penetapan, putusan, minutasi, penahanan, upaya hukum).'
    }
];

const AUDIT_RULE_META = [
    // A
    { id: 'dakwaan_petitum', categoryId: 'A_pendaftaran', label: 'E-Doc Dakwaan / Petitum', role: 'admin', description: 'Perkara bulan berjalan wajib unggah dakwaan (pidana) atau petitum (perdata) berformat .pdf/.rtf/.doc/.docx.' },
    { id: 'publikasi_pihak', categoryId: 'A_pendaftaran', label: 'Publikasi Pihak (SK KMA 2-144)', role: 'admin', description: 'Perkara wajib anonimisasi (anak, perceraian, KDRT, kesusilaan) harus bertanda pihak_dipublikasikan = T.' },
    { id: 'barang_bukti', categoryId: 'A_pendaftaran', label: 'Pencatatan Barang Bukti (Opsional)', role: 'admin', description: 'Pengingat opsional jika perkara pidana memiliki barang bukti yang belum dicatat.' },
    { id: 'nilai_sengketa', categoryId: 'A_pendaftaran', label: 'Nilai Sengketa Gugatan Sederhana', role: 'admin', description: 'Gugatan sederhana (alur 8) wajib memiliki nilai_sengketa > 0.' },
    { id: 'penetapan_hakim', categoryId: 'A_pendaftaran', label: 'Penetapan Majelis / Hakim', role: 'hakim', description: 'Penetapan majelis/hakim maksimal 3 hari sejak pendaftaran.' },
    { id: 'penetapan_pp', categoryId: 'A_pendaftaran', label: 'Penetapan Panitera Pengganti', role: 'admin', description: 'Penunjukan PP maksimal 3 hari sejak penetapan hakim.' },
    { id: 'penetapan_js', categoryId: 'A_pendaftaran', label: 'Penetapan Jurusita (Perdata)', role: 'admin', description: 'Penetapan jurusita perdata maksimal 3 hari sejak penetapan hakim.' },
    { id: 'penetapan_phs', categoryId: 'A_pendaftaran', label: 'Penetapan Hari Sidang I (PHS)', role: 'hakim', description: 'Penetapan hari sidang pertama (non-anak) maksimal 3 hari sejak penetapan hakim.' },
    { id: 'kode_satker', categoryId: 'A_pendaftaran', label: 'Kesesuaian Kode Satker', role: 'admin', description: 'Bagian akhir nomor perkara harus sesuai kode satker PN Ntn.' },

    // B
    { id: 'sidang_belum_ditunda', categoryId: 'B_sidang', label: 'Sidang Terlewat Belum Ditunda', role: 'panitera', description: 'Perkara aktif (non-mediasi aktif) yang sidang terakhirnya sudah lewat namun belum ada jadwal tunda atau putusan.' },
    { id: 'bas_bulan_ini', categoryId: 'B_sidang', label: 'BAS Bulan Berjalan (PDF)', role: 'panitera', description: 'Seluruh sidang bulan berjalan yang sudah lewat harus punya E-Doc BAS berformat .pdf dan tidak diunggah sebelum tanggal sidang.' },
    { id: 'saksi_bulan_ini', categoryId: 'B_sidang', label: 'Pencatatan Saksi (7 Kolom)', role: 'panitera', description: 'Memeriksa nama saksi dan 7 kolom kelengkapan perkara_pihak5 (jenis saksi, urutan, pihak pengaju, jenis pihak, relasi, alamat).' },
    { id: 'saksi_tanya_jawab', categoryId: 'B_sidang', label: 'Tanya-Jawab Saksi (Opsional)', role: 'panitera', description: 'Opsional: periksa isian Pertanyaan–Jawaban pada tabel perkara_keterangan_saksi (matikan jika dicatat di BAS).' },
    { id: 'tuntutan_bulan_ini', categoryId: 'B_sidang', label: 'Tanggal & E-Doc Tuntutan', role: 'panitera', description: 'Agenda/data tuntutan bulan berjalan wajib memiliki tanggal dan e-doc (.pdf/.rtf/.doc/.docx).' },
    { id: 'relaas_sidang_pertama', categoryId: 'B_sidang', label: 'Relaas Panggilan Sidang I', role: 'jurusita', description: 'Sidang pertama bulan berjalan wajib mengunggah e-doc relaas panggilan untuk setiap pihak.' },
    { id: 'court_calendar_bulan_ini', categoryId: 'B_sidang', label: 'E-Doc Court Calendar', role: 'panitera', description: 'Rencana persidangan (non-praperadilan) wajib disertai e-doc Court Calendar.' },
    { id: 'penahanan_kritis', categoryId: 'B_sidang', label: 'Masa Penahanan Mendekati Habis', role: 'panitera', description: 'Penahanan PN aktif tanpa tanggal selesai, kadaluarsa, atau tersisa <= 10 hari.' },
    { id: 'mediasi_diversi', categoryId: 'B_sidang', label: 'Laporan Mediasi & Diversi', role: 'panitera', description: 'Perkara mediasi perdata / diversi yang belum memiliki tanggal laporan mediator/hakim.' },
    { id: 'sifat_sidang_bulan_ini', categoryId: 'B_sidang', label: 'Sifat Sidang Terbuka / Tertutup', role: 'panitera', description: 'Pemeriksaan perkara anak/perceraian/kesusilaan/kekerasan seksual wajib Tertutup, perkara KDRT non-seksual boleh Terbuka atau Tertutup (sesuai Majelis), perkara umum wajib Terbuka, dan pembacaan putusan wajib Terbuka untuk Umum.' },

    // C
    { id: 'minutasi_tenggat', categoryId: 'C_putusan', label: 'Ketepatan Minutasi (7/14 Hari)', role: 'panitera', description: 'Batas minutasi 7 hari (pidana) / 14 hari (perdata) sejak putus.' },
    { id: 'putusan_doc_bulan_ini', categoryId: 'C_putusan', label: 'E-Doc Putusan & Anonimisasi', role: 'panitera', description: 'Perkara putus wajib memiliki e-doc putusan (.pdf/.rtf/.doc/.docx) serta anonimisasi yang tidak kembar/bocor nama bila wajib (SK KMA 2-144).' },
    { id: 'penahanan_putusan', categoryId: 'C_putusan', label: 'Penahanan Pada Perkara Putus', role: 'panitera', description: 'Perkara pidana putus dengan penahanan PN aktif harus bertanggal dan berlaku sampai tanggal putusan.' },
    { id: 'agenda_sidang_terakhir', categoryId: 'C_putusan', label: 'Agenda Sidang Terakhir Putus', role: 'panitera', description: 'Perkara putus harus memiliki agenda sidang terakhir putusan/penetapan akhir (bukan putusan sela).' },
    { id: 'sifat_sidang_terakhir', categoryId: 'C_putusan', label: 'Sidang Terakhir Wajib Terbuka', role: 'panitera', description: 'Sidang pembacaan putusan akhir (sidang terakhir) wajib berstatus Terbuka untuk Umum, termasuk perkara anak/perceraian/kesusilaan.' },
    { id: 'tanggal_putusan_sidang', categoryId: 'C_putusan', label: 'Tanggal Putusan = Sidang Terakhir', role: 'panitera', description: 'Tanggal putusan harus sama dengan tanggal sidang terakhir di SIPP.' },
    { id: 'bht_kosong', categoryId: 'C_putusan', label: 'Pelaksanaan BHT', role: 'panitera', description: 'Perkara putus tanpa banding yang tanggal BHT masih kosong.' },
    { id: 'sisa_panjar', categoryId: 'C_putusan', label: 'Sisa Panjar Biaya Perkara', role: 'kasir', description: 'Perkara perdata sudah putus tetapi sisa biaya perkara masih > 0.' },
    { id: 'arsip_terlambat', categoryId: 'C_putusan', label: 'Pengarsipan (>3 Hari BHT)', role: 'admin', description: 'Perkara sudah BHT lebih dari 3 hari belum masuk arsip.' },

    // D
    { id: 'banding_tenggat', categoryId: 'D_upaya_hukum', label: 'Tenggat Banding (Notice/Inzage/Kirim)', role: 'panitera', description: 'Pantau pemberitahuan 7 hari, inzage 7 hari kerja, dan kirim PT 14/30 hari (17 hari EIS pidana).' },
    { id: 'kasasi_tenggat', categoryId: 'D_upaya_hukum', label: 'Tenggat Kasasi (Notice/Memori/Kirim)', role: 'panitera', description: 'Pantau pemberitahuan 2/7 hari kerja, penerimaan & penyerahan memori 14 hari, dan kirim MA 65 hari.' },
    { id: 'pk_tenggat', categoryId: 'D_upaya_hukum', label: 'Tenggat Peninjauan Kembali (PK)', role: 'panitera', description: 'Pantau pemberitahuan PK 14 hari, penerimaan memori/kontra PK, dan kirim MA 30 hari (pidana).' },
    { id: 'delegasi_masuk', categoryId: 'D_upaya_hukum', label: 'Relaas Delegasi Masuk (7 Hari Kerja)', role: 'jurusita', description: 'Delegasi masuk yang belum dilaksanakan relaasnya mendekati/lewat 7 hari kerja.' },
    { id: 'eksekusi_perdata', categoryId: 'D_upaya_hukum', label: 'Tindak Lanjut Eksekusi & Aanmaning', role: 'jurusita', description: 'Pantau resume/telaah eksekusi, unggahan E-Doc Aanmaning, dan tindak lanjut pasca-teguran 8 hari.' },

    // E
    { id: 'kinerja_5_bulan', categoryId: 'E_kinerja', label: 'Penyelesaian Tepat Waktu (5 Bulan)', role: 'hakim', description: 'Perkara aktif yang mendekati (H-14) atau melewati batas 5 bulan kalender.' },

    // F
    { id: 'kepatuhan_penundaan_24j', categoryId: 'F_kepatuhan_24jam', label: 'Input Penundaan Sidang ≤ 1×24 Jam', role: 'panitera', description: 'Audit ketepatan input penundaan jadwal sidang (sys_audittrail) ≤ 1×24 jam dari sidang sebelumnya.' },
    { id: 'kepatuhan_unggah_putusan_24j', categoryId: 'F_kepatuhan_24jam', label: 'Unggah Putusan Akhir ≤ 1×24 Jam', role: 'panitera', description: 'Audit waktu unggah amar_putusan_dok (sys_audittrail) ≤ 1×24 jam dari tanggal putusan.' },
    { id: 'kepatuhan_pendaftaran_24j', categoryId: 'F_kepatuhan_24jam', label: 'Input Pendaftaran Perkara ≤ 1×24 Jam', role: 'admin', description: 'Audit selisih tanggal pendaftaran dengan waktu input perkara di SIPP ≤ 1×24 jam.' },
    { id: 'kepatuhan_penetapan_24j', categoryId: 'F_kepatuhan_24jam', label: 'Input Penetapan Hakim/PP/JS/PHS ≤ 1×24 Jam', role: 'admin', description: 'Audit selisih tanggal penetapan majelis, PP, jurusita, dan PHS dengan waktu input ≤ 1×24 jam.' },
    { id: 'kepatuhan_proses_24j', categoryId: 'F_kepatuhan_24jam', label: 'Input Putusan/Minutasi/Upaya Hukum ≤ 1×24 Jam', role: 'panitera', description: 'Audit input 1×24 jam untuk tuntutan, putusan (210), pemberitahuan putusan (218), minutasi (220), penahanan PN, dan banding/kasasi/PK.' }
];

const DEFAULT_AUDIT_RULES = Object.fromEntries(
    AUDIT_RULE_META.map(rule => [rule.id, rule.id === 'saksi_tanya_jawab' ? false : true])
);
const RULE_MAP = new Map(AUDIT_RULE_META.map(rule => [rule.id, rule]));
const CATEGORY_ORDER = Object.fromEntries(AUDIT_CATEGORIES.map((cat, index) => [cat.id, index]));

function calendarDaysBetween(startIso, endIso) {
    if (!startIso || !endIso) return null;
    const start = Date.parse(`${String(startIso).slice(0, 10)}T00:00:00Z`);
    const end = Date.parse(`${String(endIso).slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    return Math.round((end - start) / 86400000);
}

function workdaysBetween(startIso, endIso, isHolidayFn = isHoliday) {
    const startStr = String(startIso || '').slice(0, 10);
    const endStr = String(endIso || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startStr) || !/^\d{4}-\d{2}-\d{2}$/.test(endStr)) return null;
    if (endStr <= startStr) return 0;
    const cursor = new Date(`${startStr}T00:00:00Z`);
    const end = new Date(`${endStr}T00:00:00Z`);
    let count = 0;
    for (let guard = 0; guard < 1000 && cursor < end; guard += 1) {
        cursor.setUTCDate(cursor.getUTCDate() + 1);
        const iso = cursor.toISOString().slice(0, 10);
        if (isWorkday(iso, isHolidayFn)) count += 1;
    }
    return count;
}

function addMonthsIso(isoDate, months) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || '').slice(0, 10))) return null;
    const dt = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
    const day = dt.getUTCDate();
    dt.setUTCDate(1);
    dt.setUTCMonth(dt.getUTCMonth() + months + 1, 0);
    dt.setUTCDate(Math.min(day, dt.getUTCDate()));
    return dt.toISOString().slice(0, 10);
}

function fileExt(docPath) {
    const text = typeof docPath === 'string' ? docPath.trim() : '';
    const match = /\.([a-z0-9]{1,8})$/i.exec(text);
    return match ? `.${match[1].toLowerCase()}` : null;
}

function isPdf(docPath) {
    return fileExt(docPath) === '.pdf';
}

const DECISION_DOC_EXTS = new Set(['.pdf', '.rtf', '.docx', '.doc']);
function isDecisionDoc(docPath) {
    return DECISION_DOC_EXTS.has(fileExt(docPath));
}

function isCriminalCase(nomor, alurId) {
    return /\/pid\.|\/pid\/|\/prk\//i.test(String(nomor || '')) || Number(alurId) >= 111;
}

function isCivilCase(nomor) {
    return /\/pdt\.|\/pdt\//i.test(String(nomor || ''));
}

function docMeta(docPath) {
    const text = typeof docPath === 'string' ? docPath.trim() : '';
    if (!text) return { docExt: null, docName: null };
    const ext = fileExt(text);
    const name = text.replace(/\\/g, '/').split('/').pop() || text;
    return { docExt: ext ? ext.slice(1) : null, docName: name };
}

function daysLate(eventAt, compAt) {
    const eventDay = String(eventAt || '').slice(0, 10);
    const compDay = String(compAt || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDay) || !/^\d{4}-\d{2}-\d{2}$/.test(compDay)) return null;
    const elapsed = calendarDaysBetween(eventDay, compDay);
    if (elapsed == null || elapsed <= 1) return null;
    return { elapsed, eventDay, compDay };
}

function nextWorkdayOnOrAfter(isoDate, isHolidayFn = isHoliday) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || '').slice(0, 10))) return null;
    let cursor = String(isoDate).slice(0, 10);
    for (let i = 0; i < 30; i += 1) {
        if (isWorkday(cursor, isHolidayFn)) return cursor;
        cursor = shiftIsoDate(cursor, 1);
    }
    return cursor;
}

function isValidIso(val) {
    return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.slice(0, 10)) && !val.startsWith('0000') && !val.startsWith('1000');
}

function isAppealClosedOrSent(row, sendCol) {
    if (!row) return false;
    if (row[sendCol] || row.tanggal_kirim || row.tanggal_cabut || row.tanggal_gugur) return true;
    const tms = String(row.tidak_memenuhi_syarat ?? '').trim().toLowerCase();
    return Boolean(tms && !['0', 't', 'tidak', 'false', 'null', 'n'].includes(tms));
}

function isUrgent24hWindow(eventIso, today, currentTime) {
    const ev = String(eventIso || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev) || !today) return false;
    if (ev === shiftIsoDate(today, -1)) return true;
    if (ev === today && String(currentTime || '') >= '14:30') return true;
    return false;
}

function computeBhtSchedule(row, today, isHolidayFn = isHoliday) {
    if (!row?.tanggal_putusan) return null;
    const hasAppeal = Boolean(Number(row.has_banding) || Number(row.has_kasasi));
    if (row.tanggal_cabut || row.tanggal_gugur) {
        return {
            baseDate: null,
            baseLabel: 'cabut/gugur',
            ruleLabel: 'Perkara Dicabut / Gugur',
            bhtDueDate: null,
            arsipDueDate: null,
            daysUntilBht: null,
            hasAppeal,
            cancelled: true,
            waitingPbt: false
        };
    }

    const putusanDate = String(row.tanggal_putusan).slice(0, 10);
    const pbtCandidates = [
        row.pemberitahuan_putusan_date,
        row.pemberitahuan_putusan,
        row.pemberitahuan_putusan_pihak1,
        row.pemberitahuan_putusan_pihak2,
        row.pemberitahuan_putusan_pihak3
    ]
        .filter(isValidIso)
        .map(v => v.slice(0, 10))
        .filter(v => v >= putusanDate)
        .sort();
    const latestPbt = pbtCandidates.length > 0 ? pbtCandidates[pbtCandidates.length - 1] : null;
    const usePbt = Boolean(latestPbt && latestPbt > putusanDate);
    const baseDate = usePbt ? latestPbt : putusanDate;
    const baseLabel = usePbt ? 'pemberitahuan putusan' : 'putusan';

    const isVerstek = String(row.putusan_verstek || '').trim().toUpperCase() === 'Y' || Number(row.putusan_verstek) === 1;
    if (isVerstek && !latestPbt) {
        return {
            baseDate: putusanDate,
            baseLabel: 'menunggu PBT Verstek',
            ruleLabel: 'Putusan Verstek (tunggu PBT)',
            bhtDueDate: null,
            arsipDueDate: null,
            daysUntilBht: null,
            hasAppeal,
            cancelled: false,
            waitingPbt: true
        };
    }

    const alur = Number(row.alur_perkara_id);
    const nomor = String(row.nomor_perkara || '');
    let ruleLabel;
    let bhtDueDate;

    if (alur === 2 || /\/pdt\.p\//i.test(nomor)) {
        ruleLabel = 'Langsung BHT (Permohonan H+0)';
        bhtDueDate = baseDate;
    } else if (alur === 119 || /\/pid\.pra\//i.test(nomor)) {
        ruleLabel = 'Langsung BHT (Praperadilan H+0)';
        bhtDueDate = baseDate;
    } else if ([113, 114].includes(alur) || /\/pid\.c\/|\/pid\.rl\//i.test(nomor)) {
        ruleLabel = 'Langsung BHT (Pidana Cepat H+0)';
        bhtDueDate = baseDate;
    } else if (alur === 8 || /\/pdt\.g\.s\//i.test(nomor)) {
        ruleLabel = '7 hari kerja (Gugatan Sederhana)';
        bhtDueDate = addWorkdaysIso(baseDate, 7, isHolidayFn);
    } else if (isCivilCase(nomor)) {
        ruleLabel = '14 hari kalender (Perdata)';
        bhtDueDate = nextWorkdayOnOrAfter(shiftIsoDate(baseDate, 14), isHolidayFn);
    } else {
        ruleLabel = '7 hari kalender (Pidana)';
        bhtDueDate = nextWorkdayOnOrAfter(shiftIsoDate(baseDate, 7), isHolidayFn);
    }

    const daysUntilBht = calendarDaysBetween(today, bhtDueDate);
    const bhtActual = row.tanggal_bht ? String(row.tanggal_bht).slice(0, 10) : null;
    const arsipDueDate = bhtActual ? shiftIsoDate(bhtActual, 3) : shiftIsoDate(bhtDueDate, 3);

    return {
        baseDate,
        baseLabel,
        ruleLabel,
        bhtDueDate,
        arsipDueDate,
        daysUntilBht,
        hasAppeal,
        cancelled: false,
        waitingPbt: false
    };
}

function evaluateComprehensiveAudit(rawAudit, enabledRules = DEFAULT_AUDIT_RULES, context = {}) {
    const rules = { ...DEFAULT_AUDIT_RULES, ...(enabledRules || {}) };
    const isHolidayFn = typeof context.isHolidayFn === 'function' ? context.isHolidayFn : isHoliday;
    const today = context.today || rawAudit?.today || todayJakarta(context.now || new Date());
    const currentTime = context.currentTime || currentTimeJakarta(context.now || new Date());
    const monthStart = rawAudit?.month_start || `${today.slice(0, 7)}-01`;
    const groups = rawAudit?.groups || {};
    const staffMap = rawAudit?.staff_by_perkara || {};
    const items = [];
    const caseDocsMap = new Map();
    const caseCompletedMap = new Map();
    const bhtReminders = [];
    const bhtCompleted = [];
    const bhtUpcoming = [];
    const inzageReminders = [];
    const inzageMonitoring = [];
    const detentionReminders = [];
    const minutasiReminders = [];
    const appealReminders = [];
    const checkedPublikasiCases = new Set();

    const trackAppealInzage = (row, level, ruleId) => {
        const permohonanDate =
            level === 'banding'
                ? row.permohonan_banding
                : level === 'kasasi'
                    ? row.permohonan_kasasi
                    : row.permohonan_pk;
        if (!permohonanDate) return;

        const levelLabel = level === 'banding' ? 'Banding' : level === 'kasasi' ? 'Kasasi' : 'PK';
        const slaKind = level === 'banding' ? 'Wajib EIS 7 HK' : 'Kontrol Pra-Kirim';
        const generalNotify =
            level === 'banding'
                ? row.pemberitahuan_inzage
                : level === 'kasasi'
                    ? row.pemberitahuan_inzage_kasasi
                    : row.pemberitahuan_inzage_pk;
        const sideA =
            level === 'banding'
                ? row.pemberitahuan_inzage_pembanding
                : level === 'kasasi'
                    ? row.pemberitahuan_inzage_pemohon_kasasi
                    : row.pemberitahuan_inzage_pemohon_pk;
        const sideB =
            level === 'banding'
                ? row.pemberitahuan_inzage_terbanding
                : level === 'kasasi'
                    ? row.pemberitahuan_inzage_termohon_kasasi
                    : row.pemberitahuan_inzage_termohon_pk;
        const hasBothSideCols =
            level === 'banding'
                ? 'pemberitahuan_inzage_pembanding' in row && 'pemberitahuan_inzage_terbanding' in row
                : level === 'kasasi'
                    ? 'pemberitahuan_inzage_pemohon_kasasi' in row && 'pemberitahuan_inzage_termohon_kasasi' in row
                    : 'pemberitahuan_inzage_pemohon_pk' in row && 'pemberitahuan_inzage_termohon_pk' in row;
        const missingSideLabel =
            !generalNotify && !row.detil_inzage_date && hasBothSideCols && ((sideA && !sideB) || (!sideA && sideB))
                ? !sideB
                    ? (level === 'banding' ? 'Terbanding' : 'Termohon')
                    : (level === 'banding' ? 'Pembanding' : 'Pemohon')
                : null;
        const notifyDate = generalNotify || sideA || sideB || row.detil_inzage_date || null;
        const execDate =
            level === 'banding'
                ? (row.pelaksanaan_inzage || row.pelaksanaan_inzage_pembanding || row.pelaksanaan_inzage_terbanding || row.detil_pelaksanaan_date || null)
                : level === 'kasasi'
                    ? (row.pelaksanaan_inzage_kasasi || row.pelaksanaan_inzage_pemohon_kasasi || row.pelaksanaan_inzage_termohon_kasasi || row.detil_pelaksanaan_date || null)
                    : (row.pelaksanaan_inzage_pk || row.pelaksanaan_inzage_pemohon_pk || row.pelaksanaan_inzage_termohon_pk || row.detil_pelaksanaan_date || null);
        const missingParties = Number(row.detil_missing_inzage_count || 0);
        const wDays = workdaysBetween(permohonanDate, today, isHolidayFn) ?? 0;
        const remainingWorkdays = 7 - wDays;
        const inzageDueDate = addWorkdaysIso(permohonanDate, 7, isHolidayFn);
        const dueCountdownLabel = !inzageDueDate
            ? 'Batas 7 hari kerja'
            : remainingWorkdays < 0
                ? `Lewat ${Math.abs(remainingWorkdays)} hk (${formatShortIndoDate(inzageDueDate)})`
                : remainingWorkdays === 0
                    ? `Jatuh Tempo Hari Ini (${formatShortIndoDate(inzageDueDate)})`
                    : `Batas ${formatShortIndoDate(inzageDueDate)} (${remainingWorkdays} hk lagi)`;

        if (!notifyDate || missingParties > 0 || missingSideLabel) {
            if (wDays >= 5) {
                push(ruleId, row, {
                    severity: wDays > 7 ? 'critical' : 'warning',
                    detail: !notifyDate
                        ? `Pemberitahuan inzage ${levelLabel.toLowerCase()} belum tercatat (${slaKind.toLowerCase()} · 7 hari kerja).`
                        : missingSideLabel
                            ? `Pemberitahuan inzage ${levelLabel.toLowerCase()} pihak ${missingSideLabel} belum diinput.`
                            : `${missingParties} pihak belum menerima pemberitahuan inzage ${levelLabel.toLowerCase()}.`,
                    dueLabel: wDays > 7 ? `Lewat (${wDays}/7hk)` : `Hari ke-${wDays}/7hk`,
                    eventDate: permohonanDate,
                    extraKey: `inzage-${level}`
                });
            }
            const stage = wDays > 7 ? 'inzage_overdue' : wDays >= 5 ? 'inzage_due_soon' : 'inzage_active';
            const taskText = !notifyDate
                ? `Laksanakan & input tanggal Pemberitahuan Inzage ${levelLabel} di SIPP (${slaKind} · 7 hari kerja)`
                : missingSideLabel
                    ? `Input pemberitahuan inzage pihak ${missingSideLabel} pada ${levelLabel}`
                    : `Lengkapi tanggal pemberitahuan inzage untuk ${missingParties} pihak yang masih kosong pada ${levelLabel}`;
            inzageReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                appealLevel: levelLabel,
                slaKind,
                permohonanDate,
                permohonan_banding: permohonanDate,
                inzageDueDate,
                dueCountdownLabel,
                workdaysElapsed: wDays,
                remainingWorkdays,
                stage,
                severity: wDays >= 5 ? 'critical' : 'warning',
                staff: resolveRowStaff(row),
                tasks: [taskText]
            });
            return;
        }

        const daysSinceNotify = calendarDaysBetween(notifyDate, today) ?? 0;
        if (!execDate && daysSinceNotify <= 14) {
            const remRead = Math.max(0, 14 - daysSinceNotify);
            inzageMonitoring.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                appealLevel: levelLabel,
                slaKind,
                permohonanDate,
                notifyDate,
                execDate: null,
                daysSinceNotify,
                remainingReadingDays: remRead,
                stage: 'inzage_period',
                statusText: `Masa Inzage (${daysSinceNotify}/14h · sisa ${remRead}h)`,
                staff: resolveRowStaff(row)
            });
        } else {
            inzageMonitoring.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                appealLevel: levelLabel,
                slaKind,
                permohonanDate,
                notifyDate,
                execDate: execDate || null,
                daysSinceNotify,
                remainingReadingDays: 0,
                stage: 'inzage_done',
                statusText: execDate ? `Sudah Inzage (${execDate}) · Siap Kirim` : `Selesai Masa Baca (14h) · Siap Kirim`,
                staff: resolveRowStaff(row)
            });
        }
    };

    const recordCaseDoc = (row, label, docPath) => {
        const meta = docMeta(docPath);
        if (!meta.docExt) return;
        const caseKey = String(row.perkara_id ?? row.nomor_perkara);
        if (!caseDocsMap.has(caseKey)) caseDocsMap.set(caseKey, new Map());
        caseDocsMap.get(caseKey).set(label, { label, ext: meta.docExt, name: meta.docName });
    };

    const recordCaseDone = (row, key, label, docExt = null) => {
        const caseKey = String(row.perkara_id ?? row.nomor_perkara);
        if (!caseCompletedMap.has(caseKey)) caseCompletedMap.set(caseKey, new Map());
        caseCompletedMap.get(caseKey).set(key, { key, label, ...(docExt ? { docExt } : {}) });
    };

    const resolveRowStaff = row => {
        const pid = row?.perkara_id != null ? Number(row.perkara_id) : null;
        const base = (pid && staffMap[String(pid)]) || row?.staff || { panitera: [], jurusita: [], hakim: [] };
        const extraPp = row?.pp_nama_pk || row?.panitera_nama || row?.panitera_pembuat_akta_banding;
        const extraJs = row?.jurusita_nama;
        const hasPp = Array.isArray(base.panitera) && base.panitera.length > 0;
        const hasJs = Array.isArray(base.jurusita) && base.jurusita.length > 0;
        if ((hasPp || !extraPp) && (hasJs || !extraJs)) return base;
        return {
            ...base,
            panitera: hasPp ? base.panitera : extraPp ? [{ panitera_nama: String(extraPp).trim() }] : [],
            jurusita: hasJs ? base.jurusita : extraJs ? [{ jurusita_nama: String(extraJs).trim(), jurusita_id: row?.jurusita_id || null }] : []
        };
    };

    const push = (
        ruleId,
        row,
        {
            severity = 'warning',
            actionable = true,
            detail,
            dueLabel = '',
            eventDate = null,
            role = null,
            extraKey = '',
            docPath = null,
            urgent24h = false
        }
    ) => {
        if (!rules[ruleId]) return;
        const meta = RULE_MAP.get(ruleId);
        if (!meta) return;
        const pid = row.perkara_id != null ? Number(row.perkara_id) : null;
        const staff = resolveRowStaff(row);
        const fileInfo = docMeta(docPath);
        items.push({
            id: `${ruleId}:${pid ?? row.nomor_perkara}:${extraKey}`,
            categoryId: meta.categoryId,
            ruleId,
            ruleLabel: meta.label,
            severity,
            actionable: Boolean(actionable),
            urgent24h: Boolean(urgent24h),
            perkara_id: pid,
            nomor_perkara: row.nomor_perkara || '-',
            detail,
            dueLabel,
            eventDate: eventDate ? String(eventDate).slice(0, 10) : null,
            role: role || meta.role,
            docExt: fileInfo.docExt,
            docName: fileInfo.docName,
            staff
        });
    };

    // A. Registration & early appointments
    for (const row of groups.registration_cases || []) {
        const nomor = row.nomor_perkara || '';
        const civil = isCivilCase(nomor);
        const criminal = isCriminalCase(nomor, row.alur_perkara_id);
        const days = calendarDaysBetween(row.tanggal_pendaftaran, today) ?? 0;

        // A1 Dakwaan / Petitum
        const docPath = civil ? row.petitum_dok : row.dakwaan_dok;
        const docName = civil ? 'Petitum' : 'Dakwaan';
        if (docPath) recordCaseDoc(row, docName, docPath);
        if (!docPath) {
            push('dakwaan_petitum', row, {
                severity: days >= 2 ? 'critical' : 'warning',
                detail: `E-Doc ${docName} belum diunggah di SIPP.`,
                dueLabel: days === 0 ? 'Daftar hari ini' : `${days} hari sejak daftar`,
                eventDate: row.tanggal_pendaftaran
            });
        } else if (!isDecisionDoc(docPath)) {
            push('dakwaan_petitum', row, {
                severity: 'critical',
                detail: `E-Doc ${docName} berformat ${fileExt(docPath) || 'non-dokumen'}, gunakan .pdf, .rtf, .doc, atau .docx.`,
                dueLabel: `Format ${fileExt(docPath) || 'non-dokumen'}`,
                eventDate: row.tanggal_pendaftaran,
                docPath
            });
        } else {
            const extNoDot = docMeta(docPath).docExt;
            recordCaseDone(row, 'dakwaan_petitum', `${docName} ${(extNoDot || '').toUpperCase()}`, extNoDot);
        }

        // A2 Publikasi Pihak (SK KMA 2-144/2022) — validasi dua arah
        const caseKey = String(row.perkara_id ?? row.nomor_perkara);
        checkedPublikasiCases.add(caseKey);
        const pubEval = evaluateAnonymizationQuality(row, {
            checkFlag: true,
            checkDecisionContent: false
        });
        for (const issue of pubEval.issues) {
            push('publikasi_pihak', row, {
                severity: issue.severity === 'error' ? 'critical' : 'warning',
                detail: issue.message,
                dueLabel: issue.dueLabel,
                eventDate: row.tanggal_pendaftaran,
                role: 'admin',
                extraKey: issue.kind
            });
        }
        for (const done of pubEval.completed) {
            recordCaseDone(row, done.key, done.label);
        }

        // A3 Barang Bukti
        const alurBb = [111, 113, 116, 118].includes(Number(row.alur_perkara_id)) || criminal;
        if (alurBb && !Number(row.has_barang_bukti)) {
            push('barang_bukti', row, {
                severity: 'warning',
                detail: 'Catatan barang bukti masih kosong (periksa jika perkara memuat barang bukti).',
                dueLabel: 'Belum ada entri BB',
                eventDate: row.tanggal_pendaftaran
            });
        } else if (alurBb && Number(row.has_barang_bukti)) {
            recordCaseDone(row, 'barang_bukti', 'Barang Bukti tercatat');
        }

        // A4 Nilai Sengketa Gugatan Sederhana
        if (Number(row.alur_perkara_id) === 8) {
            if (Number(row.nilai_sengketa || 0) <= 0) {
                push('nilai_sengketa', row, {
                    severity: 'critical',
                    detail: 'Perkara Gugatan Sederhana belum memiliki nilai sengketa (> 0).',
                    dueLabel: 'Nilai = 0',
                    eventDate: row.tanggal_pendaftaran
                });
            } else {
                recordCaseDone(row, 'nilai_sengketa', 'Nilai Sengketa terisi');
            }
        }

        // A9 Kode Satker
        const suffix = nomor.split('/').pop()?.trim();
        if (suffix && suffix !== 'PN Ntn') {
            push('kode_satker', row, {
                severity: 'critical',
                detail: `Akhiran kode satker "${suffix}" tidak sesuai standar "PN Ntn".`,
                dueLabel: suffix,
                eventDate: row.tanggal_pendaftaran
            });
        } else if (suffix === 'PN Ntn') {
            recordCaseDone(row, 'kode_satker', 'Kode Satker PN Ntn');
        }
    }

    for (const row of groups.early_appointments || []) {
        const regDays = calendarDaysBetween(row.tanggal_pendaftaran, today) ?? 0;
        if (Number(row.has_active_judge)) {
            recordCaseDone(row, 'penetapan_hakim', 'Penetapan Hakim');
        } else if (regDays >= 1) {
            push('penetapan_hakim', row, {
                severity: regDays >= 3 ? 'critical' : 'warning',
                urgent24h: regDays === 1 || (regDays === 0 && isUrgent24hWindow(row.tanggal_pendaftaran, today, currentTime)),
                detail: 'Penetapan Majelis / Hakim belum diinput di SIPP (batas 3 hari sejak daftar).',
                dueLabel: regDays >= 3 ? `Lewat (${regDays} hari)` : `Hari ke-${regDays}/3`,
                eventDate: row.tanggal_pendaftaran
            });
        }
        if (row.first_judge_date) {
            const judgeDays = calendarDaysBetween(row.first_judge_date, today) ?? 0;
            if (Number(row.has_active_pp)) {
                recordCaseDone(row, 'penetapan_pp', 'Penetapan PP');
            } else if (judgeDays >= 1) {
                push('penetapan_pp', row, {
                    severity: judgeDays >= 3 ? 'critical' : 'warning',
                    detail: 'Penetapan Panitera Pengganti belum diinput (batas 3 hari sejak penetapan hakim).',
                    dueLabel: judgeDays >= 3 ? `Lewat (${judgeDays} hari)` : `Hari ke-${judgeDays}/3`,
                    eventDate: row.first_judge_date
                });
            }
            if (isCivilCase(row.nomor_perkara)) {
                if (Number(row.has_active_js)) {
                    recordCaseDone(row, 'penetapan_js', 'Penetapan Jurusita');
                } else if (judgeDays >= 1) {
                    push('penetapan_js', row, {
                        severity: judgeDays >= 3 ? 'critical' : 'warning',
                        detail: 'Penetapan Jurusita perdata belum diinput (batas 3 hari sejak penetapan hakim).',
                        dueLabel: judgeDays >= 3 ? `Lewat (${judgeDays} hari)` : `Hari ke-${judgeDays}/3`,
                        eventDate: row.first_judge_date
                    });
                }
            }
            if (Number(row.alur_perkara_id) !== 118) {
                if (Number(row.has_phs)) {
                    recordCaseDone(row, 'penetapan_phs', 'Penetapan Hari Sidang');
                } else if (judgeDays >= 1) {
                    push('penetapan_phs', row, {
                        severity: judgeDays >= 3 ? 'critical' : 'warning',
                        detail: 'Penetapan Hari Sidang Pertama (PHS) belum diinput (batas 3 hari sejak penetapan hakim).',
                        dueLabel: judgeDays >= 3 ? `Lewat (${judgeDays} hari)` : `Hari ke-${judgeDays}/3`,
                        eventDate: row.first_judge_date
                    });
                }
            }
        }
    }

    // Active civil mediations (works with both live query flag and older offline snapshots)
    const activeMediationIds = new Set();
    for (const m of groups.mediation_diversi || []) {
        if (m.kind === 'mediasi' && isCivilCase(m.nomor_perkara) && !m.decided_at && m.perkara_id != null) {
            activeMediationIds.add(Number(m.perkara_id));
        }
    }

    // B. Hearings & Detentions
    for (const row of groups.overdue_hearings || []) {
        if (Number(row.has_active_mediation) === 1 || activeMediationIds.has(Number(row.perkara_id))) {
            recordCaseDone(row, 'sedang_mediasi', 'Sedang Mediasi');
            continue;
        }
        const agenda = String(row.last_agenda || '');
        const days = calendarDaysBetween(row.last_hearing_date, today) ?? 1;
        push('sidang_belum_ditunda', row, {
            severity: 'critical',
            urgent24h: isUrgent24hWindow(row.last_hearing_date, today, currentTime),
            detail: `Sidang ke-${row.last_urutan || '?'} (${row.last_hearing_date}, ${agenda || 'tanpa agenda'}) sudah lewat namun belum ada jadwal berikutnya/putusan.`,
            dueLabel: `Terlewat ${days} hari`,
            eventDate: row.last_hearing_date
        });
    }

    const incompleteWitnessCases = new Set();
    const qaCheckedCases = new Set();
    const seenChargeCases = new Set();

    for (const row of groups.monthly_charges || []) {
        if (row.perkara_id != null) seenChargeCases.add(Number(row.perkara_id));
        if (row.tuntutan_dok) recordCaseDoc(row, 'Tuntutan', row.tuntutan_dok);
        if (row.tanggal_penuntutan) recordCaseDone(row, 'tuntutan_tgl', `Tuntutan ${row.tanggal_penuntutan}`);
        if (!row.tuntutan_dok) {
            push('tuntutan_bulan_ini', row, {
                severity: 'critical',
                detail: `Tuntutan tanggal ${row.tanggal_penuntutan || '?'} belum mengunggah E-Doc tuntutan.`,
                dueLabel: 'E-Doc kosong',
                eventDate: row.tanggal_penuntutan,
                extraKey: 'charge-doc'
            });
        } else if (!isDecisionDoc(row.tuntutan_dok)) {
            push('tuntutan_bulan_ini', row, {
                severity: 'critical',
                detail: `E-Doc tuntutan berformat ${fileExt(row.tuntutan_dok) || 'non-dokumen'}, gunakan .pdf, .rtf, .doc, atau .docx.`,
                dueLabel: `Format ${fileExt(row.tuntutan_dok) || 'non-dokumen'}`,
                eventDate: row.tanggal_penuntutan,
                extraKey: 'charge-ext',
                docPath: row.tuntutan_dok
            });
        } else {
            const extNoDot = docMeta(row.tuntutan_dok).docExt;
            recordCaseDone(row, 'tuntutan_doc', `E-Doc Tuntutan ${(extNoDot || '').toUpperCase()}`, extNoDot);
        }
    }

    for (const row of groups.monthly_hearings || []) {
        const hearingTime = parseTimeHHMM(row.jam_sidang);
        const isUpcomingToday = row.tanggal_sidang === today && hearingTime && currentTime < hearingTime;
        if (isUpcomingToday) continue;

        const caseKey = String(row.perkara_id ?? row.nomor_perkara);

        if (!checkedPublikasiCases.has(caseKey) && (row.pihak_dipublikasikan != null || row.jenis_perkara_nama != null)) {
            checkedPublikasiCases.add(caseKey);
            const pubEval = evaluateAnonymizationQuality(row, {
                checkFlag: true,
                checkDecisionContent: false
            });
            for (const issue of pubEval.issues) {
                if (issue.kind === 'flag_missing_t') {
                    push('publikasi_pihak', row, {
                        severity: 'critical',
                        detail: issue.message,
                        dueLabel: issue.dueLabel,
                        eventDate: row.tanggal_sidang,
                        role: 'admin',
                        extraKey: issue.kind
                    });
                }
            }
            for (const done of pubEval.completed) {
                recordCaseDone(row, done.key, done.label);
            }
        }

        if (row.edoc_bas) recordCaseDoc(row, 'BAS', row.edoc_bas);
        if (!row.edoc_bas) {
            push('bas_bulan_ini', row, {
                severity: 'critical',
                urgent24h: isUrgent24hWindow(row.tanggal_sidang, today, currentTime),
                detail: `Sidang ${row.tanggal_sidang} (ke-${row.urutan || '?'}) belum mengunggah E-Doc BAS.`,
                dueLabel: row.tanggal_sidang,
                eventDate: row.tanggal_sidang,
                extraKey: `sidang-${row.sidang_id}`
            });
        } else if (!isPdf(row.edoc_bas)) {
            push('bas_bulan_ini', row, {
                severity: 'critical',
                urgent24h: isUrgent24hWindow(row.tanggal_sidang, today, currentTime),
                detail: `E-Doc BAS sidang ${row.tanggal_sidang} berformat ${fileExt(row.edoc_bas) || 'non-PDF'}, wajib .pdf.`,
                dueLabel: `Format ${fileExt(row.edoc_bas) || 'non-PDF'}`,
                eventDate: row.tanggal_sidang,
                extraKey: `sidang-${row.sidang_id}`,
                docPath: row.edoc_bas
            });
        } else {
            const auditDay = row.bas_audit_at ? String(row.bas_audit_at).slice(0, 10) : null;
            const uploadedDay = basUploadedDateJakarta(row.edoc_bas) || (isValidIso(auditDay) ? auditDay : null);
            if (uploadedDay && row.tanggal_sidang && uploadedDay < row.tanggal_sidang) {
                push('bas_bulan_ini', row, {
                    severity: 'critical',
                    detail: `E-Doc BAS sidang ${row.tanggal_sidang} diunggah lebih awal (${uploadedDay}); di EIS dinilai Tidak. Mohon unggah ulang setelah sidang.`,
                    dueLabel: 'Unggah dini',
                    eventDate: row.tanggal_sidang,
                    extraKey: `sidang-${row.sidang_id}-early`,
                    docPath: row.edoc_bas
                });
            } else {
                recordCaseDone(row, `bas-${row.sidang_id}`, `BAS Sidang ke-${row.urutan || '?'} PDF`, 'pdf');
            }
        }

        const conf = classifyCaseConfidentiality(row);
        const agendaInfo = classifyAgenda(row.agenda, {
            urutan: row.urutan,
            isCriminal: isCriminalCase(row.nomor_perkara, row.alur_perkara_id),
            isCivil: isCivilCase(row.nomor_perkara),
            alurPerkaraId: row.alur_perkara_id,
            ditunda: row.ditunda,
            requiresAnonymization: conf.requiresAnonymization,
            requiresClosedExamination: conf.requiresClosedExamination,
            allowsFlexibleExamination: conf.allowsFlexibleExamination
        });
        const isFinalVerdict = Boolean(
            (row.putusan_tanggal && row.putusan_tanggal === row.tanggal_sidang) ||
            (agendaInfo.flags.isFinalDecision && String(row.ditunda || '').toUpperCase() !== 'Y' && !Number(row.has_next_hearing))
        );
        const visCheck = evaluateHearingVisibility(row, {
            agendaAnalysis: agendaInfo,
            isFinalVerdict
        });
        if (!visCheck.skipped) {
            if (!visCheck.ok) {
                push('sifat_sidang_bulan_ini', row, {
                    severity: visCheck.severity === 'error' ? 'critical' : 'warning',
                    detail: `Sidang ${row.tanggal_sidang}: ${visCheck.message}`,
                    dueLabel: visCheck.dueLabel,
                    eventDate: row.tanggal_sidang,
                    extraKey: `vis-${row.sidang_id}`
                });
            } else if (visCheck.completedLabel) {
                recordCaseDone(row, `vis-${row.sidang_id}`, visCheck.completedLabel);
            }
        }
        const namedCount = Number(row.witness_named_count || 0);
        const incompleteCount = Number(row.witness_incomplete_count || 0);
        const qaCount = Number(row.witness_qa_complete_count || 0);
        const isWitnessAgenda = agendaInfo.flags.isWitness;

        if (namedCount > 0) {
            recordCaseDone(row, 'saksi_nama', `Data Saksi (${namedCount})`);
            if (incompleteCount > 0 && !incompleteWitnessCases.has(caseKey)) {
                incompleteWitnessCases.add(caseKey);
                push('saksi_bulan_ini', row, {
                    severity: 'warning',
                    detail: `Terdapat ${incompleteCount} data saksi dengan kolom perkara_pihak5 belum lengkap (jenis saksi, urutan, pihak pengaju, jenis pihak, relasi, atau alamat).`,
                    dueLabel: `${incompleteCount} saksi`,
                    eventDate: row.tanggal_sidang,
                    extraKey: 'pihak5-incomplete'
                });
            }
        }

        if (isWitnessAgenda) {
            if (isWitnessPostponed(row)) {
                recordCaseDone(row, 'saksi_ditunda', 'Agenda Saksi Ditunda');
            } else if (namedCount === 0) {
                push('saksi_bulan_ini', row, {
                    severity: 'critical',
                    detail: `Sidang ${row.tanggal_sidang} beragenda saksi, tetapi data saksi belum diinput.`,
                    dueLabel: row.tanggal_sidang,
                    eventDate: row.tanggal_sidang,
                    extraKey: `saksi-${row.sidang_id}`
                });
            } else if (!qaCheckedCases.has(caseKey)) {
                qaCheckedCases.add(caseKey);
                if (qaCount === 0) {
                    push('saksi_tanya_jawab', row, {
                        severity: 'warning',
                        detail: `Sidang ${row.tanggal_sidang} sudah ada nama saksi, tetapi catatan tanya-jawab di menu Keterangan Saksi belum diisi.`,
                        dueLabel: 'QA saksi kosong',
                        eventDate: row.tanggal_sidang,
                        extraKey: 'qa'
                    });
                } else {
                    recordCaseDone(row, 'saksi_qa', `Tanya-Jawab Saksi (${qaCount})`);
                }
            }
        } else if (qaCount > 0) {
            recordCaseDone(row, 'saksi_qa', `Tanya-Jawab Saksi (${qaCount})`);
        }

        if (
            'tuntutan_tanggal' in row &&
            isCriminalCase(row.nomor_perkara, row.alur_perkara_id) &&
            agendaInfo.flags.isCharge &&
            String(row.ditunda || '').toUpperCase() !== 'Y' &&
            (row.perkara_id == null || !seenChargeCases.has(Number(row.perkara_id)))
        ) {
            if (row.perkara_id != null) seenChargeCases.add(Number(row.perkara_id));
            if (!row.tuntutan_tanggal) {
                push('tuntutan_bulan_ini', row, {
                    severity: 'critical',
                    detail: `Sidang ${row.tanggal_sidang} beragenda tuntutan, tetapi tanggal tuntutan belum diinput di SIPP.`,
                    dueLabel: row.tanggal_sidang,
                    eventDate: row.tanggal_sidang,
                    extraKey: `charge-tgl-${row.sidang_id}`
                });
            }
            if (!row.tuntutan_dok) {
                push('tuntutan_bulan_ini', row, {
                    severity: 'critical',
                    detail: `Sidang ${row.tanggal_sidang} beragenda tuntutan, tetapi E-Doc tuntutan belum diunggah.`,
                    dueLabel: 'E-Doc kosong',
                    eventDate: row.tanggal_sidang,
                    extraKey: `charge-doc-${row.sidang_id}`
                });
            } else if (!isDecisionDoc(row.tuntutan_dok)) {
                push('tuntutan_bulan_ini', row, {
                    severity: 'critical',
                    detail: `E-Doc tuntutan berformat ${fileExt(row.tuntutan_dok) || 'non-dokumen'}, gunakan .pdf, .rtf, .doc, atau .docx.`,
                    dueLabel: `Format ${fileExt(row.tuntutan_dok) || 'non-dokumen'}`,
                    eventDate: row.tanggal_sidang,
                    extraKey: `charge-ext-${row.sidang_id}`,
                    docPath: row.tuntutan_dok
                });
            }
        }
    }

    for (const row of groups.first_hearing_docs_month || []) {
        const hearingTime = parseTimeHHMM(row.jam_sidang);
        const isFutureDay = Boolean(row.tanggal_sidang && row.tanggal_sidang > today);
        const isUpcomingToday = row.tanggal_sidang === today && hearingTime && currentTime < hearingTime;
        const isCivil = isCivilCase(row.nomor_perkara);
        const missingRelaas = Number(row.relaas_missing_doc || 0);
        const totalRelaas = Number(row.relaas_total || 0);

        if (isCivil && totalRelaas === 0) {
            const daysUntil = calendarDaysBetween(today, row.tanggal_sidang) ?? 0;
            push('relaas_sidang_pertama', row, {
                severity: daysUntil <= 3 ? 'critical' : 'warning',
                detail: `Sidang pertama Perdata (${row.tanggal_sidang}) belum memiliki entri & E-Doc Relaas Panggilan di SIPP.`,
                dueLabel: daysUntil < 0 ? `Terlewat ${Math.abs(daysUntil)}h` : daysUntil === 0 ? 'Sidang I Hari Ini' : `H-${daysUntil} Sidang I`,
                eventDate: row.tanggal_sidang,
                extraKey: `relaas-empty-${row.sidang_id}`
            });
        }

        if (isFutureDay || isUpcomingToday) continue;

        if (missingRelaas > 0) {
            push('relaas_sidang_pertama', row, {
                severity: 'critical',
                detail: `Relaas panggilan sidang pertama (${row.tanggal_sidang}) belum lengkap (${missingRelaas} berkas kosong).`,
                dueLabel: `${missingRelaas} kosong`,
                eventDate: row.tanggal_sidang,
                extraKey: `relaas-${row.sidang_id}`
            });
        } else if (totalRelaas > 0) {
            recordCaseDone(row, 'relaas_pertama', `Relaas Sidang I (${totalRelaas})`);
        }

        if (Number(row.alur_perkara_id) !== 119) {
            if (Number(row.has_court_calendar_plan) === 1 && !row.court_calendar_doc) {
                push('court_calendar_bulan_ini', row, {
                    severity: 'warning',
                    detail: `Sidang I (${row.tanggal_sidang}) memiliki rencana persidangan, tetapi E-Doc Court Calendar belum diunggah.`,
                    dueLabel: 'Court Calendar kosong',
                    eventDate: row.tanggal_sidang,
                    extraKey: `cc-${row.sidang_id}`
                });
            } else if (row.court_calendar_doc) {
                recordCaseDoc(row, 'Court Calendar', row.court_calendar_doc);
                recordCaseDone(row, 'court_calendar', 'Court Calendar');
            }
        }
    }

    const evaluateDetentionGroup = (rows, { appealStage = false } = {}) => {
        const prefix = appealStage ? 'Penahanan Kasasi' : 'Penahanan PN';
        for (const row of rows || []) {
            if (Number(row.missing_sampai_count || 0) > 0 || !row.max_sampai) {
                push('penahanan_kritis', row, {
                    severity: 'critical',
                    detail: `Terdapat baris ${prefix} aktif tanpa tanggal berakhir penahanan.`,
                    dueLabel: 'Tanggal akhir kosong',
                    eventDate: today,
                    extraKey: appealStage ? 'appeal-missing' : ''
                });
                detentionReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    stage: 'missing_end',
                    severity: 'critical',
                    daysLeft: null,
                    maxSampai: null,
                    dueLabel: 'Tgl akhir kosong',
                    detail: `${prefix} aktif tanpa tanggal berakhir penahanan di SIPP.`,
                    staff: resolveRowStaff(row)
                });
                continue;
            }
            if (appealStage && Number(row.missing_doc_count || 0) > 0) {
                push('penahanan_kritis', row, {
                    severity: 'warning',
                    detail: `Penetapan ${prefix} belum mengunggah dokumen penetapan di SIPP.`,
                    dueLabel: 'Dokumen kosong',
                    eventDate: row.max_sampai,
                    extraKey: 'appeal-doc'
                });
            }
            const daysLeft = calendarDaysBetween(today, row.max_sampai);
            if (daysLeft != null && daysLeft < 0) {
                const over = Math.abs(daysLeft);
                push('penahanan_kritis', row, {
                    severity: 'critical',
                    detail: `Masa ${prefix} berakhir pada ${row.max_sampai} (lewat ${over} hari) & perkara belum putus.`,
                    dueLabel: `Habis ${over}h lalu`,
                    eventDate: row.max_sampai,
                    extraKey: appealStage ? 'appeal-exp' : ''
                });
                detentionReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    stage: 'detention_expired',
                    severity: 'critical',
                    daysLeft,
                    maxSampai: row.max_sampai,
                    dueLabel: `Habis ${over}h lalu`,
                    detail: `${prefix} habis ${row.max_sampai} (lewat ${over} hari); periksa perpanjangan / putusan.`,
                    staff: resolveRowStaff(row)
                });
            } else if (daysLeft != null && daysLeft <= 10) {
                const sev = daysLeft <= 5 ? 'critical' : 'warning';
                const dueLbl = daysLeft === 0 ? 'Habis hari ini!' : `Sisa ${daysLeft} hari`;
                push('penahanan_kritis', row, {
                    severity: sev,
                    detail: `Masa ${prefix} akan berakhir pada ${row.max_sampai} (tersisa ${daysLeft} hari).`,
                    dueLabel: dueLbl,
                    eventDate: row.max_sampai,
                    extraKey: appealStage ? 'appeal-soon' : ''
                });
                detentionReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    stage: 'detention_due_soon',
                    severity: sev,
                    daysLeft,
                    maxSampai: row.max_sampai,
                    dueLabel: dueLbl,
                    detail: `${prefix} berakhir ${row.max_sampai} (${dueLbl}).`,
                    staff: resolveRowStaff(row)
                });
            }
        }
    };
    evaluateDetentionGroup(groups.active_detentions, { appealStage: false });
    evaluateDetentionGroup(groups.appeal_detentions, { appealStage: true });

    for (const row of groups.mediation_diversi || []) {
        if (row.kind === 'mediasi' && !isCivilCase(row.nomor_perkara)) continue;
        const label = row.kind === 'diversi' ? 'Diversi' : 'Mediasi';
        const hasDecision = Boolean(row.decided_at);
        const refDate = row.decided_at || row.started_at;
        const days = calendarDaysBetween(refDate, today) ?? 0;
        if (hasDecision || days >= 30) {
            push('mediasi_diversi', row, {
                severity: hasDecision ? 'critical' : 'warning',
                detail: `${label} belum memiliki tanggal laporan ${row.kind === 'diversi' ? 'hakim' : 'mediator'}.`,
                dueLabel: hasDecision ? `Putus/sepakat ${row.decided_at}` : `Berjalan ${days} hari`,
                eventDate: refDate,
                extraKey: row.kind
            });
        }
    }

    // C. Post-Decision
    for (const row of groups.post_decision || []) {
        const criminal = isCriminalCase(row.nomor_perkara, row.alur_perkara_id);
        const daysSincePutus = calendarDaysBetween(row.tanggal_putusan, today) ?? 0;
        const inCurrentMonth = String(row.tanggal_putusan || '').slice(0, 7) === monthStart.slice(0, 7);
        const caseKey = String(row.perkara_id ?? row.nomor_perkara);

        if (!checkedPublikasiCases.has(caseKey) && (row.pihak_dipublikasikan != null || row.jenis_perkara_nama != null)) {
            checkedPublikasiCases.add(caseKey);
            const pubEval = evaluateAnonymizationQuality(row, {
                checkFlag: true,
                checkDecisionContent: false
            });
            for (const issue of pubEval.issues) {
                if (issue.kind === 'flag_missing_t') {
                    push('publikasi_pihak', row, {
                        severity: 'critical',
                        detail: issue.message,
                        dueLabel: issue.dueLabel,
                        eventDate: row.tanggal_putusan,
                        role: 'admin',
                        extraKey: issue.kind
                    });
                }
            }
            for (const done of pubEval.completed) {
                recordCaseDone(row, done.key, done.label);
            }
        }

        recordCaseDone(row, 'putus', `Putus ${row.tanggal_putusan}`);

        // C1 Minutasi
        const minLimit = criminal ? 7 : 14;
        if (!row.tanggal_minutasi) {
            const minRemaining = minLimit - daysSincePutus;
            if (daysSincePutus > minLimit) {
                const overDays = daysSincePutus - minLimit;
                push('minutasi_tenggat', row, {
                    severity: 'critical',
                    detail: `Belum minutasi: lewat ${overDays} hari dari batas ${minLimit} hari (${row.tanggal_putusan}).`,
                    dueLabel: `Lewat ${overDays}h`,
                    eventDate: row.tanggal_putusan
                });
                minutasiReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    tanggal_putusan: row.tanggal_putusan,
                    limitDays: minLimit,
                    daysRemaining: minRemaining,
                    stage: 'minutasi_overdue',
                    severity: 'critical',
                    dueLabel: `Lewat ${overDays}h`,
                    detail: `Minutasi lewat ${overDays} hari (batas ${minLimit}h sejak ${row.tanggal_putusan}).`,
                    staff: resolveRowStaff(row)
                });
            } else if (minRemaining <= 2) {
                const dueLbl = minRemaining === 0 ? 'Batas Hari Ini' : `H-${minRemaining} Minutasi`;
                const sev = minRemaining <= 1 ? 'critical' : 'warning';
                push('minutasi_tenggat', row, {
                    severity: 'warning',
                    detail: `Belum minutasi: tersisa ${minRemaining} hari menuju batas ${minLimit} hari.`,
                    dueLabel: `Sisa ${minRemaining}h`,
                    eventDate: row.tanggal_putusan
                });
                minutasiReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    tanggal_putusan: row.tanggal_putusan,
                    limitDays: minLimit,
                    daysRemaining: minRemaining,
                    stage: 'minutasi_h2',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: `Sisa ${minRemaining} hari menuju batas minutasi ${minLimit}h (${row.tanggal_putusan}).`,
                    staff: resolveRowStaff(row)
                });
            }
        } else {
            recordCaseDone(row, 'minutasi', `Minutasi ${row.tanggal_minutasi}`);
            const minDuration = calendarDaysBetween(row.tanggal_putusan, row.tanggal_minutasi) ?? 0;
            if (inCurrentMonth && minDuration > minLimit) {
                push('minutasi_tenggat', row, {
                    severity: 'warning',
                    actionable: false,
                    detail: `Minutasi selesai dalam ${minDuration} hari (melebihi batas ${minLimit} hari).`,
                    dueLabel: `${minDuration}h (> ${minLimit}h)`,
                    eventDate: row.tanggal_putusan
                });
            }
        }

        // C2 E-Doc Putusan & Anonimisasi
        if (row.amar_putusan_dok) recordCaseDoc(row, 'Putusan', row.amar_putusan_dok);
        if (row.amar_putusan_anonimisasi_dok) recordCaseDoc(row, 'Anonim', row.amar_putusan_anonimisasi_dok);
        if (!row.amar_putusan_dok) {
            push('putusan_doc_bulan_ini', row, {
                severity: 'critical',
                urgent24h: isUrgent24hWindow(row.tanggal_putusan, today, currentTime),
                detail: `E-Doc putusan akhir belum diunggah (putusan ${row.tanggal_putusan}).`,
                dueLabel: 'E-Doc kosong',
                eventDate: row.tanggal_putusan,
                extraKey: 'amar'
            });
        } else if (!isDecisionDoc(row.amar_putusan_dok)) {
            push('putusan_doc_bulan_ini', row, {
                severity: 'critical',
                detail: `E-Doc putusan akhir berformat ${fileExt(row.amar_putusan_dok) || 'tidak dikenal'}, gunakan .pdf, .rtf, .doc, atau .docx.`,
                dueLabel: `Format ${fileExt(row.amar_putusan_dok) || 'non-dokumen'}`,
                eventDate: row.tanggal_putusan,
                extraKey: 'amar-ext',
                docPath: row.amar_putusan_dok
            });
        } else {
            const extNoDot = docMeta(row.amar_putusan_dok).docExt;
            recordCaseDone(row, 'putusan_doc', `E-Doc Putusan ${(extNoDot || '').toUpperCase()}`, extNoDot);
        }
        const anonEval = evaluateAnonymizationQuality(row, {
            checkFlag: false,
            checkDecisionContent: true
        });
        const wajibAnonim = anonEval.confidentiality.requiresAnonymization;
        let hasAnonContentIssue = false;
        for (const issue of anonEval.issues) {
            hasAnonContentIssue = true;
            push('putusan_doc_bulan_ini', row, {
                severity: issue.severity === 'error' ? 'critical' : 'warning',
                detail: issue.message,
                dueLabel: issue.dueLabel,
                eventDate: row.tanggal_putusan,
                extraKey: issue.kind,
                docPath: issue.docPath || null
            });
        }
        for (const done of anonEval.completed) {
            recordCaseDone(row, done.key, done.label, done.docExt || null);
        }

        // C2b Detention check on decided criminal cases
        if (Number(row.has_pn_detention) === 1) {
            const missingSampai = Number(row.detention_missing_sampai || 0);
            if (missingSampai > 0) {
                push('penahanan_putusan', row, {
                    severity: 'critical',
                    detail: 'Perkara pidana putus memiliki baris penahanan PN tanpa tanggal berakhir penahanan.',
                    dueLabel: 'Tgl akhir kosong',
                    eventDate: row.tanggal_putusan
                });
            } else if (row.detention_max_sampai && row.detention_max_sampai < row.tanggal_putusan) {
                push('penahanan_putusan', row, {
                    severity: 'critical',
                    detail: `Penahanan PN berakhir (${row.detention_max_sampai}) sebelum tanggal putusan (${row.tanggal_putusan}).`,
                    dueLabel: 'Tahanan < Putus',
                    eventDate: row.tanggal_putusan
                });
            } else if (row.detention_max_sampai) {
                recordCaseDone(row, 'penahanan_putusan', `Tahanan s.d. ${row.detention_max_sampai}`);
            }
        }

        // C3, C3b & C4 Agenda, Sifat Terbuka & tanggal sidang terakhir (focus on recent 30 days / current month)
        if (inCurrentMonth || daysSincePutus <= 30) {
            if (row.last_hearing_agenda && !isFinalDecisionAgenda(row.last_hearing_agenda)) {
                push('agenda_sidang_terakhir', row, {
                    severity: 'warning',
                    detail: `Agenda sidang terakhir "${row.last_hearing_agenda}" bukan putusan/penetapan akhir.`,
                    dueLabel: 'Cek agenda terakhir',
                    eventDate: row.tanggal_putusan
                });
            }
            const lastVisCheck = evaluateHearingVisibility(
                {
                    ...row,
                    sidang_terbuka_raw: row.last_hearing_terbuka_raw,
                    keterangan_sidang: row.last_hearing_keterangan,
                    agenda: row.last_hearing_agenda
                },
                { isFinalVerdict: true }
            );
            if (!lastVisCheck.skipped) {
                if (!lastVisCheck.ok) {
                    push('sifat_sidang_terakhir', row, {
                        severity: lastVisCheck.severity === 'error' ? 'critical' : 'warning',
                        detail: lastVisCheck.message,
                        dueLabel: lastVisCheck.dueLabel,
                        eventDate: row.last_hearing_date || row.tanggal_putusan
                    });
                } else if (lastVisCheck.completedLabel) {
                    recordCaseDone(row, 'sifat_sidang_terakhir', lastVisCheck.completedLabel);
                }
            }
            if (row.last_hearing_date && row.last_hearing_date !== row.tanggal_putusan) {
                push('tanggal_putusan_sidang', row, {
                    severity: 'warning',
                    detail: `Tanggal putusan (${row.tanggal_putusan}) berbeda dengan tanggal sidang terakhir (${row.last_hearing_date}).`,
                    dueLabel: 'Tanggal beda',
                    eventDate: row.tanggal_putusan
                });
            }
        }

        // C5 BHT kosong & jadwal pengingat BHT pagi
        const bhtInfo = computeBhtSchedule(row, today, isHolidayFn);
        if (row.tanggal_bht) {
            recordCaseDone(row, 'bht', `BHT ${row.tanggal_bht}`);
        } else if (bhtInfo?.cancelled) {
            recordCaseDone(row, 'bht_cancelled', 'Cabut/Gugur');
        } else if (bhtInfo?.waitingPbt && !bhtInfo.hasAppeal && daysSincePutus >= 3) {
            push('bht_kosong', row, {
                severity: daysSincePutus >= 14 ? 'critical' : 'warning',
                detail: `Putusan verstek tanggal ${row.tanggal_putusan} belum mencatat tanggal pemberitahuan putusan (PBT) ke pihak.`,
                dueLabel: 'Tunggu PBT Verstek',
                eventDate: row.tanggal_putusan
            });
        } else if (bhtInfo && !bhtInfo.hasAppeal && bhtInfo.daysUntilBht != null && bhtInfo.daysUntilBht <= 0) {
            const overdueDays = Math.abs(bhtInfo.daysUntilBht);
            push('bht_kosong', row, {
                severity: overdueDays > 0 ? 'critical' : 'warning',
                detail:
                    overdueDays === 0
                        ? `Hari ini (${bhtInfo.bhtDueDate}) jatuh tempo BHT (${bhtInfo.ruleLabel} sejak ${bhtInfo.baseLabel} ${bhtInfo.baseDate}); mohon input Tanggal BHT di SIPP.`
                        : `Tanggal BHT masih kosong (lewat ${overdueDays} hari dari batas ${bhtInfo.bhtDueDate}, ${bhtInfo.ruleLabel}).`,
                dueLabel: overdueDays === 0 ? 'BHT Hari Ini' : `Lewat ${overdueDays}h BHT`,
                eventDate: bhtInfo.bhtDueDate
            });
        }

        if (bhtInfo && !bhtInfo.hasAppeal && !bhtInfo.cancelled) {
            const pid = row.perkara_id != null ? Number(row.perkara_id) : null;
            const staff = resolveRowStaff(row);
            const missingDecisionDoc = !row.amar_putusan_dok || !isDecisionDoc(row.amar_putusan_dok);
            const missingAnonim = wajibAnonim && ((!row.amar_putusan_anonimisasi_dok && !Number(row.anonim_text_present)) || hasAnonContentIssue);
            const missingArsip = !Number(row.has_arsip);
            const hasSisaPanjar =
                isCivilCase(row.nomor_perkara) &&
                Number(row.biaya_rows || 0) > 0 &&
                Number(row.sisa_biaya || 0) > 0;

            if (!row.tanggal_bht && bhtInfo.waitingPbt && daysSincePutus >= 3) {
                const tasks = ['Input tanggal Pemberitahuan Putusan (PBT) Verstek di SIPP sebelum menghitung BHT 14 hari'];
                if (!row.tanggal_minutasi) tasks.push('Lengkapi tanggal minutasi');
                if (missingDecisionDoc) tasks.push('Unggah E-Doc Putusan Akhir');
                bhtReminders.push({
                    perkara_id: pid,
                    nomor_perkara: row.nomor_perkara || '-',
                    stage: 'bht_waiting_pbt',
                    severity: daysSincePutus >= 14 ? 'critical' : 'warning',
                    tanggal_putusan: row.tanggal_putusan,
                    tanggal_minutasi: row.tanggal_minutasi || null,
                    tanggal_bht: null,
                    bhtDueDate: null,
                    arsipDueDate: null,
                    daysUntilBht: null,
                    daysSinceBht: null,
                    ruleLabel: bhtInfo.ruleLabel,
                    baseDate: bhtInfo.baseDate,
                    baseLabel: bhtInfo.baseLabel,
                    tasks,
                    staff
                });
            } else if (!row.tanggal_bht && bhtInfo.daysUntilBht != null && bhtInfo.daysUntilBht <= 0) {
                const tasks = [
                    `Input Tanggal BHT di SIPP (${bhtInfo.ruleLabel}, jatuh tempo ${bhtInfo.bhtDueDate})`
                ];
                if (!row.tanggal_minutasi) tasks.push('Lengkapi tanggal minutasi');
                if (missingDecisionDoc) tasks.push('Unggah E-Doc Putusan Akhir');
                if (missingAnonim) tasks.push('Unggah / isi Anonimisasi Putusan');
                if (missingArsip) tasks.push(`Siapkan pengarsipan (batas 3 hari pasca-BHT s.d. ${bhtInfo.arsipDueDate})`);

                bhtReminders.push({
                    perkara_id: pid,
                    nomor_perkara: row.nomor_perkara || '-',
                    stage: bhtInfo.daysUntilBht === 0 ? 'bht_due_today' : 'bht_overdue',
                    severity: bhtInfo.daysUntilBht < 0 ? 'critical' : 'warning',
                    tanggal_putusan: row.tanggal_putusan,
                    tanggal_minutasi: row.tanggal_minutasi || null,
                    tanggal_bht: null,
                    bhtDueDate: bhtInfo.bhtDueDate,
                    arsipDueDate: bhtInfo.arsipDueDate,
                    daysUntilBht: bhtInfo.daysUntilBht,
                    daysSinceBht: null,
                    ruleLabel: bhtInfo.ruleLabel,
                    baseDate: bhtInfo.baseDate,
                    baseLabel: bhtInfo.baseLabel,
                    tasks,
                    staff
                });
            } else if (
                row.tanggal_minutasi &&
                row.tanggal_bht &&
                (missingDecisionDoc || missingAnonim || missingArsip || hasSisaPanjar)
            ) {
                const daysSinceBht = calendarDaysBetween(row.tanggal_bht, today) ?? 0;
                const tasks = [];
                if (missingDecisionDoc) tasks.push('Unggah E-Doc Putusan Akhir di SIPP / Direktori Putusan');
                if (missingAnonim) tasks.push('Unggah / isi Anonimisasi Putusan');
                if (missingArsip) tasks.push(`Masukkan ke Arsip SIPP (batas s.d. ${bhtInfo.arsipDueDate})`);
                if (hasSisaPanjar) {
                    tasks.push(`Kembalikan / nihilkan sisa panjar Rp ${Number(row.sisa_biaya).toLocaleString('id-ID')}`);
                }
                const isCrit = missingDecisionDoc || missingAnonim || (missingArsip && daysSinceBht > 3);
                bhtReminders.push({
                    perkara_id: pid,
                    nomor_perkara: row.nomor_perkara || '-',
                    stage: 'post_bht_upload',
                    severity: isCrit ? 'critical' : 'warning',
                    tanggal_putusan: row.tanggal_putusan,
                    tanggal_minutasi: row.tanggal_minutasi,
                    tanggal_bht: row.tanggal_bht,
                    bhtDueDate: bhtInfo.bhtDueDate,
                    arsipDueDate: bhtInfo.arsipDueDate,
                    daysUntilBht: 0,
                    daysSinceBht,
                    ruleLabel: bhtInfo.ruleLabel,
                    baseDate: bhtInfo.baseDate,
                    baseLabel: bhtInfo.baseLabel,
                    tasks,
                    staff
                });
            } else if (!row.tanggal_bht && bhtInfo.daysUntilBht != null && bhtInfo.daysUntilBht > 0) {
                recordCaseDone(
                    row,
                    'bht_waiting',
                    `Belum Waktunya BHT (${bhtInfo.daysUntilBht}h lagi · ${bhtInfo.bhtDueDate})`
                );
                if (bhtInfo.daysUntilBht <= 14) {
                    const daysSincePutusWait = calendarDaysBetween(row.tanggal_putusan, today) ?? 0;
                    bhtUpcoming.push({
                        perkara_id: pid,
                        nomor_perkara: row.nomor_perkara || '-',
                        statusLabel: 'Belum Waktunya BHT',
                        tanggal_putusan: row.tanggal_putusan,
                        tanggal_minutasi: row.tanggal_minutasi || null,
                        daysSincePutus: daysSincePutusWait,
                        waitingReason: `Baru ${daysSincePutusWait} hari sejak ${bhtInfo.baseLabel} (${bhtInfo.ruleLabel}); jatuh tempo ${bhtInfo.bhtDueDate}`,
                        bhtDueDate: bhtInfo.bhtDueDate,
                        daysUntilBht: bhtInfo.daysUntilBht,
                        ruleLabel: bhtInfo.ruleLabel,
                        baseDate: bhtInfo.baseDate,
                        baseLabel: bhtInfo.baseLabel,
                        hasDecisionDoc: !missingDecisionDoc,
                        staff
                    });
                }
            } else if (row.tanggal_bht) {
                const bhtDateIso = String(row.tanggal_bht).slice(0, 10);
                const arsipDateIso = row.tanggal_masuk_arsip ? String(row.tanggal_masuk_arsip).slice(0, 10) : null;
                const fullyComplete = Boolean(
                    row.tanggal_minutasi &&
                    !missingDecisionDoc &&
                    !missingAnonim &&
                    !missingArsip &&
                    !hasSisaPanjar
                );
                bhtCompleted.push({
                    perkara_id: pid,
                    nomor_perkara: row.nomor_perkara || '-',
                    stage: 'bht_done',
                    severity: 'ok',
                    fullyComplete,
                    tanggal_putusan: row.tanggal_putusan,
                    tanggal_minutasi: row.tanggal_minutasi || null,
                    tanggal_bht: bhtDateIso,
                    tanggal_masuk_arsip: arsipDateIso,
                    hasArsip: !missingArsip,
                    hasDecisionDoc: !missingDecisionDoc,
                    hasAnonim: !missingAnonim,
                    hasSisaPanjar,
                    bhtDueDate: bhtInfo.bhtDueDate,
                    arsipDueDate: bhtInfo.arsipDueDate,
                    ruleLabel: bhtInfo.ruleLabel,
                    baseDate: bhtInfo.baseDate,
                    baseLabel: bhtInfo.baseLabel,
                    staff
                });
            }
        }

        // C6 Sisa Panjar Perdata
        if (isCivilCase(row.nomor_perkara) && Number(row.biaya_rows || 0) > 0) {
            if (Number(row.sisa_biaya || 0) > 0) {
                push('sisa_panjar', row, {
                    severity: daysSincePutus >= 7 ? 'critical' : 'warning',
                    detail: `Perkara perdata sudah putus, namun sisa panjar biaya perkara masih Rp ${Number(row.sisa_biaya).toLocaleString('id-ID')}.`,
                    dueLabel: `Sisa Rp ${Number(row.sisa_biaya).toLocaleString('id-ID')}`,
                    eventDate: row.tanggal_putusan
                });
            } else {
                recordCaseDone(row, 'sisa_panjar', 'Panjar Nihil');
            }
        }

        // C7 Arsip (> 3 hari setelah BHT)
        if (row.tanggal_bht) {
            if (!Number(row.has_arsip)) {
                const daysBht = calendarDaysBetween(row.tanggal_bht, today) ?? 0;
                if (daysBht > 3) {
                    push('arsip_terlambat', row, {
                        severity: 'critical',
                        detail: `Sudah BHT sejak ${row.tanggal_bht} (${daysBht} hari), belum tercatat masuk arsip.`,
                        dueLabel: `BHT +${daysBht} hari`,
                        eventDate: row.tanggal_bht
                    });
                }
            } else {
                recordCaseDone(row, 'arsip', row.tanggal_masuk_arsip ? `Arsip ${row.tanggal_masuk_arsip}` : 'Sudah Arsip');
                if (row.tanggal_masuk_arsip) {
                    const diff = calendarDaysBetween(row.tanggal_bht, row.tanggal_masuk_arsip) ?? 0;
                    if (diff > 3 && inCurrentMonth) {
                        push('arsip_terlambat', row, {
                            severity: 'warning',
                            actionable: false,
                            detail: `Masuk arsip ${diff} hari setelah BHT (melebihi batas 3 hari).`,
                            dueLabel: `${diff}h (>3h)`,
                            eventDate: row.tanggal_bht
                        });
                    }
                }
            }
        }
    }

    // D. Appeals & Delegations
    const buildAppealSteps = ({ noticed, memoryOk, inzageDone, sentOk }) => [
        { label: 'PBT', state: noticed ? 'ok' : 'warn' },
        { label: 'Memori', state: memoryOk === true ? 'ok' : memoryOk === false ? 'warn' : 'wait' },
        { label: 'Inzage', state: inzageDone ? 'ok' : 'wait' },
        { label: 'Kirim', state: sentOk ? 'ok' : 'wait' }
    ];

    const activeBandingRows = (groups.appeals_banding || []).filter(row => !isAppealClosedOrSent(row, 'pengiriman_berkas_banding'));
    const activeKasasiRows = (groups.appeals_kasasi || []).filter(row => !isAppealClosedOrSent(row, 'pengiriman_berkas_kasasi'));
    const activePkRows = (groups.appeals_pk || []).filter(row => !isAppealClosedOrSent(row, 'pengiriman_berkas_pk'));

    for (const row of activeBandingRows) {
        const isPid = /^Pid\./i.test(String(row.alur_kode || '')) || isCriminalCase(row.nomor_perkara, null);
        const days = calendarDaysBetween(row.permohonan_banding, today) ?? 0;
        const notifyDate = row.pemberitahuan_permohonan_banding || row.proses_301_date;
        const inzageOk = Boolean(row.pemberitahuan_inzage || row.pemberitahuan_inzage_pembanding || row.pemberitahuan_inzage_terbanding || row.detil_inzage_date);
        const memOk = row.penerimaan_memori_banding ? Boolean(row.penyerahan_memori_banding) : null;
        const bandingSteps = buildAppealSteps({ noticed: Boolean(notifyDate), memoryOk: memOk, inzageDone: inzageOk, sentOk: Boolean(row.pengiriman_berkas_banding || row.tanggal_kirim) });

        if (!notifyDate && days >= 5) {
            const sev = days > 7 ? 'critical' : 'warning';
            const dueLbl = days > 7 ? `Lewat (${days}/7h)` : `Hari ke-${days}/7`;
            push('banding_tenggat', row, {
                severity: sev,
                detail: 'Pemberitahuan permohonan banding belum tercatat (batas 7 hari).',
                dueLabel: dueLbl,
                eventDate: row.permohonan_banding,
                extraKey: 'notice'
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'banding_notice',
                typeLabel: 'Pemberitahuan Banding',
                severity: sev,
                dueLabel: dueLbl,
                detail: 'Pemberitahuan permohonan banding belum tercatat (batas 7h).',
                eventDate: row.permohonan_banding,
                steps: bandingSteps,
                staff: resolveRowStaff(row)
            });
        }
        if (row.penyerahan_memori_banding && !row.penerimaan_memori_banding) {
            push('banding_tenggat', row, {
                severity: 'critical',
                detail: 'Penyerahan memori banding tercatat, tetapi tanggal penerimaan memori banding kosong.',
                dueLabel: 'Tgl terima kosong',
                eventDate: row.penyerahan_memori_banding,
                extraKey: 'memori-receipt'
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'banding_memori',
                typeLabel: 'Memori Banding',
                severity: 'critical',
                dueLabel: 'Tgl terima kosong',
                detail: 'Penyerahan memori tercatat, tanggal terima masih kosong.',
                eventDate: row.penyerahan_memori_banding,
                steps: bandingSteps,
                staff: resolveRowStaff(row)
            });
        } else if (row.penerimaan_memori_banding && !row.penyerahan_memori_banding) {
            const memDays = calendarDaysBetween(row.penerimaan_memori_banding, today) ?? 0;
            if (memDays >= 5) {
                const sev = memDays > 7 ? 'critical' : 'warning';
                const dueLbl = memDays > 7 ? `Lewat ${memDays - 7}h` : `Hari ke-${memDays}/7`;
                push('banding_tenggat', row, {
                    severity: sev,
                    detail: 'Memori banding telah diterima, namun penyerahan memori kepada terbanding belum tercatat.',
                    dueLabel: dueLbl,
                    eventDate: row.penerimaan_memori_banding,
                    extraKey: 'memori-deliver'
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'banding_memori',
                    typeLabel: 'Serah Memori Banding',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: 'Penyerahan memori banding ke terbanding belum tercatat.',
                    eventDate: row.penerimaan_memori_banding,
                    steps: bandingSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
        if (row.penerimaan_kontra_banding && !row.penyerahan_kontra_banding) {
            const kDays = calendarDaysBetween(row.penerimaan_kontra_banding, today) ?? 0;
            if (kDays >= 5) {
                const sev = kDays > 7 ? 'critical' : 'warning';
                const dueLbl = kDays > 7 ? `Lewat ${kDays - 7}h` : `Hari ke-${kDays}/7`;
                push('banding_tenggat', row, {
                    severity: sev,
                    detail: 'Kontra memori banding sudah diterima, tetapi penyerahan ke pembanding belum tercatat.',
                    dueLabel: dueLbl,
                    eventDate: row.penerimaan_kontra_banding,
                    extraKey: 'kontra-deliver'
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'banding_kontra',
                    typeLabel: 'Serah Kontra Banding',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: 'Penyerahan kontra memori banding belum tercatat.',
                    eventDate: row.penerimaan_kontra_banding,
                    steps: bandingSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
        trackAppealInzage(row, 'banding', 'banding_tenggat');
        const sendLimit = isPid ? 14 : 30;
        const hardSendLimit = isPid ? 17 : 30;
        if (days >= sendLimit - 4) {
            const sev = days > hardSendLimit ? 'critical' : 'warning';
            const dueLbl = days > hardSendLimit ? `Lewat ${days - hardSendLimit}h` : `Hari ke-${days}/${sendLimit}`;
            push('banding_tenggat', row, {
                severity: sev,
                detail: `Berkas banding belum dikirim ke PT (batas ${sendLimit} hari${isPid ? ' Badilum / 17 hari EIS' : ''} sejak permohonan).`,
                dueLabel: dueLbl,
                eventDate: row.permohonan_banding,
                extraKey: 'send'
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'banding_send',
                typeLabel: 'Kirim Berkas Banding',
                severity: sev,
                dueLabel: dueLbl,
                detail: `Berkas banding belum dikirim ke PT (batas ${sendLimit} hari).`,
                eventDate: row.permohonan_banding,
                steps: bandingSteps,
                staff: resolveRowStaff(row)
            });
        }
    }

    for (const row of activeKasasiRows) {
        const isPid = /^Pid\./i.test(String(row.alur_kode || '')) || isCriminalCase(row.nomor_perkara, null);
        const days = calendarDaysBetween(row.permohonan_kasasi, today) ?? 0;
        const wDays = workdaysBetween(row.permohonan_kasasi, today, isHolidayFn) ?? 0;
        const noticeLimit = isPid ? 2 : 7;
        const inzageOk = Boolean(row.pemberitahuan_inzage_kasasi || row.pemberitahuan_inzage_pemohon_kasasi || row.pemberitahuan_inzage_termohon_kasasi || row.detil_inzage_date);
        const kasSteps = buildAppealSteps({
            noticed: Boolean(row.pemberitahuan_kasasi),
            memoryOk: row.penerimaan_memori_kasasi ? Boolean(row.penyerahan_memori_kasasi) : false,
            inzageDone: inzageOk,
            sentOk: Boolean(row.pengiriman_berkas_kasasi || row.tanggal_kirim)
        });

        if (!row.pemberitahuan_kasasi && wDays >= Math.max(1, noticeLimit - 1)) {
            const sev = wDays > noticeLimit ? 'critical' : 'warning';
            const dueLbl = wDays > noticeLimit ? `Lewat (${wDays}/${noticeLimit}hk)` : `Hari ke-${wDays}/${noticeLimit}hk`;
            push('kasasi_tenggat', row, {
                severity: sev,
                detail: `Pemberitahuan permohonan kasasi belum tercatat (batas ${noticeLimit} hari kerja).`,
                dueLabel: dueLbl,
                eventDate: row.permohonan_kasasi,
                extraKey: 'notice'
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'kasasi_notice',
                typeLabel: 'Pemberitahuan Kasasi',
                severity: sev,
                dueLabel: dueLbl,
                detail: `Pemberitahuan kasasi belum tercatat (batas ${noticeLimit} hari kerja).`,
                eventDate: row.permohonan_kasasi,
                steps: kasSteps,
                staff: resolveRowStaff(row)
            });
        }
        if (!row.penerimaan_memori_kasasi) {
            if (row.penyerahan_memori_kasasi) {
                push('kasasi_tenggat', row, {
                    severity: 'critical',
                    detail: 'Penyerahan memori kasasi sudah tercatat, tetapi tanggal penerimaan memori kasasi masih kosong.',
                    dueLabel: 'Tgl terima kosong',
                    eventDate: row.penyerahan_memori_kasasi || row.permohonan_kasasi,
                    extraKey: 'memori-receipt'
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'kasasi_memori',
                    typeLabel: 'Memori Kasasi',
                    severity: 'critical',
                    dueLabel: 'Tgl terima kosong',
                    detail: 'Penyerahan memori tercatat, tanggal terima masih kosong.',
                    eventDate: row.penyerahan_memori_kasasi || row.permohonan_kasasi,
                    steps: kasSteps,
                    staff: resolveRowStaff(row)
                });
            } else if ('penerimaan_memori_kasasi' in row && days >= 10 && days < 14) {
                const remMem = 14 - days;
                push('kasasi_tenggat', row, {
                    severity: 'warning',
                    detail: `Batas pengajuan memori kasasi 14 hari tinggal ${remMem} hari (hari ke-${days}/14).`,
                    dueLabel: `H-${remMem} Memori`,
                    eventDate: row.permohonan_kasasi,
                    extraKey: 'memori-receipt'
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'kasasi_memori',
                    typeLabel: 'Tenggat Memori Kasasi',
                    severity: 'warning',
                    dueLabel: `H-${remMem} Memori`,
                    detail: `Batas 14h pengajuan memori kasasi tinggal ${remMem} hari.`,
                    eventDate: row.permohonan_kasasi,
                    steps: kasSteps,
                    staff: resolveRowStaff(row)
                });
            } else if (days >= 14) {
                const overMem = days - 14;
                const dueLbl = overMem > 0 ? `Lewat ${overMem}h (Cek TMS)` : 'Hari ke-14 (Batas)';
                push('kasasi_tenggat', row, {
                    severity: 'warning',
                    detail: `Lewat batas 14 hari pengajuan memori kasasi (hari ke-${days}) — periksa tanda terima atau buat SK Tidak Mengajukan Memori (TMS).`,
                    dueLabel: dueLbl,
                    eventDate: row.permohonan_kasasi,
                    extraKey: 'memori-receipt'
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'kasasi_memori',
                    typeLabel: 'Cek Memori / SK TMS',
                    severity: 'warning',
                    dueLabel: dueLbl,
                    detail: 'Belum ada memori kasasi — cek tanda terima / siapkan SK TMS.',
                    eventDate: row.permohonan_kasasi,
                    steps: kasSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
        if (row.penerimaan_memori_kasasi && !row.penyerahan_memori_kasasi) {
            const memDays = calendarDaysBetween(row.penerimaan_memori_kasasi, today) ?? 0;
            if (memDays >= 10) {
                const sev = memDays > 14 ? 'critical' : 'warning';
                const dueLbl = memDays > 14 ? `Lewat ${memDays - 14}h` : `Hari ke-${memDays}/14`;
                push('kasasi_tenggat', row, {
                    severity: sev,
                    detail: 'Penyerahan memori kasasi ke termohon belum tercatat (batas 14 hari).',
                    dueLabel: dueLbl,
                    eventDate: row.penerimaan_memori_kasasi,
                    extraKey: 'memori'
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'kasasi_memori',
                    typeLabel: 'Serah Memori Kasasi',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: 'Penyerahan memori kasasi ke termohon belum tercatat.',
                    eventDate: row.penerimaan_memori_kasasi,
                    steps: kasSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
        if (row.penyerahan_kontra_kasasi && !row.penerimaan_kontra_kasasi) {
            push('kasasi_tenggat', row, {
                severity: 'critical',
                detail: 'Penyerahan kontra memori kasasi tercatat, tetapi tanggal penerimaan kontra kosong.',
                dueLabel: 'Tgl terima kontra kosong',
                eventDate: row.penyerahan_kontra_kasasi,
                extraKey: 'kontra-receipt'
            });
        } else if (row.penerimaan_kontra_kasasi && !row.penyerahan_kontra_kasasi) {
            const kDays = calendarDaysBetween(row.penerimaan_kontra_kasasi, today) ?? 0;
            if (kDays >= 5) {
                const sev = kDays > 7 ? 'critical' : 'warning';
                const dueLbl = kDays > 7 ? `Lewat ${kDays - 7}h` : `Hari ke-${kDays}/7`;
                push('kasasi_tenggat', row, {
                    severity: sev,
                    detail: 'Kontra memori kasasi sudah diterima, tetapi penyerahan ke pemohon belum tercatat.',
                    dueLabel: dueLbl,
                    eventDate: row.penerimaan_kontra_kasasi,
                    extraKey: 'kontra-deliver'
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'kasasi_kontra',
                    typeLabel: 'Serah Kontra Kasasi',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: 'Penyerahan kontra memori kasasi belum tercatat.',
                    eventDate: row.penerimaan_kontra_kasasi,
                    steps: kasSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
        if (days >= 55) {
            const sev = days > 65 ? 'critical' : 'warning';
            const dueLbl = days > 65 ? `Lewat ${days - 65}h` : `Hari ke-${days}/65`;
            push('kasasi_tenggat', row, {
                severity: sev,
                detail: 'Berkas kasasi belum dikirim ke MA (batas 65 hari sejak permohonan).',
                dueLabel: dueLbl,
                eventDate: row.permohonan_kasasi,
                extraKey: 'send'
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'kasasi_send',
                typeLabel: 'Kirim Berkas Kasasi',
                severity: sev,
                dueLabel: dueLbl,
                detail: 'Berkas kasasi belum dikirim ke MA (batas 65 hari).',
                eventDate: row.permohonan_kasasi,
                steps: kasSteps,
                staff: resolveRowStaff(row)
            });
        }
        trackAppealInzage(row, 'kasasi', 'kasasi_tenggat');
    }

    for (const row of activePkRows) {
        trackAppealInzage(row, 'pk', 'pk_tenggat');
        const isPid = /^Pid\./i.test(String(row.alur_kode || '')) || isCriminalCase(row.nomor_perkara, null);
        const days = calendarDaysBetween(row.permohonan_pk, today) ?? 0;
        const pkKey = row.pk_id ?? '';
        const inzageOk = Boolean(row.pemberitahuan_inzage_pk || row.pemberitahuan_inzage_pemohon_pk || row.pemberitahuan_inzage_termohon_pk || row.detil_inzage_date);
        const pkSteps = buildAppealSteps({
            noticed: Boolean(row.pemberitahuan_pk),
            memoryOk: Boolean(row.penerimaan_memori_pk),
            inzageDone: inzageOk,
            sentOk: Boolean(row.pengiriman_berkas_pk || row.tanggal_kirim)
        });

        if (!row.pemberitahuan_pk && days >= 10) {
            const sev = days > 14 ? 'critical' : 'warning';
            const dueLbl = days > 14 ? `Lewat (${days}/14h)` : `Hari ke-${days}/14`;
            push('pk_tenggat', row, {
                severity: sev,
                detail: 'Pemberitahuan permohonan PK belum tercatat (batas 14 hari).',
                dueLabel: dueLbl,
                eventDate: row.permohonan_pk,
                extraKey: `notice-${pkKey}`
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'pk_notice',
                typeLabel: 'Pemberitahuan PK',
                severity: sev,
                dueLabel: dueLbl,
                detail: 'Pemberitahuan permohonan PK belum tercatat (batas 14h).',
                eventDate: row.permohonan_pk,
                steps: pkSteps,
                staff: resolveRowStaff(row)
            });
        }
        if (!row.penerimaan_memori_pk && (row.penerimaan_kontra_pk || days >= 10)) {
            const sev = row.penerimaan_kontra_pk ? 'critical' : 'warning';
            const dueLbl = row.penerimaan_kontra_pk ? 'Memori PK kosong' : `Hari ke-${days}`;
            push('pk_tenggat', row, {
                severity: sev,
                detail: row.penerimaan_kontra_pk
                    ? 'Kontra memori PK tercatat, tetapi tanggal penerimaan memori PK masih kosong.'
                    : 'Tanggal penerimaan memori PK belum tercatat.',
                dueLabel: dueLbl,
                eventDate: row.permohonan_pk,
                extraKey: `memori-${pkKey}`
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'pk_memori',
                typeLabel: 'Memori PK',
                severity: sev,
                dueLabel: dueLbl,
                detail: 'Tanggal penerimaan memori PK belum tercatat.',
                eventDate: row.permohonan_pk,
                steps: pkSteps,
                staff: resolveRowStaff(row)
            });
        }
        if (row.penerimaan_memori_pk && 'penyerahan_memori_pk' in row && !row.penyerahan_memori_pk) {
            const mDays = calendarDaysBetween(row.penerimaan_memori_pk, today) ?? 0;
            if (mDays >= 7) {
                const sev = mDays > 14 ? 'critical' : 'warning';
                const dueLbl = mDays > 14 ? `Lewat ${mDays - 14}h` : `Hari ke-${mDays}/14`;
                push('pk_tenggat', row, {
                    severity: sev,
                    detail: 'Penyerahan memori PK ke termohon belum tercatat.',
                    dueLabel: dueLbl,
                    eventDate: row.penerimaan_memori_pk,
                    extraKey: `memori-deliver-${pkKey}`
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'pk_memori',
                    typeLabel: 'Serah Memori PK',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: 'Penyerahan memori PK ke termohon belum tercatat.',
                    eventDate: row.penerimaan_memori_pk,
                    steps: pkSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
        if (row.penerimaan_kontra_pk && 'penyerahan_kontra_pk' in row && !row.penyerahan_kontra_pk) {
            const kDays = calendarDaysBetween(row.penerimaan_kontra_pk, today) ?? 0;
            if (kDays >= 7) {
                const sev = kDays > 14 ? 'critical' : 'warning';
                const dueLbl = kDays > 14 ? `Lewat ${kDays - 14}h` : `Hari ke-${kDays}/14`;
                push('pk_tenggat', row, {
                    severity: sev,
                    detail: 'Penyerahan kontra memori PK ke pemohon belum tercatat.',
                    dueLabel: dueLbl,
                    eventDate: row.penerimaan_kontra_pk,
                    extraKey: `kontra-deliver-${pkKey}`
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'pk_kontra',
                    typeLabel: 'Serah Kontra PK',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: 'Penyerahan kontra memori PK belum tercatat.',
                    eventDate: row.penerimaan_kontra_pk,
                    steps: pkSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
        if (isPid && row.pemeriksaan_pk && !row.pengiriman_berkas_pk) {
            const exDays = calendarDaysBetween(row.pemeriksaan_pk, today) ?? 0;
            if (exDays >= 24) {
                const sev = exDays > 30 ? 'critical' : 'warning';
                const dueLbl = exDays > 30 ? `Lewat ${exDays - 30}h` : `Hari ke-${exDays}/30`;
                push('pk_tenggat', row, {
                    severity: sev,
                    detail: 'Berkas PK pidana belum dikirim ke MA (batas 30 hari sejak pemeriksaan persidangan).',
                    dueLabel: dueLbl,
                    eventDate: row.pemeriksaan_pk,
                    extraKey: `send-${pkKey}`
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'pk_send',
                    typeLabel: 'Kirim Berkas PK',
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: 'Berkas PK pidana belum dikirim ke MA (batas 30 hari).',
                    eventDate: row.pemeriksaan_pk,
                    steps: pkSteps,
                    staff: resolveRowStaff(row)
                });
            }
        }
    }

    for (const row of groups.delegations || []) {
        const wDays = workdaysBetween(row.tgl_surat_diterima, today, isHolidayFn) ?? 0;
        if (!row.tgl_relaas) {
            if (wDays >= 4) {
                const sev = wDays > 7 ? 'critical' : 'warning';
                const dueLbl = wDays > 7 ? `Lewat (${wDays}/7hk)` : `Hari ke-${wDays}/7hk`;
                push('delegasi_masuk', row, {
                    severity: sev,
                    detail: `Delegasi dari ${row.pn_asal_text || 'PN asal'} belum dilaksanakan relaasnya (batas 7 hari kerja).`,
                    dueLabel: dueLbl,
                    eventDate: row.tgl_surat_diterima,
                    extraKey: `del-${row.delegasi_id}`
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    pnAsal: row.pn_asal_text || 'PN Asal',
                    kind: 'delegasi',
                    typeLabel: `Delegasi ${row.pn_asal_text || 'Masuk'}`,
                    severity: sev,
                    dueLabel: dueLbl,
                    detail: `Relaas delegasi dari ${row.pn_asal_text || 'PN asal'} belum selesai (batas 7hk).`,
                    eventDate: row.tgl_surat_diterima,
                    staff: resolveRowStaff(row)
                });
            }
        } else if ('relaas_doc' in row && !row.relaas_doc) {
            push('delegasi_masuk', row, {
                severity: 'critical',
                detail: `Relaas delegasi dari ${row.pn_asal_text || 'PN asal'} (${row.tgl_relaas}) sudah dilaksanakan, tetapi file e-doc relaas belum diunggah.`,
                dueLabel: 'E-Doc relaas kosong',
                eventDate: row.tgl_relaas,
                extraKey: `del-doc-${row.delegasi_id}`
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                pnAsal: row.pn_asal_text || 'PN Asal',
                kind: 'delegasi',
                typeLabel: 'E-Doc Delegasi',
                severity: 'critical',
                dueLabel: 'E-Doc kosong',
                detail: 'E-Doc relaas delegasi belum diunggah.',
                eventDate: row.tgl_relaas,
                staff: resolveRowStaff(row)
            });
        } else if ('tgl_pengiriman_relaas' in row && !row.tgl_pengiriman_relaas && (calendarDaysBetween(row.tgl_relaas, today) ?? 0) >= 2) {
            const shipWait = calendarDaysBetween(row.tgl_relaas, today) ?? 0;
            push('delegasi_masuk', row, {
                severity: shipWait >= 5 ? 'critical' : 'warning',
                detail: `Relaas delegasi (${row.tgl_relaas}) belum tercatat tanggal pengiriman balasannya ke ${row.pn_asal_text || 'PN asal'}.`,
                dueLabel: `Tunggu kirim (${shipWait}h)`,
                eventDate: row.tgl_relaas,
                extraKey: `del-ship-${row.delegasi_id}`
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                pnAsal: row.pn_asal_text || 'PN Asal',
                kind: 'delegasi',
                typeLabel: 'Kirim Relaas Delegasi',
                severity: shipWait >= 5 ? 'critical' : 'warning',
                dueLabel: `Tunggu kirim (${shipWait}h)`,
                detail: 'Tanggal pengiriman relaas delegasi ke PN asal belum diinput.',
                eventDate: row.tgl_relaas,
                staff: resolveRowStaff(row)
            });
        }
    }

    for (const row of groups.civil_executions || []) {
        const permDays = calendarDaysBetween(row.permohonan_eksekusi, today) ?? 0;
        const ekKey = row.eksekusi_id ?? row.perkara_id ?? row.nomor_perkara;
        if (row.has_telaah != null && !Number(row.has_telaah) && permDays >= 7) {
            const sev = permDays >= 14 ? 'critical' : 'warning';
            const dueLbl = `${permDays}h tanpa telaah`;
            push('eksekusi_perdata', row, {
                severity: sev,
                detail: `Permohonan eksekusi (${row.permohonan_eksekusi}) belum mencatat resume/telaah panitera atau ketua.`,
                dueLabel: dueLbl,
                eventDate: row.permohonan_eksekusi,
                extraKey: `eks-tel-${ekKey}`
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'eksekusi',
                typeLabel: 'Telaah Eksekusi',
                severity: sev,
                dueLabel: dueLbl,
                detail: 'Resume/telaah eksekusi belum tercatat di SIPP.',
                eventDate: row.permohonan_eksekusi,
                staff: resolveRowStaff(row)
            });
        } else if (row.penetapan_teguran_eksekusi && !row.edoc_aanmaning) {
            push('eksekusi_perdata', row, {
                severity: 'warning',
                detail: `Penetapan teguran/aanmaning (${row.penetapan_teguran_eksekusi}) belum mengunggah E-Doc Aanmaning.`,
                dueLabel: 'E-Doc Aanmaning kosong',
                eventDate: row.penetapan_teguran_eksekusi,
                extraKey: `eks-doc-${ekKey}`
            });
            appealReminders.push({
                perkara_id: row.perkara_id,
                nomor_perkara: row.nomor_perkara,
                kind: 'eksekusi',
                typeLabel: 'E-Doc Aanmaning',
                severity: 'warning',
                dueLabel: 'E-Doc kosong',
                eventDate: row.penetapan_teguran_eksekusi,
                staff: resolveRowStaff(row)
            });
        } else if (row.pelaksanaan_teguran_eksekusi) {
            const tegDays = calendarDaysBetween(row.pelaksanaan_teguran_eksekusi, today) ?? 0;
            if (tegDays > 8) {
                const over = tegDays - 8;
                push('eksekusi_perdata', row, {
                    severity: over >= 7 ? 'critical' : 'warning',
                    detail: `Masa teguran/aanmaning (${row.pelaksanaan_teguran_eksekusi}) lewat ${over} hari dari batas 8 hari tanpa penetapan sita/eksekusi.`,
                    dueLabel: `Pasca-Aanmaning +${over}h`,
                    eventDate: row.pelaksanaan_teguran_eksekusi,
                    extraKey: `eks-post-${ekKey}`
                });
                appealReminders.push({
                    perkara_id: row.perkara_id,
                    nomor_perkara: row.nomor_perkara,
                    kind: 'eksekusi',
                    typeLabel: 'Tindak Eksekusi',
                    severity: over >= 7 ? 'critical' : 'warning',
                    dueLabel: `Lewat 8h (+${over}h)`,
                    detail: 'Teguran 8 hari selesai, cek penetapan sita / perintah eksekusi.',
                    eventDate: row.pelaksanaan_teguran_eksekusi,
                    staff: resolveRowStaff(row)
                });
            }
        }
    }

    // E. 5-Month Performance Early Warning
    for (const row of groups.active_aging || []) {
        const start = row.start_date || row.tanggal_pendaftaran;
        const deadline = addMonthsIso(start, 5);
        if (!deadline) continue;
        const daysLeft = calendarDaysBetween(today, deadline);
        if (daysLeft != null && daysLeft <= 35) {
            push('kinerja_5_bulan', row, {
                severity: daysLeft <= 14 ? 'critical' : 'warning',
                detail:
                    daysLeft < 0
                        ? `Perkara aktif telah melewati batas penyelesaian 5 bulan (${deadline}).`
                        : `Perkara aktif mendekati batas penyelesaian 5 bulan (${deadline}).`,
                dueLabel: daysLeft < 0 ? `Lewat ${Math.abs(daysLeft)}h` : `Sisa ${daysLeft}h`,
                eventDate: start
            });
        }
    }

    // F. Retrospective 1x24h Input Compliance (Current Month Score Audit)
    const c24 = groups.compliance_24h || {};
    const push24h = (ruleId, row, label, late, extraKey) => {
        push(ruleId, row, {
            severity: 'warning',
            actionable: false,
            detail: `${label} diinput ${late.elapsed} hari setelah tanggal acuan (${late.eventDay} → ${late.compDay}), melewati batas 1×24 jam EIS.`,
            dueLabel: `+${late.elapsed} hari`,
            eventDate: late.eventDay,
            extraKey
        });
    };

    for (const row of c24.adjournment_inputs || []) {
        const late = daysLate(row.event_at, row.comparison_at);
        if (late) push24h('kepatuhan_penundaan_24j', row, `Penundaan sidang ke-${row.urutan || '?'}`, late, `sidang-${row.sidang_id || row.urutan || ''}`);
    }
    for (const row of c24.decision_uploads || []) {
        const late = daysLate(row.event_at, row.comparison_at);
        if (late) push24h('kepatuhan_unggah_putusan_24j', row, 'Unggah e-doc putusan akhir', late, `upload-${late.eventDay}`);
    }
    for (const row of c24.registration_inputs || []) {
        const late = daysLate(row.event_at, row.comparison_at);
        if (late) push24h('kepatuhan_pendaftaran_24j', row, 'Input pendaftaran perkara', late, 'reg');
    }

    const APPT_LABELS = {
        judge: 'Penetapan majelis/hakim',
        clerk: 'Penunjukan PP',
        bailiff: 'Penetapan jurusita',
        hearing: 'Penetapan hari sidang'
    };
    for (const row of c24.appointment_inputs || []) {
        const late = daysLate(row.event_at, row.comparison_at);
        if (late) {
            push24h(
                'kepatuhan_penetapan_24j',
                row,
                APPT_LABELS[row.kind] || 'Penetapan awal',
                late,
                `${row.kind || 'appt'}-${late.eventDay}`
            );
        }
    }

    const PROCESS_LABELS = {
        210: 'Input putusan akhir',
        218: 'Input pemberitahuan putusan',
        220: 'Input minutasi',
        300: 'Input permohonan banding',
        410: 'Input permohonan kasasi'
    };
    for (const row of c24.process_inputs || []) {
        const pidCode = Number(row.proses_id);
        if (pidCode === 218 && [2, 119].includes(Number(row.alur_perkara_id))) continue;
        const late = daysLate(row.event_at, row.comparison_at);
        if (late) {
            push24h('kepatuhan_proses_24j', row, PROCESS_LABELS[pidCode] || `Proses ${pidCode}`, late, `proc-${pidCode}-${late.eventDay}`);
        }
    }
    for (const row of groups.monthly_charges || []) {
        const late = daysLate(row.tanggal_penuntutan, row.diinput_tanggal);
        if (late) push24h('kepatuhan_proses_24j', row, 'Input tuntutan pidana', late, `charge-${late.eventDay}`);
    }
    for (const row of c24.detention_inputs || []) {
        const late = daysLate(row.event_at, row.comparison_at);
        if (late) push24h('kepatuhan_proses_24j', row, 'Input penahanan/perpanjangan PN', late, `det-${row.record_id || late.eventDay}`);
    }
    for (const row of c24.pk_inputs || []) {
        const late = daysLate(row.event_at, row.comparison_at);
        if (late) push24h('kepatuhan_proses_24j', row, 'Input permohonan PK', late, `pk-${late.eventDay}`);
    }

    // Sort: actionable first, critical first, then category order A->F, then eventDate desc
    items.sort((a, b) => {
        if (a.actionable !== b.actionable) return a.actionable ? -1 : 1;
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
        const ca = CATEGORY_ORDER[a.categoryId] ?? 99;
        const cb = CATEGORY_ORDER[b.categoryId] ?? 99;
        if (ca !== cb) return ca - cb;
        return String(b.eventDate || '').localeCompare(String(a.eventDate || ''));
    });

    // Group by Case & by Rule
    const caseMap = new Map();
    const ruleGroupMap = new Map();
    const byCategory = Object.fromEntries(
        AUDIT_CATEGORIES.map(c => [c.id, { findings: 0, critical: 0, actionable: 0, cases: new Set() }])
    );

    let criticalCount = 0;
    let warningCount = 0;
    let actionableFindings = 0;
    let retrospectiveFindings = 0;

    for (const item of items) {
        if (item.severity === 'critical') criticalCount += 1;
        else warningCount += 1;
        if (item.actionable) actionableFindings += 1;
        else retrospectiveFindings += 1;

        const catStat = byCategory[item.categoryId];
        if (catStat) {
            catStat.findings += 1;
            if (item.severity === 'critical') catStat.critical += 1;
            if (item.actionable) catStat.actionable += 1;
            catStat.cases.add(item.perkara_id ?? item.nomor_perkara);
        }

        const caseKey = String(item.perkara_id ?? item.nomor_perkara);
        if (!caseMap.has(caseKey)) {
            caseMap.set(caseKey, {
                key: caseKey,
                perkara_id: item.perkara_id,
                nomor_perkara: item.nomor_perkara,
                highestSeverity: item.severity,
                actionableCount: 0,
                retrospectiveCount: 0,
                categories: new Set([item.categoryId]),
                findings: [],
                staff: item.staff
            });
        }
        const caseEntry = caseMap.get(caseKey);
        if (item.severity === 'critical') caseEntry.highestSeverity = 'critical';
        if (item.actionable) caseEntry.actionableCount += 1;
        else caseEntry.retrospectiveCount += 1;
        caseEntry.categories.add(item.categoryId);
        caseEntry.findings.push(item);

        if (!ruleGroupMap.has(item.ruleId)) {
            ruleGroupMap.set(item.ruleId, {
                ruleId: item.ruleId,
                ruleLabel: item.ruleLabel,
                categoryId: item.categoryId,
                count: 0,
                criticalCount: 0,
                items: []
            });
        }
        const rGroup = ruleGroupMap.get(item.ruleId);
        rGroup.count += 1;
        if (item.severity === 'critical') rGroup.criticalCount += 1;
        rGroup.items.push(item);
    }

    const byCase = Array.from(caseMap.values())
        .map(entry => ({
            ...entry,
            categories: Array.from(entry.categories),
            docs: Array.from(caseDocsMap.get(entry.key)?.values() || []),
            completed: Array.from(caseCompletedMap.get(entry.key)?.values() || [])
        }))
        .sort((a, b) => {
            const aAct = a.actionableCount > 0 ? 1 : 0;
            const bAct = b.actionableCount > 0 ? 1 : 0;
            if (aAct !== bAct) return bAct - aAct;
            if (a.highestSeverity !== b.highestSeverity) return a.highestSeverity === 'critical' ? -1 : 1;
            return b.findings.length - a.findings.length;
        });

    const byRule = Array.from(ruleGroupMap.values()).sort((a, b) => {
        if (b.criticalCount !== a.criticalCount) return b.criticalCount - a.criticalCount;
        return b.count - a.count;
    });

    const serializedCategoryStats = Object.fromEntries(
        Object.entries(byCategory).map(([id, stat]) => [
            id,
            { findings: stat.findings, critical: stat.critical, actionable: stat.actionable, cases: stat.cases.size }
        ])
    );

    const stageOrder = { bht_overdue: 0, bht_due_today: 1, post_bht_upload: 2 };
    bhtReminders.sort((a, b) => {
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
        const sa = stageOrder[a.stage] ?? 9;
        const sb = stageOrder[b.stage] ?? 9;
        if (sa !== sb) return sa - sb;
        return String(a.bhtDueDate || '').localeCompare(String(b.bhtDueDate || ''));
    });
    bhtCompleted.sort((a, b) => {
        const cmp = String(b.tanggal_bht || '').localeCompare(String(a.tanggal_bht || ''));
        if (cmp !== 0) return cmp;
        return String(a.nomor_perkara || '').localeCompare(String(b.nomor_perkara || ''), 'id');
    });
    bhtUpcoming.sort((a, b) => String(a.bhtDueDate || '').localeCompare(String(b.bhtDueDate || '')));
    inzageReminders.sort((a, b) => {
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
        return Number(b.workdaysElapsed || 0) - Number(a.workdaysElapsed || 0);
    });
    detentionReminders.sort((a, b) => {
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
        const da = a.daysLeft == null ? -999 : a.daysLeft;
        const db = b.daysLeft == null ? -999 : b.daysLeft;
        return da - db;
    });
    minutasiReminders.sort((a, b) => {
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
        return Number(a.daysRemaining || 0) - Number(b.daysRemaining || 0);
    });
    appealReminders.sort((a, b) => {
        if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
        return String(a.eventDate || '').localeCompare(String(b.eventDate || ''));
    });

    return {
        today,
        monthStart,
        items,
        byCase,
        byRule,
        bhtReminders,
        bhtCompleted,
        bhtUpcoming,
        inzageReminders,
        inzageMonitoring,
        detentionReminders,
        minutasiReminders,
        appealReminders,
        summary: {
            totalFindings: items.length,
            totalCases: byCase.length,
            criticalCount,
            warningCount,
            actionableFindings,
            retrospectiveFindings,
            bhtReminderCount: bhtReminders.length,
            bhtCompletedCount: bhtCompleted.length,
            bhtUpcomingCount: bhtUpcoming.length,
            inzageCount: inzageReminders.length,
            inzageMonitoringCount: inzageMonitoring.length,
            activeAppealsCount: activeBandingRows.length + activeKasasiRows.length + activePkRows.length,
            detentionCount: detentionReminders.length,
            minutasiCount: minutasiReminders.length,
            appealReminderCount: appealReminders.length,
            byCategory: serializedCategoryStats
        }
    };
}

function summarizeAuditFindingShort(f = {}) {
    const label = String(f.ruleLabel || f.ruleId || 'Temuan').trim();
    const due = String(f.dueLabel || '').trim();
    return due ? `${label} (${due})` : label;
}

function summarizeBhtTaskShort(task = '') {
    const text = String(task || '').trim();
    if (/tanggal bht/i.test(text)) return 'Input BHT';
    if (/anonim/i.test(text)) return 'Anonimisasi';
    if (/putusan|e-doc/i.test(text)) return 'Upload Putusan';
    if (/arsip/i.test(text)) return 'Arsipkan';
    if (/minutasi/i.test(text)) return 'Minutasi';
    return text.length > 36 ? `${text.slice(0, 33)}…` : text;
}

function formatComprehensiveWhatsAppAlert({
    today,
    slotLabel = 'Audit Keseluruhan EIS',
    scope = 'audit_all',
    slotTime = '',
    auditEval,
    contacts = [],
    tagRoles = ['panitera', 'jurusita'],
    groupBy = 'staff',
    format = 'compact',
    dashboardUrl = '',
    omitHeader = false,
    omitFooter = false,
    criticalOnly = false,
    includeRetrospective = false,
    maxCases = 12
}) {
    const allCases = auditEval?.byCase || [];
    const targetCases = allCases
        .map(c => {
            const filteredFindings = (c.findings || []).filter(f => {
                if (!includeRetrospective && f.actionable === false) return false;
                if (criticalOnly && f.severity !== 'critical') return false;
                return true;
            });
            if (filteredFindings.length === 0) return null;
            return {
                ...c,
                findings: filteredFindings,
                highestSeverity: filteredFindings.some(f => f.severity === 'critical') ? 'critical' : 'warning'
            };
        })
        .filter(Boolean);

    const isCompact = format !== 'detailed';
    const headerTitle = resolveEscalationHeader({ scope, slotLabel, slotTime });
    const shortDate = formatShortIndoDate(today);

    if (targetCases.length === 0) {
        const cleanLines = [];
        if (!omitHeader) {
            cleanLines.push(headerTitle);
            cleanLines.push(`📅 ${shortDate} · ${slotLabel}`);
            cleanLines.push('');
        }
        cleanLines.push(`✅ Tidak ditemukan temuan ${criticalOnly ? 'kritis ' : ''}EIS yang perlu dilengkapi pada perkara aktif/bulan berjalan.`);
        if (!omitFooter && dashboardUrl) {
            cleanLines.push(`🔗 Detail: ${String(dashboardUrl).trim()}`);
        }
        return {
            text: cleanLines.join('\n'),
            mentions: [],
            findingCount: 0,
            caseCount: 0,
            taggedNames: [],
            untaggedNames: []
        };
    }

    const findContact = buildContactLookup(contacts);
    const mentions = new Set();
    const taggedNames = new Set();
    const untaggedNames = new Set();

    const displayed = targetCases.slice(0, maxCases);
    const totalFindings = targetCases.reduce((sum, c) => sum + c.findings.length, 0);
    const totalCritical = targetCases.reduce(
        (sum, c) => sum + c.findings.filter(f => f.severity === 'critical').length,
        0
    );

    const lines = [];
    if (!omitHeader) {
        lines.push(headerTitle);
        lines.push(`📅 ${shortDate} · ${slotLabel}`);
        lines.push(`📊 *${targetCases.length} perkara* · ${totalFindings} temuan (${totalCritical} kritis)`);
        lines.push('');
    }

    const compactAuditLine = shownFindings => {
        const shown = shownFindings.slice(0, 4).map(summarizeAuditFindingShort);
        const extra = shownFindings.length > 4 ? ` (+${shownFindings.length - 4})` : '';
        return `${shown.join(' · ')}${extra}`;
    };

    if (groupBy === 'staff') {
        const staffBuckets = new Map();
        const addToBucket = (bucketKey, headerText, caseItem, shownFindings) => {
            if (!staffBuckets.has(bucketKey)) {
                staffBuckets.set(bucketKey, { headerText, entries: [] });
            }
            staffBuckets.get(bucketKey).entries.push({ caseItem, shownFindings });
        };

        for (const caseItem of displayed) {
            const shownFindings = criticalOnly
                ? caseItem.findings.filter(f => f.severity === 'critical')
                : caseItem.findings;
            const rolesNeeded = new Set(shownFindings.map(f => f.role === 'jurusita' ? 'jurusita' : f.role === 'hakim' ? 'hakim' : 'panitera'));
            rolesNeeded.add('panitera');
            const recipients = resolveStaffRecipients(caseItem.staff || {}, rolesNeeded, tagRoles, findContact);

            for (const rec of recipients) {
                if (rec.jid) {
                    mentions.add(rec.jid);
                    taggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                } else {
                    untaggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                }
            }

            if (recipients.length === 0) {
                addToBucket('__unassigned__', '👤 Belum Ada Petugas Terdaftar', caseItem, shownFindings);
            } else {
                for (const rec of recipients) {
                    const header = rec.phone
                        ? `👤 @${rec.phone} (${rec.name} · ${rec.roleLabel})`
                        : `👤 ${rec.name} · ${rec.roleLabel} (WA belum diisi)`;
                    addToBucket(rec.key, header, caseItem, shownFindings);
                }
            }
        }

        for (const bucket of staffBuckets.values()) {
            lines.push(bucket.headerText);
            bucket.entries.forEach(({ caseItem, shownFindings }, index) => {
                const prefix = caseItem.highestSeverity === 'critical' ? '[KRITIS]' : '[PERINGATAN]';
                if (isCompact) {
                    lines.push(`  ${index + 1}. ${prefix} *${caseItem.nomor_perkara}*`);
                    lines.push(`     → ${compactAuditLine(shownFindings)}`);
                } else {
                    lines.push(`  ${index + 1}. ${prefix} *${caseItem.nomor_perkara}*`);
                    for (const f of shownFindings.slice(0, 4)) {
                        lines.push(`     • ${f.ruleLabel}: ${f.detail}`);
                    }
                    if (shownFindings.length > 4) {
                        lines.push(`     • (+${shownFindings.length - 4} temuan lainnya)`);
                    }
                }
            });
            lines.push('');
        }
    } else {
        displayed.forEach((caseItem, index) => {
            const prefix = caseItem.highestSeverity === 'critical' ? '[KRITIS]' : '[PERINGATAN]';
            const shownFindings = criticalOnly
                ? caseItem.findings.filter(f => f.severity === 'critical')
                : caseItem.findings;
            const rolesNeeded = new Set(shownFindings.map(f => f.role === 'jurusita' ? 'jurusita' : f.role === 'hakim' ? 'hakim' : 'panitera'));
            rolesNeeded.add('panitera');
            const recipients = resolveStaffRecipients(caseItem.staff || {}, rolesNeeded, tagRoles, findContact);
            for (const rec of recipients) {
                if (rec.jid) {
                    mentions.add(rec.jid);
                    taggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                } else {
                    untaggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                }
            }

            if (isCompact) {
                lines.push(`${index + 1}. ${prefix} *${caseItem.nomor_perkara}*`);
                lines.push(`   → ${compactAuditLine(shownFindings)}`);
                if (recipients.length > 0) {
                    lines.push(`   👤 ${recipients.map(r => r.displayToken).join(', ')}`);
                }
            } else {
                lines.push(`${index + 1}. ${prefix} *${caseItem.nomor_perkara}*`);
                for (const f of shownFindings.slice(0, 4)) {
                    lines.push(`   • ${f.ruleLabel}: ${f.detail}`);
                }
                if (shownFindings.length > 4) {
                    lines.push(`   • (+${shownFindings.length - 4} temuan lainnya)`);
                }
                if (recipients.length > 0) {
                    lines.push(`   Petugas: ${recipients.map(r => r.displayToken).join(', ')}`);
                }
            }
            lines.push('');
        });
    }

    if (!omitFooter) {
        if (targetCases.length > displayed.length) {
            lines.push(`…dan *${targetCases.length - displayed.length} perkara lainnya*.`);
        }
        lines.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));
    }

    return {
        text: lines.join('\n').trimEnd(),
        mentions: Array.from(mentions),
        findingCount: totalFindings,
        caseCount: targetCases.length,
        taggedNames: Array.from(taggedNames),
        untaggedNames: Array.from(untaggedNames)
    };
}

function formatBhtMorningWhatsAppAlert({
    today,
    slotLabel = 'Pengingat BHT & Unggah Pagi',
    scope = 'bht_morning',
    slotTime = '',
    auditEval,
    contacts = [],
    tagRoles = ['panitera', 'jurusita'],
    groupBy = 'staff',
    format = 'compact',
    dashboardUrl = '',
    omitHeader = false,
    omitFooter = false,
    maxCases = 15
}) {
    const reminders = auditEval?.bhtReminders || [];
    const inzageList = auditEval?.inzageReminders || [];
    const detentionList = auditEval?.detentionReminders || [];
    const minutasiList = auditEval?.minutasiReminders || [];
    const appealList = auditEval?.appealReminders || [];
    const upcoming = auditEval?.bhtUpcoming || [];
    const isCompact = format !== 'detailed';
    const headerTitle = resolveEscalationHeader({ scope, slotLabel, slotTime });
    const shortDate = formatShortIndoDate(today);

    const appendUpcomingWaiting = targetLines => {
        if (upcoming.length === 0) return;
        targetLines.push('');
        targetLines.push(`*Belum Waktunya BHT (${upcoming.length} perkara):*`);
        for (const u of upcoming.slice(0, 5)) {
            if (isCompact) {
                const minBadge = u.tanggal_minutasi ? 'Minutasi ✓' : 'Minutasi ✗';
                targetLines.push(
                    `• *${u.nomor_perkara}* · BHT ${formatShortIndoDate(u.bhtDueDate)} (H-${u.daysUntilBht}) · ${minBadge}`
                );
            } else {
                const minBadge = u.tanggal_minutasi ? 'Minutasi ✓' : 'Belum minutasi';
                targetLines.push(
                    `• *${u.nomor_perkara}* — _Belum Waktunya BHT_ (Putus ${u.tanggal_putusan}, jatuh tempo BHT *${u.bhtDueDate}* / ${u.daysUntilBht} hari lagi · ${minBadge})`
                );
            }
        }
        if (upcoming.length > 5) {
            targetLines.push(`• _(+${upcoming.length - 5} perkara lainnya di tab Audit EIS)_`);
        }
    };

    if (
        reminders.length === 0 &&
        inzageList.length === 0 &&
        detentionList.length === 0 &&
        minutasiList.length === 0 &&
        appealList.length === 0
    ) {
        const lines = [];
        if (!omitHeader) {
            lines.push(headerTitle);
            lines.push(`📅 ${shortDate} · ${slotLabel}`);
            lines.push('');
        }
        lines.push(`✅ Belum ada perkara yang jatuh tempo BHT, Inzage, Penahanan, Minutasi, atau Upaya Hukum.`);
        appendUpcomingWaiting(lines);
        if (!omitFooter && dashboardUrl) {
            lines.push(`🔗 Detail: ${String(dashboardUrl).trim()}`);
        }
        return {
            text: lines.join('\n').trimEnd(),
            mentions: [],
            findingCount: 0,
            caseCount: 0,
            taggedNames: [],
            untaggedNames: []
        };
    }

    const findContact = buildContactLookup(contacts);
    const mentions = new Set();
    const taggedNames = new Set();
    const untaggedNames = new Set();
    const displayed = reminders.slice(0, maxCases);
    const totalTasks =
        reminders.reduce((sum, r) => sum + (r.tasks?.length || 0), 0) +
        inzageList.length +
        detentionList.length +
        minutasiList.length +
        appealList.length;
    const distinctReminderCases = new Set([
        ...reminders.map(r => r.nomor_perkara),
        ...inzageList.map(i => i.nomor_perkara),
        ...detentionList.map(d => d.nomor_perkara),
        ...minutasiList.map(m => m.nomor_perkara),
        ...appealList.map(a => a.nomor_perkara)
    ]);

    const collectRecipientsText = (staff, roles = ['panitera', 'jurusita']) => {
        const recipients = resolveStaffRecipients(staff || {}, new Set(roles), tagRoles, findContact);
        for (const rec of recipients) {
            if (rec.jid) {
                mentions.add(rec.jid);
                taggedNames.add(`${rec.roleLabel}: ${rec.name}`);
            } else {
                untaggedNames.add(`${rec.roleLabel}: ${rec.name}`);
            }
        }
        return recipients.length > 0 ? ` · ${recipients.map(r => r.displayToken).join(', ')}` : '';
    };

    const stageTag = item => {
        if (item.stage === 'bht_due_today') return '[BHT HARI INI]';
        if (item.stage === 'bht_overdue') return `[BELUM BHT · LEWAT ${Math.abs(item.daysUntilBht || 0)}h]`;
        if (item.stage === 'post_bht_upload') {
            if (Number(item.daysSinceBht) > 3) return '[BHT DIINPUT · ARSIP LEWAT]';
            const bhtPart = item.tanggal_bht ? `BHT ${formatShortIndoDate(item.tanggal_bht)} ✓` : 'BHT DIINPUT ✓';
            return `[${bhtPart} · SISA ARSIP/UNGGAH]`;
        }
        return '[PASCA-BHT · BELUM UPLOAD/ARSIP]';
    };

    const lines = [];
    if (!omitHeader) {
        lines.push(headerTitle);
        lines.push(`📅 ${shortDate} · ${slotLabel}`);
        const inzPart = inzageList.length > 0 ? ` · *${inzageList.length} Inzage Upaya Hukum*` : '';
        lines.push(`📊 *${reminders.length} perkara* siap/lewat BHT${inzPart} (${totalTasks} tindak lanjut)`);
        lines.push('');
    }

    if (displayed.length > 0 && groupBy === 'staff') {
        const staffBuckets = new Map();
        const addToBucket = (bucketKey, headerText, item) => {
            if (!staffBuckets.has(bucketKey)) staffBuckets.set(bucketKey, { headerText, items: [] });
            staffBuckets.get(bucketKey).items.push(item);
        };

        for (const item of displayed) {
            const rolesNeeded = new Set(['panitera']);
            const recipients = resolveStaffRecipients(item.staff || {}, rolesNeeded, tagRoles, findContact);
            for (const rec of recipients) {
                if (rec.jid) {
                    mentions.add(rec.jid);
                    taggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                } else {
                    untaggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                }
            }
            if (recipients.length === 0) {
                addToBucket('__unassigned__', '👤 Belum Ada PP Terdaftar', item);
            } else {
                for (const rec of recipients) {
                    const header = rec.phone
                        ? `👤 @${rec.phone} (${rec.name} · ${rec.roleLabel})`
                        : `👤 ${rec.name} · ${rec.roleLabel} (WA belum diisi)`;
                    addToBucket(rec.key, header, item);
                }
            }
        }

        for (const bucket of staffBuckets.values()) {
            lines.push(bucket.headerText);
            bucket.items.forEach((item, idx) => {
                if (isCompact) {
                    const shortTasks = (item.tasks || []).map(summarizeBhtTaskShort).join(' · ') || 'Cek BHT';
                    lines.push(`  ${idx + 1}. ${stageTag(item)} *${item.nomor_perkara}*`);
                    lines.push(`     → ${shortTasks}`);
                } else {
                    lines.push(`  ${idx + 1}. ${stageTag(item)} *${item.nomor_perkara}* (Putus ${item.tanggal_putusan})`);
                    for (const task of item.tasks || []) {
                        lines.push(`     • ${task}`);
                    }
                }
            });
            lines.push('');
        }
    } else if (displayed.length > 0) {
        displayed.forEach((item, idx) => {
            const recipients = resolveStaffRecipients(item.staff || {}, new Set(['panitera']), tagRoles, findContact);
            for (const rec of recipients) {
                if (rec.jid) {
                    mentions.add(rec.jid);
                    taggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                } else {
                    untaggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                }
            }
            if (isCompact) {
                const shortTasks = (item.tasks || []).map(summarizeBhtTaskShort).join(' · ') || 'Cek BHT';
                lines.push(`${idx + 1}. ${stageTag(item)} *${item.nomor_perkara}*`);
                lines.push(`   → ${shortTasks}`);
                if (recipients.length > 0) {
                    lines.push(`   👤 ${recipients.map(r => r.displayToken).join(', ')}`);
                }
            } else {
                lines.push(`${idx + 1}. ${stageTag(item)} *${item.nomor_perkara}* (Putus ${item.tanggal_putusan})`);
                for (const task of item.tasks || []) {
                    lines.push(`   • ${task}`);
                }
                if (recipients.length > 0) {
                    lines.push(`   Petugas: ${recipients.map(r => r.displayToken).join(', ')}`);
                }
            }
            lines.push('');
        });
    }

    if (detentionList.length > 0) {
        lines.push(`🚨 *PENAHANAN KRITIS (${detentionList.length})*`);
        detentionList.slice(0, maxCases).forEach((item, idx) => {
            const staffTxt = collectRecipientsText(item.staff, ['panitera']);
            lines.push(`  ${idx + 1}. [${item.dueLabel}] *${item.nomor_perkara}*${staffTxt}`);
        });
        lines.push('');
    }

    if (inzageList.length > 0) {
        lines.push(`▸ *INZAGE UPAYA HUKUM (BATAS 7 HARI KERJA · ${inzageList.length})*`);
        inzageList.slice(0, maxCases).forEach((item, idx) => {
            const staffTxt = collectRecipientsText(item.staff, ['panitera', 'jurusita']);
            const lvl = item.appealLevel || 'Banding';
            const tag =
                item.stage === 'inzage_overdue'
                    ? `[${lvl} · LEWAT INZAGE ${item.workdaysElapsed}/7hk]`
                    : `[${lvl} · INZAGE HARI KE-${item.workdaysElapsed}/7hk]`;
            const duePart = item.dueCountdownLabel ? ` (${item.dueCountdownLabel})` : '';
            lines.push(`  ${idx + 1}. ${tag} *${item.nomor_perkara}*${duePart}${staffTxt}`);
        });
        lines.push('');
    }

    const inzMon = auditEval?.inzageMonitoring || [];
    if (inzMon.length > 0) {
        lines.push(`*Pemantauan Inzage (${inzMon.length} perkara):*`);
        for (const m of inzMon.slice(0, 4)) {
            lines.push(`• *${m.nomor_perkara}* (${m.appealLevel || 'Banding'}) · ${m.statusText}`);
        }
        lines.push('');
    }

    if (minutasiList.length > 0) {
        lines.push(`▸ *MINUTASI TENGGAT (${minutasiList.length})*`);
        minutasiList.slice(0, maxCases).forEach((item, idx) => {
            const staffTxt = collectRecipientsText(item.staff, ['panitera']);
            lines.push(`  ${idx + 1}. [${item.dueLabel}] *${item.nomor_perkara}*${staffTxt}`);
        });
        lines.push('');
    }

    if (appealList.length > 0) {
        lines.push(`▸ *UPAYA HUKUM & DELEGASI (${appealList.length})*`);
        appealList.slice(0, maxCases).forEach((item, idx) => {
            const roles = item.kind === 'delegasi' ? ['jurusita', 'panitera'] : ['panitera', 'jurusita'];
            const staffTxt = collectRecipientsText(item.staff, roles);
            lines.push(`  ${idx + 1}. [${item.typeLabel} · ${item.dueLabel}] *${item.nomor_perkara}*${staffTxt}`);
        });
        lines.push('');
    }

    appendUpcomingWaiting(lines);
    const bhtDoneList = Array.isArray(auditEval?.bhtCompleted) ? auditEval.bhtCompleted : [];
    if (bhtDoneList.length > 0 && scope === 'bht_morning') {
        lines.push(`✅ *BHT Sudah Diinput / Tuntas (${bhtDoneList.length}):*`);
        for (const d of bhtDoneList.slice(0, 6)) {
            const arsipPart = d.tanggal_masuk_arsip
                ? ` · Arsip ${formatShortIndoDate(d.tanggal_masuk_arsip)}`
                : (d.hasArsip ? ' · Sudah Arsip' : '');
            lines.push(`• *${d.nomor_perkara}* · BHT ${formatShortIndoDate(d.tanggal_bht)}${arsipPart} ✓`);
        }
        if (bhtDoneList.length > 6) {
            lines.push(`  _(+${bhtDoneList.length - 6} lainnya di dashboard)_`);
        }
        lines.push('');
    }
    if (!omitFooter) {
        if (reminders.length > displayed.length) {
            lines.push(`…dan *${reminders.length - displayed.length} perkara BHT lainnya*.`);
        }
        lines.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));
    }

    return {
        text: lines.join('\n').trimEnd(),
        mentions: Array.from(mentions),
        findingCount: totalTasks,
        caseCount: distinctReminderCases.size,
        taggedNames: Array.from(taggedNames),
        untaggedNames: Array.from(untaggedNames)
    };
}

function staffMatchesContacts(staff = {}, contactsMatched = []) {
    if (!Array.isArray(contactsMatched) || contactsMatched.length === 0) return false;
    for (const contact of contactsMatched) {
        const role = contact.role;
        const list = Array.isArray(staff[role]) ? staff[role] : [];
        const contactNip = contact.sipp_nip ? String(contact.sipp_nip).trim() : null;
        const contactNorm = normalizeName(contact.sipp_name);
        const contactStripped = stripAcademicTitles(contact.sipp_name);

        for (const person of list) {
            const name =
                person.panitera_nama ||
                person.jurusita_nama ||
                person.hakim_nama ||
                person.nama ||
                person.name ||
                '';
            const nip =
                person.panitera_nip ||
                person.jurusita_nip ||
                person.hakim_nip ||
                person.nip ||
                null;
            if (contactNip && nip && String(nip).trim() === contactNip) return true;
            if (!name) continue;
            const norm = normalizeName(name);
            const stripped = stripAcademicTitles(name);
            if ((contactNorm && norm === contactNorm) || (contactStripped && stripped === contactStripped)) {
                return true;
            }
        }
    }
    return false;
}

function formatPersonalWhatsAppAlert({
    contactsMatched = [],
    senderPhone = null,
    today,
    evaluatedHearings = [],
    auditEval = null,
    format = 'compact',
    dashboardUrl = ''
}) {
    const primary = contactsMatched[0] || {};
    const phone = normalizePhone(senderPhone || primary.phone);
    const jid = phone ? toWhatsAppJid(phone) : null;
    const mentions = jid ? [jid] : [];
    const personLabel = phone
        ? `@${phone} (${primary.sipp_name || phone})`
        : primary.sipp_name || 'Petugas';
    const isCompact = format !== 'detailed';

    const myHearings = (evaluatedHearings || []).filter(
        h => !h.upcoming && Array.isArray(h.findings) && h.findings.length > 0 && staffMatchesContacts(h.staff, contactsMatched)
    );
    const myBht = (auditEval?.bhtReminders || []).filter(r => staffMatchesContacts(r.staff, contactsMatched));
    const myBhtDoneToday = (auditEval?.bhtCompleted || []).filter(
        d =>
            d &&
            staffMatchesContacts(d.staff, contactsMatched) &&
            (String(d.tanggal_bht || '').slice(0, 10) === today || String(d.bhtDueDate || '').slice(0, 10) === today)
    );
    const myInzage = (auditEval?.inzageReminders || []).filter(r => staffMatchesContacts(r.staff, contactsMatched));
    const myDetentions = (auditEval?.detentionReminders || []).filter(d => staffMatchesContacts(d.staff, contactsMatched));
    const myMinutasi = (auditEval?.minutasiReminders || []).filter(m => staffMatchesContacts(m.staff, contactsMatched));
    const myAppeals = (auditEval?.appealReminders || []).filter(a => staffMatchesContacts(a.staff, contactsMatched));
    const myBhtWaiting = (auditEval?.bhtUpcoming || []).filter(u => staffMatchesContacts(u.staff, contactsMatched));
    const myAuditCases = (auditEval?.byCase || [])
        .map(c => {
            if (!staffMatchesContacts(c.staff, contactsMatched)) return null;
            const actionable = (c.findings || []).filter(f => f.actionable !== false);
            if (actionable.length === 0) return null;
            return { ...c, findings: actionable };
        })
        .filter(Boolean);

    const hearingFindings = myHearings.reduce((s, h) => s + h.findings.length, 0);
    const bhtTasks = myBht.reduce((s, r) => s + (r.tasks?.length || 0), 0);
    const auditFindings = myAuditCases.reduce((s, c) => s + c.findings.length, 0);
    const totalFindings =
        hearingFindings +
        bhtTasks +
        myInzage.length +
        myDetentions.length +
        myMinutasi.length +
        myAppeals.length +
        auditFindings;

    const distinctCases = new Set([
        ...myHearings.map(h => h.nomor_perkara),
        ...myBht.map(b => b.nomor_perkara),
        ...myInzage.map(i => i.nomor_perkara),
        ...myDetentions.map(d => d.nomor_perkara),
        ...myMinutasi.map(m => m.nomor_perkara),
        ...myAppeals.map(a => a.nomor_perkara),
        ...myAuditCases.map(c => c.nomor_perkara)
    ]);

    const shortDate = formatShortIndoDate(today);
    if (totalFindings === 0) {
        const lines = [
            `✅ *SI CEPU · CEK PERSONAL*`,
            `👤 ${personLabel} · ${shortDate}`,
            ``,
            `Seluruh perkara tanggungan Anda hari ini (sidang, BHT, Inzage, Penahanan, & audit aktif) sudah tuntas (0 temuan).`
        ];
        if (myBhtDoneToday.length > 0) {
            lines.push('');
            lines.push(`*BHT Tuntas Hari Ini (${myBhtDoneToday.length}):*`);
            for (const d of myBhtDoneToday.slice(0, 4)) {
                lines.push(`• *${d.nomor_perkara}* · BHT ${formatShortIndoDate(d.tanggal_bht)}${d.hasArsip ? ' · Arsip ✓' : ' ✓'}`);
            }
        }
        if (myBhtWaiting.length > 0) {
            lines.push('');
            lines.push(`*Belum Waktunya BHT (${myBhtWaiting.length}):*`);
            for (const u of myBhtWaiting.slice(0, 4)) {
                lines.push(`• *${u.nomor_perkara}* · BHT ${formatShortIndoDate(u.bhtDueDate)} (H-${u.daysUntilBht})`);
            }
        }
        return {
            text: lines.join('\n'),
            mentions,
            findingCount: 0,
            caseCount: 0,
            staffName: primary.sipp_name || '',
            myHearings,
            myBht,
            myInzage,
            myDetentions,
            myMinutasi,
            myAppeals,
            myBhtWaiting,
            myAuditCases
        };
    }

    const lines = [
        `📌 *SI CEPU · CEK PERSONAL*`,
        `👤 ${personLabel} · ${shortDate}`,
        `📊 *${distinctCases.size} perkara* · ${totalFindings} poin tindak lanjut`,
        ``
    ];

    if (myHearings.length > 0) {
        lines.push(`▸ *SIDANG HARI INI (${myHearings.length})*`);
        myHearings.forEach((h, idx) => {
            const tags = Array.from(new Set(h.findings.map(summarizeFindingShort))).join(' · ');
            const timeLabel = h.jam_sidang_short ? ` (${h.jam_sidang_short})` : '';
            lines.push(`  ${idx + 1}. *${h.nomor_perkara}*${timeLabel} → ${tags}`);
        });
        lines.push('');
    }

    if (myBht.length > 0) {
        lines.push(`▸ *BHT & UNGGAH (${myBht.length})*`);
        const bhtTodayItems = myBht.filter(b => b.stage === 'bht_due_today' || b.bhtDueDate === today || b.arsipDueDate === today);
        const bhtOtherItems = myBht.filter(b => !bhtTodayItems.includes(b));
        const renderBhtItem = (b, idx) => {
            let stage = '[PASCA-BHT]';
            if (b.stage === 'bht_due_today') stage = '[BHT HARI INI]';
            else if (b.stage === 'bht_overdue') stage = `[BELUM BHT · LEWAT ${Math.abs(b.daysUntilBht || 0)}h]`;
            else if (b.stage === 'post_bht_upload') {
                stage = Number(b.daysSinceBht) > 3
                    ? '[BHT DIINPUT · ARSIP LEWAT]'
                    : (b.tanggal_bht ? `[BHT ${formatShortIndoDate(b.tanggal_bht)} ✓ · Sisa Tugas]` : '[BHT DIINPUT · Sisa Tugas]');
            }
            const shortTasks = (b.tasks || []).map(summarizeBhtTaskShort).join(' · ') || 'Cek BHT';
            lines.push(`  ${idx + 1}. ${stage} *${b.nomor_perkara}* → ${shortTasks}`);
        };
        if (bhtTodayItems.length > 0 && bhtOtherItems.length > 0) {
            lines.push(`  _Tenggat Hari Ini:_`);
            bhtTodayItems.forEach(renderBhtItem);
            lines.push(`  _Lewat / Sisa Tugas:_`);
            bhtOtherItems.forEach(renderBhtItem);
        } else {
            myBht.forEach(renderBhtItem);
        }
        lines.push('');
    }
    if (myBhtDoneToday.length > 0) {
        lines.push(`✅ *BHT Selesai Hari Ini (${myBhtDoneToday.length}):*`);
        for (const d of myBhtDoneToday.slice(0, 4)) {
            lines.push(`• *${d.nomor_perkara}* · BHT ${formatShortIndoDate(d.tanggal_bht)}${d.hasArsip ? ' · Arsip ✓' : ' ✓'}`);
        }
        lines.push('');
    }

    if (myInzage.length > 0) {
        lines.push(`▸ *INZAGE UPAYA HUKUM (${myInzage.length})*`);
        myInzage.forEach((z, idx) => {
            const lvl = z.appealLevel || 'Banding';
            const st = z.stage === 'inzage_overdue' ? `[${lvl} · LEWAT ${z.workdaysElapsed}/7hk]` : `[${lvl} · HARI KE-${z.workdaysElapsed}/7hk]`;
            lines.push(`  ${idx + 1}. ${st} *${z.nomor_perkara}* → Pemberitahuan Inzage`);
        });
        lines.push('');
    }

    if (myDetentions.length > 0) {
        lines.push(`🚨 *PENAHANAN KRITIS (${myDetentions.length})*`);
        myDetentions.forEach((d, idx) => {
            lines.push(`  ${idx + 1}. [${d.dueLabel}] *${d.nomor_perkara}*`);
        });
        lines.push('');
    }

    if (myMinutasi.length > 0) {
        lines.push(`▸ *MINUTASI TENGGAT (${myMinutasi.length})*`);
        myMinutasi.forEach((m, idx) => {
            lines.push(`  ${idx + 1}. [${m.dueLabel}] *${m.nomor_perkara}*`);
        });
        lines.push('');
    }

    if (myAppeals.length > 0) {
        lines.push(`▸ *UPAYA HUKUM & DELEGASI (${myAppeals.length})*`);
        myAppeals.forEach((a, idx) => {
            lines.push(`  ${idx + 1}. [${a.typeLabel} · ${a.dueLabel}] *${a.nomor_perkara}*`);
        });
        lines.push('');
    }

    if (myAuditCases.length > 0) {
        lines.push(`▸ *AUDIT EIS AKTIF (${myAuditCases.length})*`);
        myAuditCases.slice(0, 8).forEach((c, idx) => {
            const shown = c.findings.slice(0, 3).map(summarizeAuditFindingShort).join(' · ');
            const extra = c.findings.length > 3 ? ` (+${c.findings.length - 3})` : '';
            lines.push(`  ${idx + 1}. *${c.nomor_perkara}* → ${shown}${extra}`);
        });
        if (myAuditCases.length > 8) {
            lines.push(`  _(+${myAuditCases.length - 8} perkara lainnya di dashboard)_`);
        }
        lines.push('');
    }

    if (myBhtWaiting.length > 0) {
        lines.push(`*Belum Waktunya BHT (${myBhtWaiting.length}):*`);
        for (const u of myBhtWaiting.slice(0, 3)) {
            lines.push(`• *${u.nomor_perkara}* · BHT ${formatShortIndoDate(u.bhtDueDate)} (H-${u.daysUntilBht})`);
        }
        lines.push('');
    }

    lines.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));
    return {
        text: lines.join('\n').trimEnd(),
        mentions,
        findingCount: totalFindings,
        caseCount: distinctCases.size,
        staffName: primary.sipp_name || '',
        myHearings,
        myBht,
        myInzage,
        myDetentions,
        myMinutasi,
        myAppeals,
        myBhtWaiting,
        myAuditCases
    };
}

function computeStaffComplianceStats(rawAudit, evaluatedAudit, contacts = []) {
    const groups = rawAudit?.groups || {};
    const staffMap = rawAudit?.staff_by_perkara || {};
    const findContact = buildContactLookup(contacts);

    // Collect distinct active/current-month cases across hearings, overdue hearings, post-decision, appeals, detentions, and delegations.
    const allCaseEntries = new Map();
    const collect = (rows, directStaffExtractor = null) => {
        for (const row of rows || []) {
            if (row.perkara_id != null) {
                const pid = String(row.perkara_id);
                if (!allCaseEntries.has(pid)) allCaseEntries.set(pid, null);
                if (directStaffExtractor && !allCaseEntries.get(pid)) {
                    allCaseEntries.set(pid, directStaffExtractor(row));
                }
            }
        }
    };
    collect(groups.monthly_hearings);
    collect(groups.overdue_hearings);
    collect(groups.post_decision);
    collect(groups.registration_cases);
    collect(groups.monthly_charges);
    collect(groups.first_hearing_docs_month);
    collect(groups.early_appointments);
    collect(groups.active_detentions);
    collect(groups.appeal_detentions);
    collect(groups.appeals_banding, r => r.panitera_pembuat_akta_banding ? { panitera: [{ panitera_nama: r.panitera_pembuat_akta_banding }], jurusita: [] } : null);
    collect(groups.appeals_kasasi);
    collect(groups.appeals_pk, r => r.pp_nama_pk ? { panitera: [{ panitera_nama: r.pp_nama_pk }], jurusita: [] } : null);
    collect(groups.delegations, r => r.jurusita_nama ? { panitera: [], jurusita: [{ jurusita_nama: r.jurusita_nama, jurusita_id: r.jurusita_id || null }] } : null);
    collect(groups.civil_executions, r => r.jurusita_nama ? { panitera: [], jurusita: [{ jurusita_nama: r.jurusita_nama, jurusita_id: r.jurusita_id || null }] } : null);

    const findingsByCaseId = new Map();
    for (const c of evaluatedAudit?.byCase || []) {
        if (c.perkara_id != null) findingsByCaseId.set(String(c.perkara_id), c);
    }

    const staffStats = new Map();
    for (const [pid, directStaff] of allCaseEntries.entries()) {
        const mapped = staffMap[pid] || {};
        const staff = {
            panitera: Array.isArray(mapped.panitera) && mapped.panitera.length > 0 ? mapped.panitera : (directStaff?.panitera || []),
            jurusita: Array.isArray(mapped.jurusita) && mapped.jurusita.length > 0 ? mapped.jurusita : (directStaff?.jurusita || [])
        };
        const caseFindings = findingsByCaseId.get(pid);
        const actionableList = caseFindings
            ? caseFindings.findings.filter(f => f.actionable !== false)
            : [];
        const hasFindings = actionableList.length > 0;
        const criticalInCase = actionableList.filter(f => f.severity === 'critical').length;
        const activeInCase = actionableList.length;
        const late24hInCase = caseFindings
            ? caseFindings.findings.filter(f => f.actionable === false).length
            : 0;

        for (const role of ['panitera', 'jurusita']) {
            const list = Array.isArray(staff[role]) ? staff[role] : [];
            const seenForCase = new Set();
            for (const person of list) {
                const name = person.panitera_nama || person.jurusita_nama || person.name || '';
                const nip = person.panitera_nip || person.jurusita_nip || person.nip || null;
                if (!name) continue;
                const personKey = `${role}:${nip || normalizeName(name)}`;
                if (seenForCase.has(personKey)) continue;
                seenForCase.add(personKey);

                if (!staffStats.has(personKey)) {
                    const contact = findContact(role, name, nip);
                    staffStats.set(personKey, {
                        key: personKey,
                        role,
                        name,
                        nip,
                        tagReady: Boolean(contact?.phone),
                        totalCases: 0,
                        cleanCases: 0,
                        casesWithFindings: 0,
                        activeFindings: 0,
                        criticalFindings: 0,
                        late24hFindings: 0
                    });
                }
                const entry = staffStats.get(personKey);
                entry.totalCases += 1;
                entry.late24hFindings += late24hInCase;
                if (hasFindings) {
                    entry.casesWithFindings += 1;
                    entry.activeFindings += activeInCase;
                    entry.criticalFindings += criticalInCase;
                } else {
                    entry.cleanCases += 1;
                }
            }
        }
    }

    return Array.from(staffStats.values())
        .map(entry => ({
            ...entry,
            complianceRate: entry.totalCases > 0 ? Math.round((entry.cleanCases / entry.totalCases) * 100) : 100
        }))
        .sort((a, b) => {
            if (b.complianceRate !== a.complianceRate) return b.complianceRate - a.complianceRate;
            if (b.totalCases !== a.totalCases) return b.totalCases - a.totalCases;
            return a.name.localeCompare(b.name, 'id');
        });
}

module.exports = {
    AUDIT_CATEGORIES,
    AUDIT_RULE_META,
    DEFAULT_AUDIT_RULES,
    calendarDaysBetween,
    workdaysBetween,
    addMonthsIso,
    computeBhtSchedule,
    evaluateComprehensiveAudit,
    formatComprehensiveWhatsAppAlert,
    formatBhtMorningWhatsAppAlert,
    formatPersonalWhatsAppAlert,
    computeStaffComplianceStats
};
