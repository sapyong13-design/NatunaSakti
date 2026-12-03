const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sjaReport, misReport, misEvents } = require('./report.cjs');
const logTail = require('./logTail.cjs');
const sequence = require('./sequence.cjs');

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

function createWindowsSync({ directory, jobsDir, misDir, runStep = execute }) {
    const privateDir = path.join(path.dirname(directory), 'manual-sync-private');
    const lock = path.join(privateDir, 'run.lock');
    const env = { ...process.env };
    for (const key of ['FORCE_COLOR', 'NODE_OPTIONS', 'SIPP_USER', 'SIPP_PASS']) delete env[key];
    let activeId = null;

    function start() {
        if (activeId || fs.existsSync(lock)) return null;
        for (const [, folder] of jobs) fs.accessSync(path.join(jobsDir, folder, 'job.bat'), fs.constants.R_OK);
        for (const file of ['auto-sinkron.mjs', 'config.json']) fs.accessSync(path.join(misDir, file), fs.constants.R_OK);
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
            function publish() {
                fs.writeFileSync(`${report}.tmp`, JSON.stringify(run));
                fs.renameSync(`${report}.tmp`, report);
            }
            async function observe(command, args, cwd, childEnv, output, read, update) {
                let readError;
                const poll = () => {
                    if (readError) return;
                    try { update(read()); } catch (error) { readError = error; }
                };
                const timer = setInterval(poll, 1000);
                let code;
                try {
                    code = await runStep(command, args, cwd, childEnv, output);
                } finally {
                    clearInterval(timer);
                    if (!readError) update(read(true));
                }
                if (readError) throw readError;
                return code;
            }
            const actions = jobs.map(([key, folder]) => async row => {
                row.errors = [];
                const cwd = path.join(jobsDir, folder);
                const log = path.join(cwd, 'job.log');
                const offset = fs.existsSync(log) ? fs.statSync(log).size : 0;
                let failed = false;
                const code = await observe(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'job.bat'], cwd, env,
                    path.join(work, `${key}.console`), logTail(log, offset), text => {
                        const { tables, errors, hadError } = sjaReport(text);
                        if (tables.length) row.tables.push(...tables);
                        for (const err of errors) if (row.errors.length < 50) row.errors.push(err);
                        if (hadError && !failed) row.warning = 'sja';
                        if (tables.length || errors.length || (hadError && !failed)) publish();
                        failed ||= hadError;
                    });
                return code !== 0 || failed || !row.tables.length ? 'failed' : 'ok';
            });
            actions.push(async row => {
                const log = path.join(work, 'mis.log');
                row.events = [];
                row.errors = [];
                const code = await observe(process.execPath, ['auto-sinkron.mjs', '--no-reset'], misDir, env, log, logTail(log), chunk => {
                    const events = misEvents(chunk);
                    if (events.length) {
                        row.events.push(...events);
                        publish();
                    }
                });
                const text = fs.readFileSync(log, 'utf8');
                row.tables = misReport(text);
                if (code !== 0) {
                    const fatal = text.split(/\r?\n/).find(line => /\[FATAL\]|Error:|HTTP \d{3}/i.test(line));
                    if (fatal) row.errors.push({ table: null, message: fatal.replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 200) });
                    return 'failed';
                }
                if (!row.tables.length && !text.includes('Semua tabel target sudah sinkron.')) return 'failed';
                return row.tables.some(table => table.outcome !== 'accepted' || (table.comparable && table.local !== table.after)) ? 'partial' : 'ok';
            });
            publish();
            activeId = id;
            void sequence(run, actions, publish, (key, error) => console.error('[SINKRON MANUAL]', key, error.code ?? error.name))
                .then(() => fs.unlinkSync(lock))
                .catch(error => console.error('[SINKRON MANUAL] Laporan atau kunci perlu diperiksa:', error.code ?? error.name))
                .finally(() => { activeId = null; });
            return id;
        } catch (error) {
            fs.unlinkSync(lock);
            throw error;
        }
    }

    return { start, status: () => ({ enabled: true, activeId, blocked: activeId === null && fs.existsSync(lock) }) };
}

module.exports = createWindowsSync;
