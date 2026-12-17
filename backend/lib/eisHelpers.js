const FIXABLE_RULE_KEYS = new Set([
    'evidence', 'dakwaan', 'tuntutan-doc', 'putusan-doc',
    'lapor-mediasi', 'lapor-diversi', 'nilai-sengketa',
    'relaas-pertama', 'court-calendar', 'putusan-anonim',
    'agenda-terakhir', 'putusan-sidang-terakhir', 'publikasi-pihak',
    'bht', 'penahanan', 'sisa-biaya', 'arsip', 'sipp-version',
    'bas', 'witness'
]);

function inferCaseTrack(nomorPerkara, jenisPerkara = '') {
    const nomor = String(nomorPerkara || '');
    const jenis = String(jenisPerkara || '');
    if (/\/Pid\.|\/Pid\/|\/PRK\//i.test(nomor) || /pidana|perikanan/i.test(jenis)) return 'pidana';
    if (/\/Pdt\.|\/Pdt\//i.test(nomor) || /perdata/i.test(jenis)) return 'perdata';
    return 'lainnya';
}

function isRuleFixable(ruleKey, mode = '') {
    if (FIXABLE_RULE_KEYS.has(ruleKey)) return true;
    return mode === 'presence' || mode === 'version';
}

function tableExists(db, name) {
    if (!db) return false;
    try {
        return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(name));
    } catch {
        return false;
    }
}

function normalizePersonKey(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/,.*$/, '')
        .replace(/\b(?:s\.h\.?|m\.h\.?|a\.md\.?|s\.kom\.?|m\.kn\.?|s\.e\.?|s\.sos\.?)\b/gi, '')
        .replace(/[^a-z\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function firstJoinedNames(value) {
    if (!value) return null;
    const raw = String(value).split(/\r?\n|;/).map(s => s.trim()).filter(Boolean);
    return raw[0] || null;
}

/**
 * Builds a memoized SQLite lookup helper for matching SIPP case numbers to
 * local Dashboard IDs, active officers (Hakim/PP/JS), and active WA contacts.
 */
function buildLocalCaseLookup(db) {
    const hasPerkara = tableExists(db, 'perkara');
    const hasPutusan = tableExists(db, 'putusan_perkara');
    const hasContacts = tableExists(db, 'sicepu_contacts');

    let hasJenisColumn = false;
    if (hasPerkara) {
        try {
            hasJenisColumn = db.prepare('PRAGMA table_info(perkara)').all().some(c => c.name === 'jenis_perkara');
        } catch {}
    }

    const stmtCase = hasPerkara
        ? db.prepare(`SELECT id${hasJenisColumn ? ', jenis_perkara' : ''} FROM perkara WHERE nomor_perkara = ? AND sipp_synced = 1`)
        : null;
    const stmtPutusan = hasPutusan
        ? db.prepare('SELECT majelis_hakim, panitera_pengganti FROM putusan_perkara WHERE nomor_perkara = ? ORDER BY id DESC LIMIT 1')
        : null;

    const waContacts = [];
    if (hasContacts) {
        try {
            const rows = db.prepare('SELECT role, sipp_name, phone, active FROM sicepu_contacts WHERE active = 1').all();
            for (const c of rows) {
                const norm = normalizePersonKey(c.sipp_name);
                if (norm && c.phone) {
                    waContacts.push({ norm, role: String(c.role || '').toLowerCase(), sippName: c.sipp_name });
                }
            }
        } catch {
            // Ignore optional Si Cepu table errors when reading standalone DBs.
        }
    }

    const cache = new Map();

    function matchWaContact(ppName) {
        const key = normalizePersonKey(ppName);
        if (!key || !waContacts.length) return false;
        return waContacts.some(c => c.norm === key || c.norm.includes(key) || key.includes(c.norm));
    }

    return function resolveCaseMeta(nomorPerkara, liveStaff = null) {
        if (!nomorPerkara || typeof nomorPerkara !== 'string') {
            return { id: null, track: 'lainnya', hakim: null, pp: null, js: null, hasWaContact: false };
        }
        const cacheKey = `${nomorPerkara}|${liveStaff ? JSON.stringify(liveStaff) : ''}`;
        if (cache.has(cacheKey)) return cache.get(cacheKey);

        let localRow = null;
        if (stmtCase) {
            try { localRow = stmtCase.get(nomorPerkara) || null; } catch {}
        }
        let putusanRow = null;
        if (stmtPutusan && (!liveStaff?.hakim || !liveStaff?.pp)) {
            try { putusanRow = stmtPutusan.get(nomorPerkara) || null; } catch {}
        }

        const hakim = liveStaff?.hakim || firstJoinedNames(putusanRow?.majelis_hakim) || null;
        const pp = liveStaff?.pp || firstJoinedNames(putusanRow?.panitera_pengganti) || null;
        const js = liveStaff?.js || null;
        const jenis = liveStaff?.jenis || localRow?.jenis_perkara || '';
        const meta = {
            id: localRow?.id ?? null,
            track: inferCaseTrack(nomorPerkara, jenis),
            hakim,
            pp,
            js,
            hasWaContact: matchWaContact(pp)
        };
        cache.set(cacheKey, meta);
        return meta;
    };
}

module.exports = {
    FIXABLE_RULE_KEYS,
    inferCaseTrack,
    isRuleFixable,
    buildLocalCaseLookup,
    normalizePersonKey
};
