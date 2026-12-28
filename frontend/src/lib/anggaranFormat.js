export const MONTH_NAMES_INDO = [
    '',
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember'
]

export const MONTH_SHORT_INDO = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export const JENIS_BELANJA_META = [
    { key: 'pegawai', code: '51', label: 'Belanja Pegawai', shortLabel: 'Pegawai', tone: 'cobalt' },
    { key: 'barang', code: '52', label: 'Belanja Barang', shortLabel: 'Barang', tone: 'cyan' },
    { key: 'modal', code: '53', label: 'Belanja Modal', shortLabel: 'Modal', tone: 'emerald' },
    { key: 'lainnya', code: '5x', label: 'Belanja Lainnya', shortLabel: 'Lainnya', tone: 'muted' }
]

export const OMSPAN_COLUMNS = [
    { key: 'pegawai', label: 'Pegawai' },
    { key: 'barang', label: 'Barang' },
    { key: 'modal', label: 'Modal' },
    { key: 'bebanBunga', label: 'Beban Bunga' },
    { key: 'subsidi', label: 'Subsidi' },
    { key: 'hibah', label: 'Hibah' },
    { key: 'bansos', label: 'Bansos' },
    { key: 'lainLain', label: 'Lain-Lain' },
    { key: 'transfer', label: 'Transfer' },
    { key: 'total', label: 'Total' }
]

export function formatRupiah(value) {
    const num = Number(value || 0)
    if (!Number.isFinite(num)) return 'Rp 0'
    const abs = Math.round(Math.abs(num))
    const formatted = abs.toLocaleString('id-ID')
    return num < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`
}

export function formatRupiahCompact(value) {
    const { numPart, unitPart } = splitCompactRupiah(value)
    return unitPart ? `${numPart} ${unitPart}` : numPart
}

export function splitCompactRupiah(value) {
    const num = Number(value || 0)
    if (!Number.isFinite(num)) return { numPart: 'Rp 0', unitPart: '' }
    const sign = num < 0 ? '-' : ''
    const abs = Math.abs(num)
    if (abs >= 1_000_000_000_000) {
        return { numPart: `${sign}Rp ${(abs / 1_000_000_000_000).toFixed(2).replace('.', ',')}`, unitPart: 'T' }
    }
    if (abs >= 1_000_000_000) {
        return { numPart: `${sign}Rp ${(abs / 1_000_000_000).toFixed(2).replace('.', ',')}`, unitPart: 'M' }
    }
    if (abs >= 1_000_000) {
        return { numPart: `${sign}Rp ${(abs / 1_000_000).toFixed(1).replace('.', ',')}`, unitPart: 'Jt' }
    }
    if (abs >= 1_000) {
        return { numPart: `${sign}Rp ${Math.round(abs / 1_000)}`, unitPart: 'Rb' }
    }
    return { numPart: `${sign}Rp ${Math.round(abs)}`, unitPart: '' }
}

export function formatPersen(value) {
    const num = Number(value || 0)
    if (!Number.isFinite(num)) return '0,00%'
    return `${num.toFixed(2).replace('.', ',')}%`
}

export function realizationTone(persen, sisa = 0) {
    const p = Number(persen || 0)
    const s = Number(sisa ?? 0)
    if (s < 0 || p > 100) return 'danger'
    if (p >= 75) return 'success'
    if (p >= 40) return 'accent'
    if (p > 0) return 'warn'
    return 'muted'
}

export function monthNameIndo(bulan) {
    return MONTH_NAMES_INDO[Number(bulan)] || String(bulan || '')
}

export function monthShortIndo(bulan) {
    return MONTH_SHORT_INDO[Number(bulan)] || String(bulan || '')
}

export function formatSyncTimeWib(iso) {
    if (!iso) return 'Belum pernah'
    const dt = new Date(iso)
    if (!Number.isFinite(dt.getTime())) return '—'
    const datePart = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    }).format(dt)
    const timePart = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(dt)
    return `${datePart}, ${timePart} WIB`
}

const FRIENDLY_GROUP_LABELS = {
    'EBA.994': 'Layanan Perkantoran & Gaji',
    'EBB.951': 'Sarana & Prasarana Internal',
    'EBA.962': 'Layanan Umum Perkantoran',
    'EBD.Z25': 'Pemantauan & Evaluasi',
    'QCA.002': 'Sidang di Luar Gedung Pengadilan',
    'QBA.032': 'Pos Bantuan Hukum (Posbakum)',
    'BCA.U03': 'Penyelesaian Perkara Pidana Tk. I',
    'AEA.001': 'Pembinaan & Pengawasan Teknis'
}

export function splitPersenParts(value) {
    const num = Number(value || 0)
    const safe = Number.isFinite(num) ? Math.max(0, num) : 0
    const fixed = safe.toFixed(2)
    const [whole, frac] = fixed.split('.')
    return { whole, frac: `,${frac}%` }
}

export function formatDeltaPersen(delta) {
    const num = Number(delta || 0)
    if (!Number.isFinite(num) || num === 0) return '0,00%'
    const sign = num > 0 ? '+' : '-'
    return `${sign}${Math.abs(num).toFixed(2).replace('.', ',')}%`
}

export function computePaceBenchmark({
    bulan = 1,
    isAnnualSummary = false,
    persen = 0,
    pagu = 0,
    lockPagu = 0,
    realisasiSd = 0,
    sisa = 0
} = {}) {
    const b = Math.max(1, Math.min(12, Number(bulan) || 1))
    const p = Number(persen || 0)
    const totalPagu = Number(pagu || 0)
    const locked = Number(lockPagu || 0)
    const realized = Number(realisasiSd || 0)
    const rem = Number(sisa || 0)

    const targetPersen = isAnnualSummary ? 100 : Number(((b / 12) * 100).toFixed(2))
    const gapPersen = Number((p - targetPersen).toFixed(2))
    const triwulan = isAnnualSummary
        ? 'Tahunan'
        : ['Triwulan I', 'Triwulan II', 'Triwulan III', 'Triwulan IV'][Math.min(3, Math.floor((b - 1) / 3))]
    const remainingMonths = isAnnualSummary ? 0 : Math.max(0, 12 - b)
    const neededPerMonth = remainingMonths > 0 && rem > 0 ? Math.round(rem / remainingMonths) : 0
    const effectivePagu = Math.max(0, totalPagu - locked)
    const effectivePersen = effectivePagu > 0 ? Number(((realized / effectivePagu) * 100).toFixed(2)) : 0

    let status = 'ontrack'
    let statusLabel = 'Sesuai Lintasan'
    let statusTone = 'accent'
    if (rem < 0 || p > 100) {
        status = 'over'
        statusLabel = 'Melebihi Pagu'
        statusTone = 'danger'
    } else if (gapPersen >= 2) {
        status = 'optimal'
        statusLabel = 'Melampaui Target'
        statusTone = 'success'
    } else if (gapPersen >= -5) {
        status = 'ontrack'
        statusLabel = 'Sesuai Lintasan'
        statusTone = 'accent'
    } else {
        status = 'behind'
        statusLabel = 'Perlu Percepatan'
        statusTone = 'warn'
    }

    return {
        targetPersen,
        gapPersen,
        triwulan,
        remainingMonths,
        neededPerMonth,
        effectivePagu,
        effectivePersen,
        status,
        statusLabel,
        statusTone
    }
}

export function friendlyGroupLabel(code, uraian = '') {
    const key = String(code || '').trim().toUpperCase()
    if (key && FRIENDLY_GROUP_LABELS[key]) return FRIENDLY_GROUP_LABELS[key]
    return String(uraian || key || '—').trim()
}

export function buildExecutiveSummaryCopy(overview) {
    if (!overview?.hasData || !overview?.selectedPeriod || !overview?.combined?.summary) return ''
    const per = overview.selectedPeriod
    const comb = overview.combined.summary
    const d01 = overview.dipa01?.summary
    const d03 = overview.dipa03?.summary
    const pace = computePaceBenchmark({
        bulan: per.bulan,
        isAnnualSummary: per.isAnnualSummary,
        persen: comb.persen,
        pagu: comb.pagu,
        lockPagu: comb.lockPagu,
        realisasiSd: comb.realisasiSd,
        sisa: comb.sisa
    })

    const lines = [
        `*Realisasi Anggaran PN Natuna — ${per.label}*`,
        `Status: ${pace.statusLabel} (Target linier ${formatPersen(pace.targetPersen)} · Selisih ${formatDeltaPersen(pace.gapPersen)})`,
        '',
        `*Gabungan DIPA 01 & 03:* ${formatPersen(comb.persen)}`,
        `• Pagu Revisi: ${formatRupiah(comb.pagu)}`,
        `• Realisasi s.d. Periode: ${formatRupiah(comb.realisasiSd)}`,
        `• Pencairan Bulan Ini: ${formatRupiah(comb.realisasiBulanIni)}`,
        `• Sisa Anggaran: ${formatRupiah(comb.sisa)}`
    ]

    if (pace.remainingMonths > 0 && pace.neededPerMonth > 0) {
        lines.push(`• Kebutuhan Rata-rata (${pace.remainingMonths} bln sisa): ${formatRupiahCompact(pace.neededPerMonth)}/bln`)
    }

    if (d01) {
        lines.push('', `*DIPA 01 · Operasional & Gaji (672948):* ${formatPersen(d01.persen)} (${formatRupiahCompact(d01.realisasiSd)} / ${formatRupiahCompact(d01.pagu)})`)
    }
    if (d03) {
        lines.push(`*DIPA 03 · Teknis Peradilan (672949):* ${formatPersen(d03.persen)} (${formatRupiahCompact(d03.realisasiSd)} / ${formatRupiahCompact(d03.pagu)})`)
    }

    const jb = overview.combined.byJenisBelanja
    if (jb) {
        const jbParts = JENIS_BELANJA_META
            .filter(m => Number(jb[m.key]?.pagu || 0) > 0)
            .map(m => `${m.shortLabel} ${formatPersen(jb[m.key].persen)}`)
        if (jbParts.length) {
            lines.push('', `Per Jenis Belanja: ${jbParts.join(' · ')}`)
        }
    }

    const brief = buildLeadershipBriefBullets(overview, pace)
    if (brief) {
        lines.push('', '*Ringkasan Cepat Pimpinan:*')
        if (brief.good) lines.push(`• Baik: ${brief.good}`)
        if (brief.watch) lines.push(`• Perhatian: ${brief.watch}`)
        if (brief.action) lines.push(`• Tindak Lanjut: ${brief.action}`)
    }

    lines.push('', `Sumber: ${per.format === 'sakti_detail' ? 'Detail SP2D SAKTI' : 'Ringkasan OMSPAN'}`)
    return lines.join('\n')
}

const FRIENDLY_GROUP_PURPOSES = {
    'EBA.994': 'Gaji, tunjangan, listrik, air, dan operasional kantor harian',
    'EBB.951': 'Pengadaan & pemeliharaan sarana prasarana kerja internal',
    'EBA.962': 'Dukungan administrasi & layanan umum perkantoran',
    'EBD.Z25': 'Monitoring, evaluasi kinerja, dan pelaporan internal',
    'QCA.002': 'Pelayanan sidang keliling bagi masyarakat kepulauan Natuna',
    'QBA.032': 'Bantuan & konsultasi hukum gratis bagi warga tidak mampu',
    'BCA.U03': 'Operasional pemeriksaan & penyelesaian perkara pidana',
    'AEA.001': 'Pembinaan & pengawasan mutu aparatur teknis peradilan'
}

export function friendlyGroupPurpose(code) {
    const key = String(code || '').trim().toUpperCase()
    return FRIENDLY_GROUP_PURPOSES[key] || ''
}

export function buildItemCopyText(row, periodLabel = '') {
    if (!row) return ''
    const codePart = row.code ? `[${row.code}] ` : ''
    const header = `${codePart}${row.uraian || 'Pos Anggaran'}${periodLabel ? ` (${periodLabel})` : ''}`
    return `${header}\nPagu: ${formatRupiah(row.pagu)} | Realisasi s.d.: ${formatRupiah(row.realisasiSd)} (${formatPersen(row.persen)}) | Bulan Ini: ${formatRupiah(row.realisasiBulanIni)} | Sisa: ${formatRupiah(row.sisa)}`
}

export function detectPaguRevisions(monthlyTrend) {
    if (!Array.isArray(monthlyTrend)) return []
    return monthlyTrend.map((m, idx) => {
        if (idx === 0) return { ...m, paguChanged: false, paguDelta: 0 }
        const prevPagu = Number(monthlyTrend[idx - 1]?.totalPagu || 0)
        const curPagu = Number(m?.totalPagu || 0)
        const diff = curPagu - prevPagu
        return {
            ...m,
            paguChanged: prevPagu > 0 && curPagu > 0 && diff !== 0,
            paguDelta: diff
        }
    })
}

const WRAPPER_LEVELS = new Set(['program', 'kegiatan', 'output', 'komponen', 'subkomponen'])

/**
 * Removes redundant pass-through parent rows (program/kegiatan/output/komponen/subkomponen)
 * when their pagu and realisasiSd match their immediate next child row verbatim.
 * Always keeps suboutput (RO), akun, and item rows.
 */
export function simplifyHierarchyRows(rows) {
    if (!Array.isArray(rows) || rows.length <= 1) return Array.isArray(rows) ? [...rows] : []
    const out = []
    for (let i = 0; i < rows.length; i++) {
        const cur = rows[i]
        const next = rows[i + 1]
        if (
            next &&
            WRAPPER_LEVELS.has(cur.level) &&
            Number(cur.pagu || 0) === Number(next.pagu || 0) &&
            Number(cur.realisasiSd || 0) === Number(next.realisasiSd || 0) &&
            Number(cur.realisasiBulanIni || 0) === Number(next.realisasiBulanIni || 0) &&
            (cur.dipaKode || '') === (next.dipaKode || '')
        ) {
            continue
        }
        out.push(cur)
    }
    return out
}

export function countHiddenWrappers(rows) {
    if (!Array.isArray(rows) || rows.length <= 1) return 0
    return Math.max(0, rows.length - simplifyHierarchyRows(rows).length)
}

export function formatRelativeSyncAge(iso, now = Date.now()) {
    if (!iso) return { label: '', isStale: false }
    const ts = new Date(iso).getTime()
    if (!Number.isFinite(ts)) return { label: '', isStale: false }
    const diffMs = Math.max(0, Number(now) - ts)
    const mins = Math.floor(diffMs / 60_000)
    if (mins < 2) return { label: 'Baru saja', isStale: false }
    if (mins < 60) return { label: `${mins} mnt lalu`, isStale: mins > 30 }
    const hours = Math.floor(mins / 60)
    if (hours < 24) return { label: `${hours} jam lalu`, isStale: true }
    const days = Math.floor(hours / 24)
    return { label: `${days} hari lalu`, isStale: true }
}

export function filterNonZeroOmspanColumns(breakdown, columns = OMSPAN_COLUMNS) {
    if (!breakdown || !Array.isArray(columns)) return []
    return columns.filter(col => {
        if (col.key === 'total') return true
        const cell = breakdown[col.key]
        return Number(cell?.pagu || 0) > 0 || Number(cell?.realisasi || 0) > 0
    })
}

export function computeTrendAcceleration(monthlyTrend) {
    if (!Array.isArray(monthlyTrend) || monthlyTrend.length < 4) {
        return { direction: 'flat', label: '', reason: '' }
    }
    const vals = monthlyTrend.map(m => Number(m?.realisasiBulanIni || 0))
    const recent = vals.slice(-3)
    const earlier = vals.slice(0, -3)
    const avgRecent = recent.reduce((a, b) => a + b, 0) / recent.length
    const avgEarlier = earlier.reduce((a, b) => a + b, 0) / earlier.length
    if (avgEarlier <= 0) return { direction: 'flat', label: '', reason: '' }
    const ratio = (avgRecent - avgEarlier) / avgEarlier
    const reason = `Rata-rata 3 bln terakhir ${formatRupiahCompact(avgRecent)} vs ${formatRupiahCompact(avgEarlier)} sebelumnya`
    if (ratio >= 0.08) return { direction: 'up', label: '↗ Akselerasi', reason }
    if (ratio <= -0.08) return { direction: 'down', label: '↘ Melambat', reason }
    return { direction: 'flat', label: '', reason }
}

export function computeYearEndProjection(monthlyTrend) {
    if (!Array.isArray(monthlyTrend) || monthlyTrend.length < 3) return null
    const last = monthlyTrend[monthlyTrend.length - 1]
    const lastBulan = Number(last?.bulan || 0)
    if (lastBulan < 3 || lastBulan >= 12) return null
    const recent = monthlyTrend.slice(-3)
    const avgMonthlyRp = recent.reduce((sum, m) => sum + Number(m?.realisasiBulanIni || 0), 0) / recent.length
    const pagu = Number(last?.totalPagu || 0)
    const curPct = Number(last?.persen || 0)
    if (pagu <= 0 || avgMonthlyRp <= 0) return null
    const deltaPerMonth = (avgMonthlyRp / pagu) * 100
    const remaining = 12 - lastBulan
    const projectedPct = Number(Math.min(115, Math.max(curPct, curPct + deltaPerMonth * remaining)).toFixed(1))
    return {
        projectedPct,
        deltaPerMonth: Number(deltaPerMonth.toFixed(2)),
        fromIdx: monthlyTrend.length - 1,
        fromPct: curPct,
        toPct: projectedPct
    }
}

export function computeTargetGapRupiah(summary, targetPersen) {
    const pagu = Number(summary?.pagu || 0)
    const realized = Number(summary?.realisasiSd || 0)
    const t = Number(targetPersen || 0)
    if (pagu <= 0 || !Number.isFinite(t) || t <= 0) return { gap: 0, ahead: true, text: '' }
    const targetRp = (t / 100) * pagu
    const gap = Math.round(targetRp - realized)
    const targetLabel = `${Math.round(t)}%`
    if (gap <= 0) {
        return { gap, ahead: true, text: `Melampaui ${formatRupiahCompact(Math.abs(gap))} dari ${targetLabel}` }
    }
    return { gap, ahead: false, text: `Kurang ${formatRupiahCompact(gap)} untuk ${targetLabel}` }
}

export function isIdleBudgetItem(row, bulan) {
    return Number(bulan || 0) >= 6 && Number(row?.pagu || 0) >= 10_000_000 && Number(row?.realisasiSd || 0) === 0
}

export function isNearCapItem(row) {
    const p = Number(row?.persen || 0)
    return Number(row?.pagu || 0) > 0 && p >= 95 && p < 99.5 && Number(row?.sisa || 0) > 0
}

export function shortPeriodLabel(per) {
    const raw = String(per?.label || '').trim()
    if (!raw) return ''
    return raw.replace(/\s+\d{4}$/, '').trim() || raw
}

export function splitRupiahPrefix(value) {
    const full = formatRupiah(value)
    if (full.startsWith('-Rp ')) return { prefix: '-Rp', digits: full.slice(4) }
    if (full.startsWith('Rp ')) return { prefix: 'Rp', digits: full.slice(3) }
    return { prefix: '', digits: full }
}

const FRIENDLY_AKUN_PREFIX_LABELS = {
    '5111': 'Gaji & Tunjangan',
    '5122': 'Uang Lembur',
    '5211': 'Keperluan Perkantoran',
    '5212': 'Bahan & Operasional',
    '5221': 'Langganan Daya & Jasa',
    '5231': 'Pemeliharaan Gedung & Peralatan',
    '5241': 'Perjalanan Dinas',
    '5321': 'Belanja Modal Peralatan & Mesin',
    '5331': 'Belanja Modal Gedung & Bangunan'
}

export function friendlyAkunLabel(code) {
    const digits = String(code || '').replace(/\D/g, '')
    if (digits.length < 4) return ''
    return FRIENDLY_AKUN_PREFIX_LABELS[digits.slice(0, 4)] || ''
}

export function distinctAkunHint(code, uraian = '') {
    const hint = friendlyAkunLabel(code)
    if (!hint) return ''
    const norm = s => String(s || '').toLowerCase().replace(/\bdan\b|&/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
    const nHint = norm(hint)
    const nUraian = norm(uraian)
    if (!nHint || !nUraian) return hint
    if (nUraian.includes(nHint)) return ''
    return hint
}

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function highlightMatches(text, query) {
    const src = String(text ?? '')
    const q = String(query ?? '').trim()
    if (!src || !q) return [{ text: src, match: false }]
    const re = new RegExp(`(${escapeRegExp(q)})`, 'ig')
    const parts = src.split(re).filter(Boolean)
    const lowerQ = q.toLowerCase()
    return parts.map(part => ({
        text: part,
        match: part.toLowerCase() === lowerQ
    }))
}

const JENIS_BELANJA_SUBTITLES = {
    pegawai: 'Gaji, tunjangan & lembur aparatur',
    barang: 'Operasional kantor, listrik, ATK & perjalanan dinas',
    modal: 'Pengadaan peralatan, mesin & bangunan',
    lainnya: 'Pos belanja pendukung lainnya'
}

export function jenisBelanjaSubtitle(key) {
    return JENIS_BELANJA_SUBTITLES[String(key || '').trim().toLowerCase()] || ''
}

export function paceBadgeForSummary(summary, bulan = 1, isAnnualSummary = false) {
    if (!summary || Number(summary.pagu || 0) <= 0) return null
    const p = computePaceBenchmark({
        bulan,
        isAnnualSummary,
        persen: summary.persen,
        pagu: summary.pagu,
        lockPagu: summary.lockPagu,
        realisasiSd: summary.realisasiSd,
        sisa: summary.sisa
    })
    const shortLabels = {
        over: 'Lewat Pagu',
        optimal: 'Unggul',
        ontrack: 'Sesuai',
        behind: 'Perlu Pacu'
    }
    return {
        status: p.status,
        label: shortLabels[p.status] || p.statusLabel,
        tone: p.statusTone,
        gapPersen: p.gapPersen,
        targetPersen: p.targetPersen
    }
}

export function buildExecutiveVerdict(overview, paceArg = null) {
    const comb = overview?.combined?.summary
    const per = overview?.selectedPeriod
    if (!overview?.hasData || !comb || !per) return null
    const pace = paceArg || computePaceBenchmark({
        bulan: per.bulan,
        isAnnualSummary: per.isAnnualSummary,
        persen: comb.persen,
        pagu: comb.pagu,
        lockPagu: comb.lockPagu,
        realisasiSd: comb.realisasiSd,
        sisa: comb.sisa
    })
    const ins = overview?.combined?.insights || {}
    const overCount = Number(ins.overPaguItems || 0)
    const zeroCount = Number(ins.zeroRealizationItems || 0)
    const gapAbs = `${Math.abs(pace.gapPersen).toFixed(2).replace('.', ',')}%`
    const targetTxt = `${Math.round(pace.targetPersen)}%`

    if (overCount > 0 || Number(comb.sisa || 0) < 0 || Number(comb.persen || 0) > 100) {
        return {
            tone: 'danger',
            headline: overCount > 0 ? `Perlu revisi: ${overCount} pos melampaui pagu.` : 'Perlu revisi: serapan melebihi pagu.',
            detail: zeroCount > 0 ? `${zeroCount} pos lainnya masih 0%.` : 'Tinjau pos bertanda merah pada rincian.'
        }
    }
    if (per.isAnnualSummary) {
        return {
            tone: comb.persen >= 90 ? 'success' : comb.persen >= 75 ? 'accent' : 'warn',
            headline: `Penutupan ${per.label}: serapan akhir ${formatPersen(comb.persen)}.`,
            detail: `Sisa anggaran ${formatRupiahCompact(comb.sisa)}.`
        }
    }
    if (pace.status === 'optimal') {
        return {
            tone: 'success',
            headline: `Kinerja unggul: ${gapAbs} di atas target ${targetTxt}.`,
            detail: pace.neededPerMonth > 0 && pace.remainingMonths > 0
                ? `Jaga ritme ~${formatRupiahCompact(pace.neededPerMonth)}/bln.`
                : 'Pertahankan akurasi pencairan.'
        }
    }
    if (pace.status === 'ontrack') {
        return {
            tone: 'accent',
            headline: pace.gapPersen >= 0
                ? `Sesuai jalur: ${gapAbs} di atas target ${targetTxt}.`
                : `Sesuai jalur: selisih tipis ${gapAbs} dari target ${targetTxt}.`,
            detail: pace.neededPerMonth > 0 && pace.remainingMonths > 0
                ? `Target ${pace.remainingMonths} bln sisa ~${formatRupiahCompact(pace.neededPerMonth)}/bln.`
                : ''
        }
    }
    return {
        tone: 'warn',
        headline: `Perlu percepatan: tertinggal ${gapAbs} dari target ${targetTxt}.`,
        detail: pace.neededPerMonth > 0 && pace.remainingMonths > 0
            ? `Kejar ~${formatRupiahCompact(pace.neededPerMonth)}/bln di ${pace.remainingMonths} bln sisa.`
            : 'Fokuskan pencairan pada pos bernilai besar.'
    }
}

export function computeTrendNarrative(monthlyTrend, projection = null) {
    if (!Array.isArray(monthlyTrend) || monthlyTrend.length === 0) return ''
    let peak = monthlyTrend[0]
    for (const m of monthlyTrend) {
        if (Number(m?.realisasiBulanIni || 0) > Number(peak?.realisasiBulanIni || 0)) peak = m
    }
    const parts = []
    if (Number(peak?.realisasiBulanIni || 0) > 0) {
        parts.push(`Puncak: ${peak.shortLabel || peak.label} (${formatRupiahCompact(peak.realisasiBulanIni)})`)
    }
    const accel = computeTrendAcceleration(monthlyTrend)
    if (accel.direction === 'up') parts.push('laju 3 bln menguat')
    else if (accel.direction === 'down') parts.push('laju 3 bln melambat')
    if (projection && Number.isFinite(projection.projectedPct)) {
        const pTxt = String(projection.projectedPct).replace('.', ',')
        parts.push(`estimasi akhir tahun ~${pTxt}%`)
    }
    return parts.join(' · ')
}

export function isLeadershipPriorityItem(row, bulan = 1) {
    if (!row || Number(row.pagu || 0) <= 0) return false
    const sisa = Number(row.sisa || 0)
    const p = Number(row.persen || 0)
    const b = Number(bulan || 0)
    if (sisa < 0 || p > 100) return true
    if (isIdleBudgetItem(row, b)) return true
    if (isNearCapItem(row)) return true
    if (b >= 6 && Number(row.pagu || 0) >= 50_000_000 && p < 50) return true
    return false
}

export function itemStatusBadge(row, bulan = 1) {
    if (!row) return null
    const pagu = Number(row.pagu || 0)
    if (pagu <= 0) return null
    const sisa = Number(row.sisa || 0)
    const p = Number(row.persen || 0)
    const real = Number(row.realisasiSd || 0)
    const b = Number(bulan || 0)

    if (sisa < 0 || p > 100) {
        return { label: 'Lewat Pagu', tone: 'danger', title: 'Realisasi melampaui pagu tersedia' }
    }
    if (sisa === 0 && real >= pagu) {
        return { label: 'Selesai', tone: 'success', title: 'Seluruh pagu telah terserap' }
    }
    if (isIdleBudgetItem(row, b)) {
        return { label: 'Tertahan', tone: 'warn', title: 'Pos ≥Rp 10 Jt belum cair melewati Triwulan II' }
    }
    if (isNearCapItem(row)) {
        return { label: 'Hampir Habis', tone: 'warn', title: 'Serapan 95%–99,5% dari pagu' }
    }
    if (b >= 6 && pagu >= 50_000_000 && p < 50) {
        return { label: 'Lambat', tone: 'warn', title: 'Pos besar (≥Rp 50 Jt) dengan serapan di bawah 50%' }
    }
    if (real === 0) {
        return { label: 'Belum Cair', tone: 'muted', title: 'Belum ada pencairan hingga periode ini' }
    }
    return null
}

export function formatQuarterProgress(bulan = 1, isAnnualSummary = false) {
    const labels = ['TW I', 'TW II', 'TW III', 'TW IV']
    if (isAnnualSummary) {
        return labels.map((label, i) => ({ id: `TW${i + 1}`, label, state: 'done' }))
    }
    const b = Math.max(1, Math.min(12, Number(bulan) || 1))
    const qIdx = Math.min(3, Math.floor((b - 1) / 3))
    return labels.map((label, i) => ({
        id: `TW${i + 1}`,
        label,
        state: i < qIdx ? 'done' : i === qIdx ? 'current' : 'upcoming'
    }))
}

export function formatRupiahSpoken(value) {
    const num = Number(value || 0)
    if (!Number.isFinite(num)) return 'Rp 0'
    const full = formatRupiah(num)
    const abs = Math.abs(num)
    const sign = num < 0 ? '-' : ''
    if (abs >= 1_000_000_000_000) {
        return `${full} (±${sign}Rp ${(abs / 1_000_000_000_000).toFixed(2).replace('.', ',')} triliun)`
    }
    if (abs >= 1_000_000_000) {
        return `${full} (±${sign}Rp ${(abs / 1_000_000_000).toFixed(2).replace('.', ',')} miliar)`
    }
    if (abs >= 1_000_000) {
        return `${full} (±${sign}Rp ${(abs / 1_000_000).toFixed(1).replace('.', ',')} juta)`
    }
    return full
}

export function compareExecutiveTakeaway(d01Summary, d03Summary, combinedPagu = 0) {
    if (!d01Summary || !d03Summary) return ''
    const total = Number(combinedPagu || 0) || (Number(d01Summary.pagu || 0) + Number(d03Summary.pagu || 0))
    const p1 = Number(d01Summary.persen || 0)
    const p3 = Number(d03Summary.persen || 0)
    const diff = Number((p3 - p1).toFixed(2))
    const share01 = total > 0 ? ((Number(d01Summary.pagu || 0) / total) * 100).toFixed(1).replace('.', ',') : ''
    const shareNote = share01 ? `DIPA 01 mengelola ${share01}% total pagu; ` : ''
    if (Math.abs(diff) < 0.05) return `${shareNote}persentase serapan keduanya seimbang (${formatPersen(p1)}).`
    if (diff > 0) {
        return `${shareNote}DIPA 03 unggul +${String(diff).replace('.', ',')}% pada laju serapan.`
    }
    return `${shareNote}DIPA 01 unggul +${String(Math.abs(diff)).replace('.', ',')}% pada laju serapan.`
}

// ============ Siklus 1: Executive Overview, Gauge & Trend Helpers ============

export function formatYoyTooltip(yoyComparison) {
    if (!yoyComparison || !yoyComparison.prevYear) return ''
    const label = yoyComparison.prevLabel || `TA ${yoyComparison.prevYear}`
    const pct = formatPersen(yoyComparison.prevPersen)
    const real = Number(yoyComparison.prevRealisasiSd || 0)
    const pagu = Number(yoyComparison.prevPagu || 0)
    if (pagu > 0) {
        return `${label}: ${pct} · Terserap ${formatRupiahCompact(real)} dari ${formatRupiahCompact(pagu)}`
    }
    return `${label}: ${pct}`
}

export function buildDipaRiskCue(insights) {
    const overCount = Number(insights?.overPaguItems || 0)
    const zeroCount = Number(insights?.zeroRealizationItems || 0)
    const total = Number(insights?.totalItems || 0)
    if (overCount > 0 && zeroCount > 0) {
        return { text: `${overCount} lewat pagu · ${zeroCount} belum cair`, tone: 'danger', overCount, zeroCount, status: 'over' }
    }
    if (overCount > 0) {
        return { text: `${overCount} pos lewat pagu`, tone: 'danger', overCount, zeroCount, status: 'over' }
    }
    if (zeroCount > 0) {
        return { text: `${zeroCount} pos belum cair`, tone: 'warn', overCount, zeroCount, status: 'zero' }
    }
    if (total > 0) {
        return { text: 'Semua pos berjalan lancar', tone: 'success', overCount: 0, zeroCount: 0, status: 'all' }
    }
    return null
}

export function formatMonthlyVelocity(deltaPersen, prevShortLabel = '') {
    const num = Number(deltaPersen)
    if (!Number.isFinite(num) || num === 0) return ''
    const delta = formatDeltaPersen(num)
    return prevShortLabel ? `${delta} dr ${prevShortLabel}` : delta
}

export function computeMonthlyAverage(monthlyTrend, scope = 'combined') {
    if (!Array.isArray(monthlyTrend) || monthlyTrend.length === 0) return 0
    const field = scope === '01' ? 'dipa01BulanIni' : scope === '03' ? 'dipa03BulanIni' : 'realisasiBulanIni'
    const vals = monthlyTrend.map(m => Math.max(0, Number(m?.[field] || 0)))
    const sum = vals.reduce((a, b) => a + b, 0)
    return vals.length > 0 ? Math.round(sum / vals.length) : 0
}

export function spotlightStatusTag(grp, targetPersen = 0, isAnnualSummary = false) {
    if (!grp || Number(grp.pagu || 0) <= 0) return null
    const p = Number(grp.persen || 0)
    const s = Number(grp.sisa || 0)
    if (s < 0 || p > 100) return { label: 'Lewat pagu', tone: 'danger' }
    if (p >= 98) return { label: 'Hampir selesai', tone: 'success' }
    if (!isAnnualSummary && Number(targetPersen) > 0) {
        const gap = Number((p - Number(targetPersen)).toFixed(1))
        if (gap <= -12) return { label: `Tertinggal ${String(gap).replace('.', ',')}%`, tone: 'warn' }
        if (gap >= 5) return { label: 'Di atas target', tone: 'success' }
    }
    return null
}

export function computeRingGainMeta(persen, prevPersen) {
    const cur = Number(persen || 0)
    const prev = Number(prevPersen || 0)
    if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev <= 0 || cur <= prev) {
        return { hasGain: false, gainPct: 0, label: '' }
    }
    const gainPct = Number((cur - prev).toFixed(2))
    if (gainPct < 0.05) return { hasGain: false, gainPct: 0, label: '' }
    return {
        hasGain: true,
        gainPct,
        label: `+${gainPct.toFixed(1).replace('.', ',')}% bln ini`
    }
}

export function buildTrendPointDelta(monthlyTrend, idx, scope = 'combined') {
    if (!Array.isArray(monthlyTrend) || idx < 0 || idx >= monthlyTrend.length) return null
    const cur = monthlyTrend[idx]
    const prev = idx > 0 ? monthlyTrend[idx - 1] : null
    const pctField = scope === '01' ? 'dipa01Persen' : scope === '03' ? 'dipa03Persen' : 'persen'
    const curPct = Number(cur?.[pctField] || 0)
    const prevPct = prev ? Number(prev?.[pctField] || 0) : null
    const targetPct = Number(((Number(cur?.bulan || 1) / 12) * 100).toFixed(2))
    return {
        momDelta: prevPct !== null ? Number((curPct - prevPct).toFixed(2)) : null,
        targetPct,
        targetGap: Number((curPct - targetPct).toFixed(2))
    }
}

export function formatBurnRateContext(pace) {
    if (!pace || !pace.remainingMonths || !pace.neededPerMonth) return ''
    return `Sisa ${pace.remainingMonths} bln · butuh ~${formatRupiahCompact(pace.neededPerMonth)}/bln agar 100%`
}

export function buildLeadershipBriefBullets(overview, paceArg = null) {
    const comb = overview?.combined?.summary
    const per = overview?.selectedPeriod
    if (!comb || !per) return null
    const pace = paceArg || computePaceBenchmark({
        bulan: per.bulan,
        isAnnualSummary: per.isAnnualSummary,
        persen: comb.persen,
        pagu: comb.pagu,
        lockPagu: comb.lockPagu,
        realisasiSd: comb.realisasiSd,
        sisa: comb.sisa
    })
    const d01 = overview?.dipa01?.summary
    const d03 = overview?.dipa03?.summary
    const ins = overview?.combined?.insights || {}
    const overCount = Number(ins.overPaguItems || 0)
    const zeroCount = Number(ins.zeroRealizationItems || 0)

    let good = `Serapan gabungan ${formatPersen(comb.persen)} (${formatRupiahCompact(comb.realisasiSd)} dari ${formatRupiahCompact(comb.pagu)}).`
    if (d01 && d03) {
        const leader = Number(d03.persen || 0) >= Number(d01.persen || 0)
            ? `DIPA 03 memimpin di ${formatPersen(d03.persen)}`
            : `DIPA 01 memimpin di ${formatPersen(d01.persen)}`
        good = `${leader}; gabungan mencapai ${formatPersen(comb.persen)}.`
    }

    let watch = 'Tidak ada anomali kritis; pertahankan ketepatan SP2D.'
    if (overCount > 0 && zeroCount > 0) {
        watch = `${overCount} pos melampaui pagu dan ${zeroCount} pos masih belum cair (0%).`
    } else if (overCount > 0) {
        watch = `${overCount} pos tercatat melampaui pagu dan perlu pengecekan revisi.`
    } else if (zeroCount > 0) {
        watch = `${zeroCount} pos anggaran masih belum mencairkan dana (0%).`
    } else if (pace.gapPersen < -5) {
        watch = `Serapan tertinggal ${Math.abs(pace.gapPersen).toFixed(2).replace('.', ',')}% dari target linier ${Math.round(pace.targetPersen)}%.`
    }

    let action = 'Lanjutkan pemantauan berkala menjelang penutupan periode.'
    if (overCount > 0) {
        action = 'Prioritaskan verifikasi revisi/pergeseran pagu pada pos bertanda merah.'
    } else if (pace.remainingMonths > 0 && pace.neededPerMonth > 0) {
        action = `Pacu pencairan rata-rata ~${formatRupiahCompact(pace.neededPerMonth)}/bln selama ${pace.remainingMonths} bulan sisa.`
    } else if (zeroCount > 0) {
        action = 'Evaluasi kendala pelaksanaan pada pos bernilai besar yang belum cair.'
    }

    return { good, watch, action }
}

// ============ Siklus 2: Drawer Leadership Triage, Inspector & Compare Helpers ============

export function classifyPriorityCategory(row, bulan = 1) {
    if (!row || Number(row.pagu || 0) <= 0) return null
    const sisa = Number(row.sisa || 0)
    const p = Number(row.persen || 0)
    const b = Number(bulan || 0)
    if (sisa < 0 || p > 100) return 'over'
    if (isIdleBudgetItem(row, b)) return 'idle'
    if (b >= 6 && Number(row.pagu || 0) >= 50_000_000 && p < 50) return 'slow'
    if (isNearCapItem(row)) return 'nearcap'
    return null
}

export function describePriorityReason(row, bulan = 1) {
    const cat = classifyPriorityCategory(row, bulan)
    if (!cat) return ''
    const pagu = Number(row.pagu || 0)
    const sisa = Number(row.sisa || 0)
    const p = Number(row.persen || 0)
    if (cat === 'over') return `Lewat pagu sebesar ${formatRupiahCompact(Math.abs(sisa))}`
    if (cat === 'idle') {
        const tw = ['TW I', 'TW II', 'TW III', 'TW IV'][Math.min(3, Math.floor((Math.max(1, Number(bulan) || 1) - 1) / 3))]
        return `Belum cair s.d. ${tw} (pagu ${formatRupiahCompact(pagu)})`
    }
    if (cat === 'slow') return `Serapan ${Math.round(p)}% (<50%) pada pos besar ${formatRupiahCompact(pagu)}`
    if (cat === 'nearcap') return `Hampir habis · sisa ${formatRupiahCompact(sisa)}`
    return ''
}

export function computeItemTargetStatus(row, bulan = 1, isAnnualSummary = false) {
    const p = Number(row?.persen || 0)
    const b = Math.max(1, Math.min(12, Number(bulan) || 1))
    const targetPct = isAnnualSummary ? 100 : Number(((b / 12) * 100).toFixed(1))
    const gapPct = Number((p - targetPct).toFixed(1))
    if (Number(row?.sisa || 0) < 0 || p > 100) {
        return { targetPct, gapPct, label: 'Melampaui pagu', tone: 'danger' }
    }
    if (Math.abs(gapPct) < 1) {
        return { targetPct, gapPct, label: `Sejajar target ${Math.round(targetPct)}%`, tone: 'accent' }
    }
    if (gapPct > 0) {
        return { targetPct, gapPct, label: `+${String(gapPct).replace('.', ',')}% di atas target`, tone: 'success' }
    }
    return { targetPct, gapPct, label: `${String(gapPct).replace('.', ',')}% di bawah target`, tone: 'warn' }
}

export function formatShareOfDipa(amount, totalPagu) {
    const t = Number(totalPagu || 0)
    const a = Number(amount || 0)
    if (t <= 0 || a <= 0) return '0%'
    const pct = (a / t) * 100
    if (pct < 0.05) return '<0,1%'
    return `${pct.toFixed(1).replace('.', ',')}%`
}

export function buildSingleItemWaBrief(row, periodLabel = '', bulan = 1) {
    if (!row) return ''
    const codePart = row.code ? `[${row.code}] ` : ''
    const target = computeItemTargetStatus(row, bulan, false)
    const reason = describePriorityReason(row, bulan)
    const lines = [
        `*Tindak Lanjut Anggaran${periodLabel ? ` — ${periodLabel}` : ''}*`,
        `${codePart}${row.uraian || 'Pos Anggaran'}`,
        `• Pagu: ${formatRupiah(row.pagu)}`,
        `• Terealisasi: ${formatRupiah(row.realisasiSd)} (${formatPersen(row.persen)})`,
        `• Bulan Ini: ${formatRupiah(row.realisasiBulanIni)}`,
        `• Sisa: ${formatRupiah(row.sisa)}`,
        `• Posisi: ${target.label}`
    ]
    if (reason) lines.push(`• Catatan: ${reason}`)
    return lines.join('\n')
}

export function buildCompareMatrixSummary(dipa01, dipa03) {
    const s1 = dipa01?.summary || { pagu: 0, realisasiBulanIni: 0, realisasiSd: 0, sisa: 0, persen: 0 }
    const s3 = dipa03?.summary || { pagu: 0, realisasiBulanIni: 0, realisasiSd: 0, sisa: 0, persen: 0 }
    const i1 = dipa01?.insights || { overPaguItems: 0, zeroRealizationItems: 0 }
    const i3 = dipa03?.insights || { overPaguItems: 0, zeroRealizationItems: 0 }
    return [
        { key: 'pagu', label: 'Pagu Revisi', d01: formatRupiahCompact(s1.pagu), d03: formatRupiahCompact(s3.pagu), clickStatus: null },
        { key: 'bulanIni', label: 'Bulan Ini', d01: formatRupiahCompact(s1.realisasiBulanIni), d03: formatRupiahCompact(s3.realisasiBulanIni), clickStatus: 'active' },
        { key: 'realisasi', label: 'Terealisasi', d01: `${formatRupiahCompact(s1.realisasiSd)} (${formatPersen(s1.persen)})`, d03: `${formatRupiahCompact(s3.realisasiSd)} (${formatPersen(s3.persen)})`, clickStatus: null },
        { key: 'sisa', label: 'Sisa Dana', d01: formatRupiahCompact(s1.sisa), d03: formatRupiahCompact(s3.sisa), clickStatus: null },
        { key: 'over', label: 'Lewat Pagu', d01: `${Number(i1.overPaguItems || 0)} pos`, d03: `${Number(i3.overPaguItems || 0)} pos`, tone01: i1.overPaguItems > 0 ? 'danger' : 'success', tone03: i3.overPaguItems > 0 ? 'danger' : 'success', clickStatus: 'over' },
        { key: 'zero', label: 'Belum Cair', d01: `${Number(i1.zeroRealizationItems || 0)} pos`, d03: `${Number(i3.zeroRealizationItems || 0)} pos`, tone01: i1.zeroRealizationItems > 0 ? 'warn' : 'success', tone03: i3.zeroRealizationItems > 0 ? 'warn' : 'success', clickStatus: 'zero' }
    ]
}

export function buildOmspanPlainExplanation(periodLabel = '') {
    const p = periodLabel ? ` ${periodLabel}` : ''
    return `Data${p} berasal dari ringkasan OMSPAN Kementerian Keuangan (rekap per jenis belanja, tanpa rincian item SP2D). Gunakan tombol PDF Asli untuk melihat dokumen resminya.`
}
