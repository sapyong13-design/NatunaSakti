const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sjaReport, misReport, misEvents, extractMisErrors, isTransientSjaMessage, isTransientSjaNetworkError } = require('./report.cjs');
const { EIS_CORE_SYNC_TABLES, checkFreeDisk, validateSjaPackage, determineSjaStageStatus, countXmlTablesReadOnly, extractXmlTableNamesReadOnly, buildTempSubsetXml, prioritizeRetryTables, pruneStaleSubsetXml } = require('./preflight.cjs');
const { X509Certificate } = require('node:crypto');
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

const activeChildren = new Set();

function execute(command, args, cwd, env, output, limit, onChild = null) {
    return new Promise((resolve, reject) => {
        const log = fs.openSync(output, 'a', 0o600);
        let localChild = null;
        try {
            const child = spawn('/usr/bin/timeout', ['-k', '15s', limit, command, ...args], {
                cwd,
                env,
                detached: process.platform !== 'win32',
                stdio: ['ignore', log, log]
            });
            localChild = child;
            activeChildren.add(child);
            if (typeof onChild === 'function') onChild(child);
            child.once('error', err => {
                if (localChild) activeChildren.delete(localChild);
                if (typeof onChild === 'function') onChild(null);
                reject(err);
            });
            child.once('close', code => {
                if (localChild) activeChildren.delete(localChild);
                if (typeof onChild === 'function') onChild(null);
                resolve(code ?? 1);
            });
        } finally {
            fs.closeSync(log);
        }
    });
}

async function startWarmWineSession(wine, wineEnv) {
    const noop = { env: wineEnv, useDirectWine: false, cleanup() {} };
    if (!fs.existsSync('/usr/bin/Xvfb')) return noop;
    let displayNum = null;
    for (let n = 90; n <= 120; n++) {
        if (!fs.existsSync(`/tmp/.X${n}-lock`)) {
            displayNum = n;
            break;
        }
    }
    if (displayNum === null) return noop;
    const display = `:${displayNum}`;
    let xvfb = null;
    let wineserverBin = null;
    try {
        xvfb = spawn('/usr/bin/Xvfb', [display, '-screen', '0', '1024x768x16', '-nolisten', 'tcp'], {
            stdio: 'ignore'
        });
        xvfb.on('error', () => {});
        const socketPath = `/tmp/.X11-unix/X${displayNum}`;
        let ready = false;
        for (let i = 0; i < 30; i++) {
            if (fs.existsSync(socketPath)) {
                ready = true;
                break;
            }
            if (xvfb.exitCode !== null) break;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (!ready) {
            try { xvfb.kill('SIGTERM'); } catch {}
            return noop;
        }
        const env = { ...wineEnv, DISPLAY: display };
        const candidateServer = path.join(path.dirname(wine), 'wineserver');
        if (fs.existsSync(candidateServer)) {
            wineserverBin = candidateServer;
            try {
                const ws = spawn(wineserverBin, ['-p'], { env, stdio: 'ignore' });
                ws.on('error', () => {});
                ws.unref?.();
            } catch {
                wineserverBin = null;
            }
        }
        return {
            env,
            useDirectWine: true,
            cleanup() {
                if (wineserverBin) {
                    try {
                        const killer = spawn(wineserverBin, ['-k'], { env, stdio: 'ignore' });
                        killer.on('error', () => {});
                    } catch {}
                }
                if (xvfb) {
                    try { xvfb.kill('SIGTERM'); } catch {}
                }
            }
        };
    } catch {
        if (xvfb) {
            try { xvfb.kill('SIGTERM'); } catch {}
        }
        return noop;
    }
}

async function observe(start, log, update, { stallTimeoutMs = 5 * 60 * 1000 } = {}) {
    const tail = logTail(log);
    let error;
    let lastActivityAt = Date.now();
    let stalled = false;
    let localChild = null;
    const record = chunk => {
        if (chunk && chunk.length > 0) lastActivityAt = Date.now();
        update(chunk);
    };
    const timer = setInterval(() => {
        if (error) return;
        try { record(tail()); } catch (failure) { error = failure; }
        if (stallTimeoutMs > 0 && !stalled && localChild && Date.now() - lastActivityAt >= stallTimeoutMs) {
            stalled = true;
            const targetChild = localChild;
            try {
                if (process.platform !== 'win32' && targetChild.pid) {
                    process.kill(-targetChild.pid, 'SIGTERM');
                    const esc = setTimeout(() => {
                        try { process.kill(-targetChild.pid, 'SIGKILL'); } catch {}
                    }, 5000);
                    esc.unref?.();
                } else {
                    targetChild.kill('SIGTERM');
                }
            } catch {
                try { targetChild.kill('SIGTERM'); } catch {}
            }
        }
    }, 250);
    try {
        const code = await start(child => { localChild = child; });
        return { code, stalled };
    } finally {
        localChild = null;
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
    try {
        const certPem = fs.readFileSync(settings.misCert);
        const x509 = new X509Certificate(certPem);
        const expiresMs = Date.parse(x509.validTo);
        if (Number.isFinite(expiresMs)) {
            const daysLeft = (expiresMs - Date.now()) / 86400000;
            if (daysLeft <= 0) {
                throw new Error(`Sertifikat TLS loopback MIS sudah kedaluwarsa (${x509.validTo}). Perbarui sertifikat sebelum menjalankan sinkron.`);
            }
            if (daysLeft < 30) {
                console.warn(`[PERINGATAN] Sertifikat TLS loopback MIS akan kedaluwarsa dalam ${Math.ceil(daysLeft)} hari (${x509.validTo}).`);
            }
        }
    } catch (certErr) {
        if (/kedaluwarsa/.test(certErr?.message || '')) throw certErr;
    }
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
            const { code, stalled } = await observe(onChild => execute(process.execPath, args, misDir, { ...misEnv, SIPP_MIS_URL: url }, misLog, check ? '15m' : '45m', onChild), misLog, update, { stallTimeoutMs: 10 * 60 * 1000 });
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
    const eisCoreMode = process.env.SIPP_SYNC_EIS_CORE === '1';
    const rawTablesFilter = String(process.env.SIPP_SYNC_TABLES || '').trim();
    const selectedSjaTables = targetStage !== 'mis' && rawTablesFilter
        ? rawTablesFilter.split(',').map(s => s.trim()).filter(n => /^[\w]{1,128}$/.test(n))
        : null;
    const effectiveStageTables = (eisCoreMode || selectedSjaTables)
        ? prioritizeRetryTables([
            ...(eisCoreMode ? Array.from(EIS_CORE_SYNC_TABLES) : []),
            ...(selectedSjaTables || [])
        ])
        : null;
    const shouldRunStage = key => selectedStages ? selectedStages.has(key) : (targetStage === 'all' || targetStage === key);
    const stages = [...syncJobs.map(([key]) => key), 'mis'].map(key => ({ key, status: 'pending', errors: [], tables: [] }));
    const run = { id, trigger, mode: eisCoreMode ? 'eis_core' : 'full', startedAt, finishedAt: null, stages };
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
    const hasSjaStage = syncJobs.some(([key]) => shouldRunStage(key));
    const warmWine = hasSjaStage ? await startWarmWineSession(wine, wineEnv) : { env: wineEnv, useDirectWine: false, cleanup() {} };
    const handleStop = () => {
        cancelRequested = true;
        for (const child of Array.from(activeChildren)) {
            try { child.kill('SIGTERM'); } catch {}
        }
        warmWine.cleanup();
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
        row.steps = parts.map(part => {
            const skipByFilter = partsFilter && !partsFilter.has(part);
            const skipForSubset = effectiveStageTables && part !== 'delegasi' && part !== 'job';
            const skipDelegasiForEis = eisCoreMode && !partsFilter && part === 'delegasi';
            return {
                part,
                status: (skipByFilter || skipForSubset || skipDelegasiForEis) ? 'skipped' : 'pending'
            };
        });
        row.errors = [];
        const activeParts = row.steps.filter(s => s.status !== 'skipped').map(s => s.part);
        let expectedTables = null;
        if (effectiveStageTables) {
            const wantedLower = new Set(effectiveStageTables.map(name => name.toLowerCase()));
            let matchedCount = 0;
            for (const part of activeParts) {
                if (part !== 'delegasi' && part !== 'job') continue;
                const names = extractXmlTableNamesReadOnly(path.join(cwd, `${part}.xml`));
                matchedCount += names.filter(name => wantedLower.has(name.toLowerCase())).length;
            }
            expectedTables = matchedCount > 0 ? matchedCount : null;
        } else {
            expectedTables = countXmlTablesReadOnly(cwd, activeParts);
        }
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
        let prevStepStatus = null;
        for (let i = 0; i < row.steps.length; i++) {
            if (cancelRequested) {
                for (let j = i; j < row.steps.length; j++) {
                    if (row.steps[j].status === 'pending') row.steps[j].status = 'skipped';
                }
                break;
            }
            const step = row.steps[i];
            if (step.status === 'skipped') continue;
            if (prevStepStatus !== null && !cancelRequested) {
                const cooldownMs = prevStepStatus === 'ok' ? 800 : 2500;
                await new Promise(resolve => setTimeout(resolve, cooldownMs));
            }
            await observeStep(step, publish, () => syncPart(step.part));
            prevStepStatus = step.status;
        }
        if (cancelRequested) return 'cancelled';
        return determineSjaStageStatus(row.steps, row.tables);

        async function syncPart(part) {
            const sourceXml = path.join(cwd, `${part}.xml`);
            const expectedPartNames = (part === 'delegasi' || part === 'job')
                ? extractXmlTableNamesReadOnly(sourceXml)
                : [];
            const scopedPartNames = (() => {
                if (!effectiveStageTables || (part !== 'delegasi' && part !== 'job')) return expectedPartNames;
                const wantedLower = new Set(effectiveStageTables.map(name => name.toLowerCase()));
                return expectedPartNames.filter(name => wantedLower.has(name.toLowerCase()));
            })();
            const windowsPath = file => `Z:${file.replaceAll('/', '\\')}`;

            const runAttempt = async (attemptIdx, { xmlFile = `${part}.xml`, isSubset = false, replaceOnSuccess = false } = {}) => {
                const suffix = isSubset ? `-subset${attemptIdx}` : (attemptIdx > 0 ? `-retry${attemptIdx}` : '');
                const basename = `${key}-${part}${suffix}`;
                const log = path.join(privateDir, `${basename}.log`);
                const session = path.join(privateDir, `${basename}.xml`);
                let hadError = false;
                let tableCount = 0;
                const progress = {};
                const attemptErrors = [];
                const cmd = warmWine.useDirectWine ? wine : '/usr/bin/xvfb-run';
                const cmdArgs = warmWine.useDirectWine
                    ? ['SJA.exe', xmlFile, `-l${windowsPath(log)}`, `-s${windowsPath(session)}`]
                    : ['-a', wine, 'SJA.exe', xmlFile, `-l${windowsPath(log)}`, `-s${windowsPath(session)}`];
                const { code, stalled } = await observe(onChild => execute(cmd, cmdArgs, cwd, warmWine.env, `${log}.console`, '30m', onChild), log, text => {
                    if (!text) return;
                    row.lastOutputAt = now();
                    const result = sjaReport(text, part, progress);
                    tableCount += result.tables.length;
                    if (result.hadError) row.warning = 'sja';
                    for (const entry of result.tables) {
                        if (replaceOnSuccess && entry.table && !entry.error) {
                            const prevIdx = row.tables.findIndex(item => item.table === entry.table && item.part === part && item.error);
                            if (prevIdx !== -1) {
                                row.tables[prevIdx] = { ...entry, retriedOk: true };
                                row.errors = row.errors.filter(item => !(item.table === entry.table && item.part === part));
                                continue;
                            }
                        }
                        if (replaceOnSuccess && entry.table && entry.error) {
                            const prevIdx = row.tables.findIndex(item => item.table === entry.table && item.part === part && item.error);
                            if (prevIdx !== -1) {
                                row.tables[prevIdx] = { ...entry };
                                continue;
                            }
                        }
                        row.tables.push(entry);
                    }
                    for (const err of result.errors) {
                        attemptErrors.push(err);
                        if (replaceOnSuccess && err.table) {
                            const existingErrIdx = row.errors.findIndex(item => item.table === err.table && item.part === part);
                            if (existingErrIdx !== -1) {
                                row.errors[existingErrIdx] = err;
                                continue;
                            }
                        }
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
                    if (row.errors.length < 50 && !row.errors.some(item => item.message === message && item.table === table && item.part === part)) row.errors.push(errObj);
                    if (table) {
                        const existing = row.tables.find(item => item.table === table && item.part === part);
                        if (existing) {
                            if (replaceOnSuccess || !existing.error) existing.error = message;
                        } else {
                            row.tables.push({ table, part, source: null, target: null, inserted: null, updated: null, deleted: null, error: message });
                        }
                    }
                }
                const needsTables = part === 'job' || part === 'delegasi';
                const failed = stalled || code !== 0 || !fs.existsSync(log) || hadError || /<error(?:\s|>)/i.test(sessionText) || (needsTables && !tableCount);
                if (stalled && attemptIdx > 0 && row.errors.length < 50) {
                    row.errors.push({ table: null, part, message: 'Output log SJA membeku melebihi batas tunggu dan tetap gagal setelah dicoba ulang.' });
                }
                return { failed, stalled, tableCount, attemptErrors };
            };

            const useSubsetMode = Boolean(effectiveStageTables && (part === 'delegasi' || part === 'job'));
            let res;
            if (useSubsetMode) {
                if (!scopedPartNames.length) return 'skipped';
                const initialTempXml = path.join(privateDir, `${key}-${part}-subset0.xml`);
                const builtInitial = buildTempSubsetXml(sourceXml, scopedPartNames, initialTempXml);
                if (!builtInitial.ok) return 'skipped';
                try {
                    res = await runAttempt(0, { xmlFile: windowsPath(initialTempXml), isSubset: true, replaceOnSuccess: true });
                } finally {
                    try { fs.unlinkSync(initialTempXml); } catch {}
                }
            } else {
                res = await runAttempt(0);
            }
            if (!useSubsetMode && !cancelRequested && (res.stalled || (res.failed && res.tableCount === 0 && isTransientSjaNetworkError(res.attemptErrors)))) {
                await new Promise(resolve => setTimeout(resolve, res.stalled ? 1000 : 5000));
                row.errors = row.errors.filter(item => item.part !== part || !isTransientSjaMessage(item.message));
                res = await runAttempt(1);
            }

            if (!cancelRequested && (part === 'delegasi' || part === 'job') && res.failed) {
                const MAX_PASSES = Math.max(1, Math.min(12, Number(process.env.SIPP_SYNC_MAX_RETRIES) || 8));
                const BACKOFF_MS = [8000, 12000, 18000, 25000, 35000, 45000, 60000, 60000];
                const MAX_STAGNANT_PASSES = 3;
                const MAX_RETRY_WINDOW_MS = 12 * 60 * 1000;
                const retryStartedAt = Date.now();
                let stagnantPasses = 0;

                const getPendingRetryTables = () => {
                    const partTables = row.tables.filter(t => t.part === part);
                    const recordedSet = new Set(partTables.map(t => String(t.table || '').toLowerCase()));
                    const transientErrTables = partTables
                        .filter(t => t.error && isTransientSjaMessage(t.error))
                        .map(t => t.table);
                    const missingTables = scopedPartNames.filter(name => !recordedSet.has(name.toLowerCase()));
                    return prioritizeRetryTables([...transientErrTables, ...missingTables]);
                };

                for (let retryPass = 1; retryPass <= MAX_PASSES && !cancelRequested; retryPass++) {
                    const retryList = getPendingRetryTables();
                    if (!retryList.length) break;
                    if ((Date.now() - retryStartedAt) >= MAX_RETRY_WINDOW_MS) break;

                    const tempXml = path.join(privateDir, `${key}-${part}-subset${retryPass}.xml`);
                    const built = buildTempSubsetXml(sourceXml, retryList, tempXml);
                    if (!built.ok) break;

                    await new Promise(resolve => setTimeout(resolve, BACKOFF_MS[retryPass - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]));
                    if (cancelRequested) {
                        try { fs.unlinkSync(tempXml); } catch {}
                        break;
                    }
                    try {
                        await runAttempt(retryPass, { xmlFile: windowsPath(tempXml), isSubset: true, replaceOnSuccess: true });
                    } finally {
                        try { fs.unlinkSync(tempXml); } catch {}
                    }

                    const remainingAfter = getPendingRetryTables();
                    if (remainingAfter.length === 0) break;
                    if (remainingAfter.length < retryList.length) {
                        stagnantPasses = 0;
                    } else {
                        stagnantPasses++;
                        if (stagnantPasses >= MAX_STAGNANT_PASSES) break;
                    }
                }
                const finalPartTables = row.tables.filter(t => t.part === part);
                const finalRecordedSet = new Set(finalPartTables.map(t => String(t.table || '').toLowerCase()));
                const remainingErrs = finalPartTables.some(t => Boolean(t.error));
                const remainingMissing = scopedPartNames.some(name => !finalRecordedSet.has(name.toLowerCase()));
                if (!remainingErrs && !remainingMissing && finalPartTables.length > 0) {
                    row.errors = row.errors.filter(item => item.part !== part || !isTransientSjaMessage(item.message));
                    return 'ok';
                }
                return 'failed';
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
        const extracted = extractMisErrors(text, {
            includeSkipped: code !== 0 || row.tables.some(t => t.outcome === 'skipped'),
            ignoreNoResetSkip: noReset
        });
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
    const sequenceOptions = process.env.SIPP_SYNC_SEQUENTIAL === '1' ? {} : { waves: [[0, 2], [1, 3]] };
    try {
        process.exitCode = await sequence(run, planned, publish, (key, error) => console.error(`${key}: ${error.message}`), sequenceOptions);
    } finally {
        warmWine.cleanup();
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
            pruneStaleSubsetXml(privateRoot);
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
