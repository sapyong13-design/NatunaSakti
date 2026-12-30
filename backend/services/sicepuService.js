const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { isHoliday, HOLIDAY_MAP, HOLIDAYS_ALL } = require('../lib/holidays');
const {
    RULE_META,
    DEFAULT_RULES,
    DEFAULT_SLOTS,
    DEFAULT_CONFIG,
    todayJakarta,
    currentTimeJakarta,
    formatShortIndoDate,
    isWorkday,
    previousWorkday,
    addWorkdaysIso,
    shiftIsoDate,
    normalizePhone,
    toWhatsAppJid,
    normalizeName,
    stripAcademicTitles,
    parseTimeHHMM,
    resolveEscalationHeader,
    formatDashboardFooter,
    buildContactLookup,
    resolveStaffRecipients,
    evaluateHearingsSnapshot,
    formatWhatsAppAlert
} = require('../lib/sicepuRules');
const {
    AUDIT_CATEGORIES,
    AUDIT_RULE_META,
    DEFAULT_AUDIT_RULES,
    computeBhtSchedule,
    evaluateComprehensiveAudit,
    formatComprehensiveWhatsAppAlert,
    formatBhtMorningWhatsAppAlert,
    formatPersonalWhatsAppAlert,
    computeStaffComplianceStats
} = require('../lib/sicepuAudit');
const {
    MAX_PAGES,
    buildImageAlertCaption,
    compactHearingFindingsForCard,
    formatPersonCompact,
    formatPersonShortName,
    getRendererStatus,
    getRendererMetrics,
    renderSiCepuCardPng,
    renderSiCepuCardPages
} = require('../lib/sicepuCardRenderer');

const VALID_WA_FORMATS = new Set(['image', 'compact', 'detailed']);
const VALID_ALARM_DEADLINE_SCOPES = new Set(['due_today_only', 'due_and_overdue', 'all']);
const HEARING_RULE_LABEL_MAP = Object.fromEntries(RULE_META.map(r => [r.id, r.shortLabel || r.label]));

function extractCardStaffNames(staffSummary, staffRaw) {
    const fromSummary = role =>
        (Array.isArray(staffSummary?.[role]) ? staffSummary[role] : [])
            .map(p => p?.name)
            .filter(Boolean);
    const pSum = fromSummary('panitera');
    const jSum = fromSummary('jurusita');
    if (pSum.length > 0 || jSum.length > 0) {
        return { panitera: pSum, jurusita: jSum };
    }
    const fromRaw = role =>
        (Array.isArray(staffRaw?.[role]) ? staffRaw[role] : [])
            .map(p => p?.panitera_nama || p?.jurusita_nama || p?.name)
            .filter(Boolean);
    return { panitera: fromRaw('panitera'), jurusita: fromRaw('jurusita') };
}

function buildEvidenceChips(completed = [], findings = [], maxChips = 6) {
    const shortenChipLabel = raw => {
        const clean = String(raw || '').replace(/\s+/g, ' ').trim();
        if (!clean) return '';
        if (/e-doc bas|berita acara/i.test(clean)) return 'BAS';
        if (/dakwaan/i.test(clean)) return 'Dakwaan';
        if (/tuntutan/i.test(clean)) return 'Tuntutan';
        if (/putusan|amar/i.test(clean)) return 'Putusan';
        if (/anonim/i.test(clean)) return 'Anonim';
        if (/relaas/i.test(clean)) return 'Relaas';
        if (/court calendar|kalender/i.test(clean)) return 'Kalender';
        if (/saksi/i.test(clean)) return 'Saksi';
        if (/penundaan|jadwal tunda/i.test(clean)) return 'Tunda';
        if (/minutasi/i.test(clean)) return 'Minutasi';
        if (/bht/i.test(clean)) return 'BHT';
        if (/inzage/i.test(clean)) return 'Inzage';
        if (/arsip/i.test(clean)) return 'Arsip';
        return clean.slice(0, 14);
    };
    const seen = new Set();
    const missing = [];
    const done = [];
    for (const f of findings || []) {
        const lbl = shortenChipLabel(f?.ruleLabel || f?.label || f?.ruleId || '');
        if (!lbl) continue;
        const key = lbl.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        missing.push({ label: lbl, ok: false });
    }
    for (const c of completed || []) {
        const lbl = shortenChipLabel(typeof c === 'string' ? c : (c?.label || ''));
        if (!lbl) continue;
        const key = lbl.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        done.push({ label: lbl, ok: true });
    }
    return [...missing, ...done].slice(0, maxChips);
}

function formatSnapshotWibLabel(iso, fallbackNow = new Date()) {
    if (iso) {
        const parsed = new Date(iso);
        if (Number.isFinite(parsed.getTime())) {
            return `${currentTimeJakarta(parsed)} WIB`;
        }
    }
    return `${currentTimeJakarta(fallbackNow)} WIB`;
}

function mapHearingToCardRow(h) {
    const rawFindings = (h.findings || []).map(f => ({
        ruleLabel: HEARING_RULE_LABEL_MAP[f.ruleId] || f.ruleId || 'Temuan',
        severity: f.severity === 'warning' ? 'warning' : 'error',
        detail: f.message || '',
        urgent24h: Boolean(f.urgent24h)
    }));
    const findings = compactHearingFindingsForCard(rawFindings);
    const hasCrit = findings.some(f => f.severity === 'error');
    const hasUrgent = findings.some(f => f.urgent24h);
    return {
        nomor_perkara: h.nomor_perkara,
        urutan: h.urutan,
        jam: h.jam_sidang_short || '',
        sampaiJam: h.sampai_jam_short || '',
        ruangan: h.ruangan || '',
        agenda: h.agenda || '',
        severity: hasCrit ? 'error' : 'warning',
        ageStamp: hasUrgent ? 'URGENT < 6 JAM' : hasCrit ? 'BELUM UPDATE' : 'PERLU CEK',
        deadlineCountdown: hasUrgent ? 'URGENT < 6 jam' : '',
        evidenceChips: buildEvidenceChips(h.completed || [], findings),
        findings,
        staff: extractCardStaffNames(h.staffSummary, h.staff)
    };
}

function mapScheduleToCardRow(h) {
    return {
        nomor_perkara: h.nomor_perkara,
        urutan: h.urutan,
        jam: h.jam_sidang_short || '',
        sampaiJam: h.sampai_jam_short || '',
        ruangan: h.ruangan || '',
        agenda: h.agenda || '',
        upcoming: Boolean(h.upcoming),
        findingCount: Array.isArray(h.findings) ? h.findings.length : 0,
        staff: extractCardStaffNames(h.staffSummary, h.staff)
    };
}

function mapDetentionToCardRow(d) {
    return {
        nomor_perkara: d.nomor_perkara,
        maxSampai: d.maxSampai || '',
        dueLabel: d.dueLabel || '',
        severity: d.severity || 'critical',
        detail: d.detail || '',
        staff: extractCardStaffNames(d.staffSummary, d.staff)
    };
}

function mapMinutasiToCardRow(m) {
    return {
        nomor_perkara: m.nomor_perkara,
        tanggal_putusan: m.tanggal_putusan || '',
        limitDays: m.limitDays || 7,
        dueLabel: m.dueLabel || '',
        severity: m.severity || 'warning',
        detail: m.detail || '',
        staff: extractCardStaffNames(m.staffSummary, m.staff)
    };
}

function mapAppealToCardRow(a) {
    return {
        nomor_perkara: a.nomor_perkara,
        kind: a.kind || '',
        pnAsal: a.pnAsal || '',
        eventDate: a.eventDate || '',
        typeLabel: a.typeLabel || 'Upaya Hukum',
        dueLabel: a.dueLabel || '',
        severity: a.severity || 'warning',
        detail: a.detail || '',
        steps: Array.isArray(a.steps) ? a.steps : [],
        staff: extractCardStaffNames(a.staffSummary, a.staff)
    };
}

function normalizeCaseKey(raw) {
    return String(raw || '').trim().toLowerCase();
}

function extractPrimaryPpName(staffSummary, staff) {
    const names = extractCardStaffNames(staffSummary, staff);
    return Array.isArray(names.panitera) && names.panitera.length > 0 ? names.panitera[0] : '';
}

function mapAuditCaseToCardRow(entry, criticalOnly = false) {
    const sourceFindings = criticalOnly
        ? (entry.findings || []).filter(f => f.severity === 'critical' && f.actionable !== false)
        : (entry.findings || []);
    if (sourceFindings.length === 0) return null;
    const grouped = new Map();
    for (const f of sourceFindings) {
        const key = `${f.ruleId}::${f.detail}`;
        if (!grouped.has(key)) {
            grouped.set(key, {
                ruleLabel: f.ruleLabel || f.ruleId || 'Audit',
                severity: f.severity === 'critical' ? 'error' : 'warning',
                detail: f.detail || '',
                dueLabel: f.dueLabel || '',
                urgent24h: Boolean(f.urgent24h),
                repeatCount: 1
            });
        } else {
            const g = grouped.get(key);
            g.repeatCount += 1;
            if (f.urgent24h) g.urgent24h = true;
        }
    }
    const hasCrit = sourceFindings.some(f => f.severity === 'critical');
    const hasUrgent = sourceFindings.some(f => Boolean(f.urgent24h));
    const findings = Array.from(grouped.values()).slice(0, 6);
    return {
        nomor_perkara: entry.nomor_perkara,
        highestSeverity: hasCrit ? 'critical' : 'warning',
        urgent24h: hasUrgent,
        totalFindings: sourceFindings.length,
        ageStamp: hasUrgent
            ? 'SIDANG < 24J'
            : hasCrit
                ? `KRITIS · ${sourceFindings.length} POIN`
                : `PERINGATAN · ${sourceFindings.length} POIN`,
        evidenceChips: buildEvidenceChips(entry.completed || [], findings),
        findings,
        staff: extractCardStaffNames(entry.staffSummary, entry.staff)
    };
}

function mapBhtToCardRow(item) {
    return {
        nomor_perkara: item.nomor_perkara,
        putusDate: item.tanggal_putusan || '',
        tanggalBht: item.tanggal_bht || '',
        stage: item.stage,
        daysUntilBht: item.daysUntilBht,
        daysSinceBht: item.daysSinceBht,
        ruleLabel: item.ruleLabel || '',
        dueDate: item.bhtDueDate || '',
        arsipDueDate: item.arsipDueDate || '',
        tasks: Array.isArray(item.tasks) ? item.tasks : [],
        staff: extractCardStaffNames(item.staffSummary, item.staff)
    };
}

function mapBhtCompletedToCardRow(item) {
    return {
        nomor_perkara: item.nomor_perkara,
        tanggalBht: item.tanggal_bht || '',
        tanggalArsip: item.tanggal_masuk_arsip || '',
        hasArsip: Boolean(item.hasArsip),
        fullyComplete: item.fullyComplete !== false,
        ppName: extractPrimaryPpName(item.staffSummary, item.staff)
    };
}

function mapInzageCompletedToCardRow(item) {
    return {
        nomor_perkara: item.nomor_perkara,
        appealLevel: item.appealLevel || 'Banding',
        statusText: item.statusText || (item.notifyDate ? `Pemberitahuan ${formatShortIndoDate(item.notifyDate)}` : 'Sudah Inzage'),
        ppName: extractPrimaryPpName(item.staffSummary, item.staff)
    };
}

function mapBhtUpcomingToCardRow(u) {
    return {
        nomor_perkara: u.nomor_perkara,
        minutasi: Boolean(u.tanggal_minutasi),
        dueDate: u.bhtDueDate ? formatShortIndoDate(u.bhtDueDate) : '',
        daysUntilBht: u.daysUntilBht,
        ppName: extractPrimaryPpName(u.staffSummary, u.staff)
    };
}

function mapInzageToCardRow(item) {
    const permohonanDate = item.permohonanDate || item.permohonan_banding || '';
    return {
        nomor_perkara: item.nomor_perkara,
        appealLevel: item.appealLevel || 'Banding',
        permohonanDate,
        permohonanBanding: permohonanDate,
        dueCountdownLabel: item.dueCountdownLabel || '',
        workdaysElapsed: item.workdaysElapsed,
        remainingWorkdays: item.remainingWorkdays,
        stage: item.stage,
        tasks: Array.isArray(item.tasks) ? item.tasks : [],
        staff: extractCardStaffNames(item.staffSummary, item.staff)
    };
}

function mapInzageMonitoringToCardRow(item) {
    return {
        nomor_perkara: item.nomor_perkara,
        appealLevel: item.appealLevel || 'Banding',
        stage: item.stage || 'inzage_period',
        statusText: item.statusText || '',
        ppName: extractPrimaryPpName(item.staffSummary, item.staff)
    };
}

const READER_SCRIPT = path.join(__dirname, '../scripts/read-sipp-db.py');
const VALID_ROLES = new Set(['panitera', 'jurusita', 'hakim']);
const ADMIN_PIN_KEY = 'admin_pin_hash';

function hashPin(pin) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(pin), salt, 32).toString('hex');
    return `scrypt:${salt}:${derived}`;
}

function verifyPinHash(pin, stored) {
    if (!stored || typeof stored !== 'string') return false;
    const parts = stored.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, hashHex] = parts;
    try {
        const derived = crypto.scryptSync(String(pin), salt, 32);
        const expected = Buffer.from(hashHex, 'hex');
        if (derived.length !== expected.length) return false;
        return crypto.timingSafeEqual(derived, expected);
    } catch {
        return false;
    }
}

function defaultExecSipp(args) {
    return new Promise((resolve, reject) => {
        execFile(
            'python',
            [READER_SCRIPT, ...args],
            { encoding: 'utf8', windowsHide: true, timeout: 45000, maxBuffer: 16 * 1024 * 1024 },
            (error, stdout, stderr) => {
                if (error) {
                    const detail = String(stderr || '').trim();
                    return reject(new Error(detail || 'Pembacaan data Si Cepu dari SIPP gagal.'));
                }
                try {
                    resolve(JSON.parse(stdout));
                } catch (parseErr) {
                    reject(new Error(`Respons Si Cepu SIPP tidak valid: ${parseErr.message}`));
                }
            }
        );
    });
}

function createDefaultReader() {
    return {
        check: dates => defaultExecSipp(['--sicepu-check', ...dates]),
        singleCase: (nomor, date) => defaultExecSipp(['--sicepu-case', nomor, date]),
        audit: date => defaultExecSipp(['--sicepu-audit', date]),
        full: dates => defaultExecSipp(['--sicepu-full', ...dates]),
        staff: () => defaultExecSipp(['--sicepu-staff'])
    };
}

function isValidIsoDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

class SiCepuService {
    constructor({
        db,
        whatsappService,
        sippReader = null,
        getLastSyncAt = null,
        imageRenderer = renderSiCepuCardPng,
        syncReportsDir = null,
        fetchMisStatus = null,
        triggerQuickSync = null,
        fetchFn = null,
        allClearDebounceMs = 0,
        logger = console
    } = {}) {
        if (!db) throw new Error('db wajib diisi untuk SiCepuService');
        this.db = db;
        this.whatsappService = whatsappService || null;
        this.sippReader = sippReader || createDefaultReader();
        this.getLastSyncAt = getLastSyncAt || (() => null);
        this.imageRenderer = imageRenderer;
        this.syncReportsDir = syncReportsDir || null;
        this.fetchMisStatus = typeof fetchMisStatus === 'function' ? fetchMisStatus : null;
        this.triggerQuickSync = typeof triggerQuickSync === 'function' ? triggerQuickSync : null;
        this.fetchFn = typeof fetchFn === 'function' ? fetchFn : null;
        this.allClearDebounceMs = Math.max(0, Number(allClearDebounceMs) || 0);
        this.logger = logger;
        this.checkInFlight = null;
        this.checkInFlightDates = new Set();
        this.queuedCheckDates = new Set();
        this.lastPrunedDay = null;
        this.commandCooldowns = new Map();
        this.consecutiveSippFailures = 0;
        this.lastAdminAlertAt = new Map();
        this.activeHealthAlerts = new Set();
        this.dmSentDailyKeys = new Set();
        this.groupMembershipError = null;
        this.waDisconnectedSinceMs = null;
        this.pendingDisambiguations = new Map();
        this.pendingRegistrations = new Map();
        this.activeSlotLocks = new Set();
        this.consecutiveMediaFailures = 0;
        this.mediaCircuitOpenUntilMs = 0;
        this._allClearDebounceTimer = null;
        this._prewarmedSlotKeys = new Set();
        this._configCache = null;
        this._configVersion = 0;
        this._contactsCache = null;
        this._contactsVersion = 0;
        this._snapshotEvalCache = new Map();
        this._auditEvalCache = null;
        this._lastCheckByKey = new Map();
        this._senderRateWindows = new Map();
        this._commandsHandledDay = '';
        this._commandsHandledToday = 0;
        this._ensureSchema();
        this._wireLidStore();
    }

    _wireLidStore() {
        if (!this.whatsappService || typeof this.whatsappService.setLidStore !== 'function') return;
        this.whatsappService.setLidStore({
            loadAll: () => this.db.prepare('SELECT lid, phone FROM sicepu_lid_map').all(),
            save: (lid, phone) => {
                this.db.prepare(
                    `INSERT INTO sicepu_lid_map (lid, phone, updated_at) VALUES (?, ?, ?)
                     ON CONFLICT(lid) DO UPDATE SET phone = excluded.phone, updated_at = excluded.updated_at`
                ).run(String(lid), String(phone), new Date().toISOString());
            }
        });
    }

    _ensureSchema() {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS sicepu_config (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sicepu_contacts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                role TEXT NOT NULL,
                sipp_name TEXT NOT NULL,
                sipp_nip TEXT,
                phone TEXT,
                active INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL,
                UNIQUE(role, sipp_name)
            );

            CREATE TABLE IF NOT EXISTS sicepu_snapshots (
                target_date TEXT PRIMARY KEY,
                checked_at TEXT NOT NULL,
                hearing_count INTEGER NOT NULL DEFAULT 0,
                finding_count INTEGER NOT NULL DEFAULT 0,
                case_with_findings INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                error TEXT
            );

            CREATE TABLE IF NOT EXISTS sicepu_audit_snapshots (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                target_date TEXT NOT NULL,
                checked_at TEXT NOT NULL,
                total_findings INTEGER NOT NULL DEFAULT 0,
                total_cases INTEGER NOT NULL DEFAULT 0,
                critical_count INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                error TEXT
            );

            CREATE TABLE IF NOT EXISTS sicepu_alert_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                target_date TEXT NOT NULL,
                slot_id TEXT NOT NULL,
                slot_label TEXT,
                trigger_type TEXT NOT NULL,
                group_jid TEXT,
                group_name TEXT,
                status TEXT NOT NULL,
                finding_count INTEGER NOT NULL DEFAULT 0,
                case_count INTEGER NOT NULL DEFAULT 0,
                mentions_json TEXT,
                message_text TEXT,
                error TEXT,
                sent_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_sicepu_logs_date_slot
                ON sicepu_alert_logs(target_date, slot_id, trigger_type, status);
            CREATE INDEX IF NOT EXISTS idx_sicepu_logs_sent_at
                ON sicepu_alert_logs(sent_at DESC);

            CREATE TABLE IF NOT EXISTS sicepu_daily_stats (
                stat_date TEXT PRIMARY KEY,
                hearing_count INTEGER NOT NULL DEFAULT 0,
                active_hearing_count INTEGER NOT NULL DEFAULT 0,
                finding_count INTEGER NOT NULL DEFAULT 0,
                case_with_findings INTEGER NOT NULL DEFAULT 0,
                audit_cases INTEGER NOT NULL DEFAULT 0,
                audit_findings INTEGER NOT NULL DEFAULT 0,
                audit_critical INTEGER NOT NULL DEFAULT 0,
                all_clear INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sicepu_snoozes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                snooze_date TEXT NOT NULL,
                nomor_perkara TEXT NOT NULL,
                normalized_case TEXT NOT NULL,
                reason TEXT NOT NULL,
                created_by TEXT,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_sicepu_snoozes_date_case
                ON sicepu_snoozes(snooze_date, normalized_case);

            CREATE TABLE IF NOT EXISTS sicepu_lid_map (
                lid TEXT PRIMARY KEY,
                phone TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sicepu_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                target_date TEXT NOT NULL,
                slot_id TEXT NOT NULL,
                slot_label TEXT,
                scope TEXT,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                error TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_sicepu_outbox_status
                ON sicepu_outbox(status, expires_at);

            CREATE TABLE IF NOT EXISTS sicepu_bot_messages (
                stanza_id TEXT PRIMARY KEY,
                group_jid TEXT,
                target_date TEXT,
                cases_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
        `);

        const logCols = new Set(this.db.prepare('PRAGMA table_info(sicepu_alert_logs)').all().map(c => c.name));
        if (!logCols.has('fingerprint')) {
            this.db.exec('ALTER TABLE sicepu_alert_logs ADD COLUMN fingerprint TEXT');
        }
        if (!logCols.has('cases_json')) {
            this.db.exec('ALTER TABLE sicepu_alert_logs ADD COLUMN cases_json TEXT');
        }
        if (!logCols.has('provider_message_id')) {
            this.db.exec('ALTER TABLE sicepu_alert_logs ADD COLUMN provider_message_id TEXT');
        }
        const snoozeCols = new Set(this.db.prepare('PRAGMA table_info(sicepu_snoozes)').all().map(c => c.name));
        if (!snoozeCols.has('until_date')) {
            this.db.exec('ALTER TABLE sicepu_snoozes ADD COLUMN until_date TEXT');
        }
    }

    listSnoozes(date = null) {
        const target = isValidIsoDate(date) ? date : todayJakarta(new Date());
        return this.db
            .prepare(
                `SELECT id, snooze_date, COALESCE(until_date, snooze_date) AS until_date, nomor_perkara, normalized_case, reason, created_by, created_at
                 FROM sicepu_snoozes
                 WHERE snooze_date <= ? AND COALESCE(until_date, snooze_date) >= ?
                 ORDER BY id DESC`
            )
            .all(target, target);
    }

    addSnooze({ nomorPerkara, reason, createdBy = null, date = null, days = 1 } = {}) {
        const cleanCase = String(nomorPerkara || '').trim();
        if (!cleanCase) throw new Error('Nomor perkara untuk snooze wajib diisi.');
        const cleanReason = String(reason || '').trim().slice(0, 200);
        if (cleanReason.length < 3) throw new Error('Alasan tunda (snooze) minimal 3 karakter.');
        const snoozeDate = isValidIsoDate(date) ? date : todayJakarta(new Date());
        const clampedDays = Math.max(1, Math.min(5, Number.isInteger(Number(days)) ? Number(days) : 1));
        const untilDate = clampedDays > 1 ? addWorkdaysIso(snoozeDate, clampedDays - 1, this._isHolidayFn()) : snoozeDate;
        const norm = normalizeCaseKey(cleanCase);
        const nowIso = new Date().toISOString();
        this.db
            .prepare(
                'DELETE FROM sicepu_snoozes WHERE normalized_case = ? AND snooze_date <= ? AND COALESCE(until_date, snooze_date) >= ?'
            )
            .run(norm, untilDate, snoozeDate);
        const info = this.db
            .prepare(
                `INSERT INTO sicepu_snoozes (snooze_date, until_date, nomor_perkara, normalized_case, reason, created_by, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(snoozeDate, untilDate, cleanCase, norm, cleanReason, createdBy || null, nowIso);
        return this.db.prepare('SELECT id, snooze_date, COALESCE(until_date, snooze_date) AS until_date, nomor_perkara, normalized_case, reason, created_by, created_at FROM sicepu_snoozes WHERE id = ?').get(info.lastInsertRowid);
    }

    deleteSnoozeByCase(caseQuery, date = null) {
        const clean = String(caseQuery || '').trim();
        if (!clean) return { deleted: false, count: 0, nomor_perkara: null };
        const qNorm = normalizeCaseKey(clean);
        const qLower = clean.toLowerCase();
        const active = this.listSnoozes(date);
        const target =
            active.find(s => s.normalized_case === qNorm || s.nomor_perkara.toLowerCase() === qLower) ||
            active.find(s => s.nomor_perkara.toLowerCase().startsWith(`${qLower}/`)) ||
            active.find(s => s.nomor_perkara.toLowerCase().includes(qLower) || s.normalized_case.includes(qNorm));
        if (!target) return { deleted: false, count: 0, nomor_perkara: null };
        const res = this.deleteSnooze(target.id);
        return { deleted: res.deleted, count: res.deleted ? 1 : 0, id: target.id, nomor_perkara: target.nomor_perkara };
    }

    _autoExpireResolvedSnoozes(today, config, contacts, now = new Date()) {
        const active = this.listSnoozes(today);
        if (active.length === 0) return [];
        const evalData = this._evaluateDateSnapshot(today, config, contacts, now);
        const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
        const activeFindingCases = new Set();
        for (const h of evalData?.hearings || []) {
            if (!h.upcoming && Array.isArray(h.findings) && h.findings.length > 0) {
                activeFindingCases.add(normalizeCaseKey(h.nomor_perkara));
            }
        }
        if (auditEval) {
            for (const c of auditEval.byCase || []) {
                if ((c.findings || []).some(f => f.actionable !== false)) activeFindingCases.add(normalizeCaseKey(c.nomor_perkara));
            }
            for (const b of auditEval.bhtReminders || []) activeFindingCases.add(normalizeCaseKey(b.nomor_perkara));
            for (const z of auditEval.inzageReminders || []) activeFindingCases.add(normalizeCaseKey(z.nomor_perkara));
            for (const d of auditEval.detentionReminders || []) activeFindingCases.add(normalizeCaseKey(d.nomor_perkara));
            for (const m of auditEval.minutasiReminders || []) activeFindingCases.add(normalizeCaseKey(m.nomor_perkara));
            for (const a of auditEval.appealReminders || []) activeFindingCases.add(normalizeCaseKey(a.nomor_perkara));
        }
        const expired = [];
        for (const row of active) {
            if (!activeFindingCases.has(row.normalized_case)) {
                this.deleteSnooze(row.id);
                expired.push(row.nomor_perkara);
            }
        }
        return expired;
    }

    deleteSnooze(id) {
        const cleanId = Number(id);
        if (!Number.isInteger(cleanId) || cleanId <= 0) {
            throw new Error('ID snooze tidak valid.');
        }
        const info = this.db.prepare('DELETE FROM sicepu_snoozes WHERE id = ?').run(cleanId);
        return { deleted: info.changes > 0, id: cleanId };
    }

    _getSnoozedMap(date) {
        const map = new Map();
        for (const row of this.listSnoozes(date)) {
            map.set(row.normalized_case, row);
        }
        return map;
    }

    getAdminPinStatus() {
        const envPin = String(process.env.NATUNASAKTI_SICEPU_ADMIN_PIN || '').trim();
        if (envPin) return { configured: true, source: 'env' };
        const row = this.db.prepare('SELECT value FROM sicepu_config WHERE key = ?').get(ADMIN_PIN_KEY);
        if (row?.value) return { configured: true, source: 'db' };
        return { configured: false, source: 'none' };
    }

    verifyAdminPin(pin) {
        const candidate = String(pin ?? '').trim();
        const envPin = String(process.env.NATUNASAKTI_SICEPU_ADMIN_PIN || '').trim();
        if (envPin) {
            const a = Buffer.from(candidate);
            const b = Buffer.from(envPin);
            return a.length === b.length && crypto.timingSafeEqual(a, b);
        }
        const row = this.db.prepare('SELECT value FROM sicepu_config WHERE key = ?').get(ADMIN_PIN_KEY);
        if (!row?.value) return true;
        return verifyPinHash(candidate, row.value);
    }

    setAdminPin({ currentPin = '', newPin = '' } = {}) {
        const status = this.getAdminPinStatus();
        if (status.source === 'env') {
            throw new Error('PIN Admin dikunci melalui environment variable server.');
        }
        if (status.configured && !this.verifyAdminPin(currentPin)) {
            throw new Error('PIN Admin saat ini salah.');
        }
        const cleanNew = String(newPin || '').trim();
        if (cleanNew.length < 4 || cleanNew.length > 20) {
            throw new Error('PIN baru harus 4 sampai 20 karakter.');
        }
        const nowIso = new Date().toISOString();
        this.db
            .prepare(
                'INSERT INTO sicepu_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
            )
            .run(ADMIN_PIN_KEY, hashPin(cleanNew), nowIso);
        return this.getAdminPinStatus();
    }

    clearAdminPin(currentPin = '') {
        const status = this.getAdminPinStatus();
        if (status.source === 'env') {
            throw new Error('PIN Admin dari environment variable tidak dapat dihapus dari UI.');
        }
        if (status.configured && !this.verifyAdminPin(currentPin)) {
            throw new Error('PIN Admin saat ini salah.');
        }
        this.db.prepare('DELETE FROM sicepu_config WHERE key = ?').run(ADMIN_PIN_KEY);
        this._configCache = null;
        this._configVersion += 1;
        return this.getAdminPinStatus();
    }

    getConfig() {
        if (this._configCache) {
            return {
                ...this._configCache,
                custom_holidays: (this._configCache.custom_holidays || []).map(h => ({ ...h })),
                rules: { ...this._configCache.rules },
                audit_rules: { ...this._configCache.audit_rules },
                slots: (this._configCache.slots || []).map(s => ({ ...s })),
                tag_roles: [...(this._configCache.tag_roles || [])]
            };
        }
        const rows = this.db.prepare('SELECT key, value FROM sicepu_config WHERE key <> ?').all(ADMIN_PIN_KEY);
        const stored = {};
        for (const row of rows) {
            try {
                stored[row.key] = JSON.parse(row.value);
            } catch {
                stored[row.key] = row.value;
            }
        }
        const resolved = {
            ...DEFAULT_CONFIG,
            include_audit_in_alarm: false,
            ...stored,
            hearing_grace_minutes: Number.isFinite(Number(stored.hearing_grace_minutes))
                ? Math.max(0, Math.min(240, Number(stored.hearing_grace_minutes)))
                : DEFAULT_CONFIG.hearing_grace_minutes,
            dm_escalation_enabled: Boolean(stored.dm_escalation_enabled),
            smart_quote_bump_morning: Boolean(stored.smart_quote_bump_morning),
            auto_replace_old_alert: Boolean(stored.auto_replace_old_alert),
            single_image_summary: Boolean(stored.single_image_summary),
            quiet_verify_reaction: Boolean(stored.quiet_verify_reaction),
            dm_registered_only: stored.dm_registered_only !== undefined ? Boolean(stored.dm_registered_only) : DEFAULT_CONFIG.dm_registered_only,
            paused_until_date: isValidIsoDate(stored.paused_until_date) ? stored.paused_until_date : '',
            pause_reason: String(stored.pause_reason || '').trim(),
            wa_offline_webhook_url: String(stored.wa_offline_webhook_url || '').trim(),
            wa_offline_alert_minutes: Number.isFinite(Number(stored.wa_offline_alert_minutes))
                ? Math.max(1, Math.min(120, Math.round(Number(stored.wa_offline_alert_minutes))))
                : DEFAULT_CONFIG.wa_offline_alert_minutes,
            weekly_recap_positive_metrics_enabled:
                stored.weekly_recap_positive_metrics_enabled !== undefined
                    ? Boolean(stored.weekly_recap_positive_metrics_enabled)
                    : DEFAULT_CONFIG.weekly_recap_positive_metrics_enabled,
            custom_holidays: Array.isArray(stored.custom_holidays)
                ? stored.custom_holidays
                    .filter(item => item && isValidIsoDate(item.tanggal))
                    .map(item => ({
                        tanggal: item.tanggal,
                        nama: String(item.nama || 'Libur / Cuti Bersama').trim().slice(0, 120)
                    }))
                : [],
            alarm_deadline_scope: VALID_ALARM_DEADLINE_SCOPES.has(stored.alarm_deadline_scope)
                ? stored.alarm_deadline_scope
                : DEFAULT_CONFIG.alarm_deadline_scope,
            catchup_window_minutes: Number.isFinite(Number(stored.catchup_window_minutes))
                ? Math.max(0, Math.min(480, Math.round(Number(stored.catchup_window_minutes))))
                : DEFAULT_CONFIG.catchup_window_minutes,
            admin_it_phone: String(stored.admin_it_phone || '').trim(),
            rules: { ...DEFAULT_RULES, ...(stored.rules || {}) },
            audit_rules: { ...DEFAULT_AUDIT_RULES, ...(stored.audit_rules || {}) },
            slots: Array.isArray(stored.slots) ? stored.slots : DEFAULT_SLOTS.map(s => ({ ...s })),
            tag_roles: Array.isArray(stored.tag_roles) ? stored.tag_roles : [...DEFAULT_CONFIG.tag_roles]
        };
        this._configCache = resolved;
        return {
            ...resolved,
            custom_holidays: resolved.custom_holidays.map(h => ({ ...h })),
            rules: { ...resolved.rules },
            audit_rules: { ...resolved.audit_rules },
            slots: resolved.slots.map(s => ({ ...s })),
            tag_roles: [...resolved.tag_roles]
        };
    }

    updateConfig(patch = {}) {
        const current = this.getConfig();
        const next = { ...current };

        const booleanFields = [
            'enabled',
            'auto_send_enabled',
            'sync_full_cache',
            'only_after_hearing_time',
            'send_clean_summary',
            'include_audit_in_alarm',
            'include_prev_summary_in_morning',
            'notify_all_clear',
            'bot_commands_enabled',
            'dm_escalation_enabled',
            'smart_quote_bump_morning',
            'auto_replace_old_alert',
            'single_image_summary',
            'quiet_verify_reaction',
            'dm_registered_only',
            'weekly_recap_positive_metrics_enabled'
        ];
        for (const field of booleanFields) {
            if (patch[field] !== undefined) next[field] = Boolean(patch[field]);
        }

        if (patch.paused_until_date !== undefined) {
            const rawDate = String(patch.paused_until_date || '').trim();
            if (!rawDate) {
                next.paused_until_date = '';
            } else if (!isValidIsoDate(rawDate)) {
                throw new Error('Format tanggal jeda alarm harus YYYY-MM-DD.');
            } else {
                next.paused_until_date = rawDate;
            }
        }

        if (patch.pause_reason !== undefined) {
            next.pause_reason = String(patch.pause_reason || '').trim().slice(0, 160);
        }

        if (patch.wa_offline_webhook_url !== undefined) {
            const rawHook = String(patch.wa_offline_webhook_url || '').trim().slice(0, 400);
            if (rawHook && !/^https?:\/\//i.test(rawHook)) {
                throw new Error('URL webhook cadangan harus diawali http:// atau https://');
            }
            next.wa_offline_webhook_url = rawHook;
        }

        if (patch.wa_offline_alert_minutes !== undefined) {
            const mins = Number(patch.wa_offline_alert_minutes);
            if (!Number.isInteger(mins) || mins < 1 || mins > 120) {
                throw new Error('Batas waktu alert WA offline harus bilangan bulat 1–120 menit.');
            }
            next.wa_offline_alert_minutes = mins;
        }

        if (patch.hearing_grace_minutes !== undefined) {
            const grace = Number(patch.hearing_grace_minutes);
            if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
                throw new Error('Jeda setelah jam sidang selesai harus bilangan bulat 0–240 menit.');
            }
            next.hearing_grace_minutes = grace;
        }

        if (patch.admin_it_phone !== undefined) {
            const rawAdmin = String(patch.admin_it_phone || '').trim();
            if (!rawAdmin) {
                next.admin_it_phone = '';
            } else {
                const normalized = normalizePhone(rawAdmin);
                if (!normalized) {
                    throw new Error('Nomor WhatsApp Admin IT tidak valid (contoh: 081234567890).');
                }
                next.admin_it_phone = normalized;
            }
        }

        if (patch.wa_group_by !== undefined) {
            next.wa_group_by = patch.wa_group_by === 'case' ? 'case' : 'staff';
        }

        if (patch.custom_holidays !== undefined) {
            if (!Array.isArray(patch.custom_holidays)) {
                throw new Error('Daftar hari libur tambahan harus berupa array.');
            }
            const seen = new Set();
            const cleaned = [];
            for (const item of patch.custom_holidays) {
                const tanggal = typeof item === 'string' ? item.trim() : String(item?.tanggal || '').trim();
                if (!isValidIsoDate(tanggal) || seen.has(tanggal)) continue;
                seen.add(tanggal);
                const nama = typeof item === 'string'
                    ? 'Libur / Cuti Bersama Tambahan'
                    : String(item?.nama || 'Libur / Cuti Bersama Tambahan').trim().slice(0, 120);
                cleaned.push({ tanggal, nama });
            }
            cleaned.sort((a, b) => a.tanggal.localeCompare(b.tanggal));
            next.custom_holidays = cleaned.slice(0, 100);
        }

        if (patch.wa_format !== undefined) {
            next.wa_format = VALID_WA_FORMATS.has(patch.wa_format) ? patch.wa_format : 'image';
        }

        if (patch.alarm_deadline_scope !== undefined) {
            if (!VALID_ALARM_DEADLINE_SCOPES.has(patch.alarm_deadline_scope)) {
                throw new Error('Filter tenggat BHT/Inzage tidak valid (pilih due_today_only, due_and_overdue, atau all).');
            }
            next.alarm_deadline_scope = patch.alarm_deadline_scope;
        }

        if (patch.catchup_window_minutes !== undefined) {
            const cw = Number(patch.catchup_window_minutes);
            if (!Number.isInteger(cw) || cw < 0 || cw > 480) {
                throw new Error('Batas toleransi susulan harus bilangan bulat 0–480 menit.');
            }
            next.catchup_window_minutes = cw;
        }

        if (patch.dashboard_url !== undefined) {
            const url = String(patch.dashboard_url || '').trim().slice(0, 300);
            if (url && !/^https?:\/\//i.test(url)) {
                throw new Error('Tautan dashboard harus diawali http:// atau https://');
            }
            next.dashboard_url = url;
        }

        if (patch.sync_interval_minutes !== undefined) {
            const interval = Number(patch.sync_interval_minutes);
            if (!Number.isInteger(interval) || interval < 5 || interval > 60) {
                throw new Error('Interval sinkron harus bilangan bulat antara 5 sampai 60 menit.');
            }
            next.sync_interval_minutes = interval;
        }

        for (const field of ['work_start_hour', 'work_end_hour']) {
            if (patch[field] !== undefined) {
                const parsed = parseTimeHHMM(patch[field]);
                if (!parsed) throw new Error(`Format jam kerja ${field} tidak valid (gunakan HH:MM).`);
                next[field] = parsed;
            }
        }

        if (patch.group_jid !== undefined) {
            const jid = String(patch.group_jid || '').trim();
            if (jid && !jid.endsWith('@g.us')) {
                throw new Error('group_jid harus berupa ID grup WhatsApp (@g.us).');
            }
            next.group_jid = jid;
        }

        if (patch.group_name !== undefined) {
            next.group_name = String(patch.group_name || '').trim().slice(0, 200);
        }

        if (patch.tag_roles !== undefined) {
            if (!Array.isArray(patch.tag_roles)) {
                throw new Error('tag_roles harus berupa array.');
            }
            const roles = Array.from(new Set(patch.tag_roles.filter(r => VALID_ROLES.has(r))));
            next.tag_roles = roles;
        }

        if (patch.rules !== undefined) {
            if (!patch.rules || typeof patch.rules !== 'object') {
                throw new Error('rules harus berupa objek.');
            }
            const mergedRules = { ...current.rules };
            for (const key of Object.keys(DEFAULT_RULES)) {
                if (patch.rules[key] !== undefined) {
                    mergedRules[key] = Boolean(patch.rules[key]);
                }
            }
            next.rules = mergedRules;
        }

        if (patch.audit_rules !== undefined) {
            if (!patch.audit_rules || typeof patch.audit_rules !== 'object') {
                throw new Error('audit_rules harus berupa objek.');
            }
            const mergedAudit = { ...current.audit_rules };
            for (const key of Object.keys(DEFAULT_AUDIT_RULES)) {
                if (patch.audit_rules[key] !== undefined) {
                    mergedAudit[key] = Boolean(patch.audit_rules[key]);
                }
            }
            next.audit_rules = mergedAudit;
        }

        if (patch.slots !== undefined) {
            if (!Array.isArray(patch.slots)) {
                throw new Error('slots harus berupa array.');
            }
            const validScopes = new Set([
                'today',
                'prev_workday',
                'audit_all',
                'combined',
                'bht_morning',
                'inzage',
                'sidang_and_bht',
                'morning_schedule',
                'weekly_recap',
                'critical_only',
                'tomorrow',
                'bas_only',
                'putusan_only'
            ]);
            const seenIds = new Set();
            next.slots = patch.slots.map((slot, index) => {
                const time = parseTimeHHMM(slot?.time);
                if (!time) throw new Error(`Jam slot ke-${index + 1} tidak valid (gunakan HH:MM).`);
                const scope = validScopes.has(slot?.scope) ? slot.scope : 'today';
                const label = String(slot?.label || `Alarm ${time}`).trim().slice(0, 80) || `Alarm ${time}`;
                let id = String(slot?.id || `slot-${time.replace(':', '')}-${scope}`).trim();
                if (!id || seenIds.has(id)) {
                    id = `slot-${time.replace(':', '')}-${scope}-${index + 1}`;
                }
                seenIds.add(id);
                const days = Array.isArray(slot?.days)
                    ? Array.from(new Set(slot.days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6)))
                    : undefined;
                return { id, time, label, scope, ...(days && days.length > 0 ? { days } : {}), enabled: slot?.enabled !== false };
            });
        }

        const nowIso = new Date().toISOString();
        const upsert = this.db.prepare(
            'INSERT INTO sicepu_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
        );
        const tx = this.db.transaction(() => {
            for (const [key, value] of Object.entries(next)) {
                upsert.run(key, JSON.stringify(value), nowIso);
            }
        });
        tx();
        this._configCache = null;
        this._configVersion += 1;
        this._snapshotEvalCache.clear();
        this._auditEvalCache = null;
        return this.getConfig();
    }

    listContacts() {
        if (this._contactsCache) {
            return this._contactsCache.map(c => ({ ...c }));
        }
        const rows = this.db
            .prepare('SELECT id, role, sipp_name, sipp_nip, phone, active, updated_at FROM sicepu_contacts ORDER BY role ASC, sipp_name ASC')
            .all();
        this._contactsCache = rows;
        return rows.map(c => ({ ...c }));
    }

    _invalidateContactsCache() {
        this._contactsCache = null;
        this._contactsVersion += 1;
        this._snapshotEvalCache.clear();
        this._auditEvalCache = null;
    }

    upsertContact({ role = 'panitera', sipp_name, sipp_nip = null, phone = '', active = true } = {}) {
        const cleanRole = String(role || '').trim();
        if (!VALID_ROLES.has(cleanRole)) {
            throw new Error('Peran kontak harus panitera, jurusita, atau hakim.');
        }
        const cleanName = String(sipp_name || '').trim();
        if (!cleanName) throw new Error('Nama pegawai wajib diisi.');
        const rawPhone = String(phone || '').trim();
        const cleanPhone = rawPhone ? normalizePhone(rawPhone) : null;
        if (rawPhone && !cleanPhone) {
            throw new Error('Nomor WhatsApp tidak valid (contoh: 081234567890 atau 6281234567890).');
        }
        const cleanNip = sipp_nip ? String(sipp_nip).trim() : null;
        const nowIso = new Date().toISOString();
        this.db
            .prepare(
                `INSERT INTO sicepu_contacts (role, sipp_name, sipp_nip, phone, active, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT(role, sipp_name) DO UPDATE SET
                    sipp_nip = COALESCE(excluded.sipp_nip, sicepu_contacts.sipp_nip),
                    phone = excluded.phone,
                    active = excluded.active,
                    updated_at = excluded.updated_at`
            )
            .run(cleanRole, cleanName, cleanNip, cleanPhone, active ? 1 : 0, nowIso);
        this._invalidateContactsCache();
        return this.db
            .prepare('SELECT id, role, sipp_name, sipp_nip, phone, active, updated_at FROM sicepu_contacts WHERE role = ? AND sipp_name = ?')
            .get(cleanRole, cleanName);
    }

    updateContact(id, patch = {}) {
        const existing = this.db.prepare('SELECT * FROM sicepu_contacts WHERE id = ?').get(Number(id));
        if (!existing) throw new Error('Kontak tidak ditemukan.');

        const role = patch.role !== undefined ? String(patch.role).trim() : existing.role;
        if (!VALID_ROLES.has(role)) throw new Error('Peran kontak tidak valid.');

        const sippName = patch.sipp_name !== undefined ? String(patch.sipp_name || '').trim() : existing.sipp_name;
        if (!sippName) throw new Error('Nama pegawai wajib diisi.');

        const sippNip = patch.sipp_nip !== undefined ? (String(patch.sipp_nip || '').trim() || null) : existing.sipp_nip;

        let phone = existing.phone;
        if (patch.phone !== undefined) {
            const rawPhone = String(patch.phone || '').trim();
            phone = rawPhone ? normalizePhone(rawPhone) : null;
            if (rawPhone && !phone) {
                throw new Error('Nomor WhatsApp tidak valid (gunakan awalan 08 atau 628).');
            }
        }
        const active = patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active;
        const nowIso = new Date().toISOString();

        this.db
            .prepare(
                'UPDATE sicepu_contacts SET role = ?, sipp_name = ?, sipp_nip = ?, phone = ?, active = ?, updated_at = ? WHERE id = ?'
            )
            .run(role, sippName, sippNip, phone, active, nowIso, existing.id);

        this._invalidateContactsCache();
        return this.db
            .prepare('SELECT id, role, sipp_name, sipp_nip, phone, active, updated_at FROM sicepu_contacts WHERE id = ?')
            .get(existing.id);
    }

    deleteContact(id) {
        const result = this.db.prepare('DELETE FROM sicepu_contacts WHERE id = ?').run(Number(id));
        if (result.changes > 0) this._invalidateContactsCache();
        return { deleted: result.changes > 0 };
    }

    batchUpdateContacts(updates = []) {
        if (!Array.isArray(updates) || updates.length === 0) {
            return { updatedCount: 0, contacts: this.listContacts() };
        }
        const getStmt = this.db.prepare('SELECT id, sipp_name, phone, active FROM sicepu_contacts WHERE id = ?');
        const updStmt = this.db.prepare('UPDATE sicepu_contacts SET phone = ?, active = ?, updated_at = ? WHERE id = ?');
        const nowIso = new Date().toISOString();
        const prepared = [];

        for (const item of updates) {
            const idNum = Number(item?.id);
            if (!Number.isInteger(idNum) || idNum <= 0) {
                throw new Error('ID kontak tidak valid.');
            }
            const existing = getStmt.get(idNum);
            if (!existing) {
                throw new Error(`Kontak dengan ID ${idNum} tidak ditemukan.`);
            }
            let nextPhone = existing.phone;
            if (item.phone !== undefined) {
                const rawPhone = String(item.phone || '').trim();
                nextPhone = rawPhone ? normalizePhone(rawPhone) : null;
                if (rawPhone && !nextPhone) {
                    throw new Error(`Nomor WhatsApp ${existing.sipp_name} tidak valid (gunakan awalan 08 atau 628).`);
                }
            }
            const nextActive = item.active !== undefined ? (item.active ? 1 : 0) : existing.active;
            prepared.push({ id: idNum, phone: nextPhone, active: nextActive });
        }

        const tx = this.db.transaction(() => {
            for (const row of prepared) {
                updStmt.run(row.phone, row.active, nowIso, row.id);
            }
        });
        tx();

        this._invalidateContactsCache();
        return { updatedCount: prepared.length, contacts: this.listContacts() };
    }

    pruneOldRecords(now = new Date(), { force = false, snapshotRetentionDays = 45, logRetentionDays = 90, snoozeRetentionDays = 14, statsRetentionDays = 400 } = {}) {
        const today = todayJakarta(now);
        if (!force && this.lastPrunedDay === today) {
            return { skipped: true, reason: 'already_pruned_today' };
        }
        const shiftIsoDate = daysAgo => {
            const ms = Date.parse(`${today}T12:00:00Z`) - Number(daysAgo) * 86400000;
            return new Date(ms).toISOString().slice(0, 10);
        };
        const cutoffSnap = shiftIsoDate(snapshotRetentionDays);
        const cutoffLog = shiftIsoDate(logRetentionDays);
        const cutoffSnooze = shiftIsoDate(snoozeRetentionDays);
        const cutoffStats = shiftIsoDate(statsRetentionDays);

        let snapshotsDeleted = 0;
        let logsDeleted = 0;
        let snoozesDeleted = 0;
        let statsDeleted = 0;
        let outboxDeleted = 0;
        let botMsgsDeleted = 0;
        const outboxCutoffIso = new Date(now.getTime() - 24 * 3600000).toISOString();
        const botMsgCutoffIso = new Date(now.getTime() - 24 * 3600000).toISOString();

        const tx = this.db.transaction(() => {
            snapshotsDeleted = this.db.prepare('DELETE FROM sicepu_snapshots WHERE target_date < ?').run(cutoffSnap).changes;
            snoozesDeleted = this.db.prepare('DELETE FROM sicepu_snoozes WHERE snooze_date < ?').run(cutoffSnooze).changes;
            statsDeleted = this.db.prepare('DELETE FROM sicepu_daily_stats WHERE stat_date < ?').run(cutoffStats).changes;
            const logDateRes = this.db.prepare('DELETE FROM sicepu_alert_logs WHERE target_date < ?').run(cutoffLog).changes;
            const logCapRes = this.db
                .prepare('DELETE FROM sicepu_alert_logs WHERE id NOT IN (SELECT id FROM sicepu_alert_logs ORDER BY id DESC LIMIT 1500)')
                .run().changes;
            logsDeleted = logDateRes + logCapRes;
            outboxDeleted = this.db.prepare('DELETE FROM sicepu_outbox WHERE created_at < ?').run(outboxCutoffIso).changes;
            botMsgsDeleted = this.db.prepare('DELETE FROM sicepu_bot_messages WHERE created_at < ?').run(botMsgCutoffIso).changes;
        });
        tx();
        this.lastPrunedDay = today;
        this._pruneInMemoryCaches(now);
        return { skipped: false, snapshotsDeleted, logsDeleted, snoozesDeleted, statsDeleted, outboxDeleted, botMsgsDeleted };
    }

    _pruneInMemoryCaches(now = new Date()) {
        const nowMs = now instanceof Date ? now.getTime() : Number(now || Date.now());
        const today = todayJakarta(new Date(nowMs));
        for (const [k, ts] of this.commandCooldowns.entries()) {
            if (nowMs - Number(ts || 0) > 5 * 60000) this.commandCooldowns.delete(k);
        }
        for (const [k, item] of this.pendingRegistrations.entries()) {
            if (!item || Number(item.expiresAt || 0) <= nowMs) this.pendingRegistrations.delete(k);
        }
        for (const [k, ts] of this.lastAdminAlertAt.entries()) {
            if (nowMs - Number(ts || 0) > 48 * 3600000) this.lastAdminAlertAt.delete(k);
        }
        for (const k of this.dmSentDailyKeys) {
            if (!String(k).startsWith(`${today}:`)) this.dmSentDailyKeys.delete(k);
        }
        for (const [k, hits] of this._senderRateWindows.entries()) {
            const fresh = (hits || []).filter(t => nowMs - t < 120000);
            if (fresh.length === 0) this._senderRateWindows.delete(k);
            else this._senderRateWindows.set(k, fresh);
        }
        for (const [k, entry] of this._lastCheckByKey.entries()) {
            if (nowMs - Number(entry?.atMs || 0) > 60000) this._lastCheckByKey.delete(k);
        }
    }

    runWeeklyHousekeeping(now = new Date()) {
        const result = this.pruneOldRecords(now, { force: true });
        try {
            this.db.pragma('wal_checkpoint(TRUNCATE)');
        } catch {
            // In-memory or non-WAL SQLite databases ignore checkpoint.
        }
        return { ...result, checkpointed: true, ranAt: now.toISOString() };
    }

    getHolidayInfo(isoDate, config = null) {
        if (!isValidIsoDate(isoDate)) return null;
        const cfg = config || this.getConfig();
        const customMatch = (cfg.custom_holidays || []).find(h => h.tanggal === isoDate);
        if (customMatch) {
            return { tanggal: isoDate, nama: customMatch.nama || 'Libur Tambahan', tipe: 'custom' };
        }
        if (HOLIDAY_MAP[isoDate]) {
            return HOLIDAY_MAP[isoDate];
        }
        return null;
    }

    isEffectiveHoliday(isoDate, config = null) {
        return Boolean(this.getHolidayInfo(isoDate, config));
    }

    _isHolidayFn(config = null) {
        const cfg = config || this.getConfig();
        return isoDate => this.isEffectiveHoliday(isoDate, cfg);
    }

    listHolidays(now = new Date()) {
        const config = this.getConfig();
        const today = todayJakarta(now);
        const weekdayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const byDate = new Map();

        for (const h of HOLIDAYS_ALL) {
            if (!h?.tanggal || !isValidIsoDate(h.tanggal)) continue;
            byDate.set(h.tanggal, {
                tanggal: h.tanggal,
                nama: h.nama || 'Libur Nasional',
                tipe: h.tipe === 'cuti' ? 'cuti' : 'libur',
                source: 'skb',
                removable: false,
                skbNama: null
            });
        }

        for (const custom of config.custom_holidays || []) {
            if (!custom?.tanggal || !isValidIsoDate(custom.tanggal)) continue;
            const existing = byDate.get(custom.tanggal);
            byDate.set(custom.tanggal, {
                tanggal: custom.tanggal,
                nama: custom.nama || existing?.nama || 'Libur / Cuti Tambahan',
                tipe: 'custom',
                source: 'custom',
                removable: true,
                skbNama: existing ? existing.nama : null
            });
        }

        const holidays = Array.from(byDate.values())
            .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
            .map(item => {
                const day = new Date(`${item.tanggal}T12:00:00Z`).getUTCDay();
                return {
                    ...item,
                    year: Number(item.tanggal.slice(0, 4)),
                    weekday: weekdayNames[day] || '',
                    formattedDate: formatShortIndoDate(item.tanggal),
                    isWeekend: day === 0 || day === 6,
                    isToday: item.tanggal === today,
                    isPast: item.tanggal < today
                };
            });

        const years = Array.from(new Set(holidays.map(h => h.year))).sort((a, b) => a - b);
        const upcomingList = holidays.filter(h => h.tanggal >= today);
        const nextHoliday = upcomingList[0] || null;
        const counts = {
            total: holidays.length,
            libur: holidays.filter(h => h.tipe === 'libur').length,
            cuti: holidays.filter(h => h.tipe === 'cuti').length,
            custom: holidays.filter(h => h.source === 'custom').length,
            upcoming: upcomingList.length
        };

        return {
            today,
            isTodayWorkday: this.isEffectiveWorkday(today, config),
            todayHoliday: this.getHolidayInfo(today, config),
            years,
            counts,
            nextHoliday,
            holidays
        };
    }

    isEffectiveWorkday(isoDate, config = null) {
        if (!isValidIsoDate(isoDate)) return false;
        const day = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
        if (day === 0 || day === 6) return false;
        return !this.isEffectiveHoliday(isoDate, config);
    }

    isQuietHoursOrOffDay(now = new Date(), config = null) {
        const cfg = config || this.getConfig();
        const today = todayJakarta(now);
        if (!this.isEffectiveWorkday(today, cfg)) return true;
        const hhmm = currentTimeJakarta(now);
        const start = /^\d{2}:\d{2}$/.test(String(cfg.work_start_hour || '')) ? cfg.work_start_hour : '07:00';
        const end = /^\d{2}:\d{2}$/.test(String(cfg.work_end_hour || '')) ? cfg.work_end_hour : '17:30';
        return hhmm < start || hhmm > end;
    }

    _rememberBotMessage(stanzaId, groupJid, targetDate, activeCases = [], now = new Date()) {
        const cleanId = String(stanzaId || '').trim();
        if (!cleanId || !Array.isArray(activeCases) || activeCases.length === 0) return;
        const uniq = Array.from(new Set(activeCases.map(c => String(c || '').trim()).filter(Boolean))).slice(0, 50);
        if (uniq.length === 0) return;
        try {
            this.db.prepare(
                `INSERT INTO sicepu_bot_messages (stanza_id, group_jid, target_date, cases_json, created_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(stanza_id) DO UPDATE SET cases_json = excluded.cases_json, created_at = excluded.created_at`
            ).run(cleanId, groupJid || '', targetDate || '', JSON.stringify(uniq), now.toISOString());
        } catch {
            // Non-fatal context tracking failure.
        }
    }

    _lookupBotMessageCases(stanzaId, now = new Date()) {
        const cleanId = String(stanzaId || '').trim();
        if (!cleanId) return null;
        try {
            const row = this.db
                .prepare('SELECT cases_json, target_date, created_at FROM sicepu_bot_messages WHERE stanza_id = ?')
                .get(cleanId);
            if (!row) return null;
            const ageMs = now.getTime() - Date.parse(row.created_at || '');
            if (Number.isFinite(ageMs) && ageMs > 24 * 3600000) return null;
            const cases = JSON.parse(row.cases_json || '[]');
            return Array.isArray(cases) ? { cases, targetDate: row.target_date } : null;
        } catch {
            return null;
        }
    }

    _loadRawAuditPayload() {
        const row = this.db
            .prepare('SELECT target_date, checked_at, payload_json FROM sicepu_audit_snapshots WHERE id = 1')
            .get();
        if (!row?.payload_json) return { raw: { groups: {} }, checkedAt: row?.checked_at || null };
        try {
            const parsed = JSON.parse(row.payload_json);
            return { raw: parsed && typeof parsed === 'object' ? parsed : { groups: {} }, checkedAt: row.checked_at || null };
        } catch {
            return { raw: { groups: {} }, checkedAt: row.checked_at || null };
        }
    }

    _loadMonthHearingsMap(startIso, endIso, todayIso = todayJakarta(new Date())) {
        const map = new Map();
        const snapshotDates = new Set();
        const pushUnique = (iso, entry) => {
            if (!isValidIsoDate(iso)) return;
            if (!map.has(iso)) map.set(iso, []);
            const list = map.get(iso);
            const key = `${String(entry.nomor_perkara || '').trim().toLowerCase()}|${entry.jam || ''}`;
            if (list.some(item => `${String(item.nomor_perkara || '').trim().toLowerCase()}|${item.jam || ''}` === key)) return;
            list.push(entry);
        };

        try {
            const snapRows = this.db
                .prepare('SELECT target_date, payload_json FROM sicepu_snapshots WHERE target_date >= ? AND target_date <= ?')
                .all(startIso, endIso);
            for (const row of snapRows) {
                if (!isValidIsoDate(row.target_date)) continue;
                snapshotDates.add(row.target_date);
                try {
                    const parsed = JSON.parse(row.payload_json || '{"hearings":[]}');
                    const hearings = Array.isArray(parsed?.hearings) ? parsed.hearings : [];
                    for (const h of hearings) {
                        pushUnique(row.target_date, {
                            nomor_perkara: String(h.nomor_perkara || '').trim(),
                            jam: String(h.jam_sidang_short || h.jam_sidang || '').slice(0, 5),
                            agenda: String(h.agenda || '').trim(),
                            ruangan: String(h.ruangan || '').trim(),
                            source: 'snapshot'
                        });
                    }
                } catch {
                    // Ignore malformed snapshot JSON.
                }
            }
        } catch {
            // Ignore snapshot query errors in minimal fixtures.
        }

        try {
            const jadwalRows = this.db
                .prepare(
                    `SELECT nomor_perkara, substr(tanggal, 1, 10) AS target_date, jam, agenda, ruangan
                     FROM jadwal_sidang
                     WHERE tanggal IS NOT NULL AND substr(tanggal, 1, 10) >= ? AND substr(tanggal, 1, 10) <= ?
                     ORDER BY target_date ASC, jam ASC, nomor_perkara ASC`
                )
                .all(startIso, endIso);
            for (const r of jadwalRows) {
                const iso = String(r.target_date || '').slice(0, 10);
                if (!isValidIsoDate(iso)) continue;
                const existing = map.get(iso) || [];
                const canMergeFuture = iso > todayIso && existing.length === 0;
                if (snapshotDates.has(iso) && !canMergeFuture) continue;
                pushUnique(iso, {
                    nomor_perkara: String(r.nomor_perkara || '').trim(),
                    jam: String(r.jam || '').slice(0, 5),
                    agenda: String(r.agenda || '').trim(),
                    ruangan: String(r.ruangan || '').trim(),
                    source: 'jadwal_sidang'
                });
            }
        } catch {
            // jadwal_sidang table may not exist in lightweight test DBs.
        }

        for (const list of map.values()) {
            list.sort((a, b) => (a.jam || '99:99').localeCompare(b.jam || '99:99') || a.nomor_perkara.localeCompare(b.nomor_perkara));
        }
        return map;
    }

    _collectExactMonthDeadlines(rawAudit, startIso, endIso, isHolidayFn) {
        const result = new Map();
        const bump = (iso, field) => {
            if (!isValidIsoDate(iso) || iso < startIso || iso > endIso) return;
            if (!result.has(iso)) result.set(iso, { bht: 0, inzage: 0, detention: 0, minutasi: 0, total: 0 });
            const bucket = result.get(iso);
            bucket[field] = (bucket[field] || 0) + 1;
            bucket.total += 1;
        };
        const groups = rawAudit?.groups || {};
        const isClosedAppeal = (row, sendCol) => {
            if (!row) return true;
            if (row[sendCol] || row.tanggal_kirim || row.tanggal_cabut || row.tanggal_gugur) return true;
            const tms = String(row.tidak_memenuhi_syarat ?? '').trim().toLowerCase();
            return Boolean(tms && !['0', 't', 'tidak', 'false', 'null', 'n'].includes(tms));
        };

        for (const row of groups.post_decision || []) {
            if (!row.tanggal_bht) {
                const info = computeBhtSchedule(row, startIso, isHolidayFn);
                if (info && !info.cancelled && !info.hasAppeal && info.bhtDueDate) {
                    bump(info.bhtDueDate, 'bht');
                }
            }
            if (!row.tanggal_minutasi && isValidIsoDate(String(row.tanggal_putusan || '').slice(0, 10))) {
                const putusDate = String(row.tanggal_putusan).slice(0, 10);
                const isCrim = /\/pid\.|\/pid\/|\/prk\//i.test(String(row.nomor_perkara || '')) || Number(row.alur_perkara_id) >= 111;
                const minDue = shiftIsoDate(putusDate, isCrim ? 7 : 14);
                bump(minDue, 'minutasi');
            }
        }

        const appealDefs = [
            {
                rows: groups.appeals_banding || [],
                sendCol: 'pengiriman_berkas_banding',
                dateCol: 'permohonan_banding',
                hasInzage: r => Boolean(r.pemberitahuan_inzage || r.pemberitahuan_inzage_pembanding || r.pemberitahuan_inzage_terbanding || r.detil_inzage_date)
            },
            {
                rows: groups.appeals_kasasi || [],
                sendCol: 'pengiriman_berkas_kasasi',
                dateCol: 'permohonan_kasasi',
                hasInzage: r => Boolean(r.pemberitahuan_inzage_kasasi || r.pemberitahuan_inzage_pemohon_kasasi || r.pemberitahuan_inzage_termohon_kasasi || r.detil_inzage_date)
            },
            {
                rows: groups.appeals_pk || [],
                sendCol: 'pengiriman_berkas_pk',
                dateCol: 'permohonan_pk',
                hasInzage: r => Boolean(r.pemberitahuan_inzage_pk || r.pemberitahuan_inzage_pemohon_pk || r.pemberitahuan_inzage_termohon_pk || r.detil_inzage_date)
            }
        ];
        for (const def of appealDefs) {
            for (const row of def.rows) {
                if (isClosedAppeal(row, def.sendCol) || def.hasInzage(row)) continue;
                const permDate = String(row[def.dateCol] || '').slice(0, 10);
                if (!isValidIsoDate(permDate)) continue;
                const due = addWorkdaysIso(permDate, 7, isHolidayFn);
                bump(due, 'inzage');
            }
        }

        for (const row of [...(groups.active_detentions || []), ...(groups.appeal_detentions || [])]) {
            const maxDate = String(row.max_sampai || '').slice(0, 10);
            if (isValidIsoDate(maxDate)) bump(maxDate, 'detention');
        }
        return result;
    }

    _computeScheduleRuntimeStatus(now = new Date(), config = this.getConfig()) {
        const today = todayJakarta(now);
        const nowHHMM = currentTimeJakarta(now);
        const toMin = val => {
            const m = /^(\d{2}):(\d{2})$/.exec(String(val || ''));
            return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        };
        const formatCountdown = mins => {
            if (!Number.isFinite(mins) || mins <= 0) return 'sebentar lagi';
            const d = Math.floor(mins / 1440);
            const h = Math.floor((mins % 1440) / 60);
            const m = mins % 60;
            const bits = [];
            if (d > 0) bits.push(`${d} hari`);
            if (h > 0) bits.push(`${h} jam`);
            if (m > 0 && d === 0) bits.push(`${m} mnt`);
            return bits.length ? `dalam ${bits.join(' ')}` : 'sebentar lagi';
        };
        const nowMin = toMin(nowHHMM);
        const effectiveCatchUp = Number.isFinite(Number(config.catchup_window_minutes))
            ? Math.max(0, Math.min(480, Math.round(Number(config.catchup_window_minutes))))
            : 30;
        const enabledSlots = (Array.isArray(config.slots) ? config.slots : [])
            .filter(s => s && s.enabled && Number.isFinite(toMin(s.time)))
            .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));

        const todayLogsBySlot = new Map();
        try {
            const rows = this.db
                .prepare(
                    `SELECT slot_id, status FROM sicepu_alert_logs
                     WHERE target_date = ? AND trigger_type = 'scheduled' AND status IN ('sent', 'clean_skipped')`
                )
                .all(today);
            for (const r of rows) todayLogsBySlot.set(r.slot_id, r.status);
        } catch {
            // ignore in minimal fixtures
        }

        const isTodayWorkday = this.isEffectiveWorkday(today, config);
        const isTodayPaused = Boolean(config.paused_until_date && today <= config.paused_until_date);
        const todayWeekday = new Date(`${today}T12:00:00Z`).getUTCDay();

        const missedSlotsToday = [];
        if (isTodayWorkday && !isTodayPaused && Number.isFinite(nowMin)) {
            for (const slot of enabledSlots) {
                if (Array.isArray(slot.days) && slot.days.length > 0 && !slot.days.includes(todayWeekday)) continue;
                if (slot.scope === 'weekly_recap' && todayWeekday !== 5) continue;
                const slotMin = toMin(slot.time);
                if (nowMin > slotMin + effectiveCatchUp && !todayLogsBySlot.has(slot.id)) {
                    missedSlotsToday.push({
                        id: slot.id,
                        time: slot.time,
                        label: slot.label || slot.id,
                        scope: slot.scope,
                        passedMinutes: nowMin - slotMin
                    });
                }
            }
        }

        let nextAutoAction = null;
        if (config.enabled && config.auto_send_enabled && enabledSlots.length > 0 && Number.isFinite(nowMin)) {
            for (let offset = 0; offset <= 14; offset += 1) {
                const candidateDate = offset === 0 ? today : shiftIsoDate(today, offset);
                if (!this.isEffectiveWorkday(candidateDate, config)) continue;
                if (config.paused_until_date && candidateDate <= config.paused_until_date) continue;
                const weekday = new Date(`${candidateDate}T12:00:00Z`).getUTCDay();
                for (const slot of enabledSlots) {
                    if (Array.isArray(slot.days) && slot.days.length > 0 && !slot.days.includes(weekday)) continue;
                    if (slot.scope === 'weekly_recap' && weekday !== 5) continue;
                    const slotMin = toMin(slot.time);
                    if (offset === 0) {
                        if (todayLogsBySlot.has(slot.id)) continue;
                        if (slotMin <= nowMin) continue;
                    }
                    const minutesUntil = offset * 1440 + (slotMin - nowMin);
                    const formattedDate = formatShortIndoDate(candidateDate);
                    const countdownText = formatCountdown(minutesUntil);
                    const isToday = offset === 0;
                    const dayWord = isToday ? 'Hari ini' : offset === 1 ? 'Besok' : formattedDate;
                    nextAutoAction = {
                        date: candidateDate,
                        time: slot.time,
                        slotId: slot.id,
                        slotLabel: slot.label || slot.id,
                        scope: slot.scope,
                        isToday,
                        formattedDate,
                        minutesUntil,
                        countdownText,
                        shortLabel: isToday ? `${slot.time} WIB` : `${dayWord} ${slot.time} WIB`,
                        summaryText: `${dayWord}, ${slot.time} WIB (${countdownText})`
                    };
                    break;
                }
                if (nextAutoAction) break;
            }
        }

        return {
            catchupWindowMinutes: effectiveCatchUp,
            nextAutoAction,
            missedSlotsToday
        };
    }

    getBotSchedulePlan({ month = null, date = null, now = new Date() } = {}) {
        const today = todayJakarta(now);
        const validMonthParam = /^\d{4}-\d{2}$/.test(String(month || ''));
        const selectedDate = isValidIsoDate(date)
            ? date
            : validMonthParam
                ? (today.startsWith(month) ? today : `${month}-01`)
                : today;
        const monthKey = validMonthParam ? month : selectedDate.slice(0, 7);
        const yearNum = Number(monthKey.slice(0, 4));
        const monthNum = Number(monthKey.slice(5, 7));
        const daysInMonth = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
        const startIso = `${monthKey}-01`;
        const endIso = `${monthKey}-${String(daysInMonth).padStart(2, '0')}`;

        const config = this.getConfig();
        const isHolidayFn = this._isHolidayFn(config);
        const { raw: rawAudit, checkedAt: auditCheckedAt } = this._loadRawAuditPayload();
        const hearingsMap = this._loadMonthHearingsMap(startIso, endIso, today);
        const exactDeadlinesMap = this._collectExactMonthDeadlines(rawAudit, startIso, endIso, isHolidayFn);

        const alarmDeadlineScope = VALID_ALARM_DEADLINE_SCOPES.has(config.alarm_deadline_scope)
            ? config.alarm_deadline_scope
            : 'due_today_only';
        const rawBaselineAudit = evaluateComprehensiveAudit(rawAudit, config.audit_rules, {
            today,
            currentTime: '15:00',
            isHolidayFn
        });
        const { auditEval: baselineAudit } = this._filterAuditForAlarmScope(rawBaselineAudit, {
            targetDate: today,
            scopeMode: alarmDeadlineScope
        });
        const baselineActiveDeadlines =
            (baselineAudit.bhtReminders?.length || 0) +
            (baselineAudit.inzageReminders?.length || 0) +
            (baselineAudit.detentionReminders?.length || 0) +
            (baselineAudit.minutasiReminders?.length || 0) +
            (baselineAudit.appealReminders?.length || 0);

        const activeSlots = Array.isArray(config.slots) ? config.slots : [];
        const hasWeeklyRecapSlot = activeSlots.some(s => s.enabled && s.scope === 'weekly_recap');
        const autoReady = Boolean(config.enabled && config.auto_send_enabled);

        const days = [];
        for (let d = 1; d <= daysInMonth; d += 1) {
            const iso = `${monthKey}-${String(d).padStart(2, '0')}`;
            const weekday = new Date(`${iso}T12:00:00Z`).getUTCDay();
            const isWorkday = this.isEffectiveWorkday(iso, config);
            const holiday = this.getHolidayInfo(iso, config);
            const isPaused = Boolean(config.paused_until_date && iso >= today && iso <= config.paused_until_date);
            const hearingCount = (hearingsMap.get(iso) || []).length;
            const exactDueCount = exactDeadlinesMap.get(iso)?.total || 0;
            const hasWeeklyRecap = isWorkday && weekday === 5 && hasWeeklyRecapSlot;
            const offReason = !isWorkday
                ? (holiday || { tipe: 'weekend', nama: weekday === 0 ? 'Hari Minggu' : 'Hari Sabtu' })
                : isPaused
                    ? { tipe: 'paused', nama: config.pause_reason || 'Dijeda sementara' }
                    : null;

            let dayStatus = 'quiet_workday';
            if (!isWorkday) dayStatus = 'off';
            else if (isPaused) dayStatus = 'paused';
            else if (!autoReady) dayStatus = 'monitor_only';
            else if (hearingCount > 0 || exactDueCount > 0 || hasWeeklyRecap || (iso >= today && baselineActiveDeadlines > 0)) {
                dayStatus = 'active';
            }

            days.push({
                date: iso,
                dayNumber: d,
                weekday,
                isToday: iso === today,
                isPast: iso < today,
                isWorkday,
                holiday,
                isPaused,
                hearingCount,
                exactDueCount,
                hasWeeklyRecap,
                offReason,
                dayStatus
            });
        }

        const selWeekday = new Date(`${selectedDate}T12:00:00Z`).getUTCDay();
        const selIsWorkday = this.isEffectiveWorkday(selectedDate, config);
        const selHoliday = this.getHolidayInfo(selectedDate, config);
        const selIsPaused = Boolean(config.paused_until_date && selectedDate >= today && selectedDate <= config.paused_until_date);
        const selOffReason = !selIsWorkday
            ? (selHoliday || { tipe: 'weekend', nama: selWeekday === 0 ? 'Hari Minggu' : 'Hari Sabtu' })
            : selIsPaused
                ? { tipe: 'paused', nama: config.pause_reason || 'Dijeda sementara' }
                : null;
        const selectedDayMeta = days.find(d => d.date === selectedDate) || null;
        const selectedHearingsAll = hearingsMap.has(selectedDate)
            ? hearingsMap.get(selectedDate)
            : (this._loadMonthHearingsMap(selectedDate, selectedDate, today).get(selectedDate) || []);
        const prevWorkday = previousWorkday(selectedDate, isHolidayFn);
        const prevWorkdayHearingsCount = prevWorkday
            ? (hearingsMap.has(prevWorkday)
                ? hearingsMap.get(prevWorkday).length
                : (this._loadMonthHearingsMap(prevWorkday, prevWorkday, today).get(prevWorkday) || []).length)
            : 0;

        const rawSelectedAudit = evaluateComprehensiveAudit(rawAudit, config.audit_rules, {
            today: selectedDate,
            currentTime: '15:00',
            isHolidayFn
        });
        const { auditEval: selectedAudit, hiddenCount: hiddenDeadlinesCount } = this._filterAuditForAlarmScope(
            rawSelectedAudit,
            { targetDate: selectedDate, scopeMode: alarmDeadlineScope }
        );
        const deadlines = {
            bht: {
                count: selectedAudit.bhtReminders?.length || 0,
                items: (selectedAudit.bhtReminders || []).slice(0, 6).map(r => ({
                    nomor_perkara: r.nomor_perkara,
                    stage: r.stage,
                    dueDate: r.bhtDueDate,
                    exactToday: r.bhtDueDate === selectedDate,
                    label: r.tasks?.[0] || r.ruleLabel || 'Tindak lanjut BHT'
                }))
            },
            inzage: {
                count: selectedAudit.inzageReminders?.length || 0,
                items: (selectedAudit.inzageReminders || []).slice(0, 6).map(r => ({
                    nomor_perkara: r.nomor_perkara,
                    appealLevel: r.appealLevel || 'Banding',
                    dueDate: r.inzageDueDate,
                    exactToday: r.inzageDueDate === selectedDate,
                    label: r.dueCountdownLabel || `Hari ke-${r.workdaysElapsed || 0}/7hk`
                }))
            },
            detention: {
                count: selectedAudit.detentionReminders?.length || 0,
                items: (selectedAudit.detentionReminders || []).slice(0, 6).map(r => ({
                    nomor_perkara: r.nomor_perkara,
                    maxSampai: r.maxSampai,
                    exactToday: r.maxSampai === selectedDate,
                    label: r.dueLabel || 'Penahanan kritis'
                }))
            },
            minutasi: {
                count: selectedAudit.minutasiReminders?.length || 0,
                items: (selectedAudit.minutasiReminders || []).slice(0, 6).map(r => ({
                    nomor_perkara: r.nomor_perkara,
                    label: r.dueLabel || 'Tenggat minutasi'
                }))
            },
            appeals: {
                count: selectedAudit.appealReminders?.length || 0,
                items: (selectedAudit.appealReminders || []).slice(0, 6).map(r => ({
                    nomor_perkara: r.nomor_perkara,
                    label: `${r.typeLabel || 'Upaya Hukum'} · ${r.dueLabel || ''}`.trim()
                }))
            }
        };
        deadlines.totalCount =
            deadlines.bht.count +
            deadlines.inzage.count +
            deadlines.detention.count +
            deadlines.minutasi.count +
            deadlines.appeals.count;
        deadlines.exactDayCount = exactDeadlinesMap.get(selectedDate)?.total || 0;
        deadlines.hiddenFutureCount = hiddenDeadlinesCount;
        deadlines.hiddenDeadlinesCount = hiddenDeadlinesCount;
        deadlines.alarmDeadlineScope = alarmDeadlineScope;
        const prevDeadlinesPlan = prevWorkday
            ? this._buildDeadlinesForDate(rawSelectedAudit, prevWorkday, {
                today: selectedDate,
                scopeMode: alarmDeadlineScope
            })
            : { pendingCount: 0, completedCount: 0 };
        const selectedBhtCompletedCount = (rawSelectedAudit.bhtCompleted || []).filter(
            b => b && (b.bhtDueDate === selectedDate || b.tanggal_bht === selectedDate || b.tanggal_masuk_arsip === selectedDate)
        ).length;
        deadlines.bhtCompletedCount = selectedBhtCompletedCount;

        const deadlineParts = [];
        if (deadlines.detention.count > 0) deadlineParts.push(`${deadlines.detention.count} Tahanan`);
        if (deadlines.bht.count > 0) deadlineParts.push(`${deadlines.bht.count} BHT`);
        if (deadlines.inzage.count > 0) deadlineParts.push(`${deadlines.inzage.count} Inzage`);
        if (deadlines.minutasi.count > 0) deadlineParts.push(`${deadlines.minutasi.count} Minutasi`);
        if (deadlines.appeals.count > 0) deadlineParts.push(`${deadlines.appeals.count} Upaya Hukum`);

        const sentLogsBySlot = new Map();
        try {
            const logRows = this.db
                .prepare(
                    `SELECT slot_id, status, finding_count, case_count, sent_at, error
                     FROM sicepu_alert_logs
                     WHERE target_date = ? AND trigger_type IN ('scheduled', 'all_clear', 'health')
                     ORDER BY id ASC`
                )
                .all(selectedDate);
            for (const lr of logRows) {
                sentLogsBySlot.set(lr.slot_id, lr);
            }
        } catch {
            // Non-fatal in minimal fixtures.
        }

        const timeline = [];
        const runtimeStatus = this._computeScheduleRuntimeStatus(now, config);
        const nowHHMMPlan = currentTimeJakarta(now);
        const toMinPlan = val => {
            const m = /^(\d{2}):(\d{2})$/.exec(String(val || ''));
            return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        };
        const nowMinPlan = toMinPlan(nowHHMMPlan);
        const effectiveCatchUpPlan = runtimeStatus.catchupWindowMinutes;
        const sortedSlots = [...activeSlots].sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
        const offLabelText = selHoliday
            ? `${selHoliday.tipe === 'cuti' ? 'Cuti Bersama' : selHoliday.tipe === 'custom' ? 'Libur Lokal' : 'Libur Nasional'}: ${selHoliday.nama}`
            : (selOffReason?.nama || 'Akhir Pekan');

        for (const slot of sortedSlots) {
            if (Array.isArray(slot.days) && slot.days.length > 0 && !slot.days.includes(selWeekday)) {
                continue;
            }
            const actual = sentLogsBySlot.get(slot.id);
            const slotMinPlan = toMinPlan(slot.time);
            const isMissedToday = Boolean(
                selectedDate === today &&
                !actual &&
                slot.enabled &&
                selIsWorkday &&
                !selIsPaused &&
                Number.isFinite(nowMinPlan) &&
                Number.isFinite(slotMinPlan) &&
                nowMinPlan > slotMinPlan + effectiveCatchUpPlan &&
                !(slot.scope === 'weekly_recap' && selWeekday !== 5)
            );
            let status = 'skip_clean';
            let statusLabel = 'Senyap';
            let tone = 'muted';
            let reason = '';

            if (actual) {
                if (actual.status === 'sent') {
                    const sentWib = actual.sent_at ? formatSnapshotWibLabel(actual.sent_at, now) : '';
                    status = 'sent';
                    statusLabel = 'Sudah Terkirim';
                    tone = 'success';
                    reason = `Terkirim${sentWib ? ` ${sentWib}` : ''} (${actual.case_count || 0} perkara / ${actual.finding_count || 0} temuan).`;
                } else if (actual.status === 'clean_skipped') {
                    status = 'skip_clean';
                    statusLabel = 'Dilewati (Nihil)';
                    tone = 'muted';
                    reason = 'Sudah dicek — 0 temuan saat slot berjalan.';
                } else if (actual.status === 'failed') {
                    status = 'failed';
                    statusLabel = 'Gagal Kirim';
                    tone = 'danger';
                    reason = actual.error || 'Gagal mengirim ke WhatsApp.';
                }
            } else if (!slot.enabled) {
                status = 'skip_disabled';
                statusLabel = 'Slot Nonaktif';
                tone = 'muted';
                reason = 'Slot ini dimatikan di pengaturan.';
            } else if (!selIsWorkday) {
                status = 'skip_offday';
                statusLabel = 'Senyap (Libur)';
                tone = 'muted';
                reason = `Otomatis senyap — ${offLabelText}.`;
            } else if (selIsPaused) {
                status = 'skip_paused';
                statusLabel = 'Dijeda';
                tone = 'warn';
                reason = `Mode jeda aktif (${config.pause_reason || 'sementara'}).`;
            } else if (isMissedToday) {
                status = 'missed';
                statusLabel = 'Terlewat';
                tone = 'warn';
                reason = autoReady
                    ? `Jam ${slot.time} sudah lewat >${effectiveCatchUpPlan} mnt (tidak dikirim otomatis agar tidak spam). Klik Kirim Sekarang bila ingin susulan.`
                    : `Jam ${slot.time} sudah lewat hari ini (Mode Pantau aktif). Klik Kirim Sekarang untuk kirim manual.`;
            } else if (!autoReady) {
                status = 'skip_disabled';
                statusLabel = 'Mode Pantau';
                tone = 'muted';
                reason = 'Alarm WA otomatis nonaktif (hanya pantau di dashboard).';
            } else {
                const hCount = selectedHearingsAll.length;
                const dCount = deadlines.totalCount;
                switch (slot.scope) {
                    case 'morning_schedule':
                        if (hCount > 0) {
                            status = 'will_send';
                            statusLabel = 'Akan Kirim';
                            tone = 'accent';
                            reason = `Kirim jadwal ${hCount} sidang pagi ke grup.`;
                        } else {
                            status = 'skip_clean';
                            statusLabel = 'Senyap (0 sidang)';
                            tone = 'muted';
                            reason = 'Tidak ada jadwal sidang terdaftar → dilewati otomatis.';
                        }
                        break;
                    case 'bht_morning':
                        if (dCount > 0) {
                            status = 'will_send';
                            statusLabel = 'Akan Kirim';
                            tone = 'accent';
                            reason = `Pengingat ${deadlineParts.join(', ')}.`;
                        } else {
                            status = 'skip_clean';
                            statusLabel = 'Senyap jika nihil';
                            tone = 'muted';
                            reason = 'Belum ada BHT, Inzage, Tahanan, Minutasi, atau Upaya Hukum jatuh tempo.';
                        }
                        break;
                    case 'inzage':
                        if (deadlines.inzage.count > 0) {
                            status = 'will_send';
                            statusLabel = 'Akan Kirim';
                            tone = 'accent';
                            reason = `Pengingat ${deadlines.inzage.count} perkara Inzage Upaya Hukum.`;
                        } else {
                            status = 'skip_clean';
                            statusLabel = 'Senyap jika nihil';
                            tone = 'muted';
                            reason = 'Tidak ada tenggat Inzage yang perlu diingatkan.';
                        }
                        break;
                    case 'prev_workday':
                        status = 'conditional';
                        statusLabel = 'Siaga H-1';
                        tone = 'warn';
                        reason = `Cek sisa H-1 kerja (${formatShortIndoDate(prevWorkday)}: ${prevWorkdayHearingsCount} sidang · ${prevDeadlinesPlan.pendingCount} BHT/Inzage); kirim hanya jika belum lengkap.`;
                        break;
                    case 'sidang_and_bht':
                        if (hCount > 0 || dCount > 0) {
                            status = 'conditional';
                            statusLabel = slot.time >= '14:00' ? 'Siaga Sore' : 'Akan Kirim';
                            tone = slot.time >= '14:00' ? 'warn' : 'accent';
                            reason = slot.time >= '14:00'
                                ? `Pengingat ulang ${hCount} sidang + ${dCount} tenggat BHT/Inzage jika belum beres; otomatis dilewati bila sudah Tuntas sebelum ${slot.time}.`
                                : `Cek ${hCount} sidang + ${dCount} tenggat (${deadlineParts.join(', ') || 'BHT/Inzage'}); kirim gambar PNG jika ada temuan.`;
                        } else {
                            status = 'skip_clean';
                            statusLabel = 'Senyap jika nihil';
                            tone = 'muted';
                            reason = '0 sidang & 0 tenggat terprediksi pada tanggal ini.';
                        }
                        break;
                    case 'weekly_recap':
                        status = 'will_send';
                        statusLabel = 'Akan Kirim';
                        tone = 'accent';
                        reason = 'Kirim kartu Rekap Kepatuhan Mingguan tim PP.';
                        break;
                    default: {
                        if (hCount > 0 || dCount > 0) {
                            status = 'conditional';
                            statusLabel = 'Siaga Kirim';
                            tone = 'warn';
                            reason = `Cek ${hCount} sidang & ${dCount} tenggat (${slot.scope}); kirim hanya jika ada temuan.`;
                        } else {
                            status = 'skip_clean';
                            statusLabel = 'Senyap jika nihil';
                            tone = 'muted';
                            reason = `Tidak ada temuan awal terprediksi (${slot.scope}).`;
                        }
                        break;
                    }
                }
            }

            timeline.push({
                id: slot.id,
                time: slot.time,
                label: slot.label || slot.id,
                scope: slot.scope,
                status,
                statusLabel,
                tone,
                reason,
                isMissedToday,
                canPreview: Boolean(selIsWorkday && slot.enabled),
                previewMode: 'slot'
            });
        }

        if (selWeekday === 1 && normalizePhone(config.admin_it_phone)) {
            const actualMon = sentLogsBySlot.get('monday_health');
            let monStatus = selIsWorkday ? (config.enabled ? 'will_send' : 'skip_disabled') : 'skip_offday';
            let monLabel = selIsWorkday ? (config.enabled ? 'Akan Kirim' : 'Nonaktif') : 'Senyap (Libur)';
            let monTone = selIsWorkday && config.enabled ? 'accent' : 'muted';
            let monReason = selIsWorkday
                ? 'Kirim ringkasan kesehatan bot mingguan ke DM Admin IT.'
                : `Otomatis senyap — ${offLabelText}.`;
            if (actualMon?.status === 'sent') {
                monStatus = 'sent';
                monLabel = 'Sudah Terkirim';
                monTone = 'success';
                monReason = 'Digest kesehatan Senin sudah terkirim ke DM Admin IT.';
            }
            timeline.push({
                id: 'monday_health',
                time: '08:05',
                label: 'Digest Kesehatan Senin (DM Admin IT)',
                scope: 'health',
                status: monStatus,
                statusLabel: monLabel,
                tone: monTone,
                reason: monReason
            });
            timeline.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
        }

        const autoNotes = [];
        if (config.notify_all_clear) {
            autoNotes.push('Saat semua temuan hari itu tuntas (0), bot langsung kirim kartu hijau All-Clear & melewati slot 15:00/16:00.');
        }
        if (!autoReady) {
            autoNotes.push('Alarm WA otomatis sedang nonaktif — aktifkan di Pengaturan untuk mengirim sesuai rencana di atas.');
        } else if (!config.group_jid) {
            autoNotes.push('Grup WA tujuan belum dipilih di tab WhatsApp & Grup.');
        }

        return {
            month: monthKey,
            year: yearNum,
            monthNumber: monthNum,
            today,
            autoSendEnabled: Boolean(config.auto_send_enabled),
            botEnabled: Boolean(config.enabled),
            groupConfigured: Boolean(config.group_jid),
            alarmDeadlineScope,
            catchupWindowMinutes: runtimeStatus.catchupWindowMinutes,
            nextAutoAction: runtimeStatus.nextAutoAction,
            missedSlotsToday: runtimeStatus.missedSlotsToday,
            auditCheckedAt,
            days,
            selectedDay: {
                date: selectedDate,
                formattedDate: formatShortIndoDate(selectedDate),
                weekday: selWeekday,
                isToday: selectedDate === today,
                isPast: selectedDate < today,
                isWorkday: selIsWorkday,
                isPaused: selIsPaused,
                holiday: selHoliday,
                offReason: selOffReason,
                dayStatus: selectedDayMeta?.dayStatus || (selIsWorkday ? (autoReady ? 'active' : 'monitor_only') : 'off'),
                prevWorkday,
                prevWorkdayLabel: formatShortIndoDate(prevWorkday),
                prevWorkdayHearingsCount,
                hearings: selectedHearingsAll.slice(0, 25),
                totalHearings: selectedHearingsAll.length,
                deadlines,
                hiddenDeadlinesCount,
                alarmDeadlineScope,
                timeline,
                autoNotes,
                allClearFlow: {
                    enabled: Boolean(config.notify_all_clear),
                    available: selIsWorkday && !selIsPaused,
                    title: 'Jika Semua Tuntas (0 Temuan)',
                    summary: config.notify_all_clear
                        ? 'Begitu seluruh tunggakan beres di jam berapa pun, bot langsung kirim kartu hijau Tuntas & melewati pengingat 15:00.'
                        : 'Notifikasi Tuntas otomatis sedang dimatikan di pengaturan.'
                }
            }
        };
    }

    async previewPlannerSlot({ targetDate = null, slotId = null, slotTime = null, scope = null, mode = 'slot', now = new Date() } = {}) {
        const today = todayJakarta(now);
        const cleanDate = isValidIsoDate(targetDate) ? targetDate : today;
        const config = this.getConfig();
        const isHolidayFn = this._isHolidayFn(config);
        const isWorkday = this.isEffectiveWorkday(cleanDate, config);
        const holiday = this.getHolidayInfo(cleanDate, config);
        const isPaused = Boolean(config.paused_until_date && cleanDate >= today && cleanDate <= config.paused_until_date);
        const selWeekday = new Date(`${cleanDate}T12:00:00Z`).getUTCDay();
        const offReason = !isWorkday
            ? (holiday || { tipe: 'weekend', nama: selWeekday === 0 ? 'Hari Minggu' : 'Hari Sabtu' })
            : isPaused
                ? { tipe: 'paused', nama: config.pause_reason || 'Dijeda sementara' }
                : null;

        if (!isWorkday) {
            return {
                targetDate: cleanDate,
                slotId,
                slotTime: slotTime || '',
                mode,
                isProjected: cleanDate > today,
                willSend: false,
                silentReason: `Otomatis senyap sepanjang hari — ${offReason.nama}. Bot tidak mengirim pesan di akhir pekan, libur nasional, cuti bersama, atau libur lokal.`,
                offReason,
                findingCount: 0,
                caseCount: 0,
                caption: '',
                text: '',
                images: [],
                imageDataUrl: null,
                mentionsCount: 0,
                nextStepNote: 'Pengingat otomatis berlanjut di hari kerja efektif berikutnya.'
            };
        }

        const alarmDeadlineScope = VALID_ALARM_DEADLINE_SCOPES.has(config.alarm_deadline_scope)
            ? config.alarm_deadline_scope
            : 'due_today_only';
        const hearingsMap = this._loadMonthHearingsMap(cleanDate, cleanDate, today);
        const scheduledHearings = hearingsMap.get(cleanDate) || [];
        const { raw: rawAudit } = this._loadRawAuditPayload();
        const rawProjectedAudit = evaluateComprehensiveAudit(rawAudit, config.audit_rules, {
            today: cleanDate,
            currentTime: slotTime || '15:00',
            isHolidayFn
        });
        const { auditEval: projectedAudit, hiddenCount: projectedHiddenCount } = this._filterAuditForAlarmScope(
            rawProjectedAudit,
            { targetDate: cleanDate, scopeMode: alarmDeadlineScope }
        );
        const renderImages = async cardPayload => {
            if (typeof this.imageRenderer !== 'function' || !cardPayload) return [];
            try {
                const pages = await this._renderAlertPages({ cardPayload });
                return pages.map((p, idx) => ({
                    dataUrl: `data:image/png;base64,${p.buffer.toString('base64')}`,
                    width: p.width,
                    height: p.height,
                    pageNumber: p.pageNumber || idx + 1,
                    totalPages: p.totalPages || pages.length
                }));
            } catch (err) {
                this.logger.warn('[SiCepu-PlannerPreview] Gagal merender PNG:', err.message);
                return [];
            }
        };

        if (mode === 'all_clear') {
            const checkedWib = cleanDate === today ? `${currentTimeJakarta(now)} WIB` : '11:30 WIB';
            const detailText = scheduledHearings.length > 0
                ? `Seluruh tunggakan harian (${scheduledHearings.length} perkara bersidang, BHT, Inzage, Tahanan, & Minutasi) telah nihil/tuntas di SIPP (0 temuan).`
                : 'Seluruh tunggakan harian (BHT, Inzage, Tahanan, & Minutasi) telah nihil/tuntas di SIPP (0 temuan).';
            const text = `✅ *SI CEPU · Tuntas (${checkedWib})*\nSemua tunggakan SIPP hari ini sudah lengkap (0 temuan). Terima kasih!`;
            const allClearPayload = {
                title: 'SI CEPU · SEMUA ENTRI TUNTAS',
                subtitle: `${formatShortIndoDate(cleanDate)} · Konfirmasi Otomatis`,
                findingCount: 0,
                caseCount: 0,
                firstKpiLabel: 'Perkara Bersidang',
                firstKpiValue: scheduledHearings.length,
                secondKpiLabel: 'Temuan Aktif',
                secondKpiValue: 0,
                thirdKpiLabel: 'Data SIPP',
                thirdKpiValue: checkedWib,
                sippCheckedAt: checkedWib,
                badgeText: 'TUNTAS · 0 TEMUAN',
                badgeTone: 'ok',
                allClearDetail: detailText,
                tomorrowPreview: alarmDeadlineScope === 'all' ? this._computeTomorrowPreview(projectedAudit) : '',
                checkedAt: checkedWib,
                dashboardUrl: config.dashboard_url || '',
                sections: []
            };
            const images = await renderImages(allClearPayload);
            return {
                targetDate: cleanDate,
                slotId: 'all_clear',
                slotTime: checkedWib.replace(/\s*WIB$/i, ''),
                slotLabel: 'Notifikasi Tuntas Otomatis (All-Clear)',
                scope: 'all_clear',
                mode: 'all_clear',
                isProjected: true,
                willSend: Boolean(config.notify_all_clear && !isPaused),
                silentReason: isPaused
                    ? `Mode jeda aktif (${config.pause_reason || 'sementara'}).`
                    : (!config.notify_all_clear ? 'Notifikasi Tuntas otomatis sedang dimatikan.' : ''),
                findingCount: 0,
                caseCount: 0,
                hiddenDeadlinesCount: projectedHiddenCount,
                alarmDeadlineScope,
                caption: text,
                text,
                images,
                imageDataUrl: images[0]?.dataUrl || null,
                mentionsCount: 0,
                nextStepNote: 'Dikirim seketika saat semua tunggakan hari itu mencapai 0 temuan. Jika terjadi sebelum 15:00, pengingat sore otomatis dilewati.'
            };
        }

        const matchedSlot = (config.slots || []).find(s => s.id === slotId) || null;
        const effectiveTime = /^\d{2}:\d{2}$/.test(String(slotTime || '')) ? slotTime : (matchedSlot?.time || '08:00');
        const effectiveScope = scope || matchedSlot?.scope || 'sidang_and_bht';
        const effectiveLabel = matchedSlot?.label || (effectiveTime >= '14:00' ? 'Pengingat Sore (Jika Belum Tuntas)' : 'Pengingat Pagi (Sidang, BHT & Inzage)');
        const nowTimeJakarta = currentTimeJakarta(now);
        const simNow = cleanDate === today
            ? (effectiveTime > nowTimeJakarta ? new Date(`${cleanDate}T${effectiveTime}:00+07:00`) : now)
            : new Date(`${cleanDate}T${effectiveTime}:00+07:00`);
        const snapRow = this.db.prepare('SELECT target_date FROM sicepu_snapshots WHERE target_date = ?').get(cleanDate);

        if (snapRow?.target_date) {
            const contacts = this.listContacts();
            const rawEvalAtSim = this._evaluateDateSnapshot(cleanDate, config, contacts, simNow);
            const allHearingsAtSim = rawEvalAtSim.hearings || [];
            const upcomingHearingsAtSim = allHearingsAtSim.filter(h => h.upcoming);
            const hearingContext = {
                totalToday: allHearingsAtSim.length,
                shownInCard: allHearingsAtSim.filter(h => !h.upcoming && Array.isArray(h.findings) && h.findings.length > 0).length,
                cleanCount: allHearingsAtSim.filter(h => !h.upcoming && (!Array.isArray(h.findings) || h.findings.length === 0)).length,
                upcomingCount: upcomingHearingsAtSim.length,
                upcomingList: upcomingHearingsAtSim.slice(0, 5).map(h => ({
                    nomor_perkara: h.nomor_perkara,
                    jam: h.jam_sidang_short || (h.jam_sidang ? String(h.jam_sidang).slice(0, 5) : '--:--')
                }))
            };
            const realPreview = await this.previewAlertWithMedia({
                targetDate: cleanDate,
                slotId: matchedSlot?.id || slotId || null,
                scope: effectiveScope,
                format: 'image',
                now: simNow
            });
            const willSendReal = !isPaused && Boolean(config.enabled && config.auto_send_enabled) && realPreview.findingCount > 0;
            return {
                targetDate: cleanDate,
                slotId: matchedSlot?.id || slotId || '',
                slotTime: effectiveTime,
                slotLabel: realPreview.slotLabel || effectiveLabel,
                scope: realPreview.scope || effectiveScope,
                mode: 'slot',
                isProjected: false,
                willSend: willSendReal,
                silentReason: isPaused
                    ? `Mode jeda aktif (${config.pause_reason || 'sementara'}).`
                    : (!config.auto_send_enabled
                        ? 'Mode Pantau aktif — aktifkan Alarm Otomatis agar bot mengirim sesuai jam ini.'
                        : (realPreview.findingCount === 0 ? '0 temuan saat ini — bot tetap senyap (anti-spam).' : '')),
                findingCount: realPreview.findingCount || 0,
                caseCount: realPreview.caseCount || 0,
                hearingContext,
                hiddenDeadlinesCount: Number(realPreview.hiddenDeadlinesCount ?? projectedHiddenCount ?? 0),
                alarmDeadlineScope,
                caption: realPreview.caption || realPreview.text || '',
                text: realPreview.text || realPreview.caption || '',
                images: realPreview.images || [],
                imageDataUrl: realPreview.imageDataUrl || null,
                mentionsCount: Array.isArray(realPreview.mentions) ? realPreview.mentions.length : 0,
                nextStepNote: effectiveTime >= '14:00'
                    ? 'Slot sore ini otomatis dilewati jika seluruh tunggakan sudah beres (Tuntas) sebelum jam ini.'
                    : 'Jika semua perkara di atas selesai sebelum 15:00, bot langsung kirim kartu hijau Tuntas & melewati pengingat 15:00.'
            };
        }

        // Future date projection without snapshot yet: build realistic PNG card from scheduled hearings + projected audit deadlines
        const contacts = this.listContacts();
        const bhtItems = (projectedAudit.bhtReminders || []).slice(0, 6);
        const inzageItems = (projectedAudit.inzageReminders || []).slice(0, 6);
        const detItems = (projectedAudit.detentionReminders || []).slice(0, 4);
        const minItems = (projectedAudit.minutasiReminders || []).slice(0, 4);
        const hearingRows = scheduledHearings.slice(0, 6).map(h => ({
            nomor_perkara: h.nomor_perkara,
            jam: h.jam || '--:--',
            agenda: h.agenda || 'Agenda sidang terjadwal',
            findings: [{ ruleLabel: 'Proyeksi', message: 'Akan dicek kelengkapan BAS/tunda/dokumen setelah jam sidang' }],
            staff: { panitera: [], jurusita: [] }
        }));
        const sections = [];
        if (effectiveScope === 'morning_schedule' || hearingRows.length > 0) {
            sections.push({
                title: `PROYEKSI JADWAL SIDANG (${scheduledHearings.length})`,
                tone: 'accent',
                rows: hearingRows.map(h => ({
                    nomor_perkara: h.nomor_perkara,
                    subline: `${h.jam} WIB · ${h.agenda}`,
                    chips: [{ label: 'Sidang', ok: false }],
                    badge: 'TERJADWAL',
                    badgeTone: 'info',
                    detail: 'Dicek otomatis 30 mnt setelah jam sidang lewat',
                    staff: h.staff
                }))
            });
        }
        if (effectiveScope !== 'morning_schedule' && (bhtItems.length > 0 || inzageItems.length > 0)) {
            const bhtMapped = bhtItems.map(item => mapBhtToCardRow({ ...item, staffSummary: this._attachStaffSummary(item.staff, contacts) }));
            const inzMapped = inzageItems.map(item => mapInzageToCardRow({ ...item, staffSummary: this._attachStaffSummary(item.staff, contacts) }));
            if (bhtMapped.length > 0) {
                sections.push({ title: `TENGGAT BHT (${projectedAudit.bhtReminders.length})`, tone: 'warn', kind: 'bht', rows: bhtMapped });
            }
            if (inzMapped.length > 0) {
                sections.push({ title: `INZAGE UPAYA HUKUM (${projectedAudit.inzageReminders.length})`, tone: 'accent', kind: 'inzage', rows: inzMapped });
            }
        }
        const totalProjectedCases = scheduledHearings.length + (projectedAudit.bhtReminders?.length || 0) + (projectedAudit.inzageReminders?.length || 0);
        const totalProjectedFindings = totalProjectedCases + detItems.length + minItems.length;
        const headerTitle = effectiveTime >= '14:00' ? '⏰ *SI CEPU · PENGINGAT SORE*' : '📌 *SI CEPU · PENGINGAT PAGI*';
        const caption = buildImageAlertCaption({
            headerTitle,
            targetDate: cleanDate,
            slotLabel: `${effectiveTime} WIB · Simulasi Proyeksi`,
            sippCheckedAt: `${effectiveTime} WIB`,
            findingCount: totalProjectedFindings,
            caseCount: totalProjectedCases,
            mentions: [],
            dashboardUrl: config.dashboard_url || ''
        });
        const cardPayload = {
            title: effectiveTime >= '14:00' ? 'SI CEPU · PROYEKSI SORE' : 'SI CEPU · PROYEKSI PAGI',
            subtitle: `${formatShortIndoDate(cleanDate)} · ${effectiveTime} WIB (Simulasi Proyeksi)`,
            targetDate: cleanDate,
            findingCount: totalProjectedFindings,
            caseCount: totalProjectedCases,
            firstKpiLabel: 'Jadwal Sidang',
            firstKpiValue: scheduledHearings.length,
            secondKpiLabel: 'BHT / Inzage',
            secondKpiValue: (projectedAudit.bhtReminders?.length || 0) + (projectedAudit.inzageReminders?.length || 0),
            thirdKpiLabel: 'Tahanan / Min.',
            thirdKpiValue: detItems.length + minItems.length,
            sippCheckedAt: `${effectiveTime} WIB`,
            badgeText: totalProjectedFindings > 0 ? 'SIMULASI PROYEKSI' : 'TERPREDIKSI NIHIL',
            badgeTone: totalProjectedFindings > 0 ? 'warn' : 'ok',
            checkedAt: `${effectiveTime} WIB`,
            dashboardUrl: config.dashboard_url || '',
            sections
        };
        const images = totalProjectedFindings > 0 || scheduledHearings.length > 0 ? await renderImages(cardPayload) : [];
        return {
            targetDate: cleanDate,
            slotId: matchedSlot?.id || slotId || '',
            slotTime: effectiveTime,
            slotLabel: effectiveLabel,
            scope: effectiveScope,
            mode: 'slot',
            isProjected: true,
            willSend: !isPaused && Boolean(config.enabled && config.auto_send_enabled) && totalProjectedFindings > 0,
            silentReason: isPaused
                ? `Mode jeda aktif (${config.pause_reason || 'sementara'}).`
                : (!config.auto_send_enabled
                    ? 'Mode Pantau aktif — aktifkan Otomatis (08:00 & 15:00) agar bot mengirim di jam ini.'
                    : (totalProjectedFindings === 0 ? 'Tidak ada sidang atau tenggat terprediksi — bot akan senyap.' : '')),
            findingCount: totalProjectedFindings,
            caseCount: totalProjectedCases,
            hearingContext: {
                totalToday: scheduledHearings.length,
                shownInCard: Math.min(scheduledHearings.length, 6),
                cleanCount: 0,
                upcomingCount: 0,
                upcomingList: []
            },
            hiddenDeadlinesCount: projectedHiddenCount,
            alarmDeadlineScope,
            caption,
            text: caption,
            images,
            imageDataUrl: images[0]?.dataUrl || null,
            mentionsCount: 0,
            nextStepNote: effectiveTime >= '14:00'
                ? 'Slot sore ini otomatis dilewati bila seluruh tunggakan sudah beres sebelum 15:00.'
                : 'Bila semua perkara di atas selesai sebelum 15:00, bot langsung kirim kartu hijau Tuntas & melewati pengingat 15:00.'
        };
    }

    _enqueueOutbox({ targetDate, slotId, slotLabel, scope, error = '', now = new Date(), ttlHours = 2 }) {
        const existing = this.db
            .prepare(
                `SELECT id FROM sicepu_outbox
                 WHERE target_date = ? AND slot_id = ? AND status = 'pending'
                 LIMIT 1`
            )
            .get(targetDate, slotId);
        if (existing) return existing.id;
        const createdAt = now.toISOString();
        const expiresAt = new Date(now.getTime() + ttlHours * 3600000).toISOString();
        const info = this.db
            .prepare(
                `INSERT INTO sicepu_outbox (target_date, slot_id, slot_label, scope, created_at, expires_at, status, error)
                 VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
            )
            .run(targetDate, slotId, slotLabel || slotId, scope || '', createdAt, expiresAt, String(error || '').slice(0, 240));
        return Number(info.lastInsertRowid);
    }

    async flushOutbox(now = new Date()) {
        const config = this.getConfig();
        const today = todayJakarta(now);
        if (!config.enabled || !config.auto_send_enabled || !this.isEffectiveWorkday(today, config)) {
            return { skipped: true, reason: 'off_day_or_disabled', sent: 0 };
        }
        if (!this.whatsappService?.isConnected()) {
            return { skipped: true, reason: 'wa_offline', sent: 0 };
        }
        const nowIso = now.toISOString();
        this.db.prepare(`UPDATE sicepu_outbox SET status = 'expired' WHERE status = 'pending' AND expires_at < ?`).run(nowIso);
        const pending = this.db
            .prepare(`SELECT * FROM sicepu_outbox WHERE status = 'pending' AND target_date = ? ORDER BY id ASC`)
            .all(today);
        let sent = 0;
        let cancelled = 0;
        for (const item of pending) {
            try {
                // #12 Smart outbox replay: cancel stale queued reminders if today's findings are already clear
                const scopeForItem = item.scope || null;
                if (['today', 'sidang_and_bht', 'bht_morning'].includes(scopeForItem || 'sidang_and_bht')) {
                    const previewCheck = this.previewAlert({
                        targetDate: item.target_date,
                        slotId: item.slot_id,
                        scope: scopeForItem,
                        now
                    });
                    if (Number(previewCheck?.findingCount || 0) === 0) {
                        this.db.prepare(`UPDATE sicepu_outbox SET status = 'cancelled_already_clear', error = ? WHERE id = ?`).run(
                            'Sudah tuntas sebelum WA tersambung kembali',
                            item.id
                        );
                        cancelled += 1;
                        continue;
                    }
                }
                const outcome = await this.sendAlert({
                    targetDate: item.target_date,
                    slotId: item.slot_id,
                    slotLabel: item.slot_label,
                    scope: item.scope || null,
                    triggerType: 'scheduled',
                    now
                });
                if (outcome?.sent) {
                    this.db.prepare(`UPDATE sicepu_outbox SET status = 'sent' WHERE id = ?`).run(item.id);
                    sent += 1;
                } else {
                    this.db.prepare(`UPDATE sicepu_outbox SET status = 'cancelled', error = ? WHERE id = ?`).run(
                        String(outcome?.reason || 'clean_or_skipped'),
                        item.id
                    );
                    cancelled += 1;
                }
            } catch (err) {
                this.db.prepare(`UPDATE sicepu_outbox SET error = ? WHERE id = ?`).run(
                    String(err.message || '').slice(0, 240),
                    item.id
                );
            }
        }
        return { skipped: false, pending: pending.length, sent, cancelled };
    }

    async runSingleCaseRefresh(caseQuery, today, now = new Date()) {
        // Coalesce with an in-flight check covering today (#7)
        if (this.checkInFlight && this.checkInFlightDates.has(today)) {
            try {
                await this.checkInFlight;
                return { mode: 'coalesced' };
            } catch {
                // Fall through to fresh single-case query.
            }
        }
        const cleanQuery = String(caseQuery || '').trim();
        if (typeof this.sippReader?.singleCase === 'function' && cleanQuery.includes('/')) {
            try {
                const res = await this.sippReader.singleCase(cleanQuery, today);
                const freshRows = Array.isArray(res?.hearings) ? res.hearings : [];
                const existingRow = this.db
                    .prepare('SELECT payload_json, checked_at FROM sicepu_snapshots WHERE target_date = ?')
                    .get(today);
                if (existingRow?.payload_json) {
                    const parsed = JSON.parse(existingRow.payload_json);
                    const currentHearings = Array.isArray(parsed?.hearings) ? parsed.hearings : [];
                    const targetKey = normalizeCaseKey(cleanQuery);
                    const merged = currentHearings.filter(h => normalizeCaseKey(h.nomor_perkara) !== targetKey);
                    merged.push(...freshRows);
                    const config = this.getConfig();
                    const context = {
                        today,
                        currentTime: currentTimeJakarta(now),
                        onlyAfterHearingTime: config.only_after_hearing_time,
                        hearingGraceMinutes: Number(config.hearing_grace_minutes ?? 30)
                    };
                    const evaluated = evaluateHearingsSnapshot(merged, config.rules, context);
                    const checkedAt = now.toISOString();
                    this.db.prepare(
                        `UPDATE sicepu_snapshots
                         SET checked_at = ?, hearing_count = ?, finding_count = ?, case_with_findings = ?, payload_json = ?, error = NULL
                         WHERE target_date = ?`
                    ).run(
                        checkedAt,
                        evaluated.summary.hearingCount,
                        evaluated.summary.findingCount,
                        evaluated.summary.caseWithFindings,
                        JSON.stringify({ targetDate: today, hearings: merged }),
                        today
                    );
                    return { mode: 'single_case', refreshedCount: freshRows.length };
                }
            } catch (err) {
                this.logger.warn('[SiCepu-FastCheck] Fallback ke runCheck:', err.message);
            }
        }
        await this.runCheck({ dates: [today], trigger: 'command', force: true, now });
        return { mode: 'full_check' };
    }

    scheduleDebouncedAllClear(now = new Date()) {
        if (this.allClearDebounceMs <= 0) {
            return this.maybeSendAllClear(now).catch(() => null);
        }
        if (this._allClearDebounceTimer) {
            clearTimeout(this._allClearDebounceTimer);
        }
        this._allClearDebounceTimer = setTimeout(() => {
            this._allClearDebounceTimer = null;
            void this.maybeSendAllClear(new Date()).catch(err => {
                this.logger.warn('[SiCepu-AllClear] Debounced check error:', err.message);
            });
        }, this.allClearDebounceMs);
        if (typeof this._allClearDebounceTimer.unref === 'function') {
            this._allClearDebounceTimer.unref();
        }
        return Promise.resolve({ scheduled: true, debounceMs: this.allClearDebounceMs });
    }

    async prewarmUpcomingSlots(now = new Date(), { leadMinutes = 2 } = {}) {
        const config = this.getConfig();
        const today = todayJakarta(now);
        if (!config.enabled || !config.auto_send_enabled || !this.isEffectiveWorkday(today, config)) {
            return { skipped: true, reason: 'off_day_or_disabled', warmed: [] };
        }
        const hhmm = currentTimeJakarta(now);
        const toMin = val => {
            const m = /^(\d{2}):(\d{2})$/.exec(String(val || ''));
            return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        };
        const nowMin = toMin(hhmm);
        const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
        const upcoming = (config.slots || []).filter(slot => {
            if (!slot.enabled) return false;
            if (Array.isArray(slot.days) && slot.days.length > 0 && !slot.days.includes(weekday)) return false;
            const slotMin = toMin(slot.time);
            return Number.isFinite(slotMin) && slotMin - nowMin === leadMinutes;
        });
        const warmed = [];
        for (const slot of upcoming) {
            const key = `${today}:${slot.id}`;
            if (this._prewarmedSlotKeys.has(key)) continue;
            const alreadyDone = this.db
                .prepare(
                    `SELECT id FROM sicepu_alert_logs
                     WHERE target_date = ? AND slot_id = ? AND trigger_type = 'scheduled' AND status IN ('sent', 'clean_skipped')
                     LIMIT 1`
                )
                .get(today, slot.id);
            if (alreadyDone) continue;
            this._prewarmedSlotKeys.add(key);
            try {
                await this.runCheck({ dates: [today], trigger: 'prewarm', now });
                if (typeof this.previewAlertWithMedia === 'function') {
                    await this.previewAlertWithMedia({ targetDate: today, slotId: slot.id, scope: slot.scope, now });
                }
                warmed.push(slot.id);
            } catch (err) {
                this.logger.warn(`[SiCepu-Prewarm] Gagal prewarm ${slot.id}:`, err.message);
            }
        }
        return { skipped: false, warmed };
    }

    async maybeSendMondayHealthDigest(now = new Date()) {
        const config = this.getConfig();
        const today = todayJakarta(now);
        if (!config.enabled || !this.isEffectiveWorkday(today, config)) return { skipped: true, reason: 'off_day' };
        const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
        if (weekday !== 1 || currentTimeJakarta(now) !== '08:05') return { skipped: true, reason: 'not_monday_window' };
        if (!normalizePhone(config.admin_it_phone) || !this.whatsappService?.isConnected()) {
            return { skipped: true, reason: 'no_admin_or_wa' };
        }
        const already = this.db
            .prepare(`SELECT id FROM sicepu_alert_logs WHERE target_date = ? AND slot_id = 'monday_health' AND status = 'sent' LIMIT 1`)
            .get(today);
        if (already) return { skipped: true, reason: 'already_sent' };
        const contacts = this.listContacts().filter(c => c.active && c.role === 'panitera');
        const filled = contacts.filter(c => Boolean(normalizePhone(c.phone))).length;
        const lastAudit = this.db.prepare('SELECT checked_at FROM sicepu_audit_snapshots WHERE id = 1').get();
        const digest = `📋 *[Si Cepu · Senin]* WA: *OK* · Kontak PP: *${filled}/${contacts.length}* · Sync terakhir: *${lastAudit?.checked_at ? lastAudit.checked_at.slice(11, 16) + ' UTC' : '-'}*`;
        await this.whatsappService.sendDirectMessage(normalizePhone(config.admin_it_phone), digest);
        this._insertLog({
            targetDate: today,
            slotId: 'monday_health',
            slotLabel: 'Digest Kesehatan Senin',
            triggerType: 'health',
            groupJid: normalizePhone(config.admin_it_phone),
            groupName: 'Admin IT (DM)',
            status: 'sent',
            messageText: digest
        });
        return { sent: true, message: digest };
    }

    async suggestUntaggedStaffMatches(now = new Date()) {
        const config = this.getConfig();
        if (!this.isEffectiveWorkday(todayJakarta(now), config)) {
            return { skipped: true, reason: 'off_day', suggested: 0 };
        }
        const adminPhone = normalizePhone(config.admin_it_phone);
        if (!adminPhone || !config.group_jid || !this.whatsappService?.isConnected()) {
            return { skipped: true, reason: 'not_ready', suggested: 0 };
        }
        if (typeof this.whatsappService.getGroupParticipants !== 'function') {
            return { skipped: true, reason: 'unsupported', suggested: 0 };
        }
        const untagged = this.listContacts().filter(c => c.active && !c.phone && (c.role === 'panitera' || c.role === 'jurusita'));
        if (untagged.length === 0) return { skipped: true, reason: 'none_untagged', suggested: 0 };
        let participants = [];
        try {
            participants = await this.whatsappService.getGroupParticipants(config.group_jid);
        } catch {
            return { skipped: true, reason: 'group_read_failed', suggested: 0 };
        }
        let suggested = 0;
        for (const staff of untagged) {
            const alertKey = `suggest_staff:${staff.id}`;
            if ((now.getTime() - (this.lastAdminAlertAt.get(alertKey) || 0)) < 24 * 3600000) continue;
            const tokens = stripAcademicTitles(staff.sipp_name).toLowerCase().split(/\s+/).filter(t => t.length >= 3);
            if (tokens.length === 0) continue;
            const match = participants.find(p => {
                if (!p?.phone || !p?.name) return false;
                const pLow = String(p.name).toLowerCase();
                return tokens.some(t => pLow.includes(t));
            });
            if (!match) continue;
            const phone = normalizePhone(match.phone);
            if (!phone) continue;
            this.pendingRegistrations.set(adminPhone, {
                contactId: staff.id,
                contactName: staff.sipp_name,
                requesterPhone: phone,
                expiresAt: now.getTime() + 24 * 3600000
            });
            const msg = `💡 *[Si Cepu · Usul Tautan Kontak]*\nPegawai *${staff.sipp_name}* belum punya nomor WA. Apakah cocok dengan *${match.name}* (+${phone}) di grup?\nBalas *YA* untuk tautkan atau *TOLAK*.`;
            await this.notifyAdminHealth(alertKey, msg, { now, minIntervalMs: 24 * 3600000 });
            suggested += 1;
            break;
        }
        return { skipped: false, suggested };
    }

    async syncStaffFromSipp() {
        const response = await this.sippReader.staff();
        const rows = Array.isArray(response?.staff) ? response.staff : [];
        const nowIso = new Date().toISOString();
        let inserted = 0;
        let updated = 0;

        const existingByKey = new Map();
        const existingByNip = new Map();
        for (const c of this.listContacts()) {
            existingByKey.set(`${c.role}:${normalizeName(c.sipp_name)}`, c);
            if (c.sipp_nip) existingByNip.set(`${c.role}:${c.sipp_nip}`, c);
        }

        const insertStmt = this.db.prepare(
            'INSERT INTO sicepu_contacts (role, sipp_name, sipp_nip, phone, active, updated_at) VALUES (?, ?, ?, NULL, 1, ?)'
        );
        const updateNipStmt = this.db.prepare(
            'UPDATE sicepu_contacts SET sipp_nip = ?, updated_at = ? WHERE id = ?'
        );

        const tx = this.db.transaction(() => {
            for (const row of rows) {
                const role = String(row.role || '').trim();
                const name = String(row.sipp_name || '').trim();
                const nip = row.sipp_nip ? String(row.sipp_nip).trim() : null;
                if (!VALID_ROLES.has(role) || !name) continue;
                const byKey = existingByKey.get(`${role}:${normalizeName(name)}`);
                const byNip = nip ? existingByNip.get(`${role}:${nip}`) : null;
                if (byKey) {
                    if (nip && !byKey.sipp_nip) {
                        updateNipStmt.run(nip, nowIso, byKey.id);
                        updated += 1;
                    }
                    continue;
                }
                if (byNip) continue;
                insertStmt.run(role, name, nip, nowIso);
                existingByKey.set(`${role}:${normalizeName(name)}`, { role, sipp_name: name, sipp_nip: nip });
                if (nip) existingByNip.set(`${role}:${nip}`, { role, sipp_name: name, sipp_nip: nip });
                inserted += 1;
            }
        });
        tx();

        this._invalidateContactsCache();
        return { totalRead: rows.length, inserted, updated, contacts: this.listContacts() };
    }

    async runCheck({ dates = null, trigger = 'manual', force = false, now = new Date() } = {}) {
        const today = todayJakarta(now);
        const prev = previousWorkday(today, this._isHolidayFn());
        const targetDates = Array.isArray(dates) && dates.length
            ? Array.from(new Set(dates.filter(isValidIsoDate)))
            : Array.from(new Set([today, prev]));

        if (targetDates.length === 0) {
            throw new Error('Tanggal pemeriksaan Si Cepu tidak valid.');
        }

        // #14 Short 10s freshness cache so simultaneous !cepu / sudah commands don't spawn duplicate Python SIPP queries
        const checkKey = [...targetDates].sort().join(',');
        if (!force && trigger === 'command') {
            const recent = this._lastCheckByKey.get(checkKey);
            if (recent && (Date.now() - recent.atMs) < 10000) {
                return { ...recent.result, coalesced: true };
            }
        }

        if (this.checkInFlight) {
            const missing = targetDates.filter(d => !this.checkInFlightDates.has(d));
            if (missing.length === 0) {
                return this.checkInFlight;
            }
            for (const d of targetDates) this.queuedCheckDates.add(d);
            try {
                await this.checkInFlight;
            } catch {
                // Proceed to fulfill queued explicit dates cleanly.
            }
            const followUpDates = Array.from(this.queuedCheckDates);
            this.queuedCheckDates.clear();
            if (followUpDates.length > 0) {
                return this.runCheck({ dates: followUpDates, trigger, now });
            }
        }

        this.checkInFlightDates = new Set(targetDates);
        this.checkInFlight = (async () => {
            try {
                const config = this.getConfig();
                let checkResponse = null;
                let auditResponse = null;
                if (typeof this.sippReader.full === 'function') {
                    const combined = await this.sippReader.full(targetDates);
                    checkResponse = combined?.check || combined;
                    auditResponse = combined?.audit || null;
                } else {
                    checkResponse = await this.sippReader.check(targetDates);
                    if (typeof this.sippReader.audit === 'function') {
                        auditResponse = await this.sippReader.audit(today);
                    }
                }
                const rawHearings = Array.isArray(checkResponse?.hearings) ? checkResponse.hearings : [];
                const grouped = new Map(targetDates.map(d => [d, []]));
                for (const row of rawHearings) {
                    if (grouped.has(row.tanggal_sidang)) {
                        grouped.get(row.tanggal_sidang).push(row);
                    }
                }

                const checkedAt = new Date().toISOString();
                const context = {
                    today,
                    currentTime: currentTimeJakarta(now),
                    onlyAfterHearingTime: config.only_after_hearing_time,
                    hearingGraceMinutes: Number(config.hearing_grace_minutes ?? 30),
                    isHolidayFn: this._isHolidayFn(config)
                };
                const upsertSnapshot = this.db.prepare(
                    `INSERT INTO sicepu_snapshots (target_date, checked_at, hearing_count, finding_count, case_with_findings, payload_json, error)
                     VALUES (?, ?, ?, ?, ?, ?, NULL)
                     ON CONFLICT(target_date) DO UPDATE SET
                        checked_at = excluded.checked_at,
                        hearing_count = excluded.hearing_count,
                        finding_count = excluded.finding_count,
                        case_with_findings = excluded.case_with_findings,
                        payload_json = excluded.payload_json,
                        error = NULL`
                );
                const upsertAudit = this.db.prepare(
                    `INSERT INTO sicepu_audit_snapshots (id, target_date, checked_at, total_findings, total_cases, critical_count, payload_json, error)
                     VALUES (1, ?, ?, ?, ?, ?, ?, NULL)
                     ON CONFLICT(id) DO UPDATE SET
                        target_date = excluded.target_date,
                        checked_at = excluded.checked_at,
                        total_findings = excluded.total_findings,
                        total_cases = excluded.total_cases,
                        critical_count = excluded.critical_count,
                        payload_json = excluded.payload_json,
                        error = NULL`
                );

                const results = {};
                let auditSummary = null;
                const tx = this.db.transaction(() => {
                    for (const dt of targetDates) {
                        const dateHearings = grouped.get(dt) || [];
                        const evaluated = evaluateHearingsSnapshot(dateHearings, config.rules, context);
                        upsertSnapshot.run(
                            dt,
                            checkedAt,
                            evaluated.summary.hearingCount,
                            evaluated.summary.findingCount,
                            evaluated.summary.caseWithFindings,
                            JSON.stringify({ targetDate: dt, hearings: dateHearings })
                        );
                        results[dt] = {
                            targetDate: dt,
                            checkedAt,
                            ...evaluated.summary
                        };
                    }
                    if (auditResponse && auditResponse.groups) {
                        const auditEval = evaluateComprehensiveAudit(auditResponse, config.audit_rules, context);
                        auditSummary = auditEval.summary;
                        upsertAudit.run(
                            auditResponse.today || today,
                            checkedAt,
                            auditEval.summary.totalFindings,
                            auditEval.summary.totalCases,
                            auditEval.summary.criticalCount,
                            JSON.stringify(auditResponse)
                        );
                    }

                    const todaySummary = results[today];
                    if (todaySummary) {
                        const isAllClear = todaySummary.activeHearingCount > 0 && todaySummary.findingCount === 0 ? 1 : 0;
                        const auditUpdateClause = auditSummary !== null
                            ? `audit_cases = excluded.audit_cases,
                               audit_findings = excluded.audit_findings,
                               audit_critical = excluded.audit_critical,`
                            : '';
                        this.db.prepare(
                            `INSERT INTO sicepu_daily_stats
                             (stat_date, hearing_count, active_hearing_count, finding_count, case_with_findings, audit_cases, audit_findings, audit_critical, all_clear, updated_at)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                             ON CONFLICT(stat_date) DO UPDATE SET
                                hearing_count = excluded.hearing_count,
                                active_hearing_count = excluded.active_hearing_count,
                                finding_count = excluded.finding_count,
                                case_with_findings = excluded.case_with_findings,
                                ${auditUpdateClause}
                                all_clear = excluded.all_clear,
                                updated_at = excluded.updated_at`
                        ).run(
                            today,
                            todaySummary.hearingCount,
                            todaySummary.activeHearingCount,
                            todaySummary.findingCount,
                            todaySummary.caseWithFindings,
                            auditSummary?.totalCases ?? 0,
                            auditSummary?.totalFindings ?? 0,
                            auditSummary?.criticalCount ?? 0,
                            isAllClear,
                            checkedAt
                        );
                    }
                });
                tx();

                this.consecutiveSippFailures = 0;
                if (this.activeHealthAlerts.has('sipp_fail')) {
                    this.notifyAdminRecovered(
                        'sipp_fail',
                        '✅ *[Si Cepu · Pulih]*\nPembacaan database SIPP kembali normal.',
                        { now }
                    ).catch(() => {});
                }

                try {
                    const freshContacts = this.listContacts();
                    this._autoExpireResolvedSnoozes(today, config, freshContacts, now);
                } catch (expErr) {
                    this.logger.warn('[SiCepu-Snooze] Gagal auto-batal snooze tuntas:', expErr.message);
                }

                try {
                    this.pruneOldRecords(now);
                } catch (pruneErr) {
                    this.logger.warn('[SiCepu-Housekeeping] Gagal bersihkan log lama:', pruneErr.message);
                }

                let allClearOutcome = null;
                if (trigger === 'cron' || trigger === 'command') {
                    allClearOutcome = await this.maybeSendAllClear(now);
                }

                const finalResult = { trigger, checkedAt, dates: targetDates, results, auditSummary, allClearOutcome };
                this._lastCheckByKey.set(checkKey, { atMs: Date.now(), result: finalResult });
                this._snapshotEvalCache.clear();
                this._auditEvalCache = null;
                return finalResult;
            } catch (error) {
                this.consecutiveSippFailures += 1;
                if (this.consecutiveSippFailures >= 3) {
                    this.notifyAdminHealth(
                        'sipp_fail',
                        `⚠️ *[Si Cepu · System Health]*\nPembacaan database SIPP gagal ${this.consecutiveSippFailures}x berturut-turut.\nError: ${error.message}\nMohon periksa koneksi VPN / MySQL SIPP.`,
                        { now }
                    ).catch(() => {});
                }
                const nowIso = new Date().toISOString();
                const updateErr = this.db.prepare(
                    `INSERT INTO sicepu_snapshots (target_date, checked_at, hearing_count, finding_count, case_with_findings, payload_json, error)
                     VALUES (?, ?, 0, 0, 0, '{"hearings":[]}', ?)
                     ON CONFLICT(target_date) DO UPDATE SET error = excluded.error, checked_at = excluded.checked_at`
                );
                for (const dt of targetDates) {
                    updateErr.run(dt, nowIso, error.message);
                }
                this.db.prepare(
                    `UPDATE sicepu_audit_snapshots SET error = ?, checked_at = ? WHERE id = 1`
                ).run(error.message, nowIso);
                throw error;
            } finally {
                this.checkInFlight = null;
                this.checkInFlightDates = new Set();
            }
        })();

        return this.checkInFlight;
    }

    async notifyAdminHealth(key, message, { now = new Date(), minIntervalMs = 3600000, allowOnOffDay = false } = {}) {
        const config = this.getConfig();
        if (!allowOnOffDay && !this.isEffectiveWorkday(todayJakarta(now), config)) {
            return { skipped: true, reason: 'off_day' };
        }
        const adminPhone = normalizePhone(config.admin_it_phone);
        if (!adminPhone) return { skipped: true, reason: 'no_admin_phone' };
        if (!this.whatsappService?.isConnected() || typeof this.whatsappService.sendDirectMessage !== 'function') {
            return { skipped: true, reason: 'wa_offline' };
        }
        const nowMs = now.getTime();
        const prevMs = this.lastAdminAlertAt.get(key) || 0;
        if (nowMs - prevMs < minIntervalMs) {
            return { skipped: true, reason: 'rate_limited' };
        }
        this.lastAdminAlertAt.set(key, nowMs);
        this.activeHealthAlerts.add(key);
        try {
            const res = await this.whatsappService.sendDirectMessage(adminPhone, String(message || ''));
            return { sent: true, messageId: res?.messageId || null, phone: adminPhone };
        } catch (err) {
            this.logger.warn('[SiCepu-Health] Gagal kirim DM ke Admin IT:', err.message);
            return { sent: false, error: err.message };
        }
    }

    async notifyAdminRecovered(key, message, { now = new Date() } = {}) {
        if (!this.activeHealthAlerts.has(key)) return { skipped: true, reason: 'not_active_alert' };
        this.activeHealthAlerts.delete(key);
        this.lastAdminAlertAt.delete(key);
        return this.notifyAdminHealth(`recovered:${key}`, message, { now, minIntervalMs: 0, allowOnOffDay: true });
    }

    async handleWhatsAppConnectionEvent(event = {}, now = new Date()) {
        if (!event || !event.type) return;
        const config = this.getConfig();
        if (event.type === 'connected' || event.type === 'reconnected') {
            this.waDisconnectedSinceMs = null;
            if (config.group_jid && typeof this.whatsappService?.getGroupParticipants === 'function') {
                try {
                    await this.whatsappService.getGroupParticipants(config.group_jid);
                    this.groupMembershipError = null;
                } catch (err) {
                    this.groupMembershipError = err.message || 'Bot tidak dapat mengakses grup tujuan';
                    await this.notifyAdminHealth(
                        'group_access',
                        `⚠️ *[Si Cepu · Akses Grup Bermasalah]*\nBot gagal membaca anggota grup *${config.group_name || config.group_jid}*.\nDetail: ${this.groupMembershipError}\nPastikan bot masih menjadi anggota grup.`,
                        { now }
                    ).catch(() => {});
                }
            }
            if (config.enabled && config.auto_send_enabled && this.isEffectiveWorkday(todayJakarta(now), config)) {
                try {
                    await this.flushOutbox(now);
                    await this.checkScheduledSlots(now, { allowCatchUp: true });
                } catch (err) {
                    this.logger.warn('[SiCepu-CatchUp] Gagal jalankan catch-up slot saat reconnect:', err.message);
                }
            }
            if (event.type === 'reconnected') {
                const attempts = Number(event.attempts || 0);
                return this.notifyAdminHealth(
                    'wa_reconnect',
                    `ℹ️ *[Si Cepu · WhatsApp Pulih]*\nKoneksi WhatsApp tersambung kembali${attempts > 0 ? ` setelah ${attempts}x percobaan ulang` : ''}. Bot Si Cepu kembali aktif memantau.`,
                    { now }
                );
            }
            return { ok: true, groupMembershipError: this.groupMembershipError };
        }
        if (event.type === 'disconnected' || event.type === 'logged_out' || event.type === 'conflict') {
            if (!this.waDisconnectedSinceMs) this.waDisconnectedSinceMs = now.getTime();
            if (event.type === 'logged_out' || event.type === 'conflict') {
                this.logger.warn(`[SiCepu-WA] Sesi WhatsApp ${event.type}; scan QR/pairing ulang diperlukan di NatunaSakti.`);
                await this.checkWaOfflineFallbackAlert(now, { immediate: true, reason: event.type }).catch(() => {});
            }
        }
    }

    async checkWaOfflineFallbackAlert(now = new Date(), { immediate = false, reason = '' } = {}) {
        const config = this.getConfig();
        const url = String(config.wa_offline_webhook_url || '').trim();
        if (!url) return { skipped: true, reason: 'no_webhook_url' };
        if (!immediate && !this.isEffectiveWorkday(todayJakarta(now), config)) {
            return { skipped: true, reason: 'off_day' };
        }
        if (this.whatsappService?.isConnected()) {
            this.waDisconnectedSinceMs = null;
            return { skipped: true, reason: 'wa_connected' };
        }
        const nowMs = now.getTime();
        if (!this.waDisconnectedSinceMs) {
            this.waDisconnectedSinceMs = nowMs;
        }
        const thresholdMin = Math.max(1, Number(config.wa_offline_alert_minutes || 10));
        const elapsedMs = nowMs - this.waDisconnectedSinceMs;
        if (!immediate && elapsedMs < thresholdMin * 60000) {
            return { skipped: true, reason: 'below_threshold', elapsedMinutes: Math.floor(elapsedMs / 60000) };
        }
        const prevMs = this.lastAdminAlertAt.get('wa_offline_webhook') || 0;
        if (nowMs - prevMs < 60 * 60000) {
            return { skipped: true, reason: 'rate_limited' };
        }
        const fetchImpl = this.fetchFn || globalThis.fetch;
        if (typeof fetchImpl !== 'function') {
            return { skipped: true, reason: 'no_fetch' };
        }
        const waSt = this.whatsappService?.getStatus?.() || {};
        const why = reason || (waSt.sessionConflict ? 'conflict/440' : waSt.status || 'disconnected');
        const minsText = immediate ? 'segera' : `${Math.max(1, Math.floor(elapsedMs / 60000))} menit`;
        const title = 'NatunaSakti Si Cepu: WhatsApp Terputus';
        const message = `[Si Cepu] Sesi Bot WhatsApp terputus (${why}) selama ${minsText}. Silakan buka NatunaSakti → Si Cepu → WhatsApp & Grup untuk scan QR / kode pairing 8-digit.`;
        this.lastAdminAlertAt.set('wa_offline_webhook', nowMs);
        try {
            const isNtfy = /ntfy\.sh/i.test(url);
            const res = await fetchImpl(
                url,
                isNtfy
                    ? { method: 'POST', headers: { Title: title }, body: message }
                    : {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                              title,
                              text: message,
                              content: message,
                              message,
                              status: why,
                              checkedAt: now.toISOString()
                          })
                      }
            );
            return { sent: Boolean(res?.ok !== false), status: res?.status || 200 };
        } catch (err) {
            this.logger.warn('[SiCepu-Webhook] Gagal kirim alert WA offline:', err.message);
            return { sent: false, error: err.message };
        }
    }

    async checkSyncMonitorHealth({ syncReportsDir = null, fetchMisStatus = null, now = new Date(), forceCheck = false } = {}) {
        const today = todayJakarta(now);
        const hhmm = currentTimeJakarta(now);
        const config = this.getConfig();
        const isMorningWindow = hhmm >= '07:30' && hhmm <= '08:30';
        const isMiddayMisWindow = hhmm >= '13:00' && hhmm <= '13:30';
        if (!forceCheck && (!this.isEffectiveWorkday(today, config) || (!isMorningWindow && !isMiddayMisWindow))) {
            return { skipped: true, reason: 'outside_window' };
        }
        if (!normalizePhone(config.admin_it_phone)) {
            return { skipped: true, reason: 'no_admin_phone' };
        }

        const issues = [];
        if ((forceCheck || isMorningWindow) && syncReportsDir && require('node:fs').existsSync(syncReportsDir)) {
            try {
                const fsNode = require('node:fs');
                const files = fsNode.readdirSync(syncReportsDir)
                    .filter(f => /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/.test(f))
                    .sort()
                    .reverse();
                for (const file of files.slice(0, 5)) {
                    const parsed = JSON.parse(fsNode.readFileSync(path.join(syncReportsDir, file), 'utf8'));
                    if (!parsed.finishedAt) continue;
                    const finishedMs = Date.parse(parsed.finishedAt);
                    if (Number.isFinite(finishedMs)) {
                        const ageMs = now.getTime() - finishedMs;
                        if (ageMs > 24 * 3600000) {
                            issues.push('Sinkron otomatis macet > 24 jam (belum ada pelaksanaan selesai dalam 24 jam terakhir).');
                        } else if (ageMs > 12 * 3600000) {
                            issues.push('Sinkron malam belum berjalan dalam 12 jam terakhir.');
                        }
                    }
                    const failedStages = (parsed.stages || [])
                        .filter(s => s.status === 'failed')
                        .map(s => String(s.key || '').toUpperCase());
                    if (failedStages.length > 0) {
                        issues.push(`Tahap sinkron gagal: ${failedStages.join(', ')}.`);
                    }
                    break;
                }
            } catch (err) {
                this.logger.warn('[SiCepu-SyncHealth] Gagal baca laporan sinkron:', err.message);
            }
        }

        if (typeof fetchMisStatus === 'function') {
            try {
                const mis = await fetchMisStatus();
                if (mis?.status === 'unavailable') {
                    const errText = String(mis.error || 'timeout');
                    const hint = /403|sesi|token/i.test(errText) ? ' — cek handshake sesi / X-Sink-Token MIS' : '';
                    issues.push(`MIS lokal tidak terjangkau (${errText})${hint}.`);
                } else if (mis?.summary) {
                    const behindThreshold = (forceCheck || isMorningWindow) ? 1 : 5;
                    const behindNames = (mis.tables || []).filter(t => t.state === 'behind').slice(0, 5).map(t => `${t.tabel}(+${t.diff})`);
                    const excessNames = (mis.tables || []).filter(t => t.state === 'excess').slice(0, 5).map(t => `${t.tabel}(${t.diff})`);
                    if (mis.summary.behind >= behindThreshold && behindNames.length > 0) {
                        issues.push(`MIS tertinggal (${mis.summary.behind}): ${behindNames.join(', ')}.`);
                    }
                    if ((forceCheck || isMorningWindow) && excessNames.length > 0) {
                        issues.push(`MIS Badilum > Lokal (${mis.summary.excess}, butuh Reset PIN): ${excessNames.join(', ')}.`);
                    }
                }
            } catch (err) {
                this.logger.warn('[SiCepu-SyncHealth] Gagal cek status MIS:', err.message);
            }
        }

        if (issues.length === 0) return { ok: true, issues: [] };
        const heading = isMiddayMisWindow && !isMorningWindow && !forceCheck
            ? `⚠️ *[Si Cepu · Cek Siang MIS]*`
            : `⚠️ *[Si Cepu · Status Sinkron Pagi]*`;
        const msg = [
            heading,
            ...issues.map(line => `• ${line}`),
            `Silakan cek menu Monitoring Sinkron di NatunaSakti.`
        ].join('\n');
        const minIntervalMs = (isMiddayMisWindow && !isMorningWindow && !forceCheck) ? 6 * 3600000 : 12 * 3600000;
        const alertKey = (isMiddayMisWindow && !isMorningWindow && !forceCheck) ? 'sync_mis_midday_health' : 'sync_nightly_health';
        const notified = await this.notifyAdminHealth(alertKey, msg, { now, minIntervalMs });
        return { ok: false, issues, notified };
    }

    async sendEisCaseReminder({ nomorPerkara = '', indicator = '', note = '', ppName = '', mode = 'auto' } = {}) {
        const cleanCase = String(nomorPerkara || '').trim();
        const cleanIndicator = String(indicator || '').trim();
        if (!cleanCase || !cleanIndicator) {
            throw new Error('Nomor perkara dan indikator EIS wajib diisi.');
        }
        if (!this.whatsappService?.isConnected()) {
            throw new Error('WhatsApp Si Cepu belum terhubung.');
        }
        const config = this.getConfig();
        const contacts = this.listContacts();
        const matcher = this._buildContactMatcher(contacts);
        const cleanPp = String(ppName || '').trim();
        let ppPhone = cleanPp
            ? (matcher('PP', cleanPp) || matcher('pp', cleanPp) || matcher('Panitera Pengganti', cleanPp))
            : null;
        if (!ppPhone && cleanPp) {
            const normTarget = stripAcademicTitles(cleanPp);
            const found = contacts.find(c => c.active && c.phone && stripAcademicTitles(c.sipp_name) === normTarget);
            if (found) ppPhone = found.phone;
        }
        const normalizedPhone = ppPhone ? normalizePhone(ppPhone) : null;
        const lines = [
            '📌 *[Pengingat Tindak Lanjut EIS · PN Natuna]*',
            `• Perkara: *${cleanCase}*`,
            `• Indikator EIS: *${cleanIndicator}*`,
            ...(cleanPp ? [`• Panitera Pengganti: ${cleanPp}${normalizedPhone && mode === 'group' ? ` (@${normalizedPhone})` : ''}`] : []),
            ...(note ? [`• Catatan: ${String(note).slice(0, 220)}`] : []),
            'Mohon dilengkapi di SIPP agar skor EIS PN Natuna tetap optimal. Terima kasih.'
        ];
        const msg = lines.join('\n');

        if (normalizedPhone && mode !== 'group' && typeof this.whatsappService.sendDirectMessage === 'function') {
            const res = await this.whatsappService.sendDirectMessage(normalizedPhone, msg);
            return { sent: true, targetType: 'personal', recipientLabel: cleanPp || normalizedPhone, messageId: res?.messageId || null };
        }
        if (!config.wa_group_jid) {
            throw new Error('Kontak WA PP belum terdaftar dan grup WA Si Cepu belum dipilih.');
        }
        const mentions = normalizedPhone ? [`${normalizedPhone}@s.whatsapp.net`] : [];
        const res = await this.whatsappService.sendGroupMessage(config.wa_group_jid, msg, mentions);
        return { sent: true, targetType: 'group', recipientLabel: config.wa_group_name || 'Grup Si Cepu', messageId: res?.messageId || null };
    }

    async notifyScheduledSyncResult({ id = null, report = null, now = new Date() } = {}) {
        if (!report || report.trigger !== 'cron') return { ok: true, notified: false };
        if (!this.isEffectiveWorkday(todayJakarta(now), this.getConfig())) {
            return { ok: true, notified: false, skipped: 'off_day' };
        }
        const failedStages = (report.stages || []).filter(s => s && s.status === 'failed');
        if (failedStages.length === 0) return { ok: true, notified: false };
        const labels = { ma: 'MA', pt: 'PT-Kepri', web: 'Web SIPP', mis: 'MIS Badilum' };
        const lines = [
            `⚠️ *[Si Cepu · Sinkron Otomatis Gagal Data]*`,
            `• Tahap gagal: *${failedStages.map(s => labels[s.key] || String(s.key || '').toUpperCase()).join(', ')}*`
        ];
        const errNotes = [];
        for (const st of failedStages) {
            for (const err of (st.errors || []).slice(0, 2)) {
                if (!err?.message) continue;
                errNotes.push(`${labels[st.key] || st.key}${err.table ? ` (${err.table})` : ''}: ${String(err.message).slice(0, 140)}`);
            }
        }
        if (errNotes.length > 0) {
            lines.push(`• Catatan: ${errNotes.slice(0, 3).join(' | ')}`);
        }
        lines.push('Silakan buka menu Monitoring Sinkron untuk mengulang tahap bermasalah.');
        const key = `cron_sync_fail_${id || todayJakarta(now)}`;
        const notified = await this.notifyAdminHealth(key, lines.join('\n'), { now, minIntervalMs: 30 * 60000 });
        return { ok: false, notified, failedStages: failedStages.map(s => s.key) };
    }

    async notifyMisResetResult({ report = null, fetchMisStatus = null, now = new Date() } = {}) {
        const misStage = report?.stages?.find(s => s.key === 'mis');
        const lines = [
            misStage?.status === 'ok'
                ? '✅ *[Si Cepu · Reset MIS Badilum Selesai]*'
                : '⚠️ *[Si Cepu · Hasil Reset MIS Badilum]*'
        ];
        if (misStage) {
            lines.push(`• Status tahap MIS: *${misStage.status || 'selesai'}* (${(misStage.tables || []).length} tabel diproses)`);
            const resetOk = (misStage.tables || []).filter(t => t.reset === 'accepted' && t.local === t.after).length;
            if (resetOk > 0) lines.push(`• Berhasil disamakan pasca-reset: *${resetOk} tabel*`);
            if (misStage.errors?.length) {
                lines.push(`• Catatan error: ${misStage.errors.slice(0, 3).map(e => `${e.table ? `${e.table}: ` : ''}${e.message}`).join(' | ')}`);
            }
        }
        if (typeof fetchMisStatus === 'function') {
            try {
                const live = await fetchMisStatus();
                if (live?.status === 'ready' && live.summary) {
                    lines.push(`• Status live terkini: *${live.summary.ok}/${live.summary.total}* sama · *${live.summary.excess || 0}* Badilum > Lokal · *${live.summary.behind || 0}* tertinggal`);
                }
            } catch {}
        }
        return this.notifyAdminHealth('mis_reset_done', lines.join('\n'), { now, minIntervalMs: 60000, allowOnOffDay: true });
    }

    _lookupLocalCaseIds(nomorList = []) {
        const clean = Array.from(new Set(nomorList.filter(Boolean)));
        if (clean.length === 0) return new Map();
        const placeholders = clean.map(() => '?').join(', ');
        const rows = this.db
            .prepare(`SELECT id, nomor_perkara FROM perkara WHERE nomor_perkara IN (${placeholders})`)
            .all(...clean);
        return new Map(rows.map(r => [r.nomor_perkara, r.id]));
    }

    _buildContactMatcher(contacts) {
        const byNip = new Map();
        const byName = new Map();
        const byStripped = new Map();
        for (const c of contacts) {
            if (!c.active || !c.phone) continue;
            if (c.sipp_nip) byNip.set(`${c.role}:${c.sipp_nip}`, c.phone);
            byName.set(`${c.role}:${normalizeName(c.sipp_name)}`, c.phone);
            byStripped.set(`${c.role}:${stripAcademicTitles(c.sipp_name)}`, c.phone);
        }
        return (role, name, nip) => {
            if (nip && byNip.has(`${role}:${nip}`)) return byNip.get(`${role}:${nip}`);
            const norm = normalizeName(name);
            if (norm && byName.has(`${role}:${norm}`)) return byName.get(`${role}:${norm}`);
            const stripped = stripAcademicTitles(name);
            if (stripped && byStripped.has(`${role}:${stripped}`)) return byStripped.get(`${role}:${stripped}`);
            return null;
        };
    }

    _enrichStaffSummary(staff, matchPhone) {
        const safeStaff = staff || {};
        const enrichRole = (list, role, nameField, nipField) =>
            (Array.isArray(list) ? list : []).map(person => {
                const name = person[nameField] || person.name || '';
                const nip = person[nipField] || person.nip || null;
                const phone = matchPhone(role, name, nip);
                return { name, nip, phone, tagReady: Boolean(phone) };
            });
        return {
            panitera: enrichRole(safeStaff.panitera, 'panitera', 'panitera_nama', 'panitera_nip'),
            jurusita: enrichRole(safeStaff.jurusita, 'jurusita', 'jurusita_nama', 'jurusita_nip'),
            hakim: enrichRole(safeStaff.hakim, 'hakim', 'hakim_nama', 'hakim_nip')
        };
    }

    _evaluateAuditSnapshot(config, contacts, now = new Date()) {
        const today = todayJakarta(now);
        const meta = this.db
            .prepare('SELECT target_date, checked_at, error, LENGTH(payload_json) AS payload_len FROM sicepu_audit_snapshots WHERE id = 1')
            .get();
        if (!meta) {
            const empty = evaluateComprehensiveAudit({ groups: {} }, config.audit_rules, {
                today,
                currentTime: currentTimeJakarta(now),
                isHolidayFn: this._isHolidayFn(config)
            });
            return { hasSnapshot: false, checkedAt: null, error: null, ...empty };
        }
        const cacheKey = `${meta.checked_at}|${meta.error || ''}|${meta.payload_len || 0}|${today}|v${this._configVersion}|c${this._contactsVersion}`;
        if (this._auditEvalCache && this._auditEvalCache.key === cacheKey) {
            return this._auditEvalCache.value;
        }
        const row = this.db
            .prepare('SELECT target_date, checked_at, payload_json, error FROM sicepu_audit_snapshots WHERE id = 1')
            .get();
        let raw = { groups: {} };
        try {
            raw = JSON.parse(row.payload_json || '{"groups":{}}');
        } catch {
            raw = { groups: {} };
        }
        const evaluated = evaluateComprehensiveAudit(raw, config.audit_rules, {
            today,
            currentTime: currentTimeJakarta(now),
            isHolidayFn: this._isHolidayFn(config)
        });
        const caseMap = this._lookupLocalCaseIds([
            ...evaluated.byCase.map(c => c.nomor_perkara),
            ...(evaluated.bhtReminders || []).map(r => r.nomor_perkara),
            ...(evaluated.bhtCompleted || []).map(r => r.nomor_perkara),
            ...(evaluated.bhtUpcoming || []).map(u => u.nomor_perkara),
            ...(evaluated.inzageReminders || []).map(z => z.nomor_perkara),
            ...(evaluated.inzageMonitoring || []).map(z => z.nomor_perkara),
            ...(evaluated.detentionReminders || []).map(d => d.nomor_perkara),
            ...(evaluated.minutasiReminders || []).map(m => m.nomor_perkara),
            ...(evaluated.appealReminders || []).map(a => a.nomor_perkara)
        ]);
        const matchPhone = this._buildContactMatcher(contacts);
        const byCase = evaluated.byCase.map(entry => ({
            ...entry,
            local_case_id: caseMap.get(entry.nomor_perkara) || null,
            staffSummary: this._enrichStaffSummary(entry.staff, matchPhone)
        }));
        const caseIdLookup = new Map(caseMap);
        for (const c of byCase) caseIdLookup.set(c.nomor_perkara, c.local_case_id);
        const enrichList = list =>
            (list || []).map(item => ({
                ...item,
                local_case_id: caseIdLookup.get(item.nomor_perkara) || null,
                staffSummary: this._enrichStaffSummary(item.staff, matchPhone)
            }));
        const items = enrichList(evaluated.items);
        const byRule = evaluated.byRule.map(group => ({
            ...group,
            items: enrichList(group.items)
        }));
        const bhtReminders = enrichList(evaluated.bhtReminders);
        const bhtCompleted = enrichList(evaluated.bhtCompleted);
        const bhtUpcoming = enrichList(evaluated.bhtUpcoming);
        const inzageReminders = enrichList(evaluated.inzageReminders);
        const inzageMonitoring = enrichList(evaluated.inzageMonitoring);
        const detentionReminders = enrichList(evaluated.detentionReminders);
        const minutasiReminders = enrichList(evaluated.minutasiReminders);
        const appealReminders = enrichList(evaluated.appealReminders);
        const value = {
            hasSnapshot: true,
            targetDate: row.target_date,
            checkedAt: row.checked_at,
            error: row.error || null,
            ...evaluated,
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
            appealReminders
        };
        this._auditEvalCache = { key: cacheKey, value };
        return value;
    }

    _evaluateDateSnapshot(targetDate, config, contacts, now = new Date()) {
        const today = todayJakarta(now);
        const meta = this.db
            .prepare('SELECT target_date, checked_at, error, LENGTH(payload_json) AS payload_len FROM sicepu_snapshots WHERE target_date = ?')
            .get(targetDate);

        if (!meta) {
            return {
                targetDate,
                checkedAt: null,
                error: null,
                hasSnapshot: false,
                hearings: [],
                summary: evaluateHearingsSnapshot([], config.rules, {
                    today,
                    currentTime: currentTimeJakarta(now),
                    onlyAfterHearingTime: config.only_after_hearing_time,
                    hearingGraceMinutes: Number(config.hearing_grace_minutes ?? 30)
                }).summary
            };
        }

        const timeBucket = config.only_after_hearing_time ? currentTimeJakarta(now) : 'static';
        const cacheKey = `${targetDate}|${meta.checked_at}|${meta.error || ''}|${meta.payload_len || 0}|${today}|${timeBucket}|v${this._configVersion}|c${this._contactsVersion}`;
        if (this._snapshotEvalCache.has(cacheKey)) {
            return this._snapshotEvalCache.get(cacheKey);
        }

        const row = this.db
            .prepare('SELECT target_date, checked_at, payload_json, error FROM sicepu_snapshots WHERE target_date = ?')
            .get(targetDate);
        let payload = { hearings: [] };
        try {
            payload = JSON.parse(row.payload_json || '{"hearings":[]}');
        } catch {
            payload = { hearings: [] };
        }
        const rawHearings = Array.isArray(payload.hearings) ? payload.hearings : [];
        const evaluated = evaluateHearingsSnapshot(rawHearings, config.rules, {
            today,
            currentTime: currentTimeJakarta(now),
            onlyAfterHearingTime: config.only_after_hearing_time,
            hearingGraceMinutes: Number(config.hearing_grace_minutes ?? 30)
        });

        const caseMap = this._lookupLocalCaseIds(evaluated.hearings.map(h => h.nomor_perkara));
        const matchPhone = this._buildContactMatcher(contacts);
        const enriched = evaluated.hearings.map(item => ({
            ...item,
            local_case_id: caseMap.get(item.nomor_perkara) || null,
            staffSummary: this._enrichStaffSummary(item.staff, matchPhone)
        }));

        const value = {
            targetDate,
            checkedAt: row.checked_at,
            error: row.error || null,
            hasSnapshot: true,
            hearings: enriched,
            summary: evaluated.summary
        };
        this._snapshotEvalCache.set(cacheKey, value);
        while (this._snapshotEvalCache.size > 12) {
            this._snapshotEvalCache.delete(this._snapshotEvalCache.keys().next().value);
        }
        return value;
    }

    getOverview(targetDate = null, now = new Date()) {
        const today = todayJakarta(now);
        const config = this.getConfig();
        const prev = previousWorkday(today, this._isHolidayFn(config));
        const selectedDate = isValidIsoDate(targetDate) ? targetDate : today;
        const contacts = this.listContacts();
        const holidayList = this.listHolidays(now);

        const snapshot = this._evaluateDateSnapshot(selectedDate, config, contacts, now);
        const todayEval = selectedDate === today ? snapshot : this._evaluateDateSnapshot(today, config, contacts, now);
        const prevEval = selectedDate === prev ? snapshot : this._evaluateDateSnapshot(prev, config, contacts, now);
        const audit = this._evaluateAuditSnapshot(config, contacts, now);
        const alarmDeadlineScope = VALID_ALARM_DEADLINE_SCOPES.has(config.alarm_deadline_scope)
            ? config.alarm_deadline_scope
            : 'due_today_only';
        const dailyDeadlines = this._buildDeadlinesForDate(audit, today, {
            today,
            scopeMode: alarmDeadlineScope
        });
        const prevDeadlines = this._buildDeadlinesForDate(audit, prev, {
            today,
            scopeMode: alarmDeadlineScope
        });
        const selectedDateDeadlines =
            selectedDate === today
                ? dailyDeadlines
                : selectedDate === prev
                    ? prevDeadlines
                    : this._buildDeadlinesForDate(audit, selectedDate, {
                        today,
                        scopeMode: alarmDeadlineScope
                    });

        const auditRawRow = this.db.prepare('SELECT payload_json FROM sicepu_audit_snapshots WHERE id = 1').get();
        let rawAudit = { groups: {} };
        if (auditRawRow?.payload_json) {
            try {
                rawAudit = JSON.parse(auditRawRow.payload_json);
            } catch {
                rawAudit = { groups: {} };
            }
        }
        const staffCompliance = computeStaffComplianceStats(rawAudit, audit, contacts);

        const recentLogs = this.listLogs(30);
        const runtimeStatus = this._computeScheduleRuntimeStatus(now, config);
        const waStatus = this.whatsappService
            ? this.whatsappService.getStatus()
            : { status: 'idle', connected: false, hasSession: false, qrDataUrl: null, me: null, lastError: null };

        const coveredUntilYear = Math.max(2026, ...(holidayList.years || [2026]));
        const curYearNum = Number(String(today).slice(0, 4));
        const curMonthNum = Number(String(today).slice(5, 7));
        const needsNextYearUpdate = curYearNum > coveredUntilYear || (curYearNum === coveredUntilYear && curMonthNum >= 12);

        return {
            selectedDate,
            today,
            prevWorkday: prev,
            isTodayWorkday: this.isEffectiveWorkday(today, config),
            todayHoliday: this.getHolidayInfo(today, config),
            catchupWindowMinutes: runtimeStatus.catchupWindowMinutes,
            nextAutoAction: runtimeStatus.nextAutoAction,
            missedSlotsToday: runtimeStatus.missedSlotsToday,
            holidaySummary: {
                total: holidayList.counts.total,
                customCount: holidayList.counts.custom,
                nextHoliday: holidayList.nextHoliday,
                coveredUntilYear,
                needsNextYearUpdate
            },
            currentTimeWib: currentTimeJakarta(now),
            snapshot,
            audit,
            dailyDeadlines,
            selectedDateDeadlines,
            auditCategories: AUDIT_CATEGORIES,
            auditRuleMeta: AUDIT_RULE_META,
            staffCompliance,
            adminPinStatus: this.getAdminPinStatus(),
            datesSummary: {
                today: {
                    targetDate: today,
                    formattedDate: formatShortIndoDate(today),
                    hasSnapshot: todayEval.hasSnapshot,
                    checkedAt: todayEval.checkedAt,
                    ...todayEval.summary,
                    bhtPendingCount: dailyDeadlines.bhtPendingCount,
                    bhtCompletedCount: dailyDeadlines.bhtCompletedCount,
                    bhtTotalCount: dailyDeadlines.bhtTotalCount,
                    deadlinePendingCount: dailyDeadlines.pendingCount,
                    deadlineCompletedCount: dailyDeadlines.completedCount,
                    deadlineTotalCount: dailyDeadlines.pendingCount + dailyDeadlines.completedCount
                },
                prevWorkday: {
                    targetDate: prev,
                    formattedDate: formatShortIndoDate(prev),
                    hasSnapshot: prevEval.hasSnapshot,
                    checkedAt: prevEval.checkedAt,
                    ...prevEval.summary,
                    bhtPendingCount: prevDeadlines.bhtPendingCount,
                    bhtCompletedCount: prevDeadlines.bhtCompletedCount,
                    bhtTotalCount: prevDeadlines.bhtTotalCount,
                    deadlinePendingCount: prevDeadlines.pendingCount,
                    deadlineCompletedCount: prevDeadlines.completedCount,
                    deadlineTotalCount: prevDeadlines.pendingCount + prevDeadlines.completedCount
                }
            },
            config,
            ruleMeta: RULE_META,
            waStatus,
            groupMembershipError: this.groupMembershipError || null,
            pausedToday: Boolean(config.paused_until_date && today <= config.paused_until_date),
            rendererStatus: getRendererStatus(),
            botMetrics: this._buildBotMetrics(today, waStatus),
            recentLogs,
            snoozes: this.listSnoozes(today),
            safetyNotice: this._buildSafetyNotice(now, config),
            lastFullSync: this.getLastSyncAt(),
            contactsCount: contacts.length,
            contactsReadyCount: contacts.filter(c => c.active && c.phone).length
        };
    }

    getBadgeSummary(now = new Date()) {
        const today = todayJakarta(now);
        const config = this.getConfig();
        const contacts = this.listContacts();
        const todayEval = this._evaluateDateSnapshot(today, config, contacts, now);
        const waStatus = this.whatsappService
            ? this.whatsappService.getStatus()
            : { status: 'idle', connected: false, hasSession: false, sessionConflict: false };

        const waAlert = Boolean(
            this.groupMembershipError ||
            waStatus.sessionConflict ||
            waStatus.status === 'error' ||
            (waStatus.hasSession && !waStatus.connected && waStatus.status === 'disconnected')
        );
        let waAlertReason = '';
        if (this.groupMembershipError) {
            waAlertReason = `Akses grup WA bermasalah: ${this.groupMembershipError}`;
        } else if (waStatus.sessionConflict || waStatus.disconnectCode === 440 || waStatus.disconnectCode === 401) {
            waAlertReason = `Sesi WhatsApp logout / konflik (${waStatus.disconnectCode || '440/401'}). Scan QR atau pakai kode pairing.`;
        } else if (waStatus.status === 'error') {
            waAlertReason = waStatus.lastError || 'Koneksi WhatsApp mengalami kendala.';
        } else if (waStatus.hasSession && !waStatus.connected && waStatus.status === 'disconnected') {
            waAlertReason = 'Bot WhatsApp sedang terputus dari server.';
        }
        const pausedToday = Boolean(config.paused_until_date && today <= config.paused_until_date);
        const botHealth = waAlert
            ? 'alert'
            : (waStatus.connected && config.group_jid && config.auto_send_enabled && !pausedToday)
                ? 'healthy'
                : 'standby';
        return {
            today,
            todayFindingsCases: todayEval.summary?.caseWithFindings || 0,
            todayFindingCount: todayEval.summary?.findingCount || 0,
            checkedAt: todayEval.checkedAt || null,
            waConnected: Boolean(waStatus.connected),
            waStatus: waStatus.status || 'idle',
            waAlert,
            waAlertReason,
            autoSendEnabled: Boolean(config.auto_send_enabled),
            groupConfigured: Boolean(config.group_jid),
            botHealth,
            groupMembershipError: this.groupMembershipError || null,
            pausedToday,
            autoSendEnabled: Boolean(config.auto_send_enabled)
        };
    }

    _buildSafetyNotice(now = new Date(), config = null) {
        const cfg = config || this.getConfig();
        const today = todayJakarta(now);
        const hhmm = currentTimeJakarta(now);
        if (cfg.paused_until_date && today <= cfg.paused_until_date) {
            return {
                isWarning: true,
                code: 'paused_maintenance',
                label: 'Alarm Dijeda Hari Ini',
                reason: `Mode jeda/maintenance aktif s.d. ${formatShortIndoDate(cfg.paused_until_date)}${cfg.pause_reason ? ` (${cfg.pause_reason})` : ''}.`
            };
        }
        if (!this.isEffectiveWorkday(today, cfg)) {
            const hol = this.getHolidayInfo(today, cfg);
            const label = hol
                ? hol.tipe === 'cuti'
                    ? 'Hari Ini Cuti Bersama'
                    : hol.tipe === 'custom'
                        ? 'Hari Ini Libur Lokal'
                        : 'Hari Ini Libur Nasional'
                : 'Hari Ini Akhir Pekan';
            const reason = hol
                ? `Tanggal ${formatShortIndoDate(today)} (${hol.nama}) bukan hari kerja PN. Pengiriman otomatis senyap total; pastikan dulu sebelum kirim manual.`
                : `Tanggal ${formatShortIndoDate(today)} bukan hari kerja PN (akhir pekan). Pengiriman otomatis senyap total; pastikan dulu sebelum kirim manual.`;
            return {
                isWarning: true,
                code: 'non_workday',
                label,
                reason
            };
        }
        if (hhmm < cfg.work_start_hour || hhmm > cfg.work_end_hour) {
            return {
                isWarning: true,
                code: 'outside_work_hours',
                label: 'Di Luar Jam Kerja',
                reason: `Saat ini ${hhmm} WIB (di luar jam kerja ${cfg.work_start_hour}–${cfg.work_end_hour} WIB). Pertimbangkan kembali sebelum mengirim ke grup.`
            };
        }
        return { isWarning: false, code: null, label: null, reason: null };
    }

    resolveTargetDate({ targetDate = null, slotId = null, scope = null } = {}, now = new Date()) {
        const today = todayJakarta(now);
        const config = this.getConfig();
        const holidayFn = this._isHolidayFn(config);
        const prev = previousWorkday(today, holidayFn);
        const slot = slotId ? config.slots.find(s => s.id === slotId) : null;
        const slotTime = slot?.time || currentTimeJakarta(now);
        const effectiveScope = scope || slot?.scope || (isValidIsoDate(targetDate) && targetDate === prev ? 'prev_workday' : 'today');
        if (effectiveScope === 'morning_schedule') {
            return { targetDate: isValidIsoDate(targetDate) ? targetDate : today, slotLabel: slot?.label || 'Jadwal Sidang Pagi Ini', scope: 'morning_schedule', slotTime };
        }
        if (effectiveScope === 'weekly_recap') {
            return { targetDate: today, slotLabel: slot?.label || 'Rekap Kepatuhan Mingguan', scope: 'weekly_recap', slotTime };
        }
        if (effectiveScope === 'critical_only') {
            return { targetDate: today, slotLabel: slot?.label || 'Pantauan Kritis Pimpinan', scope: 'critical_only', slotTime };
        }
        if (effectiveScope === 'tomorrow') {
            const nextWork = addWorkdaysIso(today, 1, holidayFn);
            return { targetDate: nextWork, slotLabel: slot?.label || 'Agenda & Tenggat Besok', scope: 'tomorrow', slotTime };
        }
        if (effectiveScope === 'bas_only') {
            return { targetDate: today, slotLabel: slot?.label || 'Filter Belum E-Doc BAS', scope: 'bas_only', slotTime };
        }
        if (effectiveScope === 'putusan_only') {
            return { targetDate: today, slotLabel: slot?.label || 'Filter Putusan & Anonimisasi', scope: 'putusan_only', slotTime };
        }
        if (effectiveScope === 'sidang_and_bht') {
            return { targetDate: today, slotLabel: slot?.label || 'Sidang, BHT & Inzage Hari Ini', scope: 'sidang_and_bht', slotTime };
        }
        if (effectiveScope === 'bht_morning') {
            return { targetDate: today, slotLabel: slot?.label || 'Pengingat BHT & Unggah Pagi', scope: 'bht_morning', slotTime };
        }
        if (effectiveScope === 'inzage') {
            return { targetDate: today, slotLabel: slot?.label || 'Pengingat Inzage Upaya Hukum', scope: 'inzage', slotTime };
        }
        if (effectiveScope === 'audit_all') {
            return { targetDate: today, slotLabel: slot?.label || 'Audit Keseluruhan EIS', scope: 'audit_all', slotTime };
        }
        if (effectiveScope === 'combined') {
            return { targetDate: today, slotLabel: slot?.label || 'Pengingat Sidang + Audit EIS', scope: 'combined', slotTime };
        }
        if (isValidIsoDate(targetDate)) {
            return { targetDate, slotLabel: slot?.label || 'Pengingat Manual', scope: targetDate === prev ? 'prev_workday' : 'today', slotTime };
        }
        const resolvedDate = effectiveScope === 'prev_workday' ? prev : today;
        const slotLabel = slot?.label || (effectiveScope === 'prev_workday' ? 'Eskalasi H+1 Pagi' : 'Pengingat Berkala');
        return { targetDate: resolvedDate, slotLabel, scope: effectiveScope, slotTime };
    }

    _resolveWaFormat(config, formatOverride = null) {
        if (VALID_WA_FORMATS.has(formatOverride)) return formatOverride;
        if (VALID_WA_FORMATS.has(config?.wa_format)) return config.wa_format;
        return 'image';
    }

    _hasPriorAlarmToday(targetDate) {
        if (!targetDate) return false;
        const row = this.db
            .prepare(
                `SELECT id FROM sicepu_alert_logs
                 WHERE target_date = ? AND status = 'sent' AND finding_count > 0
                   AND slot_id NOT IN ('test', 'all_clear', 'command')
                 LIMIT 1`
            )
            .get(targetDate);
        return Boolean(row);
    }

    _filterAuditForAlarmScope(auditEval = null, { targetDate = null, scopeMode = 'due_today_only' } = {}) {
        if (!auditEval) return { auditEval: null, hiddenCount: 0 };
        const mode = VALID_ALARM_DEADLINE_SCOPES.has(scopeMode) ? scopeMode : 'due_today_only';
        if (mode === 'all') {
            return { auditEval, hiddenCount: 0 };
        }
        const target = isValidIsoDate(targetDate) ? targetDate : todayJakarta();
        const beforeCount =
            (auditEval.bhtReminders?.length || 0) +
            (auditEval.inzageReminders?.length || 0) +
            (auditEval.detentionReminders?.length || 0) +
            (auditEval.minutasiReminders?.length || 0) +
            (auditEval.appealReminders?.length || 0);

        const bhtReminders = (auditEval.bhtReminders || []).filter(item => {
            if (!item) return false;
            if (mode === 'due_today_only') {
                if (item.stage === 'bht_due_today') return true;
                if (item.stage === 'post_bht_upload') {
                    return item.bhtDueDate === target || item.arsipDueDate === target;
                }
                return false;
            }
            // due_and_overdue
            if (item.stage === 'bht_due_today' || item.stage === 'bht_overdue') return true;
            if (item.stage === 'post_bht_upload') {
                return (
                    item.bhtDueDate === target ||
                    item.arsipDueDate === target ||
                    Number(item.daysSinceBht) > 3
                );
            }
            if (item.stage === 'bht_waiting_pbt') return item.severity === 'critical';
            return false;
        });

        const inzageReminders = (auditEval.inzageReminders || []).filter(item => {
            if (!item) return false;
            if (mode === 'due_today_only') {
                return item.inzageDueDate === target || (item.remainingWorkdays != null && Number(item.remainingWorkdays) === 0);
            }
            return (
                item.stage === 'inzage_overdue' ||
                item.inzageDueDate === target ||
                (item.remainingWorkdays != null && Number(item.remainingWorkdays) <= 0)
            );
        });

        const detentionReminders = (auditEval.detentionReminders || []).filter(item => {
            if (!item) return false;
            if (mode === 'due_today_only') {
                return item.daysLeft != null && Number(item.daysLeft) === 0;
            }
            return (
                item.stage === 'missing_end' ||
                item.stage === 'detention_expired' ||
                (item.daysLeft != null && Number(item.daysLeft) <= 0)
            );
        });

        const minutasiReminders = (auditEval.minutasiReminders || []).filter(item => {
            if (!item) return false;
            if (mode === 'due_today_only') {
                return item.daysRemaining != null && Number(item.daysRemaining) === 0;
            }
            return item.stage === 'minutasi_overdue' || (item.daysRemaining != null && Number(item.daysRemaining) <= 0);
        });

        const appealReminders =
            mode === 'due_today_only'
                ? []
                : (auditEval.appealReminders || []).filter(
                      item => item && item.severity === 'critical' && /lewat|habis/i.test(String(item.dueLabel || ''))
                  );

        const afterCount =
            bhtReminders.length +
            inzageReminders.length +
            detentionReminders.length +
            minutasiReminders.length +
            appealReminders.length;

        return {
            auditEval: {
                ...auditEval,
                bhtReminders,
                bhtUpcoming: [],
                inzageReminders,
                inzageMonitoring: [],
                detentionReminders,
                minutasiReminders,
                appealReminders
            },
            hiddenCount: Math.max(0, beforeCount - afterCount)
        };
    }

    _buildDeadlinesForDate(audit, targetDate, { today, scopeMode = 'due_today_only' } = {}) {
        const refToday = isValidIsoDate(today) ? today : todayJakarta();
        const cleanTarget = isValidIsoDate(targetDate) ? targetDate : refToday;
        const isToday = cleanTarget === refToday;
        const matchesDate = value => Boolean(value && String(value).slice(0, 10) === cleanTarget);

        const bhtCompleted = (audit?.bhtCompleted || []).filter(
            item =>
                item &&
                (matchesDate(item.bhtDueDate) ||
                    matchesDate(item.tanggal_bht) ||
                    matchesDate(item.arsipDueDate) ||
                    matchesDate(item.tanggal_masuk_arsip))
        );
        const inzageCompleted = (audit?.inzageMonitoring || []).filter(
            item => item && (matchesDate(item.notifyDate) || matchesDate(item.execDate))
        );

        let bhtReminders = [];
        let inzageReminders = [];
        let detentionReminders = [];
        let minutasiReminders = [];
        let appealReminders = [];
        let hiddenCount = 0;

        if (isToday) {
            const filtered = this._filterAuditForAlarmScope(audit, {
                targetDate: refToday,
                scopeMode
            });
            const scoped = filtered.auditEval;
            hiddenCount = filtered.hiddenCount;
            bhtReminders = scoped?.bhtReminders || [];
            inzageReminders = scoped?.inzageReminders || [];
            detentionReminders = scoped?.detentionReminders || [];
            minutasiReminders = scoped?.minutasiReminders || [];
            appealReminders = scoped?.appealReminders || [];
        } else {
            bhtReminders = (audit?.bhtReminders || []).filter(
                item =>
                    item &&
                    (matchesDate(item.bhtDueDate) ||
                        matchesDate(item.arsipDueDate) ||
                        matchesDate(item.tanggal_bht))
            );
            inzageReminders = (audit?.inzageReminders || []).filter(
                item => item && matchesDate(item.inzageDueDate)
            );
        }

        const pendingCount =
            bhtReminders.length +
            inzageReminders.length +
            detentionReminders.length +
            minutasiReminders.length +
            appealReminders.length;
        const completedCount = bhtCompleted.length + inzageCompleted.length;
        const bhtPendingCount = bhtReminders.length;
        const bhtCompletedCount = bhtCompleted.length;
        const bhtTotalCount = bhtPendingCount + bhtCompletedCount;

        return {
            targetDate: cleanTarget,
            isToday,
            scopeMode: isToday ? scopeMode : 'exact_date',
            hiddenCount,
            bhtReminders,
            bhtCompleted,
            inzageReminders,
            inzageCompleted,
            detentionReminders,
            minutasiReminders,
            appealReminders,
            pendingCount,
            completedCount,
            bhtPendingCount,
            bhtCompletedCount,
            bhtTotalCount,
            // Keep totalCount === pendingCount for backward compatibility with existing callers/tests.
            totalCount: pendingCount
        };
    }

    _filterSnoozedData({ evalData = null, auditEval = null, snoozedMap = new Map() } = {}) {
        if (!snoozedMap || snoozedMap.size === 0) {
            return { evalData, auditEval, snoozedItems: [] };
        }
        const matchedMap = new Map();
        const isSnoozed = nomor => {
            const key = normalizeCaseKey(nomor);
            const hit = key ? snoozedMap.get(key) : null;
            if (hit && !matchedMap.has(key)) {
                matchedMap.set(key, { nomor_perkara: hit.nomor_perkara || nomor, reason: hit.reason });
            }
            return Boolean(hit);
        };

        const filteredEval = evalData
            ? {
                  ...evalData,
                  hearings: (evalData.hearings || []).filter(h => !(!h.upcoming && h.findings?.length > 0 && isSnoozed(h.nomor_perkara)))
              }
            : null;
        const filteredAudit = auditEval
            ? {
                  ...auditEval,
                  byCase: (auditEval.byCase || []).filter(c => !isSnoozed(c.nomor_perkara)),
                  bhtReminders: (auditEval.bhtReminders || []).filter(b => !isSnoozed(b.nomor_perkara)),
                  inzageReminders: (auditEval.inzageReminders || []).filter(z => !isSnoozed(z.nomor_perkara)),
                  detentionReminders: (auditEval.detentionReminders || []).filter(d => !isSnoozed(d.nomor_perkara)),
                  minutasiReminders: (auditEval.minutasiReminders || []).filter(m => !isSnoozed(m.nomor_perkara)),
                  appealReminders: (auditEval.appealReminders || []).filter(a => !isSnoozed(a.nomor_perkara))
              }
            : null;

        return {
            evalData: filteredEval,
            auditEval: filteredAudit,
            snoozedItems: Array.from(matchedMap.values())
        };
    }

    _computeMorningProgressNote({ targetDate, currentFindings = 0 } = {}) {
        if (!targetDate) return '';
        const firstRow = this.db
            .prepare(
                `SELECT finding_count FROM sicepu_alert_logs
                 WHERE target_date = ? AND status = 'sent' AND finding_count > 0
                   AND slot_id NOT IN ('test', 'all_clear', 'command', 'admin_test')
                   AND slot_id NOT LIKE '%jadwal%'
                   AND slot_id NOT LIKE '%jumat%'
                 ORDER BY id ASC
                 LIMIT 1`
            )
            .get(targetDate);
        if (!firstRow) return '';
        const morningCount = Number(firstRow.finding_count || 0);
        const nowCount = Number(currentFindings || 0);
        if (morningCount <= 0) return '';
        if (morningCount > nowCount) {
            const resolved = morningCount - nowCount;
            return `Progres sejak pagi: ${resolved} dari ${morningCount} temuan sudah dilengkapi (tersisa ${nowCount}).`;
        }
        if (morningCount === nowCount && nowCount > 0) {
            return `Belum ada pengurangan temuan sejak pengingat sebelumnya (${nowCount} poin tetap aktif).`;
        }
        return '';
    }

    _computeResolvedSinceMorning({ targetDate, activeCases = [] } = {}) {
        if (!targetDate) return [];
        const firstRow = this.db
            .prepare(
                `SELECT cases_json FROM sicepu_alert_logs
                 WHERE target_date = ? AND status = 'sent' AND finding_count > 0
                   AND cases_json IS NOT NULL
                   AND slot_id NOT IN ('test', 'all_clear', 'command', 'admin_test')
                   AND slot_id NOT LIKE '%jadwal%'
                   AND slot_id NOT LIKE '%jumat%'
                 ORDER BY id ASC
                 LIMIT 1`
            )
            .get(targetDate);
        if (!firstRow?.cases_json) return [];
        try {
            const morningCases = JSON.parse(firstRow.cases_json);
            if (!Array.isArray(morningCases)) return [];
            const activeSet = new Set((activeCases || []).map(c => String(c)));
            return morningCases.filter(c => c && !activeSet.has(String(c)));
        } catch {
            return [];
        }
    }

    _getMorningCaseSet(targetDate) {
        if (!targetDate) return new Set();
        const firstRow = this.db
            .prepare(
                `SELECT cases_json FROM sicepu_alert_logs
                 WHERE target_date = ? AND status = 'sent' AND finding_count > 0
                   AND cases_json IS NOT NULL
                   AND slot_id NOT IN ('test', 'all_clear', 'command', 'admin_test')
                   AND slot_id NOT LIKE '%jadwal%'
                   AND slot_id NOT LIKE '%jumat%'
                 ORDER BY id ASC
                 LIMIT 1`
            )
            .get(targetDate);
        if (!firstRow?.cases_json) return new Set();
        try {
            const parsed = JSON.parse(firstRow.cases_json);
            return Array.isArray(parsed) ? new Set(parsed.map(c => String(c))) : new Set();
        } catch {
            return new Set();
        }
    }

    _computeTomorrowPreview(auditEval = null) {
        if (!auditEval) return '';
        const bhtTomorrow = (auditEval.bhtUpcoming || []).filter(it => Number(it.daysUntilBht) === 1);
        const detSoon = (auditEval.detentionReminders || []).filter(it => {
            const days = Number(it.daysRemaining ?? it.daysLeft);
            return Number.isFinite(days) && days <= 3;
        });
        const parts = [];
        if (bhtTomorrow.length > 0) {
            const sample = bhtTomorrow.slice(0, 2).map(x => x.nomor_perkara).join(', ');
            parts.push(`${bhtTomorrow.length} BHT jatuh tempo besok (${sample}${bhtTomorrow.length > 2 ? ', …' : ''})`);
        }
        if (detSoon.length > 0) {
            parts.push(`${detSoon.length} penahanan <= 3 hari`);
        }
        return parts.length > 0 ? `Info Besok: ${parts.join(' · ')}` : '';
    }

    _computeWeeklyResponseMetrics(today) {
        const startIso = shiftIsoDate(today, -6);
        const rows = this.db
            .prepare(
                `SELECT target_date, slot_id, finding_count, sent_at
                 FROM sicepu_alert_logs
                 WHERE target_date >= ? AND target_date <= ? AND status = 'sent'
                   AND slot_id NOT IN ('test', 'command', 'admin_test')
                 ORDER BY target_date ASC, id ASC`
            )
            .all(startIso, today);
        const byDay = new Map();
        for (const r of rows) {
            if (!byDay.has(r.target_date)) byDay.set(r.target_date, []);
            byDay.get(r.target_date).push(r);
        }
        let workdaysWithAlarm = 0;
        let clearedBefore15Count = 0;
        const clearDurationsMin = [];
        for (const [dt, dayRows] of byDay.entries()) {
            const firstAlarm = dayRows.find(
                x => x.slot_id !== 'all_clear' && Number(x.finding_count) > 0 && !String(x.slot_id).includes('jadwal') && !String(x.slot_id).includes('jumat')
            );
            if (!firstAlarm) continue;
            workdaysWithAlarm += 1;
            const clearRow = dayRows.find(x => x.slot_id === 'all_clear' && Date.parse(x.sent_at) >= Date.parse(firstAlarm.sent_at));
            if (clearRow) {
                const startMs = Date.parse(firstAlarm.sent_at);
                const clearMs = Date.parse(clearRow.sent_at);
                if (Number.isFinite(startMs) && Number.isFinite(clearMs) && clearMs >= startMs) {
                    clearDurationsMin.push(Math.round((clearMs - startMs) / 60000));
                }
                const clearHHMM = currentTimeJakarta(new Date(clearRow.sent_at));
                if (clearHHMM < '15:00') clearedBefore15Count += 1;
            }
        }
        if (workdaysWithAlarm === 0) {
            return { workdaysWithAlarm: 0, clearedBefore15Count: 0, avgClearMinutes: null, avgClearLabel: '', before15Text: '', summaryText: '' };
        }
        const avgClearMinutes = clearDurationsMin.length > 0
            ? Math.round(clearDurationsMin.reduce((a, b) => a + b, 0) / clearDurationsMin.length)
            : null;
        let avgClearLabel = '';
        if (avgClearMinutes != null) {
            const h = Math.floor(avgClearMinutes / 60);
            const m = avgClearMinutes % 60;
            avgClearLabel = h > 0 ? `${h}j ${m}m` : `${m}m`;
        }
        const before15Text = `${clearedBefore15Count}/${workdaysWithAlarm} hari tuntas sebelum 15:00`;
        const summaryText = avgClearLabel
            ? `${before15Text} · Rata-rata tuntas ${avgClearLabel}`
            : before15Text;
        return { workdaysWithAlarm, clearedBefore15Count, avgClearMinutes, avgClearLabel, before15Text, summaryText };
    }

    _extractPayloadSnapshotMeta(cardPayload = {}) {
        const cases = new Set();
        const sigs = [];
        for (const sec of cardPayload?.sections || []) {
            if (!sec || !Array.isArray(sec.rows)) continue;
            if (['bht_upcoming', 'bht_completed', 'inzage_monitoring', 'inzage_completed', 'weekly_recap', 'case_detail'].includes(sec.kind)) continue;
            for (const row of sec.rows) {
                if (row?.nomor_perkara) cases.add(row.nomor_perkara);
                const detailKey = Array.isArray(row?.findings)
                    ? row.findings.map(f => `${f.ruleLabel}:${f.detail}`).join('|')
                    : Array.isArray(row?.tasks)
                        ? row.tasks.join('|')
                        : (row?.detail || row?.dueLabel || '');
                sigs.push(`${sec.kind}:${row?.nomor_perkara || ''}:${row?.dueLabel || ''}:${detailKey}`);
            }
        }
        const activeCases = Array.from(cases).sort();
        const fingerprint = sigs.length > 0
            ? crypto.createHash('sha1').update(sigs.sort().join('\n')).digest('hex').slice(0, 16)
            : '';
        return { activeCases, fingerprint };
    }

    _buildAlertCardPayload({
        resolved,
        alert,
        evalData = null,
        auditEval = null,
        dashboardUrl = '',
        isFollowUp = false,
        progressNote = '',
        snoozedItems = [],
        focusSection = null,
        now = new Date()
    }) {
        const scope = resolved.scope;
        const configForPreview = this.getConfig();
        const sections = [];
        const actionableHearings = (evalData?.hearings || []).filter(
            h => !h.upcoming && Array.isArray(h.findings) && h.findings.length > 0
        );

        const pushBhtSections = () => {
            const detRows = (auditEval?.detentionReminders || []).map(mapDetentionToCardRow);
            const bhtRows = (auditEval?.bhtReminders || []).map(mapBhtToCardRow);
            const inzRows = (auditEval?.inzageReminders || []).map(mapInzageToCardRow);
            const inzMonRows = (auditEval?.inzageMonitoring || []).map(mapInzageMonitoringToCardRow);
            const minRows = (auditEval?.minutasiReminders || []).map(mapMinutasiToCardRow);
            const allApp = auditEval?.appealReminders || [];
            const appRows = allApp.filter(a => a.kind !== 'delegasi' && a.kind !== 'eksekusi').map(mapAppealToCardRow);
            const delRows = allApp.filter(a => a.kind === 'delegasi' || a.kind === 'eksekusi').map(mapAppealToCardRow);
            if (focusSection === 'detention') {
                if (detRows.length > 0) sections.push({ kind: 'detention', title: 'PRIORITAS: Penahanan Kritis', rows: detRows });
                return;
            }
            if (focusSection === 'inzage') {
                if (inzRows.length > 0) sections.push({ kind: 'inzage', title: 'Pengingat Inzage Upaya Hukum (Banding / Kasasi / PK)', rows: inzRows });
                if (inzMonRows.length > 0) sections.push({ kind: 'inzage_monitoring', title: 'Sedang Masa / Sudah Inzage', rows: inzMonRows });
                return;
            }
            if (focusSection === 'appeals') {
                if (appRows.length > 0) sections.push({ kind: 'appeals', title: 'Upaya Hukum (Banding / Kasasi / PK)', rows: appRows });
                if (delRows.length > 0) sections.push({ kind: 'delegations', title: 'Delegasi Masuk & Eksekusi', rows: delRows });
                return;
            }
            if (detRows.length > 0) sections.push({ kind: 'detention', title: 'PRIORITAS: Penahanan Kritis', rows: detRows });
            if (bhtRows.length > 0) sections.push({ kind: 'bht', title: 'Pengingat BHT & Unggah/Arsip', rows: bhtRows });
            if (inzRows.length > 0) sections.push({ kind: 'inzage', title: 'Pengingat Inzage Upaya Hukum (Banding / Kasasi / PK)', rows: inzRows });
            if (minRows.length > 0) sections.push({ kind: 'minutasi', title: 'Pengingat Minutasi (H-2 / H-1 / Lewat)', rows: minRows });
            if (appRows.length > 0) sections.push({ kind: 'appeals', title: 'Upaya Hukum (Banding / Kasasi / PK)', rows: appRows });
            if (delRows.length > 0) sections.push({ kind: 'delegations', title: 'Delegasi Masuk & Eksekusi', rows: delRows });
            if (!focusSection) {
                const todayIso = todayJakarta(now);
                const prevIso = previousWorkday(todayIso, this._isHolidayFn(configForPreview));
                const recentDone = (auditEval?.bhtCompleted || []).filter(
                    b => b && (b.tanggal_bht === todayIso || b.bhtDueDate === todayIso || b.tanggal_bht === prevIso || b.bhtDueDate === prevIso)
                );
                if (recentDone.length > 0) {
                    sections.push({
                        kind: 'bht_completed',
                        title: 'BHT Sudah Diinput (Hari Ini / Kemarin)',
                        rows: recentDone.map(mapBhtCompletedToCardRow)
                    });
                }
            }
        };

        if (scope === 'inzage') {
            const inzRows = (auditEval?.inzageReminders || []).map(mapInzageToCardRow);
            const inzMonRows = (auditEval?.inzageMonitoring || []).map(mapInzageMonitoringToCardRow);
            if (inzRows.length > 0) {
                sections.push({ kind: 'inzage', title: 'Pengingat Inzage Upaya Hukum (Banding / Kasasi / PK)', rows: inzRows });
            }
            if (inzMonRows.length > 0) {
                sections.push({ kind: 'inzage_monitoring', title: 'Sedang Masa / Sudah Inzage', rows: inzMonRows });
            }
        } else if (scope === 'bht_morning') {
            pushBhtSections();
        } else if (scope === 'audit_all') {
            const auditRows = (auditEval?.byCase || [])
                .map(entry => mapAuditCaseToCardRow(entry, false))
                .filter(Boolean);
            if (auditRows.length > 0) {
                sections.push({ kind: 'audit', title: 'Audit Keseluruhan EIS (A–F)', rows: auditRows });
            }
        } else if (scope === 'sidang_and_bht') {
            const detRows = (auditEval?.detentionReminders || []).map(mapDetentionToCardRow);
            if (detRows.length > 0) {
                sections.push({ kind: 'detention', title: 'PRIORITAS: Penahanan Kritis', rows: detRows });
            }
            const hRows = actionableHearings.map(mapHearingToCardRow);
            if (hRows.length > 0) {
                sections.push({ kind: 'hearings', title: 'Sidang Hari Ini', rows: hRows });
            }
            const bhtRows = (auditEval?.bhtReminders || []).map(mapBhtToCardRow);
            if (bhtRows.length > 0) {
                sections.push({ kind: 'bht', title: 'BHT & Kewajiban Unggah', rows: bhtRows });
            }
            const inzRows = (auditEval?.inzageReminders || []).map(mapInzageToCardRow);
            if (inzRows.length > 0) {
                sections.push({ kind: 'inzage', title: 'Inzage Upaya Hukum (7 Hari Kerja)', rows: inzRows });
            }
            const minRows = (auditEval?.minutasiReminders || []).map(mapMinutasiToCardRow);
            if (minRows.length > 0) {
                sections.push({ kind: 'minutasi', title: 'Pengingat Minutasi (H-2 / H-1 / Lewat)', rows: minRows });
            }
            const allApp = auditEval?.appealReminders || [];
            const appRows = allApp.filter(a => a.kind !== 'delegasi' && a.kind !== 'eksekusi').map(mapAppealToCardRow);
            if (appRows.length > 0) {
                sections.push({ kind: 'appeals', title: 'Upaya Hukum (Banding / Kasasi / PK)', rows: appRows });
            }
            const delRows = allApp.filter(a => a.kind === 'delegasi' || a.kind === 'eksekusi').map(mapAppealToCardRow);
            if (delRows.length > 0) {
                sections.push({ kind: 'delegations', title: 'Delegasi Masuk & Eksekusi', rows: delRows });
            }
        } else if (scope === 'combined') {
            const hRows = actionableHearings.map(mapHearingToCardRow);
            if (hRows.length > 0) {
                sections.push({ kind: 'hearings', title: 'Sidang Hari Ini', rows: hRows });
            }
            const inzRows = (auditEval?.inzageReminders || []).map(mapInzageToCardRow);
            if (inzRows.length > 0) {
                sections.push({ kind: 'inzage', title: 'Inzage Upaya Hukum (7 Hari Kerja)', rows: inzRows });
            }
            const auditRows = (auditEval?.byCase || [])
                .map(entry => mapAuditCaseToCardRow(entry, true))
                .filter(Boolean);
            if (auditRows.length > 0) {
                sections.push({ kind: 'audit', title: 'Audit EIS Kritis', rows: auditRows });
            }
        } else if (scope === 'prev_workday') {
            const hRows = actionableHearings.map(mapHearingToCardRow);
            if (hRows.length > 0) {
                sections.push({ kind: 'hearings', title: 'Sidang Kemarin (H-1)', rows: hRows });
            }
            const bhtRows = (auditEval?.bhtReminders || []).map(mapBhtToCardRow);
            if (bhtRows.length > 0) {
                sections.push({ kind: 'bht', title: 'BHT & Arsip Kemarin (H-1)', rows: bhtRows });
            }
            const inzRows = (auditEval?.inzageReminders || []).map(mapInzageToCardRow);
            if (inzRows.length > 0) {
                sections.push({ kind: 'inzage', title: 'Inzage Kemarin (H-1)', rows: inzRows });
            }
            const bhtDoneRows = (auditEval?.bhtCompleted || []).map(mapBhtCompletedToCardRow);
            if (bhtDoneRows.length > 0) {
                sections.push({ kind: 'bht_completed', title: 'BHT Sudah Diinput Kemarin', rows: bhtDoneRows });
            }
            const inzDoneRows = (auditEval?.inzageCompleted || []).map(mapInzageCompletedToCardRow);
            if (inzDoneRows.length > 0) {
                sections.push({ kind: 'inzage_completed', title: 'Inzage Selesai Kemarin', rows: inzDoneRows });
            }
        } else {
            const hRows = actionableHearings.map(mapHearingToCardRow);
            if (hRows.length > 0) {
                const label = 'Sidang Tanggal Dipilih';
                sections.push({ kind: 'hearings', title: label, rows: hRows });
            }
        }

        const headerTitle = resolveEscalationHeader({
            scope: resolved.scope,
            slotLabel: resolved.slotLabel,
            slotTime: resolved.slotTime
        });
        const checkedWib = `${currentTimeJakarta(now)} WIB`;
        const plainTitle =
            headerTitle
                .replace(/[\p{Extended_Pictographic}\uFE0F\u2705]/gu, '')
                .replace(/[*`]/g, '')
                .replace(/\s+/g, ' ')
                .trim() || 'Si Cepu';

        const draftPayload = { sections };
        const { activeCases, fingerprint } = this._extractPayloadSnapshotMeta(draftPayload);
        const morningCaseSet = isFollowUp ? this._getMorningCaseSet(resolved.targetDate) : new Set();
        if (isFollowUp && morningCaseSet.size > 0) {
            for (const sec of sections) {
                if (!sec || !Array.isArray(sec.rows)) continue;
                if (['bht_upcoming', 'bht_completed', 'inzage_monitoring', 'inzage_completed', 'weekly_recap', 'case_detail'].includes(sec.kind)) continue;
                for (const row of sec.rows) {
                    if (!row?.nomor_perkara) continue;
                    row.followUpOrigin = morningCaseSet.has(row.nomor_perkara) ? 'sejak_pagi' : 'baru';
                }
            }
        }
        const resolvedSinceMorning = isFollowUp
            ? this._computeResolvedSinceMorning({ targetDate: resolved.targetDate, activeCases })
            : [];
        const tomorrowPreview = (resolved.scope === 'sidang_and_bht' && isFollowUp && configForPreview.alarm_deadline_scope === 'all')
            ? this._computeTomorrowPreview(auditEval)
            : '';

        const sippCheckedAt = formatSnapshotWibLabel(evalData?.checkedAt || auditEval?.checkedAt, now);
        const staleBanner = isFollowUp && /Belum ada pengurangan temuan/i.test(progressNote || '')
            ? 'BELUM ADA UPDATE SEJAK PENGINGAT PAGI'
            : '';

        const runtimeForCard = this._computeScheduleRuntimeStatus(now, configForPreview);
        const nextAutoCheckLabel = runtimeForCard.nextAutoAction?.shortLabel || '';

        let prevWorkdayBanner = '';
        if (resolved.scope === 'sidang_and_bht' && !isFollowUp && configForPreview.include_prev_summary_in_morning) {
            const prevIso = previousWorkday(resolved.targetDate, this._isHolidayFn(configForPreview));
            const contactsForPrev = this.listContacts();
            const prevSnap = this._evaluateDateSnapshot(prevIso, configForPreview, contactsForPrev, now);
            const prevAudit = this._evaluateAuditSnapshot(configForPreview, contactsForPrev, now);
            const prevDl = this._buildDeadlinesForDate(prevAudit, prevIso, { today: resolved.targetDate, scopeMode: configForPreview.alarm_deadline_scope });
            const prevHBad = Number(prevSnap?.summary?.caseWithFindings || 0);
            const prevBhtBad = Number(prevDl?.pendingCount || 0);
            if (prevHBad > 0 || prevBhtBad > 0) {
                const pBits = [];
                if (prevHBad > 0) pBits.push(`${prevHBad} sidang`);
                if (prevBhtBad > 0) pBits.push(`${prevBhtBad} BHT/Inzage`);
                prevWorkdayBanner = `Sisa Kemarin (${formatShortIndoDate(prevIso)}): ${pBits.join(' · ')} belum beres — ketik !cepu kemarin`;
            }
        }

        const breakdownParts = [];
        if (actionableHearings.length > 0) breakdownParts.push(`${actionableHearings.length} sidang`);
        const bhtPendingForCap = auditEval?.bhtReminders?.length || 0;
        if (bhtPendingForCap > 0) breakdownParts.push(`${bhtPendingForCap} BHT/Arsip`);
        const inzPendingForCap = auditEval?.inzageReminders?.length || 0;
        if (inzPendingForCap > 0) breakdownParts.push(`${inzPendingForCap} Inzage`);
        const detPendingForCap = auditEval?.detentionReminders?.length || 0;
        if (detPendingForCap > 0) breakdownParts.push(`${detPendingForCap} Tahanan`);
        const breakdownLabel = (scope === 'sidang_and_bht' || scope === 'prev_workday' || scope === 'bht_morning') && breakdownParts.length > 0
            ? breakdownParts.join(' + ')
            : '';

        const summaryStrip = [];
        if (evalData?.summary) {
            const totalH = Number(evalData.summary.hearingCount || 0);
            const cleanH = Number(evalData.summary.cleanCount || 0);
            const badH = Number(evalData.summary.caseWithFindings || 0);
            if (totalH > 0) {
                summaryStrip.push({
                    label: 'Sidang',
                    value: `${cleanH}/${totalH} Lengkap${badH > 0 ? ` · ${badH} Belum` : ''}`,
                    tone: badH > 0 ? 'danger' : 'ok'
                });
            }
        }
        const bhtInzCount =
            (auditEval?.bhtReminders?.length || 0) +
            (auditEval?.inzageReminders?.length || 0) +
            (auditEval?.detentionReminders?.length || 0);
        if (bhtInzCount > 0 || scope === 'sidang_and_bht' || scope === 'bht_morning') {
            summaryStrip.push({
                label: 'BHT & Inzage',
                value: bhtInzCount > 0 ? `${bhtInzCount} Perkara` : '0',
                tone: bhtInzCount > 0 ? 'danger' : 'ok'
            });
        }
        summaryStrip.push({
            label: 'Total',
            value: alert.findingCount > 0 ? `${alert.findingCount} Temuan` : '0 Temuan (Tuntas)',
            tone: alert.findingCount > 0 ? 'danger' : 'ok'
        });

        const cardPayload = {
            title: plainTitle,
            subtitle: `${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
            targetDate: resolved.targetDate,
            findingCount: alert.findingCount,
            caseCount: alert.caseCount,
            checkedAt: checkedWib,
            sippCheckedAt,
            thirdKpiLabel: 'Data SIPP',
            thirdKpiValue: sippCheckedAt,
            dashboardUrl,
            isFollowUp,
            staleBanner,
            progressNote: progressNote || '',
            resolvedSinceMorning,
            prevWorkdayBanner,
            tomorrowPreview,
            summaryStrip,
            nextAutoCheckLabel,
            snoozedItems,
            sections
        };

        const captionMeta = {
            headerTitle,
            targetDate: resolved.targetDate,
            slotLabel: resolved.slotLabel,
            sippCheckedAt,
            scope: resolved.scope,
            progressNote: progressNote || '',
            breakdownLabel,
            findingCount: alert.findingCount,
            caseCount: alert.caseCount,
            mentions: alert.mentions,
            taggedNames: alert.taggedNames,
            untaggedNames: alert.untaggedNames,
            dashboardUrl,
            isFollowUp
        };
        const caption = buildImageAlertCaption(captionMeta);

        return { cardPayload, caption, captionMeta, isFollowUp, progressNote, activeCases, fingerprint, resolvedSinceMorning };
    }

    _buildAlertForScope({ resolved, config, contacts, now, formatOverride = null, focusSection = null, bypassDeadlineFilter = false }) {
        const groupBy = config.wa_group_by === 'case' ? 'case' : 'staff';
        const effectiveFormat = this._resolveWaFormat(config, formatOverride);
        const waFormat = effectiveFormat === 'detailed' ? 'detailed' : 'compact';
        const isCompact = waFormat !== 'detailed';
        const dashboardUrl = config.dashboard_url || '';
        const alarmDeadlineScope = VALID_ALARM_DEADLINE_SCOPES.has(config.alarm_deadline_scope)
            ? config.alarm_deadline_scope
            : 'due_today_only';
        const isFollowUp =
            this._hasPriorAlarmToday(resolved.targetDate) &&
            (resolved.scope === 'sidang_and_bht' || String(resolved.slotTime || '') >= '14:30');
        const snoozedMap = this._getSnoozedMap(resolved.targetDate);

        if (resolved.scope === 'morning_schedule') {
            const evalData = this._evaluateDateSnapshot(resolved.targetDate, config, contacts, now);
            const hearings = evalData.hearings || [];
            const findContact = buildContactLookup(contacts);
            const mentions = new Set();
            const taggedNames = new Set();
            const untaggedNames = new Set();
            for (const h of hearings) {
                const recipients = resolveStaffRecipients(h.staff || {}, new Set(config.tag_roles || ['panitera']), config.tag_roles, findContact);
                for (const rec of recipients) {
                    if (rec.jid) {
                        mentions.add(rec.jid);
                        taggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                    } else {
                        untaggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                    }
                }
            }
            const headerTitle = resolveEscalationHeader({
                scope: resolved.scope,
                slotLabel: resolved.slotLabel,
                slotTime: resolved.slotTime
            });
            const lines = [
                headerTitle,
                `📅 ${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                `📊 *${hearings.length} jadwal sidang* terdaftar hari ini.`,
                ''
            ];
            if (hearings.length === 0) {
                lines.push('Tidak ada jadwal sidang terdaftar pada hari ini.');
            } else {
                hearings.slice(0, 15).forEach((h, idx) => {
                    const jamTxt = h.jam_sidang_short ? `${h.jam_sidang_short} WIB` : '-';
                    lines.push(`${idx + 1}. *${h.nomor_perkara}* (${jamTxt}) · ${h.agenda || '-'}`);
                });
                if (hearings.length > 15) lines.push(`…dan *${hearings.length - 15} sidang lainnya*.`);
            }
            const mentionArr = Array.from(mentions);
            if (mentionArr.length > 0) {
                lines.push('');
                lines.push(`PP: ${mentionArr.map(j => `@${String(j).split('@')[0]}`).join(' ')}`);
            }
            const checkedWib = `${currentTimeJakarta(now)} WIB`;
            const cardPayload = {
                title: 'SI CEPU · JADWAL SIDANG PAGI',
                subtitle: `${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                findingCount: 0,
                caseCount: hearings.length,
                firstKpiLabel: 'Total Jadwal Sidang',
                firstKpiValue: hearings.length,
                secondKpiLabel: 'PP / JS Terlibat',
                secondKpiValue: mentions.size,
                thirdKpiLabel: 'Diperiksa',
                thirdKpiValue: checkedWib,
                badgeText: 'JADWAL PAGI',
                badgeTone: 'info',
                checkedAt: checkedWib,
                dashboardUrl,
                sections: hearings.length > 0 ? [{ kind: 'schedule', title: 'Jadwal Sidang Hari Ini', rows: hearings.map(mapScheduleToCardRow) }] : []
            };
            const captionMeta = {
                headerTitle,
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: 'morning_schedule',
                findingCount: 0,
                caseCount: hearings.length,
                mentions: mentionArr,
                taggedNames: Array.from(taggedNames),
                untaggedNames: Array.from(untaggedNames),
                dashboardUrl
            };
            return {
                hasSnapshot: evalData.hasSnapshot,
                checkedAt: evalData.checkedAt,
                format: effectiveFormat,
                text: lines.join('\n').trimEnd(),
                mentions: mentionArr,
                findingCount: 0,
                caseCount: hearings.length,
                taggedNames: Array.from(taggedNames),
                untaggedNames: Array.from(untaggedNames),
                cardPayload,
                caption: buildImageAlertCaption(captionMeta),
                captionMeta,
                isFollowUp: false
            };
        }

        if (resolved.scope === 'weekly_recap') {
            const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const auditRawRow = this.db.prepare('SELECT payload_json FROM sicepu_audit_snapshots WHERE id = 1').get();
            let rawAudit = { groups: {} };
            if (auditRawRow?.payload_json) {
                try {
                    rawAudit = JSON.parse(auditRawRow.payload_json);
                } catch {
                    rawAudit = { groups: {} };
                }
            }
            const staffCompliance = computeStaffComplianceStats(rawAudit, auditEval, contacts);
            const ppOnly = staffCompliance.filter(s => s.role === 'panitera');
            const ranking = ppOnly.length > 0 ? ppOnly : staffCompliance;
            const avgRate = ranking.length > 0
                ? Math.round(ranking.reduce((sum, s) => sum + Number(s.complianceRate || 0), 0) / ranking.length)
                : 100;
            const topRules = (auditEval.byRule || []).slice(0, 4).map(r => ({
                label: r.ruleLabel || r.ruleId,
                count: r.count || r.items?.length || 0
            }));
            const headerTitle = resolveEscalationHeader({
                scope: resolved.scope,
                slotLabel: resolved.slotLabel,
                slotTime: resolved.slotTime
            });
            const positiveMetrics = config.weekly_recap_positive_metrics_enabled === true
                ? this._computeWeeklyResponseMetrics(resolved.targetDate)
                : null;
            const posLine = positiveMetrics?.summaryText ? `🎉 ${positiveMetrics.summaryText}` : '';
            const lines = [
                headerTitle,
                `📅 ${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                `📊 Rata-rata kepatuhan PP: *${avgRate}%* (${ranking.length} petugas · ${auditEval.summary.actionableFindings} temuan aktif)`,
                ...(posLine ? [posLine] : []),
                ''
            ];
            ranking.slice(0, 8).forEach((s, idx) => {
                lines.push(`${idx + 1}. *${s.name}* — ${s.complianceRate}% (${s.cleanCases}/${s.totalCases} bersih)`);
            });
            const checkedWib = `${currentTimeJakarta(now)} WIB`;
            const recapRow = { ranking, topRules };
            if (positiveMetrics?.summaryText) {
                recapRow.positiveMetrics = positiveMetrics;
            }
            const cardPayload = {
                title: 'SI CEPU · REKAP MINGGUAN',
                subtitle: `${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                findingCount: auditEval.summary.actionableFindings,
                caseCount: auditEval.summary.totalCases,
                firstKpiLabel: 'Petugas Dinilai',
                firstKpiValue: ranking.length,
                secondKpiLabel: 'Rata-rata Kepatuhan',
                secondKpiValue: `${avgRate}%`,
                thirdKpiLabel: 'Diperiksa',
                thirdKpiValue: checkedWib,
                badgeText: 'REKAP MINGGUAN',
                badgeTone: 'info',
                checkedAt: checkedWib,
                dashboardUrl,
                sections: [{ kind: 'weekly_recap', title: 'Peringkat Kepatuhan Petugas & Tren Temuan', rows: [recapRow] }]
            };
            const captionMeta = {
                headerTitle,
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: 'weekly_recap',
                progressNote: positiveMetrics?.summaryText || '',
                findingCount: auditEval.summary.actionableFindings,
                caseCount: auditEval.summary.totalCases,
                mentions: [],
                taggedNames: [],
                untaggedNames: [],
                dashboardUrl
            };
            return {
                hasSnapshot: auditEval.hasSnapshot,
                checkedAt: auditEval.checkedAt,
                format: effectiveFormat,
                text: lines.join('\n').trimEnd(),
                mentions: [],
                findingCount: auditEval.summary.actionableFindings,
                caseCount: auditEval.summary.totalCases,
                taggedNames: [],
                untaggedNames: [],
                cardPayload,
                caption: buildImageAlertCaption(captionMeta),
                captionMeta,
                isFollowUp: false
            };
        }

        if (resolved.scope === 'critical_only') {
            const rawEvalData = this._evaluateDateSnapshot(resolved.targetDate, config, contacts, now);
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const { evalData, auditEval, snoozedItems } = this._filterSnoozedData({ evalData: rawEvalData, auditEval: rawAuditEval, snoozedMap });
            const detRows = (auditEval?.detentionReminders || []).map(mapDetentionToCardRow);
            const bhtCrit = (auditEval?.bhtReminders || []).filter(b => b.severity === 'critical' || b.stage === 'bht_overdue' || b.stage === 'bht_due_today');
            const bhtRows = bhtCrit.map(mapBhtToCardRow);
            const inzCrit = (auditEval?.inzageReminders || []).filter(z => z.stage === 'inzage_overdue' || z.stage === 'inzage_due_soon');
            const inzRows = inzCrit.map(mapInzageToCardRow);
            const minCrit = (auditEval?.minutasiReminders || []).filter(m => m.severity === 'critical');
            const minRows = minCrit.map(mapMinutasiToCardRow);
            const appCrit = (auditEval?.appealReminders || []).filter(a => a.severity === 'critical');
            const appRows = appCrit.map(mapAppealToCardRow);
            const critHearings = (evalData?.hearings || []).filter(
                h => !h.upcoming && Array.isArray(h.findings) && h.findings.some(f => f.urgent24h || f.severity !== 'warning')
            );
            const hRows = critHearings.map(mapHearingToCardRow);

            const sections = [];
            if (detRows.length > 0) sections.push({ kind: 'detention', title: 'PRIORITAS: Penahanan Kritis', rows: detRows });
            if (bhtRows.length > 0) sections.push({ kind: 'bht', title: 'BHT Lewat / Jatuh Tempo', rows: bhtRows });
            if (inzRows.length > 0) sections.push({ kind: 'inzage', title: 'Inzage Lewat / Mendesak', rows: inzRows });
            if (hRows.length > 0) sections.push({ kind: 'hearings', title: 'Sidang Hari Ini (Urgent / Kritis)', rows: hRows });
            if (minRows.length > 0) sections.push({ kind: 'minutasi', title: 'Minutasi Kritis', rows: minRows });
            if (appRows.length > 0) sections.push({ kind: 'appeals', title: 'Upaya Hukum Kritis', rows: appRows });

            const ppCounts = new Map();
            const ppLabels = new Map();
            const caseSet = new Set();
            let findingTotal = 0;
            for (const sec of sections) {
                for (const row of sec.rows) {
                    if (row.nomor_perkara) caseSet.add(row.nomor_perkara);
                    findingTotal += Array.isArray(row.findings) && row.findings.length > 0
                        ? row.findings.length
                        : Array.isArray(row.tasks) && row.tasks.length > 0
                            ? row.tasks.length
                            : 1;
                    const owner = (row.staff?.panitera || [])[0] || (row.staff?.jurusita || [])[0] || 'Belum ada PP';
                    const ownerKey = stripAcademicTitles(owner) || owner.toLowerCase();
                    if (!ppLabels.has(ownerKey)) ppLabels.set(ownerKey, formatPersonShortName(owner));
                    ppCounts.set(ownerKey, (ppCounts.get(ownerKey) || 0) + 1);
                }
            }
            const ppSummaryBanner = ppCounts.size > 0
                ? `Ringkasan per PP: ${Array.from(ppCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, c]) => `${ppLabels.get(k) || k} (${c})`).join(' · ')}`
                : '';
            const headerTitle = resolveEscalationHeader({
                scope: resolved.scope,
                slotLabel: resolved.slotLabel,
                slotTime: resolved.slotTime
            });
            const checkedWib = `${currentTimeJakarta(now)} WIB`;
            const cardPayload = {
                title: 'SI CEPU · KRITIS PIMPINAN',
                subtitle: `${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                findingCount: findingTotal,
                caseCount: caseSet.size,
                checkedAt: checkedWib,
                sippCheckedAt: checkedWib,
                thirdKpiLabel: 'Data SIPP',
                thirdKpiValue: checkedWib,
                badgeText: findingTotal > 0 ? `${findingTotal} KRITIS` : 'AMAN',
                badgeTone: findingTotal > 0 ? undefined : 'ok',
                ppSummaryBanner,
                snoozedItems,
                dashboardUrl,
                sections
            };
            const captionMeta = {
                headerTitle,
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                sippCheckedAt: checkedWib,
                scope: 'critical_only',
                findingCount: findingTotal,
                caseCount: caseSet.size,
                mentions: [],
                taggedNames: [],
                untaggedNames: [],
                dashboardUrl
            };
            const caption = buildImageAlertCaption(captionMeta);
            return {
                hasSnapshot: rawEvalData.hasSnapshot || rawAuditEval.hasSnapshot,
                checkedAt: rawEvalData.checkedAt || rawAuditEval.checkedAt,
                format: effectiveFormat,
                text: `${headerTitle}\n${caption}`,
                mentions: [],
                findingCount: findingTotal,
                caseCount: caseSet.size,
                taggedNames: [],
                untaggedNames: [],
                cardPayload,
                caption,
                captionMeta,
                isFollowUp: false
            };
        }

        if (resolved.scope === 'tomorrow') {
            const nextWork = resolved.targetDate || addWorkdaysIso(todayJakarta(now), 1, this._isHolidayFn(config));
            const rawEvalData = this._evaluateDateSnapshot(nextWork, config, contacts, now);
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const hearings = rawEvalData.hearings || [];
            const bhtNext = (rawAuditEval?.bhtUpcoming || []).filter(it => Number(it.daysUntilBht) === 1);
            const detSoon = (rawAuditEval?.detentionReminders || []).filter(it => {
                const d = Number(it.daysRemaining ?? it.daysLeft);
                return Number.isFinite(d) && d <= 3;
            });
            const sections = [];
            if (detSoon.length > 0) {
                sections.push({ kind: 'detention', title: 'Penahanan Berakhir <= 3 Hari', rows: detSoon.map(mapDetentionToCardRow) });
            }
            if (hearings.length > 0) {
                sections.push({
                    kind: 'schedule',
                    title: `Jadwal Sidang Besok (${formatShortIndoDate(nextWork)})`,
                    rows: hearings.map(h => ({
                        nomor_perkara: h.nomor_perkara,
                        urutan: h.urutan,
                        jam: h.jam_sidang_short || '',
                        ruangan: h.ruangan || '',
                        agenda: h.agenda || '-',
                        upcoming: true,
                        findingCount: 0,
                        staff: extractCardStaffNames(h.staffSummary, h.staff)
                    }))
                });
            }
            if (bhtNext.length > 0) {
                sections.push({ kind: 'bht_upcoming', title: 'BHT Jatuh Tempo Besok', rows: bhtNext.map(mapBhtToCardRow) });
            }
            const totalCaseCount = new Set([
                ...hearings.map(h => h.nomor_perkara),
                ...bhtNext.map(b => b.nomor_perkara),
                ...detSoon.map(d => d.nomor_perkara)
            ].filter(Boolean)).size;
            const headerTitle = resolveEscalationHeader({ scope: 'tomorrow', slotLabel: resolved.slotLabel, slotTime: resolved.slotTime });
            const checkedWib = `${currentTimeJakarta(now)} WIB`;
            const cardPayload = {
                title: 'SI CEPU · BESOK',
                subtitle: `${formatShortIndoDate(nextWork)} · ${resolved.slotLabel}`,
                findingCount: detSoon.length,
                caseCount: totalCaseCount,
                checkedAt: checkedWib,
                sippCheckedAt: checkedWib,
                badgeText: totalCaseCount > 0 ? `${totalCaseCount} PERKARA` : 'KOSONG',
                badgeTone: detSoon.length > 0 ? undefined : 'info',
                dashboardUrl,
                sections
            };
            const captionMeta = {
                headerTitle,
                targetDate: nextWork,
                slotLabel: resolved.slotLabel,
                sippCheckedAt: checkedWib,
                scope: 'tomorrow',
                findingCount: detSoon.length,
                caseCount: totalCaseCount,
                mentions: [],
                taggedNames: [],
                untaggedNames: [],
                dashboardUrl
            };
            const caption = buildImageAlertCaption(captionMeta);
            return {
                hasSnapshot: rawEvalData.hasSnapshot || rawAuditEval.hasSnapshot,
                checkedAt: rawEvalData.checkedAt || rawAuditEval.checkedAt,
                format: effectiveFormat,
                text: `${headerTitle}\n${caption}`,
                mentions: [],
                findingCount: detSoon.length,
                caseCount: totalCaseCount,
                taggedNames: [],
                untaggedNames: [],
                cardPayload,
                caption,
                captionMeta,
                isFollowUp: false
            };
        }

        if (resolved.scope === 'bas_only' || resolved.scope === 'putusan_only') {
            const isBas = resolved.scope === 'bas_only';
            const matchRule = r => isBas
                ? /bas/i.test(String(r?.ruleId || '')) || /\bbas\b/i.test(String(r?.ruleLabel || ''))
                : /decision|putusan|anonim/i.test(String(r?.ruleId || '')) || /putusan|anonim/i.test(String(r?.ruleLabel || ''));
            const rawEvalData = this._evaluateDateSnapshot(resolved.targetDate, config, contacts, now);
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const { evalData, auditEval, snoozedItems } = this._filterSnoozedData({ evalData: rawEvalData, auditEval: rawAuditEval, snoozedMap });
            const filteredHearings = (evalData?.hearings || [])
                .filter(h => !h.upcoming && Array.isArray(h.findings))
                .map(h => ({ ...h, findings: h.findings.filter(matchRule) }))
                .filter(h => h.findings.length > 0);
            const filteredAuditCases = (auditEval?.byCase || [])
                .map(c => ({ ...c, findings: (c.findings || []).filter(f => f.actionable !== false && matchRule(f)) }))
                .filter(c => c.findings.length > 0);
            const sections = [];
            if (filteredHearings.length > 0) {
                sections.push({
                    kind: 'hearings',
                    title: isBas ? 'Sidang Belum E-Doc BAS' : 'Sidang Belum Putusan / Anonim',
                    rows: filteredHearings.map(mapHearingToCardRow)
                });
            }
            if (filteredAuditCases.length > 0) {
                sections.push({
                    kind: 'audit',
                    title: isBas ? 'Audit Belum E-Doc BAS' : 'Audit Belum Putusan / Anonim',
                    rows: filteredAuditCases.map(c => mapAuditCaseToCardRow(c, false)).filter(Boolean)
                });
            }
            const caseSet = new Set([
                ...filteredHearings.map(h => h.nomor_perkara),
                ...filteredAuditCases.map(c => c.nomor_perkara)
            ].filter(Boolean));
            const totalFindings =
                filteredHearings.reduce((s, h) => s + h.findings.length, 0) +
                filteredAuditCases.reduce((s, c) => s + c.findings.length, 0);
            const headerTitle = resolveEscalationHeader({ scope: resolved.scope, slotLabel: resolved.slotLabel, slotTime: resolved.slotTime });
            const checkedWib = `${currentTimeJakarta(now)} WIB`;
            const cardPayload = {
                title: isBas ? 'SI CEPU · BELUM BAS' : 'SI CEPU · PUTUSAN & ANONIM',
                subtitle: `${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                findingCount: totalFindings,
                caseCount: caseSet.size,
                checkedAt: checkedWib,
                sippCheckedAt: checkedWib,
                badgeText: totalFindings > 0 ? `${totalFindings} TEMUAN` : 'LENGKAP',
                badgeTone: totalFindings > 0 ? undefined : 'ok',
                snoozedItems,
                dashboardUrl,
                sections
            };
            const captionMeta = {
                headerTitle,
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                sippCheckedAt: checkedWib,
                scope: resolved.scope,
                findingCount: totalFindings,
                caseCount: caseSet.size,
                mentions: [],
                taggedNames: [],
                untaggedNames: [],
                dashboardUrl
            };
            const caption = buildImageAlertCaption(captionMeta);
            return {
                hasSnapshot: rawEvalData.hasSnapshot || rawAuditEval.hasSnapshot,
                checkedAt: rawEvalData.checkedAt || rawAuditEval.checkedAt,
                format: effectiveFormat,
                text: `${headerTitle}\n${caption}`,
                mentions: [],
                findingCount: totalFindings,
                caseCount: caseSet.size,
                taggedNames: [],
                untaggedNames: [],
                cardPayload,
                caption,
                captionMeta,
                isFollowUp: false
            };
        }

        if (resolved.scope === 'inzage') {
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const { auditEval, snoozedItems } = this._filterSnoozedData({ auditEval: rawAuditEval, snoozedMap });
            const inzList = auditEval?.inzageReminders || [];
            const monList = auditEval?.inzageMonitoring || [];
            const findContact = buildContactLookup(contacts);
            const inzRoles = Array.from(new Set([...(config.tag_roles || ['panitera']), 'panitera', 'jurusita']));
            const inzRoleSet = new Set(inzRoles);
            const mentions = new Set();
            const taggedNames = new Set();
            const untaggedNames = new Set();

            for (const item of inzList) {
                const recipients = resolveStaffRecipients(item.staff || {}, inzRoleSet, inzRoles, findContact);
                for (const rec of recipients) {
                    if (rec.jid) {
                        mentions.add(rec.jid);
                        taggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                    } else {
                        untaggedNames.add(`${rec.roleLabel}: ${rec.name}`);
                    }
                }
            }

            const headerTitle = resolveEscalationHeader({
                scope: resolved.scope,
                slotLabel: resolved.slotLabel,
                slotTime: resolved.slotTime
            });
            const lines = [
                headerTitle,
                `📅 ${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                `📊 *${inzList.length} perkara* perlu pemberitahuan inzage · *${monList.length} perkara* sedang masa/sudah inzage.`,
                ''
            ];
            if (inzList.length === 0) {
                lines.push('✅ Semua upaya hukum aktif sudah diberitahukan inzage.');
            } else {
                inzList.slice(0, 15).forEach((item, idx) => {
                    const level = item.appealLevel || 'Banding';
                    const due = item.dueCountdownLabel || `Hari ke-${item.workdaysElapsed ?? 0}/7hk`;
                    const task = (item.tasks && item.tasks[0]) || 'Laksanakan pemberitahuan inzage';
                    lines.push(`${idx + 1}. *[${level}] ${item.nomor_perkara}* — ${due} · ${task}`);
                });
                if (inzList.length > 15) lines.push(`…dan *${inzList.length - 15} perkara inzage lainnya*.`);
            }
            if (monList.length > 0) {
                lines.push('');
                lines.push(`👁️ *Pantauan Masa Inzage (${monList.length}):*`);
                monList.slice(0, 8).forEach(m => {
                    lines.push(`• [${m.appealLevel || 'Banding'}] ${m.nomor_perkara} — ${m.statusText}`);
                });
            }
            const mentionArr = Array.from(mentions);
            if (mentionArr.length > 0) {
                lines.push('');
                lines.push(`Petugas (PP/JS): ${mentionArr.map(j => `@${String(j).split('@')[0]}`).join(' ')}`);
            }
            const alert = {
                text: lines.join('\n').trimEnd(),
                mentions: mentionArr,
                findingCount: inzList.length,
                caseCount: inzList.length,
                taggedNames: Array.from(taggedNames),
                untaggedNames: Array.from(untaggedNames)
            };
            const media = this._buildAlertCardPayload({
                resolved,
                alert,
                auditEval,
                dashboardUrl,
                isFollowUp: false,
                snoozedItems,
                focusSection: 'inzage',
                now
            });
            return {
                hasSnapshot: rawAuditEval.hasSnapshot,
                checkedAt: rawAuditEval.checkedAt,
                format: effectiveFormat,
                ...alert,
                ...media
            };
        }

        if (resolved.scope === 'bht_morning') {
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const { auditEval: unsnoozedAudit, snoozedItems } = this._filterSnoozedData({ auditEval: rawAuditEval, snoozedMap });
            const { auditEval, hiddenCount: hiddenDeadlinesCount } = bypassDeadlineFilter
                ? { auditEval: unsnoozedAudit, hiddenCount: 0 }
                : this._filterAuditForAlarmScope(unsnoozedAudit, { targetDate: resolved.targetDate, scopeMode: alarmDeadlineScope });
            const alert = formatBhtMorningWhatsAppAlert({
                today: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: resolved.scope,
                slotTime: resolved.slotTime,
                auditEval,
                contacts,
                tagRoles: config.tag_roles,
                groupBy,
                format: waFormat,
                dashboardUrl
            });
            const media = this._buildAlertCardPayload({ resolved, alert, auditEval, dashboardUrl, isFollowUp: false, snoozedItems, focusSection, now });
            return {
                hasSnapshot: rawAuditEval.hasSnapshot,
                checkedAt: rawAuditEval.checkedAt,
                format: effectiveFormat,
                hiddenDeadlinesCount,
                ...alert,
                ...media
            };
        }
        if (resolved.scope === 'audit_all') {
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const { auditEval, snoozedItems } = this._filterSnoozedData({ auditEval: rawAuditEval, snoozedMap });
            const alert = formatComprehensiveWhatsAppAlert({
                today: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: resolved.scope,
                slotTime: resolved.slotTime,
                auditEval,
                contacts,
                tagRoles: config.tag_roles,
                groupBy,
                format: waFormat,
                dashboardUrl
            });
            const progressNote = isFollowUp
                ? this._computeMorningProgressNote({ targetDate: resolved.targetDate, currentFindings: alert.findingCount })
                : '';
            const media = this._buildAlertCardPayload({ resolved, alert, auditEval, dashboardUrl, isFollowUp, progressNote, snoozedItems, now });
            return {
                hasSnapshot: rawAuditEval.hasSnapshot,
                checkedAt: rawAuditEval.checkedAt,
                format: effectiveFormat,
                ...alert,
                ...media
            };
        }

        const rawEvalData = this._evaluateDateSnapshot(resolved.targetDate, config, contacts, now);

        if (resolved.scope === 'sidang_and_bht') {
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const { evalData, auditEval: unsnoozedAudit, snoozedItems } = this._filterSnoozedData({
                evalData: rawEvalData,
                auditEval: rawAuditEval,
                snoozedMap
            });
            const { auditEval, hiddenCount: hiddenDeadlinesCount } = bypassDeadlineFilter
                ? { auditEval: unsnoozedAudit, hiddenCount: 0 }
                : this._filterAuditForAlarmScope(unsnoozedAudit, { targetDate: resolved.targetDate, scopeMode: alarmDeadlineScope });
            const hearingAlert = formatWhatsAppAlert({
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: resolved.scope,
                slotTime: resolved.slotTime,
                evaluatedHearings: evalData.hearings,
                contacts,
                tagRoles: config.tag_roles,
                groupBy,
                format: waFormat,
                dashboardUrl,
                omitHeader: true,
                omitFooter: true
            });
            const bhtAlert = formatBhtMorningWhatsAppAlert({
                today: resolved.targetDate,
                slotLabel: 'Cek Jatuh Tempo BHT, Inzage & Upload Pasca-Minutasi',
                scope: 'bht_morning',
                slotTime: resolved.slotTime,
                auditEval,
                contacts,
                tagRoles: config.tag_roles,
                groupBy,
                format: waFormat,
                dashboardUrl,
                omitHeader: true,
                omitFooter: true
            });

            const mentions = Array.from(new Set([...hearingAlert.mentions, ...bhtAlert.mentions]));
            const taggedNames = Array.from(new Set([...hearingAlert.taggedNames, ...bhtAlert.taggedNames]));
            const untaggedNames = Array.from(new Set([...hearingAlert.untaggedNames, ...bhtAlert.untaggedNames]));
            const headerTitle = resolveEscalationHeader({
                scope: resolved.scope,
                slotLabel: resolved.slotLabel,
                slotTime: resolved.slotTime
            });
            const inzCount = auditEval.inzageReminders?.length || 0;
            const inzStat = inzCount > 0 ? ` · *${inzCount} Inzage Upaya Hukum*` : '';
            const totalCombinedFindings = hearingAlert.findingCount + bhtAlert.findingCount;
            const progressNote = isFollowUp
                ? this._computeMorningProgressNote({ targetDate: resolved.targetDate, currentFindings: totalCombinedFindings })
                : '';
            const parts = [
                headerTitle,
                `📅 ${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                `📊 *${hearingAlert.caseCount} Sidang* · *${auditEval.bhtReminders?.length || 0} BHT*${inzStat}`,
                ''
            ];
            if (isFollowUp && totalCombinedFindings > 0) {
                parts.push(`⏰ *Pengingat Ulang Sore:* Temuan berikut belum dikonfirmasi/dilengkapi hari ini:`);
                if (progressNote) parts.push(`📈 ${progressNote}`);
                parts.push('');
            }
            if (hearingAlert.findingCount > 0 || bhtAlert.findingCount === 0) {
                parts.push(`▸ *SIDANG HARI INI*`);
                parts.push(hearingAlert.text);
                parts.push('');
            }
            if (bhtAlert.findingCount > 0 || (auditEval.bhtUpcoming?.length || 0) > 0) {
                parts.push(`▸ *BHT, INZAGE & UNGGAH*`);
                parts.push(bhtAlert.text);
                parts.push('');
            }
            parts.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));

            const combinedAlert = {
                text: parts.join('\n').trimEnd(),
                mentions,
                findingCount: totalCombinedFindings,
                caseCount: hearingAlert.caseCount + bhtAlert.caseCount,
                taggedNames,
                untaggedNames
            };
            const media = this._buildAlertCardPayload({ resolved, alert: combinedAlert, evalData, auditEval, dashboardUrl, isFollowUp, progressNote, snoozedItems, now });
            return {
                hasSnapshot: rawEvalData.hasSnapshot || rawAuditEval.hasSnapshot,
                checkedAt: rawEvalData.checkedAt || rawAuditEval.checkedAt,
                format: effectiveFormat,
                hiddenDeadlinesCount,
                ...combinedAlert,
                ...media
            };
        }

        if (resolved.scope === 'prev_workday') {
            const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const { evalData, auditEval: unsnoozedAudit, snoozedItems } = this._filterSnoozedData({
                evalData: rawEvalData,
                auditEval: rawAuditEval,
                snoozedMap
            });
            const prevDeadlines = this._buildDeadlinesForDate(unsnoozedAudit, resolved.targetDate, {
                today: todayJakarta(now),
                scopeMode: alarmDeadlineScope
            });
            const prevAuditEval = {
                ...(unsnoozedAudit || {}),
                bhtReminders: prevDeadlines.bhtReminders,
                bhtCompleted: prevDeadlines.bhtCompleted,
                inzageReminders: prevDeadlines.inzageReminders,
                inzageCompleted: prevDeadlines.inzageCompleted,
                detentionReminders: [],
                minutasiReminders: [],
                appealReminders: []
            };
            const hearingAlert = formatWhatsAppAlert({
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: resolved.scope,
                slotTime: resolved.slotTime,
                evaluatedHearings: evalData.hearings,
                contacts,
                tagRoles: config.tag_roles,
                groupBy,
                format: waFormat,
                dashboardUrl,
                omitHeader: true,
                omitFooter: true
            });
            const bhtAlert = formatBhtMorningWhatsAppAlert({
                today: resolved.targetDate,
                slotLabel: 'BHT & Inzage Kemarin (H-1)',
                scope: 'bht_morning',
                slotTime: resolved.slotTime,
                auditEval: prevAuditEval,
                contacts,
                tagRoles: config.tag_roles,
                groupBy,
                format: waFormat,
                dashboardUrl,
                omitHeader: true,
                omitFooter: true
            });
            const mentions = Array.from(new Set([...hearingAlert.mentions, ...bhtAlert.mentions]));
            const taggedNames = Array.from(new Set([...hearingAlert.taggedNames, ...bhtAlert.taggedNames]));
            const untaggedNames = Array.from(new Set([...hearingAlert.untaggedNames, ...bhtAlert.untaggedNames]));
            const totalFindings = hearingAlert.findingCount + bhtAlert.findingCount;
            const totalCases = hearingAlert.caseCount + bhtAlert.caseCount;
            const headerTitle = resolveEscalationHeader({
                scope: resolved.scope,
                slotLabel: resolved.slotLabel,
                slotTime: resolved.slotTime
            });
            const parts = [
                headerTitle,
                `📅 ${formatShortIndoDate(resolved.targetDate)} · Sidang, BHT & Inzage Kemarin (H-1)`,
                `📊 *${hearingAlert.caseCount} Sidang belum lengkap* · *${prevDeadlines.pendingCount} BHT/Inzage belum beres*${prevDeadlines.completedCount > 0 ? ` · *${prevDeadlines.completedCount} tuntas ✓*` : ''}`,
                ''
            ];
            if (hearingAlert.findingCount > 0 || (prevDeadlines.pendingCount === 0 && prevDeadlines.completedCount === 0)) {
                parts.push(`▸ *SIDANG KEMARIN (H-1)*`);
                parts.push(hearingAlert.text);
                parts.push('');
            }
            if (prevDeadlines.pendingCount > 0) {
                parts.push(`▸ *BHT & INZAGE KEMARIN (H-1)*`);
                parts.push(bhtAlert.text);
                parts.push('');
            }
            if (prevDeadlines.bhtCompleted.length > 0) {
                parts.push(`✅ *BHT Sudah Diinput Kemarin (${prevDeadlines.bhtCompleted.length}):*`);
                for (const d of prevDeadlines.bhtCompleted.slice(0, 6)) {
                    const arsipTxt = d.tanggal_masuk_arsip
                        ? ` · Arsip ${formatShortIndoDate(d.tanggal_masuk_arsip)}`
                        : (d.hasArsip ? ' · Sudah Arsip' : '');
                    parts.push(`• *${d.nomor_perkara}* · BHT ${formatShortIndoDate(d.tanggal_bht)}${arsipTxt} ✓`);
                }
                parts.push('');
            }
            parts.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));
            const mergedPrevAlert = {
                text: parts.join('\n').trimEnd(),
                mentions,
                findingCount: totalFindings,
                caseCount: totalCases,
                taggedNames,
                untaggedNames
            };
            const media = this._buildAlertCardPayload({
                resolved,
                alert: mergedPrevAlert,
                evalData,
                auditEval: prevAuditEval,
                dashboardUrl,
                isFollowUp: false,
                snoozedItems,
                now
            });
            return {
                hasSnapshot: rawEvalData.hasSnapshot || rawAuditEval.hasSnapshot,
                checkedAt: rawEvalData.checkedAt || rawAuditEval.checkedAt,
                format: effectiveFormat,
                ...mergedPrevAlert,
                ...media
            };
        }

        if (resolved.scope !== 'combined') {
            const { evalData, snoozedItems } = this._filterSnoozedData({ evalData: rawEvalData, snoozedMap });
            const hearingAlert = formatWhatsAppAlert({
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: resolved.scope,
                slotTime: resolved.slotTime,
                evaluatedHearings: evalData.hearings,
                contacts,
                tagRoles: config.tag_roles,
                groupBy,
                format: waFormat,
                dashboardUrl
            });
            const progressNote = isFollowUp
                ? this._computeMorningProgressNote({ targetDate: resolved.targetDate, currentFindings: hearingAlert.findingCount })
                : '';
            const media = this._buildAlertCardPayload({ resolved, alert: hearingAlert, evalData, dashboardUrl, isFollowUp, progressNote, snoozedItems, now });
            return {
                hasSnapshot: rawEvalData.hasSnapshot,
                checkedAt: rawEvalData.checkedAt,
                format: effectiveFormat,
                ...hearingAlert,
                ...media
            };
        }

        const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
        const { evalData, auditEval, snoozedItems } = this._filterSnoozedData({
            evalData: rawEvalData,
            auditEval: rawAuditEval,
            snoozedMap
        });
        const hearingAlert = formatWhatsAppAlert({
            targetDate: resolved.targetDate,
            slotLabel: resolved.slotLabel,
            scope: resolved.scope,
            slotTime: resolved.slotTime,
            evaluatedHearings: evalData.hearings,
            contacts,
            tagRoles: config.tag_roles,
            groupBy,
            format: waFormat,
            dashboardUrl,
            omitHeader: true,
            omitFooter: true
        });
        const auditCritical = formatComprehensiveWhatsAppAlert({
            today: resolved.targetDate,
            slotLabel: 'Temuan Kritis Audit EIS Keseluruhan',
            scope: 'audit_all',
            slotTime: resolved.slotTime,
            auditEval,
            contacts,
            tagRoles: config.tag_roles,
            groupBy,
            format: waFormat,
            dashboardUrl,
            omitHeader: true,
            omitFooter: true,
            criticalOnly: true,
            maxCases: 8
        });

        const mentions = Array.from(new Set([...hearingAlert.mentions, ...auditCritical.mentions]));
        const taggedNames = Array.from(new Set([...hearingAlert.taggedNames, ...auditCritical.taggedNames]));
        const untaggedNames = Array.from(new Set([...hearingAlert.untaggedNames, ...auditCritical.untaggedNames]));
        const headerTitle = resolveEscalationHeader({
            scope: resolved.scope,
            slotLabel: resolved.slotLabel,
            slotTime: resolved.slotTime
        });
        const parts = [
            headerTitle,
            `📅 ${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
            `📊 *${hearingAlert.caseCount} Sidang* · *${auditCritical.caseCount} Audit Kritis*`,
            ''
        ];
        if (hearingAlert.findingCount > 0 || auditCritical.findingCount === 0) {
            parts.push(`▸ *SIDANG HARI INI*`);
            parts.push(hearingAlert.text);
            parts.push('');
        }
        if (auditCritical.findingCount > 0) {
            parts.push(`▸ *AUDIT EIS KRITIS*`);
            parts.push(auditCritical.text);
            parts.push('');
        }
        parts.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));

        const mergedAlert = {
            text: parts.join('\n').trimEnd(),
            mentions,
            findingCount: hearingAlert.findingCount + auditCritical.findingCount,
            caseCount: hearingAlert.caseCount + auditCritical.caseCount,
            taggedNames,
            untaggedNames
        };
        const progressNote = isFollowUp
            ? this._computeMorningProgressNote({ targetDate: resolved.targetDate, currentFindings: mergedAlert.findingCount })
            : '';
        const media = this._buildAlertCardPayload({ resolved, alert: mergedAlert, evalData, auditEval, dashboardUrl, isFollowUp, progressNote, snoozedItems, now });
        return {
            hasSnapshot: rawEvalData.hasSnapshot || rawAuditEval.hasSnapshot,
            checkedAt: rawEvalData.checkedAt || rawAuditEval.checkedAt,
            format: effectiveFormat,
            ...mergedAlert,
            ...media
        };
    }

    previewAlert({ targetDate = null, slotId = null, scope = null, format = null, now = new Date() } = {}) {
        const config = this.getConfig();
        const contacts = this.listContacts();
        const resolved = this.resolveTargetDate({ targetDate, slotId, scope }, now);
        const alert = this._buildAlertForScope({ resolved, config, contacts, now, formatOverride: format });
        const safetyNotice = this._buildSafetyNotice(now, config);

        return {
            targetDate: resolved.targetDate,
            slotLabel: resolved.slotLabel,
            scope: resolved.scope,
            group_jid: config.group_jid,
            group_name: config.group_name,
            waConnected: Boolean(this.whatsappService?.isConnected()),
            rendererStatus: getRendererStatus(),
            safetyNotice,
            ...alert
        };
    }

    async _renderAlertPages(alert, { maxPages = null } = {}) {
        const configMax = maxPages ?? (this.getConfig().single_image_summary ? 1 : MAX_PAGES);
        if (this.imageRenderer === renderSiCepuCardPng) {
            const { pages } = await renderSiCepuCardPages(alert.cardPayload, { maxPages: configMax });
            return pages;
        }
        const rendered = await this.imageRenderer(alert.cardPayload);
        if (Array.isArray(rendered?.pages)) return rendered.pages.slice(0, configMax);
        return [
            {
                buffer: rendered.buffer,
                width: rendered.width,
                height: rendered.height,
                pageNumber: 1,
                totalPages: 1
            }
        ];
    }

    async _deletePriorDailyAlertMessages(targetDate, groupJid) {
        if (!groupJid || typeof this.whatsappService?.deleteGroupMessage !== 'function') return 0;
        const rows = this.db
            .prepare(
                `SELECT id, provider_message_id FROM sicepu_alert_logs
                 WHERE target_date = ? AND group_jid = ? AND status = 'sent'
                   AND provider_message_id IS NOT NULL
                   AND slot_id NOT IN ('all_clear', 'test', 'command', 'admin_test')
                 ORDER BY id DESC`
            )
            .all(targetDate, groupJid);
        let deleted = 0;
        for (const r of rows) {
            const res = await this.whatsappService.deleteGroupMessage(groupJid, r.provider_message_id).catch(() => ({ deleted: false }));
            if (res?.deleted) deleted += 1;
        }
        return deleted;
    }

    async previewAlertWithMedia({ targetDate = null, slotId = null, scope = null, format = null, now = new Date() } = {}) {
        const { cardPayload, captionMeta, ...preview } = this.previewAlert({ targetDate, slotId, scope, format, now });
        if (preview.format === 'image' && typeof this.imageRenderer === 'function' && cardPayload) {
            try {
                const pages = await this._renderAlertPages({ cardPayload });
                const images = pages.map((p, idx) => ({
                    dataUrl: `data:image/png;base64,${p.buffer.toString('base64')}`,
                    width: p.width,
                    height: p.height,
                    pageNumber: p.pageNumber || idx + 1,
                    totalPages: p.totalPages || pages.length
                }));
                const caption =
                    images.length > 1 && captionMeta
                        ? buildImageAlertCaption({ ...captionMeta, totalPages: images.length })
                        : preview.caption;
                return {
                    ...preview,
                    caption,
                    images,
                    imageDataUrl: images[0]?.dataUrl || null,
                    imageWidth: images[0]?.width || null,
                    imageHeight: images[0]?.height || null
                };
            } catch (err) {
                this.logger.error('[SiCepu-Preview] Gagal merender gambar pratinjau:', err.message);
                return {
                    ...preview,
                    images: [],
                    imageDataUrl: null,
                    imageError: err.message
                };
            }
        }
        return {
            ...preview,
            images: [],
            imageDataUrl: null
        };
    }

    async _deliverGroupAlert({ groupJid, alert, quoted = null, priority = 'normal' }) {
        const deliverOpts = { ...(quoted ? { quoted } : {}), priority };
        const nowMs = Date.now();
        const circuitOpen = this.mediaCircuitOpenUntilMs > nowMs;
        if (
            !circuitOpen &&
            alert.format === 'image' &&
            typeof this.whatsappService?.sendGroupImage === 'function' &&
            typeof this.imageRenderer === 'function' &&
            alert.cardPayload
        ) {
            try {
                const pages = await this._renderAlertPages(alert);
                const firstCaption =
                    pages.length > 1 && alert.captionMeta
                        ? buildImageAlertCaption({ ...alert.captionMeta, totalPages: pages.length })
                        : (alert.caption || alert.text);
                let firstMessageId = null;
                let firstRawMessage = null;
                for (let i = 0; i < pages.length; i += 1) {
                    const p = pages[i];
                    const pageCaption = i === 0 ? firstCaption : '';
                    const pageMentions = i === 0 ? (alert.mentions || []) : [];
                    const res = await this.whatsappService.sendGroupImage(
                        groupJid,
                        p.buffer,
                        pageCaption,
                        pageMentions,
                        i === 0 ? deliverOpts : { priority }
                    );
                    if (res?.messageId && Array.isArray(alert.activeCases) && alert.activeCases.length > 0) {
                        this._rememberBotMessage(res.messageId, groupJid, alert.targetDate || todayJakarta(new Date()), alert.activeCases);
                    }
                    if (i === 0) {
                        firstMessageId = res.messageId;
                        firstRawMessage = res.rawMessage || null;
                    }
                }
                this.consecutiveMediaFailures = 0;
                return {
                    messageId: firstMessageId,
                    rawMessage: firstRawMessage,
                    deliveryMode: 'image',
                    pageCount: pages.length,
                    messageText: firstCaption
                };
            } catch (err) {
                this.consecutiveMediaFailures += 1;
                if (this.consecutiveMediaFailures >= 2) {
                    this.mediaCircuitOpenUntilMs = Date.now() + 15 * 60000;
                    this.logger.warn('[SiCepu-WA] Circuit breaker media PNG terbuka 15 menit setelah 2x gagal.');
                }
                this.logger.error('[SiCepu-WA] Gagal render/kirim gambar, fallback ke teks:', err.message);
            }
        }
        const res = await this.whatsappService.sendGroupMessage(groupJid, alert.text, alert.mentions || [], deliverOpts);
        if (res?.messageId && Array.isArray(alert.activeCases) && alert.activeCases.length > 0) {
            this._rememberBotMessage(res.messageId, groupJid, alert.targetDate || todayJakarta(new Date()), alert.activeCases);
        }
        return { messageId: res.messageId, rawMessage: res.rawMessage || null, deliveryMode: 'text', pageCount: 0, messageText: alert.text };
    }

    async sendAdminTestScreenshot({ targetDate = null, slotId = null, scope = null, format = null, adminPhone = null, now = new Date() } = {}) {
        const config = this.getConfig();
        const targetPhone = normalizePhone(adminPhone || config.admin_it_phone);
        if (!targetPhone) {
            throw new Error('Nomor WhatsApp Admin IT belum diisi di Pengaturan WA Si Cepu.');
        }
        if (!this.whatsappService || !this.whatsappService.isConnected()) {
            throw new Error('WhatsApp belum terhubung. Scan QR code terlebih dahulu.');
        }
        const resolved = this.resolveTargetDate({ targetDate, slotId, scope }, now);
        const contacts = this.listContacts();
        const alert = this._buildAlertForScope({ resolved, config, contacts, now, formatOverride: format });
        let deliveryMode = 'text';
        let pageCount = 0;
        let messageId = null;
        let messageText = alert.caption || alert.text;

        if (
            alert.format === 'image' &&
            typeof this.whatsappService.sendDirectImage === 'function' &&
            typeof this.imageRenderer === 'function' &&
            alert.cardPayload
        ) {
            try {
                const pages = await this._renderAlertPages(alert);
                const firstCaption =
                    pages.length > 1 && alert.captionMeta
                        ? buildImageAlertCaption({ ...alert.captionMeta, totalPages: pages.length })
                        : (alert.caption || alert.text);
                messageText = `[TES ADMIN · DRY-RUN]\n${firstCaption}`;
                for (let i = 0; i < pages.length; i += 1) {
                    const p = pages[i];
                    const pageCaption = i === 0 ? messageText : '';
                    const res = await this.whatsappService.sendDirectImage(targetPhone, p.buffer, pageCaption);
                    if (i === 0) messageId = res?.messageId || null;
                }
                deliveryMode = 'image';
                pageCount = pages.length;
            } catch (err) {
                this.logger.warn('[SiCepu-AdminTest] Gagal kirim gambar tes, fallback ke teks:', err.message);
            }
        }

        if (deliveryMode === 'text') {
            if (typeof this.whatsappService.sendDirectMessage !== 'function') {
                throw new Error('Layanan kirim DM WhatsApp tidak tersedia.');
            }
            const res = await this.whatsappService.sendDirectMessage(targetPhone, `[TES ADMIN · DRY-RUN]\n${alert.text}`);
            messageId = res?.messageId || null;
            messageText = `[TES ADMIN · DRY-RUN]\n${alert.text}`;
        }

        const log = this._insertLog({
            targetDate: resolved.targetDate,
            slotId: 'admin_test',
            slotLabel: `Tes Admin (${resolved.scope})`,
            triggerType: 'admin_test',
            groupJid: targetPhone,
            groupName: 'Admin IT (DM)',
            status: 'sent',
            findingCount: alert.findingCount,
            caseCount: alert.caseCount,
            mentions: [],
            messageText
        });

        return {
            sent: true,
            adminPhone: targetPhone,
            deliveryMode,
            pageCount,
            messageId,
            findingCount: alert.findingCount,
            caseCount: alert.caseCount,
            log
        };
    }

    async matchGroupParticipants(groupJid = null) {
        const config = this.getConfig();
        const targetJid = String(groupJid || config.group_jid || '').trim();
        if (!targetJid) {
            throw new Error('Grup WhatsApp belum dipilih.');
        }
        if (!this.whatsappService?.isConnected() || typeof this.whatsappService.getGroupParticipants !== 'function') {
            throw new Error('WhatsApp belum terhubung.');
        }
        const participants = await this.whatsappService.getGroupParticipants(targetJid);
        const contacts = this.listContacts();
        const contactsByPhone = new Map();
        const contactsWithoutPhone = [];
        for (const c of contacts) {
            if (!c.active) continue;
            const normPhone = normalizePhone(c.phone);
            if (normPhone) {
                if (!contactsByPhone.has(normPhone)) contactsByPhone.set(normPhone, []);
                contactsByPhone.get(normPhone).push(c);
            } else {
                contactsWithoutPhone.push({
                    id: c.id,
                    role: c.role,
                    sipp_name: c.sipp_name,
                    sipp_nip: c.sipp_nip
                });
            }
        }

        const titleTokens = new Set(['sh', 'mh', 'amd', 'skom', 'se', 'ssi', 'msi', 'bpk', 'ibu', 'pak', 'pn', 'natuna']);
        const tokenizeName = value =>
            String(value || '')
                .toLowerCase()
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter(w => w.length >= 3 && !titleTokens.has(w));
        const contactTokenList = contactsWithoutPhone.map(c => ({
            contact: c,
            tokens: tokenizeName(c.sipp_name)
        }));
        const suggestContactForWaName = waName => {
            const pTokens = tokenizeName(waName);
            if (pTokens.length === 0 || contactTokenList.length === 0) return null;
            let best = null;
            let bestScore = 0;
            for (const entry of contactTokenList) {
                const shared = pTokens.filter(t => entry.tokens.includes(t));
                if (shared.length === 0) continue;
                const hasStrongToken = shared.some(t => t.length >= 4);
                if (!hasStrongToken && shared.length < 2) continue;
                const score = shared.reduce((acc, t) => acc + t.length, 0) + shared.length * 10;
                if (score > bestScore) {
                    bestScore = score;
                    best = entry.contact;
                }
            }
            return best ? { id: best.id, role: best.role, sipp_name: best.sipp_name } : null;
        };

        const matchedParticipants = [];
        const unmatchedParticipants = [];
        const seenPhones = new Set();
        for (const p of participants) {
            if (typeof this.whatsappService?._rememberParticipantMapping === 'function') {
                this.whatsappService._rememberParticipantMapping(p.id, p.jid || (p.phone ? `${p.phone}@s.whatsapp.net` : null));
                this.whatsappService._rememberParticipantMapping(p.lid, p.jid || (p.phone ? `${p.phone}@s.whatsapp.net` : null));
            }
            const normPhone = normalizePhone(p.phone);
            if (!normPhone || seenPhones.has(normPhone)) continue;
            seenPhones.add(normPhone);
            const matched = contactsByPhone.get(normPhone) || [];
            if (matched.length > 0) {
                matchedParticipants.push({
                    phone: normPhone,
                    waName: p.name || null,
                    contacts: matched.map(c => ({ id: c.id, role: c.role, sipp_name: c.sipp_name }))
                });
            } else {
                unmatchedParticipants.push({
                    phone: normPhone,
                    waName: p.name || null,
                    admin: p.admin || null,
                    suggestedContact: suggestContactForWaName(p.name)
                });
            }
        }

        return {
            groupJid: targetJid,
            totalParticipants: seenPhones.size,
            matchedCount: matchedParticipants.length,
            matchedParticipants,
            unmatchedParticipants,
            contactsWithoutPhone
        };
    }

    _insertLog({
        targetDate,
        slotId,
        slotLabel,
        triggerType,
        groupJid,
        groupName,
        status,
        findingCount = 0,
        caseCount = 0,
        mentions = [],
        messageText = '',
        error = null,
        fingerprint = null,
        casesJson = null,
        providerMessageId = null,
        sentAt: sentAtOverride = null
    }) {
        const sentAt = sentAtOverride || new Date().toISOString();
        const serializedMsgId =
            providerMessageId == null
                ? null
                : typeof providerMessageId === 'string'
                    ? providerMessageId
                    : JSON.stringify(providerMessageId);
        const info = this.db
            .prepare(
                `INSERT INTO sicepu_alert_logs
                 (target_date, slot_id, slot_label, trigger_type, group_jid, group_name, status, finding_count, case_count, mentions_json, message_text, error, sent_at, fingerprint, cases_json, provider_message_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                targetDate,
                slotId,
                slotLabel,
                triggerType,
                groupJid || null,
                groupName || null,
                status,
                findingCount,
                caseCount,
                JSON.stringify(mentions || []),
                messageText || '',
                error || null,
                sentAt,
                fingerprint || null,
                casesJson || null,
                serializedMsgId
            );
        return this.db.prepare('SELECT * FROM sicepu_alert_logs WHERE id = ?').get(info.lastInsertRowid);
    }

    listLogs(limit = 50) {
        const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
        return this.db
            .prepare('SELECT * FROM sicepu_alert_logs ORDER BY id DESC LIMIT ?')
            .all(safeLimit)
            .map(row => ({
                ...row,
                mentions: (() => {
                    try {
                        return JSON.parse(row.mentions_json || '[]');
                    } catch {
                        return [];
                    }
                })()
            }));
    }

    async sendAlert({
        targetDate = null,
        slotId = 'manual',
        slotLabel = null,
        scope = null,
        format = null,
        triggerType = 'manual',
        testOnly = false,
        now = new Date()
    } = {}) {
        const config = this.getConfig();
        const resolved = this.resolveTargetDate({ targetDate, slotId, scope }, now);
        const effectiveSlotLabel = slotLabel || resolved.slotLabel;

        if (triggerType === 'scheduled') {
            if (!this.isEffectiveWorkday(todayJakarta(now), config)) {
                return { skipped: true, reason: 'off_day', targetDate: resolved.targetDate, slotId };
            }
            const already = this.db
                .prepare(
                    `SELECT id FROM sicepu_alert_logs
                     WHERE target_date = ? AND slot_id = ? AND trigger_type = 'scheduled' AND status IN ('sent', 'clean_skipped')
                     LIMIT 1`
                )
                .get(resolved.targetDate, slotId);
            if (already) {
                return { skipped: true, reason: 'already_sent', targetDate: resolved.targetDate, slotId };
            }
            const lockKey = `${resolved.targetDate}:${slotId}`;
            if (this.activeSlotLocks.has(lockKey)) {
                return { skipped: true, reason: 'slot_in_flight', targetDate: resolved.targetDate, slotId };
            }
            this.activeSlotLocks.add(lockKey);
        }

        const scheduledLockKey = triggerType === 'scheduled' ? `${resolved.targetDate}:${slotId}` : null;
        try {
        if (!config.group_jid) {
            throw new Error('Grup tujuan WhatsApp (SATGAS SIPP) belum dipilih di pengaturan Si Cepu.');
        }
        if (!this.whatsappService || !this.whatsappService.isConnected()) {
            if (triggerType === 'scheduled') {
                this._insertLog({
                    targetDate: resolved.targetDate,
                    slotId,
                    slotLabel: effectiveSlotLabel,
                    triggerType,
                    groupJid: config.group_jid,
                    groupName: config.group_name,
                    status: 'failed',
                    messageText: '',
                    error: 'WhatsApp belum terhubung',
                    sentAt: now.toISOString()
                });
                this._enqueueOutbox({
                    targetDate: resolved.targetDate,
                    slotId,
                    slotLabel: effectiveSlotLabel,
                    scope: resolved.scope,
                    error: 'WhatsApp belum terhubung',
                    now
                });
            }
            throw new Error('WhatsApp belum terhubung. Scan QR code terlebih dahulu di tab WhatsApp & Grup.');
        }

        if (testOnly) {
            const text = [
                `*SI CEPU — Tes Koneksi WhatsApp*`,
                `Grup tujuan: ${config.group_name || config.group_jid}`,
                `Waktu: ${currentTimeJakarta(now)} WIB (${resolved.targetDate})`,
                ``,
                `Koneksi Si Cepu NatunaSakti aktif dan siap mengirim pengingat entri SIPP.`
            ].join('\n');
            try {
                const res = await this.whatsappService.sendGroupMessage(config.group_jid, text, []);
                const log = this._insertLog({
                    targetDate: resolved.targetDate,
                    slotId: 'test',
                    slotLabel: 'Tes Koneksi WA',
                    triggerType: 'manual',
                    groupJid: config.group_jid,
                    groupName: config.group_name,
                    status: 'sent',
                    messageText: text
                });
                return { sent: true, testOnly: true, messageId: res.messageId, log };
            } catch (err) {
                this._insertLog({
                    targetDate: resolved.targetDate,
                    slotId: 'test',
                    slotLabel: 'Tes Koneksi WA',
                    triggerType: 'manual',
                    groupJid: config.group_jid,
                    groupName: config.group_name,
                    status: 'failed',
                    messageText: text,
                    error: err.message
                });
                throw err;
            }
        }

        // Always refresh SIPP directly before sending an alert so resolved cases are never nagged.
        await this.runCheck({ dates: [resolved.targetDate], trigger: triggerType, now });

        const freshConfig = this.getConfig();
        const contacts = this.listContacts();
        const alert = this._buildAlertForScope({ resolved, config: freshConfig, contacts, now, formatOverride: format });

        const isInformationalScope =
            (resolved.scope === 'morning_schedule' && alert.caseCount > 0) || resolved.scope === 'weekly_recap';
        if (alert.findingCount === 0 && !isInformationalScope && triggerType === 'scheduled') {
            const allClearSent = this.db
                .prepare(
                    `SELECT id FROM sicepu_alert_logs
                     WHERE target_date = ? AND slot_id = 'all_clear' AND status = 'sent'
                     LIMIT 1`
                )
                .get(resolved.targetDate);
            if (allClearSent) {
                return { skipped: true, reason: 'already_all_clear', findingCount: 0 };
            }
            if (!freshConfig.send_clean_summary) {
                const log = this._insertLog({
                    targetDate: resolved.targetDate,
                    slotId,
                    slotLabel: effectiveSlotLabel,
                    triggerType,
                    groupJid: freshConfig.group_jid,
                    groupName: freshConfig.group_name,
                    status: 'clean_skipped',
                    findingCount: 0,
                    caseCount: 0,
                    mentions: [],
                    messageText: alert.text
                });
                return { skipped: true, reason: 'clean_skipped', findingCount: 0, log };
            }
        }

        try {
            const allowQuoteBumpSlot = slotId === 'slot-1600' || (freshConfig.smart_quote_bump_morning && slotId === 'slot-1500-sore');
            if (triggerType === 'scheduled' && !allowQuoteBumpSlot && alert.findingCount > 0 && alert.fingerprint) {
                const recentSame = this.db
                    .prepare(
                        `SELECT sent_at FROM sicepu_alert_logs
                         WHERE target_date = ? AND group_jid = ? AND status = 'sent' AND fingerprint = ?
                         ORDER BY id DESC
                         LIMIT 1`
                    )
                    .get(resolved.targetDate, freshConfig.group_jid, alert.fingerprint);
                if (recentSame?.sent_at && (Date.now() - Date.parse(recentSame.sent_at)) < 30 * 60000) {
                    return { skipped: true, reason: 'duplicate_recent', findingCount: alert.findingCount };
                }
            }
            let res;
            let smartFollowUpQuoted = false;
            const quoteSlotFilter = freshConfig.smart_quote_bump_morning
                ? `('slot-0800-bht', 'slot-0830', 'slot-1500-sore', 'slot-1600')`
                : `('slot-1500-sore', 'slot-1600')`;
            const prevAfternoon =
                triggerType === 'scheduled' && alert.isFollowUp && alert.findingCount > 0 && alert.fingerprint
                    ? this.db
                          .prepare(
                              `SELECT id, slot_label, fingerprint, provider_message_id FROM sicepu_alert_logs
                               WHERE target_date = ? AND group_jid = ? AND status = 'sent' AND finding_count > 0
                                 AND slot_id IN ${quoteSlotFilter}
                               ORDER BY id DESC
                               LIMIT 1`
                          )
                          .get(resolved.targetDate, freshConfig.group_jid)
                    : null;
            if (prevAfternoon && prevAfternoon.fingerprint === alert.fingerprint) {
                let quotedMsg = null;
                const rawProviderId = String(prevAfternoon.provider_message_id || '').trim();
                if (rawProviderId) {
                    if (rawProviderId.startsWith('{')) {
                        try {
                            const parsed = JSON.parse(rawProviderId);
                            if (parsed && typeof parsed === 'object') quotedMsg = parsed;
                        } catch {
                            quotedMsg = null;
                        }
                    } else {
                        quotedMsg = {
                            key: {
                                remoteJid: freshConfig.group_jid,
                                fromMe: true,
                                id: rawProviderId
                            },
                            message: {
                                conversation: prevAfternoon.slot_label || 'Pengingat Si Cepu'
                            }
                        };
                    }
                }
                const mentionLine = alert.mentions?.length
                    ? `\n${alert.mentions.map(j => `@${String(j).split('@')[0]}`).join(' ')}`
                    : '';
                const bumpText = `⏰ *PENGINGAT ULANG SORE · ${effectiveSlotLabel}*\nDaftar temuan SIPP masih sama (*${alert.caseCount} perkara · ${alert.findingCount} poin*) seperti pengingat sebelumnya. Mohon segera dilengkapi.${mentionLine}`;
                const sendRes = await this.whatsappService.sendGroupMessage(
                    freshConfig.group_jid,
                    bumpText,
                    alert.mentions || [],
                    quotedMsg ? { quoted: quotedMsg } : {}
                );
                res = {
                    messageId: sendRes?.messageId || null,
                    deliveryMode: 'text_diff_bump',
                    pageCount: 0,
                    messageText: bumpText
                };
                smartFollowUpQuoted = true;
            } else {
                res = await this._deliverGroupAlert({
                    groupJid: freshConfig.group_jid,
                    alert
                });
            }
            const log = this._insertLog({
                targetDate: resolved.targetDate,
                slotId,
                slotLabel: effectiveSlotLabel,
                triggerType,
                groupJid: freshConfig.group_jid,
                groupName: freshConfig.group_name,
                status: 'sent',
                findingCount: alert.findingCount,
                caseCount: alert.caseCount,
                mentions: alert.mentions,
                messageText: res.messageText,
                fingerprint: alert.fingerprint || null,
                casesJson: Array.isArray(alert.activeCases) ? JSON.stringify(alert.activeCases) : null,
                providerMessageId: res.rawMessage || res.messageId || null
            });

            if (freshConfig.auto_replace_old_alert && alert.isFollowUp && !smartFollowUpQuoted) {
                await this._deletePriorDailyAlertMessages(resolved.targetDate, freshConfig.group_jid).catch(() => {});
            }

            if (
                triggerType === 'scheduled' &&
                alert.findingCount > 0 &&
                Array.isArray(alert.untaggedNames) &&
                alert.untaggedNames.length > 0
            ) {
                const untaggedPp = Array.from(
                    new Set(
                        alert.untaggedNames
                            .filter(n => !/^(JS|Jurusita|Hakim)\s*:/i.test(String(n || '')))
                            .map(n => formatPersonCompact(String(n || '').replace(/^PP\s*:\s*/i, '').trim()))
                            .filter(Boolean)
                    )
                );
                if (untaggedPp.length > 0) {
                    this.notifyAdminHealth(
                        'untagged_pp',
                        `ℹ️ *[Si Cepu · Kontak WA Belum Diisi]*\nPP berikut belum memiliki nomor WA sehingga tidak di-tag di grup:\n• ${untaggedPp.join('\n• ')}\nLengkapi di Si Cepu → Pengaturan WA → Kontak Pegawai.`,
                        { now, minIntervalMs: 24 * 3600000 }
                    ).catch(() => {});
                }
            }

            let dmResults = [];
            if (
                triggerType === 'scheduled' &&
                freshConfig.dm_escalation_enabled &&
                alert.isFollowUp &&
                alert.findingCount > 0 &&
                typeof this.whatsappService?.sendDirectMessage === 'function'
            ) {
                dmResults = await this._sendAfternoonDmEscalations({
                    resolved,
                    config: freshConfig,
                    contacts,
                    now
                });
            }

            return {
                sent: true,
                smartFollowUpQuoted,
                messageId: res.messageId,
                deliveryMode: res.deliveryMode,
                pageCount: res.pageCount || 0,
                findingCount: alert.findingCount,
                caseCount: alert.caseCount,
                mentions: alert.mentions,
                dmSentCount: dmResults.filter(r => r.sent).length,
                log
            };
        } catch (err) {
            this._insertLog({
                targetDate: resolved.targetDate,
                slotId,
                slotLabel: effectiveSlotLabel,
                triggerType,
                groupJid: freshConfig.group_jid,
                groupName: freshConfig.group_name,
                status: 'failed',
                findingCount: alert.findingCount,
                caseCount: alert.caseCount,
                mentions: alert.mentions,
                messageText: alert.text,
                error: err.message
            });
            throw err;
        }
        } finally {
            if (scheduledLockKey) this.activeSlotLocks.delete(scheduledLockKey);
        }
    }

    async _sendAfternoonDmEscalations({ resolved, config, contacts, now = new Date() }) {
        const today = resolved.targetDate || todayJakarta(now);
        if (!this.isEffectiveWorkday(today, config)) return [];
        const evalData = this._evaluateDateSnapshot(today, config, contacts, now);
        const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
        const snoozedMap = this._getSnoozedMap(today);
        const filtered = this._filterSnoozedData({ evalData, auditEval: rawAuditEval, snoozedMap });
        const alarmDeadlineScope = VALID_ALARM_DEADLINE_SCOPES.has(config.alarm_deadline_scope)
            ? config.alarm_deadline_scope
            : 'due_today_only';
        const { auditEval: scopedAudit } = this._filterAuditForAlarmScope(filtered.auditEval, {
            targetDate: today,
            scopeMode: alarmDeadlineScope
        });
        const dmAuditEval = scopedAudit
            ? {
                ...scopedAudit,
                ...(alarmDeadlineScope !== 'all' ? { byCase: [] } : {}),
                bhtCompleted: filtered.auditEval?.bhtCompleted || []
            }
            : filtered.auditEval;
        const allowedRoles = new Set(config.tag_roles || ['panitera']);
        const seenPhones = new Set();
        const outcomes = [];

        for (const c of contacts) {
            if (!c.active || !c.phone || !allowedRoles.has(c.role)) continue;
            const phone = normalizePhone(c.phone);
            if (!phone || seenPhones.has(phone)) continue;
            seenPhones.add(phone);
            const dailyKey = `${today}:${phone}`;
            if (this.dmSentDailyKeys.has(dailyKey)) continue;

            const samePhoneContacts = contacts.filter(x => x.active && normalizePhone(x.phone) === phone);
            const personal = formatPersonalWhatsAppAlert({
                contactsMatched: samePhoneContacts,
                senderPhone: phone,
                today,
                evaluatedHearings: filtered.evalData?.hearings || [],
                auditEval: dmAuditEval,
                format: 'compact',
                dashboardUrl: config.dashboard_url || ''
            });
            if (personal.findingCount <= 0) continue;

            const dmText = [
                `⏰ *SI CEPU · PENGINGAT PRIBADI SORE*`,
                `Masih ada *${personal.caseCount} perkara* (*${personal.findingCount} poin*) tanggungan Anda yang belum lengkap di SIPP hari ini:`,
                '',
                personal.text
            ].join('\n');

            try {
                let sentId = null;
                let deliveredImage = false;
                if (
                    config.wa_format === 'image' &&
                    typeof this.whatsappService?.sendDirectImage === 'function' &&
                    typeof this.imageRenderer === 'function'
                ) {
                    try {
                        const dmCardPayload = this._buildPersonalCardPayload({ personalAlert: personal, today, config, now });
                        const pages = await this._renderAlertPages({ cardPayload: dmCardPayload });
                        const dmCaption = [
                            `⏰ *SI CEPU · PENGINGAT PRIBADI SORE*`,
                            `Masih ada *${personal.caseCount} perkara* (*${personal.findingCount} poin*) tanggungan Anda sesuai gambar terlampir.`
                        ].join('\n');
                        for (let i = 0; i < pages.length; i += 1) {
                            const p = pages[i];
                            const res = await this.whatsappService.sendDirectImage(
                                phone,
                                p.buffer,
                                i === 0 ? dmCaption : ''
                            );
                            if (i === 0) sentId = res?.messageId || null;
                        }
                        deliveredImage = true;
                    } catch (imgErr) {
                        this.logger.warn(`[SiCepu-DM] Fallback teks ke ${phone}:`, imgErr.message);
                    }
                }
                if (!deliveredImage) {
                    const res = await this.whatsappService.sendDirectMessage(phone, dmText);
                    sentId = res?.messageId || null;
                }
                this.dmSentDailyKeys.add(dailyKey);
                outcomes.push({ phone, sent: true, deliveryMode: deliveredImage ? 'image' : 'text', messageId: sentId });
            } catch (err) {
                this.logger.warn(`[SiCepu-DM] Gagal kirim eskalasi DM ke ${phone}:`, err.message);
                outcomes.push({ phone, sent: false, error: err.message });
            }
        }
        return outcomes;
    }

    async checkScheduledSlots(now = new Date(), { allowCatchUp = false, catchUpMinutes = null } = {}) {
        const config = this.getConfig();
        if (!config.enabled || !config.auto_send_enabled) return [];
        const today = todayJakarta(now);
        if (config.paused_until_date && today <= config.paused_until_date) {
            return [{ skipped: true, reason: 'paused_maintenance', pausedUntil: config.paused_until_date }];
        }
        if (!this.isEffectiveWorkday(today, config)) return [];
        const effectiveCatchUp = catchUpMinutes != null
            ? Math.max(0, Math.min(480, Math.round(Number(catchUpMinutes))))
            : (Number.isFinite(Number(config.catchup_window_minutes))
                ? Math.max(0, Math.min(480, Math.round(Number(config.catchup_window_minutes))))
                : 30);
        const hhmm = currentTimeJakarta(now);
        const toMinutes = val => {
            const m = /^(\d{2}):(\d{2})$/.exec(String(val || ''));
            return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        };
        const nowMin = toMinutes(hhmm);
        const jakartaWeekday = new Date(`${today}T12:00:00Z`).getUTCDay();
        const backoffMinutes = [2, 5, 10, 15];
        const matching = (config.slots || []).filter(slot => {
            if (!slot.enabled) return false;
            if (Array.isArray(slot.days) && slot.days.length > 0 && !slot.days.includes(jakartaWeekday)) {
                return false;
            }
            const slotMin = toMinutes(slot.time);
            if (!Number.isFinite(slotMin) || !Number.isFinite(nowMin)) return false;
            if (nowMin === slotMin) return true;
            if (effectiveCatchUp > 0 && nowMin > slotMin && nowMin - slotMin <= effectiveCatchUp) {
                const alreadyDone = this.db
                    .prepare(
                        `SELECT id FROM sicepu_alert_logs
                         WHERE target_date = ? AND slot_id = ? AND trigger_type = 'scheduled' AND status IN ('sent', 'clean_skipped')
                         LIMIT 1`
                    )
                    .get(today, slot.id);
                if (alreadyDone) return false;
                if (allowCatchUp) return true;
                const failRows = this.db
                    .prepare(
                        `SELECT sent_at FROM sicepu_alert_logs
                         WHERE target_date = ? AND slot_id = ? AND trigger_type = 'scheduled' AND status = 'failed'
                         ORDER BY id DESC`
                    )
                    .all(today, slot.id);
                if (failRows.length === 0 || failRows.length > backoffMinutes.length) return false;
                const requiredWaitMin = backoffMinutes[Math.min(failRows.length - 1, backoffMinutes.length - 1)];
                const lastFailMs = Date.parse(failRows[0].sent_at || '');
                if (!Number.isFinite(lastFailMs)) return true;
                return (now.getTime() - lastFailMs) >= requiredWaitMin * 60000;
            }
            return false;
        });
        const results = [];
        for (const slot of matching) {
            try {
                const outcome = await this.sendAlert({
                    slotId: slot.id,
                    slotLabel: slot.label,
                    scope: slot.scope,
                    triggerType: 'scheduled',
                    now
                });
                results.push({ slotId: slot.id, ...outcome });
            } catch (error) {
                this.logger.error(`[SiCepu] Gagal kirim jadwal ${slot.id} (${slot.time}):`, error.message);
                results.push({ slotId: slot.id, error: error.message });
            }
        }
        return results;
    }

    async maybeSendAllClear(now = new Date()) {
        const config = this.getConfig();
        if (!config.enabled || !config.auto_send_enabled || !config.notify_all_clear) return { skipped: true, reason: 'disabled' };
        const today = todayJakarta(now);
        if (!this.isEffectiveWorkday(today, config)) {
            return { skipped: true, reason: 'off_day' };
        }
        if (config.paused_until_date && today <= config.paused_until_date) {
            return { skipped: true, reason: 'paused_maintenance', pausedUntil: config.paused_until_date };
        }
        if (!config.group_jid || !this.whatsappService?.isConnected()) return { skipped: true, reason: 'wa_not_ready' };
        const contacts = this.listContacts();
        const rawTodayEval = this._evaluateDateSnapshot(today, config, contacts, now);
        const rawAuditEval = this._evaluateAuditSnapshot(config, contacts, now);
        const snoozedMap = this._getSnoozedMap(today);
        const filtered = this._filterSnoozedData({ evalData: rawTodayEval, auditEval: rawAuditEval, snoozedMap });
        const hearingFindings = (filtered.evalData?.hearings || []).reduce(
            (sum, h) => sum + (!h.upcoming && Array.isArray(h.findings) ? h.findings.length : 0),
            0
        );
        const alarmDeadlineScope = VALID_ALARM_DEADLINE_SCOPES.has(config.alarm_deadline_scope)
            ? config.alarm_deadline_scope
            : 'due_today_only';
        const { auditEval } = this._filterAuditForAlarmScope(filtered.auditEval, {
            targetDate: today,
            scopeMode: alarmDeadlineScope
        });
        const auditActionableCount = auditEval
            ? (auditEval.bhtReminders?.length || 0) +
              (auditEval.inzageReminders?.length || 0) +
              (auditEval.detentionReminders?.length || 0) +
              (auditEval.minutasiReminders?.length || 0) +
              (auditEval.appealReminders?.length || 0)
            : 0;
        if ((!rawTodayEval.hasSnapshot && !rawAuditEval.hasSnapshot) || hearingFindings > 0 || auditActionableCount > 0) {
            return { skipped: true, reason: 'not_all_clear' };
        }

        const priorAlarm = this.db
            .prepare(
                `SELECT id FROM sicepu_alert_logs
                 WHERE target_date = ? AND status = 'sent' AND finding_count > 0
                   AND slot_id NOT IN ('test', 'all_clear', 'command')
                 ORDER BY id DESC
                 LIMIT 1`
            )
            .get(today);
        if (!priorAlarm) return { skipped: true, reason: 'no_prior_alarm' };

        const alreadyClear = this.db
            .prepare(
                `SELECT id FROM sicepu_alert_logs
                 WHERE target_date = ? AND slot_id = 'all_clear' AND status = 'sent' AND id > ?
                 LIMIT 1`
            )
            .get(today, priorAlarm.id);
        if (alreadyClear) return { skipped: true, reason: 'already_sent' };

        const checkedWib = `${currentTimeJakarta(now)} WIB`;
        const activeHearingCount = Number(rawTodayEval.summary?.activeHearingCount || 0);
        const todayDeadlinesClear = this._buildDeadlinesForDate(filtered.auditEval, today, {
            today,
            scopeMode: alarmDeadlineScope
        });
        const bhtDoneCount = Number(todayDeadlinesClear.bhtCompletedCount || 0);
        const clearParts = [];
        if (activeHearingCount > 0) clearParts.push(`${activeHearingCount} sidang tertib`);
        if (bhtDoneCount > 0) clearParts.push(`${bhtDoneCount} BHT tuntas ✓`);
        const summaryClearText = clearParts.length > 0 ? ` (${clearParts.join(' · ')})` : '';
        const detailText = activeHearingCount > 0
            ? `Seluruh tunggakan harian (${activeHearingCount} perkara bersidang${bhtDoneCount > 0 ? `, ${bhtDoneCount} BHT tuntas` : ''}, Inzage, Tahanan, & Minutasi) telah nihil/tuntas di SIPP (0 temuan).`
            : `Seluruh tunggakan harian (${bhtDoneCount > 0 ? `${bhtDoneCount} BHT tuntas, ` : ''}Inzage, Tahanan, & Minutasi) telah nihil/tuntas di SIPP (0 temuan).`;
        const text = `✅ *SI CEPU · Tuntas (${checkedWib})*\nSemua tunggakan SIPP hari ini sudah lengkap${summaryClearText} (0 temuan). Terima kasih!`;
        const allClearPayload = {
            title: 'SI CEPU · SEMUA ENTRI TUNTAS',
            subtitle: `${formatShortIndoDate(today)} · Konfirmasi Otomatis`,
            findingCount: 0,
            caseCount: 0,
            firstKpiLabel: 'Perkara Bersidang',
            firstKpiValue: activeHearingCount,
            secondKpiLabel: 'Temuan Aktif',
            secondKpiValue: 0,
            thirdKpiLabel: 'Data SIPP',
            thirdKpiValue: checkedWib,
            sippCheckedAt: checkedWib,
            badgeText: 'TUNTAS · 0 TEMUAN',
            badgeTone: 'ok',
            allClearDetail: detailText,
            tomorrowPreview: alarmDeadlineScope === 'all' ? this._computeTomorrowPreview(auditEval) : '',
            checkedAt: checkedWib,
            dashboardUrl: config.dashboard_url || '',
            sections: []
        };

        try {
            const res = await this._deliverGroupAlert({
                groupJid: config.group_jid,
                alert: {
                    format: this._resolveWaFormat(config),
                    text,
                    caption: text,
                    mentions: [],
                    cardPayload: allClearPayload
                }
            });
            const log = this._insertLog({
                targetDate: today,
                slotId: 'all_clear',
                slotLabel: 'Notifikasi Tuntas (All-Clear)',
                triggerType: 'all_clear',
                groupJid: config.group_jid,
                groupName: config.group_name,
                status: 'sent',
                findingCount: 0,
                caseCount: 0,
                mentions: [],
                messageText: res.messageText || text
            });
            if (config.auto_replace_old_alert) {
                await this._deletePriorDailyAlertMessages(today, config.group_jid).catch(() => {});
            }
            return { sent: true, deliveryMode: res.deliveryMode, messageId: res.messageId, log };
        } catch (err) {
            this._insertLog({
                targetDate: today,
                slotId: 'all_clear',
                slotLabel: 'Notifikasi Tuntas (All-Clear)',
                triggerType: 'all_clear',
                groupJid: config.group_jid,
                groupName: config.group_name,
                status: 'failed',
                messageText: text,
                error: err.message
            });
            return { sent: false, error: err.message };
        }
    }

    _findMatchingCases(query, { evalData = null, prevEvalData = null, auditEval = null } = {}) {
        const cleanQuery = String(query || '').trim();
        if (!cleanQuery) return [];
        const qLower = cleanQuery.toLowerCase();
        const candidateSet = new Map();

        const collect = (nomor, meta = {}) => {
            if (!nomor) return;
            const key = normalizeCaseKey(nomor);
            if (!candidateSet.has(key)) {
                candidateSet.set(key, { nomor_perkara: nomor, staff: meta.staff || null });
            } else if (!candidateSet.get(key).staff && meta.staff) {
                candidateSet.get(key).staff = meta.staff;
            }
        };

        for (const h of evalData?.hearings || []) collect(h.nomor_perkara, h);
        for (const h of prevEvalData?.hearings || []) collect(h.nomor_perkara, h);
        for (const c of auditEval?.byCase || []) collect(c.nomor_perkara, c);
        for (const b of auditEval?.bhtReminders || []) collect(b.nomor_perkara, b);
        for (const bc of auditEval?.bhtCompleted || []) collect(bc.nomor_perkara, bc);
        for (const u of auditEval?.bhtUpcoming || []) collect(u.nomor_perkara, u);
        for (const z of auditEval?.inzageReminders || []) collect(z.nomor_perkara, z);
        for (const zm of auditEval?.inzageMonitoring || []) collect(zm.nomor_perkara, zm);
        for (const d of auditEval?.detentionReminders || []) collect(d.nomor_perkara, d);
        for (const m of auditEval?.minutasiReminders || []) collect(m.nomor_perkara, m);
        for (const a of auditEval?.appealReminders || []) collect(a.nomor_perkara, a);

        try {
            const dbRows = this.db
                .prepare('SELECT nomor_perkara FROM perkara WHERE LOWER(nomor_perkara) LIKE ? LIMIT 15')
                .all(`%${qLower}%`);
            for (const row of dbRows) collect(row.nomor_perkara);
        } catch {
            // Ignore if perkara table unavailable in lightweight test fixtures.
        }

        const all = Array.from(candidateSet.values());
        const exact = all.filter(x => x.nomor_perkara.toLowerCase() === qLower);
        if (exact.length > 0) return exact;
        const prefixSlash = all.filter(x => x.nomor_perkara.toLowerCase().startsWith(`${qLower}/`));
        if (prefixSlash.length > 0) return prefixSlash;
        return all.filter(x => x.nomor_perkara.toLowerCase().includes(qLower));
    }

    _buildSingleCaseInspection({ caseQuery, config, contacts, now = new Date(), isVerify = false, sippSyncError = null }) {
        const today = todayJakarta(now);
        const prev = previousWorkday(today, this._isHolidayFn(config));
        const evalData = this._evaluateDateSnapshot(today, config, contacts, now);
        const prevEvalData = this._evaluateDateSnapshot(prev, config, contacts, now);
        const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
        const matches = this._findMatchingCases(caseQuery, { evalData, prevEvalData, auditEval });

        if (matches.length === 0) {
            return { found: false, matches: [] };
        }

        const targetCase = matches[0].nomor_perkara;
        const targetKey = normalizeCaseKey(targetCase);
        const matchCase = r => normalizeCaseKey(r?.nomor_perkara) === targetKey;

        const todayHearings = (evalData.hearings || []).filter(matchCase);
        const prevHearings = (prevEvalData.hearings || []).filter(matchCase);
        const allHearings = [...todayHearings, ...prevHearings];
        const auditCase = (auditEval.byCase || []).find(matchCase) || null;
        const bhtItem = (auditEval.bhtReminders || []).find(matchCase) || null;
        const bhtDone = (auditEval.bhtCompleted || []).find(matchCase) || null;
        const bhtWaiting = (auditEval.bhtUpcoming || []).find(matchCase) || null;
        const inzItem = (auditEval.inzageReminders || []).find(matchCase) || null;
        const inzMonitorItem = (auditEval.inzageMonitoring || []).find(matchCase) || null;
        const detItem = (auditEval.detentionReminders || []).find(matchCase) || null;
        const minItem = (auditEval.minutasiReminders || []).find(matchCase) || null;
        const appItems = (auditEval.appealReminders || []).filter(matchCase);

        const findings = [];
        const seenKeys = new Set();
        const pushUniqueFinding = (key, item) => {
            if (seenKeys.has(key)) return;
            seenKeys.add(key);
            findings.push(item);
        };

        if (detItem) {
            pushUniqueFinding(`det:${detItem.dueLabel}`, {
                ruleLabel: 'Penahanan Kritis',
                severity: 'error',
                detail: detItem.detail || detItem.dueLabel,
                dueLabel: detItem.dueLabel || ''
            });
        }
        for (const h of allHearings) {
            if (h.upcoming) continue;
            for (const f of h.findings || []) {
                pushUniqueFinding(`h:${h.tanggal_sidang}:${f.ruleId}:${f.message}`, {
                    ruleLabel: HEARING_RULE_LABEL_MAP[f.ruleId] || f.ruleId || 'Sidang',
                    severity: f.severity === 'warning' ? 'warning' : 'error',
                    detail: f.message || '',
                    urgent24h: Boolean(f.urgent24h)
                });
            }
        }
        if (bhtItem) {
            for (const t of bhtItem.tasks || []) {
                pushUniqueFinding(`bht:${t}`, {
                    ruleLabel: 'BHT / Unggah',
                    severity: bhtItem.severity === 'critical' ? 'error' : 'warning',
                    detail: t,
                    dueLabel: bhtItem.bhtDueDate ? `Batas ${bhtItem.bhtDueDate}` : ''
                });
            }
        }
        if (inzItem) {
            pushUniqueFinding(`inz:${inzItem.appealLevel || 'Banding'}:${inzItem.stage}`, {
                ruleLabel: `Inzage ${inzItem.appealLevel || 'Banding'}`,
                severity: inzItem.severity === 'critical' ? 'error' : 'warning',
                detail: (inzItem.tasks && inzItem.tasks[0]) || 'Laksanakan Pemberitahuan Inzage',
                dueLabel: inzItem.dueCountdownLabel || `Hari ke-${inzItem.workdaysElapsed}/7hk`
            });
        }
        if (minItem) {
            pushUniqueFinding(`min:${minItem.stage}`, {
                ruleLabel: 'Minutasi',
                severity: minItem.severity === 'critical' ? 'error' : 'warning',
                detail: minItem.detail || minItem.dueLabel,
                dueLabel: minItem.dueLabel || ''
            });
        }
        for (const app of appItems) {
            pushUniqueFinding(`app:${app.kind}:${app.dueLabel}`, {
                ruleLabel: app.typeLabel || 'Upaya Hukum',
                severity: app.severity === 'critical' ? 'error' : 'warning',
                detail: app.detail || '',
                dueLabel: app.dueLabel || ''
            });
        }
        for (const af of auditCase?.findings || []) {
            if (af.actionable === false) continue;
            // Avoid duplicating missing-arsip finding when post_bht_upload already lists it
            if (af.ruleId === 'arsip_terlambat' && bhtItem && (bhtItem.tasks || []).some(t => /arsip/i.test(t))) {
                continue;
            }
            pushUniqueFinding(`aud:${af.ruleId}:${af.detail}`, {
                ruleLabel: af.ruleLabel || af.ruleId || 'Audit EIS',
                severity: af.severity === 'critical' ? 'error' : 'warning',
                detail: af.detail || '',
                dueLabel: af.dueLabel || ''
            });
        }

        const completedSet = new Set();
        for (const h of allHearings) {
            for (const c of h.completed || []) {
                if (c?.label) completedSet.add(c.label);
            }
        }
        for (const c of auditCase?.completed || []) {
            if (c?.label) completedSet.add(c.label);
        }
        if (bhtDone) {
            if (bhtDone.tanggal_bht) completedSet.add(`BHT ${formatShortIndoDate(bhtDone.tanggal_bht)} ✓`);
            if (bhtDone.hasArsip) {
                completedSet.add(
                    bhtDone.tanggal_masuk_arsip
                        ? `Arsip ${formatShortIndoDate(bhtDone.tanggal_masuk_arsip)} ✓`
                        : 'Sudah Arsip ✓'
                );
            }
        } else if (bhtItem?.stage === 'post_bht_upload' && bhtItem.tanggal_bht) {
            completedSet.add(`BHT ${formatShortIndoDate(bhtItem.tanggal_bht)} ✓`);
        }
        if (bhtWaiting) {
            completedSet.add(`Belum Waktunya BHT (jatuh tempo ${bhtWaiting.bhtDueDate}, H-${bhtWaiting.daysUntilBht})`);
        }
        if (inzMonitorItem) {
            completedSet.add(`Inzage ${inzMonitorItem.appealLevel || 'Upaya Hukum'}: ${inzMonitorItem.statusText}`);
        }

        const firstWithStaff = allHearings[0] || auditCase || bhtItem || bhtDone || inzItem || inzMonitorItem || detItem || minItem || appItems[0] || bhtWaiting || matches[0];
        const staffCard = extractCardStaffNames(firstWithStaff?.staffSummary, firstWithStaff?.staff);
        const snoozeRow = this._getSnoozedMap(today).get(targetKey);
        const checkedWib = `${currentTimeJakarta(now)} WIB`;

        const findContact = buildContactLookup(contacts);
        const mentions = [];
        const rawStaff = firstWithStaff?.staff || {};
        const recipients = resolveStaffRecipients(rawStaff, new Set(config.tag_roles || ['panitera']), config.tag_roles, findContact);
        for (const r of recipients) {
            if (r.jid) mentions.push(r.jid);
        }

        const effectiveFormat = this._resolveWaFormat(config);
        const titlePrefix = isVerify ? 'SI CEPU · VERIFIKASI PERKARA' : 'SI CEPU · CEK PERKARA';
        const cardPayload = {
            title: titlePrefix,
            subtitle: `${targetCase} · ${formatShortIndoDate(today)}`,
            findingCount: findings.length,
            caseCount: findings.length > 0 ? 1 : 0,
            firstKpiLabel: 'Temuan Aktif',
            firstKpiValue: findings.length,
            secondKpiLabel: 'Sudah Lengkap',
            secondKpiValue: completedSet.size,
            thirdKpiLabel: 'Data SIPP',
            thirdKpiValue: checkedWib,
            sippCheckedAt: checkedWib,
            badgeText: findings.length === 0 ? 'TUNTAS' : `${findings.length} TEMUAN`,
            badgeTone: findings.length === 0 ? 'ok' : undefined,
            checkedAt: checkedWib,
            dashboardUrl: config.dashboard_url || '',
            sections: [
                {
                    kind: 'case_detail',
                    title: targetCase,
                    rows: [
                        {
                            nomor_perkara: targetCase,
                            snoozedReason: snoozeRow?.reason || null,
                            evidenceChips: buildEvidenceChips(Array.from(completedSet), findings),
                            hearings: allHearings.slice(0, 3).map(h => ({
                                tanggal_sidang: h.tanggal_sidang,
                                jam: h.jam_sidang_short || '',
                                urutan: h.urutan,
                                agenda: h.agenda || '-'
                            })),
                            findings,
                            completed: Array.from(completedSet),
                            staff: staffCard
                        }
                    ]
                }
            ]
        };

        const missingLabels = Array.from(new Set(findings.map(f => f.ruleLabel).filter(Boolean)));
        const headerTitle = isVerify ? '🔍 *SI CEPU · VERIFIKASI LANGSUNG*' : '🔎 *SI CEPU · CEK PERKARA*';
        const captionMeta = {
            headerTitle,
            targetDate: today,
            slotLabel: isVerify ? 'Cek Ulang SIPP' : 'Inspeksi Perkara',
            scope: 'case_detail',
            caseNumber: targetCase,
            missingLabels,
            findingCount: findings.length,
            caseCount: findings.length > 0 ? 1 : 0,
            mentions,
            dashboardUrl: config.dashboard_url || ''
        };
        const isOnlyPostBhtRemaining = Boolean(
            isVerify &&
            bhtItem?.stage === 'post_bht_upload' &&
            bhtItem.tanggal_bht &&
            findings.length > 0 &&
            findings.length === (bhtItem.tasks?.length || 0)
        );
        let caption = buildImageAlertCaption(captionMeta);
        if (isVerify && findings.length === 0 && bhtDone) {
            caption = `✅ *${targetCase}* TUNTAS (${bhtDone.hasArsip ? 'BHT + Arsip lengkap' : 'BHT sudah tercatat'}) · ${checkedWib}.`;
            if (config.dashboard_url) caption += `\n🔗 ${config.dashboard_url}`;
        } else if (isOnlyPostBhtRemaining) {
            const remTxt = findings.map(f => f.detail).slice(0, 2).join(' · ');
            caption = `⚠️ *${targetCase}*: BHT ${formatShortIndoDate(bhtItem.tanggal_bht)} sudah tercatat ✓, tinggal ${findings.length} langkah lagi: *${remTxt}*.`;
            if (config.dashboard_url) caption += `\n🔗 ${config.dashboard_url}`;
        }
        if (sippSyncError) {
            caption += `\n_(Catatan: membaca cache terakhir karena SIPP gagal diakses: ${sippSyncError})_`;
        }
        if (matches.length > 1) {
            caption += `\n_(Perkara mirip lainnya: ${matches.slice(1, 4).map(m => m.nomor_perkara).join(', ')})_`;
        }

        const summaryTextLine =
            findings.length === 0
                ? (bhtDone
                    ? `✅ *TUNTAS (${bhtDone.hasArsip ? 'BHT + Arsip lengkap' : 'BHT sudah tercatat'}). *`.replace(' .', '.')
                    : `✅ *LENGKAP (0 temuan aktif).*`)
                : (isOnlyPostBhtRemaining
                    ? `⚠️ BHT *${formatShortIndoDate(bhtItem.tanggal_bht)}* sudah tercatat ✓, tinggal *${findings.length} langkah lagi*:`
                    : `⚠️ Masih ada *${findings.length} poin temuan*:`);
        const textLines = [
            headerTitle,
            `📂 Perkara: *${targetCase}* (${formatShortIndoDate(today)})`,
            summaryTextLine,
            ...findings.slice(0, 8).map((f, idx) => `${idx + 1}. [${f.ruleLabel}] ${f.detail}`),
            ...(sippSyncError ? [`_(Dari cache: ${sippSyncError})_`] : [])
        ];

        return {
            found: true,
            nomor_perkara: targetCase,
            findingCount: findings.length,
            caseCount: findings.length > 0 ? 1 : 0,
            mentions,
            format: effectiveFormat,
            text: textLines.join('\n'),
            caption,
            captionMeta,
            cardPayload
        };
    }

    _buildPersonalCardPayload({ personalAlert, today, config, now = new Date() }) {
        const personalSections = [];
        if ((personalAlert.myDetentions || []).length > 0) {
            personalSections.push({
                kind: 'detention',
                title: 'PRIORITAS: Penahanan Kritis',
                rows: personalAlert.myDetentions.map(mapDetentionToCardRow)
            });
        }
        if ((personalAlert.myHearings || []).length > 0) {
            personalSections.push({
                kind: 'hearings',
                title: 'Sidang Hari Ini',
                rows: personalAlert.myHearings.map(mapHearingToCardRow)
            });
        }
        if ((personalAlert.myBht || []).length > 0) {
            personalSections.push({
                kind: 'bht',
                title: 'BHT & Kewajiban Unggah',
                rows: personalAlert.myBht.map(mapBhtToCardRow)
            });
        }
        if ((personalAlert.myInzage || []).length > 0) {
            personalSections.push({
                kind: 'inzage',
                title: 'Inzage Upaya Hukum (7 Hari Kerja)',
                rows: personalAlert.myInzage.map(mapInzageToCardRow)
            });
        }
        if ((personalAlert.myMinutasi || []).length > 0) {
            personalSections.push({
                kind: 'minutasi',
                title: 'Pengingat Minutasi (H-2 / H-1 / Lewat)',
                rows: personalAlert.myMinutasi.map(mapMinutasiToCardRow)
            });
        }
        if ((personalAlert.myAppeals || []).length > 0) {
            personalSections.push({
                kind: 'appeals',
                title: 'Upaya Hukum & Delegasi',
                rows: personalAlert.myAppeals.map(mapAppealToCardRow)
            });
        }
        if ((personalAlert.myAuditCases || []).length > 0) {
            const pAudit = personalAlert.myAuditCases.map(c => mapAuditCaseToCardRow(c, false)).filter(Boolean);
            if (pAudit.length > 0) {
                personalSections.push({ kind: 'audit', title: 'Audit EIS Aktif', rows: pAudit });
            }
        }
        const checkedWib = `${currentTimeJakarta(now)} WIB`;
        const summaryCounts = new Map();
        const bump = (label, n = 1) => {
            if (!n) return;
            summaryCounts.set(label, (summaryCounts.get(label) || 0) + n);
        };
        for (const h of personalAlert.myHearings || []) {
            for (const f of h.findings || []) {
                const lbl = HEARING_RULE_LABEL_MAP[f.ruleId] || f.ruleLabel || 'Sidang';
                bump(lbl, 1);
            }
        }
        if ((personalAlert.myBht || []).length > 0) bump('BHT', personalAlert.myBht.length);
        if ((personalAlert.myInzage || []).length > 0) bump('Inzage', personalAlert.myInzage.length);
        if ((personalAlert.myDetentions || []).length > 0) bump('Penahanan', personalAlert.myDetentions.length);
        if ((personalAlert.myMinutasi || []).length > 0) bump('Minutasi', personalAlert.myMinutasi.length);
        if ((personalAlert.myAppeals || []).length > 0) bump('Upaya Hukum', personalAlert.myAppeals.length);
        if ((personalAlert.myAuditCases || []).length > 0) bump('Audit EIS', personalAlert.myAuditCases.length);
        const personalSummaryStrip = personalAlert.findingCount > 0 && summaryCounts.size > 0
            ? `Ringkasan: ${Array.from(summaryCounts.entries()).map(([l, c]) => `${c} ${l}`).join(' · ')}`
            : '';
        return {
            title: 'SI CEPU · CEK PERSONAL',
            subtitle: `${personalAlert.staffName || 'Petugas'} · ${formatShortIndoDate(today)}`,
            findingCount: personalAlert.findingCount,
            caseCount: personalAlert.caseCount,
            checkedAt: checkedWib,
            sippCheckedAt: checkedWib,
            thirdKpiLabel: 'Data SIPP',
            thirdKpiValue: checkedWib,
            personalSummaryStrip,
            dashboardUrl: config.dashboard_url || '',
            sections: personalSections
        };
    }

    async _deliverReply({ targetJid, isDirect = false, alert, quoted = null, priority = 'high' }) {
        if (!isDirect) {
            return this._deliverGroupAlert({ groupJid: targetJid, alert, quoted, priority });
        }
        const nowMs = Date.now();
        const circuitOpen = this.mediaCircuitOpenUntilMs > nowMs;
        if (
            !circuitOpen &&
            alert.format === 'image' &&
            typeof this.whatsappService?.sendDirectImage === 'function' &&
            typeof this.imageRenderer === 'function' &&
            alert.cardPayload
        ) {
            try {
                const pages = await this._renderAlertPages(alert);
                const firstCaption =
                    pages.length > 1 && alert.captionMeta
                        ? buildImageAlertCaption({ ...alert.captionMeta, totalPages: pages.length })
                        : (alert.caption || alert.text);
                let firstMessageId = null;
                for (let i = 0; i < pages.length; i += 1) {
                    const p = pages[i];
                    const pageCaption = i === 0 ? firstCaption : '';
                    const res = await this.whatsappService.sendDirectImage(targetJid, p.buffer, pageCaption, { priority });
                    if (res?.messageId && Array.isArray(alert.activeCases) && alert.activeCases.length > 0) {
                        this._rememberBotMessage(res.messageId, targetJid, alert.targetDate || todayJakarta(new Date()), alert.activeCases);
                    }
                    if (i === 0) firstMessageId = res?.messageId || null;
                }
                this.consecutiveMediaFailures = 0;
                return { messageId: firstMessageId, deliveryMode: 'image', pageCount: pages.length, messageText: firstCaption };
            } catch (err) {
                this.consecutiveMediaFailures += 1;
                if (this.consecutiveMediaFailures >= 2) {
                    this.mediaCircuitOpenUntilMs = Date.now() + 15 * 60000;
                }
                this.logger.warn('[SiCepu-DM] Fallback teks balasan DM:', err.message);
            }
        }
        const res = typeof this.whatsappService?.sendDirectMessage === 'function'
            ? await this.whatsappService.sendDirectMessage(targetJid, alert.text, { priority })
            : await this.whatsappService.sendGroupMessage(targetJid, alert.text, [], quoted ? { quoted, priority } : { priority });
        if (res?.messageId && Array.isArray(alert.activeCases) && alert.activeCases.length > 0) {
            this._rememberBotMessage(res.messageId, targetJid, alert.targetDate || todayJakarta(new Date()), alert.activeCases);
        }
        return { messageId: res?.messageId || null, deliveryMode: 'text', pageCount: 0, messageText: alert.text };
    }

    async previewSingleCaseImage(caseQuery, now = new Date()) {
        const config = this.getConfig();
        const contacts = this.listContacts();
        const inspection = this._buildSingleCaseInspection({
            caseQuery,
            config,
            contacts,
            now,
            isVerify: false
        });
        if (!inspection.found) return { found: false };
        const pages = await this._renderAlertPages(inspection);
        const first = pages[0];
        return {
            found: true,
            nomor_perkara: inspection.nomor_perkara,
            findingCount: inspection.findingCount,
            caption: inspection.caption,
            imageDataUrl: `data:image/png;base64,${first.buffer.toString('base64')}`,
            imageWidth: first.width,
            imageHeight: first.height
        };
    }

    _buildBotMetrics(today, waStatus = null) {
        let outboxPendingCount = 0;
        try {
            outboxPendingCount = Number(
                this.db.prepare(`SELECT COUNT(*) AS cnt FROM sicepu_outbox WHERE status = 'pending'`).get()?.cnt || 0
            );
        } catch {
            outboxPendingCount = 0;
        }
        const waSt = waStatus || (this.whatsappService ? this.whatsappService.getStatus() : {});
        return {
            commandsHandledToday: this._commandsHandledDay === today ? this._commandsHandledToday : 0,
            outboxPendingCount,
            waQueueDepth: waSt.queueDepth || { high: 0, bulk: 0, total: 0 },
            waLastPingMs: waSt.lastPingLatencyMs ?? null,
            rendererMetrics: typeof getRendererMetrics === 'function' ? getRendererMetrics() : null
        };
    }

    _checkSenderRateLimit(senderKey, nowMs, { maxPerMinute = 6 } = {}) {
        const prev = this._senderRateWindows.get(senderKey) || [];
        const fresh = prev.filter(ts => nowMs - ts < 60000);
        if (fresh.length >= maxPerMinute) {
            this._senderRateWindows.set(senderKey, fresh);
            return false;
        }
        fresh.push(nowMs);
        this._senderRateWindows.set(senderKey, fresh);
        return true;
    }

    async handleIncomingCommand({ remoteJid, senderJid, senderAltJid = null, text, messageKey = null, rawMessage = null, isReplyToBot = false, quotedStanzaId = null, mentionedJids = [] } = {}, now = new Date()) {
        const config = this.getConfig();
        if (!config.bot_commands_enabled) return { ignored: true, reason: 'disabled' };

        const isGroupChat = Boolean(config.group_jid && remoteJid === config.group_jid);
        const isDirectChat = Boolean(
            remoteJid &&
            !String(remoteJid).endsWith('@g.us') &&
            !String(remoteJid).endsWith('@broadcast') &&
            !String(remoteJid).endsWith('@newsletter')
        );
        if (!isGroupChat && !isDirectChat) return { ignored: true, reason: 'wrong_chat' };

        const extractPhoneFromJid = jid => {
            if (!jid || String(jid).trim().endsWith('@lid')) return null;
            const raw = String(jid).split('@')[0].split(':')[0];
            return normalizePhone(raw);
        };
        const resolveAnyPhone = jid => {
            const viaWa = typeof this.whatsappService?.resolveSenderPhone === 'function'
                ? this.whatsappService.resolveSenderPhone(jid, null)
                : null;
            return (viaWa && normalizePhone(viaWa)) || extractPhoneFromJid(jid);
        };
        const resolvedViaWa = typeof this.whatsappService?.resolveSenderPhone === 'function'
            ? this.whatsappService.resolveSenderPhone(senderJid, senderAltJid)
            : null;
        const senderPhone =
            (resolvedViaWa && normalizePhone(resolvedViaWa)) ||
            extractPhoneFromJid(senderAltJid) ||
            extractPhoneFromJid(senderJid);

        if (isDirectChat) {
            const adminPhone = normalizePhone(config.admin_it_phone);
            const registeredContacts = senderPhone
                ? this.listContacts().filter(c => c.active && normalizePhone(c.phone) === senderPhone)
                : [];
            const isRegistered = registeredContacts.length > 0 || (senderPhone && adminPhone && senderPhone === adminPhone);
            if (!isRegistered) {
                const rawDmCheck = String(text || '').trim().toLowerCase();
                const isSafePublicDm = /^(!cepu\s+)?(daftar|help|\?)/.test(rawDmCheck);
                if (config.dm_registered_only !== false || !isSafePublicDm) {
                    return { ignored: true, reason: 'unregistered_dm' };
                }
            }
        }

        const PREFIX_RE = /^(!cepu|!cek|!sicepu|\/cepu|\/cek)(?:\s+(.+))?$/i;
        const senderKey = senderPhone || String(senderJid || remoteJid);
        const targetJid = isDirectChat ? (senderPhone || remoteJid) : config.group_jid;
        const adminPhone = normalizePhone(config.admin_it_phone);
        const isAdminSender = Boolean(senderPhone && adminPhone && senderPhone === adminPhone);
        const nowMs = now.getTime();
        const isQuietOffDay = !isDirectChat && this.isQuietHoursOrOffDay(now, config);
        const routeViaDmQuiet = Boolean(isQuietOffDay && senderPhone && typeof this.whatsappService?.sendDirectMessage === 'function');
        const effectiveIsDirect = isDirectChat || routeViaDmQuiet;
        const effectiveTargetJid = effectiveIsDirect ? (senderPhone || remoteJid) : config.group_jid;
        const quietSuffix = isQuietOffDay && !routeViaDmQuiet ? `\n_Luar jam kerja/hari libur · data SIPP terakhir._` : '';
        const sendTextReply = async (msg, mentions = []) => {
            const finalMsg = `${msg}${quietSuffix}`;
            if (effectiveIsDirect && typeof this.whatsappService?.sendDirectMessage === 'function') {
                return this.whatsappService.sendDirectMessage(effectiveTargetJid, finalMsg, { priority: 'high' });
            }
            return this.whatsappService.sendGroupMessage(
                config.group_jid,
                finalMsg,
                mentions,
                rawMessage ? { quoted: rawMessage, priority: 'high' } : { priority: 'high' }
            );
        };
        const react = async emoji => {
            if (typeof this.whatsappService?.sendReaction === 'function' && messageKey?.id) {
                await this.whatsappService.sendReaction(remoteJid, messageKey, emoji);
            }
        };
        const typing = async active => {
            if (typeof this.whatsappService?.sendTyping === 'function') {
                await this.whatsappService.sendTyping(remoteJid, active);
            }
        };

        let trimmedText = String(text || '').trim();

        // 13. Interactive Admin DM approval for self-registration (!cepu daftar)
        if (isDirectChat && isAdminSender && /^(ya|setuju|ok|oke|tolak|batal)$/i.test(trimmedText)) {
            const pendingReg = this.pendingRegistrations.get(adminPhone);
            if (pendingReg && pendingReg.expiresAt > nowMs) {
                this.pendingRegistrations.delete(adminPhone);
                const approved = /^(ya|setuju|ok|oke)$/i.test(trimmedText);
                if (approved) {
                    this.updateContact(pendingReg.contactId, { phone: pendingReg.requesterPhone });
                    await sendTextReply(`✅ Nomor +${pendingReg.requesterPhone} berhasil ditautkan ke *${pendingReg.contactName}*.`);
                    if (typeof this.whatsappService?.sendDirectMessage === 'function') {
                        await this.whatsappService
                            .sendDirectMessage(pendingReg.requesterPhone, `✅ Pendaftaran disetujui Admin! Nomor Anda kini terhubung ke *${pendingReg.contactName}*. Ketik \`cek\` kapan saja.`)
                            .catch(() => {});
                    }
                    await react('✅');
                    return { replied: true, command: 'daftar_approve', approved: true, contactId: pendingReg.contactId };
                }
                await sendTextReply(`❌ Pendaftaran +${pendingReg.requesterPhone} untuk *${pendingReg.contactName}* ditolak.`);
                if (typeof this.whatsappService?.sendDirectMessage === 'function') {
                    await this.whatsappService
                        .sendDirectMessage(pendingReg.requesterPhone, `Pendaftaran untuk *${pendingReg.contactName}* tidak disetujui Admin. Silakan hubungi Admin IT.`)
                        .catch(() => {});
                }
                await react('✅');
                return { replied: true, command: 'daftar_approve', approved: false, contactId: pendingReg.contactId };
            }
        }

        // 9. Interactive multi-match choice (reply "1".."6")
        if (/^[1-6]$/.test(trimmedText)) {
            const pending = this.pendingDisambiguations.get(senderKey);
            if (pending && pending.expiresAt > nowMs) {
                const idx = Number(trimmedText) - 1;
                const chosenCase = pending.matches[idx];
                if (chosenCase) {
                    this.pendingDisambiguations.delete(senderKey);
                    trimmedText = pending.command === 'ok' ? `!cepu ok ${chosenCase}` : `!cepu ${chosenCase}`;
                }
            }
        }

        // #4 Friendly DM greeting for registered staff
        if (isDirectChat && /^(?:halo|hai|hi|hello|p|menu|pagi|siang|sore|assalamualaikum|assalamu'alaikum)[!.]*$/i.test(trimmedText)) {
            const matched = senderPhone
                ? this.listContacts().filter(c => c.active && normalizePhone(c.phone) === senderPhone)
                : [];
            const rawName = matched[0]?.sipp_name || (isAdminSender ? 'Admin IT' : 'Rekan');
            const shortName = formatPersonShortName(rawName) || 'Rekan';
            const greeting = [
                `Halo *${shortName}* 👋`,
                `Ketik \`cek\` (lihat tanggungan), \`sudah\` (cek ulang semua), atau nomor perkara (mis. \`62\`).`,
                `_Reply gambar dengan \`sudah <no>\` atau 👍 untuk cek ulang cepat._`
            ].join('\n');
            await sendTextReply(greeting);
            await react('👋');
            return { replied: true, command: 'greeting', isDirect: true };
        }

        let match = PREFIX_RE.exec(trimmedText);
        if (!match && isReplyToBot) {
            const isQuickEmoji = /^(?:👍|👍🏻|👍🏼|👍🏽|👍🏾|👍🏿|✅|👌|👌🏻|👌🏼|👌🏽|👌🏾|👌🏿|✔️|☑️)+$/u.test(trimmedText);
            const replyOk = /^(?:sudah|sdh|udh|dah|beres|done|selesai|ok|oke|cek)\s+(\d[\d/.\w\s,-]*)$/i.exec(trimmedText);
            const replyBareSudah = /^(?:sudah|sdh|udh|dah|beres|done|selesai|clear|ok|oke)(?:\s+semua)?$|^(?:aman\s+semua)$/i.exec(trimmedText);
            const replySelf = /^(?:saya|ku|punyaku|milikku)$/i.exec(trimmedText);
            const replyCheck = /^(?:cek|ulangi|update|refresh|status)$/i.exec(trimmedText);
            if (isQuickEmoji) {
                trimmedText = '!cepu sudah_saya';
                match = PREFIX_RE.exec(trimmedText);
            } else if (replyOk) {
                trimmedText = `!cepu ok ${replyOk[1]}`;
                match = PREFIX_RE.exec(trimmedText);
            } else if (replyBareSudah) {
                trimmedText = '!cepu sudah_saya';
                match = PREFIX_RE.exec(trimmedText);
            } else if (replySelf) {
                trimmedText = '!cepu saya';
                match = PREFIX_RE.exec(trimmedText);
            } else if (replyCheck) {
                trimmedText = isDirectChat ? '!cepu saya' : '!cepu';
                match = PREFIX_RE.exec(trimmedText);
            } else {
                // 8. Natural free-form short reply parser (<= 6 words, no question mark)
                const words = trimmedText.split(/\s+/).filter(Boolean);
                if (words.length >= 1 && words.length <= 6 && !trimmedText.includes('?')) {
                    const hasDoneVerb = /\b(?:sudah|sdh|udah|udh|dah|beres|done|selesai|clear|ok|oke|diupload|diunggah|diinput|aman)\b/i.test(trimmedText);
                    const caseMatch = /\b(\d{1,4}(?:\/[\w.-]+)?)\b/.exec(trimmedText);
                    if (hasDoneVerb && caseMatch) {
                        trimmedText = `!cepu ok ${caseMatch[1]}`;
                        match = PREFIX_RE.exec(trimmedText);
                    } else if (hasDoneVerb && /\b(?:sudah|sdh|udah|udh|dah|beres|done|selesai|clear|diupload|diunggah|diinput)\b/i.test(trimmedText)) {
                        trimmedText = '!cepu sudah_saya';
                        match = PREFIX_RE.exec(trimmedText);
                    }
                }
            }
        }
        if (!match && isDirectChat) {
            const dmOk = /^(?:sudah|sdh|udh|dah|beres|done|selesai|ok|oke)\s+(\d[\d/.\w\s,-]*)$/i.exec(trimmedText);
            const dmBareSudah = /^(?:sudah|sdh|udh|dah|beres|done|selesai|clear)(?:\s+semua)?$|^(?:aman\s+semua)$/i.exec(trimmedText);
            const dmWord = /^(cek|saya|ku|punyaku|milikku|kritis|besok|kemarin|bht|inzage|bas|putusan|anonim|mis|sync|jeda|diam|lanjut|status|help|\?)$/i.exec(trimmedText);
            const dmTunda = /^(?:tunda|snooze)(?:\s+(.+))?$/i.exec(trimmedText);
            const dmBatal = /^(?:batal|unsnooze|buka)\s+(.+)$/i.exec(trimmedText);
            const dmCari = /^(?:cari|pihak)\s+(.+)$/i.exec(trimmedText);
            const dmJeda = /^(jeda|diam)\s+(.+)$/i.exec(trimmedText);
            const dmCase = /^\d+(?:\/[\w.\s-]+)?$/.exec(trimmedText);
            if (dmOk) {
                trimmedText = `!cepu ok ${dmOk[1]}`;
                match = PREFIX_RE.exec(trimmedText);
            } else if (dmBareSudah) {
                trimmedText = '!cepu sudah_saya';
                match = PREFIX_RE.exec(trimmedText);
            } else if (dmWord) {
                const w = dmWord[1].toLowerCase();
                trimmedText = w === 'cek' ? '!cepu saya' : `!cepu ${w}`;
                match = PREFIX_RE.exec(trimmedText);
            } else if (dmTunda) {
                trimmedText = dmTunda[1] ? `!cepu tunda ${dmTunda[1]}` : '!cepu tunda';
                match = PREFIX_RE.exec(trimmedText);
            } else if (dmBatal) {
                trimmedText = `!cepu batal ${dmBatal[1]}`;
                match = PREFIX_RE.exec(trimmedText);
            } else if (dmCari) {
                trimmedText = `!cepu cari ${dmCari[1]}`;
                match = PREFIX_RE.exec(trimmedText);
            } else if (dmJeda) {
                trimmedText = `!cepu jeda ${dmJeda[2]}`;
                match = PREFIX_RE.exec(trimmedText);
            } else if (dmCase) {
                trimmedText = `!cepu ${trimmedText}`;
                match = PREFIX_RE.exec(trimmedText);
            }
        }
        if (!match) return { ignored: true, reason: 'not_a_command' };

        let rawArg = String(match[2] || '').trim();
        if (isDirectChat && !rawArg) {
            rawArg = 'saya';
        }
        const tokens = rawArg ? rawArg.split(/\s+/) : [];
        const rawSub = (tokens[0] || '').toLowerCase();
        let rawRest = tokens.slice(1).join(' ').trim();
        let isOkVerifyAlias = ['ok', 'oke', 'sudah', 'sdh', 'udh', 'dah', 'beres', 'done', 'selesai', 'cek'].includes(rawSub) && tokens.length >= 2 && !/^semua$/i.test(rawRest);
        let isBareSudahAlias =
            (['sudah', 'sdh', 'udh', 'dah', 'beres', 'done', 'selesai', 'clear', 'sudah_saya'].includes(rawSub) && tokens.length === 1) ||
            (['sudah', 'sdh', 'udh', 'dah', 'beres', 'aman'].includes(rawSub) && /^semua$/i.test(rawRest));
        let sub = rawSub;
        if (['ku', 'punyaku', 'milikku', 'me'].includes(sub)) sub = 'saya';
        else if (sub === 'snooze') sub = 'tunda';
        else if (sub === 'diam') sub = 'jeda';
        else if (['unsnooze', 'buka'].includes(sub)) sub = 'batal';
        else if (sub === 'pimpinan') sub = 'kritis';
        else if (sub === 'kemarin') sub = 'h-1';
        else if (sub === 'anonim') sub = 'putusan';
        else if (sub === 'pihak') sub = 'cari';
        else if (sub === 'ping') sub = 'status';
        else if (sub === '?' || sub === 'bantuan') sub = 'help';

        const multiCaseTokens = isOkVerifyAlias
            ? rawRest.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)
            : [];
        const isMultiOk = multiCaseTokens.length >= 2 && multiCaseTokens.every(t => /^\d+(?:\/[\w.-]+)?$/.test(t));

        let cmdKey = sub || 'today';
        if (isMultiOk) cmdKey = `multi_ok:${multiCaseTokens.map(normalizeCaseKey).sort().join(',')}`;
        else if (isOkVerifyAlias) cmdKey = `ok:${normalizeCaseKey(rawRest)}`;
        else if (isBareSudahAlias) cmdKey = 'sudah_saya';
        else if (sub === 'tunda' && tokens.length >= 2) cmdKey = `tunda:${normalizeCaseKey(tokens[1])}`;
        else if (sub === 'batal' && tokens.length >= 2) cmdKey = `batal:${normalizeCaseKey(tokens[1])}`;
        else if (sub === 'cari' && tokens.length >= 2) cmdKey = `cari:${rawRest.toLowerCase()}`;
        else if (sub === 'daftar' && tokens.length >= 2) cmdKey = `daftar:${rawRest.toLowerCase()}`;
        else if (sub === 'status' && /^(detail|full)$/i.test(rawRest)) cmdKey = 'status_detail';
        else if (rawArg && (/^\d/.test(rawArg) || rawArg.includes('/'))) cmdKey = `case:${normalizeCaseKey(rawArg)}`;

        // #11 Shorter 15s cooldown for verification commands so PP can re-verify right after uploading
        const isVerifyCmd = cmdKey.startsWith('ok:') || cmdKey.startsWith('multi_ok:') || cmdKey === 'sudah_saya';
        const cooldownMs = isVerifyCmd ? 15000 : 60000;
        const cooldownKey = `${senderKey}:${cmdKey}`;
        const lastAt = this.commandCooldowns.get(cooldownKey) || 0;
        if (nowMs - lastAt < cooldownMs) {
            return { ignored: true, reason: 'cooldown', command: cmdKey };
        }
        // #20 Global sliding-window rate limit per sender (max 6 commands/minute, Admin IT exempt)
        if (!isAdminSender && !this._checkSenderRateLimit(senderKey, nowMs, { maxPerMinute: 6 })) {
            return { ignored: true, reason: 'rate_limited', command: cmdKey };
        }
        this.commandCooldowns.set(cooldownKey, nowMs);
        const todayForCount = todayJakarta(now);
        if (this._commandsHandledDay !== todayForCount) {
            this._commandsHandledDay = todayForCount;
            this._commandsHandledToday = 0;
        }
        this._commandsHandledToday += 1;

        if (!this.whatsappService?.isConnected()) return { ignored: true, reason: 'wa_offline' };

        const today = todayJakarta(now);

        // #24 Contextual reply-to-bot: bare sudah / emoji on a 1-case bot card verifies that exact case
        if (isReplyToBot && quotedStanzaId && isBareSudahAlias) {
            const ctx = this._lookupBotMessageCases(quotedStanzaId, now);
            if (ctx && Array.isArray(ctx.cases) && ctx.cases.length === 1) {
                isBareSudahAlias = false;
                isOkVerifyAlias = true;
                tokens.splice(0, tokens.length, 'ok', ctx.cases[0]);
                rawRest = ctx.cases[0];
                sub = 'ok';
            }
        }
        // Refresh cooldown key if contextual reply resolved to a single case
        const effectiveCmdKey = isOkVerifyAlias && tokens[0] === 'ok' ? `ok:${normalizeCaseKey(rawRest)}` : cmdKey;
        if (effectiveCmdKey !== cmdKey) {
            const lastCaseAt = this.commandCooldowns.get(`${senderKey}:${effectiveCmdKey}`) || 0;
            if (nowMs - lastCaseAt < 15000) {
                return { ignored: true, reason: 'cooldown', command: effectiveCmdKey };
            }
            this.commandCooldowns.set(`${senderKey}:${effectiveCmdKey}`, nowMs);
        }

        // #5 Non-blocking reaction & typing indicator so SIPP query starts immediately
        void react('⏳');
        void typing(true);

        try {
            if (sub === 'libur') {
                if (!isAdminSender) {
                    const res = await sendTextReply('Perintah `!cepu libur` khusus Admin IT.');
                    void react('❌');
                    return { replied: true, command: 'libur', denied: true, messageId: res.messageId };
                }
                const targetLibur = tokens[1] || '';
                const reason = tokens.slice(2).join(' ').trim() || 'Libur / Cuti Bersama';
                if (!isValidIsoDate(targetLibur)) {
                    const list = (config.custom_holidays || []).map(h => `• ${h.tanggal} — ${h.nama}`).join('\n') || '_Belum ada libur tambahan._';
                    const res = await sendTextReply(`Contoh: \`!cepu libur 2026-12-31 Cuti Bersama\`\n\n*Libur tambahan aktif:*\n${list}`);
                    void react('✅');
                    return { replied: true, command: 'libur_list', messageId: res.messageId };
                }
                const nextList = [
                    ...(config.custom_holidays || []).filter(h => h.tanggal !== targetLibur),
                    { tanggal: targetLibur, nama: reason }
                ];
                this.updateConfig({ custom_holidays: nextList });
                const res = await sendTextReply(`📅 Tanggal *${targetLibur}* ditambahkan sebagai hari libur (*${reason}*). Bot tidak akan mengirim pengingat otomatis di tanggal tersebut.`);
                void react('✅');
                return { replied: true, command: 'libur', tanggal: targetLibur, messageId: res.messageId };
            }

            if (sub === 'batal-libur') {
                if (!isAdminSender) {
                    const res = await sendTextReply('Perintah `!cepu batal-libur` khusus Admin IT.');
                    void react('❌');
                    return { replied: true, command: 'batal_libur', denied: true, messageId: res.messageId };
                }
                const targetLibur = tokens[1] || '';
                if (!isValidIsoDate(targetLibur)) {
                    const res = await sendTextReply('Contoh: `!cepu batal-libur 2026-12-31`');
                    void react('❌');
                    return { replied: true, command: 'batal_libur', ok: false, messageId: res.messageId };
                }
                const nextList = (config.custom_holidays || []).filter(h => h.tanggal !== targetLibur);
                this.updateConfig({ custom_holidays: nextList });
                const res = await sendTextReply(`▶️ Libur tambahan *${targetLibur}* dihapus.`);
                void react('✅');
                return { replied: true, command: 'batal_libur', tanggal: targetLibur, messageId: res.messageId };
            }
            if (cmdKey === 'help') {
                const helpText = [
                    `*SI CEPU — Perintah Utama*`,
                    `• \`!cepu\` — sidang, BHT & inzage hari ini (PNG)`,
                    `• \`!cepu kemarin\` — sidang, BHT & inzage H-1 (termasuk ✓)`,
                    `• \`!cepu bht\` — belum BHT, sisa arsip & BHT selesai`,
                    `• \`!cepu saya\` — tanggungan pribadi saya`,
                    `• \`!cepu sudah <no>\` — verifikasi ulang perkara di SIPP`,
                    `• \`!cepu <no>\` — cek detail 1 nomor perkara`,
                    `• \`!cepu tunda <no> <alasan>\` · \`!cepu batal <no>\``,
                    `• Admin DM: \`diam\` (jeda hari ini) · \`lanjut\``,
                    `💡 _Reply gambar bot: \`ok\` / \`sudah\` / \`sudah 62\` / 👍._`,
                    `💡 _Chat pribadi (DM) tanpa prefix: \`saya\`, \`bht\`, \`inzage\`, \`kemarin\`, \`sudah\`._`
                ].join('\n');
                const res = await sendTextReply(helpText);
                await react('✅');
                return { replied: true, command: 'help', messageId: res.messageId };
            }

            if (cmdKey === 'status' || cmdKey === 'status_detail') {
                const waSt = this.whatsappService ? this.whatsappService.getStatus() : {};
                const rendSt = getRendererStatus();
                const auditRow = this.db
                    .prepare('SELECT checked_at, error FROM sicepu_audit_snapshots WHERE id = 1')
                    .get();
                const currentHHMM = currentTimeJakarta(now);
                const remainingSlots = (config.slots || [])
                    .filter(s => s.enabled !== false && s.time > currentHHMM)
                    .map(s => `${s.time} (${s.label})`);
                const sippLabel = auditRow?.checked_at
                    ? formatSnapshotWibLabel(auditRow.checked_at, now)
                    : 'Belum pernah';
                const statusContacts = this.listContacts();
                const statusPrev = previousWorkday(today, this._isHolidayFn(config));
                const statusTodayEval = this._evaluateDateSnapshot(today, config, statusContacts, now);
                const statusPrevEval = this._evaluateDateSnapshot(statusPrev, config, statusContacts, now);
                const statusAudit = this._evaluateAuditSnapshot(config, statusContacts, now);
                const statusScope = VALID_ALARM_DEADLINE_SCOPES.has(config.alarm_deadline_scope) ? config.alarm_deadline_scope : 'due_today_only';
                const statusTodayDl = this._buildDeadlinesForDate(statusAudit, today, { today, scopeMode: statusScope });
                const statusPrevDl = this._buildDeadlinesForDate(statusAudit, statusPrev, { today, scopeMode: statusScope });
                const statusRuntime = this._computeScheduleRuntimeStatus(now, config);
                const summaryLine = `• Pantauan: Hari Ini *${statusTodayEval.summary?.caseWithFindings || 0} sidang · ${statusTodayDl.pendingCount} BHT/Inzage* | Kemarin *${statusPrevEval.summary?.caseWithFindings || 0} sidang · ${statusPrevDl.pendingCount} BHT/Inzage*`;
                if (cmdKey === 'status') {
                    const compactStatus = [
                        `🤖 *SI CEPU* · WA *${waSt.connected ? 'Aktif' : 'Offline'}* · PNG *${rendSt.ready ? 'Siap' : 'Teks'}*`,
                        summaryLine,
                        `• SIPP terakhir: *${sippLabel}*${auditRow?.error ? ' (gangguan)' : ''}`,
                        `• Auto berikut: ${statusRuntime.nextAutoAction?.summaryText || (remainingSlots.length > 0 ? remainingSlots[0] : '_Tidak ada lagi hari ini_')}`
                    ].join('\n');
                    const res = await sendTextReply(compactStatus);
                    await react('✅');
                    return { replied: true, command: 'status', detail: false, messageId: res.messageId };
                }
                const uptimeSec = Math.max(0, Math.floor(process.uptime()));
                const hours = Math.floor(uptimeSec / 3600);
                const mins = Math.floor((uptimeSec % 3600) / 60);
                const metrics = this._buildBotMetrics(today, waSt);
                const rm = metrics.rendererMetrics || {};
                const statusLines = [
                    `🤖 *SI CEPU — Status Detail & Layanan*`,
                    summaryLine,
                    `• Uptime Server: *${hours}j ${mins}m*`,
                    `• WhatsApp: *${waSt.connected ? 'Terhubung' : (waSt.status || 'Offline')}*${waSt.sessionConflict ? ' (Konflik sesi 440/401)' : ''}${metrics.waLastPingMs != null ? ` · Ping ${metrics.waLastPingMs}ms` : ''}`,
                    `• Antrean WA: *${metrics.waQueueDepth?.total || 0}* (high ${metrics.waQueueDepth?.high || 0} / bulk ${metrics.waQueueDepth?.bulk || 0}) · Outbox: *${metrics.outboxPendingCount}*`,
                    `• Renderer PNG: *${rendSt.ready ? `WASM Siap (${rendSt.fontsLoaded || 0} font TTF)` : `Fallback Teks${rendSt.error ? ` — ${rendSt.error}` : ''}`}* · Hit cache ${rm.cacheHitRate ?? 0}% · Avg ${rm.avgRenderMs ?? 0}ms`,
                    `• Perintah Hari Ini: *${metrics.commandsHandledToday}*`,
                    `• Sinkron SIPP Terakhir: *${auditRow?.checked_at || 'Belum pernah'}*${auditRow?.error ? ` (Error: ${auditRow.error})` : ''}`,
                    `• Gagal SIPP Berturut: *${this.consecutiveSippFailures}×*`,
                    `• Sisa Slot Alarm Hari Ini: ${remainingSlots.length > 0 ? remainingSlots.join(', ') : '_Tidak ada lagi hari ini_'}`
                ];
                const res = await sendTextReply(statusLines.join('\n'));
                await react('✅');
                return { replied: true, command: 'status_detail', detail: true, messageId: res.messageId };
            }

            if (sub === 'batal') {
                const caseQuery = tokens.slice(1).join(' ').trim();
                if (!caseQuery) {
                    const res = await sendTextReply('Contoh: `!cepu batal 62` untuk membuka kembali pengingat.');
                    await react('❌');
                    return { replied: true, command: 'batal', ok: false, messageId: res.messageId };
                }
                const removed = this.deleteSnoozeByCase(caseQuery, today);
                if (!removed.deleted) {
                    const res = await sendTextReply(`Tidak ada snooze aktif untuk *"${caseQuery}"* hari ini.`);
                    await react('❌');
                    return { replied: true, command: 'batal', ok: false, messageId: res.messageId };
                }
                const res = await sendTextReply(`▶️ Snooze *${removed.nomor_perkara}* dibatalkan — pengingat aktif kembali.`);
                await react('✅');
                return { replied: true, command: 'batal', ok: true, nomor_perkara: removed.nomor_perkara, messageId: res.messageId };
            }

            if (sub === 'daftar') {
                const nameQuery = tokens.slice(1).join(' ').trim();
                if (!senderPhone) {
                    const res = await sendTextReply('Nomor WA Anda belum terbaca otomatis. Minta Admin mengisi nomor Anda di dashboard.');
                    await react('❌');
                    return { replied: true, command: 'daftar', ok: false, messageId: res.messageId };
                }
                if (nameQuery.length < 3) {
                    const res = await sendTextReply('Contoh: `!cepu daftar Ari Putra` (min. 3 huruf).');
                    await react('❌');
                    return { replied: true, command: 'daftar', ok: false, messageId: res.messageId };
                }
                const contacts = this.listContacts();
                const needle = nameQuery.toLowerCase();
                const matches = contacts.filter(c => c.active && String(c.sipp_name || '').toLowerCase().includes(needle));
                if (matches.length === 0) {
                    const res = await sendTextReply(`Nama *"${nameQuery}"* tidak ditemukan pada daftar pegawai SIPP.`);
                    await react('❌');
                    return { replied: true, command: 'daftar', ok: false, messageId: res.messageId };
                }
                const target = matches.find(c => !String(c.phone || '').trim()) || matches[0];
                if (!adminPhone) {
                    const res = await sendTextReply('Nomor Admin IT belum diatur di dashboard sehingga persetujuan otomatis belum aktif.');
                    await react('❌');
                    return { replied: true, command: 'daftar', ok: false, messageId: res.messageId };
                }
                this.pendingRegistrations.set(adminPhone, {
                    contactId: target.id,
                    contactName: target.sipp_name,
                    requesterPhone: senderPhone,
                    expiresAt: nowMs + 15 * 60000
                });
                if (typeof this.whatsappService?.sendDirectMessage === 'function') {
                    await this.whatsappService.sendDirectMessage(
                        adminPhone,
                        `📝 *Permintaan Daftar WA Si Cepu*\nNama: *${target.sipp_name}*\nNomor WA: +${senderPhone}\n\nBalas *YA* untuk setujui atau *TOLAK* untuk batalkan (berlaku 15 menit).`
                    );
                }
                const res = await sendTextReply(`📨 Permintaan pendaftaran *${target.sipp_name}* (+${senderPhone}) dikirim ke Admin IT untuk persetujuan.`);
                await react('✅');
                return { replied: true, command: 'daftar', ok: true, pending: true, contactId: target.id, contactName: target.sipp_name, messageId: res.messageId };
            }

            if (sub === 'mis') {
                if (!isAdminSender) {
                    const res = await sendTextReply('Perintah `!cepu mis` khusus Admin IT.');
                    await react('❌');
                    return { replied: true, command: 'mis', authorized: false, messageId: res.messageId };
                }
                const lines = ['🛰️ *SI CEPU · Status Sinkron & MIS*'];
                if (this.syncReportsDir && require('node:fs').existsSync(this.syncReportsDir)) {
                    try {
                        const fsNode = require('node:fs');
                        const latest = fsNode.readdirSync(this.syncReportsDir)
                            .filter(f => /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/.test(f))
                            .sort()
                            .reverse()[0];
                        if (latest) {
                            const rep = JSON.parse(fsNode.readFileSync(path.join(this.syncReportsDir, latest), 'utf8'));
                            const stageSummary = (rep.stages || []).map(s => `${String(s.key || '').toUpperCase()}: ${s.status || '-'}`).join(' · ');
                            lines.push(`• Sinkron Terakhir: ${stageSummary}`);
                        }
                    } catch (e) {
                        lines.push(`• Laporan sinkron error: ${e.message}`);
                    }
                }
                if (this.fetchMisStatus) {
                    try {
                        const mis = await this.fetchMisStatus();
                        if (mis?.summary) {
                            lines.push(`• MIS: Hijau ${mis.summary.ok || 0} · Tertinggal ${mis.summary.behind || 0} · Lebih ${mis.summary.excess || 0}`);
                        } else if (mis?.status === 'unavailable') {
                            lines.push(`• MIS tidak terjangkau (${mis.error || 'timeout'})`);
                        }
                    } catch (e) {
                        lines.push(`• MIS gagal dicek: ${e.message}`);
                    }
                }
                if (lines.length === 1) lines.push('• Integrasi laporan sinkron / MIS belum diaktifkan pada instance ini.');
                const res = await sendTextReply(lines.join('\n'));
                await react('✅');
                return { replied: true, command: 'mis', authorized: true, messageId: res.messageId };
            }

            if (sub === 'sync') {
                if (!isAdminSender) {
                    const res = await sendTextReply('Perintah `!cepu sync` khusus Admin IT.');
                    await react('❌');
                    return { replied: true, command: 'sync', authorized: false, messageId: res.messageId };
                }
                if (!this.triggerQuickSync) {
                    const res = await sendTextReply('Pemicu Sinkron Kilat EIS belum tersedia di server ini.');
                    await react('❌');
                    return { replied: true, command: 'sync', ok: false, messageId: res.messageId };
                }
                await this.triggerQuickSync();
                const res = await sendTextReply('⚡ *Sinkron Kilat EIS* dimulai di background. Pantau di menu Monitoring Sinkron.');
                await react('✅');
                return { replied: true, command: 'sync', ok: true, messageId: res.messageId };
            }

            if (sub === 'jeda') {
                if (!isAdminSender) {
                    const res = await sendTextReply('Perintah `!cepu jeda` khusus Admin IT.');
                    await react('❌');
                    return { replied: true, command: 'jeda', authorized: false, messageId: res.messageId };
                }
                const reason = tokens.slice(1).join(' ').trim() || 'Mode maintenance / jeda sementara';
                this.updateConfig({ paused_until_date: today, pause_reason: reason });
                const res = await sendTextReply(`⏸️ Alarm Si Cepu *dijeda hari ini* (${today}) — _${reason}_. Kirim \`!cepu lanjut\` untuk mengaktifkan kembali.`);
                await react('✅');
                return { replied: true, command: 'jeda', pausedUntil: today, messageId: res.messageId };
            }

            if (sub === 'lanjut') {
                if (!isAdminSender) {
                    const res = await sendTextReply('Perintah `!cepu lanjut` khusus Admin IT.');
                    await react('❌');
                    return { replied: true, command: 'lanjut', authorized: false, messageId: res.messageId };
                }
                this.updateConfig({ paused_until_date: '', pause_reason: '' });
                const res = await sendTextReply('▶️ Alarm Si Cepu *aktif kembali* seperti jadwal normal.');
                await react('✅');
                return { replied: true, command: 'lanjut', resumed: true, messageId: res.messageId };
            }

            if (sub === 'cari') {
                const query = rawRest.trim();
                if (query.length < 3) {
                    const res = await sendTextReply('Contoh: `!cepu cari Ahmad` (min. 3 huruf nama pihak).');
                    await react('❌');
                    return { replied: true, command: 'cari', ok: false, messageId: res.messageId };
                }
                let dbMatches = [];
                try {
                    dbMatches = this.db
                        .prepare('SELECT nomor_perkara, para_pihak FROM perkara WHERE LOWER(para_pihak) LIKE ? ORDER BY id DESC LIMIT 6')
                        .all(`%${query.toLowerCase()}%`);
                } catch {
                    dbMatches = [];
                }
                if (dbMatches.length === 0) {
                    const res = await sendTextReply(`Tidak ditemukan perkara dengan nama pihak *"${query}"*.`);
                    await react('❌');
                    return { replied: true, command: 'cari', found: false, messageId: res.messageId };
                }
                if (dbMatches.length > 1) {
                    const picked = dbMatches.map(m => m.nomor_perkara);
                    this.pendingDisambiguations.set(senderKey, {
                        command: 'case_lookup',
                        matches: picked,
                        expiresAt: nowMs + 3 * 60000
                    });
                    const list = picked.map((nr, i) => `${i + 1}. \`${nr}\``).join('\n');
                    const res = await sendTextReply(`Ditemukan *${picked.length} perkara* untuk *"${query}"*:\n${list}\n_Balas angka (mis. *1*) untuk cek detail._`);
                    await react('✅');
                    return { replied: true, command: 'cari', ambiguous: true, matches: picked, messageId: res.messageId };
                }
                const targetNomor = dbMatches[0].nomor_perkara;
                const freshConfig = this.getConfig();
                const contacts = this.listContacts();
                const inspection = this._buildSingleCaseInspection({
                    caseQuery: targetNomor,
                    config: freshConfig,
                    contacts,
                    now,
                    isVerify: false
                });
                if (!inspection.found) {
                    const res = await sendTextReply(`📂 *${targetNomor}* tidak memiliki jadwal sidang maupun temuan aktif di Si Cepu hari ini.`);
                    await react('✅');
                    return { replied: true, command: 'cari', found: true, nomor_perkara: targetNomor, findingCount: 0, messageId: res.messageId };
                }
                const res = await this._deliverReply({ targetJid, isDirect: isDirectChat, alert: inspection, quoted: rawMessage });
                await react('✅');
                return { replied: true, command: 'cari', found: true, nomor_perkara: inspection.nomor_perkara, findingCount: inspection.findingCount, deliveryMode: res.deliveryMode, messageId: res.messageId };
            }

            if (sub === 'tunda') {
                if (tokens.length === 1) {
                    const active = this.listSnoozes(today);
                    if (active.length === 0) {
                        const res = await sendTextReply('Tidak ada perkara yang sedang ditunda hari ini.');
                        await react('✅');
                        return { replied: true, command: 'tunda_list', count: 0, messageId: res.messageId };
                    }
                    const lines = [
                        `⏸️ *Daftar Tunda Aktif (${active.length}):*`,
                        ...active.map(s => `• *${s.nomor_perkara}* — ${s.reason}${s.until_date && s.until_date > today ? ` (s.d. ${s.until_date})` : ''}`)
                    ];
                    const res = await sendTextReply(lines.join('\n'));
                    await react('✅');
                    return { replied: true, command: 'tunda_list', count: active.length, messageId: res.messageId };
                }
                const caseToken = tokens[1] || '';
                let days = 1;
                let reasonStartIdx = 2;
                const dayToken = tokens[2] || '';
                const dayMatch = /^([1-5])h$/i.exec(dayToken);
                if (dayMatch) {
                    days = Number(dayMatch[1]);
                    reasonStartIdx = 3;
                }
                const reason = tokens.slice(reasonStartIdx).join(' ').trim();
                if (!caseToken || reason.length < 3) {
                    const usage = 'Contoh: `!cepu tunda 62 Menunggu salinan JPU` atau `!cepu tunda 62 3h Saksi sakit` (1–5 hari).';
                    const res = await sendTextReply(usage);
                    await react('❌');
                    return { replied: true, command: 'tunda', ok: false, messageId: res.messageId };
                }
                const contacts = this.listContacts();
                const evalData = this._evaluateDateSnapshot(today, config, contacts, now);
                const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
                const matches = this._findMatchingCases(caseToken, { evalData, auditEval });
                const resolvedCase = matches[0]?.nomor_perkara || caseToken;
                const saved = this.addSnooze({
                    nomorPerkara: resolvedCase,
                    reason,
                    createdBy: senderPhone || senderKey,
                    date: today,
                    days
                });
                const confirmText = days > 1
                    ? `⏸️ *${saved.nomor_perkara}* ditunda *${days} hari kerja* s.d. ${saved.until_date} (_${saved.reason}_).`
                    : `⏸️ *${saved.nomor_perkara}* ditunda hari ini (_${saved.reason}_).`;
                const res = await sendTextReply(confirmText);
                await react('✅');
                return { replied: true, command: 'tunda', snooze: saved, days, messageId: res.messageId };
            }

            if (isMultiOk) {
                try {
                    await this.runCheck({ dates: [today], trigger: 'command', force: true, now });
                } catch (err) {
                    this.logger.warn('[SiCepu-Bot] Refresh SIPP saat multi sudah gagal:', err.message);
                }
                const freshConfig = this.getConfig();
                const contacts = this.listContacts();
                const cleanCases = [];
                const incompleteCases = [];
                const notFoundCases = [];
                for (const q of multiCaseTokens) {
                    const ins = this._buildSingleCaseInspection({ caseQuery: q, config: freshConfig, contacts, now, isVerify: true });
                    if (!ins.found) {
                        notFoundCases.push(q);
                    } else if (ins.findingCount === 0) {
                        cleanCases.push(ins.nomor_perkara);
                    } else {
                        const lbls = Array.from(new Set((ins.captionMeta?.missingLabels || []).slice(0, 2)));
                        incompleteCases.push({ nomor: ins.nomor_perkara, missing: lbls.join(' & ') || `${ins.findingCount} poin` });
                    }
                }
                const summaryLines = [];
                const shortCase = nr => String(nr || '').split('/').slice(0, 2).join('/') || nr;
                if (cleanCases.length > 0) {
                    summaryLines.push(`✅ *${cleanCases.map(shortCase).join(', ')}* sudah lengkap!`);
                }
                for (const inc of incompleteCases) {
                    summaryLines.push(`⚠️ *${shortCase(inc.nomor)}* masih kurang: ${inc.missing}.`);
                }
                if (notFoundCases.length > 0) {
                    summaryLines.push(`❓ Tidak ditemukan: ${notFoundCases.join(', ')}.`);
                }
                const res = await sendTextReply(summaryLines.join('\n') || 'Tidak ada perkara yang dapat dicek.');
                void react(incompleteCases.length === 0 && cleanCases.length > 0 ? '🎉' : '✅');
                if (cleanCases.length > 0 && incompleteCases.length === 0) {
                    void this.scheduleDebouncedAllClear(now);
                }
                return {
                    replied: true,
                    command: 'multi_ok',
                    cleanCases,
                    incompleteCases,
                    notFoundCases,
                    messageId: res.messageId
                };
            }

            if (isOkVerifyAlias) {
                const caseQuery = tokens.slice(1).join(' ').trim();
                let syncErr = null;
                try {
                    await this.runSingleCaseRefresh(caseQuery, today, now);
                } catch (err) {
                    syncErr = err.message;
                    this.logger.error('[SiCepu-Bot] Refresh SIPP saat !cepu ok gagal:', err.message);
                }
                const freshConfig = this.getConfig();
                const contacts = this.listContacts();
                const prev = previousWorkday(today, this._isHolidayFn(freshConfig));
                const evalData = this._evaluateDateSnapshot(today, freshConfig, contacts, now);
                const prevEvalData = this._evaluateDateSnapshot(prev, freshConfig, contacts, now);
                const auditEval = this._evaluateAuditSnapshot(freshConfig, contacts, now);
                const matches = this._findMatchingCases(caseQuery, { evalData, prevEvalData, auditEval });
                if (matches.length > 1 && matches[0].nomor_perkara.toLowerCase() !== caseQuery.toLowerCase()) {
                    const picked = matches.slice(0, 6).map(m => m.nomor_perkara);
                    this.pendingDisambiguations.set(senderKey, {
                        command: 'ok',
                        matches: picked,
                        expiresAt: nowMs + 3 * 60000
                    });
                    const list = picked.map((nr, i) => `${i + 1}. \`${nr}\``).join('\n');
                    const disambigMsg = `Ditemukan *${matches.length} perkara* cocok dengan "${caseQuery}":\n${list}\n_Balas angka (mis. *1*) dalam 3 menit untuk memilih._`;
                    const res = await sendTextReply(disambigMsg);
                    await react('✅');
                    return { replied: true, command: 'ok', ambiguous: true, matches: picked, messageId: res.messageId };
                }
                const inspection = this._buildSingleCaseInspection({
                    caseQuery,
                    config: freshConfig,
                    contacts,
                    now,
                    isVerify: true,
                    sippSyncError: syncErr
                });
                if (!inspection.found) {
                    const notFoundMsg = `Perkara *"${caseQuery}"* tidak ditemukan pada data sidang maupun audit Si Cepu saat ini.`;
                    const res = await sendTextReply(notFoundMsg);
                    await react('❌');
                    return { replied: true, command: 'ok', found: false, messageId: res.messageId };
                }
                if (inspection.findingCount === 0) {
                    if (freshConfig.quiet_verify_reaction) {
                        await react('✅');
                        void this.scheduleDebouncedAllClear(now);
                        return {
                            replied: true,
                            command: 'ok',
                            reactionOnly: true,
                            found: true,
                            isDirect: effectiveIsDirect,
                            nomor_perkara: inspection.nomor_perkara,
                            findingCount: 0,
                            deliveryMode: 'reaction'
                        };
                    }
                    const cleanMsg = `✅ *${inspection.nomor_perkara}* sudah lengkap di SIPP!`;
                    const res = await sendTextReply(cleanMsg);
                    void react('🎉');
                    void this.scheduleDebouncedAllClear(now);
                    return {
                        replied: true,
                        command: 'ok',
                        found: true,
                        isDirect: effectiveIsDirect,
                        nomor_perkara: inspection.nomor_perkara,
                        findingCount: 0,
                        deliveryMode: 'text',
                        messageId: res.messageId
                    };
                }
                const res = await this._deliverReply({
                    targetJid: effectiveTargetJid,
                    isDirect: effectiveIsDirect,
                    alert: inspection,
                    quoted: rawMessage
                });
                await react('✅');
                return {
                    replied: true,
                    command: 'ok',
                    found: true,
                    isDirect: isDirectChat,
                    nomor_perkara: inspection.nomor_perkara,
                    findingCount: inspection.findingCount,
                    deliveryMode: res.deliveryMode,
                    messageId: res.messageId
                };
            }

            if (isBareSudahAlias) {
                const contacts = this.listContacts();
                const matchedContacts = senderPhone
                    ? contacts.filter(c => c.active && normalizePhone(c.phone) === senderPhone)
                    : [];
                if (matchedContacts.length === 0) {
                    const senderTag = senderPhone && !isDirectChat ? `@${senderPhone} ` : '';
                    const mentions = senderPhone && !isDirectChat ? [toWhatsAppJid(senderPhone)].filter(Boolean) : [];
                    const replyText = `${senderTag}Nomor WA Anda belum terdaftar di *Kontak Pegawai* Si Cepu. Minta Admin mendaftarkan nomor Anda terlebih dahulu.`;
                    const res = await sendTextReply(replyText, mentions);
                    await react('❌');
                    return { replied: true, command: 'sudah_saya', matched: false, messageId: res.messageId };
                }
                try {
                    await this.runCheck({ dates: [today], trigger: 'command', force: true, now });
                } catch (err) {
                    this.logger.error('[SiCepu-Bot] Refresh SIPP saat sudah_saya gagal:', err.message);
                }
                const freshConfig = this.getConfig();
                const evalData = this._evaluateDateSnapshot(today, freshConfig, contacts, now);
                const auditEval = this._evaluateAuditSnapshot(freshConfig, contacts, now);
                const effectiveFormat = this._resolveWaFormat(freshConfig);
                const personalAlert = formatPersonalWhatsAppAlert({
                    contactsMatched: matchedContacts,
                    senderPhone,
                    today,
                    evaluatedHearings: evalData.hearings,
                    auditEval,
                    format: effectiveFormat === 'detailed' ? 'detailed' : 'compact',
                    dashboardUrl: freshConfig.dashboard_url || ''
                });
                if (personalAlert.findingCount === 0) {
                    if (freshConfig.quiet_verify_reaction) {
                        await react('✅');
                        void this.scheduleDebouncedAllClear(now);
                        return { replied: true, command: 'sudah_saya', reactionOnly: true, matched: true, findingCount: 0, deliveryMode: 'reaction' };
                    }
                    const cleanMsg = `✅ Semua perkara tanggungan *${personalAlert.staffName}* sudah lengkap di SIPP!`;
                    const res = await sendTextReply(cleanMsg);
                    void react('🎉');
                    void this.scheduleDebouncedAllClear(now);
                    return { replied: true, command: 'sudah_saya', matched: true, findingCount: 0, deliveryMode: 'text', messageId: res.messageId };
                }
                const personalCardPayload = this._buildPersonalCardPayload({ personalAlert, today, config: freshConfig, now });
                const personalCaption = buildImageAlertCaption({
                    headerTitle: '📌 *SI CEPU · CEK PERSONAL*',
                    targetDate: today,
                    slotLabel: 'Verifikasi Tanggungan',
                    sippCheckedAt: personalCardPayload.sippCheckedAt,
                    findingCount: personalAlert.findingCount,
                    caseCount: personalAlert.caseCount,
                    mentions: isDirectChat ? [] : personalAlert.mentions,
                    dashboardUrl: freshConfig.dashboard_url || '',
                    isPersonal: true,
                    staffName: personalAlert.staffName
                });
                const res = await this._deliverReply({
                    targetJid,
                    isDirect: isDirectChat,
                    alert: {
                        ...personalAlert,
                        format: effectiveFormat,
                        caption: personalCaption,
                        cardPayload: personalCardPayload
                    },
                    quoted: rawMessage
                });
                await react('✅');
                return { replied: true, command: 'sudah_saya', matched: true, isDirect: isDirectChat, findingCount: personalAlert.findingCount, deliveryMode: res.deliveryMode, messageId: res.messageId };
            }

            if (sub === 'saya' || (isDirectChat && !rawArg)) {
                const contacts = this.listContacts();
                const matchedContacts = senderPhone
                    ? contacts.filter(c => c.active && normalizePhone(c.phone) === senderPhone)
                    : [];

                if (matchedContacts.length === 0) {
                    const senderTag = senderPhone && !isDirectChat ? `@${senderPhone} ` : '';
                    const mentions = senderPhone && !isDirectChat ? [toWhatsAppJid(senderPhone)].filter(Boolean) : [];
                    const replyText = `${senderTag}Nomor WA Anda belum terdaftar di *Pengaturan WA → Kontak Pegawai* Si Cepu. Silakan minta Admin mendaftarkan nomor Anda agar \`!cepu saya\` dapat menampilkan perkara Anda.`;
                    const res = await sendTextReply(replyText, mentions);
                    await react('✅');
                    return { replied: true, command: 'saya', matched: false, messageId: res.messageId };
                }

                try {
                    await this.runCheck({ dates: [today], trigger: 'command', now });
                } catch (err) {
                    this.logger.error('[SiCepu-Bot] Refresh SIPP saat !cepu saya gagal:', err.message);
                }

                const freshConfig = this.getConfig();
                const evalData = this._evaluateDateSnapshot(today, freshConfig, contacts, now);
                const auditEval = this._evaluateAuditSnapshot(freshConfig, contacts, now);
                const effectiveFormat = this._resolveWaFormat(freshConfig);
                const personalAlert = formatPersonalWhatsAppAlert({
                    contactsMatched: matchedContacts,
                    senderPhone,
                    today,
                    evaluatedHearings: evalData.hearings,
                    auditEval,
                    format: effectiveFormat === 'detailed' ? 'detailed' : 'compact',
                    dashboardUrl: freshConfig.dashboard_url || ''
                });
                const personalCardPayload = this._buildPersonalCardPayload({ personalAlert, today, config: freshConfig, now });
                const personalCaption = buildImageAlertCaption({
                    headerTitle: '📌 *SI CEPU · CEK PERSONAL*',
                    targetDate: today,
                    slotLabel: 'Tanggungan Petugas',
                    sippCheckedAt: personalCardPayload.sippCheckedAt,
                    findingCount: personalAlert.findingCount,
                    caseCount: personalAlert.caseCount,
                    mentions: isDirectChat ? [] : personalAlert.mentions,
                    dashboardUrl: freshConfig.dashboard_url || '',
                    isPersonal: true,
                    staffName: personalAlert.staffName
                });

                const res = await this._deliverReply({
                    targetJid,
                    isDirect: isDirectChat,
                    alert: {
                        ...personalAlert,
                        format: effectiveFormat,
                        caption: personalCaption,
                        cardPayload: personalCardPayload
                    },
                    quoted: rawMessage
                });
                const log = this._insertLog({
                    targetDate: today,
                    slotId: 'command',
                    slotLabel: isDirectChat ? `DM Personal (${match[0]})` : `Bot Personal (${match[0]})`,
                    triggerType: 'command',
                    groupJid: targetJid,
                    groupName: isDirectChat ? 'DM Pribadi' : config.group_name,
                    status: 'sent',
                    findingCount: personalAlert.findingCount,
                    caseCount: personalAlert.caseCount,
                    mentions: isDirectChat ? [] : personalAlert.mentions,
                    messageText: res.messageText
                });
                await react('✅');
                return { replied: true, command: 'saya', matched: true, isDirect: isDirectChat, deliveryMode: res.deliveryMode, messageId: res.messageId, log };
            }

            if (rawArg && (/^\d/.test(rawArg) || rawArg.includes('/'))) {
                try {
                    await this.runCheck({ dates: [today], trigger: 'command', now });
                } catch (err) {
                    this.logger.warn('[SiCepu-Bot] Cek perkara memakai cache terakhir:', err.message);
                }
                const freshConfig = this.getConfig();
                const contacts = this.listContacts();
                const prev = previousWorkday(today, this._isHolidayFn(freshConfig));
                const evalData = this._evaluateDateSnapshot(today, freshConfig, contacts, now);
                const prevEvalData = this._evaluateDateSnapshot(prev, freshConfig, contacts, now);
                const auditEval = this._evaluateAuditSnapshot(freshConfig, contacts, now);
                const matches = this._findMatchingCases(rawArg, { evalData, prevEvalData, auditEval });
                if (matches.length > 1 && matches[0].nomor_perkara.toLowerCase() !== rawArg.toLowerCase()) {
                    const picked = matches.slice(0, 6).map(m => m.nomor_perkara);
                    this.pendingDisambiguations.set(senderKey, {
                        command: 'case_lookup',
                        matches: picked,
                        expiresAt: nowMs + 3 * 60000
                    });
                    const list = picked.map((nr, i) => `${i + 1}. \`${nr}\``).join('\n');
                    const disambigMsg = `Ditemukan *${matches.length} perkara* cocok dengan "${rawArg}":\n${list}\n_Balas angka (mis. *1*) dalam 3 menit untuk memilih._`;
                    const res = await sendTextReply(disambigMsg);
                    await react('✅');
                    return { replied: true, command: 'case_lookup', ambiguous: true, matches: picked, messageId: res.messageId };
                }
                const inspection = this._buildSingleCaseInspection({
                    caseQuery: rawArg,
                    config: freshConfig,
                    contacts,
                    now,
                    isVerify: false
                });
                if (!inspection.found) {
                    const notFoundMsg = `Perkara *"${rawArg}"* tidak ditemukan pada jadwal sidang maupun data audit Si Cepu saat ini.`;
                    const res = await sendTextReply(notFoundMsg);
                    await react('❌');
                    return { replied: true, command: 'case_lookup', found: false, messageId: res.messageId };
                }
                const res = await this._deliverReply({
                    targetJid,
                    isDirect: isDirectChat,
                    alert: inspection,
                    quoted: rawMessage
                });
                await react('✅');
                return {
                    replied: true,
                    command: 'case_lookup',
                    found: true,
                    isDirect: isDirectChat,
                    nomor_perkara: inspection.nomor_perkara,
                    findingCount: inspection.findingCount,
                    deliveryMode: res.deliveryMode,
                    messageId: res.messageId
                };
            }

            const scopeMap = {
                '': 'sidang_and_bht',
                cek: 'sidang_and_bht',
                sidang: 'today',
                jadwal: 'morning_schedule',
                bht: 'bht_morning',
                inzage: 'inzage',
                tahanan: 'bht_morning',
                upaya: 'bht_morning',
                sore: 'sidang_and_bht',
                'h-1': 'prev_workday',
                audit: 'audit_all',
                rekap: 'weekly_recap',
                kritis: 'critical_only',
                besok: 'tomorrow',
                bas: 'bas_only',
                putusan: 'putusan_only'
            };
            if (!(sub in scopeMap)) {
                const contacts = this.listContacts();
                const mentionPhones = Array.from(
                    new Set(
                        (Array.isArray(mentionedJids) ? mentionedJids : [])
                            .map(resolveAnyPhone)
                            .filter(Boolean)
                    )
                );
                let staffMatches = [];
                if (mentionPhones.length > 0) {
                    const phoneSet = new Set(mentionPhones);
                    staffMatches = contacts.filter(c => c.active && c.phone && phoneSet.has(normalizePhone(c.phone)));
                }
                if (staffMatches.length === 0 && rawArg.length >= 3) {
                    const needle = rawArg.replace(/^@/, '').toLowerCase();
                    staffMatches = contacts.filter(c => c.active && String(c.sipp_name || '').toLowerCase().includes(needle));
                }
                if (staffMatches.length > 0) {
                    try {
                        await this.runCheck({ dates: [today], trigger: 'command', now });
                    } catch (err) {
                        this.logger.warn('[SiCepu-Bot] Cek staf memakai cache terakhir:', err.message);
                    }
                    const freshConfig = this.getConfig();
                    const evalData = this._evaluateDateSnapshot(today, freshConfig, contacts, now);
                    const auditEval = this._evaluateAuditSnapshot(freshConfig, contacts, now);
                    const effectiveFormat = this._resolveWaFormat(freshConfig);
                    const lookupPhone = normalizePhone(staffMatches[0].phone) || '';
                    const personalAlert = formatPersonalWhatsAppAlert({
                        contactsMatched: staffMatches,
                        senderPhone: lookupPhone,
                        today,
                        evaluatedHearings: evalData.hearings,
                        auditEval,
                        format: effectiveFormat === 'detailed' ? 'detailed' : 'compact',
                        dashboardUrl: freshConfig.dashboard_url || ''
                    });
                    const personalCardPayload = this._buildPersonalCardPayload({ personalAlert, today, config: freshConfig, now });
                    const personalCaption = buildImageAlertCaption({
                        headerTitle: '📌 *SI CEPU · CEK PETUGAS*',
                        targetDate: today,
                        slotLabel: 'Tanggungan Petugas',
                        sippCheckedAt: personalCardPayload.sippCheckedAt,
                        findingCount: personalAlert.findingCount,
                        caseCount: personalAlert.caseCount,
                        mentions: isDirectChat ? [] : personalAlert.mentions,
                        dashboardUrl: freshConfig.dashboard_url || '',
                        isPersonal: true,
                        staffName: personalAlert.staffName
                    });
                    const res = await this._deliverReply({
                        targetJid,
                        isDirect: isDirectChat,
                        alert: {
                            ...personalAlert,
                            format: effectiveFormat,
                            caption: personalCaption,
                            cardPayload: personalCardPayload
                        },
                        quoted: rawMessage
                    });
                    await react('✅');
                    return {
                        replied: true,
                        command: 'staff_lookup',
                        matched: true,
                        staffName: personalAlert.staffName,
                        findingCount: personalAlert.findingCount,
                        deliveryMode: res.deliveryMode,
                        messageId: res.messageId
                    };
                }
                const unknownMsg = 'Ketik `!cepu` (hari ini), `!cepu saya`, atau reply gambar dengan `sudah <no>`.';
                const res = await sendTextReply(unknownMsg);
                await react('❌');
                return { replied: true, command: 'unknown', messageId: res.messageId };
            }

            const scope = scopeMap[sub];
            const focusSection = sub === 'tahanan' ? 'detention' : sub === 'upaya' ? 'appeals' : null;
            const resolved = this.resolveTargetDate({ scope }, now);
            try {
                const checkDates = scope === 'tomorrow' ? [today, resolved.targetDate] : [resolved.targetDate];
                await this.runCheck({ dates: checkDates, trigger: 'command', now });
            } catch (err) {
                this.logger.error('[SiCepu-Bot] Refresh SIPP saat perintah gagal:', err.message);
            }

            const contacts = this.listContacts();
            const alert = this._buildAlertForScope({
                resolved: { ...resolved, slotLabel: isDirectChat ? `Permintaan DM (${match[0]})` : `Permintaan Grup (${match[0]})` },
                config: this.getConfig(),
                contacts,
                now,
                focusSection,
                bypassDeadlineFilter: sub !== '' && sub !== 'cek'
            });

            const res = await this._deliverReply({
                targetJid,
                isDirect: isDirectChat,
                alert,
                quoted: rawMessage
            });
            const log = this._insertLog({
                targetDate: resolved.targetDate,
                slotId: 'command',
                slotLabel: isDirectChat ? `DM 2-Arah (${match[0]})` : `Bot 2-Arah (${match[0]})`,
                triggerType: 'command',
                groupJid: targetJid,
                groupName: isDirectChat ? 'DM Pribadi' : config.group_name,
                status: 'sent',
                findingCount: alert.findingCount,
                caseCount: alert.caseCount,
                mentions: isDirectChat ? [] : alert.mentions,
                messageText: res.messageText
            });
            await react('✅');
            return { replied: true, command: sub || 'today', isDirect: isDirectChat, deliveryMode: res.deliveryMode, messageId: res.messageId, log };
        } catch (err) {
            void react('❌');
            throw err;
        } finally {
            void typing(false);
        }
    }

    getStats(now = new Date()) {
        const today = todayJakarta(now);
        const monthPrefix = `${today.slice(0, 7)}%`;
        const config = this.getConfig();
        const contacts = this.listContacts();
        const auditEval = this._evaluateAuditSnapshot(config, contacts, now);

        const auditRawRow = this.db.prepare('SELECT payload_json FROM sicepu_audit_snapshots WHERE id = 1').get();
        let rawAudit = { groups: {} };
        if (auditRawRow?.payload_json) {
            try {
                rawAudit = JSON.parse(auditRawRow.payload_json);
            } catch {
                rawAudit = { groups: {} };
            }
        }
        const staffCompliance = computeStaffComplianceStats(rawAudit, auditEval, contacts);

        const dailyTrend = this.db
            .prepare('SELECT * FROM sicepu_daily_stats ORDER BY stat_date DESC LIMIT 14')
            .all()
            .reverse();

        const logsMonth = this.db
            .prepare(
                `SELECT status, trigger_type, COUNT(*) AS cnt
                 FROM sicepu_alert_logs
                 WHERE target_date LIKE ?
                 GROUP BY status, trigger_type`
            )
            .all(monthPrefix);

        const deliverySummary = { sentAlarms: 0, allClearCount: 0, commandReplies: 0, failedCount: 0 };
        for (const r of logsMonth) {
            if (r.status === 'failed') deliverySummary.failedCount += r.cnt;
            else if (r.status === 'sent' && r.trigger_type === 'all_clear') deliverySummary.allClearCount += r.cnt;
            else if (r.status === 'sent' && r.trigger_type === 'command') deliverySummary.commandReplies += r.cnt;
            else if (r.status === 'sent') deliverySummary.sentAlarms += r.cnt;
        }

        return {
            month: today.slice(0, 7),
            dailyTrend,
            staffCompliance,
            deliverySummary
        };
    }
}

module.exports = SiCepuService;
