const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sjaReport, misReport, misEvents, extractMisErrors, isTransientSjaNetworkError } = require('./report.cjs');
const { checkFreeDisk, validateSjaPackage, determineSjaStageStatus, countXmlTablesReadOnly, scanSjaPackagesReadOnly, pingSyncTargetsReadOnly } = require('./preflight.cjs');
const logTail = require('./logTail.cjs');
const sequence = require('./sequence.cjs');
const observeStep = require('./step.cjs');

const jobs = [
    ['ma', 'Sinkron to MA'],
    ['pt', 'Sinkron to PT-Kepri'],
    ['web', 'Sinkron Web']
];

function killProcessTree(child) {
    if (!child) return;
    try {
        if (process.platform === 'win32' && child.pid) {
            const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
            killer.on('error', () => {
                try { child.kill(); } catch {}
            });
            return;
        }
        child.kill('SIGTERM');
    } catch {
        try { child.kill(); } catch {}
    }
}

function execute(command, args, cwd, env, file, timeoutMs = 1800000, onChild = null) {
    return new Promise((resolve, reject) => {
        const fd = fs.openSync(file, 'a');
        let timer = null;
        try {
            const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', fd, fd] });
            if (typeof onChild === 'function') onChild(child);
            if (timeoutMs > 0) {
                timer = setTimeout(() => {
                    killProcessTree(child);
                }, timeoutMs);
                if (typeof timer.unref === 'function') timer.unref();
            }
            child.once('error', err => {
                if (timer) clearTimeout(timer);
                if (typeof onChild === 'function') onChild(null);
                reject(err);
            });
            child.once('close', code => {
                if (timer) clearTimeout(timer);
                if (typeof onChild === 'function') onChild(null);
                resolve(code ?? 1);
            });
        } finally {
            fs.closeSync(fd);
        }
    });
}

function rotateOversizedJobLog(jobLogPath, archiveDir, key, maxBytes = 20 * 1024 * 1024) {
    try {
        if (!fs.existsSync(jobLogPath)) return false;
        const st = fs.statSync(jobLogPath);
        if (st.size <= maxBytes) return false;
        fs.mkdirSync(archiveDir, { recursive: true });
        const archivePath = path.join(archiveDir, `${key}-job-archived-${Date.now()}.log`);
        fs.copyFileSync(jobLogPath, archivePath);
        fs.truncateSync(jobLogPath, 0);
        return true;
    } catch {
        return false;
    }
}

function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return err?.code === 'EPERM';
    }
}

function pruneOldWindowsRuns(reportDir, privateRoot, { maxAgeDays = 30, keepMin = 100 } = {}) {
    try {
        const cutoff = Date.now() - maxAgeDays * 86400000;
        const jsonFiles = fs.readdirSync(reportDir, { withFileTypes: true })
            .filter(e => e.isFile() && e.name.endsWith('.json'))
            .map(e => ({ full: path.join(reportDir, e.name), mtimeMs: fs.statSync(path.join(reportDir, e.name)).mtimeMs }))
            .sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (let i = keepMin; i < jsonFiles.length; i++) {
            if (jsonFiles[i].mtimeMs < cutoff) {
                try { fs.unlinkSync(jsonFiles[i].full); } catch {}
            }
        }
        if (fs.existsSync(privateRoot)) {
            const dirs = fs.readdirSync(privateRoot, { withFileTypes: true })
                .filter(e => e.isDirectory())
                .map(e => ({ full: path.join(privateRoot, e.name), mtimeMs: fs.statSync(path.join(privateRoot, e.name)).mtimeMs }))
                .sort((a, b) => b.mtimeMs - a.mtimeMs);
            for (let i = keepMin; i < dirs.length; i++) {
                if (dirs[i].mtimeMs < cutoff) {
                    try { fs.rmSync(dirs[i].full, { recursive: true, force: true }); } catch {}
                }
            }
        }
    } catch {
        // Ignore retention cleanup errors.
    }
}

function parseBatSteps(cwd) {
    const bat = fs.readFileSync(path.join(cwd, 'job.bat'), 'utf8');
    const steps = [];
    for (const rawLine of bat.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^(@?echo\b|@?rem\b|::)/i.test(line)) continue;
        const match = line.match(/^@?"SJA\.exe"\s+"(before|delegasi|job|after)\.xml"\s+-l"job\.log"\s+-s"session\.xml"?$/i);
        if (!match || steps.includes(match[1].toLowerCase())) return null;
        steps.push(match[1].toLowerCase());
    }
    if (!steps.length || !fs.existsSync(path.join(cwd, 'SJA.exe'))) return null;
    return steps;
}

function createWindowsSync({ directory, jobsDir, misDir, runStep = execute, onComplete = null, stallTimeoutMs = null, retryDelayMs = null }) {
    const privateDir = path.join(path.dirname(directory), 'manual-sync-private');
    const lock = path.join(privateDir, 'run.lock');
    const strictPreflight = runStep === execute;
    const effectiveStallMs = stallTimeoutMs != null ? Number(stallTimeoutMs) : (strictPreflight ? 5 * 60 * 1000 : 0);
    const effectiveRetryDelayMs = retryDelayMs != null ? Number(retryDelayMs) : null;
    const env = { ...process.env };
    for (const key of ['FORCE_COLOR', 'NODE_OPTIONS', 'SIPP_USER', 'SIPP_PASS']) delete env[key];
    let activeId = null;
    let activeChild = null;
    let cancelRequested = false;
    let activeRun = null;
    let activePublish = null;

    function cancel() {
        if (!activeId) return null;
        const cancelledId = activeId;
        cancelRequested = true;
        if (activeChild) killProcessTree(activeChild);
        if (activeRun) {
            for (const s of activeRun.stages || []) {
                if (s.status === 'running' || s.status === 'pending') s.status = 'cancelled';
            }
            activeRun.finishedAt = new Date().toISOString();
            try { activePublish?.(); } catch {}
        }
        return { cancelled: true, id: cancelledId };
    }

    function clearStaleLock() {
        if (activeId !== null || !fs.existsSync(lock)) return;
        try {
            const stat = fs.statSync(lock);
            const raw = fs.readFileSync(lock, 'utf8').trim();
            const ageMs = Date.now() - stat.mtimeMs;
            if (!raw) {
                if (ageMs > 2 * 3600000) fs.unlinkSync(lock);
                return;
            }
            const parsed = JSON.parse(raw);
            if (!isPidAlive(Number(parsed?.pid)) || ageMs > 4 * 3600000) {
                fs.unlinkSync(lock);
            }
        } catch {
            // Leave unreadable or concurrently modified lock alone unless clearly expired.
        }
    }

    function start(stage = 'all', options = {}) {
        const targetStage = ['all', 'ma', 'pt', 'web', 'mis'].includes(stage) ? stage : null;
        if (!targetStage) throw new Error('Tahap sinkron tidak dikenal.');
        const allowReset = targetStage === 'mis' && options?.reset === true;
        if (options?.reset && targetStage !== 'mis') throw new Error('Reset MIS hanya dapat dijalankan pada tahap MIS Badilum.');
        const selectedStages = Array.isArray(options?.stages) && options.stages.length > 0
            ? new Set(options.stages.filter(k => ['ma', 'pt', 'web', 'mis'].includes(k)))
            : null;
        const partsFilter = Array.isArray(options?.parts) && options.parts.length > 0
            ? new Set(options.parts.filter(p => ['before', 'delegasi', 'job', 'after'].includes(p)))
            : null;
        const shouldRunStage = key => selectedStages ? selectedStages.has(key) : (targetStage === 'all' || targetStage === key);
        clearStaleLock();
        if (activeId || fs.existsSync(lock)) return null;
        for (const [key, folder] of jobs) {
            if (!shouldRunStage(key)) continue;
            fs.accessSync(path.join(jobsDir, folder, 'job.bat'), fs.constants.R_OK);
        }
        if (shouldRunStage('mis')) {
            for (const file of ['auto-sinkron.mjs', 'config.json']) fs.accessSync(path.join(misDir, file), fs.constants.R_OK);
        }
        fs.mkdirSync(directory, { recursive: true });
        fs.mkdirSync(privateDir, { recursive: true });
        if (strictPreflight) {
            const disk = checkFreeDisk(directory);
            if (!disk.ok) {
                throw new Error(`Ruang disk tersisa ${disk.freeMb} MB (< 1024 MB). Kosongkan ruang disk terlebih dahulu.`);
            }
        }
        try {
            const lockFd = fs.openSync(lock, 'wx');
            try {
                fs.writeFileSync(lockFd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
            } finally {
                fs.closeSync(lockFd);
            }
        } catch (error) {
            if (error.code === 'EEXIST') return null;
            throw error;
        }
        try {
            const startedAt = new Date().toISOString();
            const id = startedAt.replace(/[:.]/g, '-');
            const work = path.join(privateDir, id);
            fs.mkdirSync(work);
            const report = path.join(directory, `${id}.json`);
            const run = { id, trigger: 'manual', startedAt, finishedAt: null, stages: [...jobs.map(([key]) => key), 'mis'].map(key => ({ key, status: 'pending', errors: [], tables: [] })) };
            const tmp = `${report}.tmp`;
            let pendingWrite;
            const fileInUse = error => ['EPERM', 'EBUSY', 'EACCES'].includes(error.code);
            function writeReport() {
                fs.writeFileSync(tmp, JSON.stringify(run));
                fs.renameSync(tmp, report);
            }
            function publish() {
                if (pendingWrite) return;
                try {
                    writeReport();
                } catch (error) {
                    if (!fileInUse(error)) throw error;
                    // Windows can refuse replacement while a reader holds the destination.
                    pendingWrite = (async () => {
                        for (let attempt = 0; ; attempt++) {
                            await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
                            try { return writeReport(); } catch (failure) {
                                if (!fileInUse(failure) || attempt === 3) throw failure;
                            }
                        }
                    })().finally(() => { pendingWrite = null; });
                    void pendingWrite.catch(error => console.error('[SINKRON MANUAL] Gagal menerbitkan laporan:', error.code ?? error.name));
                }
            }
            let lastObserveStalled = false;
            async function observe(command, args, cwd, childEnv, output, watchFile, read, update, timeoutMs = 1800000) {
                let readError;
                let lastActivityAt = Date.now();
                let stalled = false;
                lastObserveStalled = false;
                const recordUpdate = chunk => {
                    if (chunk && chunk.length > 0) lastActivityAt = Date.now();
                    return update(chunk);
                };
                const poll = () => {
                    if (readError) return;
                    try { recordUpdate(read()); } catch (error) { readError = error; }
                };
                let watcher = null;
                try {
                    const targetName = path.basename(watchFile).toLowerCase();
                    watcher = fs.watch(path.dirname(watchFile), (_, changed) => {
                        if (!changed || String(changed).toLowerCase() === targetName) poll();
                    });
                    watcher.on('error', () => {});
                } catch {}
                const pollIntervalMs = effectiveStallMs > 0 ? Math.max(20, Math.min(200, Math.floor(effectiveStallMs / 3))) : 200;
                const timer = setInterval(() => {
                    poll();
                    if (effectiveStallMs > 0 && !stalled && Date.now() - lastActivityAt >= effectiveStallMs) {
                        stalled = true;
                        if (activeChild) killProcessTree(activeChild);
                    }
                }, pollIntervalMs);
                let code;
                try {
                    code = await runStep(command, args, cwd, childEnv, output, timeoutMs, child => {
                        activeChild = child;
                    });
                } finally {
                    activeChild = null;
                    lastObserveStalled = stalled;
                    if (watcher) watcher.close();
                    clearInterval(timer);
                    if (!readError) recordUpdate(read(true));
                }
                if (readError) throw readError;
                return code;
            }
            function mergeReport(row, result, part) {
                if (result.tables.length) row.tables.push(...result.tables);
                for (const err of result.errors) {
                    if (row.errors.length < 50 && !row.errors.some(item => item.message === err.message && item.table === err.table && item.part === err.part)) {
                        row.errors.push(err);
                    }
                    if (err.table) {
                        const existing = row.tables.find(item => item.table === err.table && item.part === part);
                        if (existing) existing.error ||= err.message;
                    }
                }
                if (result.hadError) row.warning = 'sja';
            }
            const actions = jobs.map(([key, folder]) => async row => {
                row.errors = [];
                const cwd = path.join(jobsDir, folder);
                const steps = parseBatSteps(cwd);
                if (!steps) {
                    const log = path.join(cwd, 'job.log');
                    const offset = fs.existsSync(log) ? fs.statSync(log).size : 0;
                    let failed = false;
                    const progress = {};
                    const code = await observe(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'job.bat'], cwd, env,
                        path.join(work, `${key}.console`), log, logTail(log, offset), text => {
                            if (!text) return;
                            row.lastOutputAt = new Date().toISOString();
                            const result = sjaReport(text, undefined, progress);
                            mergeReport(row, result);
                            failed ||= result.hadError;
                            publish();
                        });
                    return code !== 0 || failed || !row.tables.length ? 'failed' : 'ok';
                }
                row.steps = steps.map(part => ({
                    part,
                    status: partsFilter && !partsFilter.has(part) ? 'skipped' : 'pending'
                }));
                const activeParts = row.steps.filter(s => s.status !== 'skipped').map(s => s.part);
                const expectedTables = countXmlTablesReadOnly(cwd, activeParts);
                if (expectedTables) row.expectedTables = expectedTables;
                if (strictPreflight) {
                    const preflight = validateSjaPackage(cwd, activeParts);
                    if (!preflight.ok) {
                        for (const issue of preflight.issues) {
                            if (row.errors.length < 50) row.errors.push({ table: null, part: null, message: issue.message });
                        }
                        for (const step of row.steps) step.status = 'skipped';
                        publish();
                        return 'failed';
                    }
                }
                publish();
                for (let i = 0; i < row.steps.length; i++) {
                    if (cancelRequested) {
                        for (let j = i; j < row.steps.length; j++) row.steps[j].status = 'skipped';
                        return 'cancelled';
                    }
                    const step = row.steps[i];
                    if (step.status === 'skipped') continue;
                    await observeStep(step, publish, () => syncPart(step.part));
                    if (cancelRequested) {
                        for (let j = i + 1; j < row.steps.length; j++) row.steps[j].status = 'skipped';
                        return 'cancelled';
                    }
                }
                return determineSjaStageStatus(row.steps);

                async function syncPart(part) {
                    const runAttempt = async attemptIdx => {
                        const suffix = attemptIdx > 0 ? `-retry${attemptIdx}` : '';
                        const stepLog = path.join(work, `${key}-${part}${suffix}.log`);
                        const stepSession = path.join(work, `${key}-${part}${suffix}.xml`);
                        const stepConsole = path.join(work, `${key}-${part}${suffix}.console`);
                        let hadError = false;
                        let tableCount = 0;
                        const progress = {};
                        const attemptErrors = [];
                        const code = await observe(
                            path.join(cwd, 'SJA.exe'),
                            [`${part}.xml`, `-l${stepLog}`, `-s${stepSession}`],
                            cwd,
                            env,
                            stepConsole,
                            stepLog,
                            logTail(stepLog),
                            text => {
                                if (!text) return;
                                row.lastOutputAt = new Date().toISOString();
                                const result = sjaReport(text, part, progress);
                                tableCount += result.tables.length;
                                for (const err of result.errors) attemptErrors.push(err);
                                mergeReport(row, result, part);
                                hadError ||= result.hadError;
                                publish();
                            }
                        );
                        if (fs.existsSync(stepLog)) {
                            try {
                                const logBody = fs.readFileSync(stepLog, 'utf8');
                                if (logBody) {
                                    const jobLogPath = path.join(cwd, 'job.log');
                                    rotateOversizedJobLog(jobLogPath, privateDir, key);
                                    fs.appendFileSync(jobLogPath, `${logBody.endsWith('\n') ? logBody : `${logBody}\r\n`}`);
                                }
                            } catch {}
                        }
                        const sessionText = fs.existsSync(stepSession) ? fs.readFileSync(stepSession, 'utf8') : '';
                        for (const match of sessionText.matchAll(/<error(?:\s+table="([^"]*)")?[^>]*>([^<]+)<\/error>/gi)) {
                            const table = match[1] ? match[1].replace(/[^\w]/g, '') || null : null;
                            const message = match[2].replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 300);
                            if (!message) continue;
                            const errObj = { table, part, message };
                            attemptErrors.push(errObj);
                            if (row.errors.length < 50 && !row.errors.some(item => item.message === message && item.table === table)) {
                                row.errors.push(errObj);
                            }
                            if (table) {
                                const existing = row.tables.find(item => item.table === table && item.part === part);
                                if (existing) existing.error ||= message;
                                else row.tables.push({ table, part, source: null, target: null, inserted: null, updated: null, deleted: null, error: message });
                            }
                        }
                        if ((code !== 0 || !row.errors.length) && fs.existsSync(stepConsole)) {
                            const conReport = sjaReport(fs.readFileSync(stepConsole, 'utf8'), part);
                            if (conReport.errors.length) {
                                for (const err of conReport.errors) {
                                    attemptErrors.push(err);
                                    if (row.errors.length < 50 && !row.errors.some(item => item.message === err.message && item.table === err.table)) {
                                        row.errors.push(err);
                                    }
                                    if (err.table) {
                                        const existing = row.tables.find(item => item.table === err.table && item.part === part);
                                        if (existing) existing.error ||= err.message;
                                        else row.tables.push({ table: err.table, part, source: null, target: null, inserted: null, updated: null, deleted: null, error: err.message });
                                    }
                                }
                                hadError ||= conReport.hadError;
                            }
                        }
                        const wasStalled = lastObserveStalled;
                        const needsTables = part === 'job' || part === 'delegasi';
                        const failed = wasStalled || code !== 0 || !fs.existsSync(stepLog) || hadError || /<error(?:\s|>)/i.test(sessionText) || (needsTables && !tableCount);
                        if (wasStalled && attemptIdx > 0) {
                            const stallMsg = 'Output log SJA membeku melebihi batas tunggu dan tetap gagal setelah dicoba ulang.';
                            if (row.errors.length < 50 && !row.errors.some(item => item.message === stallMsg && item.part === part)) {
                                row.errors.push({ table: null, part, message: stallMsg });
                            }
                        }
                        return { failed, stalled: wasStalled, tableCount, attemptErrors };
                    };

                    let res = await runAttempt(0);
                    const shouldRetry = !cancelRequested && (res.stalled || (res.failed && res.tableCount === 0 && isTransientSjaNetworkError(res.attemptErrors)));
                    if (shouldRetry) {
                        const waitMs = effectiveRetryDelayMs != null ? effectiveRetryDelayMs : (res.stalled ? 1000 : 5000);
                        await new Promise(resolve => setTimeout(resolve, waitMs));
                        if (!cancelRequested) res = await runAttempt(1);
                    }
                    return res.failed ? 'failed' : 'ok';
                }
            });
            const misAction = async row => {
                const log = path.join(work, 'mis.log');
                row.events = [];
                row.errors = [];
                const misArgs = allowReset
                    ? [
                        'auto-sinkron.mjs',
                        '--allow-lan-http-reset',
                        ...(Array.isArray(options.tables) && options.tables.length > 0 ? [`--only=${options.tables.join(',')}`] : []),
                        ...(options.eisCore ? ['--eis-core'] : []),
                        ...(options.force ? ['--force-reset'] : [])
                    ]
                    : [
                        'auto-sinkron.mjs',
                        '--no-reset',
                        ...(Array.isArray(options.tables) && options.tables.length > 0 ? [`--only=${options.tables.join(',')}`] : []),
                        ...(options?.eisCore ? ['--eis-core'] : [])
                    ];
                const misChildEnv = allowReset && options.sippUser && options.sippPass
                    ? { ...env, SIPP_USER: String(options.sippUser), SIPP_PASS: String(options.sippPass) }
                    : env;
                const code = await observe(process.env.NODE_BINARY || process.execPath, misArgs, misDir, misChildEnv, log, log, logTail(log), chunk => {
                    if (!chunk) return;
                    row.lastOutputAt = new Date().toISOString();
                    const totalMatch = chunk.match(/\[(\d+)\/(\d+)\]/);
                    if (totalMatch) {
                        const parsedTotal = Number(totalMatch[2]);
                        if (Number.isSafeInteger(parsedTotal) && parsedTotal > 0) row.expectedTables = parsedTotal;
                    }
                    row.events.push(...misEvents(chunk));
                    publish();
                }, 45 * 60 * 1000);
                if (cancelRequested) return 'cancelled';
                const text = fs.readFileSync(log, 'utf8');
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
                return row.tables.some(table => table.outcome !== 'accepted' || (table.comparable && table.local !== table.after)) ? 'partial' : 'ok';
            };
            const planned = [
                ...jobs.map(([key], index) => shouldRunStage(key) ? actions[index] : null),
                shouldRunStage('mis') ? misAction : null
            ];
            cancelRequested = false;
            activeRun = run;
            activePublish = publish;
            publish();
            activeId = id;
            void sequence(run, planned, publish, (key, error) => console.error('[SINKRON MANUAL]', key, error.code ?? error.name))
                .then(async () => {
                    await pendingWrite;
                    try { fs.unlinkSync(lock); } catch {}
                    pruneOldWindowsRuns(directory, privateDir, { maxAgeDays: 30, keepMin: 100 });
                    if (typeof onComplete === 'function') {
                        try { await onComplete({ id, run, options }); } catch {}
                    }
                })
                .catch(error => console.error('[SINKRON MANUAL] Laporan atau kunci perlu diperiksa:', error.code ?? error.name))
                .finally(() => {
                    activeId = null;
                    activeChild = null;
                    activeRun = null;
                    activePublish = null;
                    cancelRequested = false;
                });
            return id;
        } catch (error) {
            try { fs.unlinkSync(lock); } catch {}
            throw error;
        }
    }

    return {
        start,
        cancel,
        packageInfo: () => scanSjaPackagesReadOnly(jobsDir),
        pingTargets: (opts = {}) => pingSyncTargetsReadOnly({ jobsDir, misDir, ...opts }),
        resetInfo: () => ({
            enabled: true,
            resetCapable: Boolean(misDir),
            needsMisCreds: true,
            runnerKind: 'windows',
            canCancel: true
        }),
        status: () => {
            clearStaleLock();
            return { enabled: true, activeId, blocked: activeId === null && fs.existsSync(lock) };
        }
    };
}
module.exports = createWindowsSync;
