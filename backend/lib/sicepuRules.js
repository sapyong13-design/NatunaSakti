const { classifyAgenda } = require('./sicepuAgenda');

const JAKARTA_TZ = 'Asia/Jakarta';

const RULE_META = [
    {
        id: 'adjournment',
        label: 'Penundaan / Jadwal Berikutnya',
        shortLabel: 'Jadwal tunda',
        defaultRole: 'panitera',
        description: 'Perkara non-putusan wajib punya jadwal sidang berikutnya (aturan 1×24 jam).'
    },
    {
        id: 'bas',
        label: 'Dokumen Elektronik BAS (PDF)',
        shortLabel: 'E-Doc BAS',
        defaultRole: 'panitera',
        description: 'Berita Acara Sidang wajib diunggah dalam format .pdf.'
    },
    {
        id: 'witness',
        label: 'Pencatatan Saksi (7 Kolom SIPP)',
        shortLabel: 'Saksi',
        defaultRole: 'panitera',
        description: 'Data saksi pada perkara_pihak5 (nama, jenis saksi, urutan, pihak pengaju, jenis pihak, relasi pihak, dan alamat).'
    },
    {
        id: 'witness_qa',
        label: 'Catatan Tanya-Jawab Saksi (Opsional)',
        shortLabel: 'Tanya-Jawab Saksi',
        defaultRole: 'panitera',
        description: 'Opsional: periksa isian Pertanyaan–Jawaban di tabel perkara_keterangan_saksi (matikan jika tanya-jawab dicatat di BAS).'
    },
    {
        id: 'charge',
        label: 'Input & E-Doc Tuntutan',
        shortLabel: 'Tuntutan',
        defaultRole: 'panitera',
        description: 'Agenda tuntutan pidana/perikanan wajib input tanggal dan e-doc (.pdf/.rtf/.doc/.docx).'
    },
    {
        id: 'decision',
        label: 'Putusan Akhir & E-Doc Putusan',
        shortLabel: 'Putusan',
        defaultRole: 'panitera',
        description: 'Agenda putusan/penetapan wajib input putusan, e-doc (.pdf/.rtf/.doc/.docx), dan anonimisasi bila wajib.'
    },
    {
        id: 'first_hearing_docs',
        label: 'Relaas & Court Calendar Sidang I',
        shortLabel: 'Sidang I',
        defaultRole: 'jurusita',
        description: 'Sidang pertama memeriksa unggahan relaas panggilan dan court calendar.'
    },
    {
        id: 'hearing_visibility',
        label: 'Sifat Sidang (Terbuka / Tertutup)',
        shortLabel: 'Sifat Sidang',
        defaultRole: 'panitera',
        description: 'Pemeriksaan perkara anak/perceraian/kesusilaan/kekerasan seksual wajib Tertutup, perkara KDRT non-seksual mengikuti ketetapan Majelis (Terbuka/Tertutup), perkara umum wajib Terbuka, dan sidang terakhir/putusan akhir wajib Terbuka untuk Umum.'
    },
    {
        id: 'anonymization',
        label: 'Kesesuaian Anonimisasi (SK KMA 2-144)',
        shortLabel: 'Anonimisasi',
        defaultRole: 'panitera',
        description: 'Memeriksa flag pihak_dipublikasikan (dua arah), file anonimisasi tidak kembar dengan putusan asli, serta bebas kebocoran nama pihak.'
    }
];

const DEFAULT_RULES = {
    adjournment: true,
    bas: true,
    witness: true,
    witness_qa: false,
    charge: true,
    decision: true,
    first_hearing_docs: true,
    hearing_visibility: true,
    anonymization: true
};

const DEFAULT_SLOTS = [
    { id: 'slot-0800-bht', time: '08:00', label: 'Pengingat Pagi (Sidang, BHT & Inzage)', scope: 'sidang_and_bht', enabled: true },
    { id: 'slot-1500-sore', time: '15:00', label: 'Pengingat Sore (Jika Belum Tuntas)', scope: 'sidang_and_bht', enabled: true }
];

const DEFAULT_CONFIG = {
    enabled: true,
    auto_send_enabled: false,
    sync_interval_minutes: 10,
    sync_full_cache: true,
    work_start_hour: '07:30',
    work_end_hour: '17:00',
    only_after_hearing_time: false,
    hearing_grace_minutes: 30,
    send_clean_summary: false,
    group_jid: '',
    group_name: '',
    tag_roles: ['panitera', 'jurusita'],
    wa_group_by: 'staff',
    wa_format: 'image',
    alarm_deadline_scope: 'due_today_only',
    catchup_window_minutes: 30,
    dashboard_url: '',
    notify_all_clear: true,
    include_prev_summary_in_morning: false,
    bot_commands_enabled: true,
    dm_escalation_enabled: false,
    smart_quote_bump_morning: false,
    auto_replace_old_alert: false,
    single_image_summary: false,
    quiet_verify_reaction: false,
    dm_registered_only: true,
    paused_until_date: '',
    pause_reason: '',
    wa_offline_webhook_url: '',
    wa_offline_alert_minutes: 10,
    weekly_recap_positive_metrics_enabled: true,
    custom_holidays: [],
    admin_it_phone: '',
    rules: { ...DEFAULT_RULES },
    slots: DEFAULT_SLOTS.map(slot => ({ ...slot }))
};

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: JAKARTA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: JAKARTA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
});

const indoDateFormatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
});

const shortIndoDateFormatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
});

function todayJakarta(now = new Date()) {
    return dateFormatter.format(now);
}

function currentTimeJakarta(now = new Date()) {
    const formatted = timeFormatter.format(now);
    return formatted.startsWith('24:') ? `00:${formatted.slice(3)}` : formatted;
}

function addMinutesToHHMM(hhmm, minutes = 0) {
    const parsed = parseTimeHHMM(hhmm);
    if (!parsed) return null;
    const [h, m] = parsed.split(':').map(Number);
    const total = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + Number(minutes || 0)));
    const hh = String(Math.floor(total / 60)).padStart(2, '0');
    const mm = String(total % 60).padStart(2, '0');
    return `${hh}:${mm}`;
}

function formatIndoDate(isoDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return String(isoDate || '');
    return indoDateFormatter.format(new Date(`${isoDate}T00:00:00Z`));
}

function formatShortIndoDate(isoDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return String(isoDate || '');
    return shortIndoDateFormatter.format(new Date(`${isoDate}T00:00:00Z`));
}

const RULE_SHORT_LABELS = Object.fromEntries(RULE_META.map(r => [r.id, r.shortLabel || r.label]));

function summarizeFindingShort(finding = {}) {
    const ruleId = finding.ruleId || '';
    const msg = String(finding.message || '');
    if (ruleId === 'adjournment') return 'Tunda';
    if (ruleId === 'bas') {
        if (/sebelum tanggal sidang/i.test(msg)) return 'BAS (unggah ulang)';
        if (/berformat/i.test(msg)) return 'BAS (wajib PDF)';
        return 'BAS PDF';
    }
    if (ruleId === 'witness') {
        if (/kolom perkara_pihak5/i.test(msg)) return 'Saksi (lengkapi kolom)';
        return 'Data Saksi';
    }
    if (ruleId === 'witness_qa') return 'Tanya-Jawab Saksi';
    if (ruleId === 'charge') {
        if (/tanggal tuntutan/i.test(msg)) return 'Tgl Tuntutan';
        if (/berformat/i.test(msg)) return 'Tuntutan (format)';
        return 'E-Doc Tuntutan';
    }
    if (ruleId === 'decision') {
        if (/putusan akhir belum diinput/i.test(msg)) return 'Input Putusan';
        if (/anonim/i.test(msg)) return 'Anonimisasi';
        if (/berformat/i.test(msg)) return 'Putusan (format)';
        return 'E-Doc Putusan';
    }
    if (ruleId === 'first_hearing_docs') {
        if (/relaas/i.test(msg)) return 'Relaas Sidang I';
        return 'Court Calendar';
    }
    if (ruleId === 'hearing_visibility') {
        if (/belum diisi/i.test(msg)) return 'Sifat Sidang (kosong)';
        if (/putusan|terakhir/i.test(msg)) return 'Sidang Terakhir Wajib Terbuka';
        if (/wajib tertutup/i.test(msg)) return 'Sidang Wajib Tertutup';
        return 'Sidang Wajib Terbuka';
    }
    if (ruleId === 'anonymization') {
        if (/flag publikasi.*kosong/i.test(msg)) return 'Flag Disamarkan Kosong (Edit Data Umum → Simpan)';
        if (/flag publikasi|wajib anonimisasi.*T/i.test(msg)) return 'Flag Disamarkan (= T)';
        if (/bukan kategori.*bertanda/i.test(msg)) return 'Cek Flag Disamarkan (T)';
        if (/sama dengan e-doc putusan asli/i.test(msg)) return 'Anonim Kembar dgn Asli!';
        if (/identik dengan amar putusan asli|belum disamarkan/i.test(msg)) return 'Teks Anonim Belum Diedit!';
        if (/nama pihak/i.test(msg)) return 'Nama Bocor di Anonim!';
        if (/berformat/i.test(msg)) return 'Anonim (format)';
        return 'Anonimisasi';
    }
    return RULE_SHORT_LABELS[ruleId] || ruleId || 'Temuan';
}

function resolveEscalationHeader({ scope = 'today', slotLabel = '', slotTime = '' } = {}) {
    if (scope === 'morning_schedule') return '🗓️ *SI CEPU · JADWAL SIDANG PAGI*';
    if (scope === 'bht_morning') return '🌅 *SI CEPU · BHT PAGI*';
    if (scope === 'inzage') return '⚖️ *SI CEPU · INZAGE UPAYA HUKUM*';
    if (scope === 'prev_workday') return '🚨 *SI CEPU · ESKALASI H+1*';
    if (scope === 'sidang_and_bht') {
        const hhmm = parseTimeHHMM(slotTime) || '';
        if ((hhmm && hhmm < '12:00') || /pagi/i.test(String(slotLabel || ''))) {
            return '🌅 *SI CEPU · Pagi*';
        }
        return '⏰ *SI CEPU · Sore*';
    }
    if (scope === 'weekly_recap') return '📈 *SI CEPU · REKAP MINGGUAN*';
    if (scope === 'critical_only') return '🚨 *SI CEPU · KRITIS PIMPINAN*';
    if (scope === 'tomorrow') return '📆 *SI CEPU · BESOK*';
    if (scope === 'bas_only') return '📄 *SI CEPU · BELUM BAS*';
    if (scope === 'putusan_only') return '⚖️ *SI CEPU · PUTUSAN & ANONIM*';
    if (scope === 'audit_all') return '📋 *SI CEPU · AUDIT EIS*';
    if (scope === 'combined') return '📋 *SI CEPU · SIDANG & AUDIT*';
    const hhmm = parseTimeHHMM(slotTime) || '';
    if (hhmm >= '15:45' || /final|pulang/i.test(String(slotLabel || ''))) {
        return '⏰ *SI CEPU · FINAL SORE*';
    }
    return '📌 *SI CEPU · CEK SIDANG*';
}

function formatDashboardFooter({ dashboardUrl = '', compact = true } = {}) {
    const lines = [];
    const cleanUrl = String(dashboardUrl || '').trim();
    if (cleanUrl) {
        lines.push(`🔗 Detail: ${cleanUrl}`);
    }
    lines.push(
        compact
            ? `_Auto-sinkron SIPP tiap 10 mnt · alarm berhenti saat lengkap._`
            : `Mohon segera dilengkapi di SIPP. NatunaSakti menyinkronkan data tiap 10 menit dan alarm berhenti otomatis setelah seluruh entri lengkap.`
    );
    return lines.join('\n');
}

function shiftIsoDate(isoDate, deltaDays) {
    const dt = new Date(`${isoDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + deltaDays);
    return dt.toISOString().slice(0, 10);
}

function isWorkday(isoDate, isHolidayFn = () => false) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return false;
    const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
    if (day === 0 || day === 6) return false;
    return !isHolidayFn(isoDate);
}

function previousWorkday(isoDate, isHolidayFn = () => false) {
    let cursor = shiftIsoDate(isoDate, -1);
    for (let i = 0; i < 30; i += 1) {
        if (isWorkday(cursor, isHolidayFn)) return cursor;
        cursor = shiftIsoDate(cursor, -1);
    }
    return shiftIsoDate(isoDate, -1);
}

function addWorkdaysIso(isoDate, workdays = 0, isHolidayFn = () => false) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return null;
    const count = Math.max(0, Number(workdays) || 0);
    let cursor = String(isoDate);
    let added = 0;
    for (let i = 0; i < count * 5 + 30 && added < count; i += 1) {
        cursor = shiftIsoDate(cursor, 1);
        if (isWorkday(cursor, isHolidayFn)) {
            added += 1;
        }
    }
    return cursor;
}

function normalizePhone(raw) {
    if (raw == null) return null;
    const digits = String(raw).replace(/[^\d+]/g, '').replace(/^\+/, '');
    if (!digits) return null;
    let normalized = digits;
    if (normalized.startsWith('08')) {
        normalized = `62${normalized.slice(1)}`;
    } else if (normalized.startsWith('8')) {
        normalized = `62${normalized}`;
    }
    if (!/^628\d{7,12}$/.test(normalized)) return null;
    return normalized;
}

function toWhatsAppJid(phone) {
    const normalized = normalizePhone(phone);
    return normalized ? `${normalized}@s.whatsapp.net` : null;
}

function normalizeName(name) {
    return String(name || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function stripAcademicTitles(name) {
    let cleaned = normalizeName(name);
    if (!cleaned) return '';
    // Strip chained comma-separated Indonesian academic/diploma suffixes (e.g. ", A.Md., A.B., S.H., M.H.").
    let prev = '';
    while (cleaned !== prev) {
        prev = cleaned;
        cleaned = cleaned.replace(
            /,?\s*\b(?:s\.?h\.?i?|m\.?h\.?i?|s\.?kom\.?|m\.?kom\.?|s\.?e\.?|m\.?m\.?|s\.?sos\.?|m\.?si\.?|m\.?kn\.?|c\.?m\.?c\.?|a\.?md\.?(?:\s*[a-z]{1,4}\.?)?|a\.?b\.?|s\.?i\.?p\.?|s\.?psi\.?|s\.?ap\.?|s\.?ag\.?|m\.?ag\.?|s\.?pd\.?|m\.?pd\.?|s\.?t\.?|m\.?t\.?|s\.?h\.?|m\.?h\.?)\b\.?\s*$/gi,
            ''
        );
    }
    return cleaned
        .replace(/\b(h\.|hj\.|dr\.|drs\.|dra\.|ir\.|prof\.)\s*/gi, '')
        .replace(/[.,]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function parseTimeHHMM(value) {
    if (!value) return null;
    const match = /^(\d{1,2}):(\d{2})/.exec(String(value).trim());
    if (!match) return null;
    const hh = Number(match[1]);
    const mm = Number(match[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function fileExtension(pathValue) {
    const text = typeof pathValue === 'string' ? pathValue.trim() : '';
    const match = /\.([a-z0-9]{1,8})$/i.exec(text);
    return match ? `.${match[1].toLowerCase()}` : null;
}

function isPdfPath(pathValue) {
    return fileExtension(pathValue) === '.pdf';
}

const WORD_OR_PDF_EXTS = new Set(['.pdf', '.rtf', '.docx', '.doc']);
function isWordOrPdfPath(pathValue) {
    return WORD_OR_PDF_EXTS.has(fileExtension(pathValue));
}

function isFinalDecisionAgenda(agenda) {
    return classifyAgenda(agenda).flags.isFinalDecision;
}

function isWitnessPostponed(hearing = {}) {
    if (String(hearing.ditunda || '').toUpperCase() !== 'Y') return false;
    const reason = String(hearing.alasan_ditunda || '').trim();
    return /saksi.*(belum|tidak|berhalangan|mangkir|hadir)|belum.*(hadir|menghadirkan).*saksi|menghadirkan\s+saksi/i.test(reason);
}

function classifyCaseConfidentiality(row = {}) {
    const nomor = String(row.nomor_perkara || '').trim();
    const jenis = String(row.jenis_perkara_nama || '').trim();
    const alurId = Number(row.alur_perkara_id);
    const flag = String(row.pihak_dipublikasikan || '').trim().toUpperCase();
    const combinedCaseText = [jenis, row.klasifikasi_perkara, row.keterangan_sidang, row.agenda]
        .filter(Boolean)
        .join(' ');
    const hasSexualOrChildElement = /(?:kekerasan\s+seksual|\btpks\b|kesusilaan|asusila|pencabulan|pemerkosaan|pornografi|perlindungan\s+anak|\bpidana\s+anak\b)/i.test(combinedCaseText);

    let reason = null;
    let allowsFlexibleExamination = false;
    if (alurId === 118 || /-Anak\//i.test(nomor)) {
        reason = 'Perkara Anak (SPPA)';
    } else if (/perlindungan\s+anak|\banak\s+berhadapan|\banak\s+sebagai|\bkekerasan\s+terhadap\s+anak|\bpidana\s+anak\b/i.test(jenis)) {
        reason = 'Perlindungan Anak';
    } else if (/perceraian|\bcerai\b/i.test(jenis)) {
        reason = 'Perceraian';
    } else if (/pornografi|kesusilaan|asusila|pencabulan|pemerkosaan|kekerasan\s+seksual|\btpks\b/i.test(jenis)) {
        reason = 'Kesusilaan / Pornografi';
    } else if (/kekerasan\s+dalam\s+rumah\s+tangga|\bkdrt\b/i.test(jenis)) {
        if (hasSexualOrChildElement) {
            reason = 'KDRT (Unsur Kekerasan Seksual / Anak)';
        } else {
            reason = 'KDRT';
            allowsFlexibleExamination = true;
        }
    } else if (/perdagangan\s+orang|\btppo\b/i.test(jenis)) {
        reason = 'TPPO';
    }

    const isMandatoryConfidential = Boolean(reason);
    const isMarkedHidden = flag === 'T';
    const requiresAnonymization = isMandatoryConfidential || isMarkedHidden;
    const requiresClosedExamination = allowsFlexibleExamination ? false : (isMandatoryConfidential || isMarkedHidden);

    return {
        isMandatoryConfidential,
        isMarkedHidden,
        requiresAnonymization,
        requiresClosedExamination,
        allowsFlexibleExamination,
        reason: reason || (isMarkedHidden ? 'Ditandai Tidak Dipublikasikan (T)' : null)
    };
}

function requiresCaseAnonymization(row = {}) {
    return classifyCaseConfidentiality(row).requiresAnonymization;
}

function parseHearingVisibility({ rawValue, columnName = null, keterangan = '', agenda = '' } = {}) {
    const col = columnName ? String(columnName).trim().toLowerCase() : null;
    const rawStr = rawValue == null ? '' : String(rawValue).trim();
    const upper = rawStr.toUpperCase();

    if (rawStr) {
        if (col === 'sidang_tertutup') {
            if (/^(Y|1|YA|TRUE|TERTUTUP)$/i.test(upper) || /tertutup/i.test(rawStr)) {
                return { actual: 'closed', source: 'column' };
            }
            if (/^(T|N|0|TIDAK|FALSE|TERBUKA)$/i.test(upper) || (/terbuka/i.test(rawStr) && !/tertutup/i.test(rawStr))) {
                return { actual: 'open', source: 'column' };
            }
        } else {
            if (/tertutup/i.test(rawStr) && !/terbuka/i.test(rawStr)) {
                return { actual: 'closed', source: 'column' };
            }
            if (/terbuka/i.test(rawStr) && !/tertutup/i.test(rawStr)) {
                return { actual: 'open', source: 'column' };
            }
            if (/^(Y|1|YA|TRUE|OPEN)$/i.test(upper)) {
                return { actual: 'open', source: 'column' };
            }
            if (/^(T|N|0|TIDAK|FALSE|CLOSED)$/i.test(upper)) {
                return { actual: 'closed', source: 'column' };
            }
        }
    }

    const noteText = [keterangan, agenda].filter(Boolean).join(' ');
    if (noteText) {
        const hasClosedHint = /\b(?:tertutup\s+untuk\s+umum|sidang\s+(?:secara\s+)?tertutup)\b/i.test(noteText);
        const hasOpenHint = /\b(?:terbuka\s+untuk\s+umum|sidang\s+(?:secara\s+)?terbuka)\b/i.test(noteText);
        if (hasClosedHint && !hasOpenHint) return { actual: 'closed', source: 'text' };
        if (hasOpenHint && !hasClosedHint) return { actual: 'open', source: 'text' };
    }

    return {
        actual: col ? 'missing' : 'unknown',
        source: col ? 'missing' : 'none'
    };
}

function evaluateHearingVisibility(row = {}, { agendaAnalysis = null, isFinalVerdict = false } = {}) {
    const conf = classifyCaseConfidentiality(row);
    const { actual, source } = parseHearingVisibility({
        rawValue: row.sidang_terbuka_raw,
        columnName: row.sidang_terbuka_col,
        keterangan: row.keterangan_sidang,
        agenda: row.agenda
    });

    const isPutusanSela = Boolean(agendaAnalysis?.flags?.isPutusanSela && !isFinalVerdict);
    const expected = isFinalVerdict
        ? 'open'
        : isPutusanSela
            ? (conf.allowsFlexibleExamination ? 'either' : 'open')
            : conf.allowsFlexibleExamination
                ? 'either'
                : conf.requiresClosedExamination
                    ? 'closed'
                    : 'open';

    if (actual === 'unknown') {
        return {
            ok: true,
            skipped: true,
            actual,
            source,
            expected,
            confidentiality: conf
        };
    }

    if (isFinalVerdict) {
        if (actual === 'closed') {
            return {
                ok: false,
                skipped: false,
                severity: 'error',
                dueLabel: 'Wajib Terbuka',
                actual,
                source,
                expected: 'open',
                confidentiality: conf,
                message: 'Sidang terakhir / pembacaan putusan tercatat Tertutup — putusan akhir WAJIB diucapkan dalam sidang Terbuka untuk Umum (termasuk perkara anak/perceraian/kesusilaan).'
            };
        }
        if (actual === 'missing') {
            return {
                ok: false,
                skipped: false,
                severity: 'warning',
                dueLabel: 'Sifat kosong',
                actual,
                source,
                expected: 'open',
                confidentiality: conf,
                message: 'Sifat sidang pada pembacaan putusan belum diisi di SIPP — wajib diset Terbuka untuk Umum.'
            };
        }
        return {
            ok: true,
            skipped: false,
            actual,
            source,
            expected: 'open',
            confidentiality: conf,
            completedLabel: 'Sidang Putusan Terbuka',
            completedDetail: 'Sidang pembacaan putusan tercatat Terbuka untuk Umum.'
        };
    }

    if (isPutusanSela) {
        if (actual === 'open') {
            return {
                ok: true,
                skipped: false,
                actual,
                source,
                expected: 'open',
                confidentiality: conf,
                completedLabel: 'Sidang Terbuka (Putusan Sela)',
                completedDetail: 'Sidang putusan sela tercatat Terbuka untuk Umum.'
            };
        }
        if (actual === 'missing') {
            return {
                ok: false,
                skipped: false,
                severity: 'warning',
                dueLabel: 'Sifat kosong',
                actual,
                source,
                expected: 'open',
                confidentiality: conf,
                message: 'Sifat sidang pada putusan sela belum diisi di SIPP.'
            };
        }
        if (conf.allowsFlexibleExamination) {
            return {
                ok: true,
                skipped: false,
                actual,
                source,
                expected: 'either',
                confidentiality: conf,
                completedLabel: 'Sidang Tertutup (Putusan Sela · KDRT)',
                completedDetail: 'Sifat sidang KDRT tercatat Tertutup untuk Umum.'
            };
        }
        if (!conf.requiresClosedExamination) {
            return {
                ok: false,
                skipped: false,
                severity: 'error',
                dueLabel: 'Wajib Terbuka',
                actual,
                source,
                expected: 'open',
                confidentiality: conf,
                message: 'Sidang putusan sela perkara umum tercatat Tertutup; putusan sela diucapkan dalam sidang Terbuka untuk Umum.'
            };
        }
        return {
            ok: true,
            skipped: false,
            actual,
            source,
            expected: 'closed',
            confidentiality: conf,
            completedLabel: 'Sidang Tertutup (Sesuai)',
            completedDetail: 'Sifat sidang tercatat Tertutup untuk Umum.'
        };
    }

    if (conf.allowsFlexibleExamination) {
        if (actual === 'missing') {
            return {
                ok: false,
                skipped: false,
                severity: 'warning',
                dueLabel: 'Sifat kosong',
                actual,
                source,
                expected: 'either',
                confidentiality: conf,
                message: 'Sifat sidang belum diisi di SIPP — perkara KDRT diisi Terbuka atau Tertutup sesuai penetapan Majelis Hakim.'
            };
        }
        if (actual === 'closed') {
            return {
                ok: true,
                skipped: false,
                actual,
                source,
                expected: 'either',
                confidentiality: conf,
                completedLabel: 'Sidang Tertutup (KDRT)',
                completedDetail: 'Sifat sidang pemeriksaan KDRT tercatat Tertutup untuk Umum (sesuai penetapan Majelis / unsur kekerasan seksual).'
            };
        }
        return {
            ok: true,
            skipped: false,
            actual,
            source,
            expected: 'either',
            confidentiality: conf,
            completedLabel: 'Sidang Terbuka (KDRT)',
            completedDetail: 'Sifat sidang pemeriksaan KDRT tercatat Terbuka untuk Umum (sesuai penetapan Majelis tanpa unsur kekerasan seksual).'
        };
    }

    if (conf.requiresClosedExamination) {
        const why = conf.reason || 'perkara wajib anonimisasi';
        if (actual === 'open') {
            return {
                ok: false,
                skipped: false,
                severity: 'error',
                dueLabel: 'Wajib Tertutup',
                actual,
                source,
                expected: 'closed',
                confidentiality: conf,
                message: `Sifat sidang pemeriksaan tercatat Terbuka, padahal ${why} WAJIB Tertutup untuk Umum (Terbuka hanya saat sidang pembacaan putusan akhir).`
            };
        }
        if (actual === 'missing') {
            return {
                ok: false,
                skipped: false,
                severity: 'warning',
                dueLabel: 'Sifat kosong',
                actual,
                source,
                expected: 'closed',
                confidentiality: conf,
                message: `Sifat sidang belum diisi di SIPP — ${why} wajib diset Tertutup untuk Umum.`
            };
        }
        return {
            ok: true,
            skipped: false,
            actual,
            source,
            expected: 'closed',
            confidentiality: conf,
            completedLabel: 'Sidang Tertutup (Sesuai)',
            completedDetail: `Sifat sidang pemeriksaan tercatat Tertutup untuk Umum (${why}).`
        };
    }

    if (actual === 'closed') {
        return {
            ok: false,
            skipped: false,
            severity: 'error',
            dueLabel: 'Wajib Terbuka',
            actual,
            source,
            expected: 'open',
            confidentiality: conf,
            message: 'Sifat sidang tercatat Tertutup pada perkara umum; sesuai Pasal 13 UU Kekuasaan Kehakiman sidang perkara umum wajib Terbuka untuk Umum.'
        };
    }
    if (actual === 'missing') {
        return {
            ok: false,
            skipped: false,
            severity: 'warning',
            dueLabel: 'Sifat kosong',
            actual,
            source,
            expected: 'open',
            confidentiality: conf,
            message: 'Sifat sidang belum diisi di SIPP — perkara umum wajib Terbuka untuk Umum.'
        };
    }
    return {
        ok: true,
        skipped: false,
        actual,
        source,
        expected: 'open',
        confidentiality: conf,
        completedLabel: 'Sidang Terbuka (Sesuai)',
        completedDetail: 'Sifat sidang tercatat Terbuka untuk Umum.'
    };
}

const SKIPPED_PARTY_WORDS_RE =
    /\b(?:penuntut\s+umum|jaksa|kejaksaan|pemerintah|kepolisian|polres|polsek|polda|negara|republik\s+indonesia|disamarkan|dirahasiakan|anonim|perusahaan|kantor|dinas|kementerian|pemda|pemkab|bank|pt\.?|cv\.?|ud\.?|yayasan|koperasi)\b/i;

const GENERIC_LEGAL_WORDS = new Set([
    'terdakwa', 'korban', 'saksi', 'penggugat', 'tergugat', 'pemohon', 'termohon',
    'pelapor', 'terlapor', 'turut', 'anak', 'putusan', 'pidana', 'perdata', 'negara',
    'hukum', 'pasal', 'utama', 'umum', 'natuna', 'pengadilan', 'majelis', 'hakim',
    'panitera', 'jurusita', 'kepadanya', 'menjatuhkan', 'menyatakan', 'bersalah',
    'terbukti', 'membebankan', 'memerintahkan', 'mengadili', 'menetapkan', 'amar'
]);

function escapeRegex(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function maskLeakName(name) {
    return String(name || '')
        .split(/\s+/)
        .filter(Boolean)
        .map(w => (w.length <= 2 ? `${w[0]}*` : `${w[0]}${'*'.repeat(Math.min(4, w.length - 1))}`))
        .join(' ');
}

function extractSensitivePartyNames(row = {}) {
    const rawInputs = [row.pihak1_text, row.pihak2_text, !row.pihak1_text && !row.pihak2_text ? row.para_pihak : '']
        .filter(Boolean);
    if (rawInputs.length === 0) return [];

    const candidates = new Set();
    for (const block of rawInputs) {
        const parts = String(block || '').split(/[\r\n;]+/);
        for (const rawLine of parts) {
            let line = rawLine.trim();
            if (!line) continue;
            // Skip explicit prosecutor / non-party lines
            if (/^\s*(?:penuntut\s+umum|jaksa(?:\s+penuntut\s+umum)?|kuasa\s+hukum)\s*:/i.test(line)) continue;
            line = line
                .replace(/^\s*(?:terdakwa|penggugat\/pemohon|penggugat|pemohon|tergugat\/termohon|tergugat|termohon|anak(?:\s+berhadapan\s+dengan\s+hukum)?|pelaku\s+anak|turut\s+tergugat|korban)\s*:\s*/i, '')
                .replace(/^\s*\d+\.\s*/, '')
                .trim();
            if (!line || SKIPPED_PARTY_WORDS_RE.test(line)) continue;

            // Remove Alias ..., Bin/Binti ..., and academic titles
            line = line
                .replace(/\b(?:alias|als\.?)\b[\s\S]*$/i, '')
                .replace(/\b(?:bin|binti)\b[\s\S]*$/i, '')
                .replace(/,\s*(?:s\.?h\.?|m\.?h\.?|s\.?kom\.?|s\.?e\.?|s\.?sos\.?|m\.?kn\.?|c\.?m\.?c\.?|a\.?md\.?|sh|mh)+\b/gi, '')
                .replace(/\b(?:h\.|hj\.|dr\.|drs\.|dra\.|ir\.|prof\.)\s*/gi, '')
                .replace(/[^a-zA-Z\s'-]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            if (!line || line.length < 5) continue;

            const words = line.split(' ').filter(w => w.length >= 2 && !GENERIC_LEGAL_WORDS.has(w.toLowerCase()));
            if (words.length >= 2) {
                const fullClean = words.join(' ');
                if (fullClean.length >= 5) candidates.add(fullClean);
                const firstTwo = `${words[0]} ${words[1]}`;
                if (firstTwo.length >= 6) candidates.add(firstTwo);
            } else if (words.length === 1) {
                const single = words[0];
                if (single.length >= 5 && /^[a-zA-Z]+$/.test(single)) {
                    candidates.add(single);
                }
            }
        }
    }
    return Array.from(candidates);
}

function detectLeakedPartyName(anonText, row = {}) {
    const cleanText = String(anonText || '').trim();
    if (!cleanText) return null;
    const candidates = extractSensitivePartyNames(row);
    for (const name of candidates) {
        const pattern = new RegExp(`(?<![A-Za-z])${escapeRegex(name)}(?![A-Za-z])`, 'i');
        if (pattern.test(cleanText)) {
            return maskLeakName(name);
        }
    }
    return null;
}

function isSameDocumentFile(docA, docB) {
    const norm = v => String(v || '').trim().replace(/\\/g, '/').toLowerCase();
    const pathA = norm(docA);
    const pathB = norm(docB);
    if (!pathA || !pathB) return false;
    if (pathA === pathB) return true;
    const baseA = pathA.split('/').pop() || '';
    const baseB = pathB.split('/').pop() || '';
    return baseA.length >= 6 && baseA === baseB;
}

function evaluateAnonymizationQuality(row = {}, { checkFlag = true, checkDecisionContent = false } = {}) {
    const confidentiality = classifyCaseConfidentiality(row);
    const flag = String(row.pihak_dipublikasikan || '').trim().toUpperCase();
    const issues = [];
    const completed = [];

    if (checkFlag) {
        if (confidentiality.isMandatoryConfidential && flag !== 'T') {
            const isEmptyFlag = !flag;
            issues.push({
                kind: 'flag_missing_t',
                severity: 'error',
                role: 'panitera',
                dueLabel: isEmptyFlag ? 'Edit Data Umum → Simpan' : 'Harus = T',
                message: isEmptyFlag
                    ? `Perkara wajib anonimisasi (${confidentiality.reason}), tetapi flag publikasi pihak di DB SIPP masih "kosong" (seharusnya "T"). Walau di SIPP tampil "Tidak", buka Edit Data Umum lalu klik Simpan agar tersimpan "T".`
                    : `Perkara wajib anonimisasi (${confidentiality.reason}), tetapi flag publikasi pihak masih "${flag}" (seharusnya "T"). Ubah Pihak Dipublikasikan menjadi "Tidak" di Edit Data Umum SIPP.`
            });
        } else if (!confidentiality.isMandatoryConfidential && flag === 'T') {
            issues.push({
                kind: 'flag_unexpected_t',
                severity: 'warning',
                role: 'panitera',
                dueLabel: 'Cek flag T',
                message: `Perkara bukan kategori wajib tertutup/anonim, namun bertanda pihak_dipublikasikan = "T". Mohon pastikan dasar SK KMA 2-144/2022 atau ubah ke "Y".`
            });
        } else if (confidentiality.isMandatoryConfidential && flag === 'T') {
            completed.push({
                key: 'publikasi_pihak',
                label: 'Publikasi Pihak = T',
                detail: `Sesuai SK KMA 2-144 (${confidentiality.reason}).`
            });
        }
    }

    if (checkDecisionContent && confidentiality.requiresAnonymization) {
        const amarDok = row.putusan_amar_dok ?? row.amar_putusan_dok ?? null;
        const anonimDok = row.putusan_anonim_dok ?? row.amar_putusan_anonimisasi_dok ?? null;
        const amarText = row.putusan_amar_text ?? row.amar_putusan_text ?? null;
        const anonimText = row.putusan_anonim_text ?? row.amar_anonim_text ?? null;
        const anonimTextPresent = Boolean(
            Number(row.putusan_anonim_text_present) ||
            Number(row.anonim_text_present) ||
            (typeof anonimText === 'string' && anonimText.trim().length > 0)
        );

        if (!anonimDok && !anonimTextPresent) {
            issues.push({
                kind: 'anonim_missing',
                severity: 'error',
                role: 'panitera',
                dueLabel: 'Anonim kosong',
                message: 'Perkara wajib anonimisasi, tetapi dokumen/teks putusan anonim belum diisi.'
            });
        } else {
            let contentHasIssue = false;
            if (anonimDok && !isWordOrPdfPath(anonimDok)) {
                contentHasIssue = true;
                const ext = fileExtension(anonimDok) || 'non-dokumen';
                issues.push({
                    kind: 'anonim_ext',
                    severity: 'error',
                    role: 'panitera',
                    dueLabel: `Format ${ext}`,
                    docPath: anonimDok,
                    message: `E-Doc putusan anonim berformat ${ext}, gunakan .pdf, .rtf, .doc, atau .docx.`
                });
            }
            if (anonimDok && amarDok && isSameDocumentFile(anonimDok, amarDok)) {
                contentHasIssue = true;
                issues.push({
                    kind: 'anonim_duplicate',
                    severity: 'error',
                    role: 'panitera',
                    dueLabel: 'File sama dgn asli!',
                    docPath: anonimDok,
                    message: 'File putusan anonimisasi sama dengan e-doc putusan asli — unggah berkas hasil anonimisasi tersendiri.'
                });
            }
            if (typeof anonimText === 'string' && anonimText.trim()) {
                const normSpaces = s => String(s || '').replace(/\s+/g, ' ').trim();
                const normAnon = normSpaces(anonimText);
                const normAmar = normSpaces(amarText);
                const leakedMask = detectLeakedPartyName(anonimText, row);
                if (normAmar.length >= 40 && normAnon === normAmar && leakedMask) {
                    contentHasIssue = true;
                    issues.push({
                        kind: 'anonim_unedited',
                        severity: 'error',
                        role: 'panitera',
                        dueLabel: 'Teks belum disamarkan!',
                        message: `Teks amar anonim identik dengan amar putusan asli dan masih memuat nama pihak (${leakedMask}).`
                    });
                } else if (leakedMask) {
                    contentHasIssue = true;
                    issues.push({
                        kind: 'anonim_name_leak',
                        severity: 'error',
                        role: 'panitera',
                        dueLabel: 'Nama pihak bocor!',
                        message: `Teks amar anonimisasi masih memuat nama pihak (${leakedMask}) yang seharusnya disamarkan.`
                    });
                }
            }
            if (!contentHasIssue) {
                const anonExtNoDot = anonimDok && isWordOrPdfPath(anonimDok) ? (fileExtension(anonimDok) || '').slice(1) : null;
                completed.push({
                    key: 'anonim',
                    label: anonExtNoDot ? `Anonimisasi ${anonExtNoDot.toUpperCase()}` : 'Anonimisasi Putusan',
                    detail: 'Dokumen/teks anonimisasi terisi dan sesuai.',
                    ...(anonExtNoDot ? { docExt: anonExtNoDot } : {})
                });
            }
        }
    }

    return { issues, completed, confidentiality };
}

function basUploadedDateJakarta(docPath) {
    const text = typeof docPath === 'string' ? docPath.trim() : '';
    const match = /(\d{10,11})\.([a-z0-9]{1,8})$/i.exec(text);
    const seconds = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(seconds) || seconds < 1_000_000_000) return null;
    return todayJakarta(new Date(seconds * 1000));
}

function isUpcomingHearing(hearing, context = {}) {
    const today = context.today || todayJakarta(context.now || new Date());
    const currentTime = context.currentTime || currentTimeJakarta(context.now || new Date());
    const onlyAfter = context.onlyAfterHearingTime !== false;
    if (!onlyAfter || hearing.tanggal_sidang !== today) return false;
    const startTime = parseTimeHHMM(hearing.jam_sidang);
    if (!startTime) return false;
    const endTime = parseTimeHHMM(hearing.sampai_jam);
    const baseTime = endTime && endTime > startTime ? endTime : startTime;
    const graceRaw = context.hearingGraceMinutes;
    const grace = Number.isFinite(Number(graceRaw)) ? Math.max(0, Math.min(240, Number(graceRaw))) : 0;
    const cutoff = grace > 0 ? addMinutesToHHMM(baseTime, grace) || baseTime : baseTime;
    return currentTime < cutoff;
}

function evaluateHearing(hearing, enabledRules = DEFAULT_RULES, context = {}) {
    const rules = { ...DEFAULT_RULES, ...(enabledRules || {}) };
    const agenda = String(hearing.agenda || '').trim();
    const nomor = String(hearing.nomor_perkara || '').trim();
    const isCriminal = /\/pid\.|\/pid\/|\/prk\//i.test(nomor) || Number(hearing.alur_perkara_id) >= 111;
    const isCivil = /\/pdt\.|\/pdt\//i.test(nomor);
    const confidentialityInfo = classifyCaseConfidentiality(hearing);
    const requiresAnonymization = confidentialityInfo.requiresAnonymization;
    const agendaAnalysis = classifyAgenda(agenda, {
        urutan: hearing.urutan,
        isCriminal,
        isCivil,
        alurPerkaraId: hearing.alur_perkara_id,
        ditunda: hearing.ditunda,
        requiresAnonymization,
        requiresClosedExamination: confidentialityInfo.requiresClosedExamination,
        allowsFlexibleExamination: confidentialityInfo.allowsFlexibleExamination
    });
    const upcoming = isUpcomingHearing(hearing, context);
    const findings = [];
    const completed = [];
    const evalToday = context.today || todayJakarta(context.now || new Date());
    const evalCurrentTime = context.currentTime || currentTimeJakarta(context.now || new Date());
    const isUrgent24hWindow = Boolean(
        hearing.tanggal_sidang &&
            !upcoming &&
            ((hearing.tanggal_sidang === evalToday && evalCurrentTime >= '14:00') || hearing.tanggal_sidang < evalToday)
    );
    const URGENT_24H_RULES = new Set(['adjournment', 'decision', 'bas']);

    const addFinding = (ruleId, message, role = 'panitera', severity = 'error') => {
        const urgent24h = URGENT_24H_RULES.has(ruleId) && isUrgent24hWindow;
        findings.push({ ruleId, message, role, severity, ...(urgent24h ? { urgent24h: true } : {}) });
    };
    const addCompleted = (ruleId, label, detail = '', docExt = null) => {
        completed.push({ ruleId, label, detail, ...(docExt ? { docExt } : {}) });
    };

    const isDecisionAgenda = agendaAnalysis.flags.isFinalDecision;
    const isAdjourned = String(hearing.ditunda || '').toUpperCase() === 'Y';
    const hasDecisionOnOrAfter = Boolean(hearing.putusan_tanggal);
    const activeMediation = Number(hearing.has_active_mediation) === 1;

    if (rules.adjournment && !hasDecisionOnOrAfter && (!isDecisionAgenda || isAdjourned)) {
        if (!Number(hearing.has_next_hearing)) {
            if (activeMediation) {
                addCompleted('adjournment', 'Sedang Mediasi', 'Perkara dalam proses mediasi aktif.');
            } else {
                addFinding(
                    'adjournment',
                    'Penundaan / jadwal sidang berikutnya belum diinput di SIPP (aturan 1×24 jam).',
                    'panitera'
                );
            }
        } else {
            addCompleted(
                'adjournment',
                hearing.next_hearing_date ? `Jadwal tunda ${hearing.next_hearing_date}` : 'Jadwal tunda sudah diinput',
                'Jadwal sidang berikutnya tercatat di SIPP.'
            );
        }
    }

    if (rules.bas) {
        if (!hearing.edoc_bas) {
            addFinding('bas', 'Dokumen Elektronik BAS belum diunggah di SIPP.', 'panitera');
        } else if (!isPdfPath(hearing.edoc_bas)) {
            const ext = fileExtension(hearing.edoc_bas) || 'non-PDF';
            addFinding('bas', `BAS berformat ${ext}, wajib diunggah ulang dalam format .pdf.`, 'panitera');
        } else {
            const uploadedDay = basUploadedDateJakarta(hearing.edoc_bas);
            if (uploadedDay && hearing.tanggal_sidang && uploadedDay < hearing.tanggal_sidang) {
                addFinding(
                    'bas',
                    `E-Doc BAS diunggah sebelum tanggal sidang (${uploadedDay} < ${hearing.tanggal_sidang}); di EIS dinilai Tidak. Mohon unggah ulang setelah sidang.`,
                    'panitera'
                );
            } else {
                addCompleted('bas', 'BAS PDF', 'Dokumen Elektronik BAS sudah diunggah (.pdf).', 'pdf');
            }
        }
    }

    if ((rules.witness || rules.witness_qa) && agendaAnalysis.flags.isWitness) {
        const namedCount = Number(hearing.witness_named_count || 0);
        const incompleteCount = Number(hearing.witness_incomplete_count || 0);
        const qaCount = Number(hearing.witness_qa_complete_count || 0);
        if (isWitnessPostponed(hearing)) {
            addCompleted(
                'witness',
                'Agenda Saksi Ditunda',
                String(hearing.alasan_ditunda || 'Saksi belum dapat hadir.')
            );
        } else if (namedCount === 0) {
            if (rules.witness) {
                addFinding('witness', 'Agenda saksi, tetapi data saksi belum diinput di SIPP.', 'panitera');
            }
        } else {
            addCompleted('witness', `Data Saksi (${namedCount})`, `${namedCount} saksi tercatat di perkara_pihak5.`);
            if (rules.witness && incompleteCount > 0) {
                addFinding(
                    'witness',
                    `Ada ${incompleteCount} data saksi dengan kolom perkara_pihak5 belum lengkap (jenis saksi, urutan, pihak pengaju, jenis pihak, relasi pihak, atau alamat).`,
                    'panitera'
                );
            }
            if (rules.witness_qa) {
                if (qaCount === 0) {
                    addFinding('witness_qa', 'Data saksi ada, tetapi catatan tanya-jawab saksi di menu Keterangan Saksi belum diisi.', 'panitera');
                } else {
                    addCompleted('witness_qa', `Tanya-Jawab Saksi (${qaCount})`, `${qaCount} catatan tanya-jawab terisi.`);
                }
            } else if (qaCount > 0) {
                addCompleted('witness', `Tanya-Jawab Saksi (${qaCount})`, `${qaCount} catatan tanya-jawab terisi.`);
            }
        }
    }

    if (rules.charge && isCriminal && agendaAnalysis.flags.isCharge) {
        if (!hearing.tuntutan_tanggal) {
            addFinding('charge', 'Agenda tuntutan, tetapi tanggal tuntutan belum diinput di SIPP.', 'panitera');
        } else {
            addCompleted('charge', `Tuntutan ${hearing.tuntutan_tanggal}`, 'Tanggal tuntutan tercatat.');
        }
        if (!hearing.tuntutan_dok) {
            addFinding('charge', 'E-Doc tuntutan belum diunggah di SIPP.', 'panitera');
        } else if (!isWordOrPdfPath(hearing.tuntutan_dok)) {
            const ext = fileExtension(hearing.tuntutan_dok) || 'non-dokumen';
            addFinding('charge', `E-Doc tuntutan berformat ${ext}, gunakan .pdf, .rtf, .doc, atau .docx.`, 'panitera');
        } else {
            const extNoDot = (fileExtension(hearing.tuntutan_dok) || '').slice(1);
            addCompleted('charge', `E-Doc Tuntutan ${extNoDot.toUpperCase()}`, `Dokumen tuntutan tersedia (.${extNoDot}).`, extNoDot);
        }
    }

    const isDecisionCase =
        (Boolean(hearing.putusan_tanggal) && hearing.putusan_tanggal === hearing.tanggal_sidang) ||
        (isDecisionAgenda && !isAdjourned && !Number(hearing.has_next_hearing));
    if (rules.decision && isDecisionCase) {
        if (!hearing.putusan_tanggal) {
            addFinding('decision', 'Agenda putusan/penetapan, tetapi putusan akhir belum diinput di SIPP.', 'panitera');
        } else {
            addCompleted('decision', `Putus ${hearing.putusan_tanggal}`, 'Tanggal putusan akhir sudah diinput.');
        }
        if (!hearing.putusan_amar_dok) {
            addFinding('decision', 'E-Doc putusan akhir belum diunggah di SIPP.', 'panitera');
        } else if (!isWordOrPdfPath(hearing.putusan_amar_dok)) {
            const ext = fileExtension(hearing.putusan_amar_dok) || 'non-dokumen';
            addFinding('decision', `E-Doc putusan akhir berformat ${ext}, gunakan .pdf, .rtf, .doc, atau .docx.`, 'panitera');
        } else {
            const extNoDot = (fileExtension(hearing.putusan_amar_dok) || '').slice(1);
            addCompleted('decision', `E-Doc Putusan ${extNoDot.toUpperCase()}`, `E-Doc putusan tersedia (.${extNoDot}).`, extNoDot);
        }
        if (requiresAnonymization && !rules.anonymization) {
            if (!hearing.putusan_anonim_dok && !Number(hearing.putusan_anonim_text_present)) {
                addFinding('decision', 'Perkara wajib anonimisasi, tetapi dokumen/teks putusan anonim belum diisi.', 'panitera');
            } else {
                addCompleted('decision', 'Anonimisasi Putusan', 'Dokumen/teks anonimisasi sudah diisi.');
            }
        }
    }

    const visibilityInfo = evaluateHearingVisibility(hearing, {
        agendaAnalysis,
        isFinalVerdict: Boolean(isDecisionCase)
    });
    if (rules.hearing_visibility && !visibilityInfo.skipped) {
        if (!visibilityInfo.ok) {
            addFinding('hearing_visibility', visibilityInfo.message, 'panitera', visibilityInfo.severity);
        } else if (visibilityInfo.completedLabel) {
            addCompleted('hearing_visibility', visibilityInfo.completedLabel, visibilityInfo.completedDetail);
        }
    }

    if (rules.anonymization) {
        const anonEval = evaluateAnonymizationQuality(hearing, {
            checkFlag: Boolean(hearing.pihak_dipublikasikan != null || confidentialityInfo.isMandatoryConfidential),
            checkDecisionContent: Boolean(isDecisionCase)
        });
        for (const issue of anonEval.issues) {
            addFinding('anonymization', issue.message, issue.role || 'panitera', issue.severity || 'error');
        }
        for (const done of anonEval.completed) {
            addCompleted('anonymization', done.label, done.detail, done.docExt || null);
        }
    }

    if (rules.first_hearing_docs && (Number(hearing.urutan) === 1 || agendaAnalysis.flags.isCourtCalendar)) {
        if (Number(hearing.urutan) === 1) {
            const missingRelaas = Number(hearing.relaas_missing_doc || 0);
            const hasRelaasTotal = hearing.relaas_total != null;
            const totalRelaas = Number(hearing.relaas_total || 0);
            const isCivilHearing = /\/pdt[./]/i.test(String(hearing.nomor_perkara || ''));
            if (missingRelaas > 0) {
                addFinding(
                    'first_hearing_docs',
                    `Relaas panggilan sidang pertama belum lengkap (${missingRelaas} berkas kosong).`,
                    'jurusita'
                );
            } else if (hasRelaasTotal && totalRelaas === 0 && isCivilHearing) {
                addFinding(
                    'first_hearing_docs',
                    'Relaas panggilan sidang pertama belum diinput & diunggah di SIPP.',
                    'jurusita'
                );
            } else if (totalRelaas > 0) {
                addCompleted('first_hearing_docs', `Relaas Lengkap (${totalRelaas})`, 'Seluruh dokumen relaas sidang I terunggah.');
            }
        }
        if (Number(hearing.alur_perkara_id) !== 119) {
            if (Number(hearing.has_court_calendar_plan) === 1 && !hearing.court_calendar_doc) {
                addFinding('first_hearing_docs', 'E-Doc Rencana Persidangan (Court Calendar) belum diunggah.', 'panitera');
            } else if (hearing.court_calendar_doc) {
                addCompleted('first_hearing_docs', 'Court Calendar', 'E-Doc rencana persidangan sudah diunggah.');
            }
        }
    }

    const effectiveFindings = upcoming ? [] : findings;
    const hasUrgent24h = effectiveFindings.some(f => Boolean(f.urgent24h));
    const status = upcoming ? 'upcoming' : effectiveFindings.length > 0 ? 'findings' : 'clean';

    return {
        ...hearing,
        jam_sidang_short: parseTimeHHMM(hearing.jam_sidang) || '',
        sampai_jam_short: parseTimeHHMM(hearing.sampai_jam) || '',
        upcoming,
        hasUrgent24h,
        status,
        findings: effectiveFindings,
        completed,
        agendaAnalysis,
        visibilityInfo,
        confidentialityInfo,
        pendingChecksCount: upcoming ? findings.length : 0
    };
}

function evaluateHearingsSnapshot(hearings = [], enabledRules = DEFAULT_RULES, context = {}) {
    const evaluated = (hearings || []).map(row => evaluateHearing(row, enabledRules, context));
    evaluated.sort((a, b) => (b.hasUrgent24h ? 1 : 0) - (a.hasUrgent24h ? 1 : 0));
    const byRule = Object.fromEntries(RULE_META.map(rule => [rule.id, 0]));
    const caseIdsWithFindings = new Set();
    let activeHearingCount = 0;
    let upcomingCount = 0;
    let cleanCount = 0;
    let findingCount = 0;

    for (const item of evaluated) {
        if (item.upcoming) {
            upcomingCount += 1;
            continue;
        }
        activeHearingCount += 1;
        if (item.findings.length === 0) {
            cleanCount += 1;
            continue;
        }
        caseIdsWithFindings.add(item.perkara_id ?? item.nomor_perkara);
        findingCount += item.findings.length;
        for (const finding of item.findings) {
            byRule[finding.ruleId] = (byRule[finding.ruleId] || 0) + 1;
        }
    }

    return {
        hearings: evaluated,
        summary: {
            hearingCount: evaluated.length,
            activeHearingCount,
            upcomingCount,
            cleanCount,
            caseWithFindings: caseIdsWithFindings.size,
            findingCount,
            byRule
        }
    };
}

function buildContactLookup(contacts = []) {
    const byRoleAndNip = new Map();
    const byRoleAndName = new Map();
    const byRoleAndStripped = new Map();
    const byNip = new Map();
    const byStripped = new Map();

    for (const contact of contacts || []) {
        if (contact.active === 0 || contact.active === false) continue;
        const phone = normalizePhone(contact.phone);
        if (!phone) continue;
        const role = contact.role || 'panitera';
        const record = { ...contact, phone };
        if (contact.sipp_nip) {
            const nip = String(contact.sipp_nip).trim();
            byRoleAndNip.set(`${role}:${nip}`, record);
            if (!byNip.has(nip)) byNip.set(nip, record);
        }
        const norm = normalizeName(contact.sipp_name);
        if (norm) byRoleAndName.set(`${role}:${norm}`, record);
        const stripped = stripAcademicTitles(contact.sipp_name);
        if (stripped) {
            byRoleAndStripped.set(`${role}:${stripped}`, record);
            if (!byStripped.has(stripped)) byStripped.set(stripped, record);
        }
    }

    return (role, personName, personNip) => {
        const nip = personNip ? String(personNip).trim() : '';
        if (nip && byRoleAndNip.has(`${role}:${nip}`)) return byRoleAndNip.get(`${role}:${nip}`);
        if (nip && byNip.has(nip)) return byNip.get(nip);
        const norm = normalizeName(personName);
        if (norm && byRoleAndName.has(`${role}:${norm}`)) return byRoleAndName.get(`${role}:${norm}`);
        const stripped = stripAcademicTitles(personName);
        if (stripped && byRoleAndStripped.has(`${role}:${stripped}`)) return byRoleAndStripped.get(`${role}:${stripped}`);
        if (stripped && byStripped.has(stripped)) return byStripped.get(stripped);
        return null;
    };
}

function resolveStaffRecipients(staff = {}, rolesNeeded, tagRoles, findContact) {
    const recipients = [];
    const seenPeople = new Set();

    const activeRoles = new Set(Array.isArray(tagRoles) && tagRoles.length ? tagRoles : ['panitera', 'jurusita']);
    const targetRoles = Array.from(new Set([...rolesNeeded].filter(role => activeRoles.has(role))));
    if (targetRoles.length === 0 && activeRoles.has('panitera')) {
        targetRoles.push('panitera');
    }

    for (const role of targetRoles) {
        const list = Array.isArray(staff[role]) ? staff[role] : [];
        const candidates = role === 'hakim' ? list.slice(0, 1) : list;
        for (const person of candidates) {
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
            if (!name) continue;
            const dedupeKey = `${role}:${nip || normalizeName(name)}`;
            if (seenPeople.has(dedupeKey)) continue;
            seenPeople.add(dedupeKey);

            const contact = findContact(role, name, nip);
            const roleLabel = role === 'panitera' ? 'PP' : role === 'jurusita' ? 'JS' : 'Hakim';
            const phone = contact?.phone || null;
            const jid = phone ? toWhatsAppJid(phone) : null;
            recipients.push({
                key: `${role}:${phone || nip || normalizeName(name)}`,
                role,
                roleLabel,
                name,
                phone,
                jid,
                displayToken: phone ? `@${phone} (${name})` : `${name} (WA belum diisi)`
            });
        }
    }

    return recipients;
}

function extractStaffForHearing(hearing, rolesNeeded, tagRoles, findContact) {
    const recipients = resolveStaffRecipients(hearing.staff || {}, rolesNeeded, tagRoles, findContact);
    const mentions = [];
    const displayTokens = [];
    const taggedNames = [];
    const untaggedNames = [];

    for (const r of recipients) {
        displayTokens.push(r.displayToken);
        if (r.jid) {
            mentions.push(r.jid);
            taggedNames.push(`${r.roleLabel}: ${r.name}`);
        } else {
            untaggedNames.push(`${r.roleLabel}: ${r.name}`);
        }
    }

    return { mentions, displayTokens, taggedNames, untaggedNames, recipients };
}

function formatWhatsAppAlert({
    targetDate,
    slotLabel = 'Pengingat Berkala',
    scope = 'today',
    slotTime = '',
    evaluatedHearings = [],
    contacts = [],
    tagRoles = ['panitera', 'jurusita'],
    groupBy = 'staff',
    format = 'compact',
    dashboardUrl = '',
    omitHeader = false,
    omitFooter = false
}) {
    const actionable = (evaluatedHearings || []).filter(
        item => !item.upcoming && Array.isArray(item.findings) && item.findings.length > 0
    );
    const findContact = buildContactLookup(contacts);
    const allMentions = new Set();
    const allTagged = new Set();
    const allUntagged = new Set();
    let totalFindings = 0;
    const isCompact = format !== 'detailed';
    const headerTitle = resolveEscalationHeader({ scope, slotLabel, slotTime });
    const shortDate = formatShortIndoDate(targetDate);

    if (actionable.length === 0) {
        const cleanLines = [];
        if (!omitHeader) {
            cleanLines.push(headerTitle);
            cleanLines.push(`📅 ${shortDate} · ${slotLabel}`);
            cleanLines.push('');
        }
        cleanLines.push(`✅ Seluruh perkara bersidang yang sudah selesai telah lengkap entrinya di SIPP (0 temuan).`);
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

    const totalFindingCount = actionable.reduce((sum, item) => sum + item.findings.length, 0);
    const lines = [];
    if (!omitHeader) {
        lines.push(headerTitle);
        lines.push(`📅 ${shortDate} · ${slotLabel}`);
        lines.push(`📊 *${actionable.length} perkara* · ${totalFindingCount} poin belum lengkap`);
        lines.push('');
    }

    const compactTagsForItem = item => {
        const seen = new Set();
        const tags = [];
        for (const f of item.findings) {
            const label = summarizeFindingShort(f);
            if (!seen.has(label)) {
                seen.add(label);
                tags.push(label);
            }
        }
        return tags.join(' · ');
    };

    if (groupBy === 'staff') {
        const staffBuckets = new Map();
        const addToBucket = (bucketKey, headerText, item) => {
            if (!staffBuckets.has(bucketKey)) {
                staffBuckets.set(bucketKey, { headerText, items: [] });
            }
            staffBuckets.get(bucketKey).items.push(item);
        };

        for (const item of actionable) {
            totalFindings += item.findings.length;
            const rolesNeeded = new Set(item.findings.map(f => f.role || 'panitera'));
            rolesNeeded.add('panitera');
            const staffInfo = extractStaffForHearing(item, rolesNeeded, tagRoles, findContact);
            for (const jid of staffInfo.mentions) allMentions.add(jid);
            for (const name of staffInfo.taggedNames) allTagged.add(name);
            for (const name of staffInfo.untaggedNames) allUntagged.add(name);

            if (staffInfo.recipients.length === 0) {
                addToBucket('__unassigned__', '👤 Belum Ada Petugas Terdaftar', item);
            } else {
                for (const rec of staffInfo.recipients) {
                    const header = rec.phone
                        ? `👤 @${rec.phone} (${rec.name} · ${rec.roleLabel})`
                        : `👤 ${rec.name} · ${rec.roleLabel} (WA belum diisi)`;
                    addToBucket(rec.key, header, item);
                }
            }
        }

        for (const bucket of staffBuckets.values()) {
            lines.push(bucket.headerText);
            bucket.items.forEach((item, index) => {
                if (isCompact) {
                    const timeLabel = item.jam_sidang_short ? ` (${item.jam_sidang_short})` : '';
                    lines.push(`  ${index + 1}. *${item.nomor_perkara}*${timeLabel}`);
                    lines.push(`     → Belum: ${compactTagsForItem(item)}`);
                } else {
                    const timeLabel = item.jam_sidang_short ? ` (${item.jam_sidang_short} WIB)` : '';
                    lines.push(`  ${index + 1}. *${item.nomor_perkara}*${timeLabel}${item.agenda ? ` — ${item.agenda}` : ''}`);
                    for (const finding of item.findings) {
                        lines.push(`     • ${finding.message}`);
                    }
                }
            });
            lines.push('');
        }
    } else {
        actionable.forEach((item, index) => {
            totalFindings += item.findings.length;
            const rolesNeeded = new Set(item.findings.map(f => f.role || 'panitera'));
            rolesNeeded.add('panitera');
            const staffInfo = extractStaffForHearing(item, rolesNeeded, tagRoles, findContact);
            for (const jid of staffInfo.mentions) allMentions.add(jid);
            for (const name of staffInfo.taggedNames) allTagged.add(name);
            for (const name of staffInfo.untaggedNames) allUntagged.add(name);

            if (isCompact) {
                const timeLabel = item.jam_sidang_short ? ` (${item.jam_sidang_short})` : '';
                lines.push(`${index + 1}. *${item.nomor_perkara}*${timeLabel}`);
                lines.push(`   → Belum: ${compactTagsForItem(item)}`);
                if (staffInfo.displayTokens.length > 0) {
                    lines.push(`   👤 ${staffInfo.displayTokens.join(', ')}`);
                }
            } else {
                const timeLabel = item.jam_sidang_short ? ` (${item.jam_sidang_short} WIB)` : '';
                lines.push(`${index + 1}. *${item.nomor_perkara}*${timeLabel}`);
                if (item.agenda) lines.push(`   Agenda: ${item.agenda}`);
                for (const finding of item.findings) {
                    lines.push(`   • ${finding.message}`);
                }
                if (staffInfo.displayTokens.length > 0) {
                    lines.push(`   Petugas: ${staffInfo.displayTokens.join(', ')}`);
                }
            }
            lines.push('');
        });
    }

    if (!omitFooter) {
        lines.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));
    }

    return {
        text: lines.join('\n').trimEnd(),
        mentions: Array.from(allMentions),
        findingCount: totalFindings,
        caseCount: actionable.length,
        taggedNames: Array.from(allTagged),
        untaggedNames: Array.from(allUntagged)
    };
}

module.exports = {
    RULE_META,
    DEFAULT_RULES,
    DEFAULT_SLOTS,
    DEFAULT_CONFIG,
    todayJakarta,
    currentTimeJakarta,
    formatIndoDate,
    formatShortIndoDate,
    shiftIsoDate,
    isWorkday,
    previousWorkday,
    addWorkdaysIso,
    normalizePhone,
    toWhatsAppJid,
    normalizeName,
    stripAcademicTitles,
    parseTimeHHMM,
    addMinutesToHHMM,
    summarizeFindingShort,
    resolveEscalationHeader,
    formatDashboardFooter,
    buildContactLookup,
    resolveStaffRecipients,
    isUpcomingHearing,
    evaluateHearing,
    evaluateHearingsSnapshot,
    formatWhatsAppAlert,
    isFinalDecisionAgenda,
    isWitnessPostponed,
    classifyCaseConfidentiality,
    requiresCaseAnonymization,
    parseHearingVisibility,
    evaluateHearingVisibility,
    extractSensitivePartyNames,
    detectLeakedPartyName,
    isSameDocumentFile,
    evaluateAnonymizationQuality,
    basUploadedDateJakarta
};
