const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { scanSjaPackagesReadOnly, pingSyncTargetsReadOnly, readResetResume, healOrphanReports } = require('./preflight.cjs');

const reportId = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

function lookupGid(groupName) {
    if (!groupName || process.platform === 'win32') return null;
    const line = fs.readFileSync('/etc/group', 'utf8').split(/\r?\n/).find(row => row.startsWith(`${groupName}:`));
    if (!line) throw new Error(`Group ${groupName} tidak ditemukan.`);
    return Number(line.split(':')[2]);
}

function defaultCheckLock(lockFile) {
    return new Promise(resolve => {
        const child = spawn('/usr/bin/flock', ['-n', lockFile, '/bin/true'], { stdio: 'ignore' });
        child.once('error', () => resolve(false));
        child.once('close', code => resolve(code !== 0));
    });
}

function defaultSpawnRunner(runnerScript, logFile, stage = 'all', options = {}) {
    const fd = fs.openSync(logFile, 'a', 0o600);
    try {
        const allowReset = stage === 'mis' && options?.reset === true;
        const args = allowReset ? [runnerScript] : [runnerScript, '--no-reset'];
        const childEnv = {
            ...process.env,
            TZ: 'Asia/Jakarta',
            SIPP_SYNC_TRIGGER: 'manual',
            SIPP_SYNC_STAGE: stage
        };
        if (Array.isArray(options.tables) && options.tables.length > 0) {
            childEnv.SIPP_SYNC_TABLES = options.tables.join(',');
        }
        if (allowReset && options.force === true) {
            childEnv.SIPP_SYNC_FORCE_RESET = '1';
        }
        if (options?.eisCore === true) {
            childEnv.SIPP_SYNC_EIS_CORE = '1';
        }
        if (Array.isArray(options.parts) && options.parts.length > 0) {
            childEnv.SIPP_SYNC_PARTS = options.parts.join(',');
        }
        if (Array.isArray(options.stages) && options.stages.length > 0) {
            childEnv.SIPP_SYNC_STAGES = options.stages.join(',');
        }
        return spawn('/bin/bash', args, {
            env: childEnv,
            detached: process.platform !== 'win32',
            stdio: ['ignore', fd, fd]
        });
    } finally {
        fs.closeSync(fd);
    }
}

function createTriggerServer({
    socketPath = process.env.SIPP_SYNC_TRIGGER_SOCKET || '/run/natunasakti-sync/trigger.sock',
    reportsDir = process.env.SIPP_SYNC_REPORTS || '/opt/sipp-auto-sinkron/reports',
    lockFile = process.env.SIPP_SYNC_LOCK || '/opt/sipp-auto-sinkron/run.lock',
    privateDir = process.env.SIPP_SYNC_PRIVATE || '/opt/sipp-auto-sinkron/private',
    configDir = process.env.SIPP_SYNC_CONFIG || '/opt/sipp-auto-sinkron/config',
    runnerScript = process.env.SIPP_SYNC_RUNNER || '/opt/natunasakti/app/deploy/sync-nightly/centos-run.sh',
    isLocked = () => defaultCheckLock(lockFile),
    spawnRunner = (stage = 'all', options = {}) => defaultSpawnRunner(runnerScript, path.join(privateDir, 'manual-trigger.log'), stage, options)
} = {}) {
    let activeChild = null;
    let activeId = null;
    let starting = false;

    async function listReportIds() {
        try {
            const entries = await fsp.readdir(reportsDir, { withFileTypes: true });
            return entries
                .filter(entry => entry.isFile() && entry.name.endsWith('.json') && reportId.test(entry.name.slice(0, -5)))
                .map(entry => entry.name.slice(0, -5))
                .sort()
                .reverse();
        } catch (error) {
            if (error.code === 'ENOENT') return [];
            throw error;
        }
    }

    async function findUnfinishedId() {
        for (const id of (await listReportIds()).slice(0, 3)) {
            try {
                const data = JSON.parse(await fsp.readFile(path.join(reportsDir, `${id}.json`), 'utf8'));
                if (!data.finishedAt) return id;
            } catch {
                // Ignore mid-write or invalid report while polling.
            }
        }
        return null;
    }

    async function getStatus() {
        if (activeChild) {
            if (!activeId) activeId = await findUnfinishedId();
            return { enabled: true, activeId, blocked: false };
        }
        if (starting) return { enabled: true, activeId: null, blocked: true };
        if (await isLocked()) {
            const runningId = await findUnfinishedId();
            return { enabled: true, activeId: runningId, blocked: !runningId };
        }
        healOrphanReports(reportsDir);
        return { enabled: true, activeId: null, blocked: false };
    }

    const server = http.createServer(async (req, res) => {
        const send = (code, body) => {
            res.writeHead(code, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        try {
            const reqUrl = new URL(req.url || '/', 'http://localhost');
            if (req.method === 'GET' && reqUrl.pathname === '/status') {
                return send(200, await getStatus());
            }
            if (req.method === 'GET' && reqUrl.pathname === '/package-info') {
                const baseDir = path.dirname(reportsDir);
                return send(200, scanSjaPackagesReadOnly(path.join(baseDir, 'jobs')));
            }
            if (req.method === 'GET' && reqUrl.pathname === '/ping') {
                const baseDir = path.dirname(reportsDir);
                return send(200, await pingSyncTargetsReadOnly({
                    jobsDir: path.join(baseDir, 'jobs'),
                    misDir: path.join(baseDir, 'mis')
                }));
            }
            if (req.method === 'GET' && reqUrl.pathname === '/reset-info') {
                const credsFile = path.join(configDir, 'mis-admin.json');
                const baseDir = path.dirname(reportsDir);
                return send(200, {
                    enabled: true,
                    resetCapable: fs.existsSync(credsFile),
                    needsMisCreds: false,
                    runnerKind: 'centos',
                    canCancel: true,
                    pendingResetResume: readResetResume(path.join(baseDir, 'mis'))
                });
            }
            if (req.method === 'POST' && reqUrl.pathname === '/cancel') {
                if (!activeChild) {
                    return send(409, { error: 'Tidak ada proses sinkron manual yang sedang berjalan.' });
                }
                const targetChild = activeChild;
                const cancelledId = activeId;
                try {
                    if (process.platform !== 'win32' && targetChild.pid) {
                        process.kill(-targetChild.pid, 'SIGTERM');
                    } else if (typeof targetChild.kill === 'function') {
                        targetChild.kill('SIGTERM');
                    }
                } catch {}
                const forceTimer = setTimeout(() => {
                    if (activeChild === targetChild) {
                        try {
                            if (process.platform !== 'win32' && targetChild.pid) {
                                process.kill(-targetChild.pid, 'SIGKILL');
                            } else if (typeof targetChild.kill === 'function') {
                                targetChild.kill('SIGKILL');
                            }
                        } catch {}
                    }
                }, 3000);
                if (typeof forceTimer.unref === 'function') forceTimer.unref();
                return send(200, { cancelled: true, id: cancelledId });
            }
            if (req.method === 'POST' && reqUrl.pathname === '/start') {
                const rawStage = reqUrl.searchParams.get('stage') || 'all';
                if (!['all', 'ma', 'pt', 'web', 'mis'].includes(rawStage)) {
                    return send(400, { error: 'Tahap sinkron tidak dikenal.' });
                }
                const reset = reqUrl.searchParams.get('reset') === '1';
                if (reset && rawStage !== 'mis') {
                    return send(400, { error: 'Reset MIS hanya dapat dijalankan pada tahap MIS Badilum.' });
                }
                const rawTables = String(reqUrl.searchParams.get('tables') || '').trim();
                const tables = rawTables
                    ? rawTables.split(',').map(s => s.trim()).filter(t => /^[\w]{1,128}$/.test(t))
                    : [];
                const rawParts = String(reqUrl.searchParams.get('parts') || '').trim();
                const parts = rawParts
                    ? rawParts.split(',').map(s => s.trim()).filter(p => ['before', 'delegasi', 'job', 'after'].includes(p))
                    : [];
                const rawStages = String(reqUrl.searchParams.get('stages') || '').trim();
                const stages = rawStages
                    ? rawStages.split(',').map(s => s.trim()).filter(k => ['ma', 'pt', 'web', 'mis'].includes(k))
                    : [];
                const force = reqUrl.searchParams.get('force') === '1';
                const eisCore = reqUrl.searchParams.get('eis_core') === '1';
                if (starting || activeChild) {
                    return send(409, { error: 'Sinkron sedang berjalan atau kuncinya perlu diperiksa.' });
                }
                starting = true;
                try {
                    if (await isLocked()) return send(409, { error: 'Sinkron sedang berjalan atau kuncinya perlu diperiksa.' });
                    await fsp.mkdir(privateDir, { recursive: true, mode: 0o700 });
                    const beforeIds = new Set(await listReportIds());
                    const spawnOpts = {};
                    if (reset) {
                        spawnOpts.reset = true;
                        spawnOpts.tables = tables;
                        spawnOpts.force = force;
                    } else if (tables.length > 0) {
                        spawnOpts.tables = tables;
                    }
                    if (eisCore) spawnOpts.eisCore = true;
                    if (parts.length > 0) spawnOpts.parts = parts;
                    if (stages.length > 0) spawnOpts.stages = stages;
                    const child = Object.keys(spawnOpts).length > 0
                        ? spawnRunner(rawStage, spawnOpts)
                        : spawnRunner(rawStage);
                    let exited = false;
                    let exitCode = null;
                    activeChild = child;
                    activeId = null;
                    child.once('error', () => {
                        exited = true;
                        exitCode = 1;
                        if (activeChild === child) {
                            activeChild = null;
                            activeId = null;
                        }
                    });
                    child.once('close', code => {
                        exited = true;
                        exitCode = code ?? 1;
                        if (activeChild === child) {
                            activeChild = null;
                            activeId = null;
                        }
                    });
                    for (let i = 0; i < 80; i++) {
                        const created = (await listReportIds()).find(id => !beforeIds.has(id));
                        if (created) {
                            activeId = created;
                            return send(202, { id: created });
                        }
                        if (exited) {
                            return send(exitCode === 1 && await isLocked() ? 409 : 503, { error: 'Sinkron tidak dapat dimulai. Periksa log runner server.' });
                        }
                        await new Promise(resolve => setTimeout(resolve, 50));
                    }
                    return send(202, { id: activeId });
                } finally {
                    starting = false;
                }
            }
            return send(404, { error: 'Not found' });
        } catch (error) {
            console.error('[SYNC RUNNER]', error.code ?? error.name);
            return send(500, { error: 'Kesalahan runner internal.' });
        }
    });

    function listen() {
        return new Promise((resolve, reject) => {
            if (!socketPath.startsWith('\\\\.\\pipe\\')) {
                fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o750 });
                try { fs.unlinkSync(socketPath); } catch (err) { if (err.code !== 'ENOENT') return reject(err); }
            }
            server.once('error', reject);
            server.listen(socketPath, () => {
                try {
                    if (!socketPath.startsWith('\\\\.\\pipe\\')) {
                        const gid = lookupGid(process.env.NATUNASAKTI_GROUP || 'natunasakti');
                        if (gid !== null) {
                            fs.chownSync(path.dirname(socketPath), 0, gid);
                            fs.chownSync(socketPath, 0, gid);
                        }
                        fs.chmodSync(path.dirname(socketPath), 0o750);
                        fs.chmodSync(socketPath, 0o660);
                    }
                    resolve(server);
                } catch (err) {
                    reject(err);
                }
            });
        });
    }

    return { server, listen, getStatus };
}

if (require.main === module) {
    const { server, listen } = createTriggerServer();
    listen()
        .then(() => console.log('[SYNC RUNNER] Trigger socket ready'))
        .catch(err => {
            console.error('[SYNC RUNNER] Failed:', err.message);
            process.exit(1);
        });
    for (const sig of ['SIGINT', 'SIGTERM']) {
        process.on(sig, () => server.close(() => process.exit(0)));
    }
}

module.exports = { createTriggerServer };
