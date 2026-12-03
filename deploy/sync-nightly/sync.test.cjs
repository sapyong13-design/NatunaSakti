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

test('report distinguishes a count mismatch, a confirmed reset, and a partial SJA failure', () => {
    const sja = sjaReport('`perkaraprosesweb` 38072 38070 2 3 0\n - Could not get FIELD information', 'job');
    assert.equal(sja.hadError, true);
    assert.deepEqual(sja.tables[0], { table: 'perkaraprosesweb', part: 'job', source: 38072, target: 38070, inserted: 2, updated: 3, deleted: 0 });
    const mis = misReport('   [a] Reset: DITERIMA MIS (0.1s)\n   [c] Reset: BELUM TERKONFIRMASI (1s)\nRINGKASAN HASIL AKHIR\n a 7.016 7.017 7.016 JUMLAH SAMA / DITERIMA MIS\n b 431 429 429 SELISIH +2 / DITERIMA MIS');
    assert.deepEqual(mis, [
        { table: 'a', local: 7016, before: 7017, after: 7016, comparable: true, outcome: 'accepted', reset: 'accepted' },
        { table: 'b', local: 431, before: 429, after: 429, comparable: true, outcome: 'accepted', reset: null },
        { table: 'c', reset: 'uncertain' }
    ]);
});

test('read-only monitor serves the newest report without raw response or credentials', async t => {
    const dir = await temp(t);
    const app = express();
    app.use('/api/sync-monitor', createSyncMonitor(dir));
    const origin = `http://127.0.0.1:${await listen(t, http.createServer(app))}/api/sync-monitor`;
    assert.deepEqual(await (await fetch(origin)).json(), { configured: true, runs: [] });
    const startedAt = '2026-12-03T15:00:00.000Z';
    const id = '2026-12-03T15-00-00-000Z';
    await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify({ startedAt, password: 'private', stages: [{ key: 'mis', status: 'partial', tables: [{ table: 'perkara_biaya', before: 7014, after: 7016, raw: 'private' }] }] }));
    assert.deepEqual(await (await fetch(origin)).json(), { configured: true, runs: [{ id, startedAt }] });
    const detail = await (await fetch(`${origin}/${id}`)).json();
    assert.equal(detail.stages[3].tables[0].after, 7016);
    assert.equal(detail.stages[3].tables[0].before, 7014);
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
