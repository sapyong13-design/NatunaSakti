const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { isHoliday } = require('../lib/holidays');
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
    evaluateComprehensiveAudit,
    formatComprehensiveWhatsAppAlert,
    formatBhtMorningWhatsAppAlert,
    formatPersonalWhatsAppAlert,
    computeStaffComplianceStats
} = require('../lib/sicepuAudit');
const {
    buildImageAlertCaption,
    compactHearingFindingsForCard,
    getRendererStatus,
    renderSiCepuCardPng,
    renderSiCepuCardPages
} = require('../lib/sicepuCardRenderer');

const VALID_WA_FORMATS = new Set(['image', 'compact', 'detailed']);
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

function mapHearingToCardRow(h) {
    const rawFindings = (h.findings || []).map(f => ({
        ruleLabel: HEARING_RULE_LABEL_MAP[f.ruleId] || f.ruleId || 'Temuan',
        severity: f.severity === 'warning' ? 'warning' : 'error',
        detail: f.message || '',
        urgent24h: Boolean(f.urgent24h)
    }));
    const findings = compactHearingFindingsForCard(rawFindings);
    const hasCrit = findings.some(f => f.severity === 'error');
    return {
        nomor_perkara: h.nomor_perkara,
        urutan: h.urutan,
        jam: h.jam_sidang_short || '',
        sampaiJam: h.sampai_jam_short || '',
        ruangan: h.ruangan || '',
        agenda: h.agenda || '',
        severity: hasCrit ? 'error' : 'warning',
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
    return {
        nomor_perkara: entry.nomor_perkara,
        highestSeverity: hasCrit ? 'critical' : 'warning',
        totalFindings: sourceFindings.length,
        findings: Array.from(grouped.values()).slice(0, 6),
        staff: extractCardStaffNames(entry.staffSummary, entry.staff)
    };
}

function mapBhtToCardRow(item) {
    return {
        nomor_perkara: item.nomor_perkara,
        putusDate: item.tanggal_putusan || '',
        stage: item.stage,
        daysUntilBht: item.daysUntilBht,
        ruleLabel: item.ruleLabel || '',
        dueDate: item.bhtDueDate || '',
        tasks: Array.isArray(item.tasks) ? item.tasks : [],
        staff: extractCardStaffNames(item.staffSummary, item.staff)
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
        audit: date => defaultExecSipp(['--sicepu-audit', date]),
        full: dates => defaultExecSipp(['--sicepu-full', ...dates]),
        staff: () => defaultExecSipp(['--sicepu-staff'])
    };
}

function isValidIsoDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

class SiCepuService {
    constructor({ db, whatsappService, sippReader = null, getLastSyncAt = null, imageRenderer = renderSiCepuCardPng, logger = console } = {}) {
        if (!db) throw new Error('db wajib diisi untuk SiCepuService');
        this.db = db;
        this.whatsappService = whatsappService || null;
        this.sippReader = sippReader || createDefaultReader();
        this.getLastSyncAt = getLastSyncAt || (() => null);
        this.imageRenderer = imageRenderer;
        this.logger = logger;
        this.checkInFlight = null;
        this.checkInFlightDates = new Set();
        this.queuedCheckDates = new Set();
        this.lastPrunedDay = null;
        this.commandCooldowns = new Map();
        this.consecutiveSippFailures = 0;
        this.lastAdminAlertAt = new Map();
        this.dmSentDailyKeys = new Set();
        this._ensureSchema();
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
    }

    listSnoozes(date = null) {
        const target = isValidIsoDate(date) ? date : todayJakarta(new Date());
        return this.db
            .prepare('SELECT id, snooze_date, nomor_perkara, normalized_case, reason, created_by, created_at FROM sicepu_snoozes WHERE snooze_date = ? ORDER BY id DESC')
            .all(target);
    }

    addSnooze({ nomorPerkara, reason, createdBy = null, date = null } = {}) {
        const cleanCase = String(nomorPerkara || '').trim();
        if (!cleanCase) throw new Error('Nomor perkara untuk snooze wajib diisi.');
        const cleanReason = String(reason || '').trim().slice(0, 200);
        if (cleanReason.length < 3) throw new Error('Alasan tunda (snooze) minimal 3 karakter.');
        const snoozeDate = isValidIsoDate(date) ? date : todayJakarta(new Date());
        const norm = normalizeCaseKey(cleanCase);
        const nowIso = new Date().toISOString();
        this.db.prepare('DELETE FROM sicepu_snoozes WHERE snooze_date = ? AND normalized_case = ?').run(snoozeDate, norm);
        const info = this.db
            .prepare(
                `INSERT INTO sicepu_snoozes (snooze_date, nomor_perkara, normalized_case, reason, created_by, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(snoozeDate, cleanCase, norm, cleanReason, createdBy || null, nowIso);
        return this.db.prepare('SELECT * FROM sicepu_snoozes WHERE id = ?').get(info.lastInsertRowid);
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
        return this.getAdminPinStatus();
    }

    getConfig() {
        const rows = this.db.prepare('SELECT key, value FROM sicepu_config WHERE key <> ?').all(ADMIN_PIN_KEY);
        const stored = {};
        for (const row of rows) {
            try {
                stored[row.key] = JSON.parse(row.value);
            } catch {
                stored[row.key] = row.value;
            }
        }
        return {
            ...DEFAULT_CONFIG,
            include_audit_in_alarm: false,
            ...stored,
            hearing_grace_minutes: Number.isFinite(Number(stored.hearing_grace_minutes))
                ? Math.max(0, Math.min(240, Number(stored.hearing_grace_minutes)))
                : DEFAULT_CONFIG.hearing_grace_minutes,
            dm_escalation_enabled: Boolean(stored.dm_escalation_enabled),
            admin_it_phone: String(stored.admin_it_phone || '').trim(),
            rules: { ...DEFAULT_RULES, ...(stored.rules || {}) },
            audit_rules: { ...DEFAULT_AUDIT_RULES, ...(stored.audit_rules || {}) },
            slots: Array.isArray(stored.slots) ? stored.slots : DEFAULT_SLOTS.map(s => ({ ...s })),
            tag_roles: Array.isArray(stored.tag_roles) ? stored.tag_roles : [...DEFAULT_CONFIG.tag_roles]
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
            'notify_all_clear',
            'bot_commands_enabled',
            'dm_escalation_enabled'
        ];
        for (const field of booleanFields) {
            if (patch[field] !== undefined) next[field] = Boolean(patch[field]);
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

        if (patch.wa_format !== undefined) {
            next.wa_format = VALID_WA_FORMATS.has(patch.wa_format) ? patch.wa_format : 'image';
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
                'weekly_recap'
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
        return this.getConfig();
    }

    listContacts() {
        return this.db
            .prepare('SELECT id, role, sipp_name, sipp_nip, phone, active, updated_at FROM sicepu_contacts ORDER BY role ASC, sipp_name ASC')
            .all();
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

        return this.db
            .prepare('SELECT id, role, sipp_name, sipp_nip, phone, active, updated_at FROM sicepu_contacts WHERE id = ?')
            .get(existing.id);
    }

    deleteContact(id) {
        const result = this.db.prepare('DELETE FROM sicepu_contacts WHERE id = ?').run(Number(id));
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

        const tx = this.db.transaction(() => {
            snapshotsDeleted = this.db.prepare('DELETE FROM sicepu_snapshots WHERE target_date < ?').run(cutoffSnap).changes;
            snoozesDeleted = this.db.prepare('DELETE FROM sicepu_snoozes WHERE snooze_date < ?').run(cutoffSnooze).changes;
            statsDeleted = this.db.prepare('DELETE FROM sicepu_daily_stats WHERE stat_date < ?').run(cutoffStats).changes;
            const logDateRes = this.db.prepare('DELETE FROM sicepu_alert_logs WHERE target_date < ?').run(cutoffLog).changes;
            const logCapRes = this.db
                .prepare('DELETE FROM sicepu_alert_logs WHERE id NOT IN (SELECT id FROM sicepu_alert_logs ORDER BY id DESC LIMIT 1500)')
                .run().changes;
            logsDeleted = logDateRes + logCapRes;
        });
        tx();
        this.lastPrunedDay = today;
        return { skipped: false, snapshotsDeleted, logsDeleted, snoozesDeleted, statsDeleted };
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

        return { totalRead: rows.length, inserted, updated, contacts: this.listContacts() };
    }

    async runCheck({ dates = null, trigger = 'manual', now = new Date() } = {}) {
        const today = todayJakarta(now);
        const prev = previousWorkday(today, isHoliday);
        const targetDates = Array.isArray(dates) && dates.length
            ? Array.from(new Set(dates.filter(isValidIsoDate)))
            : Array.from(new Set([today, prev]));

        if (targetDates.length === 0) {
            throw new Error('Tanggal pemeriksaan Si Cepu tidak valid.');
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
                    hearingGraceMinutes: Number(config.hearing_grace_minutes ?? 30)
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

                try {
                    this.pruneOldRecords(now);
                } catch (pruneErr) {
                    this.logger.warn('[SiCepu-Housekeeping] Gagal bersihkan log lama:', pruneErr.message);
                }

                let allClearOutcome = null;
                if (trigger === 'cron') {
                    allClearOutcome = await this.maybeSendAllClear(now);
                }

                return { trigger, checkedAt, dates: targetDates, results, auditSummary, allClearOutcome };
            } catch (error) {
                this.consecutiveSippFailures += 1;
                if (this.consecutiveSippFailures >= 3) {
                    this.notifyAdminHealth(
                        'sipp_fail',
                        `⚠️ *[Si Cepu · System Health]*\nPembacaan database SIPP gagal ${this.consecutiveSippFailures}x berturut-turut.\nError: ${error.message}\nMohon periksa koneksi VPN / MySQL SIPP.`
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

    async notifyAdminHealth(key, message, { now = new Date(), minIntervalMs = 3600000 } = {}) {
        const config = this.getConfig();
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
        try {
            const res = await this.whatsappService.sendDirectMessage(adminPhone, String(message || ''));
            return { sent: true, messageId: res?.messageId || null, phone: adminPhone };
        } catch (err) {
            this.logger.warn('[SiCepu-Health] Gagal kirim DM ke Admin IT:', err.message);
            return { sent: false, error: err.message };
        }
    }

    async handleWhatsAppConnectionEvent(event = {}) {
        if (!event || !event.type) return;
        if (event.type === 'reconnected') {
            const attempts = Number(event.attempts || 0);
            return this.notifyAdminHealth(
                'wa_reconnect',
                `ℹ️ *[Si Cepu · WhatsApp Pulih]*\nKoneksi WhatsApp tersambung kembali${attempts > 0 ? ` setelah ${attempts}x percobaan ulang` : ''}. Bot Si Cepu kembali aktif memantau.`
            );
        }
        if (event.type === 'logged_out') {
            this.logger.warn('[SiCepu-WA] Sesi WhatsApp ter-logout; scan QR ulang diperlukan di NatunaSakti.');
        }
    }

    async checkSyncMonitorHealth({ syncReportsDir = null, fetchMisStatus = null, now = new Date(), forceCheck = false } = {}) {
        const today = todayJakarta(now);
        const hhmm = currentTimeJakarta(now);
        if (!forceCheck && (!isWorkday(today, isHoliday) || hhmm < '07:30' || hhmm > '08:30')) {
            return { skipped: true, reason: 'outside_window' };
        }
        const config = this.getConfig();
        if (!normalizePhone(config.admin_it_phone)) {
            return { skipped: true, reason: 'no_admin_phone' };
        }

        const issues = [];
        if (syncReportsDir && require('node:fs').existsSync(syncReportsDir)) {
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
                    issues.push(`MIS lokal tidak terjangkau (${mis.error || 'timeout'}).`);
                } else if (mis?.summary && (mis.summary.behind > 0 || mis.summary.excess > 0)) {
                    const behindNames = (mis.tables || []).filter(t => t.state === 'behind').slice(0, 5).map(t => `${t.tabel}(+${t.diff})`);
                    const excessNames = (mis.tables || []).filter(t => t.state === 'excess').slice(0, 5).map(t => `${t.tabel}(${t.diff})`);
                    if (behindNames.length > 0) issues.push(`MIS tertinggal (${mis.summary.behind}): ${behindNames.join(', ')}.`);
                    if (excessNames.length > 0) issues.push(`MIS Badilum > Lokal (${mis.summary.excess}, butuh Reset PIN): ${excessNames.join(', ')}.`);
                }
            } catch (err) {
                this.logger.warn('[SiCepu-SyncHealth] Gagal cek status MIS:', err.message);
            }
        }

        if (issues.length === 0) return { ok: true, issues: [] };
        const msg = [
            `⚠️ *[Si Cepu · Status Sinkron Pagi]*`,
            ...issues.map(line => `• ${line}`),
            `Silakan cek menu Monitoring Sinkron di NatunaSakti.`
        ].join('\n');
        const notified = await this.notifyAdminHealth('sync_nightly_health', msg, { now, minIntervalMs: 12 * 3600000 });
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
        return this.notifyAdminHealth('mis_reset_done', lines.join('\n'), { now, minIntervalMs: 60000 });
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
        const row = this.db
            .prepare('SELECT target_date, checked_at, payload_json, error FROM sicepu_audit_snapshots WHERE id = 1')
            .get();
        if (!row) {
            const empty = evaluateComprehensiveAudit({ groups: {} }, config.audit_rules, {
                today: todayJakarta(now),
                currentTime: currentTimeJakarta(now)
            });
            return { hasSnapshot: false, checkedAt: null, error: null, ...empty };
        }
        let raw = { groups: {} };
        try {
            raw = JSON.parse(row.payload_json || '{"groups":{}}');
        } catch {
            raw = { groups: {} };
        }
        const evaluated = evaluateComprehensiveAudit(raw, config.audit_rules, {
            today: todayJakarta(now),
            currentTime: currentTimeJakarta(now)
        });
        const caseMap = this._lookupLocalCaseIds([
            ...evaluated.byCase.map(c => c.nomor_perkara),
            ...(evaluated.bhtReminders || []).map(r => r.nomor_perkara),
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
        const bhtUpcoming = enrichList(evaluated.bhtUpcoming);
        const inzageReminders = enrichList(evaluated.inzageReminders);
        const inzageMonitoring = enrichList(evaluated.inzageMonitoring);
        const detentionReminders = enrichList(evaluated.detentionReminders);
        const minutasiReminders = enrichList(evaluated.minutasiReminders);
        const appealReminders = enrichList(evaluated.appealReminders);
        return {
            hasSnapshot: true,
            targetDate: row.target_date,
            checkedAt: row.checked_at,
            error: row.error || null,
            ...evaluated,
            items,
            byCase,
            byRule,
            bhtReminders,
            bhtUpcoming,
            inzageReminders,
            inzageMonitoring,
            detentionReminders,
            minutasiReminders,
            appealReminders
        };
    }

    _evaluateDateSnapshot(targetDate, config, contacts, now = new Date()) {
        const row = this.db
            .prepare('SELECT target_date, checked_at, payload_json, error FROM sicepu_snapshots WHERE target_date = ?')
            .get(targetDate);

        if (!row) {
            return {
                targetDate,
                checkedAt: null,
                error: null,
                hasSnapshot: false,
                hearings: [],
                summary: evaluateHearingsSnapshot([], config.rules, {
                    today: todayJakarta(now),
                    currentTime: currentTimeJakarta(now),
                    onlyAfterHearingTime: config.only_after_hearing_time,
                    hearingGraceMinutes: Number(config.hearing_grace_minutes ?? 30)
                }).summary
            };
        }

        let payload = { hearings: [] };
        try {
            payload = JSON.parse(row.payload_json || '{"hearings":[]}');
        } catch {
            payload = { hearings: [] };
        }
        const rawHearings = Array.isArray(payload.hearings) ? payload.hearings : [];
        const evaluated = evaluateHearingsSnapshot(rawHearings, config.rules, {
            today: todayJakarta(now),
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

        return {
            targetDate,
            checkedAt: row.checked_at,
            error: row.error || null,
            hasSnapshot: true,
            hearings: enriched,
            summary: evaluated.summary
        };
    }

    getOverview(targetDate = null, now = new Date()) {
        const today = todayJakarta(now);
        const prev = previousWorkday(today, isHoliday);
        const selectedDate = isValidIsoDate(targetDate) ? targetDate : today;
        const config = this.getConfig();
        const contacts = this.listContacts();

        const snapshot = this._evaluateDateSnapshot(selectedDate, config, contacts, now);
        const todayEval = selectedDate === today ? snapshot : this._evaluateDateSnapshot(today, config, contacts, now);
        const prevEval = selectedDate === prev ? snapshot : this._evaluateDateSnapshot(prev, config, contacts, now);
        const audit = this._evaluateAuditSnapshot(config, contacts, now);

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
        const waStatus = this.whatsappService
            ? this.whatsappService.getStatus()
            : { status: 'idle', connected: false, hasSession: false, qrDataUrl: null, me: null, lastError: null };

        return {
            selectedDate,
            today,
            prevWorkday: prev,
            isTodayWorkday: isWorkday(today, isHoliday),
            currentTimeWib: currentTimeJakarta(now),
            snapshot,
            audit,
            auditCategories: AUDIT_CATEGORIES,
            auditRuleMeta: AUDIT_RULE_META,
            staffCompliance,
            adminPinStatus: this.getAdminPinStatus(),
            datesSummary: {
                today: {
                    targetDate: today,
                    hasSnapshot: todayEval.hasSnapshot,
                    checkedAt: todayEval.checkedAt,
                    ...todayEval.summary
                },
                prevWorkday: {
                    targetDate: prev,
                    hasSnapshot: prevEval.hasSnapshot,
                    checkedAt: prevEval.checkedAt,
                    ...prevEval.summary
                }
            },
            config,
            ruleMeta: RULE_META,
            waStatus,
            rendererStatus: getRendererStatus(),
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

        return {
            today,
            todayFindingsCases: todayEval.summary?.caseWithFindings || 0,
            todayFindingCount: todayEval.summary?.findingCount || 0,
            checkedAt: todayEval.checkedAt || null,
            waConnected: Boolean(waStatus.connected),
            waStatus: waStatus.status || 'idle',
            waAlert: Boolean(
                waStatus.sessionConflict ||
                waStatus.status === 'error' ||
                (waStatus.hasSession && !waStatus.connected && waStatus.status === 'disconnected')
            ),
            autoSendEnabled: Boolean(config.auto_send_enabled)
        };
    }

    _buildSafetyNotice(now = new Date(), config = null) {
        const cfg = config || this.getConfig();
        const today = todayJakarta(now);
        const hhmm = currentTimeJakarta(now);
        if (!isWorkday(today, isHoliday)) {
            return {
                isWarning: true,
                code: 'non_workday',
                label: 'Hari Ini Libur / Akhir Pekan',
                reason: `Tanggal ${formatShortIndoDate(today)} bukan hari kerja PN. Pengiriman otomatis dijeda, pastikan dulu sebelum kirim manual.`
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
        const prev = previousWorkday(today, isHoliday);
        const config = this.getConfig();
        const slot = slotId ? config.slots.find(s => s.id === slotId) : null;
        const slotTime = slot?.time || currentTimeJakarta(now);
        const effectiveScope = scope || slot?.scope || (isValidIsoDate(targetDate) && targetDate === prev ? 'prev_workday' : 'today');
        if (effectiveScope === 'morning_schedule') {
            return { targetDate: isValidIsoDate(targetDate) ? targetDate : today, slotLabel: slot?.label || 'Jadwal Sidang Pagi Ini', scope: 'morning_schedule', slotTime };
        }
        if (effectiveScope === 'weekly_recap') {
            return { targetDate: today, slotLabel: slot?.label || 'Rekap Kepatuhan Mingguan', scope: 'weekly_recap', slotTime };
        }
        if (effectiveScope === 'sidang_and_bht') {
            return { targetDate: today, slotLabel: slot?.label || 'Cek Sidang Ditunda & BHT Sore', scope: 'sidang_and_bht', slotTime };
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

    _extractPayloadSnapshotMeta(cardPayload = {}) {
        const cases = new Set();
        const sigs = [];
        for (const sec of cardPayload?.sections || []) {
            if (!sec || !Array.isArray(sec.rows)) continue;
            if (['bht_upcoming', 'inzage_monitoring', 'weekly_recap', 'case_detail'].includes(sec.kind)) continue;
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
            if (inzMonRows.length > 0) sections.push({ kind: 'inzage_monitoring', title: 'Sedang Masa / Sudah Inzage', rows: inzMonRows });
            if (minRows.length > 0) sections.push({ kind: 'minutasi', title: 'Pengingat Minutasi (H-2 / H-1 / Lewat)', rows: minRows });
            if (appRows.length > 0) sections.push({ kind: 'appeals', title: 'Upaya Hukum (Banding / Kasasi / PK)', rows: appRows });
            if (delRows.length > 0) sections.push({ kind: 'delegations', title: 'Delegasi Masuk & Eksekusi', rows: delRows });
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
            if (!focusSection) {
                const upRows = (auditEval?.bhtUpcoming || []).map(mapBhtUpcomingToCardRow);
                if (upRows.length > 0) {
                    sections.push({ kind: 'bht_upcoming', title: 'Belum Waktunya BHT', rows: upRows });
                }
            }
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
            const inzMonRows = (auditEval?.inzageMonitoring || []).map(mapInzageMonitoringToCardRow);
            if (inzMonRows.length > 0) {
                sections.push({ kind: 'inzage_monitoring', title: 'Sedang Masa / Sudah Inzage', rows: inzMonRows });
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
            const upRows = (auditEval?.bhtUpcoming || []).map(mapBhtUpcomingToCardRow);
            if (upRows.length > 0) {
                sections.push({ kind: 'bht_upcoming', title: 'Belum Waktunya BHT', rows: upRows });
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
        } else {
            const hRows = actionableHearings.map(mapHearingToCardRow);
            if (hRows.length > 0) {
                const label = scope === 'prev_workday' ? 'Sidang H-1 Kerja' : 'Sidang Tanggal Dipilih';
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
        const resolvedSinceMorning = isFollowUp
            ? this._computeResolvedSinceMorning({ targetDate: resolved.targetDate, activeCases })
            : [];

        const cardPayload = {
            title: plainTitle,
            subtitle: `${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
            findingCount: alert.findingCount,
            caseCount: alert.caseCount,
            checkedAt: checkedWib,
            thirdKpiLabel: 'Diperiksa',
            thirdKpiValue: checkedWib,
            dashboardUrl,
            isFollowUp,
            progressNote: progressNote || '',
            resolvedSinceMorning,
            snoozedItems,
            sections
        };

        const captionMeta = {
            headerTitle,
            targetDate: resolved.targetDate,
            slotLabel: resolved.slotLabel,
            scope: resolved.scope,
            progressNote: progressNote || '',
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

    _buildAlertForScope({ resolved, config, contacts, now, formatOverride = null, focusSection = null }) {
        const groupBy = config.wa_group_by === 'case' ? 'case' : 'staff';
        const effectiveFormat = this._resolveWaFormat(config, formatOverride);
        const waFormat = effectiveFormat === 'detailed' ? 'detailed' : 'compact';
        const isCompact = waFormat !== 'detailed';
        const dashboardUrl = config.dashboard_url || '';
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
            const lines = [
                headerTitle,
                `📅 ${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                `📊 Rata-rata kepatuhan PP: *${avgRate}%* (${ranking.length} petugas · ${auditEval.summary.actionableFindings} temuan aktif)`,
                ''
            ];
            ranking.slice(0, 8).forEach((s, idx) => {
                lines.push(`${idx + 1}. *${s.name}* — ${s.complianceRate}% (${s.cleanCases}/${s.totalCases} bersih)`);
            });
            const checkedWib = `${currentTimeJakarta(now)} WIB`;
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
                sections: [{ kind: 'weekly_recap', title: 'Peringkat Kepatuhan Petugas & Tren Temuan', rows: [{ ranking, topRules }] }]
            };
            const captionMeta = {
                headerTitle,
                targetDate: resolved.targetDate,
                slotLabel: resolved.slotLabel,
                scope: 'weekly_recap',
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
            const { auditEval, snoozedItems } = this._filterSnoozedData({ auditEval: rawAuditEval, snoozedMap });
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
                ...combinedAlert,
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

    async _renderAlertPages(alert) {
        if (this.imageRenderer === renderSiCepuCardPng) {
            const { pages } = await renderSiCepuCardPages(alert.cardPayload);
            return pages;
        }
        const rendered = await this.imageRenderer(alert.cardPayload);
        if (Array.isArray(rendered?.pages)) return rendered.pages;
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

    async _deliverGroupAlert({ groupJid, alert, quoted = null }) {
        const deliverOpts = quoted ? { quoted } : {};
        if (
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
                    const pageCaption =
                        i === 0
                            ? firstCaption
                            : `📄 Lanjutan (Hal ${p.pageNumber || i + 1}/${pages.length}) · ${alert.cardPayload?.title || 'Si Cepu'}`;
                    const pageMentions = i === 0 ? (alert.mentions || []) : [];
                    const res = await this.whatsappService.sendGroupImage(
                        groupJid,
                        p.buffer,
                        pageCaption,
                        pageMentions,
                        i === 0 ? deliverOpts : {}
                    );
                    if (i === 0) {
                        firstMessageId = res.messageId;
                        firstRawMessage = res.rawMessage || null;
                    }
                }
                return {
                    messageId: firstMessageId,
                    rawMessage: firstRawMessage,
                    deliveryMode: 'image',
                    pageCount: pages.length,
                    messageText: firstCaption
                };
            } catch (err) {
                this.logger.error('[SiCepu-WA] Gagal render/kirim gambar, fallback ke teks:', err.message);
            }
        }
        const res = await this.whatsappService.sendGroupMessage(groupJid, alert.text, alert.mentions || [], deliverOpts);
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
                    const pageCaption =
                        i === 0
                            ? messageText
                            : `📄 [TES ADMIN] Lanjutan (Hal ${p.pageNumber || i + 1}/${pages.length}) · ${alert.cardPayload?.title || 'Si Cepu'}`;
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
        providerMessageId = null
    }) {
        const sentAt = new Date().toISOString();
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
            const already = this.db
                .prepare(
                    `SELECT id FROM sicepu_alert_logs
                     WHERE target_date = ? AND slot_id = ? AND trigger_type = 'scheduled' AND status = 'sent'
                     LIMIT 1`
                )
                .get(resolved.targetDate, slotId);
            if (already) {
                return { skipped: true, reason: 'already_sent', targetDate: resolved.targetDate, slotId };
            }
        }

        if (!config.group_jid) {
            throw new Error('Grup tujuan WhatsApp (SATGAS SIPP) belum dipilih di pengaturan Si Cepu.');
        }
        if (!this.whatsappService || !this.whatsappService.isConnected()) {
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
        if (alert.findingCount === 0 && !isInformationalScope && !freshConfig.send_clean_summary && triggerType === 'scheduled') {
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

        try {
            let res;
            let smartFollowUpQuoted = false;
            const prevAfternoon =
                triggerType === 'scheduled' && alert.isFollowUp && alert.findingCount > 0 && alert.fingerprint
                    ? this.db
                          .prepare(
                              `SELECT id, slot_label, fingerprint, provider_message_id FROM sicepu_alert_logs
                               WHERE target_date = ? AND group_jid = ? AND status = 'sent' AND finding_count > 0
                                 AND slot_id IN ('slot-1500-sore', 'slot-1600')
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
    }

    async _sendAfternoonDmEscalations({ resolved, config, contacts, now = new Date() }) {
        const today = resolved.targetDate || todayJakarta(now);
        const evalData = this._evaluateDateSnapshot(today, config, contacts, now);
        const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
        const snoozedMap = this._getSnoozedMap(today);
        const filtered = this._filterSnoozedData({ evalData, auditEval, snoozedMap });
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
                auditEval: filtered.auditEval,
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
                const res = await this.whatsappService.sendDirectMessage(phone, dmText);
                this.dmSentDailyKeys.add(dailyKey);
                outcomes.push({ phone, sent: true, messageId: res?.messageId || null });
            } catch (err) {
                this.logger.warn(`[SiCepu-DM] Gagal kirim eskalasi DM ke ${phone}:`, err.message);
                outcomes.push({ phone, sent: false, error: err.message });
            }
        }
        return outcomes;
    }

    async checkScheduledSlots(now = new Date()) {
        const config = this.getConfig();
        if (!config.enabled || !config.auto_send_enabled) return [];
        const today = todayJakarta(now);
        if (!isWorkday(today, isHoliday)) return [];
        const hhmm = currentTimeJakarta(now);
        const jakartaWeekday = new Date(`${today}T12:00:00Z`).getUTCDay();
        const matching = (config.slots || []).filter(slot => {
            if (!slot.enabled || slot.time !== hhmm) return false;
            if (Array.isArray(slot.days) && slot.days.length > 0) {
                return slot.days.includes(jakartaWeekday);
            }
            return true;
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
        if (!config.group_jid || !this.whatsappService?.isConnected()) return { skipped: true, reason: 'wa_not_ready' };

        const today = todayJakarta(now);
        const contacts = this.listContacts();
        const todayEval = this._evaluateDateSnapshot(today, config, contacts, now);
        if (!todayEval.hasSnapshot || todayEval.summary.activeHearingCount === 0 || todayEval.summary.findingCount > 0) {
            return { skipped: true, reason: 'not_all_clear' };
        }

        const priorAlarm = this.db
            .prepare(
                `SELECT id FROM sicepu_alert_logs
                 WHERE target_date = ? AND status = 'sent' AND finding_count > 0
                   AND slot_id NOT IN ('test', 'all_clear', 'command')
                 LIMIT 1`
            )
            .get(today);
        if (!priorAlarm) return { skipped: true, reason: 'no_prior_alarm' };

        const alreadyClear = this.db
            .prepare(
                `SELECT id FROM sicepu_alert_logs
                 WHERE target_date = ? AND slot_id = 'all_clear' AND status = 'sent'
                 LIMIT 1`
            )
            .get(today);
        if (alreadyClear) return { skipped: true, reason: 'already_sent' };

        const text = [
            `✅ *SI CEPU — Seluruh Temuan Sidang Hari Ini Tuntas*`,
            `Tanggal: ${today}`,
            `Jam: ${currentTimeJakarta(now)} WIB`,
            ``,
            `Seluruh ${todayEval.summary.activeHearingCount} perkara bersidang hari ini telah lengkap entrinya di SIPP (0 temuan). Terima kasih atas gerak cepatnya!`
        ].join('\n');

        try {
            const res = await this.whatsappService.sendGroupMessage(config.group_jid, text, []);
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
                messageText: text
            });
            return { sent: true, messageId: res.messageId, log };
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
        const prev = previousWorkday(today, isHoliday);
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
        if (bhtWaiting) {
            completedSet.add(`Belum Waktunya BHT (jatuh tempo ${bhtWaiting.bhtDueDate}, H-${bhtWaiting.daysUntilBht})`);
        }
        if (inzMonitorItem) {
            completedSet.add(`Inzage ${inzMonitorItem.appealLevel || 'Upaya Hukum'}: ${inzMonitorItem.statusText}`);
        }

        const firstWithStaff = allHearings[0] || auditCase || bhtItem || inzItem || inzMonitorItem || detItem || minItem || appItems[0] || bhtWaiting || matches[0];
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
            thirdKpiLabel: 'Diperiksa',
            thirdKpiValue: checkedWib,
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

        const headerTitle = isVerify ? '🔍 *SI CEPU · VERIFIKASI LANGSUNG*' : '🔎 *SI CEPU · CEK PERKARA*';
        const captionMeta = {
            headerTitle,
            targetDate: today,
            slotLabel: isVerify ? 'Cek Ulang SIPP' : 'Inspeksi Perkara',
            scope: 'case_detail',
            caseNumber: targetCase,
            findingCount: findings.length,
            caseCount: findings.length > 0 ? 1 : 0,
            mentions,
            dashboardUrl: config.dashboard_url || ''
        };
        let caption = buildImageAlertCaption(captionMeta);
        if (sippSyncError) {
            caption += `\n_(Catatan: membaca cache terakhir karena SIPP gagal diakses: ${sippSyncError})_`;
        }
        if (matches.length > 1) {
            caption += `\n_(Perkara mirip lainnya: ${matches.slice(1, 4).map(m => m.nomor_perkara).join(', ')})_`;
        }

        const textLines = [
            headerTitle,
            `📂 Perkara: *${targetCase}* (${formatShortIndoDate(today)})`,
            findings.length === 0
                ? `✅ *LENGKAP (0 temuan aktif).*`
                : `⚠️ Masih ada *${findings.length} poin temuan*:`,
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

    async handleIncomingCommand({ remoteJid, senderJid, senderAltJid = null, text, messageKey = null, rawMessage = null } = {}, now = new Date()) {
        const config = this.getConfig();
        if (!config.bot_commands_enabled || !config.group_jid) return { ignored: true, reason: 'disabled' };
        if (remoteJid !== config.group_jid) return { ignored: true, reason: 'wrong_chat' };

        const trimmedText = String(text || '').trim();
        const match = /^(!cepu|\/cek)(?:\s+(.+))?$/i.exec(trimmedText);
        if (!match) return { ignored: true, reason: 'not_a_command' };

        const rawArg = String(match[2] || '').trim();
        const tokens = rawArg ? rawArg.split(/\s+/) : [];
        const sub = (tokens[0] || '').toLowerCase();

        let cmdKey = sub || 'today';
        if (sub === 'me') cmdKey = 'saya';
        if (sub === 'snooze') cmdKey = 'tunda';
        if (sub === 'ping') cmdKey = 'status';
        if (sub === '?') cmdKey = 'help';
        if (sub === 'cek' && tokens.length >= 2) cmdKey = `ok:${normalizeCaseKey(tokens.slice(1).join(' '))}`;
        else if (sub === 'ok' && tokens.length >= 2) cmdKey = `ok:${normalizeCaseKey(tokens.slice(1).join(' '))}`;
        else if (sub === 'tunda' && tokens.length >= 2) cmdKey = `tunda:${normalizeCaseKey(tokens[1])}`;
        else if (rawArg && (/^\d/.test(rawArg) || rawArg.includes('/'))) cmdKey = `case:${normalizeCaseKey(rawArg)}`;

        const extractPhoneFromJid = jid => {
            if (!jid || String(jid).trim().endsWith('@lid')) return null;
            const raw = String(jid).split('@')[0].split(':')[0];
            return normalizePhone(raw);
        };
        const resolvedViaWa = typeof this.whatsappService?.resolveSenderPhone === 'function'
            ? this.whatsappService.resolveSenderPhone(senderJid, senderAltJid)
            : null;
        const senderPhone =
            (resolvedViaWa && normalizePhone(resolvedViaWa)) ||
            extractPhoneFromJid(senderAltJid) ||
            extractPhoneFromJid(senderJid);
        const senderKey = senderPhone || String(senderJid || remoteJid);

        const cooldownKey = `${senderKey}:${cmdKey}`;
        const nowMs = now.getTime();
        const lastAt = this.commandCooldowns.get(cooldownKey) || 0;
        if (nowMs - lastAt < 60000) {
            return { ignored: true, reason: 'cooldown', command: cmdKey };
        }
        this.commandCooldowns.set(cooldownKey, nowMs);

        if (!this.whatsappService?.isConnected()) return { ignored: true, reason: 'wa_offline' };

        const react = async emoji => {
            if (typeof this.whatsappService?.sendReaction === 'function' && messageKey?.id) {
                await this.whatsappService.sendReaction(remoteJid, messageKey, emoji);
            }
        };
        const quotedOpts = rawMessage ? { quoted: rawMessage } : {};
        const today = todayJakarta(now);

        await react('⏳');

        try {
            if (cmdKey === 'help') {
                const helpText = [
                    `*SI CEPU — Perintah Grup SATGAS SIPP*`,
                    `• \`!cepu\` / \`/cek\` — cek temuan sidang hari ini`,
                    `• \`!cepu jadwal\` — jadwal sidang pagi hari ini`,
                    `• \`!cepu saya\` — cek khusus perkara tanggungan Anda`,
                    `• \`!cepu bht\` — cek BHT, Inzage, Tahanan, Minutasi & Upaya Hukum`,
                    `• \`!cepu inzage\` / \`tahanan\` / \`upaya\` — fokus pengingat tertentu`,
                    `• \`!cepu sore\` — gabungan sidang, BHT, Inzage, & tenggat lain`,
                    `• \`!cepu h-1\` — cek temuan sidang hari kerja sebelumnya`,
                    `• \`!cepu audit\` — Audit Keseluruhan EIS (A–F)`,
                    `• \`!cepu rekap\` — Rekap Kepatuhan Mingguan PP`,
                    `• \`!cepu status\` — cek kesehatan bot, renderer PNG, & sinkron SIPP`,
                    `• \`!cepu <nomor>\` — inspeksi 1 perkara (mis. \`!cepu 62\`)`,
                    `• \`!cepu ok <nomor>\` — verifikasi langsung ke SIPP setelah input`,
                    `• \`!cepu tunda <nomor> <alasan>\` — tunda pengingat hari ini (snooze)`,
                    `_(Jeda per perintah per pengirim: 60 detik)_`
                ].join('\n');
                const res = await this.whatsappService.sendGroupMessage(config.group_jid, helpText, [], quotedOpts);
                await react('✅');
                return { replied: true, command: 'help', messageId: res.messageId };
            }

            if (cmdKey === 'status') {
                const uptimeSec = Math.max(0, Math.floor(process.uptime()));
                const hours = Math.floor(uptimeSec / 3600);
                const mins = Math.floor((uptimeSec % 3600) / 60);
                const waSt = this.whatsappService ? this.whatsappService.getStatus() : {};
                const rendSt = getRendererStatus();
                const auditRow = this.db
                    .prepare('SELECT checked_at, error FROM sicepu_audit_snapshots WHERE id = 1')
                    .get();
                const currentHHMM = currentTimeJakarta(now);
                const remainingSlots = (config.slots || [])
                    .filter(s => s.enabled !== false && s.time > currentHHMM)
                    .map(s => `${s.time} (${s.label})`);
                const statusLines = [
                    `🤖 *SI CEPU — Status Bot & Layanan*`,
                    `• Uptime Server: *${hours}j ${mins}m*`,
                    `• WhatsApp: *${waSt.connected ? 'Terhubung' : (waSt.status || 'Offline')}*${waSt.sessionConflict ? ' (Konflik sesi 440/401)' : ''}`,
                    `• Renderer PNG: *${rendSt.ready ? `WASM Siap (${rendSt.fontsLoaded || 0} font TTF)` : `Fallback Teks${rendSt.error ? ` — ${rendSt.error}` : ''}`}*`,
                    `• Sinkron SIPP Terakhir: *${auditRow?.checked_at || 'Belum pernah'}*${auditRow?.error ? ` (Error: ${auditRow.error})` : ''}`,
                    `• Gagal SIPP Berturut: *${this.consecutiveSippFailures}×*`,
                    `• Sisa Slot Alarm Hari Ini: ${remainingSlots.length > 0 ? remainingSlots.join(', ') : '_Tidak ada lagi hari ini_'}`
                ];
                const res = await this.whatsappService.sendGroupMessage(config.group_jid, statusLines.join('\n'), [], quotedOpts);
                await react('✅');
                return { replied: true, command: 'status', messageId: res.messageId };
            }

            if (sub === 'tunda' || sub === 'snooze') {
                const caseToken = tokens[1] || '';
                const reason = tokens.slice(2).join(' ').trim();
                if (!caseToken || reason.length < 3) {
                    const usage = 'Format kurang lengkap. Contoh: `!cepu tunda 62 Menunggu salinan tuntutan dari JPU` (alasan min. 3 karakter).';
                    const res = await this.whatsappService.sendGroupMessage(config.group_jid, usage, [], quotedOpts);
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
                    date: today
                });
                const confirmText = `⏸️ *Si Cepu · Snooze Hari Ini Tersimpan*\nPerkara: *${saved.nomor_perkara}*\nAlasan: ${saved.reason}\n_Perkara ini dilewati dari pengingat berulang hari ini (${today}) dan tercatat transparan di footer kartu._`;
                const res = await this.whatsappService.sendGroupMessage(config.group_jid, confirmText, [], quotedOpts);
                await react('✅');
                return { replied: true, command: 'tunda', snooze: saved, messageId: res.messageId };
            }

            if ((sub === 'ok' || sub === 'cek') && tokens.length >= 2) {
                const caseQuery = tokens.slice(1).join(' ').trim();
                let syncErr = null;
                try {
                    await this.runCheck({ dates: [today], trigger: 'command', now });
                } catch (err) {
                    syncErr = err.message;
                    this.logger.error('[SiCepu-Bot] Refresh SIPP saat !cepu ok gagal:', err.message);
                }
                const freshConfig = this.getConfig();
                const contacts = this.listContacts();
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
                    const res = await this.whatsappService.sendGroupMessage(config.group_jid, notFoundMsg, [], quotedOpts);
                    await react('❌');
                    return { replied: true, command: 'ok', found: false, messageId: res.messageId };
                }
                const res = await this._deliverGroupAlert({
                    groupJid: config.group_jid,
                    alert: inspection,
                    quoted: rawMessage
                });
                await react('✅');
                return {
                    replied: true,
                    command: 'ok',
                    found: true,
                    nomor_perkara: inspection.nomor_perkara,
                    findingCount: inspection.findingCount,
                    deliveryMode: res.deliveryMode,
                    messageId: res.messageId
                };
            }

            if (sub === 'saya' || sub === 'me') {
                const contacts = this.listContacts();
                const matchedContacts = senderPhone
                    ? contacts.filter(c => c.active && normalizePhone(c.phone) === senderPhone)
                    : [];

                if (matchedContacts.length === 0) {
                    const senderTag = senderPhone ? `@${senderPhone} ` : '';
                    const mentions = senderPhone ? [toWhatsAppJid(senderPhone)].filter(Boolean) : [];
                    const replyText = `${senderTag}Nomor WA Anda belum terdaftar di *Pengaturan WA → Kontak Pegawai* Si Cepu. Silakan minta Admin mendaftarkan nomor Anda agar \`!cepu saya\` dapat menampilkan perkara Anda.`;
                    const res = await this.whatsappService.sendGroupMessage(config.group_jid, replyText, mentions, quotedOpts);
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
                if ((personalAlert.myBhtWaiting || []).length > 0) {
                    personalSections.push({
                        kind: 'bht_upcoming',
                        title: 'Belum Waktunya BHT',
                        rows: personalAlert.myBhtWaiting.map(mapBhtUpcomingToCardRow)
                    });
                }
                const checkedWib = `${currentTimeJakarta(now)} WIB`;
                const personalCardPayload = {
                    title: 'SI CEPU · CEK PERSONAL',
                    subtitle: `${personalAlert.staffName || 'Petugas'} · ${formatShortIndoDate(today)}`,
                    findingCount: personalAlert.findingCount,
                    caseCount: personalAlert.caseCount,
                    checkedAt: checkedWib,
                    thirdKpiLabel: 'Diperiksa',
                    thirdKpiValue: checkedWib,
                    dashboardUrl: freshConfig.dashboard_url || '',
                    sections: personalSections
                };
                const personalCaption = buildImageAlertCaption({
                    headerTitle: '📌 *SI CEPU · CEK PERSONAL*',
                    targetDate: today,
                    slotLabel: 'Tanggungan Petugas',
                    findingCount: personalAlert.findingCount,
                    caseCount: personalAlert.caseCount,
                    mentions: personalAlert.mentions,
                    dashboardUrl: freshConfig.dashboard_url || '',
                    isPersonal: true,
                    staffName: personalAlert.staffName
                });

                const res = await this._deliverGroupAlert({
                    groupJid: config.group_jid,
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
                    slotLabel: `Bot Personal (${match[0]})`,
                    triggerType: 'command',
                    groupJid: config.group_jid,
                    groupName: config.group_name,
                    status: 'sent',
                    findingCount: personalAlert.findingCount,
                    caseCount: personalAlert.caseCount,
                    mentions: personalAlert.mentions,
                    messageText: res.messageText
                });
                await react('✅');
                return { replied: true, command: 'saya', matched: true, deliveryMode: res.deliveryMode, messageId: res.messageId, log };
            }

            if (rawArg && (/^\d/.test(rawArg) || rawArg.includes('/'))) {
                try {
                    await this.runCheck({ dates: [today], trigger: 'command', now });
                } catch (err) {
                    this.logger.warn('[SiCepu-Bot] Cek perkara memakai cache terakhir:', err.message);
                }
                const freshConfig = this.getConfig();
                const contacts = this.listContacts();
                const inspection = this._buildSingleCaseInspection({
                    caseQuery: rawArg,
                    config: freshConfig,
                    contacts,
                    now,
                    isVerify: false
                });
                if (!inspection.found) {
                    const notFoundMsg = `Perkara *"${rawArg}"* tidak ditemukan pada jadwal sidang maupun data audit Si Cepu saat ini.`;
                    const res = await this.whatsappService.sendGroupMessage(config.group_jid, notFoundMsg, [], quotedOpts);
                    await react('❌');
                    return { replied: true, command: 'case_lookup', found: false, messageId: res.messageId };
                }
                const res = await this._deliverGroupAlert({
                    groupJid: config.group_jid,
                    alert: inspection,
                    quoted: rawMessage
                });
                await react('✅');
                return {
                    replied: true,
                    command: 'case_lookup',
                    found: true,
                    nomor_perkara: inspection.nomor_perkara,
                    findingCount: inspection.findingCount,
                    deliveryMode: res.deliveryMode,
                    messageId: res.messageId
                };
            }

            const scopeMap = {
                '': 'today',
                sidang: 'today',
                jadwal: 'morning_schedule',
                bht: 'bht_morning',
                inzage: 'inzage',
                tahanan: 'bht_morning',
                upaya: 'bht_morning',
                sore: 'sidang_and_bht',
                'h-1': 'prev_workday',
                audit: 'audit_all',
                rekap: 'weekly_recap'
            };
            if (!(sub in scopeMap)) {
                const unknownMsg = `Perintah \`${trimmedText}\` tidak dikenali. Ketik \`!cepu help\` untuk melihat daftar perintah, atau \`!cepu <nomor>\` (mis. \`!cepu 62\`) untuk cek 1 perkara.`;
                const res = await this.whatsappService.sendGroupMessage(config.group_jid, unknownMsg, [], quotedOpts);
                await react('❌');
                return { replied: true, command: 'unknown', messageId: res.messageId };
            }

            const scope = scopeMap[sub];
            const focusSection = sub === 'tahanan' ? 'detention' : sub === 'upaya' ? 'appeals' : null;
            const resolved = this.resolveTargetDate({ scope }, now);
            try {
                await this.runCheck({ dates: [resolved.targetDate], trigger: 'command', now });
            } catch (err) {
                this.logger.error('[SiCepu-Bot] Refresh SIPP saat perintah gagal:', err.message);
            }

            const contacts = this.listContacts();
            const alert = this._buildAlertForScope({
                resolved: { ...resolved, slotLabel: `Permintaan Grup (${match[0]})` },
                config: this.getConfig(),
                contacts,
                now,
                focusSection
            });

            const res = await this._deliverGroupAlert({
                groupJid: config.group_jid,
                alert,
                quoted: rawMessage
            });
            const log = this._insertLog({
                targetDate: resolved.targetDate,
                slotId: 'command',
                slotLabel: `Bot 2-Arah (${match[0]})`,
                triggerType: 'command',
                groupJid: config.group_jid,
                groupName: config.group_name,
                status: 'sent',
                findingCount: alert.findingCount,
                caseCount: alert.caseCount,
                mentions: alert.mentions,
                messageText: res.messageText
            });
            await react('✅');
            return { replied: true, command: sub || 'today', deliveryMode: res.deliveryMode, messageId: res.messageId, log };
        } catch (err) {
            await react('❌');
            throw err;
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
