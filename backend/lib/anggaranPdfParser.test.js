const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const { parseFilenamePeriod, parseBudgetNumber, parseLraPdf } = require('./anggaranPdfParser');

function buildPdfFromLines(pageContents) {
    const chunks = ['%PDF-1.4\n'];
    for (const content of pageContents) {
        const compressed = zlib.deflateSync(Buffer.from(content, 'latin1'));
        chunks.push(`stream\n${compressed.toString('latin1')}\nendstream\n`);
    }
    chunks.push('%%EOF\n');
    return Buffer.from(chunks.join(''), 'latin1');
}

function pdfTextLine(x, y, text) {
    const escaped = String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    return `BT\n1 0 0 1 ${x} ${y} Tm\n(${escaped})Tj\nET\n`;
}

test('parseFilenamePeriod detects Indonesian/English months, numeric months, annual summaries, and ignores DIPA 01/03', () => {
    assert.deepEqual(
        parseFilenamePeriod('Laporan Realisasi Anggaran DIPA 01 dan 03 September 2026.pdf', 2026),
        { tahun: 2026, bulan: 9, isAnnualSummary: false, periodStartMonth: 9, periodEndMonth: 9 }
    );
    assert.deepEqual(
        parseFilenamePeriod('LRA DIPA 01 dan 03_01-2026.pdf', 2026),
        { tahun: 2026, bulan: 1, isAnnualSummary: false, periodStartMonth: 1, periodEndMonth: 1 }
    );
    assert.deepEqual(
        parseFilenamePeriod('LRA DIPA 01 dan 03 AUG 2022.pdf', 2022),
        { tahun: 2022, bulan: 8, isAnnualSummary: false, periodStartMonth: 8, periodEndMonth: 8 }
    );
    assert.deepEqual(
        parseFilenamePeriod('LRA DIPA 01 dan 03_Tahun 2025.pdf', 2025),
        { tahun: 2025, bulan: 12, isAnnualSummary: true, periodStartMonth: 1, periodEndMonth: 12 }
    );
});

test('parseBudgetNumber handles comma thousands, dot thousands, negatives, and percentages', () => {
    assert.equal(parseBudgetNumber('14,365,987,000'), 14365987000);
    assert.equal(parseBudgetNumber('4.597.605.000'), 4597605000);
    assert.equal(parseBudgetNumber('-886,300'), -886300);
    assert.equal(parseBudgetNumber('77.70 %', { allowPercent: true }), 77.7);
    assert.equal(parseBudgetNumber('(6.51%)', { allowPercent: true }), 6.51);
});

test('parseLraPdf parses SAKTI Detail PDF including glued WAProgram, wrapped labels with floating pct, and ET inside PETUGAS', () => {
    const p1 = [
        pdfTextLine(324, 562.8, 'LAPORAN REALISASI SP2D TA 2026'),
        pdfTextLine(375, 535.7, 'Periode September 2026'),
        pdfTextLine(21, 499.4, 'Unit Organisasi'),
        pdfTextLine(107, 499.4, '01'),
        pdfTextLine(107, 484.4, '672948'),
        pdfTextLine(352, 452.9, 'Pagu Revisi'),
        pdfTextLine(429, 452.9, 'Lock Pagu'),
        pdfTextLine(759, 447.6, 'ANGGARAN'),
        pdfTextLine(499, 443.4, 'Periode Lalu'),
        pdfTextLine(578, 443.4, 'Periode Ini'),
        pdfTextLine(651, 443.4, 's.d. Periode'),
        pdfTextLine(727, 443.4, '%'),
        pdfTextLine(118, 423.2, 'JUMLAH SELURUHNYA'),
        pdfTextLine(369, 423.2, '1,000,000'),
        pdfTextLine(484, 423.2, '0'),
        pdfTextLine(522, 423.2, '400,000'),
        pdfTextLine(597, 423.2, '100,000'),
        pdfTextLine(668, 423.2, '500,000'),
        pdfTextLine(716, 427.9, '50.00 %'),
        pdfTextLine(783, 423.2, '500,000'),
        pdfTextLine(20, 405.7, 'WAProgram Dukungan Manajemen'),
        pdfTextLine(369, 405.7, '1,000,000'),
        pdfTextLine(484, 405.7, '0'),
        pdfTextLine(522, 405.7, '400,000'),
        pdfTextLine(597, 405.7, '100,000'),
        pdfTextLine(668, 405.7, '500,000'),
        pdfTextLine(783, 405.7, '500,000'),
        pdfTextLine(50, 385, '521111 Belanja Keperluan Perkantoran'),
        pdfTextLine(369, 385, '1,000,000'),
        pdfTextLine(484, 385, '0'),
        pdfTextLine(522, 385, '400,000'),
        pdfTextLine(597, 385, '100,000'),
        pdfTextLine(668, 385, '500,000'),
        pdfTextLine(783, 385, '500,000'),
        pdfTextLine(98, 365, '000055. PETUGAS KEBERSIHAN'),
        pdfTextLine(717, 365, '50.00 %'),
        pdfTextLine(369, 360.3, '1,000,000'),
        pdfTextLine(484, 360.3, '0'),
        pdfTextLine(522, 360.3, '400,000'),
        pdfTextLine(597, 360.3, '100,000'),
        pdfTextLine(668, 360.3, '500,000'),
        pdfTextLine(783, 360.3, '500,000'),
        pdfTextLine(98, 345, '000080. Honorarium Kuasa Pengguna Anggaran'),
        pdfTextLine(717, 345, '100.00'),
        pdfTextLine(369, 340.3, '0'),
        pdfTextLine(484, 340.3, '0'),
        pdfTextLine(522, 340.3, '0'),
        pdfTextLine(597, 340.3, '0'),
        pdfTextLine(668, 340.3, '0'),
        pdfTextLine(783, 340.3, '0')
    ].join('');

    const parsed = parseLraPdf(buildPdfFromLines([p1]), { filename: 'LRA_Sep_2026.pdf', folderYear: 2026 });
    assert.equal(parsed.format, 'sakti_detail');
    assert.equal(parsed.periodeLabel, 'September 2026');
    assert.equal(parsed.dipa01.summary.pagu, 1000000);
    assert.equal(parsed.dipa01.summary.realisasiSd, 500000);
    assert.equal(parsed.dipa01.summary.persen, 50);
    const prog = parsed.dipa01.rows.find(r => r.code === 'WA');
    assert.equal(prog.uraian, 'Program Dukungan Manajemen');
    const item = parsed.dipa01.rows.find(r => r.code === '000055');
    assert.equal(item.uraian, 'PETUGAS KEBERSIHAN');
    assert.equal(item.pagu, 1000000);
    assert.equal(parsed.dipa01.byJenisBelanja.barang.pagu, 1000000);
});

test('parseLraPdf parses OMSPAN annual summary PDF (comma thousands & shifted GRAND TOTAL labels)', () => {
    const p1 = [
        pdfTextLine(289, 500, 'REALISASI BELANJA SATKER PER JENIS BELANJA'),
        pdfTextLine(43, 475, 'Bulan : 01 s.d. 12'),
        pdfTextLine(312, 430, 'Pegawai'),
        pdfTextLine(369, 430, 'Barang'),
        pdfTextLine(421, 430, 'Modal'),
        pdfTextLine(763, 441, 'Total'),
        pdfTextLine(65, 393, '672948 | PENGADILAN NEGERI NATUNA'),
        pdfTextLine(303, 359.8, '5,000,000'),
        pdfTextLine(358, 359.8, '2,000,000'),
        pdfTextLine(414, 359.8, '1,000,000'),
        pdfTextLine(748, 359.8, '8,000,000'),
        pdfTextLine(254, 355.3, 'PAGU'),
        pdfTextLine(309, 350.8, '4,900,000'),
        pdfTextLine(364, 350.8, '1,900,000'),
        pdfTextLine(418, 350.8, '900,000'),
        pdfTextLine(754, 350.8, '7,700,000'),
        pdfTextLine(254, 346.3, 'REALISASI'),
        pdfTextLine(46, 342.5, 'GRAND TOTAL'),
        pdfTextLine(254, 325.3, 'SISA'),
        pdfTextLine(303, 325.3, '100,000'),
        pdfTextLine(358, 325.3, '100,000'),
        pdfTextLine(414, 325.3, '100,000'),
        pdfTextLine(748, 325.3, '300,000')
    ].join('');

    const parsed = parseLraPdf(buildPdfFromLines([p1]), { filename: 'LRA DIPA 01 dan 03_Tahun 2025.pdf', folderYear: 2025 });
    assert.equal(parsed.format, 'omspan_summary');
    assert.equal(parsed.isAnnualSummary, true);
    assert.equal(parsed.periodeLabel, 'Tahunan 2025');
    assert.equal(parsed.dipa01.summary.pagu, 8000000);
    assert.equal(parsed.dipa01.summary.realisasiSd, 7700000);
    assert.equal(parsed.dipa01.summary.sisa, 300000);
    assert.equal(parsed.dipa01.summary.persen, 96.25);
});

test('parseLraPdf parses SAKTI Ketersediaan Dana Detail TA 2026 PDF for both DIPA 01 and DIPA 03', () => {
    const p1 = [
        pdfTextLine(287, 563, 'LAPORAN KETERSEDIAAN DANA DETAIL TA 2026'),
        pdfTextLine(376, 536, 'Periode Desember 2026'),
        pdfTextLine(21, 499, 'Unit Organisasi'),
        pdfTextLine(107, 499, '01'),
        pdfTextLine(107, 484, '672948'),
        pdfTextLine(352, 453, 'Pagu Revisi'),
        pdfTextLine(429, 453, 'Lock Pagu'),
        pdfTextLine(759, 448, 'ANGGARAN'),
        pdfTextLine(499, 443, 'Periode Lalu'),
        pdfTextLine(578, 443, 'Periode Ini'),
        pdfTextLine(651, 443, 's.d. Periode'),
        pdfTextLine(727, 443, '%'),
        pdfTextLine(118, 423, 'JUMLAH SELURUHNYA'),
        pdfTextLine(357, 423, '13,882,467,000'),
        pdfTextLine(484, 423, '0'),
        pdfTextLine(506, 423, '13,618,743,785'),
        pdfTextLine(597, 423, '83,468,787'),
        pdfTextLine(656, 423, '13,702,212,572'),
        pdfTextLine(779, 423, '180,254,428'),
        pdfTextLine(20, 406, 'WA Program Dukungan Manajemen'),
        pdfTextLine(357, 406, '13,882,467,000'),
        pdfTextLine(484, 406, '0'),
        pdfTextLine(506, 406, '13,618,743,785'),
        pdfTextLine(598, 406, '83,468,787'),
        pdfTextLine(657, 406, '13,702,212,572'),
        pdfTextLine(779, 406, '180,254,428')
    ].join('');
    const p2 = [
        pdfTextLine(287, 563, 'LAPORAN KETERSEDIAAN DANA DETAIL TA 2026'),
        pdfTextLine(376, 536, 'Periode Desember 2026'),
        pdfTextLine(21, 499, 'Unit Organisasi'),
        pdfTextLine(107, 499, '03'),
        pdfTextLine(107, 484, '672949'),
        pdfTextLine(352, 453, 'Pagu Revisi'),
        pdfTextLine(429, 453, 'Lock Pagu'),
        pdfTextLine(759, 448, 'ANGGARAN'),
        pdfTextLine(499, 443, 'Periode Lalu'),
        pdfTextLine(578, 443, 'Periode Ini'),
        pdfTextLine(651, 443, 's.d. Periode'),
        pdfTextLine(727, 443, '%'),
        pdfTextLine(118, 423, 'JUMLAH SELURUHNYA'),
        pdfTextLine(369, 423, '173,398,000'),
        pdfTextLine(484, 423, '0'),
        pdfTextLine(518, 423, '158,542,672'),
        pdfTextLine(601, 423, '6,788,400'),
        pdfTextLine(668, 423, '165,331,072'),
        pdfTextLine(787, 423, '8,066,928'),
        pdfTextLine(20, 406, 'BF Program Penegakan dan Pelayanan Hukum'),
        pdfTextLine(369, 406, '173,398,000'),
        pdfTextLine(484, 406, '0'),
        pdfTextLine(518, 406, '158,542,672'),
        pdfTextLine(602, 406, '6,788,400'),
        pdfTextLine(669, 406, '165,331,072'),
        pdfTextLine(787, 406, '8,066,928')
    ].join('');

    const parsed = parseLraPdf(buildPdfFromLines([p1, p2]), { filename: 'Laporan Realisasi DIPA 01 dan 03 Desember 2026.pdf', folderYear: 2026 });
    assert.equal(parsed.format, 'sakti_detail');
    assert.equal(parsed.tahun, 2026);
    assert.equal(parsed.bulan, 12);
    assert.equal(parsed.periodeLabel, 'Desember 2026');
    assert.equal(parsed.dipa01.summary.pagu, 13882467000);
    assert.equal(parsed.dipa01.summary.realisasiSd, 13702212572);
    assert.equal(parsed.dipa01.summary.persen, 98.7);
    assert.equal(parsed.dipa03.summary.pagu, 173398000);
    assert.equal(parsed.dipa03.summary.realisasiSd, 165331072);
    assert.equal(parsed.dipa03.summary.persen, 95.35);
    assert.equal(parsed.dipa01.rows.some(r => /KETERSEDIAAN DANA/i.test(r.uraian)), false);
});
