const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sjaReport, misReport, misEvents } = require('./report.cjs');
const logTail = require('./logTail.cjs');
const sequence = require('./sequence.cjs');
const observeStep = require('./step.cjs');

const jobs = [
    ['ma', 'Sinkron to MA'],
    ['pt', 'Sinkron to PT-Kepri'],
    ['web', 'Sinkron Web']
];

function execute(command, args, cwd, env, file) {
    return new Promise((resolve, reject) => {
        const fd = fs.openSync(file, 'a');
        try {
            const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', fd, fd] });
            child.once('error', reject);
            child.once('close', code => resolve(code ?? 1));
        } finally {
            fs.closeSync(fd);
        }
    });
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

function createWindowsSync({ directory, jobsDir, misDir, runStep = execute }) {
    const privateDir = path.join(path.dirname(directory), 'manual-sync-private');
    const lock = path.join(privateDir, 'run.lock');
    const env = { ...process.env };
    for (const key of ['FORCE_COLOR', 'NODE_OPTIONS', 'SIPP_USER', 'SIPP_PASS']) delete env[key];
    let activeId = null;

    function start(stage = 'all') {
        const targetStage = ['all', 'ma', 'pt', 'web', 'mis'].includes(stage) ? stage : null;
        if (!targetStage) throw new Error('Tahap sinkron tidak dikenal.');
        if (activeId || fs.existsSync(lock)) return null;
        for (const [key, folder] of jobs) {
            if (targetStage !== 'all' && targetStage !== key) continue;
            fs.accessSync(path.join(jobsDir, folder, 'job.bat'), fs.constants.R_OK);
        }
        if (targetStage === 'all' || targetStage === 'mis') {
            for (const file of ['auto-sinkron.mjs', 'config.json']) fs.accessSync(path.join(misDir, file), fs.constants.R_OK);
        }
        fs.mkdirSync(directory, { recursive: true });
        fs.mkdirSync(privateDir, { recursive: true });
        try {
            fs.closeSync(fs.openSync(lock, 'wx'));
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
            async function observe(command, args, cwd, childEnv, output, watchFile, read, update) {
                let readError;
                const poll = () => {
                    if (readError) return;
                    try { update(read()); } catch (error) { readError = error; }
                };
                let watcher = null;
                try {
                    const targetName = path.basename(watchFile).toLowerCase();
                    watcher = fs.watch(path.dirname(watchFile), (_, changed) => {
                        if (!changed || String(changed).toLowerCase() === targetName) poll();
                    });
                    watcher.on('error', () => {});
                } catch {}
                const timer = setInterval(poll, 200);
                let code;
                try {
                    code = await runStep(command, args, cwd, childEnv, output);
                } finally {
                    if (watcher) watcher.close();
                    clearInterval(timer);
                    if (!readError) update(read(true));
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
                row.steps = steps.map(part => ({ part, status: 'pending' }));
                publish();
                for (const step of row.steps) {
                    await observeStep(step, publish, () => syncPart(step.part));
                }
                return row.steps.some(step => step.status === 'failed') ? 'failed' : 'ok';

                async function syncPart(part) {
                    const stepLog = path.join(work, `${key}-${part}.log`);
                    const stepSession = path.join(work, `${key}-${part}.xml`);
                    const stepConsole = path.join(work, `${key}-${part}.console`);
                    let hadError = false;
                    let tableCount = 0;
                    const progress = {};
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
                            mergeReport(row, result, part);
                            hadError ||= result.hadError;
                            publish();
                        }
                    );
                    if (fs.existsSync(stepLog)) {
                        try {
                            const logBody = fs.readFileSync(stepLog, 'utf8');
                            if (logBody) fs.appendFileSync(path.join(cwd, 'job.log'), `${logBody.endsWith('\n') ? logBody : `${logBody}\r\n`}`);
                        } catch {}
                    }
                    const sessionText = fs.existsSync(stepSession) ? fs.readFileSync(stepSession, 'utf8') : '';
                    for (const match of sessionText.matchAll(/<error(?:\s+table="([^"]*)")?[^>]*>([^<]+)<\/error>/gi)) {
                        const table = match[1] ? match[1].replace(/[^\w]/g, '') || null : null;
                        const message = match[2].replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 300);
                        if (!message) continue;
                        if (row.errors.length < 50 && !row.errors.some(item => item.message === message && item.table === table)) {
                            row.errors.push({ table, part, message });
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
                    const needsTables = part === 'job' || part === 'delegasi';
                    return code !== 0 || !fs.existsSync(stepLog) || hadError || /<error(?:\s|>)/i.test(sessionText) || (needsTables && !tableCount) ? 'failed' : 'ok';
                }
            });
            const misAction = async row => {
                const log = path.join(work, 'mis.log');
                row.events = [];
                row.errors = [];
                const code = await observe(process.execPath, ['auto-sinkron.mjs', '--no-reset'], misDir, env, log, log, logTail(log), chunk => {
                    if (!chunk) return;
                    row.lastOutputAt = new Date().toISOString();
                    row.events.push(...misEvents(chunk));
                    publish();
                });
                const text = fs.readFileSync(log, 'utf8');
                row.tables = misReport(text);
                if (code !== 0) {
                    const fatal = text.split(/\r?\n/).find(line => /\[FATAL\]|Error:|HTTP \d{3}/i.test(line));
                    if (fatal) row.errors.push({ table: null, message: fatal.replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 300) });
                    return 'failed';
                }
                if (!row.tables.length && !text.includes('Semua tabel target sudah sinkron.')) return 'failed';
                return row.tables.some(table => table.outcome !== 'accepted' || (table.comparable && table.local !== table.after)) ? 'partial' : 'ok';
            };
            const planned = [
                ...jobs.map(([key], index) => (targetStage === 'all' || targetStage === key) ? actions[index] : null),
                (targetStage === 'all' || targetStage === 'mis') ? misAction : null
            ];
            publish();
            activeId = id;
            void sequence(run, planned, publish, (key, error) => console.error('[SINKRON MANUAL]', key, error.code ?? error.name))
                .then(async () => {
                    await pendingWrite;
                    fs.unlinkSync(lock);
                })
                .catch(error => console.error('[SINKRON MANUAL] Laporan atau kunci perlu diperiksa:', error.code ?? error.name))
                .finally(() => { activeId = null; });
            return id;
        } catch (error) {
            try { fs.unlinkSync(lock); } catch {}
            throw error;
        }
    }

    return { start, status: () => ({ enabled: true, activeId, blocked: activeId === null && fs.existsSync(lock) }) };
}
module.exports = createWindowsSync;
