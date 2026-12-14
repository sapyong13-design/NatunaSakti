const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { getMonthlySippAudit } = require('./eisSippAudit');

function setupTestDb() {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_synced INTEGER)');
    db.prepare('INSERT INTO perkara VALUES (?, ?, 1)').run(1, '26/Pdt.P/2026/PN Ntn');
    db.prepare('INSERT INTO perkara VALUES (?, ?, 1)').run(2, '27/Pdt.P/2026/PN Ntn');
    db.prepare('INSERT INTO perkara VALUES (?, ?, 1)').run(3, '28/Pdt.P/2026/PN Ntn');
    db.prepare('INSERT INTO perkara VALUES (?, ?, 1)').run(4, '29/Pdt.P/2026/PN Ntn');
    return db;
}

test('getMonthlySippAudit flags early BAS uploads, non-PDF files, and future sessions in summary.invalidCounted', async () => {
    const db = setupTestDb();
    try {
        // Epochs:
        // 1796596509 -> 2026-12-06T22:35:09Z = 2026-12-07 WIB
        // 1796585810 -> 2026-12-06T19:36:50Z = 2026-12-07 WIB
        // 1796951888 -> 2026-12-11T01:18:08Z = 2026-12-11 WIB
        const mockRows = [
            { id: 101, nomor_perkara: '26/Pdt.P/2026/PN Ntn', tanggal_sidang: '2026-12-07', agenda: 'Sidang 1', upload_state: 'registered', doc_path: 'bas_1_1796596509.pdf' },
            { id: 102, nomor_perkara: '27/Pdt.P/2026/PN Ntn', tanggal_sidang: '2026-12-11', agenda: 'Sidang 2', upload_state: 'registered', doc_path: 'bas_2_1796585810.pdf' },
            { id: 103, nomor_perkara: '28/Pdt.P/2026/PN Ntn', tanggal_sidang: '2026-12-11', agenda: 'Sidang 3', upload_state: 'registered', doc_path: 'bas_3_1796951888.docx' },
            { id: 104, nomor_perkara: '29/Pdt.P/2026/PN Ntn', tanggal_sidang: '2026-12-20', agenda: 'Sidang 4', upload_state: 'registered', doc_path: 'bas_4_1796951888.pdf' }
        ];
        const audit = await getMonthlySippAudit(db, 'bas', '2026-12', {
            read: async () => mockRows,
            now: new Date('2026-12-14T01:00:00Z'),
            snapshotAt: '2026-12-14T01:00:14.384Z'
        });

        const byId = Object.fromEntries(audit.context.rows.map(r => [r.sourceId, r]));
        assert.equal(byId[101].earlyUpload, false);
        assert.equal(byId[101].futureSession, false);

        assert.equal(byId[102].uploadDay, '2026-12-07');
        assert.equal(byId[102].earlyUpload, true);
        assert.equal(byId[102].futureSession, false);

        assert.equal(byId[103].nonPdf, '.docx');
        assert.equal(byId[103].earlyUpload, false);

        assert.equal(byId[104].futureSession, true);

        assert.equal(audit.context.summary.counted, 4);
        assert.equal(audit.context.summary.earlyUploads, 1);
        assert.equal(audit.context.summary.nonPdf, 1);
        assert.equal(audit.context.summary.futureSessions, 1);
        assert.equal(audit.context.summary.invalidCounted, 3);
    } finally {
        db.close();
    }
});
