import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from '@vue/compiler-sfc'
import {
    buildMonthlySeries,
    buildQuarterlySeries,
    buildYearlySeries,
    summarizePeriodSeries
} from './perkaraPeriodStats.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const sampleRows = [
    { tahun_masuk: 2026, jenis_perkara: 'Pidana', sipp_tanggal_register: '2026-01-05' },
    { tahun_masuk: 2026, jenis_perkara: 'Perdata', sipp_tanggal_register: '2026-01-12' },
    { tahun_masuk: 2026, jenis_perkara: 'Pidana', sipp_tanggal_register: '2026-04-02' },
    { tahun_masuk: 2026, jenis_perkara: 'Perikanan', sipp_tanggal_register: '2026-05-15' },
    { tahun_masuk: 2026, jenis_perkara: 'Perdata', sipp_tanggal_register: '2026-06-20' },
    { tahun_masuk: 2026, jenis_perkara: 'Pidana', sipp_tanggal_register: '2026-10-08' },
    { tahun_masuk: 2025, jenis_perkara: 'Pidana', sipp_tanggal_register: '2025-12-31' }
]

test('buildMonthlySeries and buildQuarterlySeries parse ISO dates cleanly without UTC shift', () => {
    const monthly = buildMonthlySeries(sampleRows, 2026)
    assert.equal(monthly.length, 12)
    assert.equal(monthly[0].month, 'Jan')
    assert.equal(monthly[0].total, 2)
    assert.equal(monthly[0].pidana, 1)
    assert.equal(monthly[0].perdata, 1)
    assert.equal(monthly[3].total, 1)
    assert.equal(monthly[4].perikanan, 1)
    assert.equal(monthly[9].total, 1)
    assert.equal(monthly[11].total, 0) // 2025-12-31 must NOT leak into 2026

    const quarterly = buildQuarterlySeries(monthly)
    assert.equal(quarterly.length, 4)
    assert.deepEqual(
        quarterly.map(q => ({ label: q.label, total: q.total, range: q.sublabel })),
        [
            { label: 'TW I', total: 2, range: 'Jan–Mar' },
            { label: 'TW II', total: 3, range: 'Apr–Jun' },
            { label: 'TW III', total: 0, range: 'Jul–Sep' },
            { label: 'TW IV', total: 1, range: 'Okt–Des' }
        ]
    )
    assert.equal(quarterly[1].isPeak, true)
    assert.equal(quarterly[1].sharePct, 50)
    assert.equal(quarterly[1].deltaPrev, 1)

    const summaryQ = summarizePeriodSeries(quarterly, 'quarterly')
    assert.equal(summaryQ.total, 6)
    assert.equal(summaryQ.activePeriods, 3)
    assert.equal(summaryQ.avgPerPeriod, 2)
    assert.equal(summaryQ.avgUnit, '/TW')
    assert.deepEqual(summaryQ.peak, { label: 'TW II', fullLabel: 'Triwulan II', total: 3 })
})

test('buildYearlySeries aggregates rows and preserves chronological order', () => {
    const yearly = buildYearlySeries(sampleRows)
    assert.deepEqual(yearly.map(y => y.year), ['2025', '2026'])
    assert.equal(yearly[0].total, 1)
    assert.equal(yearly[1].total, 6)
    assert.equal(yearly[1].deltaPrev, 5)
})

test('TrendCard.vue and TrendChart.vue parse and compile cleanly', () => {
    for (const file of ['TrendChart.vue', 'TrendCard.vue']) {
        const fullPath = path.join(__dirname, '../components/dashboard', file)
        const source = fs.readFileSync(fullPath, 'utf8')
        const { descriptor, errors } = parse(source, { filename: file })
        assert.equal(errors.length, 0, `${file} parse errors`)
        const script = compileScript(descriptor, { id: `test-${file}` })
        const template = compileTemplate({
            source: descriptor.template.content,
            filename: file,
            id: `test-${file}`,
            compilerOptions: { bindingMetadata: script.bindings }
        })
        assert.equal(template.errors.length, 0, `${file} template errors`)
    }
})
