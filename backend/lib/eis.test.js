const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { currentEisPeriod, parseEisPeriod } = require('./eisPeriod');
const { getEisFindings } = require('./eisFindings');
const { createOfficialEis } = require('../services/eisOfficial');

test('uses Jakarta month rollover and inclusive leap-month boundaries', () => {
    assert.equal(currentEisPeriod(new Date('2026-11-30T16:59:59Z')), '2026-11');
    assert.equal(currentEisPeriod(new Date('2026-11-30T17:00:00Z')), '2026-12');
    assert.deepEqual(parseEisPeriod('2024-02'), { year: 2024, month: 2, start: '2024-02-01', end: '2024-02-29' });
    assert.throws(() => parseEisPeriod(['2026-11']), RangeError);
});

test('BHT audit lists missing records as candidates and excludes wrong month, stale detail and manual cases', () => {
    const db = new Database(':memory:');
    try {
        db.exec(`CREATE TABLE perkara (id INTEGER, nomor_perkara TEXT, tanggal_putus TEXT, sipp_synced INTEGER);
            CREATE TABLE putusan_perkara (nomor_perkara TEXT, tanggal_putusan TEXT, fetched_at TEXT, raw_json TEXT);
            INSERT INTO perkara VALUES (1,'sample-a','2026-11-30',1),(2,'sample-b','2026-11-01',1),
              (3,'sample-c','2026-12-01',1),(4,'sample-d','2026-11-01',1),(5,'sample-e','2026-11-03',0);
            INSERT INTO putusan_perkara VALUES
              ('sample-a','2026-11-30','2026-12-01','[{"label":"Tanggal Putusan","value":"2026-11-30"}]'),
              ('sample-b','2026-11-01','2026-12-01','[{"label":"Tanggal BHT","value":"2026-11-16"}]'),
              ('sample-c','2026-12-01','2026-12-01','[]'),
              ('sample-d','2026-11-02','2026-12-01','[]'),
              ('sample-e','2026-11-03','2026-12-01','[]');`);
        const audit = getEisFindings(db, '2026-11', 'Pelaksanaan BHT');
        assert.equal(audit.status, 'partial');
        assert.deepEqual(audit.findings.map(x => x.id), [1]);
        assert.equal(audit.evaluated, 1);
        assert.equal(audit.unknown, 2);
        assert.equal(getEisFindings(db, '2026-11', 'Pencatatan Saksi').status, 'unavailable');
    } finally {
        db.close();
    }
});

test('preserves last good EIS snapshot when Badilum fails and limits automatic refresh to a Jakarta day', async () => {
    const db = new Database(':memory:');
    try {
        let now = new Date('2026-11-23T16:59:59Z');
        let calls = 0;
        const tabs = ['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian', 'konversi'].map(id => ({
            id, rows: [{ label: 'Contoh', description: '', headers: ['Jumlah'], details: [{ values: ['1'] }], points: '1' }]
        }));
        const options = {
            clock: () => now,
            reader: async () => ++calls === 1 ? { status: 'ready', tabs } : { status: 'unavailable' }
        };
        const official = createOfficialEis(db, options);
        const [first, joined] = await Promise.all([official.refresh('2026-11'), official.refresh('2026-11')]);
        assert.equal(first.status, 'ready');
        assert.deepEqual(first, joined);
        assert.equal(calls, 1);
        const restarted = createOfficialEis(db, options);
        assert.equal((await restarted.refresh('2026-11')).status, 'ready');
        assert.equal(calls, 1);
        now = new Date('2026-11-23T17:00:00Z');
        const afterMidnight = await restarted.refresh('2026-11');
        assert.equal(afterMidnight.status, 'unavailable');
        assert.deepEqual(afterMidnight.snapshot, first.snapshot);
        assert.equal(calls, 2);
    } finally {
        db.close();
    }
});

test('does not auto-refresh previous months unless forced', async () => {
    const db = new Database(':memory:');
    try {
        const now = new Date('2026-11-27T06:00:00Z');
        let calls = 0;
        const tabs = ['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian', 'konversi'].map(id => ({
            id, rows: [{ label: 'Contoh', description: '', headers: ['Jumlah'], details: [{ values: ['1'] }], points: '1' }]
        }));
        const official = createOfficialEis(db, {
            clock: () => now,
            reader: async () => { calls++; return { status: 'ready', tabs }; }
        });
        assert.equal((await official.refresh('2026-10')).status, 'empty');
        assert.equal(calls, 0);
        assert.equal((await official.refresh('2026-10', { force: true })).status, 'ready');
        assert.equal(calls, 1);
        assert.equal((await official.refresh('2026-10')).status, 'ready');
        assert.equal(calls, 1);
    } finally {
        db.close();
    }
});

test('reads and validates the public five-tab EIS snapshot without Chromium', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const period = '2026-12';
    const origin = 'https://evaluasi.badilum.mahkamahagung.go.id';
    const csrf = 'csrf_cookie_EvaluasiImplementasiSIPP';
    const filters = { pengadilan_tinggi: '72', kategori: '-1', kelas: '-1', bulan_awal: '12', bulan_akhir: '12', tahun_awal: '2026', tahun_akhir: '2026' };
    const criteria = ['Kinerja', 'Kepatuhan', 'Kelengkapan', 'Kesesuaian'];
    const selections = Object.entries(filters).map(([name, value]) => `<select id="${name}"><option value="${value}"></option></select>`).join('');
    const table = (id, columns) => `<table><thead><tr>${columns.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody id="${id}"></tbody></table>`;
    const tables = table('courts', ['#', 'PENGADILAN']).replace('<table>', '<table id="TabelData">') +
        Array.from({ length: 5 }, (_, i) => table(`tabel_detil_evaluasi_tab${i + 1}`, i === 4
            ? ['#', 'KATEGORI', 'NILAI MAKSIMAL', 'NILAI SATKER', 'KONVERSI %'] : ['#', 'UNSUR', 'DETAIL', 'POINT'])).join('');
    const modal = { st: 1, nama_pengadilan: 'PN Natuna', periode: 'Periode Desember 2026 s.d Desember 2026', pn_id: 'satker', tahun_awal: 'year', tahun_akhir: 'year', bulan_awal: 'month', bulan_akhir: 'month' };
    const row = (label) => `<tr><td>1</td><td><strong>${label}</strong><br>a. Pertama<br>b. Kedua</td>
        <td><table><tr><th>Jumlah</th><th>Tidak</th></tr><tr><td>3</td><td></td></tr><tr><td>4</td><td>1</td></tr></table></td><td>10</td></tr>`;
    const [valid, wrongMonth, challenge, partialDraw, incompleteTab, noCourt] = ['valid', 'wrongMonth', 'challenge', 'partialDraw', 'incompleteTab', 'noCourt'];
    let scenario = valid;
    const calls = [];
    const official = createOfficialEis(db, { clock: () => new Date('2026-12-04T00:00:00Z'), async fetcher(url, opts) {
        assert.equal(new URL(url).origin, origin);
        assert.equal(opts.redirect, 'error');
        const endpoint = new URL(url).pathname;
        calls.push(endpoint);
        if (endpoint === '/evaluasi3') {
            return new Response(`<script>var site_key = ${scenario === challenge ? "'enabled'" : "''"};</script>${selections}<input id="token_2" value="public-form">${tables}`, {
                headers: [['Set-Cookie', `${csrf}=first; Secure`], ['Set-Cookie', 'session_id=public-session'], ['Set-Cookie', 'unrelated=not-forwarded']]
            });
        }
        assert.equal(opts.method, 'POST');
        assert.equal(opts.headers.cookie, `${csrf}=${endpoint === '/evaluasipn' ? 'first' : 'second'}; session_id=public-session`);
        assert.equal(opts.body.get('token'), endpoint === '/evaluasipn' ? 'first' : 'second');
        if (endpoint === '/evaluasipn') {
            for (const [name, value] of Object.entries(filters)) assert.equal(opts.body.get(name), value);
            assert.equal(opts.body.get('length'), '-1');
            assert.equal(opts.body.get('token_2'), 'public-form');
            const court = `<a onclick="BukaModal('searchPn','searchYear','searchYear','searchMonth','searchMonth','score')">PN Natuna</a>`;
            const data = [['1', scenario === noCourt ? 'PN Lain' : court]];
            return Response.json({ draw: 1, recordsFiltered: scenario === partialDraw ? 2 : 1, data }, { headers: { 'Set-Cookie': `${csrf}=second` } });
        }
        if (endpoint === '/HalamanUtamaBaru/modal') {
            assert.equal(opts.body.get('pn_id'), 'searchPn');
            return Response.json({ ...modal, periode: scenario === wrongMonth ? 'Periode November 2026 s.d November 2026' : modal.periode });
        }
        const index = Number(endpoint.at(-1));
        assert.ok(index >= 1 && index <= 5);
        assert.equal(opts.body.get('pn_id'), 'satker');
        assert.equal(opts.body.get('bulan_awal'), 'month');
        return Response.json({ st: 1, tabel: scenario === incompleteTab && index === 2 ? '' : index === 5
            ? criteria.map((label, i) => `<tr><td>${i + 1}</td><td>${label}</td><td>20</td><td>10</td><td>50</td></tr>`).join('') +
                '<tr><td colspan="4">% Implementasi SIPP</td><td>50</td></tr>' : row(criteria[index - 1]) });
    } });
    const result = await official.refresh(period);
    assert.equal(result.status, 'ready', result.error);
    assert.equal(result.snapshot.period, period);
    assert.equal(result.snapshot.tabs.length, 5);
    assert.deepEqual(result.snapshot.tabs[0].rows[0].details, [
        { label: 'a. Pertama', values: ['3', ''] }, { label: 'b. Kedua', values: ['4', '1'] }
    ]);
    assert.equal(result.snapshot.tabs[4].rows.at(-1).points, '50');
    for (const [failure, requestCount] of [[wrongMonth, 3], [challenge, 1], [partialDraw, 2], [incompleteTab, 5], [noCourt, 2]]) {
        scenario = failure;
        calls.length = 0;
        const refreshed = await official.refresh(period, { force: true });
        assert.equal(refreshed.status, failure === noCourt ? 'unpublished' : 'unavailable', failure);
        assert.deepEqual(refreshed.snapshot, result.snapshot);
        assert.equal(calls.length, requestCount, failure);
    }
});
