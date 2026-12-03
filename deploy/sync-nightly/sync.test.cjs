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
const { misReport, sjaReport } = require('./report.cjs');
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

test('report distinguishes a count mismatch, SJA Error No. rows, sanitized errors, and a confirmed reset', () => {
    const sja = sjaReport(
        '`perkaraprosesweb` 38072 38070 2 3 0\n' +
        "perkara_proses               38081    38081  Error No. 10\n" +
        " - Could not get FIELD information for '`hasilpemungutansuaraweb`' at http://secret.example/tunnel.php\n" +
        "Field count not equal for 'perkara_pk' table",
        'job'
    );
    assert.equal(sja.hadError, true);
    assert.deepEqual(sja.tables, [
        { table: 'perkaraprosesweb', part: 'job', source: 38072, target: 38070, inserted: 2, updated: 3, deleted: 0 },
        { table: 'perkara_proses', part: 'job', source: 38081, target: 38081, inserted: null, updated: null, deleted: null, error: 'Error No. 10' }
    ]);
    assert.equal(sja.errors.length, 3);
    assert.equal(sja.errors[1].table, 'hasilpemungutansuaraweb');
    assert.ok(!JSON.stringify(sja.errors).includes('secret.example'));
    assert.equal(sja.errors[2].table, 'perkara_pk');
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
        lastSync: null,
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
        stages: [{ key: 'mis', status: 'partial', errors: [{ table: 'perkara_biaya', message: 'Check http://internal.local/secret' }], tables: [{ table: 'perkara_biaya', before: 7014, after: 7016, raw: 'private' }] }]
    }));
    const indexPayload = await (await fetch(origin)).json();
    assert.deepEqual(indexPayload.runs, [{ id, startedAt }]);
    assert.equal(indexPayload.lastSync.id, id);
    assert.equal(indexPayload.lastSync.trigger, 'cron');
    assert.equal(indexPayload.lastSync.overallStatus, 'partial');
    const detail = await (await fetch(`${origin}/${id}`)).json();
    assert.equal(detail.trigger, 'cron');
    assert.equal(detail.stages[3].tables[0].after, 7016);
    assert.equal(detail.stages[3].tables[0].before, 7014);
    assert.equal(detail.stages[3].errors[0].table, 'perkara_biaya');
    assert.ok(!detail.stages[3].errors[0].message.includes('internal.local'));
    assert.ok(!JSON.stringify(detail).includes('private'));
    assert.equal((await fetch(`${origin}/missing`)).status, 404);
    assert.equal((await fetch(`${origin}/${id}`, { method: 'POST' })).status, 404);
});

test('MIS HTTPS adapter gates dry-run writes and forwards a live reset only to loopback', async t => {
    const dir = await temp(t);
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
    const received = [];
    const upstreamPort = await listen(t, http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        received.push([req.url, Buffer.concat(chunks).toString()]);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"st":1}');
    }));
    const ca = await fs.readFile(cert);
    function post(url, endpoint, body = 'draw=1') {
        return new Promise((resolve, reject) => {
            const request = https.request(`${url}/Sinkronisasi/${endpoint}`, { ca, method: 'POST' }, response => {
                response.resume();
                resolve(response.statusCode);
            });
            request.once('error', reject);
            request.end(body);
        });
    }
    for (const readOnly of [true, false]) {
        const { server, url } = await startMisLoopback({ key, cert, readOnly, upstreamPort });
        t.after(() => server.close());
        assert.equal(await post(new URL(url).origin + '/mis', 'resetparsial'), 404);
        assert.equal(await post(url, 'data'), 200);
        assert.equal(await post(url, 'resetparsial', 'username=sample&password=sample'), readOnly ? 404 : 200);
        if (readOnly) assert.equal(await post(url, 'kirimparsial'), 404);
    }
    assert.deepEqual(received, [
        ['/mis/Sinkronisasi/data', 'draw=1'], ['/mis/Sinkronisasi/data', 'draw=1'],
        ['/mis/Sinkronisasi/resetparsial', 'username=sample&password=sample']
    ]);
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
    assert.deepEqual(await started.json(), { id: '2026-12-03T12-00-00-000Z' });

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
