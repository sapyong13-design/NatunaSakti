import { parseDateIndo } from './date.js'

export const MONTH_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export const MONTH_FULL_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

export const QUARTER_META = [
    { quarter: 1, label: 'TW I', fullLabel: 'Triwulan I', range: 'Jan–Mar', months: [1, 2, 3] },
    { quarter: 2, label: 'TW II', fullLabel: 'Triwulan II', range: 'Apr–Jun', months: [4, 5, 6] },
    { quarter: 3, label: 'TW III', fullLabel: 'Triwulan III', range: 'Jul–Sep', months: [7, 8, 9] },
    { quarter: 4, label: 'TW IV', fullLabel: 'Triwulan IV', range: 'Okt–Des', months: [10, 11, 12] }
]

function addCaseType(bucket, jenis) {
    if (jenis === 'Pidana') bucket.pidana += 1
    else if (jenis === 'Perdata') bucket.perdata += 1
    else if (jenis === 'Perikanan') bucket.perikanan += 1
}

function enrichBuckets(buckets) {
    const grandTotal = buckets.reduce((acc, b) => acc + b.total, 0)
    const maxTotal = Math.max(...buckets.map(b => b.total), 0)
    let prevTotal = null

    return buckets.map(b => {
        const deltaPrev = prevTotal === null ? null : (b.total - prevTotal)
        const deltaPct = (prevTotal !== null && prevTotal > 0)
            ? Math.round(((b.total - prevTotal) / prevTotal) * 100)
            : null
        const sharePct = grandTotal > 0 ? Number(((b.total / grandTotal) * 100).toFixed(1)) : 0
        const isPeak = maxTotal > 0 && b.total === maxTotal
        prevTotal = b.total
        return {
            ...b,
            sharePct,
            deltaPrev,
            deltaPct,
            isPeak,
            intensity: maxTotal > 0 ? b.total / maxTotal : 0
        }
    })
}

export function buildMonthlySeries(rows, year) {
    const targetYear = Number(year)
    const buckets = Array.from({ length: 12 }, (_, idx) => ({
        key: `m-${idx + 1}`,
        monthIndex: idx + 1,
        month: MONTH_SHORT_ID[idx],
        fullMonth: MONTH_FULL_ID[idx],
        quarter: Math.floor(idx / 3) + 1,
        label: MONTH_SHORT_ID[idx],
        sublabel: '',
        pidana: 0,
        perdata: 0,
        perikanan: 0,
        total: 0
    }))

    if (Array.isArray(rows) && Number.isFinite(targetYear) && targetYear > 0) {
        for (const r of rows) {
            if (!r) continue
            const d = parseDateIndo(r.sipp_tanggal_register)
            const rowYear = d ? d.getFullYear() : Number(r.tahun_masuk)
            if (rowYear !== targetYear || !d) continue
            const mIdx = d.getMonth()
            if (mIdx < 0 || mIdx > 11) continue
            addCaseType(buckets[mIdx], r.jenis_perkara)
        }
    }

    for (const b of buckets) {
        b.total = b.pidana + b.perdata + b.perikanan
    }
    return enrichBuckets(buckets)
}

export function buildQuarterlySeries(monthlySeries) {
    const list = Array.isArray(monthlySeries) ? monthlySeries : []
    const buckets = QUARTER_META.map(meta => {
        const subset = list.filter(m => meta.months.includes(Number(m.monthIndex)))
        const pidana = subset.reduce((s, m) => s + Number(m.pidana || 0), 0)
        const perdata = subset.reduce((s, m) => s + Number(m.perdata || 0), 0)
        const perikanan = subset.reduce((s, m) => s + Number(m.perikanan || 0), 0)
        return {
            key: `q-${meta.quarter}`,
            quarter: meta.quarter,
            label: meta.label,
            fullLabel: meta.fullLabel,
            sublabel: meta.range,
            months: [...meta.months],
            pidana,
            perdata,
            perikanan,
            total: pidana + perdata + perikanan
        }
    })
    return enrichBuckets(buckets)
}

export function buildYearlySeries(rows, yearlyApiFallback = []) {
    const byYear = new Map()
    if (Array.isArray(rows) && rows.length > 0) {
        for (const r of rows) {
            const yr = Number(r?.tahun_masuk)
            if (!Number.isInteger(yr) || yr < 1990) continue
            if (!byYear.has(yr)) {
                byYear.set(yr, { pidana: 0, perdata: 0, perikanan: 0 })
            }
            addCaseType(byYear.get(yr), r.jenis_perkara)
        }
    } else if (Array.isArray(yearlyApiFallback)) {
        for (const item of yearlyApiFallback) {
            const yr = Number(item?.year)
            if (!Number.isInteger(yr)) continue
            byYear.set(yr, {
                pidana: Number(item?.pidana || 0),
                perdata: Number(item?.perdata || 0),
                perikanan: Number(item?.perikanan || 0)
            })
        }
    }

    const years = Array.from(byYear.keys()).sort((a, b) => a - b)
    const buckets = years.map(yr => {
        const b = byYear.get(yr)
        return {
            key: `y-${yr}`,
            year: String(yr),
            label: String(yr),
            sublabel: '',
            pidana: b.pidana,
            perdata: b.perdata,
            perikanan: b.perikanan,
            total: b.pidana + b.perdata + b.perikanan
        }
    })
    return enrichBuckets(buckets)
}

export function summarizePeriodSeries(series, mode = 'monthly') {
    const list = Array.isArray(series) ? series : []
    const totals = list.reduce(
        (acc, item) => ({
            total: acc.total + Number(item?.total || 0),
            pidana: acc.pidana + Number(item?.pidana || 0),
            perdata: acc.perdata + Number(item?.perdata || 0),
            perikanan: acc.perikanan + Number(item?.perikanan || 0)
        }),
        { total: 0, pidana: 0, perdata: 0, perikanan: 0 }
    )

    const nonZero = list.filter(item => Number(item?.total || 0) > 0)
    const avgPerPeriod = nonZero.length > 0
        ? Number((totals.total / nonZero.length).toFixed(1))
        : 0

    let peak = null
    for (const item of nonZero) {
        if (!peak || item.total > peak.total) {
            peak = { label: item.label, fullLabel: item.fullLabel || item.fullMonth || item.label, total: item.total }
        }
    }

    let trend = null
    let trendText = nonZero.length === 1 ? 'Periode tunggal' : 'Belum ada data'
    if (nonZero.length >= 2) {
        const curr = nonZero[nonZero.length - 1]
        const prev = nonZero[nonZero.length - 2]
        if (prev.total > 0) {
            trend = Math.round(((curr.total - prev.total) / prev.total) * 100)
            trendText = `${trend >= 0 ? '+' : ''}${trend}% (${prev.label}→${curr.label})`
        }
    }

    const avgUnit = mode === 'quarterly' ? '/TW' : mode === 'yearly' ? '/thn' : '/bln'
    return {
        ...totals,
        activePeriods: nonZero.length,
        avgPerPeriod,
        avgUnit,
        peak,
        trend,
        trendText
    }
}
