const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const createEisRouter = require('./eis');

const labels = ['Verifikasi Dokumen Elektronik Elitigasi', 'Verifikasi Dokumen Elektronik E-Litigasi'];

test('e-Litigasi findings do not substitute SIPP bundels for official entries', async () => {
    const period = '2026-10';
    const officialRows = labels.map(label => ({
        label, headers: ['Jumlah', 'Sesuai', 'Tidak'], details: [{ values: ['24', '19', '5'] }], points: '15.83'
    }));
    const app = express();
    app.use(createEisRouter(null, { get: () => ({ snapshot: { period, tabs: [{ id: 'kesesuaian', rows: officialRows }] } }) }));
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        for (const label of labels) {
            const params = new URLSearchParams({ period, label });
            const response = await fetch(`${base}/findings?${params}`);
            assert.equal(response.status, 200);
            const result = await response.json();
            assert.equal(result.status, 'unavailable');
            assert.deepEqual(result.findings, []);
            assert.equal(result.context, undefined);
        }
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('GET /trend returns cached monthly scores and GET /mis-status parses MIS table payload', async () => {
    const { parseMisTableRows } = require('../services/misSyncStatus');
    const parsed = parseMisTableRows({
        remote_status: 'ok',
        data: [
            ['1', 'perkara', '2,194', '2,194', '26/11/2026', '26/11/2026'],
            ['2', 'perkara_saksi', '150', '145', '26/11/2026', '26/11/2026'],
            ['3', 'perkara_putusan_pemberitahuan_putusan', '6,399', '5,350', '26/11/2026', '26/11/2026']
        ]
    });
    assert.deepEqual(parsed.summary, { total: 3, ok: 1, behind: 1, excess: 0, knownBug: 1 });

    const sampleSnapshot = (period, total) => ({
        period,
        fetchedAt: `${period}-27T03:00:00.000Z`,
        tabs: [
            { id: 'kinerja', rows: [] },
            { id: 'kepatuhan', rows: [] },
            { id: 'kelengkapan', rows: [] },
            { id: 'kesesuaian', rows: [] },
            {
                id: 'konversi',
                rows: [
                    { label: 'Kinerja', details: [{ values: ['130', '105', '80.77'] }], points: '80.77' },
                    { label: 'Kepatuhan', details: [{ values: ['466', '449.5', '96.46'] }], points: '96.46' },
                    { label: 'Kelengkapan', details: [{ values: ['135', '130', '96.30'] }], points: '96.30' },
                    { label: 'Kesesuaian', details: [{ values: ['235', '207.73', '88.40'] }], points: '88.40' },
                    { label: '% Implementasi SIPP', details: [{ values: [String(total)] }], points: String(total) }
                ]
            }
        ]
    });
    const app = express();
    app.use(createEisRouter(
        null,
        {
            get: () => ({ snapshot: null }),
            list: () => [{ period: '2026-10', snapshot: sampleSnapshot('2026-10', 92.12) }, { period: '2026-11', snapshot: sampleSnapshot('2026-11', 90.48) }]
        },
        { misReader: async () => parsed }
    ));
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const trendRes = await fetch(`${base}/trend`);
        assert.equal(trendRes.status, 200);
        const trend = await trendRes.json();
        assert.equal(trend.items.length, 2);
        assert.equal(trend.items[1].total, 90.48);

        const misRes = await fetch(`${base}/mis-status`);
        assert.equal(misRes.status, 200);
        const mis = await misRes.json();
        assert.equal(mis.summary.behind, 1);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('GET /score includes snapshotDiff, GET /reconcile aggregates fixable cases, GET /findings inspects satker sync, and GET /export-findings outputs CSV', async () => {
    const Database = require('better-sqlite3');
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, jenis_perkara TEXT, sipp_synced INTEGER);
        INSERT INTO perkara VALUES (99, '55/Pid.B/2026/PN Ntn', 'Pidana', 1);`);
    const syncDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eis-sync-'));
    fs.writeFileSync(path.join(syncDir, '2026-12-16T01-00-00-000Z.json'), JSON.stringify({
        startedAt: '2026-12-16T01:00:00.000Z',
        finishedAt: '2026-12-16T01:05:00.000Z',
        stages: [{ key: 'web', status: 'ok', finishedAt: '2026-12-16T01:03:00.000Z', steps: [{ part: 'job', status: 'ok' }], tables: [{ table: 'perkara' }] }]
    }));
    const mkSnap = (fetchedAt, tidak, totalPts) => ({
        period: '2026-12',
        fetchedAt,
        tabs: [
            { id: 'kinerja', rows: [] },
            { id: 'kepatuhan', rows: [] },
            {
                id: 'kelengkapan',
                rows: [
                    { label: 'E-Document Putusan Akhir/Penetapan', description: '', headers: ['Jumlah', 'Sesuai', 'Tidak'], details: [{ values: ['1', tidak ? '0' : '1', String(tidak)] }], points: tidak ? '0' : '15' },
                    { label: 'Pelaksanaan Sinkronisasi SIPP Web', description: '', headers: ['Jumlah'], details: [{ values: ['1'] }], points: '10' }
                ]
            },
            { id: 'kesesuaian', rows: [] },
            {
                id: 'konversi',
                rows: [
                    { label: 'Kinerja', details: [{ values: ['100', '100', '100'] }], points: '100' },
                    { label: 'Kepatuhan', details: [{ values: ['100', '100', '100'] }], points: '100' },
                    { label: 'Kelengkapan', details: [{ values: ['25', tidak ? '10' : '25', tidak ? '40' : '100'] }], points: tidak ? '40' : '100' },
                    { label: 'Kesesuaian', details: [{ values: ['100', '100', '100'] }], points: '100' },
                    { label: '% Implementasi SIPP', details: [{ values: [String(totalPts)] }], points: String(totalPts) }
                ]
            }
        ]
    });
    const app = express();
    app.use(createEisRouter(
        db,
        {
            get: () => ({ snapshot: mkSnap('2026-12-16T02:00:00.000Z', 1, 85) }),
            getPreviousSnapshot: () => mkSnap('2026-12-15T02:00:00.000Z', 0, 100)
        },
        {
            syncReportsDir: syncDir,
            misReader: async () => ({ status: 'ready', tables: [], indicatorMap: {} }),
            batchReader: async () => ({
                compliance: {
                    'putusan-doc': {
                        basis: 'Putusan',
                        mode: 'presence',
                        rows: [{ nomor_perkara: '55/Pid.B/2026/PN Ntn', event_at: '2026-12-10', present: 0 }]
                    }
                },
                audits: { witness: { entries: [], hearings: [] }, bas: [] },
                staff: { '55/Pid.B/2026/PN Ntn': { hakim: 'Hakim A', pp: 'PP Budi', js: null } }
            })
        }
    ));
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const score = await (await fetch(`${base}/score?period=2026-12`)).json();
        assert.equal(score.snapshotDiff.totalDeltaPp, -15);
        assert.equal(score.snapshotDiff.changes[0].tidakAfter, 1);

        const rec = await (await fetch(`${base}/reconcile?period=2026-12`)).json();
        assert.equal(rec.status, 'ready');
        assert.equal(rec.summary.totalFindings, 1);
        assert.equal(rec.summary.fixableCount, 1);
        assert.equal(rec.allFindings[0].pp, 'PP Budi');
        assert.equal(rec.allFindings[0].id, 99);

        const satker = await (await fetch(`${base}/findings?period=2026-12&label=${encodeURIComponent('Pelaksanaan Sinkronisasi SIPP Web')}`)).json();
        assert.equal(satker.context.kind, 'satker_sync');
        assert.equal(satker.context.syncInfo.dataOkInPeriod, 1);

        const csvRes = await fetch(`${base}/export-findings?period=2026-12`);
        assert.equal(csvRes.status, 200);
        const csv = await csvRes.text();
        assert.match(csv, /55\/Pid\.B\/2026\/PN Ntn/);
        assert.match(csv, /PP Budi/);
    } finally {
        await new Promise(resolve => server.close(resolve));
        db.close();
        fs.rmSync(syncDir, { recursive: true, force: true });
    }
});
