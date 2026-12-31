const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const Database = require('better-sqlite3');
const AnggaranService = require('./anggaranService');

function buildSimpleSaktiPdf({ tahun = 2026, bulanNama = 'September', pagu01 = 1000000, realSd01 = 750000, ini01 = 250000 }) {
    const line = (x, y, text) => `BT\n1 0 0 1 ${x} ${y} Tm\n(${text})Tj\nET\n`;
    const fmt = n => Number(n).toLocaleString('en-US');
    const content = [
        line(324, 562, `LAPORAN REALISASI SP2D TA ${tahun}`),
        line(375, 535, `Periode ${bulanNama} ${tahun}`),
        line(107, 499, '01'),
        line(107, 484, '672948'),
        line(352, 452, 'Pagu Revisi'),
        line(429, 452, 'Lock Pagu'),
        line(759, 447, 'ANGGARAN'),
        line(499, 443, 'Periode Lalu'),
        line(578, 443, 'Periode Ini'),
        line(651, 443, 's.d. Periode'),
        line(727, 443, '%'),
        line(118, 423, 'JUMLAH SELURUHNYA'),
        line(369, 423, fmt(pagu01)),
        line(484, 423, '0'),
        line(522, 423, fmt(realSd01 - ini01)),
        line(597, 423, fmt(ini01)),
        line(668, 423, fmt(realSd01)),
        line(783, 423, fmt(pagu01 - realSd01)),
        line(20, 405, 'WAProgram Dukungan Manajemen'),
        line(369, 405, fmt(pagu01)),
        line(484, 405, '0'),
        line(522, 405, fmt(realSd01 - ini01)),
        line(597, 405, fmt(ini01)),
        line(668, 405, fmt(realSd01)),
        line(783, 405, fmt(pagu01 - realSd01)),
        line(50, 385, '511111 Belanja Gaji Pokok PNS'),
        line(369, 385, fmt(pagu01)),
        line(484, 385, '0'),
        line(522, 385, fmt(realSd01 - ini01)),
        line(597, 385, fmt(ini01)),
        line(668, 385, fmt(realSd01)),
        line(783, 385, fmt(pagu01 - realSd01)),
        line(98, 365, '000001. Belanja Gaji Pokok PNS'),
        line(369, 365, fmt(pagu01)),
        line(484, 365, '0'),
        line(522, 365, fmt(realSd01 - ini01)),
        line(597, 365, fmt(ini01)),
        line(668, 365, fmt(realSd01)),
        line(783, 365, fmt(pagu01 - realSd01))
    ].join('');
    const comp = zlib.deflateSync(Buffer.from(content, 'latin1'));
    return Buffer.from(`%PDF-1.7\nstream\n${comp.toString('latin1')}\nendstream\n%%EOF\n`, 'latin1');
}

test('AnggaranService syncs Google Drive folders, builds overview + monthly trend, and exposes hierarchical detail & insights', async () => {
    const db = new Database(':memory:');
    const rootHtml = `
      <div id="entry-f2026"><a href="https://drive.google.com/drive/folders/f2026"><span class="flip-entry-title">2026</span><span class="flip-entry-last-modified"></span></a></div>
      <div id="entry-f2025"><a href="https://drive.google.com/drive/folders/f2025"><span class="flip-entry-title">2025</span><span class="flip-entry-last-modified"></span></a></div>
    `;
    const folder2026Html = `
      <div id="entry-pdf-aug"><a href="https://drive.google.com/file/d/pdf-aug/view"><span class="flip-entry-title">LRA DIPA 01 dan 03 Agustus 2026.pdf</span><span class="flip-entry-last-modified"></span></a></div>
      <div id="entry-pdf-sep"><a href="https://drive.google.com/file/d/pdf-sep/view"><span class="flip-entry-title">LRA DIPA 01 dan 03 September 2026.pdf</span><span class="flip-entry-last-modified"></span></a></div>
    `;
    const folder2025Html = `
      <div id="entry-pdf-sep25"><a href="https://drive.google.com/file/d/pdf-sep25/view"><span class="flip-entry-title">LRA DIPA 01 dan 03 September 2025.pdf</span><span class="flip-entry-last-modified"></span></a></div>
    `;
    const pdfAug = buildSimpleSaktiPdf({ bulanNama: 'Agustus', pagu01: 1000000, realSd01: 500000, ini01: 100000 });
    const pdfSep = buildSimpleSaktiPdf({ bulanNama: 'September', pagu01: 1000000, realSd01: 750000, ini01: 250000 });
    const pdfSep25 = buildSimpleSaktiPdf({ tahun: 2025, bulanNama: 'September', pagu01: 1000000, realSd01: 700000, ini01: 200000 });

    const fetchCalls = [];
    const mockFetch = async url => {
        fetchCalls.push(url);
        if (url.includes('id=ROOT_FOLDER')) return new Response(rootHtml, { status: 200 });
        if (url.includes('id=f2026')) return new Response(folder2026Html, { status: 200 });
        if (url.includes('id=f2025')) return new Response(folder2025Html, { status: 200 });
        if (url.includes('id=pdf-aug')) return new Response(pdfAug, { status: 200 });
        if (url.includes('id=pdf-sep25')) return new Response(pdfSep25, { status: 200 });
        if (url.includes('id=pdf-sep')) return new Response(pdfSep, { status: 200 });
        return new Response('not found', { status: 404 });
    };

    const svc = new AnggaranService({ db, folderId: 'ROOT_FOLDER', fetchFn: mockFetch });
    assert.equal(svc.hasAnyData(), false);

    const sync1 = await svc.syncFromDrive({ allYears: true });
    assert.equal(sync1.ok, true);
    assert.equal(sync1.filesFound, 3);
    assert.equal(sync1.filesDownloaded, 3);
    assert.equal(svc.hasAnyData(), true);

    const ov = svc.getOverview();
    assert.equal(ov.hasData, true);
    assert.equal(ov.selectedYear, 2026);
    assert.equal(ov.selectedPeriod.bulan, 9);
    assert.equal(ov.selectedPeriod.label, 'September 2026');
    assert.equal(ov.combined.summary.persen, 75);
    assert.equal(ov.combined.insights.totalItems, 1);
    assert.equal(ov.dipa01.insights.activeMonthItems, 1);
    assert.equal(ov.monthlyTrend.length, 2);
    assert.deepEqual(ov.monthlyTrend.map(m => m.bulan), [8, 9]);
    assert.equal(ov.monthlyTrend[1].dipa01RealisasiSd, 750000);
    assert.equal(ov.monthlyTrend[1].dipa01BulanIni, 250000);
    assert.equal(ov.prevMonthDelta.prevBulan, 8);
    assert.equal(ov.prevMonthDelta.deltaPersen, 25);
    assert.equal(ov.prevMonthDelta.deltaBulanIniPct, 150);
    assert.equal(ov.yoyComparison.prevYear, 2025);
    assert.equal(ov.yoyComparison.diffPersen, 5);

    const detail = svc.getDetail({ tahun: 2026, bulan: 9 });
    assert.equal(detail.dipa01.detailLevel, 'sakti_detail');
    assert.equal(detail.dipa01.items.length, 1);
    assert.equal(detail.dipa01.insights.activeMonthItems, 1);
    assert.equal(detail.dipa01.insights.zeroRealizationItems, 0);

    // Incremental sync skips already-cached files
    const sync2 = await svc.syncFromDrive({ force: false });
    assert.equal(sync2.filesDownloaded, 0);
    assert.equal(sync2.filesSkipped, 3);
    assert.equal(sync2.filesRemoved, 0);

    db.close();
});

test('AnggaranService prunes deleted/replaced Drive file_id when a file is replaced in the same folder', async () => {
    const db = new Database(':memory:');
    const rootHtml = `
      <div id="entry-f2026"><a href="https://drive.google.com/drive/folders/f2026"><span class="flip-entry-title">2026</span><span class="flip-entry-last-modified"></span></a></div>
    `;
    let current2026Html = `
      <div id="entry-pdf-old"><a href="https://drive.google.com/file/d/pdf-old/view"><span class="flip-entry-title">LRA DIPA 01 dan 03 Desember 2026.pdf</span><span class="flip-entry-last-modified"></span></a></div>
    `;
    const pdfOld = buildSimpleSaktiPdf({ bulanNama: 'Desember', pagu01: 1000000, realSd01: 800000, ini01: 100000 });
    const pdfNew = buildSimpleSaktiPdf({ bulanNama: 'Desember', pagu01: 1000000, realSd01: 980000, ini01: 180000 });

    const mockFetch = async url => {
        if (url.includes('id=ROOT_FOLDER')) return new Response(rootHtml, { status: 200 });
        if (url.includes('id=f2026')) return new Response(current2026Html, { status: 200 });
        if (url.includes('id=pdf-old')) return new Response(pdfOld, { status: 200 });
        if (url.includes('id=pdf-new')) return new Response(pdfNew, { status: 200 });
        return new Response('not found', { status: 404 });
    };

    const svc = new AnggaranService({ db, folderId: 'ROOT_FOLDER', fetchFn: mockFetch });
    const s1 = await svc.syncFromDrive({ allYears: true });
    assert.equal(s1.filesDownloaded, 1);
    assert.equal(svc.getOverview({ tahun: 2026, bulan: 12 }).dipa01.summary.realisasiSd, 800000);

    // Replace Drive file with a brand new file_id having the same filename
    current2026Html = `
      <div id="entry-pdf-new"><a href="https://drive.google.com/file/d/pdf-new/view"><span class="flip-entry-title">LRA DIPA 01 dan 03 Desember 2026.pdf</span><span class="flip-entry-last-modified"></span></a></div>
    `;
    const s2 = await svc.syncFromDrive({ force: true });
    assert.equal(s2.ok, true);
    assert.equal(s2.filesDownloaded, 1);
    assert.equal(s2.filesRemoved, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM anggaran_files WHERE file_id = ?').get('pdf-old').n, 0);
    assert.equal(svc.getOverview({ tahun: 2026, bulan: 12 }).dipa01.summary.realisasiSd, 980000);

    db.close();
});
