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
    constructor({ db, whatsappService, sippReader = null, getLastSyncAt = null, logger = console } = {}) {
        if (!db) throw new Error('db wajib diisi untuk SiCepuService');
        this.db = db;
        this.whatsappService = whatsappService || null;
        this.sippReader = sippReader || createDefaultReader();
        this.getLastSyncAt = getLastSyncAt || (() => null);
        this.logger = logger;
        this.checkInFlight = null;
        this.lastCommandAt = 0;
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
        `);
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
            'bot_commands_enabled'
        ];
        for (const field of booleanFields) {
            if (patch[field] !== undefined) next[field] = Boolean(patch[field]);
        }

        if (patch.wa_group_by !== undefined) {
            next.wa_group_by = patch.wa_group_by === 'case' ? 'case' : 'staff';
        }

        if (patch.wa_format !== undefined) {
            next.wa_format = patch.wa_format === 'detailed' ? 'detailed' : 'compact';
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
            const validScopes = new Set(['today', 'prev_workday', 'audit_all', 'combined', 'bht_morning', 'sidang_and_bht']);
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
                return { id, time, label, scope, enabled: slot?.enabled !== false };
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
        if (this.checkInFlight) return this.checkInFlight;

        const today = todayJakarta(now);
        const prev = previousWorkday(today, isHoliday);
        const targetDates = Array.isArray(dates) && dates.length
            ? Array.from(new Set(dates.filter(isValidIsoDate)))
            : Array.from(new Set([today, prev]));

        if (targetDates.length === 0) {
            throw new Error('Tanggal pemeriksaan Si Cepu tidak valid.');
        }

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
                    onlyAfterHearingTime: config.only_after_hearing_time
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

                let allClearOutcome = null;
                if (trigger === 'cron') {
                    allClearOutcome = await this.maybeSendAllClear(now);
                }

                return { trigger, checkedAt, dates: targetDates, results, auditSummary, allClearOutcome };
            } catch (error) {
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
            }
        })();

        return this.checkInFlight;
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
            ...(evaluated.bhtUpcoming || []).map(u => u.nomor_perkara)
        ]);
        const matchPhone = this._buildContactMatcher(contacts);
        const byCase = evaluated.byCase.map(entry => ({
            ...entry,
            local_case_id: caseMap.get(entry.nomor_perkara) || null,
            staffSummary: this._enrichStaffSummary(entry.staff, matchPhone)
        }));
        const caseIdLookup = new Map(caseMap);
        for (const c of byCase) caseIdLookup.set(c.nomor_perkara, c.local_case_id);
        const items = evaluated.items.map(item => ({
            ...item,
            local_case_id: caseIdLookup.get(item.nomor_perkara) || null,
            staffSummary: this._enrichStaffSummary(item.staff, matchPhone)
        }));
        const byRule = evaluated.byRule.map(group => ({
            ...group,
            items: group.items.map(item => ({
                ...item,
                local_case_id: caseIdLookup.get(item.nomor_perkara) || null,
                staffSummary: this._enrichStaffSummary(item.staff, matchPhone)
            }))
        }));
        const bhtReminders = (evaluated.bhtReminders || []).map(item => ({
            ...item,
            local_case_id: caseIdLookup.get(item.nomor_perkara) || null,
            staffSummary: this._enrichStaffSummary(item.staff, matchPhone)
        }));
        const bhtUpcoming = (evaluated.bhtUpcoming || []).map(item => ({
            ...item,
            local_case_id: caseIdLookup.get(item.nomor_perkara) || null,
            staffSummary: this._enrichStaffSummary(item.staff, matchPhone)
        }));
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
            bhtUpcoming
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
                    onlyAfterHearingTime: config.only_after_hearing_time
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
            onlyAfterHearingTime: config.only_after_hearing_time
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
            recentLogs,
            lastFullSync: this.getLastSyncAt(),
            contactsCount: contacts.length,
            contactsReadyCount: contacts.filter(c => c.active && c.phone).length
        };
    }

    resolveTargetDate({ targetDate = null, slotId = null, scope = null } = {}, now = new Date()) {
        const today = todayJakarta(now);
        const prev = previousWorkday(today, isHoliday);
        const config = this.getConfig();
        const slot = slotId ? config.slots.find(s => s.id === slotId) : null;
        const slotTime = slot?.time || currentTimeJakarta(now);
        const effectiveScope = scope || slot?.scope || (isValidIsoDate(targetDate) && targetDate === prev ? 'prev_workday' : 'today');
        if (effectiveScope === 'sidang_and_bht') {
            return { targetDate: today, slotLabel: slot?.label || 'Cek Sidang Ditunda & BHT Sore', scope: 'sidang_and_bht', slotTime };
        }
        if (effectiveScope === 'bht_morning') {
            return { targetDate: today, slotLabel: slot?.label || 'Pengingat BHT & Unggah Pagi', scope: 'bht_morning', slotTime };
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

    _buildAlertForScope({ resolved, config, contacts, now }) {
        const groupBy = config.wa_group_by === 'case' ? 'case' : 'staff';
        const waFormat = config.wa_format === 'detailed' ? 'detailed' : 'compact';
        const isCompact = waFormat !== 'detailed';
        const dashboardUrl = config.dashboard_url || '';

        if (resolved.scope === 'bht_morning') {
            const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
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
            return {
                hasSnapshot: auditEval.hasSnapshot,
                checkedAt: auditEval.checkedAt,
                ...alert
            };
        }
        if (resolved.scope === 'audit_all') {
            const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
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
            return {
                hasSnapshot: auditEval.hasSnapshot,
                checkedAt: auditEval.checkedAt,
                ...alert
            };
        }

        const evalData = this._evaluateDateSnapshot(resolved.targetDate, config, contacts, now);

        if (resolved.scope === 'sidang_and_bht') {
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
            const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
            const bhtAlert = formatBhtMorningWhatsAppAlert({
                today: resolved.targetDate,
                slotLabel: 'Cek Jatuh Tempo BHT & Upload Pasca-Minutasi',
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
            const parts = [
                headerTitle,
                `📅 ${formatShortIndoDate(resolved.targetDate)} · ${resolved.slotLabel}`,
                `📊 *${hearingAlert.caseCount} Sidang* · *${bhtAlert.caseCount} BHT jatuh tempo*`,
                ''
            ];
            if (hearingAlert.findingCount > 0 || bhtAlert.findingCount === 0) {
                parts.push(`▸ *SIDANG HARI INI*`);
                parts.push(hearingAlert.text);
                parts.push('');
            }
            if (bhtAlert.findingCount > 0 || (auditEval.bhtUpcoming?.length || 0) > 0) {
                parts.push(`▸ *BHT & UNGGAH*`);
                parts.push(bhtAlert.text);
                parts.push('');
            }
            parts.push(formatDashboardFooter({ dashboardUrl, compact: isCompact }));

            return {
                hasSnapshot: evalData.hasSnapshot || auditEval.hasSnapshot,
                checkedAt: evalData.checkedAt || auditEval.checkedAt,
                text: parts.join('\n').trimEnd(),
                mentions,
                findingCount: hearingAlert.findingCount + bhtAlert.findingCount,
                caseCount: hearingAlert.caseCount + bhtAlert.caseCount,
                taggedNames,
                untaggedNames
            };
        }

        if (resolved.scope !== 'combined') {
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
            return {
                hasSnapshot: evalData.hasSnapshot,
                checkedAt: evalData.checkedAt,
                ...hearingAlert
            };
        }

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
        const auditEval = this._evaluateAuditSnapshot(config, contacts, now);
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

        return {
            hasSnapshot: evalData.hasSnapshot || auditEval.hasSnapshot,
            checkedAt: evalData.checkedAt || auditEval.checkedAt,
            text: parts.join('\n').trimEnd(),
            mentions,
            findingCount: hearingAlert.findingCount + auditCritical.findingCount,
            caseCount: hearingAlert.caseCount + auditCritical.caseCount,
            taggedNames,
            untaggedNames
        };
    }

    previewAlert({ targetDate = null, slotId = null, scope = null, now = new Date() } = {}) {
        const config = this.getConfig();
        const contacts = this.listContacts();
        const resolved = this.resolveTargetDate({ targetDate, slotId, scope }, now);
        const alert = this._buildAlertForScope({ resolved, config, contacts, now });

        return {
            targetDate: resolved.targetDate,
            slotLabel: resolved.slotLabel,
            scope: resolved.scope,
            group_jid: config.group_jid,
            group_name: config.group_name,
            waConnected: Boolean(this.whatsappService?.isConnected()),
            ...alert
        };
    }

    _insertLog({ targetDate, slotId, slotLabel, triggerType, groupJid, groupName, status, findingCount = 0, caseCount = 0, mentions = [], messageText = '', error = null }) {
        const sentAt = new Date().toISOString();
        const info = this.db
            .prepare(
                `INSERT INTO sicepu_alert_logs
                 (target_date, slot_id, slot_label, trigger_type, group_jid, group_name, status, finding_count, case_count, mentions_json, message_text, error, sent_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
                sentAt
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
        const alert = this._buildAlertForScope({ resolved, config: freshConfig, contacts, now });

        if (alert.findingCount === 0 && !freshConfig.send_clean_summary && triggerType === 'scheduled') {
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
            const res = await this.whatsappService.sendGroupMessage(
                freshConfig.group_jid,
                alert.text,
                alert.mentions
            );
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
                messageText: alert.text
            });
            return {
                sent: true,
                messageId: res.messageId,
                findingCount: alert.findingCount,
                caseCount: alert.caseCount,
                mentions: alert.mentions,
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

    async checkScheduledSlots(now = new Date()) {
        const config = this.getConfig();
        if (!config.enabled || !config.auto_send_enabled) return [];
        const today = todayJakarta(now);
        if (!isWorkday(today, isHoliday)) return [];
        const hhmm = currentTimeJakarta(now);
        const matching = (config.slots || []).filter(slot => slot.enabled && slot.time === hhmm);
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

    async handleIncomingCommand({ remoteJid, senderJid, senderAltJid = null, text } = {}, now = new Date()) {
        const config = this.getConfig();
        if (!config.bot_commands_enabled || !config.group_jid) return { ignored: true, reason: 'disabled' };
        if (remoteJid !== config.group_jid) return { ignored: true, reason: 'wrong_chat' };

        const match = /^(!cepu|\/cek)(?:\s+(audit|bht|sore|h-1|saya|me|help))?$/i.exec(String(text || '').trim());
        if (!match) return { ignored: true, reason: 'not_a_command' };

        const nowMs = now.getTime();
        if (nowMs - this.lastCommandAt < 60000) {
            return { ignored: true, reason: 'cooldown' };
        }
        this.lastCommandAt = nowMs;

        const arg = (match[2] || '').toLowerCase();
        const today = todayJakarta(now);

        if (arg === 'help') {
            const helpText = [
                `*SI CEPU — Perintah Grup SATGAS SIPP*`,
                `• \`!cepu\` atau \`/cek\` — cek temuan sidang hari ini`,
                `• \`!cepu saya\` — cek khusus perkara tanggungan Anda saja`,
                `• \`!cepu bht\` — cek jadwal jatuh tempo BHT & unggah/arsip pagi`,
                `• \`!cepu sore\` — cek sidang ditunda hari ini + BHT sore`,
                `• \`!cepu h-1\` — cek temuan sidang hari kerja sebelumnya`,
                `• \`!cepu audit\` — cek ringkasan Audit Keseluruhan EIS (A–F)`,
                `_(Jeda antar perintah: 60 detik)_`
            ].join('\n');
            if (!this.whatsappService?.isConnected()) return { ignored: true, reason: 'wa_offline' };
            const res = await this.whatsappService.sendGroupMessage(config.group_jid, helpText, []);
            return { replied: true, command: 'help', messageId: res.messageId };
        }

        if (arg === 'saya' || arg === 'me') {
            const extractPhoneFromJid = jid => {
                if (!jid) return null;
                const raw = String(jid).split('@')[0].split(':')[0];
                return normalizePhone(raw);
            };
            const senderPhone = extractPhoneFromJid(senderJid) || extractPhoneFromJid(senderAltJid);
            const contacts = this.listContacts();
            const matchedContacts = senderPhone
                ? contacts.filter(c => c.active && normalizePhone(c.phone) === senderPhone)
                : [];

            if (!this.whatsappService?.isConnected()) return { ignored: true, reason: 'wa_offline' };

            if (matchedContacts.length === 0) {
                const senderTag = senderPhone ? `@${senderPhone} ` : '';
                const mentions = senderPhone ? [toWhatsAppJid(senderPhone)].filter(Boolean) : [];
                const replyText = `${senderTag}Nomor WA Anda belum terdaftar di *Pengaturan WA → Kontak Pegawai* Si Cepu. Silakan minta Admin mendaftarkan nomor Anda agar \`!cepu saya\` dapat menampilkan perkara Anda.`;
                const res = await this.whatsappService.sendGroupMessage(config.group_jid, replyText, mentions);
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
            const personalAlert = formatPersonalWhatsAppAlert({
                contactsMatched: matchedContacts,
                senderPhone,
                today,
                evaluatedHearings: evalData.hearings,
                auditEval,
                format: freshConfig.wa_format === 'detailed' ? 'detailed' : 'compact',
                dashboardUrl: freshConfig.dashboard_url || ''
            });

            const res = await this.whatsappService.sendGroupMessage(
                config.group_jid,
                personalAlert.text,
                personalAlert.mentions
            );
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
                messageText: personalAlert.text
            });
            return { replied: true, command: 'saya', matched: true, messageId: res.messageId, log };
        }

        const scope = arg === 'audit'
            ? 'audit_all'
            : arg === 'bht'
                ? 'bht_morning'
                : arg === 'sore'
                    ? 'sidang_and_bht'
                    : arg === 'h-1'
                        ? 'prev_workday'
                        : 'today';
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
            now
        });

        if (!this.whatsappService?.isConnected()) return { ignored: true, reason: 'wa_offline' };
        const res = await this.whatsappService.sendGroupMessage(config.group_jid, alert.text, alert.mentions);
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
            messageText: alert.text
        });
        return { replied: true, command: arg || 'today', messageId: res.messageId, log };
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
