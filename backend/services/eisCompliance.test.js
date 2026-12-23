const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { assessCompliance, docExt, evaluateComplianceData } = require('./eisCompliance');

const statusAt = (event_at, comparison_at) => assessCompliance('date24', { event_at, comparison_at })[0];

test('24-hour rule counts calendar days, matching the official EIS figures', () => {
    assert.equal(statusAt('2026-11-01', '2026-11-01T23:59:00'), 'matched');
    assert.equal(statusAt('2026-11-01', '2026-11-02T07:00:00'), 'matched');
    assert.equal(statusAt('2026-11-01', '2026-11-03T00:00:00'), 'review');
    assert.equal(statusAt('2026-11-01T13:00:00', '2026-11-02T13:00:00'), 'matched');
    assert.equal(statusAt('2026-11-01T13:00:00', '2026-11-02T13:01:00'), 'matched');
    assert.equal(statusAt('2026-11-01T13:00:00', '2026-11-01T12:59:00'), 'unknown');
    assert.equal(statusAt('2026-11-31', '2026-12-03T00:00:00'), 'unknown');
});

test('missing deadline or timestamp is not recorded as a violation', () => {
    const dated = { event_at: '2026-11-01', comparison_at: '2026-11-09' };
    const [daysState, daysNote, daysMeta] = assessCompliance('days', { ...dated, limit_days: 7 });
    assert.equal(daysState, 'review');
    assert.match(daysNote, /\+1 hari/);
    assert.equal(daysMeta.overByDays, 1);
    assert.equal(assessCompliance('days', { ...dated, limit_days: 14 })[0], 'matched');
    assert.equal(assessCompliance('days', { ...dated, limit_days: null })[0], 'unknown');
    assert.equal(assessCompliance('date24', { ...dated, comparison_at: null })[0], 'unknown');
    assert.equal(assessCompliance('evidence', { ...dated, present: 1 })[0], 'unknown');
});

test('businessdays skips weekends and SKB national holidays', () => {
    // 2027-01-01 (Friday) is New Year national holiday; Fri 2027-01-01 + Sat/Sun Jan 2-3 are skipped -> Jan 4 is 1st workday.
    const [state, note] = assessCompliance('businessdays', { event_at: '2026-12-31', comparison_at: '2027-01-05', limit_days: 2 });
    assert.equal(state, 'matched');
    assert.match(note, /2 hari kerja/);
});

test('evaluateComplianceData resolves local case ID, officers, fixable flag, and post-snapshot repair note', () => {
    const db = new Database(':memory:');
    db.exec(`
        CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, jenis_perkara TEXT, sipp_synced INTEGER);
        CREATE TABLE sicepu_contacts (id INTEGER PRIMARY KEY, role TEXT, sipp_name TEXT, phone TEXT, active INTEGER);
        INSERT INTO perkara VALUES (42, '10/Pdt.G/2026/PN Ntn', 'Perdata', 1);
        INSERT INTO sicepu_contacts VALUES (1, 'PP', 'Ari Putra Utama', '628123456789', 1);
    `);
    try {
        const res = evaluateComplianceData(db, 'putusan-doc', {
            basis: 'Putusan akhir',
            mode: 'presence',
            rows: [
                { nomor_perkara: '10/Pdt.G/2026/PN Ntn', event_at: '2026-12-10', present: 0 },
                { nomor_perkara: '11/Pid.B/2026/PN Ntn', event_at: '2026-12-10', comparison_at: '2026-12-16', present: 1 }
            ],
            staff: {
                '10/Pdt.G/2026/PN Ntn': { hakim: 'KETUA MAJELIS', pp: 'ARI PUTRA UTAMA', js: 'HADRY' }
            }
        }, { snapshotAt: '2026-12-15T00:00:00.000Z' });
        const row0 = res.context.rows[0];
        const row1 = res.context.rows[1];
        assert.equal(row0.id, 42);
        assert.equal(row0.track, 'perdata');
        assert.equal(row0.pp, 'ARI PUTRA UTAMA');
        assert.equal(row0.hasWaContact, true);
        assert.equal(row0.fixable, true);
        assert.equal(row1.updatedAfterSnapshot, true);
        assert.equal(res.context.fixedAfterSnapshotCount, 1);
    } finally {
        db.close();
    }
});

test('docExt normalizes upload file extensions to flag non-PDF files', () => {
    assert.equal(docExt('resources/file/doc/2026/11/a.pdf'), '.pdf');
    assert.equal(docExt('resources/file/doc/2026/11/a.PDF '), '.pdf');
    assert.equal(docExt('resources/file/doc/2026/11/a.docx'), '.docx');
    assert.equal(docExt('resources/file/anonimisasi/2026/11/a.rtf'), '.rtf');
    assert.equal(docExt(''), null);
});

test('assessCompliance returns specific diagnostics for missing BHT, kasasi-memory with delivered_at, and missing event_at', () => {
    const [bhtState, bhtNote, bhtMeta] = assessCompliance('presence', { event_at: '2026-12-18', present: 0 }, 'bht');
    assert.equal(bhtState, 'review');
    assert.match(bhtNote, /Tanggal BHT belum diisi/);
    assert.equal(bhtMeta.deltaBadge, 'BHT belum diisi');

    const [kmState, kmNote, kmMeta] = assessCompliance('presence', {
        event_at: '2026-12-10',
        delivered_at: '2026-12-16',
        present: 0
    }, 'kasasi-memory');
    assert.equal(kmState, 'review');
    assert.match(kmNote, /2026-12-16/);
    assert.equal(kmMeta.deltaBadge, 'Tgl terima kosong');

    const [kdState, kdNote, kdMeta] = assessCompliance('days', {
        event_at: null,
        comparison_at: '2026-12-16',
        event_label: 'Tanggal penerimaan memori kasasi',
        comparison_label: 'Tanggal penyerahan memori kepada termohon',
        limit_days: 14
    }, 'kasasi-deliver');
    assert.equal(kdState, 'unknown');
    assert.match(kdNote, /Tanggal penerimaan memori kasasi masih kosong/);
    assert.equal(kdMeta.deltaBadge, 'Tgl acuan kosong');
});
