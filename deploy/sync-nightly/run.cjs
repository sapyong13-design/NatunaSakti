const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sjaReport, misReport } = require('./report.cjs');
const startMisLoopback = require('./mis-loopback.cjs');
const sequence = require('./sequence.cjs');

process.umask(0o077);
const root = __dirname;
const check = process.argv[2] === '--check';
const syncJobs = [
    ['ma', 'Sinkron to MA', ['before', 'delegasi', 'job', 'after']],
    ['pt', 'Sinkron to PT-Kepri', ['before', 'delegasi', 'job', 'after']],
    ['web', 'Sinkron Web', ['before', 'job', 'after']]
];
const now = () => new Date().toISOString();

function readPrivateJson(filename) {
    const fd = fs.openSync(path.join(root, filename), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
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
    if (!check) {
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
    async function executeMis() {
        const { server, url } = await startMisLoopback({ key: settings.misKey, cert: settings.misCert, readOnly: check });
        try {
            const args = ['--import', path.join(root, 'mis-launch.mjs'), 'auto-sinkron.mjs'];
            if (check) args.push('--dry-run');
            const code = await execute(process.execPath, args, misDir, { ...misEnv, SIPP_MIS_URL: url }, misLog, check ? '15m' : '45m');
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
            await execute(wine, ['SJA.exe'], path.join(root, 'jobs', folder), wineEnv, log, '30s');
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
    const stages = [...syncJobs.map(([key]) => key), 'mis'].map(key => ({ key, status: 'pending', tables: [] }));
    const run = { id, startedAt, finishedAt: null, stages };
    function publish() {
        fs.writeFileSync(`${reportPath}.tmp`, JSON.stringify(run), { mode: 0o600 });
        fs.chmodSync(`${reportPath}.tmp`, 0o640);
        fs.renameSync(`${reportPath}.tmp`, reportPath);
    }
    const actions = syncJobs.map(([key, folder, parts]) => async row => {
        const cwd = path.join(root, 'jobs', folder);
        row.steps = [];
        for (const part of parts) {
            const basename = `${key}-${part}`;
            const log = path.join(privateDir, `${basename}.log`);
            const session = path.join(privateDir, `${basename}.xml`);
            const windowsPath = file => `Z:${file.replaceAll('/', '\\')}`;
            const code = await execute(wine, ['SJA.exe', `${part}.xml`, `-l${windowsPath(log)}`, `-s${windowsPath(session)}`], cwd, wineEnv, `${log}.console`, '30m');
            const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
            const result = sjaReport(text, part);
            const sessionText = fs.existsSync(session) ? fs.readFileSync(session, 'utf8') : '';
            const needsTables = part === 'job' || part === 'delegasi';
            const failed = code !== 0 || !text || result.hadError || /<error(?:\s|>)/i.test(sessionText) || (needsTables && !result.tables.length);
            row.steps.push({ part, status: failed ? 'failed' : 'ok' });
            row.tables.push(...result.tables);
            publish();
        }
        return row.steps.some(step => step.status === 'failed') ? 'failed' : 'ok';
    });
    process.exitCode = await sequence(run, [...actions, async row => {
        const { code, text } = await executeMis();
        row.tables = misReport(text);
        if (code !== 0) return 'failed';
        if (!row.tables.length && !text.includes('Semua tabel target sudah sinkron.')) return 'failed';
        if (row.tables.some(table => table.outcome !== 'accepted' || (table.comparable && table.local !== table.after))) return 'partial';
        return 'ok';
    }], publish, (key, error) => console.error(`${key}: ${error.message}`));
}

if ((process.argv.length > 2 && !check) || process.argv.length > 3) throw new Error('Gunakan tanpa argumen atau --check.');
main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
