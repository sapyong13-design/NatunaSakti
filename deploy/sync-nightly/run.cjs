const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sjaReport, misReport, misEvents, extractMisErrors, isTransientSjaNetworkError } = require('./report.cjs');
const { checkFreeDisk, validateSjaPackage, determineSjaStageStatus, countXmlTablesReadOnly } = require('./preflight.cjs');
const logTail = require('./logTail.cjs');
const startMisLoopback = require('./mis-loopback.cjs');
const sequence = require('./sequence.cjs');
const observeStep = require('./step.cjs');

process.umask(0o077);
const root = process.env.SIPP_SYNC_HOME || __dirname;
const check = process.argv[2] === '--check';
const noReset = process.argv[2] === '--no-reset';
const syncJobs = [
    ['ma', 'Sinkron to MA', ['before', 'delegasi', 'job', 'after']],
    ['pt', 'Sinkron to PT-Kepri', ['before', 'delegasi', 'job', 'after']],
    ['web', 'Sinkron Web', ['before', 'job', 'after']]
];
const now = () => new Date().toISOString();

function readPrivateJson(filename) {
    const fd = fs.openSync(path.join(root, 'config', filename), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw new Error(`${filename} harus milik akun runner dengan izin 0600.`);
        return JSON.parse(fs.readFileSync(fd, 'utf8'));
    } finally {
        fs.closeSync(fd);
    }
}

let activeChildProcess = null;

function execute(command, args, cwd, env, output, limit) {
    return new Promise((resolve, reject) => {
        const log = fs.openSync(output, 'a', 0o600);
        try {
            const child = spawn('/usr/bin/timeout', ['-k', '15s', limit, command, ...args], { cwd, env, stdio: ['ignore', log, log] });
            activeChildProcess = child;
            child.once('error', err => {
                if (activeChildProcess === child) activeChildProcess = null;
                reject(err);
            });
            child.once('close', code => {
                if (activeChildProcess === child) activeChildProcess = null;
                resolve(code ?? 1);
            });
        } finally {
            fs.closeSync(log);
        }
    });
}

async function observe(start, log, update, { stallTimeoutMs = 5 * 60 * 1000 } = {}) {
    const tail = logTail(log);
    let error;
    let lastActivityAt = Date.now();
    let stalled = false;
    const record = chunk => {
        if (chunk && chunk.length > 0) lastActivityAt = Date.now();
        update(chunk);
    };
    const timer = setInterval(() => {
        if (error) return;
        try { record(tail()); } catch (failure) { error = failure; }
        if (stallTimeoutMs > 0 && !stalled && activeChildProcess && Date.now() - lastActivityAt >= stallTimeoutMs) {
            stalled = true;
            try { activeChildProcess.kill('SIGTERM'); } catch {}
        }
    }, 250);
    try {
        const code = await start();
        return { code, stalled };
    } finally {
        clearInterval(timer);
        if (error) throw error;
        record(tail(true));
    }
}

async function main() {
    const settings = readPrivateJson('settings.json');
    const wine = settings.wine;
    fs.accessSync(wine, fs.constants.X_OK);
    for (const [, folder, parts] of syncJobs) {
        for (const name of ['SJA.exe', ...parts.map(part => `${part}.xml`)]) fs.accessSync(path.join(root, 'jobs', folder, name));
    }
    const misDir = path.join(root, 'mis');
    fs.accessSync(path.join(misDir, 'auto-sinkron.mjs'));
    for (const filename of [settings.misKey, settings.misCert]) fs.accessSync(filename, fs.constants.R_OK);
    const env = { ...process.env, TZ: 'Asia/Jakarta' };
    delete env.FORCE_COLOR;
    delete env.NODE_TLS_REJECT_UNAUTHORIZED;
    delete env.SIPP_USER;
    delete env.SIPP_PASS;
    const wineEnv = { ...env, WINEPREFIX: path.join(root, 'wine-prefix'), WINEDEBUG: '-all' };
    const misEnv = { ...env, NODE_EXTRA_CA_CERTS: settings.misCert };
    if (!check && !noReset) {
        const auth = readPrivateJson('mis-admin.json');
        if (typeof auth.username !== 'string' || !auth.username || typeof auth.password !== 'string' || !auth.password) throw new Error('Isi akun Administrator SIPP di mis-admin.json.');
        misEnv.SIPP_USER = auth.username;
        misEnv.SIPP_PASS = auth.password;
    }
    const startedAt = now();
    const id = startedAt.replace(/[:.]/g, '-');
    const privateDir = path.join(root, 'private', id);
    fs.mkdirSync(privateDir, { recursive: true, mode: 0o700 });
    const misLog = path.join(privateDir, 'mis.log');
    async function executeMis(update = () => {}) {
        const { server, url } = await startMisLoopback({ key: settings.misKey, cert: settings.misCert, readOnly: check });
        try {
            const args = ['--import', path.join(__dirname, 'mis-launch.mjs'), 'auto-sinkron.mjs'];
            if (check) args.push('--dry-run');
            if (noReset) args.push('--no-reset');
            const rawTables = String(process.env.SIPP_SYNC_TABLES || '').trim();
            if (rawTables && /^[a-zA-Z0-9_,]+$/.test(rawTables)) args.push(`--only=${rawTables}`);
            if (process.env.SIPP_SYNC_EIS_CORE === '1') args.push('--eis-core');
            if (!check && !noReset && process.env.SIPP_SYNC_FORCE_RESET === '1') args.push('--force-reset');
            const { code, stalled } = await observe(() => execute(process.execPath, args, misDir, { ...misEnv, SIPP_MIS_URL: url }, misLog, check ? '15m' : '45m'), misLog, update, { stallTimeoutMs: 10 * 60 * 1000 });
            if (stalled) throw new Error('Proses MIS membeku melebihi batas tunggu.');
            return { code, text: fs.readFileSync(misLog, 'utf8') };
        } finally {
            await new Promise(resolve => {
                server.close(resolve);
                server.closeAllConnections();
            });
        }
    }
    if (check) {
        for (const [key, folder] of syncJobs) {
            const log = path.join(privateDir, `${key}-startup.log`);
            // No XML argument: exercise Wine and SJA without connecting to either database.
            await execute('/usr/bin/xvfb-run', ['-a', wine, 'SJA.exe'], path.join(root, 'jobs', folder), wineEnv, log, '30s');
            if (!fs.readFileSync(log, 'utf8').includes('SQLyog Job Agent Version')) throw new Error(`SJA ${key} tidak dapat dijalankan; cek log privat ${id}.`);
        }
        const { code, text } = await executeMis();
        if (code !== 0 || !/DRY-RUN selesai|Semua tabel target sudah sinkron\./.test(text)) throw new Error(`Dry-run MIS gagal; cek log privat ${id}.`);
        console.log(`Dry-run MIS selesai tanpa pengiriman. Log privat: ${id}`);
        return;
    }

    const reportDir = path.join(root, 'reports');
    fs.accessSync(reportDir, fs.constants.W_OK);
    const reportPath = path.join(reportDir, `${id}.json`);
    const trigger = process.env.SIPP_SYNC_TRIGGER === 'manual' ? 'manual' : 'cron';
    const targetStage = ['ma', 'pt', 'web', 'mis'].includes(process.env.SIPP_SYNC_STAGE) ? process.env.SIPP_SYNC_STAGE : 'all';
    const rawStagesEnv = String(process.env.SIPP_SYNC_STAGES || '').trim();
    const selectedStages = rawStagesEnv
        ? new Set(rawStagesEnv.split(',').map(s => s.trim()).filter(k => ['ma', 'pt', 'web', 'mis'].includes(k)))
        : null;
    const rawPartsEnv = String(process.env.SIPP_SYNC_PARTS || '').trim();
    const partsFilter = rawPartsEnv
        ? new Set(rawPartsEnv.split(',').map(s => s.trim()).filter(p => ['before', 'delegasi', 'job', 'after'].includes(p)))
        : null;
    const shouldRunStage = key => selectedStages ? selectedStages.has(key) : (targetStage === 'all' || targetStage === key);
    const stages = [...syncJobs.map(([key]) => key), 'mis'].map(key => ({ key, status: 'pending', errors: [], tables: [] }));
    const run = { id, trigger, startedAt, finishedAt: null, stages };
    function publish() {
        fs.writeFileSync(`${reportPath}.tmp`, JSON.stringify(run), { mode: 0o600 });
        fs.chmodSync(`${reportPath}.tmp`, 0o640);
        fs.renameSync(`${reportPath}.tmp`, reportPath);
    }

    const disk = checkFreeDisk(reportDir);
    if (!disk.ok) {
        const msg = `Ruang disk partisi sinkron tersisa ${disk.freeMb} MB (< 1024 MB). Bersihkan disk sebelum menjalankan sinkron.`;
        for (const s of stages) {
            s.status = 'failed';
            s.errors = [{ table: null, part: null, message: msg }];
        }
        run.finishedAt = now();
        publish();
        console.error(msg);
        process.exitCode = 1;
        return;
    }

    let cancelRequested = false;
    const handleStop = () => {
        cancelRequested = true;
        if (activeChildProcess) {
            try { activeChildProcess.kill('SIGTERM'); } catch {}
        }
        for (const s of run.stages) {
            if (s.status === 'running' || s.status === 'pending') s.status = 'cancelled';
        }
        run.finishedAt = now();
        try { publish(); } catch {}
        process.exit(130);
    };
    process.once('SIGTERM', handleStop);
    process.once('SIGINT', handleStop);

    const actions = syncJobs.map(([key, folder, parts]) => async row => {
        const cwd = path.join(root, 'jobs', folder);
        row.steps = parts.map(part => ({
            part,
            status: partsFilter && !partsFilter.has(part) ? 'skipped' : 'pending'
        }));
        row.errors = [];
        const activeParts = row.steps.filter(s => s.status !== 'skipped').map(s => s.part);
        const expectedTables = countXmlTablesReadOnly(cwd, activeParts);
        if (expectedTables) row.expectedTables = expectedTables;
        const preflight = validateSjaPackage(cwd, activeParts);
        if (!preflight.ok) {
            for (const issue of preflight.issues) {
                if (row.errors.length < 50) row.errors.push({ table: null, part: null, message: issue.message });
            }
            for (const step of row.steps) step.status = 'skipped';
            publish();
            return 'failed';
        }
        for (let i = 0; i < row.steps.length; i++) {
            if (cancelRequested) {
                for (let j = i; j < row.steps.length; j++) {
                    if (row.steps[j].status === 'pending') row.steps[j].status = 'skipped';
                }
                break;
            }
            const step = row.steps[i];
            if (step.status === 'skipped') continue;
            await observeStep(step, publish, () => syncPart(step.part));
        }
        if (cancelRequested) return 'cancelled';
        return determineSjaStageStatus(row.steps);

        async function syncPart(part) {
            const runAttempt = async attemptIdx => {
                const suffix = attemptIdx > 0 ? `-retry${attemptIdx}` : '';
                const basename = `${key}-${part}${suffix}`;
                const log = path.join(privateDir, `${basename}.log`);
                const session = path.join(privateDir, `${basename}.xml`);
                const windowsPath = file => `Z:${file.replaceAll('/', '\\')}`;
                let hadError = false;
                let tableCount = 0;
                const progress = {};
                const attemptErrors = [];
                const { code, stalled } = await observe(() => execute('/usr/bin/xvfb-run', ['-a', wine, 'SJA.exe', `${part}.xml`, `-l${windowsPath(log)}`, `-s${windowsPath(session)}`], cwd, wineEnv, `${log}.console`, '30m'), log, text => {
                    if (!text) return;
                    row.lastOutputAt = now();
                    const result = sjaReport(text, part, progress);
                    tableCount += result.tables.length;
                    if (result.hadError) row.warning = 'sja';
                    row.tables.push(...result.tables);
                    for (const err of result.errors) {
                        attemptErrors.push(err);
                        if (row.errors.length < 50) row.errors.push(err);
                    }
                    hadError ||= result.hadError;
                    publish();
                });
                const sessionText = fs.existsSync(session) ? fs.readFileSync(session, 'utf8') : '';
                for (const match of sessionText.matchAll(/<error(?:\s+table="([^"]*)")?[^>]*>([^<]+)<\/error>/gi)) {
                    const table = match[1] ? match[1].replace(/[^\w]/g, '') || null : null;
                    const message = match[2].replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 300);
                    if (!message) continue;
                    const errObj = { table, part, message };
                    attemptErrors.push(errObj);
                    if (row.errors.length < 50 && !row.errors.some(item => item.message === message && item.table === table)) row.errors.push(errObj);
                    if (table) {
                        const existing = row.tables.find(item => item.table === table && item.part === part);
                        if (existing) existing.error ||= message;
                        else row.tables.push({ table, part, source: null, target: null, inserted: null, updated: null, deleted: null, error: message });
                    }
                }
                const needsTables = part === 'job' || part === 'delegasi';
                const failed = stalled || code !== 0 || !fs.existsSync(log) || hadError || /<error(?:\s|>)/i.test(sessionText) || (needsTables && !tableCount);
                if (stalled && attemptIdx > 0 && row.errors.length < 50) {
                    row.errors.push({ table: null, part, message: 'Output log SJA membeku melebihi batas tunggu dan tetap gagal setelah dicoba ulang.' });
                }
                return { failed, stalled, tableCount, attemptErrors };
            };

            let res = await runAttempt(0);
            if (!cancelRequested && (res.stalled || (res.failed && res.tableCount === 0 && isTransientSjaNetworkError(res.attemptErrors)))) {
                await new Promise(resolve => setTimeout(resolve, res.stalled ? 1000 : 5000));
                res = await runAttempt(1);
            }
            return res.failed ? 'failed' : 'ok';
        }
    });
    const misAction = async row => {
        row.events = [];
        row.errors = [];
        const { code, text } = await executeMis(chunk => {
            if (!chunk) return;
            row.lastOutputAt = now();
            const totalMatch = chunk.match(/\[(\d+)\/(\d+)\]/);
            if (totalMatch) {
                const parsedTotal = Number(totalMatch[2]);
                if (Number.isSafeInteger(parsedTotal) && parsedTotal > 0) row.expectedTables = parsedTotal;
            }
            row.events.push(...misEvents(chunk));
            publish();
        });
        row.tables = misReport(text);
        const extracted = extractMisErrors(text, { includeSkipped: code !== 0 || row.tables.some(t => t.outcome === 'skipped') });
        for (const err of extracted) {
            if (row.errors.length < 50 && !row.errors.some(item => item.message === err.message && item.table === err.table)) {
                row.errors.push(err);
            }
        }
        if (code !== 0) {
            return 'failed';
        }
        if (!row.tables.length && !text.includes('Semua tabel target sudah sinkron.')) return 'failed';
        if (row.tables.some(table => table.outcome !== 'accepted' || (table.comparable && table.local !== table.after))) return 'partial';
        return 'ok';
    };
    const planned = [
        ...syncJobs.map(([key], index) => shouldRunStage(key) ? actions[index] : null),
        shouldRunStage('mis') ? misAction : null
    ];
    try {
        process.exitCode = await sequence(run, planned, publish, (key, error) => console.error(`${key}: ${error.message}`));
    } finally {
        pruneOldRuns(reportDir, path.join(root, 'private'), { maxAgeDays: 30, keepMin: 100 });
    }
}

function pruneOldRuns(reportDir, privateRoot, { maxAgeDays = 30, keepMin = 100 } = {}) {
    try {
        const cutoff = Date.now() - maxAgeDays * 86400000;
        const jsonIds = fs.readdirSync(reportDir, { withFileTypes: true })
            .filter(e => e.isFile() && e.name.endsWith('.json'))
            .map(e => ({ name: e.name, full: path.join(reportDir, e.name), mtimeMs: fs.statSync(path.join(reportDir, e.name)).mtimeMs }))
            .sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (let i = keepMin; i < jsonIds.length; i++) {
            if (jsonIds[i].mtimeMs < cutoff) {
                try { fs.unlinkSync(jsonIds[i].full); } catch {}
            }
        }
        if (fs.existsSync(privateRoot)) {
            const privDirs = fs.readdirSync(privateRoot, { withFileTypes: true })
                .filter(e => e.isDirectory())
                .map(e => ({ full: path.join(privateRoot, e.name), mtimeMs: fs.statSync(path.join(privateRoot, e.name)).mtimeMs }))
                .sort((a, b) => b.mtimeMs - a.mtimeMs);
            for (let i = keepMin; i < privDirs.length; i++) {
                if (privDirs[i].mtimeMs < cutoff) {
                    try { fs.rmSync(privDirs[i].full, { recursive: true, force: true }); } catch {}
                }
            }
        }
    } catch {
        // Ignore retention cleanup errors.
    }
}

if ((process.argv.length > 2 && !check && !noReset) || process.argv.length > 3) throw new Error('Gunakan tanpa argumen, --check, atau --no-reset.');
main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
