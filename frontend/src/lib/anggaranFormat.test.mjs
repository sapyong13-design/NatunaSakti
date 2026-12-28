import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, compileScript } from '@vue/compiler-sfc'
import {
    buildCompareMatrixSummary,
    buildDipaRiskCue,
    buildExecutiveSummaryCopy,
    buildExecutiveVerdict,
    buildItemCopyText,
    buildLeadershipBriefBullets,
    buildOmspanPlainExplanation,
    buildSingleItemWaBrief,
    buildTrendPointDelta,
    classifyPriorityCategory,
    compareExecutiveTakeaway,
    computeItemTargetStatus,
    computeMonthlyAverage,
    computePaceBenchmark,
    computeRingGainMeta,
    computeTargetGapRupiah,
    computeTrendAcceleration,
    computeTrendNarrative,
    computeYearEndProjection,
    countHiddenWrappers,
    describePriorityReason,
    detectPaguRevisions,
    distinctAkunHint,
    filterNonZeroOmspanColumns,
    formatBurnRateContext,
    formatDeltaPersen,
    formatMonthlyVelocity,
    formatPersen,
    formatQuarterProgress,
    formatRelativeSyncAge,
    formatRupiah,
    formatRupiahCompact,
    formatRupiahSpoken,
    formatShareOfDipa,
    formatYoyTooltip,
    friendlyAkunLabel,
    friendlyGroupLabel,
    friendlyGroupPurpose,
    highlightMatches,
    isIdleBudgetItem,
    isLeadershipPriorityItem,
    isNearCapItem,
    itemStatusBadge,
    jenisBelanjaSubtitle,
    monthNameIndo,
    paceBadgeForSummary,
    realizationTone,
    shortPeriodLabel,
    simplifyHierarchyRows,
    splitCompactRupiah,
    splitPersenParts,
    splitRupiahPrefix,
    spotlightStatusTag
} from './anggaranFormat.js'

test('anggaranFormat formats Rupiah, compact amounts, percentages, tones, and months accurately', () => {
    assert.equal(formatRupiah(14365987000), 'Rp 14.365.987.000')
    assert.equal(formatRupiah(-886300), '-Rp 886.300')
    assert.equal(formatRupiahCompact(14544341000), 'Rp 14,54 M')
    assert.equal(formatRupiahCompact(953116006), 'Rp 953,1 Jt')
    assert.equal(formatRupiahCompact(86000), 'Rp 86 Rb')
    assert.equal(formatPersen(74.75), '74,75%')
    assert.deepEqual(splitPersenParts(74.79), { whole: '74', frac: ',79%' })
    assert.equal(formatDeltaPersen(6.56), '+6,56%')
    assert.equal(formatDeltaPersen(-0.21), '-0,21%')
    assert.equal(formatDeltaPersen(0), '0,00%')
    assert.equal(realizationTone(104.07, -886300), 'danger')
    assert.equal(realizationTone(77.7, 39770634), 'success')
    assert.equal(realizationTone(55, 1000), 'accent')
    assert.equal(realizationTone(15, 1000), 'warn')
    assert.equal(realizationTone(0, 1000), 'muted')
    assert.equal(monthNameIndo(9), 'September')
    assert.equal(friendlyGroupLabel('QBA.032', 'Layanan Pos Bantuan Hukum'), 'Pos Bantuan Hukum (Posbakum)')
    assert.equal(friendlyGroupLabel('ZZZ.999', 'Pos Lainnya'), 'Pos Lainnya')
})

test('computePaceBenchmark and buildExecutiveSummaryCopy produce accurate executive guidance', () => {
    const pace = computePaceBenchmark({
        bulan: 9,
        isAnnualSummary: false,
        persen: 74.79,
        pagu: 14544341000,
        lockPagu: 0,
        realisasiSd: 10877090756,
        sisa: 3667250244
    })
    assert.equal(pace.targetPersen, 75)
    assert.equal(pace.gapPersen, -0.21)
    assert.equal(pace.triwulan, 'Triwulan III')
    assert.equal(pace.remainingMonths, 3)
    assert.equal(pace.status, 'ontrack')
    assert.equal(pace.statusLabel, 'Sesuai Lintasan')

    const text = buildExecutiveSummaryCopy({
        hasData: true,
        selectedPeriod: { label: 'September 2026', bulan: 9, isAnnualSummary: false, format: 'sakti_detail' },
        combined: {
            summary: { pagu: 14544341000, lockPagu: 0, realisasiSd: 10877090756, realisasiBulanIni: 953116006, sisa: 3667250244, persen: 74.79 },
            byJenisBelanja: { pegawai: { pagu: 100, persen: 76.33 } }
        },
        dipa01: { summary: { pagu: 14365987000, realisasiSd: 10738507390, persen: 74.75 } },
        dipa03: { summary: { pagu: 178354000, realisasiSd: 138583366, persen: 77.7 } }
    })
    assert.ok(text.includes('September 2026'))
    assert.ok(text.includes('74,79%'))
    assert.ok(text.includes('DIPA 01'))
    assert.ok(text.includes('DIPA 03'))
})

test('friendlyGroupPurpose, buildItemCopyText, detectPaguRevisions, simplifyHierarchyRows, and highlightMatches work cleanly', () => {
    assert.ok(friendlyGroupPurpose('QCA.002').includes('kepulauan Natuna'))
    assert.equal(friendlyGroupPurpose('ZZZ.999'), '')

    const copied = buildItemCopyText({ code: '522111', uraian: 'Belanja Langganan Listrik', pagu: 10000000, realisasiSd: 7500000, realisasiBulanIni: 900000, sisa: 2500000, persen: 75 }, 'September 2026')
    assert.ok(copied.includes('[522111]'))
    assert.ok(copied.includes('September 2026'))
    assert.ok(copied.includes('75,00%'))

    const rev = detectPaguRevisions([
        { bulan: 1, totalPagu: 6000 },
        { bulan: 2, totalPagu: 13000 },
        { bulan: 3, totalPagu: 13000 }
    ])
    assert.equal(rev[0].paguChanged, false)
    assert.equal(rev[1].paguChanged, true)
    assert.equal(rev[1].paguDelta, 7000)
    assert.equal(rev[2].paguChanged, false)

    const simplified = simplifyHierarchyRows([
        { level: 'program', code: 'WA', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' },
        { level: 'kegiatan', code: 'WA.1071', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' },
        { level: 'suboutput', code: 'EBB.951', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' },
        { level: 'akun', code: '532111', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' },
        { level: 'item', code: '000010', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' }
    ])
    assert.deepEqual(simplified.map(r => r.level), ['suboutput', 'akun', 'item'])

    const tokens = highlightMatches('Belanja Langganan Listrik Kantor', 'listrik')
    assert.deepEqual(tokens, [
        { text: 'Belanja Langganan ', match: false },
        { text: 'Listrik', match: true },
        { text: ' Kantor', match: false }
    ])

    assert.deepEqual(splitCompactRupiah(14544341000), { numPart: 'Rp 14,54', unitPart: 'M' })
    assert.deepEqual(splitCompactRupiah(953116006), { numPart: 'Rp 953,1', unitPart: 'Jt' })
    assert.deepEqual(splitCompactRupiah(86000), { numPart: 'Rp 86', unitPart: 'Rb' })
    assert.deepEqual(splitCompactRupiah(500), { numPart: 'Rp 500', unitPart: '' })
    assert.equal(countHiddenWrappers([
        { level: 'program', code: 'WA', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' },
        { level: 'kegiatan', code: 'WA.1071', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' },
        { level: 'suboutput', code: 'EBB.951', pagu: 53, realisasiSd: 52, realisasiBulanIni: 0, dipaKode: '01' }
    ]), 2)

    const now = Date.parse('2026-12-27T12:00:00Z')
    assert.deepEqual(formatRelativeSyncAge('2026-12-27T11:59:30Z', now), { label: 'Baru saja', isStale: false })
    assert.deepEqual(formatRelativeSyncAge('2026-12-27T11:50:00Z', now), { label: '10 mnt lalu', isStale: false })
    assert.deepEqual(formatRelativeSyncAge('2026-12-27T11:00:00Z', now), { label: '1 jam lalu', isStale: true })

    const omspanFiltered = filterNonZeroOmspanColumns({
        pegawai: { pagu: 100, realisasi: 50 },
        barang: { pagu: 0, realisasi: 0 },
        modal: { pagu: 20, realisasi: 0 },
        total: { pagu: 120, realisasi: 50 }
    })
    assert.deepEqual(omspanFiltered.map(c => c.key), ['pegawai', 'modal', 'total'])

    assert.equal(computeTrendAcceleration([
        { bulan: 1, realisasiBulanIni: 100 },
        { bulan: 2, realisasiBulanIni: 100 },
        { bulan: 3, realisasiBulanIni: 200 },
        { bulan: 4, realisasiBulanIni: 200 },
        { bulan: 5, realisasiBulanIni: 200 }
    ]).direction, 'up')
    assert.equal(computeYearEndProjection([
        { bulan: 7, totalPagu: 1000, realisasiBulanIni: 100, persen: 55 },
        { bulan: 8, totalPagu: 1000, realisasiBulanIni: 100, persen: 65 },
        { bulan: 9, totalPagu: 1000, realisasiBulanIni: 100, persen: 75 }
    ]).projectedPct, 105)
    assert.equal(computeTargetGapRupiah({ pagu: 1000, realisasiSd: 700 }, 75).ahead, false)
    assert.equal(computeTargetGapRupiah({ pagu: 1000, realisasiSd: 800 }, 75).ahead, true)
    assert.equal(isIdleBudgetItem({ pagu: 20_000_000, realisasiSd: 0 }, 7), true)
    assert.equal(isIdleBudgetItem({ pagu: 20_000_000, realisasiSd: 0 }, 3), false)
    assert.equal(isNearCapItem({ pagu: 100, persen: 97, sisa: 3 }), true)
    assert.equal(isNearCapItem({ pagu: 100, persen: 99.9, sisa: 1 }), false)
    assert.equal(isNearCapItem({ pagu: 100, persen: 102, sisa: -2 }), false)
    assert.equal(shortPeriodLabel({ label: 'September 2026' }), 'September')
    assert.deepEqual(splitRupiahPrefix(14544341000), { prefix: 'Rp', digits: '14.544.341.000' })
    assert.equal(friendlyAkunLabel('522111'), 'Langganan Daya & Jasa')
    assert.equal(friendlyAkunLabel('999999'), '')
    assert.equal(distinctAkunHint('532111', 'Belanja Modal Peralatan dan Mesin'), '')
    assert.equal(distinctAkunHint('522111', 'Listrik & Telepon Kantor'), 'Langganan Daya & Jasa')
    assert.ok(computeTrendAcceleration([
        { bulan: 1, realisasiBulanIni: 100 },
        { bulan: 2, realisasiBulanIni: 100 },
        { bulan: 3, realisasiBulanIni: 200 },
        { bulan: 4, realisasiBulanIni: 200 }
    ]).reason.includes('Rata-rata 3 bln'))
})

test('leadership readability helpers return clear Indonesian guidance', () => {
    const verdictOver = buildExecutiveVerdict({
        hasData: true,
        selectedPeriod: { label: 'September 2026', bulan: 9, isAnnualSummary: false },
        combined: {
            summary: { pagu: 1000, lockPagu: 0, realisasiSd: 740, sisa: 260, persen: 74 },
            insights: { overPaguItems: 2, zeroRealizationItems: 5 }
        }
    })
    assert.equal(verdictOver.tone, 'danger')
    assert.ok(verdictOver.headline.includes('2 pos'))

    const verdictOnTrack = buildExecutiveVerdict({
        hasData: true,
        selectedPeriod: { label: 'September 2026', bulan: 9, isAnnualSummary: false },
        combined: {
            summary: { pagu: 14_544_341_000, lockPagu: 0, realisasiSd: 10_877_090_756, sisa: 3_667_250_244, persen: 74.79 },
            insights: { overPaguItems: 0, zeroRealizationItems: 0 }
        }
    })
    assert.equal(verdictOnTrack.tone, 'accent')
    assert.ok(verdictOnTrack.headline.includes('Sesuai jalur'))

    const verdictBehind = buildExecutiveVerdict({
        hasData: true,
        selectedPeriod: { label: 'September 2026', bulan: 9, isAnnualSummary: false },
        combined: {
            summary: { pagu: 1_000_000_000, lockPagu: 0, realisasiSd: 500_000_000, sisa: 500_000_000, persen: 50 },
            insights: { overPaguItems: 0, zeroRealizationItems: 0 }
        }
    })
    assert.equal(verdictBehind.tone, 'warn')
    assert.ok(verdictBehind.headline.includes('Perlu percepatan'))

    assert.ok(jenisBelanjaSubtitle('pegawai').includes('Gaji'))
    assert.ok(jenisBelanjaSubtitle('barang').includes('Operasional'))
    assert.ok(jenisBelanjaSubtitle('modal').includes('Pengadaan'))
    assert.equal(jenisBelanjaSubtitle('unknown'), '')

    assert.equal(paceBadgeForSummary({ pagu: 100, realisasiSd: 80, sisa: 20, persen: 80 }, 9, false).label, 'Unggul')
    assert.equal(paceBadgeForSummary({ pagu: 100, realisasiSd: 105, sisa: -5, persen: 105 }, 9, false).label, 'Lewat Pagu')
    assert.equal(paceBadgeForSummary({ pagu: 0, realisasiSd: 0, sisa: 0, persen: 0 }, 9, false), null)

    const narr = computeTrendNarrative([
        { bulan: 1, shortLabel: 'Jan', realisasiBulanIni: 100_000_000 },
        { bulan: 2, shortLabel: 'Feb', realisasiBulanIni: 500_000_000 },
        { bulan: 3, shortLabel: 'Mar', realisasiBulanIni: 200_000_000 },
        { bulan: 4, shortLabel: 'Apr', realisasiBulanIni: 250_000_000 }
    ], { projectedPct: 92.4 })
    assert.ok(narr.includes('Feb'))
    assert.ok(narr.includes('~92,4%'))

    assert.equal(isLeadershipPriorityItem({ pagu: 100, sisa: -1, persen: 101 }, 3), true)
    assert.equal(isLeadershipPriorityItem({ pagu: 20_000_000, realisasiSd: 0, sisa: 20_000_000, persen: 0 }, 7), true)
    assert.equal(isLeadershipPriorityItem({ pagu: 60_000_000, realisasiSd: 10_000_000, sisa: 50_000_000, persen: 16.67 }, 8), true)
    assert.equal(isLeadershipPriorityItem({ pagu: 1_000_000, realisasiSd: 750_000, sisa: 250_000, persen: 75 }, 9), false)

    assert.equal(itemStatusBadge({ pagu: 100, realisasiSd: 110, sisa: -10, persen: 110 }, 9).label, 'Lewat Pagu')
    assert.equal(itemStatusBadge({ pagu: 100, realisasiSd: 100, sisa: 0, persen: 100 }, 9).label, 'Selesai')
    assert.equal(itemStatusBadge({ pagu: 20_000_000, realisasiSd: 0, sisa: 20_000_000, persen: 0 }, 9).label, 'Tertahan')
    assert.equal(itemStatusBadge({ pagu: 100, realisasiSd: 97, sisa: 3, persen: 97 }, 9).label, 'Hampir Habis')
    assert.equal(itemStatusBadge({ pagu: 80_000_000, realisasiSd: 20_000_000, sisa: 60_000_000, persen: 25 }, 9).label, 'Lambat')
    assert.equal(itemStatusBadge({ pagu: 100_000, realisasiSd: 75_000, sisa: 25_000, persen: 75 }, 9), null)

    assert.deepEqual(
        formatQuarterProgress(9, false).map(q => q.state),
        ['done', 'done', 'current', 'upcoming']
    )
    assert.deepEqual(
        formatQuarterProgress(12, true).map(q => q.state),
        ['done', 'done', 'done', 'done']
    )

    assert.ok(formatRupiahSpoken(14_544_341_000).includes('miliar'))
    assert.ok(formatRupiahSpoken(953_116_006).includes('juta'))
    assert.equal(formatRupiahSpoken(500_000), 'Rp 500.000')

    const takeaway = compareExecutiveTakeaway(
        { pagu: 14_000_000_000, persen: 74.75 },
        { pagu: 200_000_000, persen: 77.7 },
        14_200_000_000
    )
    assert.ok(takeaway.includes('98,6%'))
    assert.ok(takeaway.includes('DIPA 03 unggul +2,95%'))
})

test('Siklus 1 executive overview, gauge, and trend helpers work cleanly', () => {
    const yoy = formatYoyTooltip({ prevYear: 2025, prevLabel: 'September 2025', prevPersen: 81.0, prevRealisasiSd: 11_200_000_000, prevPagu: 13_830_000_000 })
    assert.ok(yoy.includes('September 2025'))
    assert.ok(yoy.includes('81,00%'))

    assert.equal(buildDipaRiskCue({ overPaguItems: 2, zeroRealizationItems: 5, totalItems: 40 }).tone, 'danger')
    assert.equal(buildDipaRiskCue({ overPaguItems: 0, zeroRealizationItems: 3, totalItems: 40 }).tone, 'warn')
    assert.equal(buildDipaRiskCue({ overPaguItems: 0, zeroRealizationItems: 0, totalItems: 40 }).tone, 'success')
    assert.equal(buildDipaRiskCue({ overPaguItems: 0, zeroRealizationItems: 0, totalItems: 0 }), null)

    assert.equal(formatMonthlyVelocity(6.55, 'Agu'), '+6,55% dr Agu')
    assert.equal(formatMonthlyVelocity(0, 'Agu'), '')

    assert.equal(computeMonthlyAverage([
        { realisasiBulanIni: 100, dipa01BulanIni: 80, dipa03BulanIni: 20 },
        { realisasiBulanIni: 200, dipa01BulanIni: 120, dipa03BulanIni: 80 }
    ], '03'), 50)

    assert.equal(spotlightStatusTag({ pagu: 100, persen: 35, sisa: 65 }, 75, false).tone, 'warn')
    assert.equal(spotlightStatusTag({ pagu: 100, persen: 99, sisa: 1 }, 75, false).label, 'Hampir selesai')
    assert.equal(spotlightStatusTag({ pagu: 100, persen: 102, sisa: -2 }, 75, false).label, 'Lewat pagu')

    assert.equal(computeRingGainMeta(74.79, 68.24).hasGain, true)
    assert.equal(computeRingGainMeta(74.79, 68.24).gainPct, 6.55)
    assert.equal(computeRingGainMeta(74.8, 68.2).label, '+6,6% bln ini')
    assert.equal(computeRingGainMeta(50, 0).hasGain, false)

    const delta = buildTrendPointDelta([
        { bulan: 8, persen: 68.24, dipa01Persen: 68, dipa03Persen: 70 },
        { bulan: 9, persen: 74.79, dipa01Persen: 74.75, dipa03Persen: 77.7 }
    ], 1, 'combined')
    assert.equal(delta.momDelta, 6.55)
    assert.equal(delta.targetPct, 75)

    assert.ok(formatBurnRateContext({ remainingMonths: 3, neededPerMonth: 1_220_000_000 }).includes('Sisa 3 bln'))

    const brief = buildLeadershipBriefBullets({
        selectedPeriod: { label: 'September 2026', bulan: 9, isAnnualSummary: false },
        combined: { summary: { pagu: 14_544_341_000, lockPagu: 0, realisasiSd: 10_877_090_756, sisa: 3_667_250_244, persen: 74.79 }, insights: { overPaguItems: 3, zeroRealizationItems: 10 } },
        dipa01: { summary: { pagu: 14_365_987_000, realisasiSd: 10_738_507_390, persen: 74.75 } },
        dipa03: { summary: { pagu: 178_354_000, realisasiSd: 138_583_366, persen: 77.7 } }
    })
    assert.ok(brief.good.includes('DIPA 03'))
    assert.ok(brief.watch.includes('3 pos'))
    assert.ok(brief.action.includes('revisi'))
})

test('Siklus 2 leadership triage, inspector, and compare helpers work cleanly', () => {
    assert.equal(classifyPriorityCategory({ pagu: 100, sisa: -1, persen: 101 }, 9), 'over')
    assert.equal(classifyPriorityCategory({ pagu: 25_000_000, realisasiSd: 0, sisa: 25_000_000, persen: 0 }, 9), 'idle')
    assert.equal(classifyPriorityCategory({ pagu: 60_000_000, realisasiSd: 15_000_000, sisa: 45_000_000, persen: 25 }, 9), 'slow')
    assert.equal(classifyPriorityCategory({ pagu: 10_000_000, realisasiSd: 9_700_000, sisa: 300_000, persen: 97 }, 9), 'nearcap')
    assert.equal(classifyPriorityCategory({ pagu: 10_000_000, realisasiSd: 7_500_000, sisa: 2_500_000, persen: 75 }, 9), null)

    assert.ok(describePriorityReason({ pagu: 100, sisa: -500_000, persen: 105 }, 9).includes('Lewat pagu'))
    assert.ok(describePriorityReason({ pagu: 25_000_000, realisasiSd: 0, sisa: 25_000_000, persen: 0 }, 9).includes('TW III'))
    assert.ok(describePriorityReason({ pagu: 60_000_000, realisasiSd: 21_000_000, sisa: 39_000_000, persen: 35 }, 9).includes('<50%'))
    assert.ok(describePriorityReason({ pagu: 10_000_000, realisasiSd: 9_700_000, sisa: 300_000, persen: 97 }, 9).includes('Hampir habis'))

    assert.equal(computeItemTargetStatus({ pagu: 100, sisa: 20, persen: 80 }, 9, false).tone, 'success')
    assert.equal(computeItemTargetStatus({ pagu: 100, sisa: 60, persen: 40 }, 9, false).tone, 'warn')
    assert.equal(computeItemTargetStatus({ pagu: 100, sisa: -5, persen: 105 }, 9, false).tone, 'danger')

    assert.equal(formatShareOfDipa(100, 10000), '1,0%')
    assert.equal(formatShareOfDipa(1, 10000), '<0,1%')
    assert.equal(formatShareOfDipa(0, 10000), '0%')

    const itemBrief = buildSingleItemWaBrief({ code: '522111', uraian: 'Listrik', pagu: 10_000_000, realisasiSd: 2_000_000, realisasiBulanIni: 0, sisa: 8_000_000, persen: 20 }, 'September 2026', 9)
    assert.ok(itemBrief.includes('Tindak Lanjut Anggaran'))
    assert.ok(itemBrief.includes('[522111]'))
    assert.ok(itemBrief.includes('Listrik'))

    const matrix = buildCompareMatrixSummary(
        { summary: { pagu: 1000, realisasiBulanIni: 100, realisasiSd: 700, sisa: 300, persen: 70 }, insights: { overPaguItems: 2, zeroRealizationItems: 3 } },
        { summary: { pagu: 200, realisasiBulanIni: 50, realisasiSd: 160, sisa: 40, persen: 80 }, insights: { overPaguItems: 0, zeroRealizationItems: 1 } }
    )
    assert.equal(matrix.length, 6)
    assert.equal(matrix.find(m => m.key === 'over').d01, '2 pos')
    assert.equal(matrix.find(m => m.key === 'zero').d03, '1 pos')

    assert.ok(buildOmspanPlainExplanation('Januari 2026').includes('OMSPAN'))

    // Edge cases for null/empty/annual inputs
    assert.equal(classifyPriorityCategory(null, 9), null)
    assert.equal(describePriorityReason({ pagu: 100, sisa: 50, persen: 50 }, 9), '')
    assert.equal(computeItemTargetStatus({ pagu: 100, sisa: 20, persen: 80 }, 12, true).targetPct, 100)
    assert.equal(buildCompareMatrixSummary(null, null).length, 6)
    assert.ok(buildOmspanPlainExplanation('').includes('OMSPAN'))
})

test('Realisasi Anggaran Vue SFCs parse and compile cleanly', () => {
    const files = [
        '../views/RealisasiAnggaranView.vue',
        '../components/anggaran/AnggaranRingGauge.vue',
        '../components/anggaran/AnggaranAnimatedRupiah.vue',
        '../components/anggaran/AnggaranDetailDrawer.vue'
    ]
    for (const rel of files) {
        const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
        const { descriptor, errors } = parse(src, { filename: rel })
        assert.deepEqual(errors, [], `Parse errors in ${rel}`)
        compileScript(descriptor, { id: rel })
    }
})
