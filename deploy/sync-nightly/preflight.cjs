const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const DEFAULT_MIN_FREE_BYTES = 1024 * 1024 * 1024; // 1 GB

function checkFreeDisk(targetDir, minBytes = DEFAULT_MIN_FREE_BYTES) {
    try {
        if (typeof fs.statfsSync !== 'function' || !targetDir || !fs.existsSync(targetDir)) {
            return { ok: true, freeBytes: null, freeMb: null };
        }
        const stat = fs.statfsSync(targetDir);
        const freeBytes = Number(stat.bavail) * Number(stat.bsize);
        const freeMb = Math.round(freeBytes / (1024 * 1024));
        return {
            ok: !Number.isFinite(freeBytes) || freeBytes >= minBytes,
            freeBytes,
            freeMb
        };
    } catch {
        return { ok: true, freeBytes: null, freeMb: null };
    }
}

function validateSjaPackage(cwd, parts = [], { checkOwnership = false, expectedUid = null } = {}) {
    const issues = [];
    const exePath = path.join(cwd, 'SJA.exe');
    if (!fs.existsSync(exePath)) {
        issues.push({ file: 'SJA.exe', message: 'SJA.exe tidak ditemukan pada folder paket sinkron.' });
    } else {
        try {
            const st = fs.statSync(exePath);
            if (!st.isFile() || st.size === 0) {
                issues.push({ file: 'SJA.exe', message: 'File SJA.exe kosong atau rusak.' });
            }
        } catch (err) {
            issues.push({ file: 'SJA.exe', message: err.message });
        }
    }

    for (const part of parts) {
        const name = `${part}.xml`;
        const xmlPath = path.join(cwd, name);
        if (!fs.existsSync(xmlPath)) {
            issues.push({ file: name, message: `${name} tidak ditemukan pada folder paket sinkron.` });
            continue;
        }
        try {
            const st = fs.statSync(xmlPath);
            if (!st.isFile() || st.size === 0) {
                issues.push({ file: name, message: `${name} kosong (0 byte). Pastikan upload WinSCP tidak terpotong.` });
                continue;
            }
            if (checkOwnership && expectedUid != null) {
                if (st.uid !== expectedUid) {
                    issues.push({ file: name, message: `${name} bukan milik akun runner sinkron (uid ${st.uid}).` });
                }
                if (st.mode & 0o022) {
                    issues.push({ file: name, message: `${name} memiliki izin tulis grup/lainnya (${(st.mode & 0o777).toString(8)}).` });
                }
            }
            const head = fs.readFileSync(xmlPath, 'utf8').trim();
            if (!head.startsWith('<')) {
                issues.push({ file: name, message: `${name} bukan berkas XML yang valid (mungkin terpotong atau korup).` });
            }
        } catch (err) {
            issues.push({ file: name, message: err.message });
        }
    }

    return { ok: issues.length === 0, issues };
}

function isBeforeFailureFatal() {
    // Vendor bookkeeping queries (e.g. PT-Kepri before.xml) can fail SQL syntax checks
    // without affecting delegasi.xml or job.xml case data synchronization.
    return false;
}

function determineSjaStageStatus(steps = [], tables = []) {
    if (!Array.isArray(steps) || steps.length === 0) return 'failed';
    const executed = steps.filter(s => s.status !== 'skipped');
    if (executed.length === 0) return 'skipped';
    const dataSteps = executed.filter(s => s.part === 'job' || s.part === 'delegasi');
    const bookkeepingSteps = executed.filter(s => s.part === 'before' || s.part === 'after');
    if (dataSteps.length > 0) {
        if (dataSteps.some(s => s.status !== 'ok')) {
            if (Array.isArray(tables) && tables.length > 0) {
                const okTables = tables.filter(t => t && !t.error).length;
                const errTables = tables.filter(t => t && t.error).length;
                if (okTables > 0 && errTables > 0 && (errTables / (okTables + errTables)) < 0.25) {
                    return 'partial';
                }
            }
            return 'failed';
        }
        if (bookkeepingSteps.some(s => s.status === 'failed')) return 'partial';
        return 'ok';
    }
    return executed.some(s => s.status === 'failed') ? 'failed' : 'ok';
}

const EIS_CORE_SYNC_TABLES = new Set([
    'perkara',
    'perkara_proses',
    'perkara_jadwal_sidang',
    'perkara_putusan',
    'perkara_putusan_terdakwa',
    'perkara_pihak1',
    'perkara_pihak2',
    'perkara_pihak3',
    'perkara_pihak4',
    'perkara_pihak5',
    'perkara_barang_bukti',
    'perkara_hakim_pn',
    'perkara_panitera_pn',
    'perkara_jurusita',
    'perkara_penetapan_hari_sidang',
    'perkara_penuntutan',
    'perkara_biaya',
    'perkara_mediasi',
    'perkara_diversi',
    'perkara_banding',
    'perkara_banding_detil',
    'perkara_kasasi',
    'perkara_kasasi_detil',
    'perkara_pk',
    'perkara_pk_detil',
    'perkara_penahanan',
    'penahanan_terdakwa',
    'perkara_pelaksanaan_relaas',
    'perkara_minutasi',
    'perkara_ikrar_talak',
    'perkara_saksi',
    'perkara_keterangan_saksi',
    'perkara_court_calendar',
    'perkara_edoc_calendar',
    'perkara_efiling',
    'perkara_putusan_pemberitahuan_putusan',
    'delegasi_masuk',
    'delegasi_proses_masuk',
    'dirput_antrian',
    'dirput_dokumen',
    'arsip',
    'pihak',
    'sys_config'
]);

function prioritizeRetryTables(tables = []) {
    const seen = new Set();
    const core = [];
    const rest = [];
    for (const raw of tables || []) {
        const name = String(raw || '').trim();
        if (!name || !/^[\w]{1,128}$/.test(name)) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (EIS_CORE_SYNC_TABLES.has(key)) core.push(name);
        else rest.push(name);
    }
    return [...core, ...rest];
}

function extractXmlTableNamesReadOnly(xmlPath) {
    if (!xmlPath || !fs.existsSync(xmlPath)) return [];
    try {
        const raw = fs.readFileSync(xmlPath, 'utf8');
        const tablesMatch = raw.match(/<tables\b[^>]*>([\s\S]*?)<\/tables>/i);
        if (!tablesMatch) return [];
        const names = [];
        for (const block of tablesMatch[1].matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
            const nameMatch = block[1].match(/<name>([^<]+)<\/name>/i);
            const clean = nameMatch?.[1]?.trim();
            if (clean && /^[\w]{1,128}$/.test(clean)) names.push(clean);
        }
        return names;
    } catch {
        return [];
    }
}

function buildTempSubsetXml(sourceXmlPath, targetTables, outputXmlPath) {
    if (!sourceXmlPath || !outputXmlPath || !fs.existsSync(sourceXmlPath)) {
        return { ok: false, count: 0, tables: [] };
    }
    const wanted = new Set(
        Array.from(targetTables || [])
            .map(name => String(name || '').trim().toLowerCase())
            .filter(Boolean)
    );
    if (wanted.size === 0) return { ok: false, count: 0, tables: [] };
    const raw = fs.readFileSync(sourceXmlPath, 'utf8');
    const tablesSectionRe = /(<tables\b[^>]*>)([\s\S]*?)(<\/tables>)/i;
    const section = raw.match(tablesSectionRe);
    if (!section) return { ok: false, count: 0, tables: [] };
    const blocksByName = new Map();
    for (const m of section[2].matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
        const block = m[0];
        const nameMatch = block.match(/<name>([^<]+)<\/name>/i);
        const name = nameMatch?.[1]?.trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (wanted.has(key) && !blocksByName.has(key)) {
            blocksByName.set(key, { name, block });
        }
    }
    const orderedNames = prioritizeRetryTables(Array.from(blocksByName.values()).map(v => v.name));
    if (orderedNames.length === 0) return { ok: false, count: 0, tables: [] };
    const joinedBlocks = orderedNames.map(name => `\t\t\t${blocksByName.get(name.toLowerCase()).block}`).join('\n');
    const outXml = raw.replace(tablesSectionRe, `$1\n${joinedBlocks}\n\t\t$3`);
    fs.mkdirSync(path.dirname(outputXmlPath), { recursive: true });
    fs.writeFileSync(outputXmlPath, outXml, { mode: 0o600 });
    return { ok: true, count: orderedNames.length, tables: orderedNames };
}

const SJA_PACKAGE_DEFS = [
    ['ma', 'Sinkron to MA'],
    ['pt', 'Sinkron to PT-Kepri'],
    ['web', 'Sinkron Web']
];

function countXmlTablesReadOnly(cwd, activeParts = ['delegasi', 'job']) {
    if (!cwd || !Array.isArray(activeParts)) return null;
    let total = 0;
    for (const part of activeParts) {
        if (part !== 'delegasi' && part !== 'job') continue;
        const xmlPath = path.join(cwd, `${part}.xml`);
        try {
            if (!fs.existsSync(xmlPath)) continue;
            const text = fs.readFileSync(xmlPath, 'utf8');
            const matches = text.match(/<table\b/gi);
            if (matches) total += matches.length;
        } catch {
            // Ignore unreadable XML while keeping read-only guarantee.
        }
    }
    return total > 0 ? total : null;
}

function findUpdateCandidateDirs(rootDir, maxDepth = 2) {
    const candidates = [];
    function walk(currentDir, depth) {
        if (depth > maxDepth) return;
        let entries = [];
        try {
            entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const subDir = path.join(currentDir, entry.name);
            try {
                const subFiles = fs.readdirSync(subDir);
                const hasPackageFiles = subFiles.some(f => /^(job\.xml|delegasi\.xml|SJA\.exe)$/i.test(f));
                if (hasPackageFiles) {
                    let modifiedAt = null;
                    for (const probe of ['job.xml', 'delegasi.xml', 'SJA.exe']) {
                        const probePath = path.join(subDir, probe);
                        if (fs.existsSync(probePath)) {
                            const st = fs.statSync(probePath);
                            const iso = st.mtime.toISOString();
                            if (!modifiedAt || iso > modifiedAt) modifiedAt = iso;
                        }
                    }
                    candidates.push({
                        name: entry.name,
                        relPath: path.relative(rootDir, subDir).replaceAll('\\', '/'),
                        modifiedAt,
                        jobTables: countXmlTablesReadOnly(subDir, ['delegasi', 'job'])
                    });
                }
            } catch {
                // Skip unreadable subdirectories.
            }
            if (depth < maxDepth) walk(subDir, depth + 1);
        }
    }
    walk(rootDir, 1);
    return candidates;
}

function scanSjaPackagesReadOnly(jobsDir) {
    const scannedAt = new Date().toISOString();
    if (!jobsDir || !fs.existsSync(jobsDir)) {
        return { available: false, scannedAt, packages: [] };
    }
    const packages = SJA_PACKAGE_DEFS.map(([key, folder]) => {
        const cwd = path.join(jobsDir, folder);
        const exists = fs.existsSync(cwd);
        const hasExe = exists && fs.existsSync(path.join(cwd, 'SJA.exe'));
        const files = [];
        const vendorWarnings = [];
        const tableCounts = { delegasi: 0, job: 0, total: 0 };
        let lastModifiedAt = null;

        if (exists) {
            for (const part of ['before', 'delegasi', 'job', 'after']) {
                const fileName = `${part}.xml`;
                const filePath = path.join(cwd, fileName);
                if (!fs.existsSync(filePath)) continue;
                try {
                    const st = fs.statSync(filePath);
                    const modifiedAt = st.mtime.toISOString();
                    if (!lastModifiedAt || modifiedAt > lastModifiedAt) lastModifiedAt = modifiedAt;
                    const text = fs.readFileSync(filePath, 'utf8');
                    let tables = null;
                    if (part === 'delegasi' || part === 'job') {
                        const matches = text.match(/<table\b/gi);
                        tables = matches ? matches.length : 0;
                        tableCounts[part] = tables;
                        tableCounts.total += tables;
                    }
                    if (part === 'before' || part === 'after') {
                        for (const m of text.matchAll(/<query>([\s\S]*?)<\/query>/gi)) {
                            const queryText = m[1];
                            if (/\bUPDATE\s+\d+\.sinkronisasi\b/i.test(queryText)) {
                                const msg = `${fileName}: Query memakai nama DB angka tanpa kutip backtick (bug bawaan file vendor; sinkron data tetap dijalankan otomatis).`;
                                if (!vendorWarnings.includes(msg)) vendorWarnings.push(msg);
                            }
                        }
                    }
                    files.push({ name: fileName, size: st.size, modifiedAt, tables });
                } catch {
                    files.push({ name: fileName, size: null, modifiedAt: null, tables: null });
                }
            }
        }

        const updateCandidates = exists ? findUpdateCandidateDirs(cwd, 2) : [];
        return {
            key,
            folder,
            exists,
            hasExe,
            tableCounts,
            lastModifiedAt,
            files,
            vendorWarnings,
            updateCandidates
        };
    });
    return { available: true, scannedAt, packages };
}

function defaultProbeTarget(spec, timeoutMs = 3500) {
    const started = Date.now();
    if (!spec || spec.mode === 'unconfigured') {
        return Promise.resolve({ reachable: false, latencyMs: null, detail: spec?.detail || 'Endpoint tujuan belum dikonfigurasi.' });
    }
    if (spec.mode === 'tcp') {
        return new Promise(resolve => {
            let settled = false;
            const done = (reachable, detail) => {
                if (settled) return;
                settled = true;
                try { socket.destroy(); } catch {}
                resolve({ reachable, latencyMs: Date.now() - started, detail });
            };
            const socket = net.createConnection({ host: spec.host, port: spec.port || 3306 });
            socket.setTimeout(timeoutMs);
            socket.once('connect', () => done(true, 'Port database merespons'));
            socket.once('timeout', () => done(false, `Koneksi TCP timeout (${timeoutMs} ms)`));
            socket.once('error', err => done(false, `Koneksi TCP gagal (${err.code || 'ERROR'})`));
        });
    }
    return new Promise(resolve => {
        let parsed;
        try {
            parsed = new URL(spec.url);
        } catch {
            resolve({ reachable: false, latencyMs: null, detail: 'Format endpoint tidak valid.' });
            return;
        }
        const transport = parsed.protocol === 'https:' ? https : http;
        const reqOpts = {
            method: 'GET',
            timeout: timeoutMs,
            ...(parsed.protocol === 'https:' ? { rejectUnauthorized: false } : {})
        };
        const req = transport.request(parsed, reqOpts, res => {
            const code = res.statusCode || 0;
            if (spec.expectMisHandshake && code === 200) {
                const chunks = [];
                let total = 0;
                const setCookie = res.headers['set-cookie'];
                res.on('data', chunk => {
                    if (total < 131072) {
                        chunks.push(chunk);
                        total += chunk.length;
                    }
                });
                res.on('end', () => {
                    const body = Buffer.concat(chunks).toString('utf8');
                    const hasToken = /['"]X-Sink-Token['"]\s*:\s*['"][A-Za-z0-9_-]{8,128}['"]/i.test(body);
                    const hasCookie = Array.isArray(setCookie) ? setCookie.length > 0 : Boolean(setCookie);
                    resolve({
                        reachable: hasToken,
                        handshakeOk: hasToken,
                        latencyMs: Date.now() - started,
                        detail: hasToken
                            ? `HTTP 200 · Sesi${hasCookie ? ' & cookie' : ''} + token MIS siap`
                            : 'HTTP 200 · Halaman MIS tanpa X-Sink-Token'
                    });
                });
                res.on('error', () => {
                    resolve({ reachable: false, handshakeOk: false, latencyMs: Date.now() - started, detail: 'Gagal membaca halaman MIS' });
                });
                return;
            }
            res.resume();
            const ok = code > 0 && code < 500;
            resolve({
                reachable: ok,
                latencyMs: Date.now() - started,
                detail: ok ? `HTTP ${code} merespons` : `HTTP ${code} dari server tujuan`
            });
        });
        req.once('timeout', () => {
            req.destroy();
            resolve({ reachable: false, latencyMs: Date.now() - started, detail: `HTTP timeout (${timeoutMs} ms)` });
        });
        req.once('error', err => {
            resolve({ reachable: false, latencyMs: Date.now() - started, detail: `Koneksi HTTP gagal (${err.code || 'ERROR'})` });
        });
        req.end();
    });
}

function extractSjaTargetSpecReadOnly(jobXmlPath) {
    if (!fs.existsSync(jobXmlPath)) {
        return { mode: 'unconfigured', detail: 'File job.xml tidak ditemukan.' };
    }
    try {
        const raw = fs.readFileSync(jobXmlPath, 'utf8');
        const targetBlock = (raw.match(/<target>([\s\S]*?)<\/target>/i) || [])[1] || '';
        const urlMatch = targetBlock.match(/<url>([^<]+)<\/url>/i);
        const hasTunnel = /<tunnelinfo[^>]*type="http"/i.test(targetBlock) && urlMatch && /^https?:\/\//i.test(urlMatch[1].trim());
        if (hasTunnel) {
            return { mode: 'tunnel', url: urlMatch[1].trim() };
        }
        const hostMatch = targetBlock.match(/<host>([^<]+)<\/host>/i);
        if (hostMatch && hostMatch[1].trim()) {
            const portMatch = targetBlock.match(/<port>(\d+)<\/port>/i);
            return {
                mode: 'tcp',
                host: hostMatch[1].trim(),
                port: portMatch ? Number(portMatch[1]) : 3306
            };
        }
        return { mode: 'unconfigured', detail: 'Target host/tunnel pada job.xml tidak terbaca.' };
    } catch {
        return { mode: 'unconfigured', detail: 'File job.xml tidak dapat dibaca.' };
    }
}

async function pingSyncTargetsReadOnly({ jobsDir, misDir, misUrl = null, timeoutMs = 3500, probeFn = null, keys = null } = {}) {
    const probe = typeof probeFn === 'function' ? probeFn : defaultProbeTarget;
    const keyList = keys instanceof Set ? Array.from(keys) : Array.isArray(keys) ? keys : null;
    const keyFilter = keyList && keyList.length > 0 ? new Set(keyList) : null;
    const specs = [];
    for (const [key, folder] of SJA_PACKAGE_DEFS) {
        if (keyFilter && !keyFilter.has(key)) continue;
        if (!jobsDir) {
            specs.push({ key, spec: { mode: 'unconfigured', detail: 'Folder paket sinkron belum dikonfigurasi.' } });
        } else {
            specs.push({ key, spec: extractSjaTargetSpecReadOnly(path.join(jobsDir, folder, 'job.xml')) });
        }
    }
    if (!keyFilter || keyFilter.has('mis')) {
        let resolvedMisUrl = misUrl || process.env.SIPP_MIS_URL || '';
        if (!resolvedMisUrl && misDir) {
            try {
                const cfgPath = path.join(misDir, 'config.json');
                if (fs.existsSync(cfgPath)) {
                    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
                    if (typeof cfg?.baseUrl === 'string' && cfg.baseUrl.trim()) resolvedMisUrl = cfg.baseUrl.trim();
                }
            } catch {
                // Fall back to default MIS URL.
            }
        }
        if (!resolvedMisUrl && misDir) resolvedMisUrl = 'http://192.168.1.2/mis';
        const probeMisUrl = resolvedMisUrl
            ? `${resolvedMisUrl.replace(/\/+$/, '')}/sinkronisasi`
            : '';
        specs.push({
            key: 'mis',
            spec: probeMisUrl
                ? { mode: 'http', url: probeMisUrl, expectMisHandshake: typeof probeFn !== 'function' }
                : { mode: 'unconfigured', detail: 'Endpoint MIS belum dikonfigurasi.' }
        });
    }

    const targets = await Promise.all(specs.map(async ({ key, spec }) => {
        if (spec.mode === 'unconfigured') {
            return { key, reachable: false, latencyMs: null, mode: 'unconfigured', detail: spec.detail || 'Belum dikonfigurasi.' };
        }
        try {
            const res = await probe(spec, timeoutMs);
            return {
                key,
                reachable: Boolean(res?.reachable),
                latencyMs: Number.isFinite(res?.latencyMs) ? res.latencyMs : null,
                mode: spec.mode,
                detail: String(res?.detail || (res?.reachable ? 'Terhubung' : 'Tidak merespons'))
            };
        } catch (err) {
            return {
                key,
                reachable: false,
                latencyMs: null,
                mode: spec.mode,
                detail: `Probe gagal (${err?.code || 'ERROR'})`
            };
        }
    }));

    return { checkedAt: new Date().toISOString(), targets };
}

function readResetResume(misDir, { maxAgeMs = 24 * 3600000 } = {}) {
    if (!misDir) return [];
    const resumeFile = path.join(misDir, 'reset-resume.json');
    try {
        if (!fs.existsSync(resumeFile)) return [];
        const raw = JSON.parse(fs.readFileSync(resumeFile, 'utf8'));
        if (!raw || typeof raw !== 'object') return [];
        const now = Date.now();
        const items = [];
        for (const [tabel, entry] of Object.entries(raw)) {
            if (!/^[\w]{1,128}$/.test(tabel) || !entry || typeof entry !== 'object') continue;
            const resetTs = Date.parse(entry.resetAt || '');
            if (!Number.isFinite(resetTs) || (now - resetTs) > maxAgeMs) continue;
            items.push({
                tabel,
                resetAt: entry.resetAt,
                minYear: Number.isInteger(Number(entry.minYear)) ? Number(entry.minYear) : null,
                lastCompletedYear: Number.isInteger(Number(entry.lastCompletedYear)) ? Number(entry.lastCompletedYear) : null
            });
        }
        return items;
    } catch {
        return [];
    }
}

function healOrphanReports(reportDir, { maxAgeMs = 10 * 60 * 1000, limit = 3 } = {}) {
    if (!reportDir) return 0;
    let healed = 0;
    try {
        if (!fs.existsSync(reportDir)) return 0;
        const ids = fs.readdirSync(reportDir, { withFileTypes: true })
            .filter(e => e.isFile() && e.name.endsWith('.json') && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(e.name.slice(0, -5)))
            .map(e => e.name.slice(0, -5))
            .sort()
            .reverse()
            .slice(0, limit);
        const now = Date.now();
        for (const id of ids) {
            const full = path.join(reportDir, `${id}.json`);
            try {
                const stat = fs.statSync(full);
                const data = JSON.parse(fs.readFileSync(full, 'utf8'));
                if (!data || data.finishedAt) continue;
                const refTs = Date.parse(data.startedAt || '') || stat.mtimeMs;
                if (!Number.isFinite(refTs) || (now - refTs) < maxAgeMs) continue;
                const finishedAt = new Date().toISOString();
                for (const stage of data.stages || []) {
                    if (stage && (stage.status === 'running' || stage.status === 'pending')) {
                        stage.status = 'failed';
                        stage.finishedAt = stage.finishedAt || finishedAt;
                        stage.errors = Array.isArray(stage.errors) ? stage.errors : [];
                        stage.errors.push({
                            table: null,
                            part: null,
                            message: 'Proses sinkron terhenti tak terduga (runner restart/crash).'
                        });
                    }
                }
                data.finishedAt = finishedAt;
                const tmp = `${full}.heal.tmp`;
                fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o640 });
                fs.renameSync(tmp, full);
                healed += 1;
            } catch {
                // Skip unreadable/concurrently written report.
            }
        }
    } catch {
        // Ignore heal errors.
    }
    return healed;
}

function pruneStaleSubsetXml(privateRoot, { maxAgeMs = 2 * 3600000 } = {}) {
    if (!privateRoot) return 0;
    let removed = 0;
    const cutoff = Date.now() - maxAgeMs;
    const walk = dir => {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile() && /-subset\d*\.xml$/i.test(entry.name)) {
                try {
                    if (fs.statSync(full).mtimeMs < cutoff) {
                        fs.unlinkSync(full);
                        removed += 1;
                    }
                } catch {}
            }
        }
    };
    walk(privateRoot);
    return removed;
}

module.exports = {
    DEFAULT_MIN_FREE_BYTES,
    EIS_CORE_SYNC_TABLES,
    checkFreeDisk,
    validateSjaPackage,
    isBeforeFailureFatal,
    determineSjaStageStatus,
    prioritizeRetryTables,
    extractXmlTableNamesReadOnly,
    buildTempSubsetXml,
    countXmlTablesReadOnly,
    scanSjaPackagesReadOnly,
    pingSyncTargetsReadOnly,
    readResetResume,
    healOrphanReports,
    pruneStaleSubsetXml
};
