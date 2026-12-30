const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const test = require('node:test');
const express = require('../../backend/node_modules/express');
const { misReport, sjaReport, extractMisErrors, isTransientSjaNetworkError } = require('./report.cjs');
const startMisLoopback = require('./mis-loopback.cjs');
const createSyncMonitor = require('../../backend/routes/syncMonitor');
const sequence = require('./sequence.cjs');
const createWindowsSync = require('./windows.cjs');
const { EventEmitter } = require('node:events');
const { createTriggerServer } = require('./centos-trigger.cjs');
const createCentosClient = require('./centosClient.cjs');

async function temp(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-nightly-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    return dir;
}
async function listen(t, server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.close(); server.closeAllConnections(); });
    return server.address().port;
}

test('report distinguishes a count mismatch, SJA Error No. rows, varchar/column errors, sanitized errors, and a confirmed reset', () => {
    const sja = sjaReport(
        '`perkaraprosesweb` 38072 38070 2 3 0\n' +
        "perkara_proses               38081    38081  Error No. 10\n" +
        " - Could not get FIELD information for '`hasilpemungutansuaraweb`' at http://secret.example/tunnel.php\n" +
        "Definition mismatch for 'varchar(1000)' column in 'perkara_banding' table\n" +
        "Column NAME mismatch for 'saldo_awal' table\n" +
        "UNIQUE KEY mismatch for 'negara' table\n" +
        "Field count not equal for 'perkara_pk' table\n" +
        "jenis_biaya                Error No. 1\n" +
        "Error in tunneling. The HTTP response may be invalid. You may send the HTTP response to support@webyog.com.",
        'job'
    );
    assert.equal(sja.hadError, true);
    assert.deepEqual(sja.tables, [
        { table: 'perkaraprosesweb', part: 'job', source: 38072, target: 38070, inserted: 2, updated: 3, deleted: 0 },
        { table: 'perkara_proses', part: 'job', source: 38081, target: 38081, inserted: null, updated: null, deleted: null, error: 'Error No. 10' },
        { table: 'hasilpemungutansuaraweb', part: 'job', source: null, target: null, inserted: null, updated: null, deleted: null, error: "Could not get FIELD information for '`hasilpemungutansuaraweb`' at [URL]" },
        { table: 'perkara_banding', part: 'job', source: null, target: null, inserted: null, updated: null, deleted: null, error: "Definition mismatch for 'varchar(1000)' column in 'perkara_banding' table" },
        { table: 'saldo_awal', part: 'job', source: null, target: null, inserted: null, updated: null, deleted: null, error: "Column NAME mismatch for 'saldo_awal' table" },
        { table: 'negara', part: 'job', source: null, target: null, inserted: null, updated: null, deleted: null, error: "UNIQUE KEY mismatch for 'negara' table" },
        { table: 'perkara_pk', part: 'job', source: null, target: null, inserted: null, updated: null, deleted: null, error: "Field count not equal for 'perkara_pk' table" },
        { table: 'jenis_biaya', part: 'job', source: null, target: null, inserted: null, updated: null, deleted: null, error: 'Error No. 1 — Error in tunneling. The HTTP response may be invalid.' }
    ]);
    assert.equal(sja.errors.length, 7);
    assert.equal(sja.errors[1].table, 'hasilpemungutansuaraweb');
    assert.equal(sja.errors[2].table, 'perkara_banding');
    assert.ok(!JSON.stringify(sja.errors).includes('secret.example'));
    assert.equal(sja.errors[5].table, 'perkara_pk');
    const mis = misReport('   [a] Reset: DITERIMA MIS (0.1s)\n   [c] Reset: BELUM TERKONFIRMASI (1s)\n   [d] 2026-12..2026-12: MIS MELAPORKAN GAGAL (1s) — Timeout ke server\nRINGKASAN HASIL AKHIR\n a 7.016 7.017 7.016 JUMLAH SAMA / DITERIMA MIS\n b 431 429 429 SELISIH +2 / DITERIMA MIS');
    assert.deepEqual(mis, [
        { table: 'a', local: 7016, before: 7017, after: 7016, comparable: true, outcome: 'accepted', reset: 'accepted' },
        { table: 'b', local: 431, before: 429, after: 429, comparable: true, outcome: 'accepted', reset: null },
        { table: 'c', reset: 'uncertain' }
    ]);
});

test('read-only monitor serves the newest report without raw response or credentials', async t => {
    const dir = await temp(t);
    const app = express();
    app.use('/api/sync-monitor', createSyncMonitor(dir, null, { schedule: { enabled: true, times: ['12:00', '22:00'], timeZone: 'Asia/Jakarta', resetMode: 'no-reset' } }));
    const origin = `http://127.0.0.1:${await listen(t, http.createServer(app))}/api/sync-monitor`;
    assert.deepEqual(await (await fetch(origin)).json(), {
        configured: true,
        schedule: { enabled: true, times: ['12:00', '22:00'], timeZone: 'Asia/Jakarta', resetMode: 'no-reset' },
        lastRun: null,
        lastSuccess: {},
        runs: []
    });
    const startedAt = '2026-12-03T15:00:00.000Z';
    const finishedAt = '2026-12-03T15:08:00.000Z';
    const id = '2026-12-03T15-00-00-000Z';
    await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify({
        trigger: 'cron',
        startedAt,
        finishedAt,
        password: 'private',
        stages: [{ key: 'mis', status: 'partial', errors: [{ table: 'perkara_biaya', message: 'Check http://internal.local/secret password="do not show"' }], tables: [{ table: 'perkara_biaya', before: 7014, after: 7016, raw: 'private' }] }]
    }));
    const olderId = '2026-12-03T12-00-00-000Z';
    const ptDone = '2026-12-03T12:05:00.000Z';
    await fs.writeFile(path.join(dir, `${olderId}.json`), JSON.stringify({
        finishedAt: ptDone,
        stages: [{ key: 'pt', status: 'ok', finishedAt: ptDone }]
    }));
    const indexPayload = await (await fetch(origin)).json();
    assert.equal(indexPayload.runs[0].id, id);
    assert.equal(indexPayload.lastRun.id, id);
    assert.equal(indexPayload.lastRun.trigger, 'cron');
    assert.equal(indexPayload.lastRun.overallStatus, 'partial');
    assert.deepEqual(indexPayload.lastSuccess, { pt: ptDone });
    const detail = await (await fetch(`${origin}/${id}`)).json();
    assert.equal(detail.trigger, 'cron');
    assert.equal(detail.stages[3].tables[0].after, 7016);
    assert.equal(detail.stages[3].tables[0].before, 7014);
    assert.equal(detail.stages[3].errors[0].table, 'perkara_biaya');
    assert.equal(detail.stages[3].errors[0].message, 'Check [URL] [KREDENSIAL]');
    assert.ok(!JSON.stringify(detail).includes('private'));
    assert.equal((await fetch(`${origin}/missing`)).status, 404);
    assert.equal((await fetch(`${origin}/${id}`, { method: 'POST' })).status, 404);
});

test('an unfinished run does not erase earlier per-target success', async t => {
    const dir = await temp(t);
    const app = express();
    app.use(createSyncMonitor(dir));
    const origin = `http://127.0.0.1:${await listen(t, http.createServer(app))}`;
    const finishedAt = '2026-12-03T10:03:00.000Z';
    await fs.writeFile(path.join(dir, '2026-12-03T10-00-00-000Z.json'), JSON.stringify({
        finishedAt, stages: [{ key: 'ma', status: 'ok', finishedAt }]
    }));
    const id = '2026-12-03T12-00-00-000Z';
    await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify({
        startedAt: '2026-12-03T12:00:00.000Z', stages: [{ key: 'ma', status: 'failed' }, { key: 'web', status: 'ok', finishedAt: '2026-12-03T12:03:00.000Z' }, { key: 'mis', status: 'running' }]
    }));
    const result = await (await fetch(origin)).json();
    assert.equal(result.lastRun.id, id);
    assert.deepEqual(result.lastSuccess, { ma: finishedAt, web: '2026-12-03T12:03:00.000Z' });
});

test('MIS HTTPS adapter gates dry-run writes, forwards session handshake headers, and forwards a live reset only to loopback', async t => {
    const dir = await temp(t);
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
    const received = [];
    const upstreamPort = await listen(t, http.createServer(async (req, res) => {
        if (req.method === 'GET' && req.url === '/mis/sinkronisasi') {
            received.push([req.method, req.url, '']);
            res.writeHead(200, {
                'Content-Type': 'text/html',
                'Set-Cookie': 'monitoring-badil=test-sid-123; path=/; HttpOnly'
            }).end('<script>$.ajaxSetup({ headers: { "X-Sink-Token": "abc123def456" } });</script>');
            return;
        }
        if (req.method === 'GET' && req.url === '/mis/index.php/sinkronisasi/get_sinkronisasi_json') {
            received.push([req.method, req.url, req.headers.cookie || '']);
            res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":0}');
            return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        received.push([req.url, Buffer.concat(chunks).toString(), req.headers.cookie || '', req.headers['x-sink-token'] || '']);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"st":1}');
    }));
    const ca = await fs.readFile(cert);
    function reqHttps(url, method, suffix, body = '', headers = {}) {
        return new Promise((resolve, reject) => {
            const request = https.request(`${url}${suffix}`, { ca, method, headers }, response => {
                response.resume();
                resolve({ statusCode: response.statusCode, setCookie: response.headers['set-cookie'] || [] });
            });
            request.once('error', reject);
            if (body) request.write(body);
            request.end();
        });
    }
    for (const readOnly of [true, false]) {
        const { server, url } = await startMisLoopback({ key, cert, readOnly, upstreamPort });
        t.after(() => server.close());
        const hs = await reqHttps(url, 'GET', '/sinkronisasi');
        assert.equal(hs.statusCode, 200);
        assert.match(hs.setCookie.join(';'), /monitoring-badil=test-sid-123/);
        assert.equal((await reqHttps(url, 'GET', '/index.php/sinkronisasi/get_sinkronisasi_json', '', {
            Cookie: 'monitoring-badil=test-sid-123'
        })).statusCode, 200);
        assert.equal((await reqHttps(new URL(url).origin + '/mis', 'POST', '/Sinkronisasi/resetparsial')).statusCode, 404);
        assert.equal((await reqHttps(url, 'POST', '/Sinkronisasi/data', 'draw=1', {
            Cookie: 'monitoring-badil=test-sid-123',
            'X-Sink-Token': 'abc123def456'
        })).statusCode, 200);
        assert.equal((await reqHttps(url, 'POST', '/Sinkronisasi/resetparsial', 'username=sample&password=sample')).statusCode, readOnly ? 404 : 200);
        if (readOnly) assert.equal((await reqHttps(url, 'POST', '/Sinkronisasi/kirimparsial')).statusCode, 404);
    }
    assert.deepEqual(received, [
        ['GET', '/mis/sinkronisasi', ''],
        ['GET', '/mis/index.php/sinkronisasi/get_sinkronisasi_json', 'monitoring-badil=test-sid-123'],
        ['/mis/Sinkronisasi/data', 'draw=1', 'monitoring-badil=test-sid-123', 'abc123def456'],
        ['GET', '/mis/sinkronisasi', ''],
        ['GET', '/mis/index.php/sinkronisasi/get_sinkronisasi_json', 'monitoring-badil=test-sid-123'],
        ['/mis/Sinkronisasi/data', 'draw=1', 'monitoring-badil=test-sid-123', 'abc123def456'],
        ['/mis/Sinkronisasi/resetparsial', 'username=sample&password=sample', '', '']
    ]);
});

test('readResetResume, healOrphanReports, and pruneStaleSubsetXml handle recovery cleanly', async t => {
    const { readResetResume, healOrphanReports, pruneStaleSubsetXml } = require('./preflight.cjs');
    const dir = await temp(t);
    const misDir = path.join(dir, 'mis');
    const reportDir = path.join(dir, 'reports');
    const privDir = path.join(dir, 'private');
    await fs.mkdir(misDir, { recursive: true });
    await fs.mkdir(reportDir, { recursive: true });
    await fs.mkdir(path.join(privDir, 'run-1'), { recursive: true });

    await fs.writeFile(path.join(misDir, 'reset-resume.json'), JSON.stringify({
        perkara_proses: { resetAt: new Date().toISOString(), minYear: 2015, lastCompletedYear: 2021 },
        old_table: { resetAt: new Date(Date.now() - 48 * 3600000).toISOString(), minYear: 2015, lastCompletedYear: 2018 }
    }));
    const resumes = readResetResume(misDir);
    assert.equal(resumes.length, 1);
    assert.equal(resumes[0].tabel, 'perkara_proses');
    assert.equal(resumes[0].lastCompletedYear, 2021);

    const orphanId = '2026-12-29T01-00-00-000Z';
    const orphanPath = path.join(reportDir, `${orphanId}.json`);
    await fs.writeFile(orphanPath, JSON.stringify({
        id: orphanId,
        startedAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
        finishedAt: null,
        stages: [{ key: 'ma', status: 'running', errors: [], tables: [] }]
    }));
    assert.equal(healOrphanReports(reportDir), 1);
    const healed = JSON.parse(await fs.readFile(orphanPath, 'utf8'));
    assert.ok(healed.finishedAt);
    assert.equal(healed.stages[0].status, 'failed');

    const staleXml = path.join(privDir, 'run-1', 'ma-job-subset1.xml');
    await fs.writeFile(staleXml, '<job/>');
    const oldDate = new Date(Date.now() - 4 * 3600000);
    await fs.utimes(staleXml, oldDate, oldDate);
    assert.equal(pruneStaleSubsetXml(privDir), 1);
    await assert.rejects(() => fs.access(staleXml));
});

test('MIS starts only after the three main jobs finish, even on a reported failure', async () => {
    const keys = ['ma', 'pt', 'web', 'mis'];
    const run = { stages: keys.map(key => ({ key, status: 'pending' })) };
    const calls = [];
    const code = await sequence(run, keys.map((key, index) => async () => {
        assert.equal(run.stages[index].status, 'running');
        assert.ok(run.stages.slice(0, index).every(stage => stage.finishedAt));
        await new Promise(resolve => setImmediate(resolve));
        calls.push(key);
        if (key === 'pt') throw new Error('server error');
        return 'ok';
    }), () => {}, () => {});
    assert.deepEqual(calls, keys);
    assert.deepEqual(run.stages.map(stage => stage.status), ['ok', 'failed', 'ok', 'ok']);
    assert.equal(code, 1);
    assert.ok(run.finishedAt);
});

test('manual Windows route validates the origin, blocks duplicates and reports completed stages', async t => {
    const root = await temp(t);
    const directory = path.join(root, 'reports');
    const misDir = path.join(root, 'mis');
    await fs.mkdir(misDir);
    for (const file of ['auto-sinkron.mjs', 'config.json']) await fs.writeFile(path.join(misDir, file), '');
    const folders = ['Sinkron to MA', 'Sinkron to PT-Kepri', 'Sinkron Web'];
    for (const folder of folders) {
        const cwd = path.join(root, folder);
        await fs.mkdir(cwd);
        await fs.writeFile(path.join(cwd, 'job.bat'), '@echo off\r\nREM fixture\r\n');
        for (const file of ['job.xml', 'delegasi.xml']) await fs.writeFile(path.join(cwd, file), 'old');
        await fs.writeFile(path.join(cwd, 'job.log'), 'riwayat_lama 10 10 0 0 0\r\n');
    }
    const gate = Promise.withResolvers();
    const calls = [];
    const manual = createWindowsSync({ directory, jobsDir: root, misDir, async runStep(command, args, cwd, env, output) {
        calls.push([path.basename(cwd), args.at(-1)]);
        if (cwd === misDir) {
            assert.equal(args[1], '--no-reset');
            assert.equal(env.SIPP_PASS, undefined);
            await fs.writeFile(output, '[1/1] biaya  (Lokal: 7.016 | Badilum: 7.014 | Selisih: +2)\n   [biaya] Non-Periode: DITERIMA MIS (1s)\nRINGKASAN HASIL AKHIR\n biaya 7.016 7.014 7.016 JUMLAH SAMA / DITERIMA MIS');
        } else {
            assert.deepEqual(args, ['/d', '/c', 'job.bat']);
            const [job, delegasi] = await Promise.all(['job.xml', 'delegasi.xml'].map(file => fs.readFile(path.join(cwd, file), 'utf8')));
            const log = path.join(cwd, 'job.log');
            await fs.appendFile(log, `job_${job} 20 19 1 0 0\r\ndelegasi_${delegasi} 10 10 0`);
            if (calls.length === 1) await gate.promise;
            await fs.appendFile(log, ' 0 0\r\n');
        }
        return 0;
    } });
    await fs.writeFile(path.join(root, folders[0], 'job.xml'), 'baru');
    await fs.writeFile(path.join(root, folders[0], 'delegasi.xml'), 'baru');
    const app = express();
    app.use(createSyncMonitor(directory, manual));
    const url = `http://127.0.0.1:${await listen(t, http.createServer(app))}`;
    const headers = { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin' };
    const post = headers => fetch(`${url}/manual`, { method: 'POST', headers });
    try {
        assert.equal((await post({})).status, 403);
        assert.equal((await post({ ...headers, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
        assert.deepEqual(calls, []);
        const first = await post(headers);
        assert.equal(first.status, 202);
        const { id } = await first.json();
        assert.equal((await post(headers)).status, 409);
        const secondInstance = createWindowsSync({ directory, jobsDir: root, misDir });
        assert.equal(secondInstance.start(), null);
        assert.equal((await (await fetch(`${url}/${id}`)).json()).stages[0].status, 'running');
        let live;
        for (let tries = 0; tries < 45; tries++) {
            live = (await (await fetch(`${url}/${id}`)).json()).stages[0];
            if (live.tables.length) break;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.equal(live.status, 'running');
        assert.deepEqual(live.tables.map(table => table.table), ['job_baru']);
        gate.resolve();
        for (let tries = 0; manual.status().activeId && tries < 60; tries++) await new Promise(resolve => setTimeout(resolve, 15));
        assert.equal(manual.status().activeId, null);
        const report = await (await fetch(`${url}/${id}`)).json();
        assert.deepEqual(calls, [...folders.map(folder => [folder, 'job.bat']), ['mis', '--no-reset']]);
        assert.deepEqual(report.stages[0].tables.map(table => table.table), ['job_baru', 'delegasi_baru']);
        assert.equal(report.stages[3].events[0].state, 'running');
        assert.equal(report.stages[3].events[1].state, 'accepted');
        assert.deepEqual(report.stages.map(stage => stage.status), ['ok', 'ok', 'ok', 'ok']);
        assert.equal(report.stages[3].tables[0].after, 7016);
        assert.equal(secondInstance.status().blocked, false);
    } finally {
        gate.resolve();
    }
});

test('CentOS trigger server and client enforce lock exclusivity, report cron activity, and accept allowed office origin', async t => {
    const dir = await temp(t);
    const reportsDir = path.join(dir, 'reports');
    const privateDir = path.join(dir, 'private');
    await fs.mkdir(reportsDir);
    const socketPath = process.platform === 'win32'
        ? `\\\\.\\pipe\\natunasakti-test-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
        : path.join(dir, 'trigger.sock');

    let locked = false;
    let fakeChild = null;
    const trigger = createTriggerServer({
        socketPath,
        reportsDir,
        privateDir,
        isLocked: async () => locked,
        spawnRunner() {
            locked = true;
            fakeChild = new EventEmitter();
            const id = '2026-12-03T12-00-00-000Z';
            setTimeout(() => {
                void fs.writeFile(path.join(reportsDir, `${id}.json`), JSON.stringify({
                    trigger: 'manual',
                    startedAt: '2026-12-03T12:00:00.000Z',
                    finishedAt: null,
                    stages: [{ key: 'ma', status: 'running', tables: [] }]
                }));
            }, 30);
            return fakeChild;
        }
    });
    await trigger.listen();
    t.after(() => new Promise(resolve => trigger.server.close(resolve)));

    const client = createCentosClient(socketPath);
    const app = express();
    const allowedOrigins = new Set(['https://192.168.1.2']);
    app.use('/api/sync-monitor', createSyncMonitor(reportsDir, client, { allowedOrigins }));
    const url = `http://127.0.0.1:${await listen(t, http.createServer(app))}/api/sync-monitor`;

    assert.deepEqual(await (await fetch(`${url}/manual`)).json(), { enabled: true, activeId: null, blocked: false });

    // Reject unexpected origin; allow configured office origin with same-origin fetch metadata.
    assert.equal((await fetch(`${url}/manual`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'same-origin' } })).status, 403);
    const okHeaders = { Origin: 'https://192.168.1.2', 'Sec-Fetch-Site': 'same-origin' };
    const started = await fetch(`${url}/manual`, { method: 'POST', headers: okHeaders });
    assert.equal(started.status, 202);
    assert.deepEqual(await started.json(), { id: '2026-12-03T12-00-00-000Z', stage: 'all' });

    // Duplicate start returns 409 while runner is active.
    assert.equal((await fetch(`${url}/manual`, { method: 'POST', headers: okHeaders })).status, 409);
    assert.deepEqual(await (await fetch(`${url}/manual`)).json(), { enabled: true, activeId: '2026-12-03T12-00-00-000Z', blocked: false });

    // Simulate run finishing and lock released, then simulate external cron lock with active report.
    locked = false;
    await fs.writeFile(path.join(reportsDir, '2026-12-03T12-00-00-000Z.json'), JSON.stringify({
        trigger: 'manual',
        startedAt: '2026-12-03T12:00:00.000Z',
        finishedAt: '2026-12-03T12:08:00.000Z',
        stages: [{ key: 'ma', status: 'ok', tables: [] }]
    }));
    fakeChild.emit('close', 0);
    await new Promise(resolve => setImmediate(resolve));

    locked = true;
    await fs.writeFile(path.join(reportsDir, '2026-12-03T15-00-00-000Z.json'), JSON.stringify({
        trigger: 'cron',
        startedAt: '2026-12-03T15:00:00.000Z',
        finishedAt: null,
        stages: [{ key: 'ma', status: 'running', tables: [] }]
    }));
    assert.deepEqual(await (await fetch(`${url}/manual`)).json(), { enabled: true, activeId: '2026-12-03T15-00-00-000Z', blocked: false });
    assert.equal((await fetch(`${url}/manual`, { method: 'POST', headers: okHeaders })).status, 409);
});

test('a selected Windows job streams table rows and enriches split error lines before exit', async t => {
    const root = await temp(t);
    const directory = path.join(root, 'reports');
    await fs.mkdir(directory, { recursive: true });
    const cwd = path.join(root, 'Sinkron Web');
    await fs.mkdir(cwd);
    await fs.writeFile(path.join(cwd, 'SJA.exe'), '');
    await fs.writeFile(path.join(cwd, 'job.bat'), '@"SJA.exe" "before.xml" -l"job.log" -s"session.xml\r\n@"SJA.exe" "job.xml" -l"job.log" -s"session.xml\r\n');
    const addDetail = Promise.withResolvers();
    const complete = Promise.withResolvers();

    const manual = createWindowsSync({
        directory,
        jobsDir: root,
        async runStep(command, args) {
            const logArg = args.find(a => a.startsWith('-l'));
            const sesArg = args.find(a => a.startsWith('-s'));
            const stepLog = logArg.slice(2);
            const stepSes = sesArg.slice(2);
            if (args[0] === 'before.xml') {
                await fs.writeFile(stepLog, 'Job started at Thu Dec 03 15:00:00 2026\r\n');
                await fs.writeFile(stepSes, '<sjasession><errors></errors></sjasession>');
                return 0;
            }
            await fs.writeFile(stepLog, "agama 7 7 0 0 0\r\nDefinition mismatch for 'varchar(500)' column in 'perkara_banding' table\r\njenis_biaya Error No. 1406\r\n");
            await addDetail.promise;
            await fs.appendFile(stepLog, "Data too long for column 'uraian' at row 1\r\n");
            await complete.promise;
            await fs.writeFile(stepSes, '<sjasession><errors><error table="perkara_pk">Field count not equal for \'perkara_pk\' table</error></errors></sjasession>');
            return 1;
        }
    });

    const app = express();
    app.use('/api/sync-monitor', createSyncMonitor(directory, manual));
    const baseUrl = `http://127.0.0.1:${await listen(t, http.createServer(app))}/api/sync-monitor`;
    const headers = { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin' };
    assert.equal((await fetch(`${baseUrl}/manual?stage=invalid`, { method: 'POST', headers })).status, 400);
    assert.equal((await fetch(`${baseUrl}/manual?stage=web&stage=pt`, { method: 'POST', headers })).status, 400);

    const controller = new AbortController();
    t.after(() => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    const sseRes = await fetch(`${baseUrl}/stream`, { signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    async function readNextFrame(predicate) {
        while (!signal.aborted) {
            while (sseBuffer.includes('\n\n')) {
                const idx = sseBuffer.indexOf('\n\n');
                const chunk = sseBuffer.slice(0, idx);
                sseBuffer = sseBuffer.slice(idx + 2);
                for (const line of chunk.split('\n')) {
                    if (line.startsWith('data: ')) {
                        const parsed = JSON.parse(line.slice(6));
                        if (!predicate || predicate(parsed)) return parsed;
                    }
                }
            }
            const { value, done } = await reader.read();
            if (done) break;
            sseBuffer += decoder.decode(value, { stream: true });
        }
        throw new Error('SSE frame timeout');
    }

    const initial = await readNextFrame();
    assert.equal(initial.manual.enabled, true);

    try {
        const started = await fetch(`${baseUrl}/manual?stage=web`, { method: 'POST', headers });
        assert.equal(started.status, 202);
        const { id, stage } = await started.json();
        assert.equal(stage, 'web');
        const live = await readNextFrame(f => f.run?.id === id && f.run.stages[2].tables.length === 3);
        assert.equal(live.run.finishedAt, null);
        assert.deepEqual(live.run.stages.map(stage => stage.status), ['skipped', 'skipped', 'running', 'skipped']);
        assert.equal(live.manual.activeId, id);
        assert.equal(live.lastRun.id, id);
        assert.ok(live.run.stages[2].lastOutputAt >= live.run.stages[2].startedAt);
        const [before, job] = live.run.stages[2].steps;
        assert.ok(before.startedAt <= before.finishedAt && before.finishedAt <= job.startedAt);
        assert.equal(job.finishedAt, null);
        assert.match(live.run.stages[2].tables[1].error, /varchar\(500\)/);
        addDetail.resolve();
        const detailed = await readNextFrame(f => f.run?.stages[2].tables[2]?.error?.includes('uraian'));
        assert.equal(detailed.run.finishedAt, null);
        assert.match(detailed.run.stages[2].tables[2].error, /Error No\. 1406.*'uraian'/);
        complete.resolve();
        const done = await readNextFrame(f => f.run?.id === id && f.run.finishedAt && !f.manual.activeId);
        assert.deepEqual(done.run.stages.map(s => s.status), ['skipped', 'skipped', 'failed', 'skipped']);
        const finalJob = done.run.stages[2].steps[1];
        assert.equal(finalJob.startedAt, job.startedAt);
        assert.ok(finalJob.finishedAt >= finalJob.startedAt && finalJob.finishedAt <= done.run.finishedAt);
        assert.equal(done.run.stages[2].tables.find(row => row.table === 'perkara_pk').error, "Field count not equal for 'perkara_pk' table");
    } finally {
        addDetail.resolve();
        complete.resolve();
        while (manual.status().activeId) await new Promise(resolve => setTimeout(resolve, 10));
    }
});

test('extractMisErrors, transient SJA retry classifier, Windows stale-lock recovery, and PIN-gated MIS reset work end-to-end', async t => {
    const misErrs = extractMisErrors(
        '   [perkara_proses] 2026-01..2026-12: BELUM TERKONFIRMASI (300.0s) — timeout (300s)\n' +
        '   [perkara_pihak1] ↷ Dilewati: guardrail reset (selisih 80 > batas 50, butuh --force-reset).\n' +
        '   [perkara_pk] ✗ Error: HTTP 502',
        { includeSkipped: true }
    );
    assert.equal(misErrs.length, 3);
    assert.equal(misErrs[0].table, 'perkara_proses');
    assert.match(misErrs[0].message, /timeout/);
    assert.equal(misErrs[1].table, 'perkara_pihak1');
    assert.match(misErrs[1].message, /guardrail reset/);

    assert.equal(isTransientSjaNetworkError([{ message: "Can't connect to MySQL server" }, { message: 'HTTP Error 502' }]), true);
    assert.equal(isTransientSjaNetworkError([{ message: "Definition mismatch for 'varchar(100)' column in 'perkara' table" }]), false);

    // Windows stale lock recovery + reset forwarding + PIN enforcement
    const root = await temp(t);
    const directory = path.join(root, 'reports');
    const misDir = path.join(root, 'mis');
    await fs.mkdir(directory, { recursive: true });
    await fs.mkdir(misDir, { recursive: true });
    for (const file of ['auto-sinkron.mjs', 'config.json']) await fs.writeFile(path.join(misDir, file), '');
    const privateDir = path.join(root, 'manual-sync-private');
    await fs.mkdir(privateDir, { recursive: true });
    // Dead PID lock should automatically clear
    await fs.writeFile(path.join(privateDir, 'run.lock'), JSON.stringify({ pid: 999999, startedAt: '2026-12-01T00:00:00.000Z' }));

    const captured = [];
    const manual = createWindowsSync({
        directory,
        jobsDir: root,
        misDir,
        async runStep(command, args, cwd, env, output) {
            captured.push({ args, user: env.SIPP_USER, pass: env.SIPP_PASS });
            await fs.writeFile(output, 'Semua tabel target sudah sinkron.');
            return 0;
        }
    });
    assert.equal(manual.status().blocked, false);

    let pinConfigured = false;
    const app = express();
    app.use(express.json());
    app.use('/api/sync-monitor', createSyncMonitor(directory, manual, {
        getAdminPinStatus: () => ({ configured: pinConfigured }),
        verifyAdminPin: pin => pin === '1234'
    }));
    const baseUrl = `http://127.0.0.1:${await listen(t, http.createServer(app))}/api/sync-monitor`;
    const headers = { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

    const info = await (await fetch(`${baseUrl}/mis-reset-info`)).json();
    assert.equal(info.resetCapable, true);
    assert.equal(info.needsMisCreds, true);
    assert.equal(info.pinConfigured, false);

    // 403 when PIN not configured
    assert.equal((await fetch(`${baseUrl}/manual?stage=mis&reset=1`, { method: 'POST', headers, body: '{}' })).status, 403);
    pinConfigured = true;

    // 401 when PIN missing or wrong
    assert.equal((await fetch(`${baseUrl}/manual?stage=mis&reset=1`, { method: 'POST', headers: { ...headers, 'X-SiCepu-Pin': '0000' }, body: '{}' })).status, 401);

    // 400 when forbidden tilang table is passed
    assert.equal((await fetch(`${baseUrl}/manual?stage=mis&reset=1`, {
        method: 'POST',
        headers: { ...headers, 'X-SiCepu-Pin': '1234' },
        body: JSON.stringify({ tables: ['perkara_putusan_pemberitahuan_putusan'], username: 'admin', password: 'secret' })
    })).status, 400);

    // 202 when valid PIN + creds + tables
    const okRes = await fetch(`${baseUrl}/manual?stage=mis&reset=1`, {
        method: 'POST',
        headers: { ...headers, 'X-SiCepu-Pin': '1234' },
        body: JSON.stringify({ tables: ['perkara_pihak1', 'perkara_pihak2'], force: true, username: 'admin_sipp', password: 'pw' })
    });
    assert.equal(okRes.status, 202);
    while (manual.status().activeId) await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(captured.length, 1);
    assert.ok(captured[0].args.includes('--allow-lan-http-reset'));
    assert.ok(captured[0].args.includes('--only=perkara_pihak1,perkara_pihak2'));
    assert.ok(captured[0].args.includes('--force-reset'));
    assert.equal(captured[0].user, 'admin_sipp');
    assert.equal(captured[0].pass, 'pw');
});

test('CentOS trigger server supports /reset-info and forwards reset options on POST /start?stage=mis&reset=1', async t => {
    const dir = await temp(t);
    const reportsDir = path.join(dir, 'reports');
    const privateDir = path.join(dir, 'private');
    const configDir = path.join(dir, 'config');
    await fs.mkdir(reportsDir);
    await fs.mkdir(configDir);
    await fs.writeFile(path.join(configDir, 'mis-admin.json'), '{}');

    const socketPath = process.platform === 'win32'
        ? `\\\\.\\pipe\\natunasakti-reset-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
        : path.join(dir, 'trigger.sock');

    const spawnCalls = [];
    const trigger = createTriggerServer({
        socketPath,
        reportsDir,
        privateDir,
        configDir,
        isLocked: async () => false,
        spawnRunner(stage, opts) {
            spawnCalls.push({ stage, opts });
            const child = new EventEmitter();
            const id = '2026-12-03T18-00-00-000Z';
            void fs.writeFile(path.join(reportsDir, `${id}.json`), JSON.stringify({
                trigger: 'manual',
                startedAt: '2026-12-03T18:00:00.000Z',
                finishedAt: '2026-12-03T18:01:00.000Z',
                stages: [{ key: 'mis', status: 'ok', tables: [] }]
            })).then(() => child.emit('close', 0));
            return child;
        }
    });
    await trigger.listen();
    t.after(() => new Promise(resolve => trigger.server.close(resolve)));

    const client = createCentosClient(socketPath);
    const info = await client.resetInfo();
    assert.equal(info.resetCapable, true);
    assert.equal(info.needsMisCreds, false);
    assert.equal(info.runnerKind, 'centos');
    assert.equal(info.canCancel, true);

    await client.start('mis', { reset: true, tables: ['perkara_jadwal_sidang'], force: true });
    assert.deepEqual(spawnCalls, [{ stage: 'mis', opts: { reset: true, tables: ['perkara_jadwal_sidang'], force: true } }]);
});

test('preflight validates SJA files, Windows continues after before.xml error and marks partial, /stats aggregates 14-day runs, and /manual/cancel gates by PIN', async t => {
    const { checkFreeDisk, validateSjaPackage, isBeforeFailureFatal, determineSjaStageStatus } = require('./preflight.cjs');
    const root = await temp(t);
    const jobDir = path.join(root, 'Sinkron Web');
    await fs.mkdir(jobDir, { recursive: true });
    await fs.writeFile(path.join(jobDir, 'SJA.exe'), '');
    await fs.writeFile(path.join(jobDir, 'before.xml'), 'NOT_XML');
    const pf = validateSjaPackage(jobDir, ['before', 'job']);
    assert.equal(pf.ok, false);
    assert.ok(pf.issues.some(i => i.file === 'SJA.exe'));
    assert.ok(pf.issues.some(i => i.file === 'before.xml'));
    assert.ok(pf.issues.some(i => i.file === 'job.xml'));
    const disk = checkFreeDisk(root, 1);
    assert.equal(disk.ok, true);
    assert.equal(isBeforeFailureFatal('before', 'failed'), false);
    assert.equal(determineSjaStageStatus([
        { part: 'before', status: 'failed' },
        { part: 'delegasi', status: 'ok' },
        { part: 'job', status: 'ok' },
        { part: 'after', status: 'ok' }
    ]), 'partial');
    assert.equal(determineSjaStageStatus([
        { part: 'before', status: 'failed' },
        { part: 'job', status: 'failed' }
    ]), 'failed');
    assert.equal(determineSjaStageStatus([
        { part: 'before', status: 'ok' },
        { part: 'job', status: 'ok' },
        { part: 'after', status: 'ok' }
    ]), 'ok');

    // Continue job.xml after before.xml vendor SQL error + mark partial, then fail when job.xml fails + cancel() support
    const repDir = path.join(root, 'reports');
    const misDir = path.join(root, 'mis');
    await fs.mkdir(repDir, { recursive: true });
    await fs.mkdir(misDir, { recursive: true });
    for (const f of ['auto-sinkron.mjs', 'config.json']) await fs.writeFile(path.join(misDir, f), '');
    await fs.writeFile(path.join(jobDir, 'job.bat'), '@"SJA.exe" "before.xml" -l"job.log" -s"session.xml"\r\n@"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');
    const invoked = [];
    const slowGate = Promise.withResolvers();
    let mode = 'before_only_fail';
    const manual = createWindowsSync({
        directory: repDir,
        jobsDir: root,
        misDir,
        async runStep(cmd, args) {
            invoked.push(args[0]);
            const logArg = args.find(a => a.startsWith('-l'));
            const sesArg = args.find(a => a.startsWith('-s'));
            const stepLog = logArg ? logArg.slice(2) : null;
            const stepSes = sesArg ? sesArg.slice(2) : null;
            if (mode === 'before_only_fail') {
                if (args[0] === 'before.xml') {
                    if (stepLog) await fs.writeFile(stepLog, "You have an error in your SQL syntax; check the manual that corresponds to your MariaDB server version for the right syntax to use near '672948.sinkronisasi SET `mulai_pn` = CURRENT_TIMESTAMP(), `status_pn` = 1 W...' at line 1\r\n");
                    if (stepSes) await fs.writeFile(stepSes, '<sjasession><errors></errors></sjasession>');
                    return 1;
                }
                if (stepLog) await fs.writeFile(stepLog, 'agama 7 7 0 0 0\r\n');
                if (stepSes) await fs.writeFile(stepSes, '<sjasession><errors></errors></sjasession>');
                return 0;
            }
            if (mode === 'job_fail') {
                if (args[0] === 'before.xml') {
                    if (stepLog) await fs.writeFile(stepLog, 'Job started\r\n');
                    if (stepSes) await fs.writeFile(stepSes, '<sjasession><errors></errors></sjasession>');
                    return 0;
                }
                if (stepLog) await fs.writeFile(stepLog, 'perkara Error No. 10\r\n');
                if (stepSes) await fs.writeFile(stepSes, '<sjasession><errors></errors></sjasession>');
                return 1;
            }
            await slowGate.promise;
            return 0;
        }
    });

    const app = express();
    app.use(express.json());
    app.use('/api/sync-monitor', createSyncMonitor(repDir, manual, {
        getAdminPinStatus: () => ({ configured: true }),
        verifyAdminPin: pin => pin === '1234'
    }));
    const baseUrl = `http://127.0.0.1:${await listen(t, http.createServer(app))}/api/sync-monitor`;
    const headers = { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

    const r1 = await (await fetch(`${baseUrl}/manual?stage=web`, { method: 'POST', headers })).json();
    while (manual.status().activeId) await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(invoked, ['before.xml', 'job.xml']);
    const d1 = await (await fetch(`${baseUrl}/${r1.id}`)).json();
    assert.equal(d1.stages[2].status, 'partial');
    assert.equal(d1.stages[2].steps.find(s => s.part === 'before').status, 'failed');
    assert.equal(d1.stages[2].steps.find(s => s.part === 'job').status, 'ok');
    assert.equal(d1.stages[2].tables[0].table, 'agama');

    // Run where job.xml fails should yield stage status 'failed'
    mode = 'job_fail';
    const rFail = await (await fetch(`${baseUrl}/manual?stage=web`, { method: 'POST', headers })).json();
    while (manual.status().activeId) await new Promise(r => setTimeout(r, 15));
    const dFail = await (await fetch(`${baseUrl}/${rFail.id}`)).json();
    assert.equal(dFail.stages[2].status, 'failed');

    // Stats endpoint should count both completed runs (1 partial, 1 failed)
    const stats = await (await fetch(`${baseUrl}/stats`)).json();
    assert.equal(stats.days, 14);
    assert.equal(stats.totalRuns, 2);
    assert.equal(stats.stages.web.partial, 1);
    assert.equal(stats.stages.web.failed, 1);
    assert.equal(stats.stages.web.successRate, 0);

    // Cancel endpoint requires valid PIN and stops active run cleanly
    mode = 'slow';
    const r2 = await (await fetch(`${baseUrl}/manual?stage=web`, { method: 'POST', headers })).json();
    assert.equal((await fetch(`${baseUrl}/manual/cancel`, { method: 'POST', headers: { ...headers, 'X-SiCepu-Pin': '9999' } })).status, 401);
    const cRes = await fetch(`${baseUrl}/manual/cancel`, { method: 'POST', headers: { ...headers, 'X-SiCepu-Pin': '1234' } });
    assert.equal(cRes.status, 200);
    const cJson = await cRes.json();
    assert.equal(cJson.cancelled, true);
    assert.equal(cJson.id, r2.id);
    slowGate.resolve();
    while (manual.status().activeId) await new Promise(r => setTimeout(r, 15));
});

test('15 sync improvements: sub-step & stage filters, package scanner, ping sanitization, stall retry, run diff, data success stats, and CSV export', async t => {
    const {
        countXmlTablesReadOnly,
        scanSjaPackagesReadOnly,
        pingSyncTargetsReadOnly
    } = require('./preflight.cjs');

    const root = await temp(t);
    const repDir = path.join(root, 'reports');
    const misDir = path.join(root, 'mis');
    const maDir = path.join(root, 'Sinkron to MA');
    const ptDir = path.join(root, 'Sinkron to PT-Kepri');
    const webDir = path.join(root, 'Sinkron Web');
    const maSubDir = path.join(maDir, 'New folder', 'Update 7.0.5');
    for (const d of [repDir, misDir, maDir, ptDir, webDir, maSubDir]) {
        await fs.mkdir(d, { recursive: true });
    }
    for (const f of ['auto-sinkron.mjs', 'config.json']) {
        await fs.writeFile(path.join(misDir, f), f === 'config.json' ? '{"baseUrl":"http://192.168.1.2/mis"}' : '');
    }

    const xmlDoc = tables => `<job><syncjob><source><host>secret.db</host></source><target><tunnelinfo type="http"><url>https://secret-tunnel.example/tunnel.php</url></tunnelinfo><host>10.99.99.1</host></target><tables>${tables.map(n => `<table name="${n}" />`).join('')}</tables></syncjob></job>`;
    await fs.writeFile(path.join(maDir, 'SJA.exe'), 'exe');
    await fs.writeFile(path.join(maDir, 'job.bat'), '@"SJA.exe" "before.xml" -l"job.log" -s"session.xml"\r\n@"SJA.exe" "delegasi.xml" -l"job.log" -s"session.xml"\r\n@"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');
    await fs.writeFile(path.join(maDir, 'before.xml'), '<job><query>UPDATE cts2_pn_672948.sinkronisasi SET status_pn = 1;</query></job>');
    await fs.writeFile(path.join(maDir, 'delegasi.xml'), xmlDoc(['delegasi_masuk']));
    await fs.writeFile(path.join(maDir, 'job.xml'), xmlDoc(['perkara', 'perkara_pihak1', 'perkara_pk']));
    await fs.writeFile(path.join(maSubDir, 'job.xml'), xmlDoc(['perkara', 'perkara_pihak1', 'perkara_pk', 'perkara_baru']));

    await fs.writeFile(path.join(ptDir, 'SJA.exe'), 'exe');
    await fs.writeFile(path.join(ptDir, 'job.bat'), '@"SJA.exe" "before.xml" -l"job.log" -s"session.xml"\r\n@"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');
    await fs.writeFile(path.join(ptDir, 'before.xml'), '<job><query>UPDATE 672948.sinkronisasi SET status_pn = 1;</query></job>');
    await fs.writeFile(path.join(ptDir, 'job.xml'), xmlDoc(['perkara']));

    await fs.writeFile(path.join(webDir, 'SJA.exe'), 'exe');
    await fs.writeFile(path.join(webDir, 'job.bat'), '@"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');
    await fs.writeFile(path.join(webDir, 'job.xml'), xmlDoc(['perkara_web']));

    // Read-only table counter + package scanner + update folder + vendor query detection
    assert.equal(countXmlTablesReadOnly(maDir, ['delegasi', 'job']), 4);
    assert.equal(countXmlTablesReadOnly(maDir, ['job']), 3);
    const pkgScan = scanSjaPackagesReadOnly(root);
    assert.equal(pkgScan.available, true);
    const maPkg = pkgScan.packages.find(p => p.key === 'ma');
    const ptPkg = pkgScan.packages.find(p => p.key === 'pt');
    assert.equal(maPkg.tableCounts.total, 4);
    assert.equal(maPkg.updateCandidates.length, 1);
    assert.equal(maPkg.updateCandidates[0].relPath, 'New folder/Update 7.0.5');
    assert.equal(maPkg.updateCandidates[0].jobTables, 4);
    assert.equal(ptPkg.vendorWarnings.length, 1);
    assert.ok(!JSON.stringify(pkgScan).includes('secret-tunnel.example'));

    // Ping probe must never leak XML target URLs or hosts
    const pingRes = await pingSyncTargetsReadOnly({
        jobsDir: root,
        misDir,
        probeFn: async () => ({ reachable: true, latencyMs: 12, detail: 'HTTP 200 merespons' })
    });
    assert.equal(pingRes.targets.length, 4);
    assert.ok(pingRes.targets.every(x => x.reachable && x.latencyMs === 12));
    assert.ok(!JSON.stringify(pingRes).includes('secret-tunnel.example'));
    assert.ok(!JSON.stringify(pingRes).includes('10.99.99.1'));

    // Stall watchdog retry + sub-step filter + selective stages + non-reset MIS tables
    const calls = [];
    let ptAttempt = 0;
    const capturedMisArgs = [];
    const manual2 = createWindowsSync({
        directory: repDir,
        jobsDir: root,
        misDir,
        stallTimeoutMs: 90,
        retryDelayMs: 10,
        async runStep(cmd, args, cwd, env, output) {
            const folder = path.basename(cwd);
            calls.push({ folder, args: [...args] });
            if (cwd === misDir) {
                capturedMisArgs.push(args);
                await fs.writeFile(output, '[1/1] perkara_pihak1  (Lokal: 10 | Badilum: 9 | Selisih: +1)\nRINGKASAN HASIL AKHIR\n perkara_pihak1 10 9 10 JUMLAH SAMA / DITERIMA MIS');
                return 0;
            }
            const stepLog = args.find(a => a.startsWith('-l')).slice(2);
            const stepSes = args.find(a => a.startsWith('-s')).slice(2);
            if (folder === 'Sinkron to PT-Kepri' && args[0] === 'job.xml') {
                ptAttempt++;
                if (ptAttempt === 1) {
                    await new Promise(resolve => setTimeout(resolve, 220));
                    return 1;
                }
            }
            if (folder === 'Sinkron to PT-Kepri' && args[0] === 'before.xml') {
                await fs.writeFile(stepLog, "You have an error in your SQL syntax near '672948.sinkronisasi'\r\n");
                await fs.writeFile(stepSes, '<sjasession><errors></errors></sjasession>');
                return 1;
            }
            await fs.writeFile(stepLog, 'perkara 10 10 1 0 0\r\nperkara_pihak1 5 5 0 0 0\r\n');
            await fs.writeFile(stepSes, '<sjasession><errors></errors></sjasession>');
            return 0;
        }
    });

    // Seed an older report with failed table perkara_pk in MA to test run diff
    await fs.writeFile(path.join(repDir, '2026-12-01T01-00-00-000Z.json'), JSON.stringify({
        trigger: 'cron',
        startedAt: '2026-12-01T01:00:00.000Z',
        finishedAt: '2026-12-01T01:02:00.000Z',
        stages: [
            { key: 'ma', status: 'failed', startedAt: '2026-12-01T01:00:00.000Z', finishedAt: '2026-12-01T01:02:00.000Z', tables: [{ table: 'perkara_pk', part: 'job', error: 'Error No. 10' }], errors: [] }
        ]
    }));

    const app = express();
    app.use(express.json());
    app.use('/api/sync-monitor', createSyncMonitor(repDir, manual2, { jobsDir: root, misDir }));
    const baseUrl = `http://127.0.0.1:${await listen(t, http.createServer(app))}/api/sync-monitor`;
    const headers = { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

    // 1) Sub-step filter on MA (parts=job)
    const rSub = await (await fetch(`${baseUrl}/manual?stage=ma&parts=job`, { method: 'POST', headers })).json();
    while (manual2.status().activeId) await new Promise(r => setTimeout(r, 15));
    const dSub = await (await fetch(`${baseUrl}/${rSub.id}`)).json();
    assert.equal(dSub.stages[0].status, 'ok');
    assert.equal(dSub.stages[0].expectedTables, 3);
    assert.equal(dSub.stages[0].steps.find(s => s.part === 'before').status, 'skipped');
    assert.equal(dSub.stages[0].steps.find(s => s.part === 'job').status, 'ok');
    assert.deepEqual(dSub.stages[0].diff.resolvedFailures, ['perkara_pk']);

    // 2) Stage array filter (stages=pt) + stall watchdog recovery + partial vendor before.xml
    ptAttempt = 0;
    const rPt = await (await fetch(`${baseUrl}/manual?stage=all`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ stage: 'all', stages: ['pt'] })
    })).json();
    while (manual2.status().activeId) await new Promise(r => setTimeout(r, 15));
    const dPt = await (await fetch(`${baseUrl}/${rPt.id}`)).json();
    assert.equal(ptAttempt, 2); // Stalled attempt 1 + recovered attempt 2!
    assert.equal(dPt.stages[0].status, 'skipped');
    assert.equal(dPt.stages[1].status, 'partial');
    assert.equal(dPt.stages[1].steps.find(s => s.part === 'job').status, 'ok');

    // 3) Non-reset MIS behind-tables filter
    const rMis = await (await fetch(`${baseUrl}/manual?stage=mis`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ stage: 'mis', tables: ['perkara_pihak1'] })
    })).json();
    while (manual2.status().activeId) await new Promise(r => setTimeout(r, 15));
    assert.ok(capturedMisArgs[0].includes('--no-reset'));
    assert.ok(capturedMisArgs[0].includes('--only=perkara_pihak1'));
    const dMis = await (await fetch(`${baseUrl}/${rMis.id}`)).json();
    assert.equal(dMis.stages[3].expectedTables, 1);

    // 4) Stats dataSuccessRate & lastDataSuccess + Package Info + Ping + CSV Export
    const stats = await (await fetch(`${baseUrl}/stats`)).json();
    assert.equal(stats.stages.pt.dataOk, 1);
    assert.equal(stats.stages.pt.dataSuccessRate, 100);
    assert.ok(stats.lastDataSuccess.pt);
    assert.equal(stats.lastDataPartial.pt, true);

    const apiPkg = await (await fetch(`${baseUrl}/package-info`)).json();
    assert.equal(apiPkg.available, true);

    const csvRes = await fetch(`${baseUrl}/export?days=30`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type'), /text\/csv/);
    const csvText = await csvRes.text();
    assert.match(csvText, /RINGKASAN KESEHATAN SINKRONISASI/);
    assert.match(csvText, /PT-Kepri/);
});

test('selective read-only subset XML retry, transient Error No. 10 classifier, gateway dedup, and partial SJA status work cleanly', async t => {
    const { isTransientSjaMessage } = require('./report.cjs');
    const {
        determineSjaStageStatus,
        extractXmlTableNamesReadOnly,
        buildTempSubsetXml
    } = require('./preflight.cjs');

    // 1) Transient classifier covers Error No. 10, tunneling URL, and 502 + FIELD info
    assert.equal(isTransientSjaMessage('Error No. 10 — HTTP Error. Could not connect to the tunneling URL.'), true);
    assert.equal(isTransientSjaMessage("The server, while acting as a gateway or proxy, received an invalid response from the upstream server. - Could not get FIELD information for 'ecourt_pengacara' in the TARGET database"), true);
    assert.equal(isTransientSjaMessage("Field count not equal for 'perkara_pk' table"), false);
    assert.equal(isTransientSjaMessage("Definition mismatch for 'varchar(500)' column in 'sys_audittrail' table"), false);

    // 2) sjaReport deduplicates standalone split gateway lines
    const parsed = sjaReport(
        'jenis_pihak                     11       11  Error No. 0\n' +
        'The server, while acting as a gateway or proxy, received an invalid response from the upstream server.\n' +
        'Error No. 0\n' +
        'The server, while acting as a gateway or proxy, received an invalid response from the upstream server.\n'
        , 'delegasi'
    );
    assert.equal(parsed.tables.length, 1);
    assert.equal(parsed.errors.length, 1);

    // 3) extractMisErrors supports ignoreNoResetSkip
    const filteredMisErrs = extractMisErrors(
        '   [perkara_pihak5] Dilewati: reset dinonaktifkan.\n' +
        '   [perkara_pk] ✗ Error: HTTP 502',
        { includeSkipped: true, ignoreNoResetSkip: true }
    );
    assert.equal(filteredMisErrs.length, 1);
    assert.equal(filteredMisErrs[0].table, 'perkara_pk');

    // 4) determineSjaStageStatus marks high-success partial runs as 'partial'
    const mostlyOkTables = [
        ...Array.from({ length: 296 }, (_, i) => ({ table: `t_${i}`, part: 'job', source: 1, target: 1, inserted: 0, updated: 0, deleted: 0 })),
        { table: 'perkara_pk', part: 'job', error: "Field count not equal for 'perkara_pk' table" },
        { table: 'sys_audittrail', part: 'job', error: "Definition mismatch for 'varchar(500)' column in 'sys_audittrail' table" }
    ];
    assert.equal(determineSjaStageStatus([{ part: 'job', status: 'failed' }], mostlyOkTables), 'partial');
    assert.equal(determineSjaStageStatus([{ part: 'job', status: 'failed' }], [{ table: 'a', part: 'job', error: 'HTTP Error 502' }]), 'failed');

    // 5) Read-only subset XML builder keeps vendor XML untouched & prioritizes EIS core tables
    const root = await temp(t);
    const maDir = path.join(root, 'Sinkron to MA');
    await fs.mkdir(maDir, { recursive: true });
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<job version="9.0">
  <syncjob>
    <tables all="no">
      <table><name>usulan_kurator</name><columns all="yes" /></table>
      <table><name>perkara_proses</name><columns all="yes" /></table>
      <table><name>jenis_dokumen</name><columns all="yes" /></table>
    </tables>
  </syncjob>
</job>`;
    const jobXmlPath = path.join(maDir, 'job.xml');
    await fs.writeFile(jobXmlPath, sampleXml);
    await fs.writeFile(path.join(maDir, 'SJA.exe'), 'EXE');
    await fs.writeFile(path.join(maDir, 'job.bat'), '@"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');

    assert.deepEqual(extractXmlTableNamesReadOnly(jobXmlPath), ['usulan_kurator', 'perkara_proses', 'jenis_dokumen']);
    const outSubset = path.join(root, 'subset.xml');
    const built = buildTempSubsetXml(jobXmlPath, ['usulan_kurator', 'perkara_proses'], outSubset);
    assert.equal(built.ok, true);
    assert.deepEqual(built.tables, ['perkara_proses', 'usulan_kurator']); // EIS core first!
    assert.equal(await fs.readFile(jobXmlPath, 'utf8'), sampleXml);

    // 6) Selective auto-retry recovers failed & mid-step missing tables via temp XML and cleans up temp XML
    const repDir = path.join(root, 'reports');
    const misDir = path.join(root, 'mis');
    await fs.mkdir(repDir, { recursive: true });
    await fs.mkdir(misDir, { recursive: true });
    for (const f of ['auto-sinkron.mjs', 'config.json']) await fs.writeFile(path.join(misDir, f), '');

    const calls = [];
    let seenTempXmlPath = '';
    const manual = createWindowsSync({
        directory: repDir,
        jobsDir: root,
        misDir,
        retryDelayMs: 0,
        async runStep(_cmd, args) {
            calls.push(args[0]);
            const logPath = args.find(a => a.startsWith('-l')).slice(2);
            const sessPath = args.find(a => a.startsWith('-s')).slice(2);
            if (args[0] === 'job.xml') {
                await fs.writeFile(
                    logPath,
                    'usulan_kurator 0 0 0 0 0\n' +
                    'perkara_proses 100 98 Error No. 10\n' +
                    'HTTP Error. Could not connect to the tunneling URL.\n'
                );
                await fs.writeFile(sessPath, '<sjasession><errors><error table="perkara_proses">Error No. 10</error></errors></sjasession>');
                return 1;
            }
            seenTempXmlPath = args[0];
            assert.notEqual(seenTempXmlPath, jobXmlPath);
            assert.deepEqual(extractXmlTableNamesReadOnly(seenTempXmlPath), ['perkara_proses', 'jenis_dokumen']);
            await fs.writeFile(
                logPath,
                'perkara_proses 100 98 2 0 0\n' +
                'jenis_dokumen 7 7 0 0 0\n'
            );
            await fs.writeFile(sessPath, '<sjasession />');
            return 0;
        }
    });

    const started = manual.start('ma');
    assert.ok(started);
    while (manual.status().activeId) await new Promise(r => setTimeout(r, 15));
    assert.equal(calls.length, 2);
    assert.equal(require('node:fs').existsSync(seenTempXmlPath), false); // Temp XML removed in finally!
    assert.equal(await fs.readFile(jobXmlPath, 'utf8'), sampleXml); // Vendor XML untouched!

    const report = JSON.parse(await fs.readFile(path.join(repDir, `${started}.json`), 'utf8'));
    assert.equal(report.stages[0].status, 'ok');
    assert.equal(report.stages[0].errors.length, 0);
    assert.equal(report.stages[0].tables.length, 3);
    const recovered = report.stages[0].tables.find(x => x.table === 'perkara_proses');
    assert.equal(recovered.error, undefined);
    assert.equal(recovered.retriedOk, true);
    assert.equal(recovered.inserted, 2);
});

test('progress-aware selective auto-retry clears failing tables one-by-one and circuit-breaks after 3 stagnant passes', async t => {
    const { extractXmlTableNamesReadOnly } = require('./preflight.cjs');
    const root = await temp(t);
    const maDir = path.join(root, 'Sinkron to MA');
    await fs.mkdir(maDir, { recursive: true });
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<job version="9.0">
  <syncjob>
    <tables all="no">
      <table><name>perkara_proses</name><columns all="yes" /></table>
      <table><name>jenis_dokumen</name><columns all="yes" /></table>
      <table><name>usulan_kurator</name><columns all="yes" /></table>
    </tables>
  </syncjob>
</job>`;
    await fs.writeFile(path.join(maDir, 'job.xml'), sampleXml);
    await fs.writeFile(path.join(maDir, 'SJA.exe'), 'EXE');
    await fs.writeFile(path.join(maDir, 'job.bat'), '@"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');

    const repDir = path.join(root, 'reports');
    const misDir = path.join(root, 'mis');
    await fs.mkdir(repDir, { recursive: true });
    await fs.mkdir(misDir, { recursive: true });
    for (const f of ['auto-sinkron.mjs', 'config.json']) await fs.writeFile(path.join(misDir, f), '');

    // Scenario A: 3 failing tables recover sequentially across 3 selective passes (only failing tables retried!)
    const seenSubsets = [];
    const seenTempFiles = [];
    let passIdx = 0;
    const manualA = createWindowsSync({
        directory: repDir,
        jobsDir: root,
        misDir,
        retryDelayMs: 0,
        maxSelectiveRetries: 6,
        async runStep(_cmd, args) {
            const logPath = args.find(a => a.startsWith('-l')).slice(2);
            const sessPath = args.find(a => a.startsWith('-s')).slice(2);
            if (args[0] === 'job.xml') {
                await fs.writeFile(
                    logPath,
                    'perkara_proses 10 9 Error No. 10\n' +
                    'jenis_dokumen 7 7 Error No. 0\n' +
                    'usulan_kurator 0 0 Error No. 0\n'
                );
                await fs.writeFile(sessPath, '<sjasession><errors><error table="perkara_proses">Error No. 10</error></errors></sjasession>');
                return 1;
            }
            passIdx++;
            seenTempFiles.push(args[0]);
            const subsetTables = extractXmlTableNamesReadOnly(args[0]);
            seenSubsets.push(subsetTables);
            if (passIdx === 1) {
                await fs.writeFile(logPath, 'perkara_proses 10 9 1 0 0\njenis_dokumen 7 7 Error No. 0\nusulan_kurator 0 0 Error No. 0\n');
                await fs.writeFile(sessPath, '<sjasession><errors><error table="jenis_dokumen">Error No. 0</error></errors></sjasession>');
                return 1;
            }
            if (passIdx === 2) {
                await fs.writeFile(logPath, 'jenis_dokumen 7 7 0 0 0\nusulan_kurator 0 0 Error No. 0\n');
                await fs.writeFile(sessPath, '<sjasession><errors><error table="usulan_kurator">Error No. 0</error></errors></sjasession>');
                return 1;
            }
            await fs.writeFile(logPath, 'usulan_kurator 0 0 0 0 0\n');
            await fs.writeFile(sessPath, '<sjasession />');
            return 0;
        }
    });

    const idA = manualA.start('ma');
    while (manualA.status().activeId) await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(seenSubsets, [
        ['perkara_proses', 'jenis_dokumen', 'usulan_kurator'],
        ['jenis_dokumen', 'usulan_kurator'],
        ['usulan_kurator']
    ]);
    for (const tmpPath of seenTempFiles) {
        assert.equal(require('node:fs').existsSync(tmpPath), false);
    }
    const repA = JSON.parse(await fs.readFile(path.join(repDir, `${idA}.json`), 'utf8'));
    assert.equal(repA.stages[0].status, 'ok');
    assert.equal(repA.stages[0].errors.length, 0);

    // Scenario B: permanent 502 circuit-breaks cleanly after 3 stagnant passes
    let stagnantRuns = 0;
    const manualB = createWindowsSync({
        directory: repDir,
        jobsDir: root,
        misDir,
        retryDelayMs: 0,
        maxSelectiveRetries: 8,
        async runStep(_cmd, args) {
            const logPath = args.find(a => a.startsWith('-l')).slice(2);
            const sessPath = args.find(a => a.startsWith('-s')).slice(2);
            if (args[0] === 'job.xml') {
                await fs.writeFile(logPath, 'jenis_dokumen 7 7 0 0 0\nusulan_kurator 0 0 0 0 0\nperkara_proses 10 9 Error No. 10\n');
                await fs.writeFile(sessPath, '<sjasession><errors><error table="perkara_proses">Error No. 10</error></errors></sjasession>');
                return 1;
            }
            stagnantRuns++;
            await fs.writeFile(logPath, 'perkara_proses 10 9 Error No. 10\n');
            await fs.writeFile(sessPath, '<sjasession><errors><error table="perkara_proses">Error No. 10</error></errors></sjasession>');
            return 1;
        }
    });

    const idB = manualB.start('ma');
    while (manualB.status().activeId) await new Promise(r => setTimeout(r, 15));
    assert.equal(stagnantRuns, 3);
    const repB = JSON.parse(await fs.readFile(path.join(repDir, `${idB}.json`), 'utf8'));
    assert.equal(repB.stages[0].status, 'failed'); // 1/3 failed (33% >= 25% threshold)
    assert.equal(repB.stages[0].tables.filter(x => x.error).length, 1);
});

test('sequence runs configured waves concurrently and starts wave 2 only after wave 1 finishes', async () => {
    const keys = ['ma', 'pt', 'web', 'mis'];
    const run = { stages: keys.map(key => ({ key, status: 'pending' })) };
    const events = [];
    const wave1Started = new Set();
    const wave1BothActive = Promise.withResolvers();

    const code = await sequence(run, keys.map(key => async () => {
        events.push(`start:${key}`);
        if (key === 'ma' || key === 'web') {
            wave1Started.add(key);
            if (wave1Started.size === 2) wave1BothActive.resolve();
            await wave1BothActive.promise;
        } else {
            assert.ok(run.stages[0].finishedAt && run.stages[2].finishedAt, 'Wave 1 must finish before Wave 2 starts');
        }
        await new Promise(resolve => setImmediate(resolve));
        events.push(`end:${key}`);
        return 'ok';
    }), () => {}, () => {}, { waves: [[0, 2], [1, 3]] });

    assert.equal(code, 0);
    assert.ok(run.finishedAt);
    assert.equal(events.slice(0, 2).sort().join(','), 'start:ma,start:web');
    assert.ok(events.indexOf('start:pt') > events.indexOf('end:ma'));
    assert.ok(events.indexOf('start:mis') > events.indexOf('end:web'));
});

test('pingSyncTargetsReadOnly probes only requested keys when keys filter is given', async t => {
    const root = await temp(t);
    const misDir = path.join(root, 'mis');
    await fs.mkdir(misDir);
    await fs.writeFile(path.join(misDir, 'config.json'), JSON.stringify({ baseUrl: 'http://127.0.0.1:9/mis' }));
    for (const folder of ['Sinkron to MA', 'Sinkron to PT-Kepri', 'Sinkron Web']) {
        const cwd = path.join(root, folder);
        await fs.mkdir(cwd);
        await fs.writeFile(path.join(cwd, 'job.xml'), `<job><target><host>127.0.0.1</host><port>3306</port></target></job>`);
    }
    const { pingSyncTargetsReadOnly } = require('./preflight.cjs');
    let calls = 0;
    const res = await pingSyncTargetsReadOnly({
        jobsDir: root,
        misDir,
        keys: ['ma'],
        probeFn: async () => {
            calls++;
            return { reachable: true, latencyMs: 12, detail: 'ok' };
        }
    });
    assert.equal(calls, 1);
    assert.deepEqual(res.targets.map(item => item.key), ['ma']);
});

test('windows eisCore mode builds subset XML outside vendor dir, skips delegasi, passes --eis-core to MIS, and records mode=eis_core', async t => {
    const root = await temp(t);
    const repDir = path.join(root, 'reports');
    const misDir = path.join(root, 'mis');
    await fs.mkdir(repDir, { recursive: true });
    await fs.mkdir(misDir, { recursive: true });
    for (const file of ['auto-sinkron.mjs', 'config.json']) await fs.writeFile(path.join(misDir, file), '');

    const makeXml = tables => `<job><tables>\n${tables.map(name => `<table><name>${name}</name></table>`).join('\n')}\n</tables></job>`;
    const vendorJobXml = makeXml(['perkara', 'perkara_proses', 'tabel_referensi_statis']);
    const maDir = path.join(root, 'Sinkron to MA');
    await fs.mkdir(maDir, { recursive: true });
    await fs.writeFile(path.join(maDir, 'SJA.exe'), 'stub');
    await fs.writeFile(path.join(maDir, 'delegasi.xml'), makeXml(['delegasi_masuk']));
    await fs.writeFile(path.join(maDir, 'job.xml'), vendorJobXml);
    await fs.writeFile(path.join(maDir, 'job.bat'), '"SJA.exe" "delegasi.xml" -l"job.log" -s"session.xml"\r\n"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');

    for (const folder of ['Sinkron to PT-Kepri', 'Sinkron Web']) {
        const cwd = path.join(root, folder);
        await fs.mkdir(cwd, { recursive: true });
        await fs.writeFile(path.join(cwd, 'SJA.exe'), 'stub');
        await fs.writeFile(path.join(cwd, 'job.xml'), vendorJobXml);
        await fs.writeFile(path.join(cwd, 'job.bat'), '"SJA.exe" "job.xml" -l"job.log" -s"session.xml"\r\n');
    }

    const { extractXmlTableNamesReadOnly } = require('./preflight.cjs');
    const seenTempXmls = [];
    let misSawFlag = false;
    let delegasiCalled = false;
    const manual = createWindowsSync({
        directory: repDir,
        jobsDir: root,
        misDir,
        retryDelayMs: 0,
        parallelStages: true,
        async runStep(_cmd, args, cwd, _env, output) {
            if (cwd === misDir) {
                misSawFlag = args.includes('--eis-core');
                await fs.writeFile(output, 'Semua tabel target sudah sinkron.\n');
                return 0;
            }
            if (args[0] === 'delegasi.xml') {
                delegasiCalled = true;
                return 0;
            }
            const logPath = args.find(a => a.startsWith('-l')).slice(2);
            const sessPath = args.find(a => a.startsWith('-s')).slice(2);
            seenTempXmls.push({ xml: args[0], tables: extractXmlTableNamesReadOnly(args[0]) });
            await fs.writeFile(logPath, 'perkara 10 10 0 0 0\nperkara_proses 20 20 0 0 0\n');
            await fs.writeFile(sessPath, '<sjasession />');
            return 0;
        }
    });

    const id = manual.start('all', { eisCore: true });
    while (manual.status().activeId) await new Promise(r => setTimeout(r, 15));

    assert.equal(delegasiCalled, false);
    assert.equal(misSawFlag, true);
    assert.equal(seenTempXmls.length, 3);
    for (const entry of seenTempXmls) {
        assert.deepEqual(entry.tables, ['perkara', 'perkara_proses']);
        assert.equal(require('node:fs').existsSync(entry.xml), false);
    }
    assert.equal(await fs.readFile(path.join(maDir, 'job.xml'), 'utf8'), vendorJobXml);
    const report = JSON.parse(await fs.readFile(path.join(repDir, `${id}.json`), 'utf8'));
    assert.equal(report.mode, 'eis_core');
    assert.equal(report.stages[0].expectedTables, 2);
    assert.equal(report.stages[0].steps.find(s => s.part === 'delegasi').status, 'skipped');
    assert.equal(report.stages[0].status, 'ok');
});
