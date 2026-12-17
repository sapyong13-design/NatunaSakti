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

function determineSjaStageStatus(steps = []) {
    if (!Array.isArray(steps) || steps.length === 0) return 'failed';
    const executed = steps.filter(s => s.status !== 'skipped');
    if (executed.length === 0) return 'skipped';
    const dataSteps = executed.filter(s => s.part === 'job' || s.part === 'delegasi');
    const bookkeepingSteps = executed.filter(s => s.part === 'before' || s.part === 'after');
    if (dataSteps.length > 0) {
        if (dataSteps.some(s => s.status !== 'ok')) return 'failed';
        if (bookkeepingSteps.some(s => s.status === 'failed')) return 'partial';
        return 'ok';
    }
    return executed.some(s => s.status === 'failed') ? 'failed' : 'ok';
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
            res.resume();
            const code = res.statusCode || 0;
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

async function pingSyncTargetsReadOnly({ jobsDir, misDir, misUrl = null, timeoutMs = 3500, probeFn = null } = {}) {
    const probe = typeof probeFn === 'function' ? probeFn : defaultProbeTarget;
    const specs = [];
    for (const [key, folder] of SJA_PACKAGE_DEFS) {
        if (!jobsDir) {
            specs.push({ key, spec: { mode: 'unconfigured', detail: 'Folder paket sinkron belum dikonfigurasi.' } });
        } else {
            specs.push({ key, spec: extractSjaTargetSpecReadOnly(path.join(jobsDir, folder, 'job.xml')) });
        }
    }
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
    specs.push({
        key: 'mis',
        spec: resolvedMisUrl
            ? { mode: 'http', url: resolvedMisUrl }
            : { mode: 'unconfigured', detail: 'Endpoint MIS belum dikonfigurasi.' }
    });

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

module.exports = {
    DEFAULT_MIN_FREE_BYTES,
    checkFreeDisk,
    validateSjaPackage,
    isBeforeFailureFatal,
    determineSjaStageStatus,
    countXmlTablesReadOnly,
    scanSjaPackagesReadOnly,
    pingSyncTargetsReadOnly
};
