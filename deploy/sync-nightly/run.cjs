const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sjaReport, misReport, misEvents } = require('./report.cjs');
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

function execute(command, args, cwd, env, output, limit) {
    return new Promise((resolve, reject) => {
        const log = fs.openSync(output, 'a', 0o600);
        try {
            const child = spawn('/usr/bin/timeout', ['-k', '15s', limit, command, ...args], { cwd, env, stdio: ['ignore', log, log] });
            child.once('error', reject);
            child.once('close', code => resolve(code ?? 1));
        } finally {
            fs.closeSync(log);
        }
    });
}

async function observe(start, log, update) {
    const tail = logTail(log);
    let error;
    const timer = setInterval(() => {
        if (error) return;
        try { update(tail()); } catch (failure) { error = failure; }
    }, 250);
    try {
        return await start();
    } finally {
        clearInterval(timer);
        if (error) throw error;
        update(tail(true));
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
            const code = await observe(() => execute(process.execPath, args, misDir, { ...misEnv, SIPP_MIS_URL: url }, misLog, check ? '15m' : '45m'), misLog, update);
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
    const stages = [...syncJobs.map(([key]) => key), 'mis'].map(key => ({ key, status: 'pending', errors: [], tables: [] }));
    const run = { id, trigger, startedAt, finishedAt: null, stages };
    function publish() {
        fs.writeFileSync(`${reportPath}.tmp`, JSON.stringify(run), { mode: 0o600 });
        fs.chmodSync(`${reportPath}.tmp`, 0o640);
        fs.renameSync(`${reportPath}.tmp`, reportPath);
    }
    const actions = syncJobs.map(([key, folder, parts]) => async row => {
        const cwd = path.join(root, 'jobs', folder);
        row.steps = parts.map(part => ({ part, status: 'pending' }));
        row.errors = [];
        for (const step of row.steps) await observeStep(step, publish, () => syncPart(step.part));
        return row.steps.some(step => step.status === 'failed') ? 'failed' : 'ok';

        async function syncPart(part) {
            const basename = `${key}-${part}`;
            const log = path.join(privateDir, `${basename}.log`);
            const session = path.join(privateDir, `${basename}.xml`);
            const windowsPath = file => `Z:${file.replaceAll('/', '\\')}`;
            let hadError = false;
            let tableCount = 0;
            const progress = {};
            const code = await observe(() => execute('/usr/bin/xvfb-run', ['-a', wine, 'SJA.exe', `${part}.xml`, `-l${windowsPath(log)}`, `-s${windowsPath(session)}`], cwd, wineEnv, `${log}.console`, '30m'), log, text => {
                if (!text) return;
                row.lastOutputAt = now();
                const result = sjaReport(text, part, progress);
                tableCount += result.tables.length;
                if (result.hadError) row.warning = 'sja';
                row.tables.push(...result.tables);
                for (const err of result.errors) if (row.errors.length < 50) row.errors.push(err);
                hadError ||= result.hadError;
                publish();
            });
            const sessionText = fs.existsSync(session) ? fs.readFileSync(session, 'utf8') : '';
            for (const match of sessionText.matchAll(/<error(?:\s+table="([^"]*)")?[^>]*>([^<]+)<\/error>/gi)) {
                const table = match[1] ? match[1].replace(/[^\w]/g, '') || null : null;
                const message = match[2].replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 300);
                if (!message) continue;
                if (row.errors.length < 50 && !row.errors.some(item => item.message === message && item.table === table)) row.errors.push({ table, part, message });
                if (table) {
                    const existing = row.tables.find(item => item.table === table && item.part === part);
                    if (existing) existing.error ||= message;
                    else row.tables.push({ table, part, source: null, target: null, inserted: null, updated: null, deleted: null, error: message });
                }
            }
            const needsTables = part === 'job' || part === 'delegasi';
            return code !== 0 || !fs.existsSync(log) || hadError || /<error(?:\s|>)/i.test(sessionText) || (needsTables && !tableCount) ? 'failed' : 'ok';
        }
    });
    const misAction = async row => {
        row.events = [];
        row.errors = [];
        const { code, text } = await executeMis(chunk => {
            if (!chunk) return;
            row.lastOutputAt = now();
            row.events.push(...misEvents(chunk));
            publish();
        });
        row.tables = misReport(text);
        if (code !== 0) {
            const fatal = text.split(/\r?\n/).find(line => /\[FATAL\]|Error:|HTTP \d{3}/i.test(line));
            if (fatal) row.errors.push({ table: null, message: fatal.replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 200) });
            return 'failed';
        }
        if (!row.tables.length && !text.includes('Semua tabel target sudah sinkron.')) return 'failed';
        if (row.tables.some(table => table.outcome !== 'accepted' || (table.comparable && table.local !== table.after))) return 'partial';
        return 'ok';
    };
    const planned = [
        ...syncJobs.map(([key], index) => (targetStage === 'all' || targetStage === key) ? actions[index] : null),
        (targetStage === 'all' || targetStage === 'mis') ? misAction : null
    ];
    process.exitCode = await sequence(run, planned, publish, (key, error) => console.error(`${key}: ${error.message}`));
}

if ((process.argv.length > 2 && !check && !noReset) || process.argv.length > 3) throw new Error('Gunakan tanpa argumen, --check, atau --no-reset.');
main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
