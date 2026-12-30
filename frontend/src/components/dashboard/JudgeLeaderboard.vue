<script setup>
import { ref, watch, computed, inject, onMounted, onBeforeUnmount } from 'vue'
import { getJudgeLeaderboard, getPaniteraLeaderboard } from '../../lib/api'
import { formatPersonName, splitPersonNameAndTitles } from '../../lib/sicepuFormat'
import {
    getPersonInitials,
    isLeadershipJudge,
    resolveJudgePhotoUrl,
    resolveOfficialFullName,
    resolvePaniteraPhotoUrl
} from '../../lib/judgePhotos'
import { useCopyText } from '../../composables/useCopyText'
import AnimatedNumber from '../sicepu/AnimatedNumber.vue'
import Icon from '../Icon.vue'
import LeaderboardCasesDrawer from './LeaderboardCasesDrawer.vue'

const failedPhotoIds = ref(new Set())
const loadedPhotoIds = ref(new Set())
const { copiedKey, copyText } = useCopyText()

const props = defineProps({ refreshKey: { type: String, default: null } })
const emit = defineEmits(['open-case'])

const now = new Date()
const roleTab = inject('nsLeaderboardRole', null) || ref('hakim')
const lbDir = ref('forward')
const periodDir = ref('')
const period = ref('monthly')
const year = ref(now.getFullYear())
const month = ref(now.getMonth() + 1)
const jenisFilter = ref('Semua')
const includeReplaced = ref(false)
const searchTerm = ref('')
const sortKey = ref('total')
const sortDir = ref('desc')
const result = ref(null)
const loading = ref(false)
const error = ref('')
const mobileFiltersOpen = ref(false)

// #27 Compact 3-letter month labels on mobile
const isCompactViewport = ref(typeof window !== 'undefined' ? window.innerWidth <= 640 : false)
let compactMq = null
function onCompactMq(e) { isCompactViewport.value = e.matches }

// #11 Deep-link URL hydration (lb_period, lb_year, lb_month)
if (typeof window !== 'undefined') {
    const sp = new URLSearchParams(window.location.search)
    const qp = sp.get('lb_period')
    const qy = Number(sp.get('lb_year'))
    const qm = Number(sp.get('lb_month'))
    if (qp === 'yearly' || qp === 'monthly') period.value = qp
    if (Number.isInteger(qy) && qy >= 1000 && qy <= 9998) year.value = qy
    if (Number.isInteger(qm) && qm >= 1 && qm <= 12) month.value = qm
}

function syncUrlQuery() {
    if (typeof window === 'undefined') return
    try {
        const url = new URL(window.location.href)
        if (url.searchParams.get('tab') !== 'leaderboard') return
        url.searchParams.set('role', roleTab.value)
        url.searchParams.set('lb_period', period.value)
        url.searchParams.set('lb_year', String(year.value))
        if (period.value === 'monthly') url.searchParams.set('lb_month', String(month.value))
        else url.searchParams.delete('lb_month')
        window.history.replaceState({}, '', url.toString())
    } catch { /* ignore */ }
}

function copyShareLink() {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    url.searchParams.set('tab', 'leaderboard')
    url.searchParams.set('role', roleTab.value)
    url.searchParams.set('lb_period', period.value)
    url.searchParams.set('lb_year', String(year.value))
    if (period.value === 'monthly') url.searchParams.set('lb_month', String(month.value))
    else url.searchParams.delete('lb_month')
    copyText('lbd-link', url.toString())
}

// Collapsible Podium (persisted)
const savedPodium = typeof localStorage !== 'undefined' ? localStorage.getItem('ns-lb-podium') : null
const podiumOpen = ref(savedPodium !== '0')
function togglePodium() {
    podiumOpen.value = !podiumOpen.value
    try { localStorage.setItem('ns-lb-podium', podiumOpen.value ? '1' : '0') } catch { /* ignore */ }
}

// Temporary min-height lock during tab switch
const bodyWrapRef = ref(null)
const lockedMinHeight = ref(0)

// Hover sync: pill ↔ stacked role bar segment & column header highlight
const hoveredCell = ref(null)
const hoveredColKey = computed(() => hoveredCell.value?.key || null)
// #22 Cross-highlight between podium cards and table rows
const hoveredPersonId = ref(null)
// #23 Instant micro-popover tooltip on podium role-bar segments
const hoveredPodiumSeg = ref(null)

// Drawer state (#14 initialStatus)
const drawerOpen = ref(false)
const drawerPerson = ref(null)
const drawerInitialFilter = ref('all')
const drawerInitialStatus = ref('all')

// #15 Avatar portrait preview modal
const previewPerson = ref(null)

const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const jenisOptions = ['Semua', 'Pidana', 'Perdata', 'Perikanan']

const rawRows = computed(() => result.value?.data || [])
// #3 Hide Perikanan column/metric on PP when every row has 0 in selected period
const hasAnyPerikanan = computed(() => rawRows.value.some(r => Number(r.perikanan || 0) > 0))

const JUDGE_COLS = [
    { key: 'ketua', label: 'Ketua', short: 'K', tone: 'ketua' },
    { key: 'tunggal', label: 'Tunggal', short: 'T', tone: 'tunggal' },
    { key: 'anggota1', label: 'Anggota 1', short: 'A1', tone: 'anggota1' },
    { key: 'anggota2', label: 'Anggota 2', short: 'A2', tone: 'anggota2' }
]
const PP_COLS = computed(() => {
    const base = [
        { key: 'pidana', label: 'Pidana', short: 'Pid', tone: 'pidana' },
        { key: 'perdata', label: 'Perdata', short: 'Pdt', tone: 'perdata' }
    ]
    if (hasAnyPerikanan.value) {
        base.push({ key: 'perikanan', label: 'Perikanan', short: 'Prk', tone: 'perikanan' })
    }
    base.push(includeReplaced.value
        ? { key: 'aktif', label: 'Aktif', short: 'Akt', tone: 'aktif' }
        : { key: 'replaced', label: 'Pengganti', short: 'Pgt', tone: 'replaced', isReplacedCol: true }
    )
    return base
})

const legendItems = computed(() => {
    if (roleTab.value === 'panitera') {
        const items = [
            { key: 'pidana', label: 'Pidana' },
            { key: 'perdata', label: 'Perdata' }
        ]
        if (hasAnyPerikanan.value) items.push({ key: 'perikanan', label: 'Perikanan' })
        return items
    }
    return [
        { key: 'ketua', label: 'Ketua' },
        { key: 'tunggal', label: 'Tunggal' },
        { key: 'anggota1', label: 'Anggota 1' },
        { key: 'anggota2', label: 'Anggota 2' }
    ]
})

const activeCols = computed(() => roleTab.value === 'panitera' ? PP_COLS.value : JUDGE_COLS)
const activeJenisIdx = computed(() => Math.max(0, jenisOptions.indexOf(jenisFilter.value)))
const unknownCount = computed(() => result.value?.coverage?.unknown_roles?.reduce((n, r) => n + r.rows, 0) || 0)

const hasActiveFilters = computed(() =>
    Boolean(searchTerm.value.trim()) ||
    (roleTab.value === 'hakim' && jenisFilter.value !== 'Semua') ||
    includeReplaced.value
)
const activeFilterCount = computed(() => {
    let c = 0
    if (roleTab.value === 'hakim' && jenisFilter.value !== 'Semua') c++
    if (includeReplaced.value) c++
    return c
})

const isRefetching = computed(() => loading.value && Boolean(result.value))
const showInitialSkeleton = computed(() => loading.value && !result.value)

const periodLabel = computed(() => period.value === 'yearly'
    ? `Tahun ${year.value}`
    : `${months[(month.value - 1 + 12) % 12]} ${year.value}`
)

const isCurrentPeriod = computed(() => {
    const today = new Date()
    if (period.value === 'yearly') return Number(year.value) === today.getFullYear()
    return Number(year.value) === today.getFullYear() && Number(month.value) === today.getMonth() + 1
})

const subtitleText = computed(() => {
    const modeNote = includeReplaced.value ? 'Termasuk riwayat pengganti' : 'Penugasan utama'
    return roleTab.value === 'hakim'
        ? `Basis: Tanggal penetapan hakim · ${modeNote}`
        : `Basis: Tanggal penetapan panitera pengganti · ${modeNote}`
})

const numFmt1 = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
function formatDecimalId(val) {
    const n = Number(val)
    if (!Number.isFinite(n)) return '0'
    return Number.isInteger(n) ? String(n) : numFmt1.format(n)
}

function personIdOf(row) {
    return roleTab.value === 'panitera' ? row.panitera_id : row.hakim_id
}
function personNameOf(row) {
    return roleTab.value === 'panitera' ? row.panitera_nama : row.hakim_nama
}
function personPhotoKey(row) {
    return `${roleTab.value === 'panitera' ? 'pp' : 'hakim'}:${personIdOf(row) ?? personNameOf(row)}`
}
function isDrawerActiveRow(row) {
    return drawerOpen.value && drawerPerson.value?.id === personIdOf(row)
}
function markPhotoLoaded(key) {
    if (loadedPhotoIds.value.has(key)) return
    const next = new Set(loadedPhotoIds.value)
    next.add(key)
    loadedPhotoIds.value = next
}
function markPhotoFailed(key) {
    if (failedPhotoIds.value.has(key)) return
    const next = new Set(failedPhotoIds.value)
    next.add(key)
    failedPhotoIds.value = next
}
function personPhotoUrl(row) {
    const key = personPhotoKey(row)
    if (failedPhotoIds.value.has(key)) return null
    return roleTab.value === 'panitera'
        ? resolvePaniteraPhotoUrl(row?.panitera_nama, import.meta.env.BASE_URL)
        : resolveJudgePhotoUrl(row?.hakim_nama, import.meta.env.BASE_URL)
}
function displayPersonParts(rawName, role) {
    return splitPersonNameAndTitles(resolveOfficialFullName(rawName, role))
}
function isRowLeadership(row) {
    return roleTab.value === 'hakim' && isLeadershipJudge(row?.hakim_nama)
}

const maxRoleTotal = computed(() => Math.max(1, ...rawRows.value.map(r => Number(r.total || 0))))
const sumRowTotals = computed(() => rawRows.value.reduce((acc, r) => acc + Number(r.total || 0), 0))
const rankByPersonId = computed(() => {
    const map = new Map()
    rawRows.value.forEach((row, i) => map.set(personIdOf(row), i + 1))
    return map
})

const filteredAndSortedRows = computed(() => {
    const q = searchTerm.value.trim().toLowerCase()
    const list = rawRows.value.filter(row => {
        if (!q) return true
        const official = resolveOfficialFullName(personNameOf(row), roleTab.value)
        return official.toLowerCase().includes(q) || String(personNameOf(row) || '').toLowerCase().includes(q)
    })
    const key = sortKey.value
    const dir = sortDir.value === 'asc' ? 1 : -1
    return [...list].sort((a, b) => {
        if (key === 'name') {
            return dir * String(personNameOf(a)).localeCompare(String(personNameOf(b)), 'id')
        }
        const av = key === 'replaced' ? replacedCountForRow(a) : Number(a[key] ?? 0)
        const bv = key === 'replaced' ? replacedCountForRow(b) : Number(b[key] ?? 0)
        if (av !== bv) return dir * (av - bv)
        const totalDiff = Number(b.total || 0) - Number(a.total || 0)
        if (totalDiff !== 0) return totalDiff
        if (roleTab.value === 'hakim') {
            const kDiff = Number(b.ketua || 0) - Number(a.ketua || 0)
            if (kDiff !== 0) return kDiff
            const tDiff = Number(b.tunggal || 0) - Number(a.tunggal || 0)
            if (tDiff !== 0) return tDiff
            const a1Diff = Number(b.anggota1 || 0) - Number(a.anggota1 || 0)
            if (a1Diff !== 0) return a1Diff
        }
        const actDiff = (progressForRow(b)?.active || 0) - (progressForRow(a)?.active || 0)
        if (actDiff !== 0) return actDiff
        return String(personNameOf(a)).localeCompare(String(personNameOf(b)), 'id')
    })
})

const sortColLabel = computed(() => {
    if (sortKey.value === 'total') return ''
    if (sortKey.value === 'name') return 'Nama'
    const col = activeCols.value.find(c => c.key === sortKey.value)
    return col?.label || sortKey.value
})

const hasPodiumData = computed(() => !searchTerm.value.trim() && rawRows.value.length >= 3)
const podiumOrder = computed(() => {
    if (!hasPodiumData.value) return []
    const [first, second, third] = rawRows.value
    return [
        { rank: 2, row: second },
        { rank: 1, row: first },
        { rank: 3, row: third }
    ]
})

// #2 Tie detection badge & explanatory tooltip for podium cards
function podiumTieInfo(slot) {
    const top3 = rawRows.value.slice(0, 3)
    const currTotal = Number(slot.row?.total || 0)
    const tiedCount = top3.filter(r => Number(r?.total || 0) === currTotal).length
    if (tiedCount < 2) return null
    if (slot.rank === 1) {
        const tieReason = roleTab.value === 'hakim'
            ? 'unggul peran Ketua Majelis / Tunggal'
            : 'unggul perkara berjalan aktif'
        return {
            label: 'Seri',
            title: `Total sama (${currTotal} perkara) · ${tieReason}`
        }
    }
    const leaderTotal = Number(top3[0]?.total || 0)
    return {
        label: 'Seri',
        title: currTotal === leaderTotal
            ? `Total sama dengan #1 (${currTotal} perkara)`
            : `Total sama di posisi 3 besar (${currTotal} perkara)`
    }
}

// #17 Gap label relative to #1 for cards #2 and #3
function podiumGapText(slot) {
    if (slot.rank === 1) return ''
    const leaderTotal = Number(rawRows.value[0]?.total || 0)
    const currTotal = Number(slot.row?.total || 0)
    const gap = leaderTotal - currTotal
    if (gap === 0) return 'sama dgn #1'
    return gap > 0 ? `−${gap} dr #1` : ''
}

const summaryStats = computed(() => {
    const s = result.value?.summary
    if (!s) return null
    const min = s.min_per_person ?? 0
    const totalPeople = s.total_people ?? rawRows.value.length
    const prevUnique = s.prev_total_unique_cases ?? 0
    const currUnique = s.total_unique_cases ?? s.sum_person_cases ?? 0
    const prevPct = prevUnique > 0 ? ((currUnique - prevUnique) / prevUnique) * 100 : null
    return {
        totalCases: currUnique,
        prevUnique,
        prevPctText: prevPct !== null ? `${prevPct >= 0 ? '+' : ''}${formatDecimalId(prevPct)}%` : null,
        totalPeople,
        avg: formatDecimalId(s.avg_per_person ?? 0),
        min,
        max: s.max_per_person ?? 0,
        spreadLabel: s.spread_label || '—',
        spreadRatio: s.spread_ratio !== null && s.spread_ratio !== undefined ? formatDecimalId(s.spread_ratio) : null,
        hasLowVolumeOutlier: min < 5 && totalPeople > 2
    }
})

// #4 Calm info badge for small PP team (<=3) instead of harsh red alarm
function spreadTone(stats) {
    if (!stats) return ''
    if (roleTab.value === 'panitera' && stats.totalPeople <= 3) return 'is-info'
    if (stats.spreadLabel === 'Merata') return 'is-good'
    if (stats.spreadLabel === 'Cukup Merata') return 'is-warn'
    if (stats.spreadLabel === 'Perlu Pemerataan') {
        return stats.hasLowVolumeOutlier ? 'is-soft-warn' : 'is-alert'
    }
    return ''
}
const spreadDisplayLabel = computed(() => {
    const s = summaryStats.value
    if (!s) return '—'
    if (roleTab.value === 'panitera' && s.totalPeople <= 3) return 'Rasio'
    return s.spreadLabel
})
const spreadTooltip = computed(() => {
    const s = summaryStats.value
    if (!s) return ''
    if (roleTab.value === 'panitera' && s.totalPeople <= 3) {
        return `Dengan ${s.totalPeople} PP, perbedaan beban umumnya terkait pembagian tugas struktural.`
    }
    if (s.hasLowVolumeOutlier && s.spreadLabel === 'Perlu Pemerataan') {
        return `Rasio maks/min (${s.spreadRatio}×) dipengaruhi personel dengan < 5 perkara pada periode ini (mis. pimpinan / mutasi).`
    }
    return s.spreadRatio ? `Rasio beban tertinggi dibanding terendah: ${s.spreadRatio}×` : ''
})

// #25 Aggregate Majelis role distribution bar (Hakim tab)
const hakimRoleMix = computed(() => {
    if (roleTab.value !== 'hakim' || !rawRows.value.length) return []
    const totals = { ketua: 0, tunggal: 0, anggota1: 0, anggota2: 0 }
    for (const r of rawRows.value) {
        totals.ketua += Number(r.ketua || 0)
        totals.tunggal += Number(r.tunggal || 0)
        totals.anggota1 += Number(r.anggota1 || 0)
        totals.anggota2 += Number(r.anggota2 || 0)
    }
    const grand = totals.ketua + totals.tunggal + totals.anggota1 + totals.anggota2
    if (!grand) return []
    return [
        { key: 'ketua', label: 'Ketua', value: totals.ketua, pct: Math.round((totals.ketua / grand) * 100) },
        { key: 'tunggal', label: 'Tunggal', value: totals.tunggal, pct: Math.round((totals.tunggal / grand) * 100) },
        { key: 'anggota1', label: 'Anggota 1', value: totals.anggota1, pct: Math.round((totals.anggota1 / grand) * 100) },
        { key: 'anggota2', label: 'Anggota 2', value: totals.anggota2, pct: Math.round((totals.anggota2 / grand) * 100) }
    ].filter(s => s.value > 0)
})

// #5 Table summary totals for PP tab
const ppFooterTotals = computed(() => {
    if (roleTab.value !== 'panitera' || !rawRows.value.length) return null
    const map = {}
    for (const col of PP_COLS.value) {
        map[col.key] = rawRows.value.reduce((acc, r) => acc + metricValueFor(r, col), 0)
    }
    map.total = rawRows.value.reduce((acc, r) => acc + Number(r.total || 0), 0)
    return map
})

const countChipLabel = computed(() => {
    const s = summaryStats.value
    if (!s || !s.totalPeople) return ''
    return `${s.totalPeople} ${roleTab.value === 'hakim' ? 'Hakim' : 'PP'} · ${s.totalCases} Perkara`
})

// #28 Live screen-reader announcement
const ariaAnnouncement = computed(() => {
    if (loading.value) return 'Memuat data leaderboard.'
    const s = summaryStats.value
    if (!s) return ''
    return `Leaderboard ${roleTab.value === 'hakim' ? 'Hakim' : 'Panitera Pengganti'} ${periodLabel.value}: ${s.totalPeople} personel, ${s.totalCases} perkara unik.`
})

// #8 Contribution share %
function sharePercentText(row) {
    if (!sumRowTotals.value) return ''
    const pct = (Number(row.total || 0) / sumRowTotals.value) * 100
    return `${formatDecimalId(pct)}%`
}

// #23 Sparkline polyline points (44x16)
function sparklineData(row) {
    const arr = result.value?.sparklines?.[String(personIdOf(row))]
    if (!Array.isArray(arr) || arr.length < 2) return null
    if (!arr.some(v => v > 0)) return null
    const max = Math.max(1, ...arr)
    const w = 44, h = 14, pad = 2
    const step = (w - pad * 2) / (arr.length - 1)
    const pts = arr.map((v, i) => {
        const x = +(pad + i * step).toFixed(1)
        const y = +(h - pad - (v / max) * (h - pad * 2)).toFixed(1)
        return { x, y, v }
    })
    return {
        points: pts.map(p => `${p.x},${p.y}`).join(' '),
        last: pts[pts.length - 1],
        title: `Tren 6 bln: ${arr.join(' → ')}`
    }
}

function totalCellStyle(total) {
    const pct = Math.min(100, Math.max(6, Math.round((Number(total || 0) / maxRoleTotal.value) * 100)))
    return { '--share-pct': `${pct}%` }
}
function roleFillWidth(total) {
    const pct = Math.round((Number(total || 0) / maxRoleTotal.value) * 100)
    return `${Math.min(100, Math.max(12, pct))}%`
}
function deltaForRow(row) {
    const prevMap = result.value?.previous_totals
    if (!prevMap) return null
    const idKey = String(personIdOf(row))
    if (!(idKey in prevMap)) return null
    const prev = Number(prevMap[idKey] || 0)
    const curr = Number(row.total || 0)
    return { diff: curr - prev, prev, label: result.value?.previous_period?.label || 'vs lalu' }
}
function progressForRow(row) {
    return result.value?.case_progress?.[String(personIdOf(row))] || null
}
function replacedCountForRow(row) {
    return Number(result.value?.replaced_only_counts?.[String(personIdOf(row))] || 0)
}
function metricValueFor(row, col) {
    return col.isReplacedCol ? replacedCountForRow(row) : Number(row[col.key] || 0)
}

function stackedSegments(row) {
    if (roleTab.value === 'panitera') {
        const sum = Math.max(1, Number(row.pidana || 0) + Number(row.perdata || 0) + Number(row.perikanan || 0) + Number(row.lainnya || 0))
        return [
            { key: 'pidana', label: 'Pidana', value: row.pidana || 0, pct: ((row.pidana || 0) / sum) * 100 },
            { key: 'perdata', label: 'Perdata', value: row.perdata || 0, pct: ((row.perdata || 0) / sum) * 100 },
            { key: 'perikanan', label: 'Perikanan', value: row.perikanan || 0, pct: ((row.perikanan || 0) / sum) * 100 },
            { key: 'lainnya', label: 'Lainnya', value: row.lainnya || 0, pct: ((row.lainnya || 0) / sum) * 100 }
        ].filter(s => s.value > 0)
    }
    const sum = Math.max(1, Number(row.ketua || 0) + Number(row.tunggal || 0) + Number(row.anggota1 || 0) + Number(row.anggota2 || 0))
    return [
        { key: 'ketua', label: 'Ketua', value: row.ketua || 0, pct: ((row.ketua || 0) / sum) * 100 },
        { key: 'tunggal', label: 'Tunggal', value: row.tunggal || 0, pct: ((row.tunggal || 0) / sum) * 100 },
        { key: 'anggota1', label: 'Anggota 1', value: row.anggota1 || 0, pct: ((row.anggota1 || 0) / sum) * 100 },
        { key: 'anggota2', label: 'Anggota 2', value: row.anggota2 || 0, pct: ((row.anggota2 || 0) / sum) * 100 }
    ].filter(s => s.value > 0)
}
function stackedSummaryTitle(row) {
    return `${stackedSegments(row).map(s => `${s.label}: ${s.value}`).join(' · ')}${sumRowTotals.value ? ` (${sharePercentText(row)} porsi)` : ''}`
}

function setHoverCell(row, key) { hoveredCell.value = { id: personIdOf(row), key } }
function clearHoverCell() { hoveredCell.value = null }
function setHoverPodiumSeg(row, seg) {
    const pid = personIdOf(row)
    hoveredPodiumSeg.value = {
        personId: pid,
        key: seg.key,
        label: seg.label,
        value: seg.value,
        pct: Math.round(seg.pct)
    }
    setHoverCell(row, seg.key)
}
function clearHoverPodiumSeg() {
    hoveredPodiumSeg.value = null
    clearHoverCell()
}
function segStateClass(row, segKey) {
    const h = hoveredCell.value
    if (!h || h.id !== personIdOf(row) || h.key === 'aktif') return ''
    return h.key === segKey ? 'is-highlight' : 'is-dim'
}

function toggleSort(key) {
    if (sortKey.value === key) sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc'
    else { sortKey.value = key; sortDir.value = key === 'name' ? 'asc' : 'desc' }
}
function resetSort() { sortKey.value = 'total'; sortDir.value = 'desc' }

function stepPeriod(delta) {
    periodDir.value = delta < 0 ? 'prev' : 'next'
    if (period.value === 'yearly') {
        year.value = Math.min(9998, Math.max(1000, Number(year.value) + delta))
        return
    }
    let nextMonth = Number(month.value) + delta
    let nextYear = Number(year.value)
    if (nextMonth < 1) { nextMonth = 12; nextYear-- }
    if (nextMonth > 12) { nextMonth = 1; nextYear++ }
    year.value = nextYear
    month.value = nextMonth
}
function jumpToCurrentPeriod() {
    periodDir.value = 'next'
    const today = new Date()
    year.value = today.getFullYear()
    month.value = today.getMonth() + 1
}
function resetFilters() {
    searchTerm.value = ''
    jenisFilter.value = 'Semua'
    includeReplaced.value = false
}

function openDrawer(row, filterKey = 'all', statusKey = 'all') {
    drawerPerson.value = { id: personIdOf(row), nama: personNameOf(row) }
    drawerInitialFilter.value = filterKey
    drawerInitialStatus.value = statusKey
    drawerOpen.value = true
}

function handleJumpPerson({ mode, id, nama }) {
    if (!id || !nama) return
    if (mode !== roleTab.value) {
        roleTab.value = mode
    }
    drawerPerson.value = { id, nama }
    drawerInitialFilter.value = 'all'
    drawerInitialStatus.value = 'all'
    drawerOpen.value = true
}

function openPortraitPreview(row) {
    previewPerson.value = {
        id: personIdOf(row),
        nama: personNameOf(row),
        official: resolveOfficialFullName(personNameOf(row), roleTab.value),
        photoUrl: personPhotoUrl(row),
        initials: getPersonInitials(personNameOf(row)),
        leadership: isRowLeadership(row),
        row
    }
}

function handleOpenCase(payload) {
    drawerOpen.value = false
    emit('open-case', payload)
}

function copySummary() {
    const list = filteredAndSortedRows.value
    if (!list.length) return
    const title = `Leaderboard ${roleTab.value === 'panitera' ? 'Panitera Pengganti' : 'Hakim'} — ${periodLabel.value}`
    const filterInfo = [
        roleTab.value === 'hakim' && jenisFilter.value !== 'Semua' ? jenisFilter.value : '',
        includeReplaced.value ? 'Termasuk Pengganti' : 'Penugasan Utama'
    ].filter(Boolean).join(' · ')
    const lines = list.map((row, i) => {
        const name = resolveOfficialFullName(personNameOf(row), roleTab.value)
        const rep = replacedCountForRow(row)
        if (roleTab.value === 'panitera') {
            return `${i + 1}. ${name}: ${row.total} perkara (Pid ${row.pidana} · Pdt ${row.perdata}${hasAnyPerikanan.value ? ` · Prk ${row.perikanan}` : ''}${rep ? ` · Pgt +${rep}` : ''})`
        }
        return `${i + 1}. ${name}: ${row.total} perkara (K ${row.ketua} · T ${row.tunggal} · A1 ${row.anggota1} · A2 ${row.anggota2}${rep ? ` · Pgt +${rep}` : ''})`
    })
    const meta = summaryStats.value
        ? `\nRingkasan: ${summaryStats.value.totalCases} perkara unik · Rata-rata ${summaryStats.value.avg}/orang (${summaryStats.value.spreadLabel})`
        : ''
    copyText('lbd-summary', `${title}${filterInfo ? ` (${filterInfo})` : ''}\n${lines.join('\n')}${meta}`)
}

// #13 Keyboard ArrowLeft/ArrowRight period navigation
function onGlobalKeydown(event) {
    if (previewPerson.value && event.key === 'Escape') {
        event.stopPropagation()
        previewPerson.value = null
        return
    }
    if (drawerOpen.value || previewPerson.value) return
    const tag = event.target?.tagName
    if (tag && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) return
    if (event.key === 'ArrowLeft') { event.preventDefault(); stepPeriod(-1) }
    else if (event.key === 'ArrowRight') { event.preventDefault(); stepPeriod(1) }
}

onMounted(() => {
    if (typeof window !== 'undefined') {
        compactMq = window.matchMedia('(max-width: 640px)')
        isCompactViewport.value = compactMq.matches
        compactMq.addEventListener?.('change', onCompactMq)
        window.addEventListener('keydown', onGlobalKeydown)
    }
})
onBeforeUnmount(() => {
    compactMq?.removeEventListener?.('change', onCompactMq)
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onGlobalKeydown)
})

let request = 0
async function load() {
    const current = ++request
    loading.value = true
    error.value = ''
    syncUrlQuery()
    try {
        const filters = { period: period.value, year: year.value }
        if (period.value === 'monthly') filters.month = month.value
        if (roleTab.value === 'hakim' && jenisFilter.value !== 'Semua') filters.jenis = jenisFilter.value
        if (!includeReplaced.value) filters.active_only = '1'
        const fetcher = roleTab.value === 'panitera' ? getPaniteraLeaderboard : getJudgeLeaderboard
        const response = await fetcher(filters)
        if (current === request) result.value = response
    } catch (e) {
        if (current === request) error.value = e.message
    } finally {
        if (current === request) {
            loading.value = false
            lockedMinHeight.value = 0
            setTimeout(() => { periodDir.value = '' }, 260)
        }
    }
}

function selectRoleTab(nextRole) {
    if (nextRole === roleTab.value) return
    if (bodyWrapRef.value) lockedMinHeight.value = Math.round(bodyWrapRef.value.getBoundingClientRect().height)
    lbDir.value = nextRole === 'hakim' ? 'back' : 'forward'
    roleTab.value = nextRole
    sortKey.value = 'total'
    sortDir.value = 'desc'
    searchTerm.value = ''
    result.value = null
    drawerOpen.value = false
}

watch([roleTab, period, year, month, jenisFilter, includeReplaced, () => props.refreshKey], load, { immediate: true })
</script>

<template>
    <section class="judge-card" aria-labelledby="judge-leaderboard-title" :aria-busy="loading">
        <div class="judge-top-loader" :class="{ 'is-active': isRefetching }" aria-hidden="true" />
        <!-- #28 Live screen-reader announcement region -->
        <div class="judge-caption-sr" aria-live="polite">{{ ariaAnnouncement }}</div>

        <header class="judge-header">
            <div class="judge-title-block">
                <div class="judge-title-row">
                    <h2 id="judge-leaderboard-title" class="judge-title-heading">Leaderboard</h2>
                    <div class="judge-role-tabs" role="tablist" aria-label="Pilih kategori leaderboard">
                        <span class="judge-role-pill" :class="{ 'is-right': roleTab === 'panitera' }" aria-hidden="true" />
                        <button type="button" role="tab" class="judge-role-tab" :class="{ 'is-active': roleTab === 'hakim' }" :aria-selected="roleTab === 'hakim'" @click="selectRoleTab('hakim')">
                            Hakim
                        </button>
                        <button type="button" role="tab" class="judge-role-tab" :class="{ 'is-active': roleTab === 'panitera' }" :aria-selected="roleTab === 'panitera'" @click="selectRoleTab('panitera')">
                            Panitera Pengganti
                        </button>
                    </div>
                    <span v-if="countChipLabel" class="judge-count-chip">{{ countChipLabel }}</span>
                </div>
                <p>{{ subtitleText }}</p>
            </div>

            <div class="judge-controls">
                <div class="judge-period-group">
                    <label class="judge-period-label">
                        <span class="judge-caption-sr">Periode</span>
                        <select v-model="period">
                            <option value="monthly">Bulanan</option>
                            <option value="yearly">Tahunan</option>
                        </select>
                    </label>
                    <div class="judge-stepper" role="group" aria-label="Navigasi cepat periode">
                        <button type="button" class="judge-step-btn" title="Periode sebelumnya (←)" @click="stepPeriod(-1)">‹</button>
                        <label v-if="period === 'monthly'" class="judge-step-select">
                            <span class="judge-caption-sr">Bulan</span>
                            <select v-model.number="month">
                                <option v-for="(name, i) in months" :key="name" :value="i + 1">
                                    {{ isCompactViewport ? shortMonths[i] : name }}
                                </option>
                            </select>
                        </label>
                        <label class="judge-step-year">
                            <span class="judge-caption-sr">Tahun</span>
                            <input v-model.number.lazy="year" type="number" min="1000" max="9998" step="1" />
                        </label>
                        <button type="button" class="judge-step-btn" title="Periode berikutnya (→)" @click="stepPeriod(1)">›</button>
                    </div>
                    <button v-if="!isCurrentPeriod" type="button" class="judge-quick-btn" @click="jumpToCurrentPeriod">
                        {{ period === 'yearly' ? 'Tahun Ini' : `${shortMonths[now.getMonth()]} Ini` }}
                    </button>
                </div>
                <button type="button" class="judge-refresh-icon-btn" :disabled="loading" aria-label="Muat ulang leaderboard" title="Muat ulang" @click="load">
                    <Icon name="refresh" :size="15" class="judge-reload-icon" :class="{ 'is-spinning': loading }" />
                </button>
            </div>
        </header>

        <div class="judge-filter-bar" :class="{ 'is-mobile-open': mobileFiltersOpen }">
            <div class="judge-search-row">
                <div class="judge-search-wrap">
                    <Icon name="search" :size="14" class="judge-search-icon" />
                    <input
                        v-model="searchTerm"
                        type="search"
                        class="judge-search-input"
                        :placeholder="roleTab === 'hakim' ? 'Cari nama hakim...' : 'Cari nama panitera pengganti...'"
                    />
                </div>
                <button type="button" class="judge-mobile-filter-btn" :class="{ 'is-open': mobileFiltersOpen || activeFilterCount > 0 }" :aria-expanded="mobileFiltersOpen" @click="mobileFiltersOpen = !mobileFiltersOpen">
                    <Icon name="filter" :size="13" />
                    <span>Filter</span>
                    <span v-if="activeFilterCount > 0" class="judge-mobile-filter-count">{{ activeFilterCount }}</span>
                </button>
            </div>

            <div class="judge-secondary-filters">
                <div v-if="roleTab === 'hakim'" class="judge-jenis-pills" role="group" aria-label="Filter jenis perkara" :style="{ '--active-idx': activeJenisIdx }">
                    <span class="judge-jenis-glider" aria-hidden="true" />
                    <button v-for="opt in jenisOptions" :key="opt" type="button" class="judge-chip-btn" :class="{ 'is-active': jenisFilter === opt }" @click="jenisFilter = opt">
                        {{ opt }}
                    </button>
                </div>

                <label class="judge-toggle-pill" :class="{ 'is-active': includeReplaced }" title="Sertakan riwayat penugasan pengganti / yang sudah diganti">
                    <input v-model="includeReplaced" type="checkbox" />
                    <span>Sertakan pengganti</span>
                </label>

                <!-- #21 Active sort chip -->
                <button v-if="sortColLabel" type="button" class="judge-sort-chip" title="Kembalikan urutan default (Total unik)" @click="resetSort">
                    <span>Urut: {{ sortColLabel }} {{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                    <Icon name="close" :size="11" />
                </button>

                <button v-if="hasActiveFilters" type="button" class="judge-reset-btn" @click="resetFilters">
                    <Icon name="close" :size="12" />
                    <span>Reset</span>
                </button>

                <div class="judge-bar-actions">
                    <!-- #11 Share deep link -->
                    <button type="button" class="judge-copy-btn" :class="{ 'is-copied': copiedKey === 'lbd-link' }" title="Salin tautan periode ini" @click="copyShareLink">
                        <Icon :name="copiedKey === 'lbd-link' ? 'check' : 'arrowRight'" :size="13" />
                        <span>{{ copiedKey === 'lbd-link' ? 'Tersalin' : 'Tautan' }}</span>
                    </button>
                    <button type="button" class="judge-copy-btn" :class="{ 'is-copied': copiedKey === 'lbd-summary' }" :disabled="!filteredAndSortedRows.length" @click="copySummary">
                        <Icon :name="copiedKey === 'lbd-summary' ? 'check' : 'copy'" :size="14" />
                        <span>{{ copiedKey === 'lbd-summary' ? 'Tersalin' : 'Salin Ringkasan' }}</span>
                    </button>
                </div>
            </div>
        </div>

        <div ref="bodyWrapRef" class="judge-body-lock" :style="lockedMinHeight ? { minHeight: `${lockedMinHeight}px` } : null">
            <Transition :name="lbDir === 'back' ? 'judge-wipe-back' : 'judge-wipe'" mode="out-in">
                <div v-if="showInitialSkeleton" key="lb-loading" role="status" class="judge-skeleton-list" aria-label="Memuat leaderboard">
                    <div v-for="n in 5" :key="n" class="judge-skel-row">
                        <span class="ns-shimmer judge-skel-rank" />
                        <span class="ns-shimmer judge-skel-avatar" />
                        <span class="ns-shimmer judge-skel-name" />
                        <span class="ns-shimmer judge-skel-metric" />
                    </div>
                </div>
                <div v-else-if="error && !result" key="lb-error" role="alert" class="judge-state-msg is-error">
                    <span>Gagal memuat leaderboard: {{ error }}</span>
                    <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="load">Coba lagi</button>
                </div>
                <div v-else-if="result" :key="`lb-${roleTab}`" class="judge-body" :class="[{ 'is-refetching': isRefetching }, periodDir ? `is-step-${periodDir}` : '']">
                    <div v-if="!result.coverage?.synced_at" role="status" class="judge-state-msg">
                        Belum ada cache penugasan {{ roleTab === 'hakim' ? 'hakim' : 'panitera pengganti' }}. Jalankan sinkron SIPP penuh.
                    </div>
                    <div v-else-if="!rawRows.length" role="status" class="judge-state-msg">
                        Belum ada penugasan {{ roleTab === 'hakim' ? 'hakim' : 'panitera pengganti' }} yang dapat dihitung pada periode ini.
                    </div>
                    <template v-else>
                        <!-- KPI Strip (#24 period-over-period delta under Perkara Unik) -->
                        <div v-if="summaryStats" class="judge-kpi-strip" aria-label="Ringkasan beban perkara">
                            <div class="judge-kpi-item is-tone-cyan" style="--kpi-idx: 0">
                                <span class="judge-kpi-label"><Icon name="scale" :size="11" /> Perkara Unik</span>
                                <div class="judge-kpi-inline">
                                    <strong class="judge-kpi-value"><AnimatedNumber :value="summaryStats.totalCases" /></strong>
                                    <span v-if="summaryStats.prevUnique > 0" class="judge-kpi-sub">
                                        vs {{ summaryStats.prevUnique }} · {{ summaryStats.prevPctText }}
                                    </span>
                                </div>
                            </div>
                            <div class="judge-kpi-item is-tone-blue" style="--kpi-idx: 1">
                                <span class="judge-kpi-label"><Icon name="user" :size="11" /> Rata-rata / Orang</span>
                                <Transition name="lb-num-fade" mode="out-in">
                                    <strong :key="`${periodLabel}-${summaryStats.avg}`" class="judge-kpi-value is-decimal">{{ summaryStats.avg }}</strong>
                                </Transition>
                            </div>
                            <div class="judge-kpi-item is-tone-violet" style="--kpi-idx: 2">
                                <span class="judge-kpi-label"><Icon name="activity" :size="11" /> Rentang Beban</span>
                                <Transition name="lb-num-fade" mode="out-in">
                                    <strong :key="`${periodLabel}-${summaryStats.min}-${summaryStats.max}`" class="judge-kpi-value">{{ summaryStats.min }}–{{ summaryStats.max }}</strong>
                                </Transition>
                            </div>
                            <div class="judge-kpi-item is-tone-status" style="--kpi-idx: 3">
                                <span class="judge-kpi-label"><Icon name="chartBar" :size="11" /> Pemerataan</span>
                                <span class="judge-spread-pill" :class="spreadTone(summaryStats)" :title="spreadTooltip">
                                    <span>{{ spreadDisplayLabel }}</span>
                                    <strong v-if="summaryStats.spreadRatio" class="judge-spread-ratio">{{ summaryStats.spreadRatio }}×</strong>
                                </span>
                            </div>
                        </div>

                        <!-- #25 Aggregate Majelis Distribution Strip (Hakim only) -->
                        <div v-if="hakimRoleMix.length" class="judge-agg-strip" aria-label="Distribusi peran majelis">
                            <div class="judge-agg-bar" aria-hidden="true">
                                <span v-for="seg in hakimRoleMix" :key="seg.key" class="judge-role-seg" :class="`is-${seg.key}`" :style="{ width: `${seg.pct}%` }" :title="`${seg.label}: ${seg.value} (${seg.pct}%)`" />
                            </div>
                            <div class="judge-agg-labels">
                                <span v-for="seg in hakimRoleMix" :key="seg.key" class="judge-agg-item">
                                    <span class="judge-legend-dot" :class="`is-${seg.key}`" aria-hidden="true" />
                                    <span>{{ seg.label }} <strong>{{ seg.pct }}%</strong></span>
                                </span>
                            </div>
                        </div>

                        <!-- #25 Smooth collapsible Top-3 Podium -->
                        <div
                            v-if="hasPodiumData"
                            class="judge-podium-collapse"
                            :class="{ 'is-collapsed': !podiumOpen }"
                            :aria-hidden="!podiumOpen"
                            :inert="!podiumOpen"
                        >
                            <div class="judge-podium-collapse-inner">
                                <div class="judge-podium" aria-label="Tiga besar penugasan">
                                    <article
                                        v-for="slot in podiumOrder"
                                        :key="`${roleTab}-${period}-${year}-${month}-${personIdOf(slot.row)}`"
                                        class="judge-podium-card"
                                        :class="[`is-rank-${slot.rank}`, { 'is-cross-hot': hoveredPersonId === personIdOf(slot.row) }]"
                                        :style="{ '--podium-delay': slot.rank === 2 ? '40ms' : slot.rank === 1 ? '100ms' : '155ms' }"
                                        @mouseenter="hoveredPersonId = personIdOf(slot.row)"
                                        @mouseleave="hoveredPersonId = null; clearHoverPodiumSeg()"
                                    >
                                        <!-- #6 Balanced 3-part header: Avatar | Identity + Badges | Compact Total Stat Pill -->
                                        <div class="judge-podium-head">
                                            <button type="button" class="judge-avatar-btn" :title="`Pratinjau foto ${resolveOfficialFullName(personNameOf(slot.row), roleTab)}`" @click="openPortraitPreview(slot.row)">
                                                <span class="judge-avatar is-podium-avatar" :class="`is-top-${slot.rank}`">
                                                    <span class="judge-avatar-initials" aria-hidden="true">{{ getPersonInitials(personNameOf(slot.row)) }}</span>
                                                    <img
                                                        v-if="personPhotoUrl(slot.row)"
                                                        :src="personPhotoUrl(slot.row)"
                                                        :alt="`Foto ${formatPersonName(personNameOf(slot.row))}`"
                                                        :class="{ 'is-loaded': loadedPhotoIds.has(personPhotoKey(slot.row)) }"
                                                        loading="lazy"
                                                        decoding="async"
                                                        @load="markPhotoLoaded(personPhotoKey(slot.row))"
                                                        @error="markPhotoFailed(personPhotoKey(slot.row))"
                                                    />
                                                </span>
                                            </button>
                                            <div class="judge-podium-identity">
                                                <div class="judge-podium-badges">
                                                    <span class="judge-rank is-podium-rank" :class="`is-top-${slot.rank}`">
                                                        <svg viewBox="0 0 16 16" width="10" height="10" class="judge-rank-crest" aria-hidden="true">
                                                            <polygon points="8,1 14,6 8,15 2,6" fill="currentColor" opacity="0.92" />
                                                        </svg>
                                                        <span>{{ slot.rank }}</span>
                                                    </span>
                                                    <span v-if="podiumTieInfo(slot)" class="judge-tie-chip" :title="podiumTieInfo(slot).title">{{ podiumTieInfo(slot).label }}</span>
                                                    <span v-if="isRowLeadership(slot.row)" class="judge-lead-badge is-compact">Pimpinan</span>
                                                    <span v-if="podiumGapText(slot)" class="judge-podium-gap">{{ podiumGapText(slot) }}</span>
                                                </div>
                                                <button type="button" class="judge-podium-name" :title="resolveOfficialFullName(personNameOf(slot.row), roleTab)" @click="openDrawer(slot.row, 'all')">
                                                    <span class="judge-person-main">{{ displayPersonParts(personNameOf(slot.row), roleTab).main }}</span><span v-if="displayPersonParts(personNameOf(slot.row), roleTab).titles" class="judge-person-titles">, {{ displayPersonParts(personNameOf(slot.row), roleTab).titles }}</span>
                                                    <span class="judge-hover-arrow" aria-hidden="true">→</span>
                                                </button>
                                            </div>
                                            <button type="button" class="judge-podium-total" :class="`is-rank-${slot.rank}`" :title="`Lihat semua ${slot.row.total} perkara`" @click="openDrawer(slot.row, 'all')">
                                                <strong class="judge-pt-num"><AnimatedNumber :value="slot.row.total" /></strong>
                                                <span class="judge-pt-unit">perkara</span>
                                            </button>
                                        </div>

                                        <!-- #3 Status running/minutasi + #4 Pengganti chip on Hakim podium -->
                                        <div v-if="progressForRow(slot.row)?.linked || (roleTab === 'hakim' && !includeReplaced && replacedCountForRow(slot.row) > 0)" class="judge-podium-meta">
                                            <span v-if="progressForRow(slot.row)?.linked" class="judge-progress-text is-podium">
                                                <button v-if="progressForRow(slot.row).active > 0" type="button" class="judge-inline-link" @click.stop="openDrawer(slot.row, 'all', 'active')">
                                                    {{ progressForRow(slot.row).active }} berjalan
                                                </button>
                                                <span v-else>0 berjalan</span>
                                                ·
                                                <button v-if="progressForRow(slot.row).finalized > 0" type="button" class="judge-inline-link" @click.stop="openDrawer(slot.row, 'all', 'finalized')">
                                                    {{ progressForRow(slot.row).finalized }} minutasi
                                                </button>
                                                <span v-else>0 minutasi</span>
                                            </span>
                                            <button
                                                v-if="roleTab === 'hakim' && !includeReplaced && replacedCountForRow(slot.row) > 0"
                                                type="button"
                                                class="judge-replaced-chip is-podium"
                                                :title="`Lihat ${replacedCountForRow(slot.row)} perkara pengganti / diganti`"
                                                @click.stop="openDrawer(slot.row, 'replaced')"
                                            >
                                                +{{ replacedCountForRow(slot.row) }} pengganti
                                            </button>
                                        </div>

                                        <!-- #14 Segmented role bar + #23 instant micro-popover tooltip -->
                                        <div class="judge-podium-bar-wrap">
                                            <div v-if="hoveredPodiumSeg?.personId === personIdOf(slot.row)" class="judge-seg-popover" role="tooltip">
                                                <span class="judge-legend-dot" :class="`is-${hoveredPodiumSeg.key}`" aria-hidden="true" />
                                                <span>{{ hoveredPodiumSeg.label }}</span>
                                                <strong>{{ hoveredPodiumSeg.value }}</strong>
                                                <span class="judge-seg-pop-pct">({{ hoveredPodiumSeg.pct }}%)</span>
                                            </div>
                                            <div class="judge-role-bar is-podium" :aria-label="stackedSummaryTitle(slot.row)">
                                                <div class="judge-role-fill is-full">
                                                    <span
                                                        v-for="seg in stackedSegments(slot.row)"
                                                        :key="seg.key"
                                                        class="judge-role-seg"
                                                        :class="[`is-${seg.key}`, segStateClass(slot.row, seg.key)]"
                                                        :style="{ width: `${seg.pct}%` }"
                                                        @mouseenter="setHoverPodiumSeg(slot.row, seg)"
                                                        @mouseleave="clearHoverPodiumSeg"
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        <!-- #15, #16, #18, #19 Metric cells with role dot, legible 0 & interactive hover -->
                                        <div class="judge-podium-metrics" :style="{ '--m-cols': activeCols.length }">
                                            <button
                                                v-for="col in activeCols"
                                                :key="col.key"
                                                type="button"
                                                class="judge-podium-metric"
                                                :class="[`is-${col.tone}`, { 'is-zero': !(metricValueFor(slot.row, col) > 0), 'is-seg-hot': hoveredPodiumSeg?.personId === personIdOf(slot.row) && hoveredPodiumSeg?.key === col.key }]"
                                                :disabled="!(metricValueFor(slot.row, col) > 0)"
                                                :title="col.isReplacedCol ? `Pernah jadi pengganti di ${metricValueFor(slot.row, col)} perkara` : `${col.label}: ${metricValueFor(slot.row, col)} perkara`"
                                                @mouseenter="!col.isReplacedCol && metricValueFor(slot.row, col) > 0 && setHoverCell(slot.row, col.key)"
                                                @mouseleave="clearHoverCell"
                                                @click="openDrawer(slot.row, col.key)"
                                            >
                                                <span class="judge-pm-label">
                                                    <span class="judge-pm-dot" :class="`is-${col.tone}`" aria-hidden="true" />
                                                    <span>{{ col.short }}</span>
                                                </span>
                                                <strong class="judge-pm-value">{{ metricValueFor(slot.row, col) > 0 ? (col.isReplacedCol ? `+${metricValueFor(slot.row, col)}` : metricValueFor(slot.row, col)) : '0' }}</strong>
                                            </button>
                                        </div>
                                    </article>
                                </div>
                            </div>
                        </div>

                        <div v-if="!filteredAndSortedRows.length" role="status" class="judge-state-msg">
                            <span>Tidak ada nama yang cocok dengan pencarian "{{ searchTerm }}".</span>
                            <button type="button" class="judge-reset-btn" @click="resetFilters">
                                <Icon name="close" :size="12" />
                                <span>Reset filter</span>
                            </button>
                        </div>

                        <template v-else>
                            <!-- #10 Compact legend row -->
                            <div class="judge-legend-bar" aria-label="Legenda warna bar peran">
                                <div class="judge-legend-items">
                                    <span v-for="item in legendItems" :key="item.key" class="judge-legend-item">
                                        <span class="judge-legend-dot" :class="`is-${item.key}`" aria-hidden="true" />
                                        <span>{{ item.label }}</span>
                                    </span>
                                </div>
                                <div class="judge-legend-right">
                                    <span class="judge-legend-hint">Klik angka atau nama untuk rincian perkara</span>
                                    <button v-if="hasPodiumData" type="button" class="judge-podium-toggle" :aria-expanded="podiumOpen" @click="togglePodium">
                                        <span>Podium</span>
                                        <span class="judge-toggle-caret" :class="{ 'is-collapsed': !podiumOpen }" aria-hidden="true">▾</span>
                                    </button>
                                </div>
                            </div>

                            <div class="judge-table-scroll">
                                <table v-if="roleTab === 'hakim'">
                                    <caption class="judge-caption-sr">Urut total perkara unik terbanyak per hakim.</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col" class="judge-sticky-col">
                                                <button type="button" class="judge-sort-btn" :class="{ 'is-active': sortKey === 'name' }" @click="toggleSort('name')">
                                                    Hakim <span v-if="sortKey === 'name'">{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                                                </button>
                                            </th>
                                            <th v-for="col in JUDGE_COLS" :key="col.key" scope="col" :class="{ 'is-col-hot': hoveredColKey === col.key || sortKey === col.key }">
                                                <button type="button" class="judge-sort-btn is-right" :class="{ 'is-active': sortKey === col.key }" @click="toggleSort(col.key)">
                                                    {{ col.label }} <span v-if="sortKey === col.key">{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                                                </button>
                                            </th>
                                            <th scope="col" :class="{ 'is-col-hot': sortKey === 'total' }">
                                                <button type="button" class="judge-sort-btn is-right" :class="{ 'is-active': sortKey === 'total' }" @click="toggleSort('total')">
                                                    Total unik <span v-if="sortKey === 'total'">{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                                                </button>
                                            </th>
                                        </tr>
                                    </thead>
                                    <TransitionGroup name="judge-list" tag="tbody">
                                        <tr
                                            v-for="(judge, idx) in filteredAndSortedRows"
                                            :key="judge.hakim_id"
                                            class="judge-row"
                                            :class="{ 'is-drawer-active': isDrawerActiveRow(judge), 'is-cross-hot': hoveredPersonId === judge.hakim_id }"
                                            :style="{ '--row-idx': Math.min(idx, 5) }"
                                            @mouseenter="hoveredPersonId = judge.hakim_id"
                                            @mouseleave="hoveredPersonId = null"
                                        >
                                            <th scope="row" class="judge-sticky-col">
                                                <span class="judge-rank" :class="(rankByPersonId.get(judge.hakim_id) || idx + 1) <= 3 ? `is-top-${rankByPersonId.get(judge.hakim_id) || idx + 1}` : 'is-plain'">
                                                    <svg v-if="(rankByPersonId.get(judge.hakim_id) || idx + 1) <= 3" viewBox="0 0 16 16" width="11" height="11" class="judge-rank-crest" aria-hidden="true">
                                                        <polygon points="8,1 14,6 8,15 2,6" fill="currentColor" opacity="0.92" />
                                                    </svg>
                                                    <span>{{ rankByPersonId.get(judge.hakim_id) || idx + 1 }}</span>
                                                </span>
                                                <button type="button" class="judge-avatar-btn" :title="`Pratinjau foto ${resolveOfficialFullName(judge.hakim_nama, 'hakim')}`" @click="openPortraitPreview(judge)">
                                                    <span class="judge-avatar" :class="(rankByPersonId.get(judge.hakim_id) || idx + 1) <= 3 ? `is-top-${rankByPersonId.get(judge.hakim_id) || idx + 1}` : ''">
                                                        <span class="judge-avatar-initials" aria-hidden="true">{{ getPersonInitials(judge.hakim_nama) }}</span>
                                                        <img v-if="personPhotoUrl(judge)" :src="personPhotoUrl(judge)" :alt="`Foto ${formatPersonName(judge.hakim_nama)}`" :class="{ 'is-loaded': loadedPhotoIds.has(personPhotoKey(judge)) }" loading="lazy" decoding="async" @load="markPhotoLoaded(personPhotoKey(judge))" @error="markPhotoFailed(personPhotoKey(judge))" />
                                                    </span>
                                                </button>
                                                <div class="judge-person-col">
                                                    <button type="button" class="judge-person-btn" :title="`Lihat semua perkara ${resolveOfficialFullName(judge.hakim_nama, 'hakim')}`" @click="openDrawer(judge, 'all')">
                                                        <span class="judge-person-main">{{ displayPersonParts(judge.hakim_nama, 'hakim').main }}</span><span v-if="displayPersonParts(judge.hakim_nama, 'hakim').titles" class="judge-person-titles">, {{ displayPersonParts(judge.hakim_nama, 'hakim').titles }}</span>
                                                        <span v-if="isRowLeadership(judge)" class="judge-lead-badge">Pimpinan</span>
                                                        <span class="judge-hover-arrow" aria-hidden="true">→</span>
                                                    </button>
                                                    <div class="judge-person-sub">
                                                        <div class="judge-role-bar" :title="stackedSummaryTitle(judge)" aria-hidden="true">
                                                            <div class="judge-role-fill" :style="{ width: roleFillWidth(judge.total) }">
                                                                <span v-for="seg in stackedSegments(judge)" :key="seg.key" class="judge-role-seg" :class="[`is-${seg.key}`, segStateClass(judge, seg.key)]" :style="{ width: `${seg.pct}%` }" />
                                                            </div>
                                                        </div>
                                                        <!-- #14 Clickable berjalan & minutasi links -->
                                                        <span v-if="progressForRow(judge)?.linked" class="judge-progress-text">
                                                            <button v-if="progressForRow(judge).active > 0" type="button" class="judge-inline-link" @click.stop="openDrawer(judge, 'all', 'active')">
                                                                {{ progressForRow(judge).active }} berjalan
                                                            </button>
                                                            <span v-else>0 berjalan</span>
                                                            ·
                                                            <button v-if="progressForRow(judge).finalized > 0" type="button" class="judge-inline-link" @click.stop="openDrawer(judge, 'all', 'finalized')">
                                                                {{ progressForRow(judge).finalized }} minutasi
                                                            </button>
                                                            <span v-else>0 minutasi</span>
                                                        </span>
                                                        <button v-if="!includeReplaced && replacedCountForRow(judge) > 0" type="button" class="judge-replaced-chip" :title="`Lihat ${replacedCountForRow(judge)} perkara pengganti / diganti`" @click.stop="openDrawer(judge, 'replaced')">
                                                            +{{ replacedCountForRow(judge) }} pengganti
                                                        </button>
                                                    </div>
                                                </div>
                                            </th>
                                            <td v-for="col in JUDGE_COLS" :key="col.key" :data-label="col.label">
                                                <button v-if="judge[col.key] > 0" type="button" class="judge-num-pill" :class="`is-${col.tone}`" :title="`Lihat ${judge[col.key]} perkara sebagai ${col.label}`" @mouseenter="setHoverCell(judge, col.key)" @mouseleave="clearHoverCell" @click="openDrawer(judge, col.key)">
                                                    {{ judge[col.key] }}
                                                </button>
                                                <span v-else class="judge-num-zero" aria-label="0">–</span>
                                            </td>
                                            <td data-label="Total" class="judge-total-cell" :style="totalCellStyle(judge.total)">
                                                <span class="judge-share-bg" aria-hidden="true" />
                                                <div class="judge-total-wrap">
                                                    <!-- #23 Mini 6-month sparkline -->
                                                    <svg v-if="sparklineData(judge)" class="judge-sparkline" width="44" height="16" viewBox="0 0 44 14" :title="sparklineData(judge).title" aria-hidden="true">
                                                        <polyline fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" :points="sparklineData(judge).points" />
                                                        <circle :cx="sparklineData(judge).last.x" :cy="sparklineData(judge).last.y" r="1.9" fill="currentColor" />
                                                    </svg>
                                                    <span v-if="deltaForRow(judge)" class="judge-delta-pill" :class="{ 'is-up': deltaForRow(judge).diff > 0, 'is-down': deltaForRow(judge).diff < 0 }" :title="`Sebelumnya: ${deltaForRow(judge).prev} (${deltaForRow(judge).label})`">
                                                        {{ deltaForRow(judge).diff > 0 ? `▲ +${deltaForRow(judge).diff}` : deltaForRow(judge).diff < 0 ? `▼ ${deltaForRow(judge).diff}` : '=' }}
                                                    </span>
                                                    <button type="button" class="judge-total-btn" :title="`Lihat semua ${judge.total} perkara unik`" @click="openDrawer(judge, 'all')">
                                                        <strong class="judge-total"><AnimatedNumber :value="judge.total" /></strong>
                                                        <span class="judge-total-arrow" aria-hidden="true">→</span>
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    </TransitionGroup>
                                </table>
                                <table v-else>
                                    <caption class="judge-caption-sr">Urut total perkara unik terbanyak per panitera pengganti.</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col" class="judge-sticky-col">
                                                <button type="button" class="judge-sort-btn" :class="{ 'is-active': sortKey === 'name' }" @click="toggleSort('name')">
                                                    Panitera Pengganti <span v-if="sortKey === 'name'">{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                                                </button>
                                            </th>
                                            <th v-for="col in PP_COLS" :key="col.key" scope="col" :class="{ 'is-col-hot': hoveredColKey === col.key || sortKey === col.key }">
                                                <button type="button" class="judge-sort-btn is-right" :class="{ 'is-active': sortKey === col.key }" @click="toggleSort(col.key)">
                                                    {{ col.label }} <span v-if="sortKey === col.key">{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                                                </button>
                                            </th>
                                            <th scope="col" :class="{ 'is-col-hot': sortKey === 'total' }">
                                                <button type="button" class="judge-sort-btn is-right" :class="{ 'is-active': sortKey === 'total' }" @click="toggleSort('total')">
                                                    Total unik <span v-if="sortKey === 'total'">{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                                                </button>
                                            </th>
                                        </tr>
                                    </thead>
                                    <TransitionGroup name="judge-list" tag="tbody">
                                        <tr
                                            v-for="(clerk, idx) in filteredAndSortedRows"
                                            :key="clerk.panitera_id"
                                            class="judge-row"
                                            :class="{ 'is-drawer-active': isDrawerActiveRow(clerk), 'is-cross-hot': hoveredPersonId === clerk.panitera_id }"
                                            :style="{ '--row-idx': Math.min(idx, 5) }"
                                            @mouseenter="hoveredPersonId = clerk.panitera_id"
                                            @mouseleave="hoveredPersonId = null"
                                        >
                                            <th scope="row" class="judge-sticky-col">
                                                <span class="judge-rank" :class="(rankByPersonId.get(clerk.panitera_id) || idx + 1) <= 3 ? `is-top-${rankByPersonId.get(clerk.panitera_id) || idx + 1}` : 'is-plain'">
                                                    <svg v-if="(rankByPersonId.get(clerk.panitera_id) || idx + 1) <= 3" viewBox="0 0 16 16" width="11" height="11" class="judge-rank-crest" aria-hidden="true">
                                                        <polygon points="8,1 14,6 8,15 2,6" fill="currentColor" opacity="0.92" />
                                                    </svg>
                                                    <span>{{ rankByPersonId.get(clerk.panitera_id) || idx + 1 }}</span>
                                                </span>
                                                <button type="button" class="judge-avatar-btn" :title="`Pratinjau foto ${resolveOfficialFullName(clerk.panitera_nama, 'panitera')}`" @click="openPortraitPreview(clerk)">
                                                    <span class="judge-avatar" :class="(rankByPersonId.get(clerk.panitera_id) || idx + 1) <= 3 ? `is-top-${rankByPersonId.get(clerk.panitera_id) || idx + 1}` : ''">
                                                        <span class="judge-avatar-initials" aria-hidden="true">{{ getPersonInitials(clerk.panitera_nama) }}</span>
                                                        <img v-if="personPhotoUrl(clerk)" :src="personPhotoUrl(clerk)" :alt="`Foto ${formatPersonName(clerk.panitera_nama)}`" :class="{ 'is-loaded': loadedPhotoIds.has(personPhotoKey(clerk)) }" loading="lazy" decoding="async" @load="markPhotoLoaded(personPhotoKey(clerk))" @error="markPhotoFailed(personPhotoKey(clerk))" />
                                                    </span>
                                                </button>
                                                <div class="judge-person-col">
                                                    <button type="button" class="judge-person-btn" :title="`Lihat semua perkara ${resolveOfficialFullName(clerk.panitera_nama, 'panitera')}`" @click="openDrawer(clerk, 'all')">
                                                        <span class="judge-person-main">{{ displayPersonParts(clerk.panitera_nama, 'panitera').main }}</span><span v-if="displayPersonParts(clerk.panitera_nama, 'panitera').titles" class="judge-person-titles">, {{ displayPersonParts(clerk.panitera_nama, 'panitera').titles }}</span>
                                                        <span class="judge-hover-arrow" aria-hidden="true">→</span>
                                                    </button>
                                                    <div class="judge-person-sub">
                                                        <div class="judge-role-bar" :title="stackedSummaryTitle(clerk)" aria-hidden="true">
                                                            <div class="judge-role-fill" :style="{ width: roleFillWidth(clerk.total) }">
                                                                <span v-for="seg in stackedSegments(clerk)" :key="seg.key" class="judge-role-seg" :class="[`is-${seg.key}`, segStateClass(clerk, seg.key)]" :style="{ width: `${seg.pct}%` }" />
                                                            </div>
                                                        </div>
                                                        <span v-if="progressForRow(clerk)?.linked" class="judge-progress-text">
                                                            <button v-if="progressForRow(clerk).active > 0" type="button" class="judge-inline-link" @click.stop="openDrawer(clerk, 'all', 'active')">
                                                                {{ progressForRow(clerk).active }} berjalan
                                                            </button>
                                                            <span v-else>0 berjalan</span>
                                                            ·
                                                            <button v-if="progressForRow(clerk).finalized > 0" type="button" class="judge-inline-link" @click.stop="openDrawer(clerk, 'all', 'finalized')">
                                                                {{ progressForRow(clerk).finalized }} minutasi
                                                            </button>
                                                            <span v-else>0 minutasi</span>
                                                            <!-- #8 Contribution share % on PP -->
                                                            <span v-if="sharePercentText(clerk)" class="judge-share-pct">· {{ sharePercentText(clerk) }}</span>
                                                        </span>
                                                    </div>
                                                </div>
                                            </th>
                                            <td v-for="col in PP_COLS" :key="col.key" :data-label="col.label">
                                                <button v-if="metricValueFor(clerk, col) > 0" type="button" class="judge-num-pill" :class="`is-${col.tone}`" :title="col.isReplacedCol ? `Lihat ${metricValueFor(clerk, col)} perkara pengganti / diganti` : `Lihat ${metricValueFor(clerk, col)} perkara kategori ${col.label}`" @mouseenter="!col.isReplacedCol && setHoverCell(clerk, col.key)" @mouseleave="clearHoverCell" @click="openDrawer(clerk, col.key)">
                                                    {{ col.isReplacedCol ? `+${metricValueFor(clerk, col)}` : metricValueFor(clerk, col) }}
                                                </button>
                                                <span v-else class="judge-num-zero" aria-label="0">–</span>
                                            </td>
                                            <td data-label="Total" class="judge-total-cell" :style="totalCellStyle(clerk.total)">
                                                <span class="judge-share-bg" aria-hidden="true" />
                                                <div class="judge-total-wrap">
                                                    <svg v-if="sparklineData(clerk)" class="judge-sparkline" width="44" height="16" viewBox="0 0 44 14" :title="sparklineData(clerk).title" aria-hidden="true">
                                                        <polyline fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" :points="sparklineData(clerk).points" />
                                                        <circle :cx="sparklineData(clerk).last.x" :cy="sparklineData(clerk).last.y" r="1.9" fill="currentColor" />
                                                    </svg>
                                                    <span v-if="deltaForRow(clerk)" class="judge-delta-pill" :class="{ 'is-up': deltaForRow(clerk).diff > 0, 'is-down': deltaForRow(clerk).diff < 0 }" :title="`Sebelumnya: ${deltaForRow(clerk).prev} (${deltaForRow(clerk).label})`">
                                                        {{ deltaForRow(clerk).diff > 0 ? `▲ +${deltaForRow(clerk).diff}` : deltaForRow(clerk).diff < 0 ? `▼ ${deltaForRow(clerk).diff}` : '=' }}
                                                    </span>
                                                    <button type="button" class="judge-total-btn" :title="`Lihat semua ${clerk.total} perkara unik`" @click="openDrawer(clerk, 'all')">
                                                        <strong class="judge-total"><AnimatedNumber :value="clerk.total" /></strong>
                                                        <span class="judge-total-arrow" aria-hidden="true">→</span>
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    </TransitionGroup>
                                    <!-- #5 Summary footer row verifying exact PP total -->
                                    <tfoot v-if="ppFooterTotals && !searchTerm.trim()">
                                        <tr class="judge-tfoot-row">
                                            <th scope="row" class="judge-sticky-col">
                                                <span class="judge-tfoot-label">
                                                    Total {{ includeReplaced ? 'Penunjukan' : 'Penugasan Utama' }}
                                                </span>
                                            </th>
                                            <td v-for="col in PP_COLS" :key="col.key">
                                                <span class="judge-tfoot-num">{{ col.isReplacedCol && ppFooterTotals[col.key] > 0 ? `+${ppFooterTotals[col.key]}` : ppFooterTotals[col.key] }}</span>
                                            </td>
                                            <td>
                                                <strong class="judge-tfoot-total">{{ ppFooterTotals.total }}</strong>
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </template>
                    </template>

                    <div class="judge-notes">
                        <details class="judge-notes-details">
                            <summary class="judge-notes-summary">
                                <span v-if="result.coverage?.synced_at" class="judge-cache-line">
                                    Cache {{ new Date(result.coverage.synced_at).toLocaleString('id-ID') }} · {{ result.coverage.counted_rows }}/{{ result.coverage.period_rows }} baris
                                </span>
                                <span class="judge-method-pill">Metode &amp; Cache</span>
                            </summary>
                            <div class="judge-notes-body">
                                <p v-if="roleTab === 'hakim'">Semua tahapan PN (termasuk tahapan 17) disertakan<span v-if="result.coverage?.includes_inactive">, termasuk riwayat penugasan tidak aktif/diganti</span>. Perkara yang sama dihitung sekali per peran dan sekali pada total tiap hakim; bukan penilaian kinerja.</p>
                                <p v-else>Semua tahapan PN disertakan<span v-if="result.coverage?.includes_inactive">, termasuk riwayat penunjukan tidak aktif/diganti</span>. Perkara yang sama dihitung sekali pada masing-masing kategori serta sekali pada total tiap panitera pengganti; bukan penilaian kinerja.</p>
                                <p v-if="roleTab === 'hakim' && (unknownCount || result.coverage?.missing_judge_rows || result.coverage?.missing_date_rows)" role="status">Dikecualikan: {{ unknownCount }} baris peran/urutan belum dikenali, {{ result.coverage.missing_judge_rows }} baris tanpa identitas hakim, {{ result.coverage.missing_date_rows }} baris tanpa tanggal.</p>
                                <p v-else-if="roleTab === 'panitera' && (result.coverage?.missing_clerk_rows || result.coverage?.missing_date_rows)" role="status">Dikecualikan: {{ result.coverage.missing_clerk_rows }} baris tanpa identitas panitera pengganti, {{ result.coverage.missing_date_rows }} baris tanpa tanggal.</p>
                                <details v-if="roleTab === 'hakim' && unknownCount"><summary>Rincian peran belum dikenali</summary><ul><li v-for="(role, i) in result.coverage.unknown_roles" :key="i">ID {{ role.jabatan_hakim_id }} · {{ role.jabatan_hakim_nama || '(tanpa nama)' }} · urutan {{ role.urutan }}: {{ role.rows }} baris</li></ul></details>
                            </div>
                        </details>
                    </div>
                </div>
            </Transition>
        </div>

        <LeaderboardCasesDrawer
            :open="drawerOpen"
            :mode="roleTab"
            :person="drawerPerson"
            :initial-filter="drawerInitialFilter"
            :initial-status="drawerInitialStatus"
            :period="{ period, year, month }"
            :period-label="periodLabel"
            :jenis-filter="jenisFilter"
            :active-only="!includeReplaced"
            @close="drawerOpen = false"
            @open-case="handleOpenCase"
            @jump-person="handleJumpPerson"
        />

        <!-- #15 Portrait Preview & Quick Summary Modal -->
        <Teleport to="body">
            <Transition name="lb-modal-fade">
                <div v-if="previewPerson" class="lb-portrait-backdrop" role="dialog" aria-modal="true" :aria-label="`Profil ${previewPerson.official}`" @click.self="previewPerson = null">
                    <div class="lb-portrait-card">
                        <button type="button" class="lb-portrait-close" aria-label="Tutup pratinjau" @click="previewPerson = null">
                            <Icon name="close" :size="16" />
                        </button>
                        <div class="lb-portrait-img-wrap">
                            <img v-if="previewPerson.photoUrl" :src="previewPerson.photoUrl" :alt="previewPerson.official" />
                            <span v-else class="lb-portrait-initials">{{ previewPerson.initials }}</span>
                        </div>
                        <div class="lb-portrait-info">
                            <p class="lb-portrait-role">
                                {{ roleTab === 'panitera' ? 'Panitera Pengganti' : 'Hakim' }}
                                <span v-if="previewPerson.leadership" class="judge-lead-badge">Pimpinan</span>
                            </p>
                            <h3 class="lb-portrait-name">{{ previewPerson.official }}</h3>
                            <p class="lb-portrait-meta">
                                {{ periodLabel }} · <strong>{{ previewPerson.row.total }} perkara unik</strong>
                            </p>
                            <button type="button" class="lb-portrait-cta" @click="openDrawer(previewPerson.row, 'all'); previewPerson = null">
                                <span>Lihat semua perkara</span>
                                <Icon name="arrowRight" :size="14" />
                            </button>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>
    </section>
</template>

<style scoped>
.judge-card {
    position: relative; overflow: hidden; margin-bottom: 20px; padding: 20px;
    border: 1px solid var(--border); border-radius: var(--radius-card, 14px);
    background: var(--bg-2, var(--surface));
    box-shadow: var(--card-shadow, 0 8px 24px -16px rgba(2, 12, 32, 0.2));
    color: var(--text);
    animation: ns-p3-card-in 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
[data-mode="dark"] .judge-card {
    border-color: color-mix(in srgb, var(--border) 72%, transparent);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 14px 36px -22px rgba(0, 0, 0, 0.55);
}

.judge-top-loader { position: absolute; top: 0; left: 0; right: 0; height: 2px; overflow: hidden; opacity: 0; pointer-events: none; z-index: 4; transition: opacity 160ms ease; }
.judge-top-loader::after { content: ''; position: absolute; inset: 0 auto 0 0; width: 38%; background: linear-gradient(90deg, transparent, var(--p3-cyan, #38bdf8), transparent); transform: translateX(-120%); }
.judge-top-loader.is-active { opacity: 1; }
.judge-top-loader.is-active::after { animation: lb-scan-x 950ms cubic-bezier(0.4, 0, 0.2, 1) infinite; }
@keyframes lb-scan-x { 0% { transform: translateX(-120%); } 100% { transform: translateX(360%); } }
.judge-body-lock { transition: min-height 180ms ease; }
.judge-body { transition: opacity 180ms ease; }
.judge-body.is-refetching { opacity: 0.56; pointer-events: none; }

.judge-body.is-step-prev .judge-kpi-strip, .judge-body.is-step-prev .judge-podium { animation: lb-step-prev 220ms cubic-bezier(0.16, 1, 0.3, 1); }
.judge-body.is-step-next .judge-kpi-strip, .judge-body.is-step-next .judge-podium { animation: lb-step-next 220ms cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes lb-step-prev { from { opacity: 0.6; transform: translateX(-8px); } to { opacity: 1; transform: translateX(0); } }
@keyframes lb-step-next { from { opacity: 0.6; transform: translateX(8px); } to { opacity: 1; transform: translateX(0); } }

.judge-header {
    display: flex; flex-wrap: wrap; gap: 14px 16px;
    justify-content: space-between; align-items: center;
    padding-bottom: 12px; border-bottom: 1px solid var(--border-soft, var(--border));
}
.judge-title-block { position: relative; padding-left: 14px; }
.judge-title-block::before { content: ''; position: absolute; left: 0; top: 2px; bottom: 2px; width: 3px; border-radius: 2px; background: var(--p3-cyan, var(--accent)); }
.judge-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; margin-bottom: 2px; }
h2.judge-title-heading { font-family: var(--font-display); font-size: 1.4rem; font-weight: 700; margin: 0; color: var(--text); }

/* #30 WCAG AA contrast for count chip */
.judge-count-chip {
    font-size: 0.74rem; font-weight: 600; color: var(--text-2);
    padding: 2px 9px; border-radius: 999px;
    background: color-mix(in srgb, var(--surface-2) 85%, transparent);
    border: 1px solid var(--border-soft, var(--border)); white-space: nowrap;
}

.judge-role-tabs {
    position: relative; display: inline-grid; grid-template-columns: 1fr 1fr;
    align-items: center; padding: 3px; border-radius: var(--radius-control, 8px);
    background: var(--surface-2); border: 1px solid var(--border-soft, var(--border)); gap: 3px;
}
.judge-role-pill {
    position: absolute; top: 3px; bottom: 3px; left: 3px;
    width: calc(50% - 4.5px); border-radius: 6px;
    background: var(--p3-slash-grad, var(--accent)); box-shadow: 0 2px 8px -2px var(--accent-glow);
    pointer-events: none; z-index: 0; transition: transform 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.judge-role-pill.is-right { transform: translateX(calc(100% + 3px)); }
.judge-role-tab {
    position: relative; z-index: 1; min-height: 0; height: 28px; padding: 0 12px;
    border: 0; border-radius: 6px; background: transparent; color: var(--text-2);
    font-family: var(--font-display); font-size: 0.82rem; font-weight: 600;
    white-space: nowrap; cursor: pointer; transition: color 150ms ease;
}
.judge-role-tab:hover:not(.is-active) { color: var(--text); }
.judge-role-tab.is-active { color: #fff; }

p { margin: 4px 0 0; line-height: 1.45; }
.judge-header p, .judge-notes, caption { font-size: 0.8rem; color: var(--text-2); }

.judge-controls { display: flex; flex-wrap: nowrap; gap: 8px; align-items: center; }
.judge-period-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 7px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 0.74rem; font-weight: 600; color: var(--text-2); }
select, input:not([type="checkbox"]), .judge-quick-btn, .judge-refresh-icon-btn {
    height: 36px; line-height: 1.25; font: inherit; font-size: 0.84rem; color: var(--text);
    background: var(--control-bg, var(--surface-2));
    border: 1px solid var(--border-soft, var(--border));
    box-shadow: var(--control-shadow, none);
    padding: 0 10px; border-radius: var(--radius-control, 8px);
    transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease, transform 110ms ease;
}
select:hover, input:not([type="checkbox"]):hover, .judge-quick-btn:hover, .judge-refresh-icon-btn:hover:not(:disabled) { border-color: var(--p3-cyan, var(--accent)); }
.judge-stepper {
    display: inline-flex; align-items: center; height: 36px;
    border-radius: var(--radius-control, 8px); border: 1px solid var(--border-soft, var(--border));
    background: var(--control-bg, var(--surface-2)); overflow: hidden; transition: border-color 150ms ease;
}
.judge-stepper:hover, .judge-stepper:focus-within { border-color: var(--p3-cyan, var(--accent)); }
.judge-step-btn {
    width: 30px; height: 100%; border: 0; border-radius: 0; background: transparent; color: var(--text-2);
    font-size: 1.12rem; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
    transition: background-color 140ms ease, color 140ms ease, transform 100ms ease;
}
.judge-step-btn:hover { background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 12%, transparent); color: var(--p3-text-accent, var(--accent)); }
.judge-step-btn:active { transform: scale(0.92); }
.judge-step-select, .judge-step-year { gap: 0; height: 100%; display: inline-flex; align-items: center; }
.judge-step-select select, .judge-step-year input {
    height: 100%; border: 0; border-radius: 0;
    border-left: 1px solid var(--border-soft, var(--border)); border-right: 1px solid var(--border-soft, var(--border));
    box-shadow: none; background: transparent;
}
.judge-step-year input { width: 70px; text-align: center; padding: 0 6px; font-family: var(--font-mono); font-weight: 600; }
.judge-step-select + .judge-step-year input { border-left: 0; }
.judge-quick-btn { cursor: pointer; font-weight: 600; font-size: 0.78rem; color: var(--p3-text-accent, var(--accent)); padding: 0 11px; }
.judge-refresh-icon-btn { width: 36px; padding: 0; flex: none; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: var(--text-2); }
.judge-refresh-icon-btn:hover:not(:disabled) { color: var(--p3-text-accent, var(--accent)); }
.judge-refresh-icon-btn:active:not(:disabled) { transform: scale(0.94); }
.judge-refresh-icon-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.judge-reload-icon.is-spinning { animation: lb-spin 700ms linear infinite; }
@keyframes lb-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

.judge-card button:focus-visible, .judge-card select:focus-visible, .judge-card input:focus-visible, .judge-card summary:focus-visible { outline: 2px solid var(--p3-cyan, #38bdf8); outline-offset: 2px; }
.judge-stepper button:focus-visible, .judge-stepper select:focus-visible, .judge-stepper input:focus-visible { outline-offset: -2px; }

.judge-filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 10px 0; border-bottom: 1px solid var(--border-soft, var(--border)); }
.judge-search-row { display: flex; align-items: center; gap: 8px; flex: 1 1 200px; max-width: 280px; min-width: 160px; }
.judge-search-wrap { position: relative; flex: 1; min-width: 0; }
.judge-search-icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-3); pointer-events: none; }
input[type="search"].judge-search-input {
    width: 100%; height: 34px; padding: 0 10px 0 32px; font-size: 0.82rem; border-radius: var(--radius-control, 8px);
    border-color: var(--border-soft, var(--border)); background: color-mix(in srgb, var(--surface-2) 72%, transparent);
}
.judge-mobile-filter-btn {
    display: none; align-items: center; gap: 5px; height: 34px; padding: 0 11px; border-radius: var(--radius-control, 8px);
    border: 1px solid var(--border-soft, var(--border)); background: var(--control-bg, var(--surface-2));
    color: var(--text-2); font-size: 0.78rem; font-weight: 600; cursor: pointer; flex: none;
}
.judge-mobile-filter-btn.is-open { border-color: var(--p3-cyan, var(--accent)); color: var(--p3-text-accent, var(--accent)); background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent); }
.judge-mobile-filter-count { display: inline-flex; align-items: center; justify-content: center; min-width: 17px; height: 17px; padding: 0 5px; border-radius: 999px; background: var(--p3-slash-grad, var(--accent)); color: #fff; font-family: var(--font-mono); font-size: 0.66rem; font-weight: 700; }

.judge-secondary-filters { display: flex; flex: 1 1 auto; flex-wrap: wrap; align-items: center; gap: 8px; }
.judge-bar-actions { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.judge-jenis-pills {
    position: relative; display: inline-grid; grid-template-columns: repeat(4, minmax(62px, 1fr));
    padding: 3px; border-radius: var(--radius-control, 8px);
    background: color-mix(in srgb, var(--surface-2) 80%, transparent); border: 1px solid var(--border-soft, var(--border)); gap: 0;
}
.judge-jenis-glider {
    position: absolute; top: 3px; bottom: 3px; left: 3px; width: calc((100% - 6px) / 4); border-radius: 6px;
    background: var(--bg-2, var(--surface)); box-shadow: 0 1px 4px rgba(2, 10, 26, 0.14);
    transform: translateX(calc(var(--active-idx, 0) * 100%)); transition: transform 210ms cubic-bezier(0.16, 1, 0.3, 1);
    pointer-events: none; z-index: 0;
}
[data-mode="dark"] .judge-jenis-glider { background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 16%, var(--bg-2, var(--surface))); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08); }
.judge-chip-btn { position: relative; z-index: 1; height: 26px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--text-2); font-size: 0.78rem; font-weight: 600; cursor: pointer; white-space: nowrap; transition: color 140ms ease; }
.judge-chip-btn:hover:not(.is-active) { color: var(--text); }
.judge-chip-btn.is-active { color: var(--p3-text-accent, var(--accent)); }

.judge-toggle-pill {
    display: inline-flex; flex-direction: row; align-items: center; gap: 6px; height: 34px; padding: 0 11px;
    border-radius: var(--radius-control, 8px); border: 1px solid var(--border-soft, var(--border));
    background: color-mix(in srgb, var(--surface-2) 72%, transparent); color: var(--text-2);
    font-size: 0.78rem; font-weight: 600; cursor: pointer; user-select: none;
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
}
.judge-toggle-pill input { width: 15px; height: 15px; margin: 0; padding: 0; border: 0; box-shadow: none; background: transparent; accent-color: var(--p3-cyan, var(--accent)); }
.judge-toggle-pill.is-active { border-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 55%, var(--border)); background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent); color: var(--p3-text-accent, var(--accent)); }

.judge-sort-chip {
    display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 9px;
    border-radius: 999px; border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 38%, transparent);
    background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent);
    color: var(--p3-text-accent, var(--accent)); font-size: 0.72rem; font-weight: 700; cursor: pointer;
}
.judge-reset-btn {
    display: inline-flex; align-items: center; gap: 4px; height: 32px; padding: 0 10px; border-radius: var(--radius-control, 8px);
    border: 1px dashed color-mix(in srgb, var(--danger, #ef4444) 45%, var(--border));
    background: color-mix(in srgb, var(--danger, #ef4444) 6%, transparent); color: var(--danger, #dc2626);
    font-size: 0.76rem; font-weight: 600; cursor: pointer;
}
.judge-reset-btn:hover { background: color-mix(in srgb, var(--danger, #ef4444) 12%, transparent); }
.judge-copy-btn {
    display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 11px; border-radius: var(--radius-control, 8px);
    border: 1px solid var(--border-soft, var(--border)); background: transparent; color: var(--text-2);
    font-size: 0.77rem; font-weight: 600; cursor: pointer; white-space: nowrap;
    transition: border-color 140ms ease, color 140ms ease, background-color 140ms ease, transform 110ms ease;
}
.judge-copy-btn:active:not(:disabled) { transform: scale(0.96); }
.judge-copy-btn:hover:not(:disabled) { border-color: var(--p3-cyan, var(--accent)); color: var(--p3-text-accent, var(--accent)); background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 6%, transparent); }
.judge-copy-btn.is-copied { border-color: color-mix(in srgb, #16a34a 55%, var(--border)); background: color-mix(in srgb, #16a34a 10%, transparent); color: #16a34a; }
[data-mode="dark"] .judge-copy-btn.is-copied { color: #4ade80; }
.judge-copy-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* KPI Strip */
.judge-kpi-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
.judge-kpi-item {
    position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 3px;
    padding: 9px 12px 9px 14px; border-radius: 10px;
    border: 1px solid var(--border-soft, var(--border)); background: var(--surface-2);
    animation: lb-kpi-in 240ms cubic-bezier(0.16, 1, 0.3, 1) both; animation-delay: calc(var(--kpi-idx, 0) * 40ms);
}
[data-mode="dark"] .judge-kpi-item { background: color-mix(in srgb, var(--surface-2) 72%, transparent); border-color: color-mix(in srgb, var(--border) 68%, transparent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); }
.judge-kpi-item::before { content: ''; position: absolute; left: 0; top: 8px; bottom: 8px; width: 3px; border-radius: 0 2px 2px 0; background: var(--p3-cyan, #38bdf8); }
.judge-kpi-item.is-tone-blue::before { background: #2563eb; }
.judge-kpi-item.is-tone-violet::before { background: #7c3aed; }
.judge-kpi-item.is-tone-status::before { background: #f59e0b; }
@keyframes lb-kpi-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
.lb-num-fade-enter-active, .lb-num-fade-leave-active { transition: opacity 120ms ease, transform 120ms cubic-bezier(0.16, 1, 0.3, 1); }
.lb-num-fade-enter-from { opacity: 0; transform: translateY(3px); }
.lb-num-fade-leave-to { opacity: 0; transform: translateY(-3px); }
.judge-kpi-label { display: inline-flex; align-items: center; gap: 5px; font-size: 0.68rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-2); opacity: 0.82; }
.judge-kpi-inline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 8px; }
.judge-kpi-sub { font-size: 0.7rem; font-weight: 600; color: var(--text-2); opacity: 0.85; }
.judge-kpi-value { font-family: var(--font-mono); font-size: 1.14rem; font-weight: 700; color: var(--text); }
.judge-kpi-value.is-decimal { font-family: var(--font-display); font-variant-numeric: lining-nums proportional-nums; letter-spacing: -0.01em; }
.judge-spread-pill {
    display: inline-flex; flex-wrap: nowrap; align-items: center; align-self: flex-start;
    gap: 6px; padding: 3px 9px; border-radius: 999px;
    font-size: 0.74rem; font-weight: 700; line-height: 1.25;
    background: var(--bg-2, var(--surface)); border: 1px solid var(--border-soft, var(--border)); color: var(--text-2); white-space: nowrap;
}
.judge-spread-ratio { font-family: var(--font-display); font-variant-numeric: lining-nums proportional-nums; font-size: 0.73rem; }
.judge-spread-pill.is-good { color: #15803d; border-color: color-mix(in srgb, #16a34a 35%, transparent); background: color-mix(in srgb, #16a34a 10%, transparent); }
.judge-spread-pill.is-info { color: var(--p3-text-accent, var(--accent)); border-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 38%, transparent); background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent); }
.judge-spread-pill.is-warn, .judge-spread-pill.is-soft-warn { color: #b45309; border-color: color-mix(in srgb, #f59e0b 38%, transparent); background: color-mix(in srgb, #f59e0b 10%, transparent); }
.judge-spread-pill.is-alert { color: #b91c1c; border-color: color-mix(in srgb, #dc2626 35%, transparent); background: color-mix(in srgb, #dc2626 10%, transparent); }
[data-mode="dark"] .judge-spread-pill.is-good { color: #4ade80; }
[data-mode="dark"] .judge-spread-pill.is-warn, [data-mode="dark"] .judge-spread-pill.is-soft-warn { color: #fcd34d; }
[data-mode="dark"] .judge-spread-pill.is-alert { color: #fca5a5; }

/* #25 Aggregate Majelis Distribution bar */
.judge-agg-strip {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px;
    margin-top: 9px; padding: 7px 12px; border-radius: 8px;
    background: color-mix(in srgb, var(--surface-2) 55%, transparent);
    border: 1px solid var(--border-soft, var(--border));
}
.judge-agg-bar { flex: 1 1 180px; height: 5px; border-radius: 999px; overflow: hidden; display: flex; background: var(--border-soft, var(--border)); }
.judge-agg-labels { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 0.71rem; color: var(--text-2); }
.judge-agg-item { display: inline-flex; align-items: center; gap: 5px; }
.judge-agg-item strong { color: var(--text); font-family: var(--font-mono); font-size: 0.7rem; }

/* #25 Smooth collapsible podium wrapper */
.judge-podium-collapse {
    display: grid; grid-template-rows: 1fr; opacity: 1; margin-top: 10px;
    transition: grid-template-rows 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease, margin-top 220ms cubic-bezier(0.16, 1, 0.3, 1);
}
.judge-podium-collapse.is-collapsed { grid-template-rows: 0fr; opacity: 0; margin-top: 0; pointer-events: none; }
.judge-podium-collapse-inner { overflow: hidden; padding: 4px 2px 2px; margin: -2px -2px 0; }

/* Podium (#5 baseline-aligned, #6 balanced header, #8/#24 clean surface + 1x sheen) */
.judge-podium { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: end; }
.judge-podium-card {
    position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 8px; padding: 13px 14px 10px;
    border-radius: var(--radius-subcard, 12px); border: 1px solid var(--border-soft, var(--border));
    background: var(--bg-2, var(--surface)); box-shadow: 0 4px 16px -12px rgba(2, 12, 32, 0.2);
    animation: lb-podium-in 280ms cubic-bezier(0.16, 1, 0.3, 1) both; animation-delay: var(--podium-delay, 0ms);
    transition: border-color 150ms ease, background-color 150ms ease, box-shadow 180ms ease;
}
[data-mode="dark"] .judge-podium-card { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 8px 22px -14px rgba(0, 0, 0, 0.55); }
.judge-podium-card::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 2px; opacity: 0.92; pointer-events: none; }
@keyframes lb-podium-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
@keyframes lb-card-sheen { from { transform: translateX(-140%) skewX(-22deg); } to { transform: translateX(340%) skewX(-22deg); } }

.judge-podium-card.is-rank-1 {
    padding-top: 19px; border-color: color-mix(in srgb, #f59e0b 48%, var(--border));
    background: linear-gradient(180deg, color-mix(in srgb, #f59e0b 8%, transparent) 0%, var(--bg-2, var(--surface)) 65%);
    box-shadow: 0 10px 24px -16px color-mix(in srgb, #f59e0b 36%, rgba(2, 12, 32, 0.22));
}
[data-mode="dark"] .judge-podium-card.is-rank-1 {
    border-color: color-mix(in srgb, #f59e0b 42%, transparent);
    background: linear-gradient(180deg, color-mix(in srgb, #f59e0b 11%, transparent) 0%, var(--bg-2, var(--surface)) 72%);
    box-shadow: inset 0 1px 0 rgba(253, 224, 71, 0.16), 0 14px 30px -18px rgba(245, 158, 11, 0.26);
}
.judge-podium-card.is-rank-1::before { height: 3px; background: linear-gradient(90deg, transparent, #d97706, #fde047, #f59e0b, transparent); }
/* #24 Single-shot metallic sheen on #1 mount & hover */
.judge-podium-card.is-rank-1::after {
    content: ''; position: absolute; inset: 0 auto 0 -40%; width: 34%; pointer-events: none;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.3), transparent);
    transform: translateX(-140%) skewX(-22deg);
    animation: lb-card-sheen 650ms 260ms cubic-bezier(0.16, 1, 0.3, 1) 1 both;
}
[data-mode="dark"] .judge-podium-card.is-rank-1::after { background: linear-gradient(90deg, transparent, rgba(253, 224, 71, 0.14), transparent); }
.judge-podium-card.is-rank-2 { border-color: color-mix(in srgb, #94a3b8 44%, var(--border)); background: linear-gradient(180deg, color-mix(in srgb, #94a3b8 7%, transparent) 0%, var(--bg-2, var(--surface)) 65%); }
.judge-podium-card.is-rank-2::before { background: linear-gradient(90deg, transparent, #94a3b8, transparent); }
/* #13 Muted bronze on #3 so #1 gold stands out */
.judge-podium-card.is-rank-3 { border-color: color-mix(in srgb, #9a3412 24%, var(--border)); background: linear-gradient(180deg, color-mix(in srgb, #9a3412 4%, transparent) 0%, var(--bg-2, var(--surface)) 65%); }
.judge-podium-card.is-rank-3::before { background: linear-gradient(90deg, transparent, color-mix(in srgb, #b45309 62%, transparent), transparent); }

.judge-podium-card:hover, .judge-podium-card.is-cross-hot {
    border-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 55%, var(--border));
    box-shadow: 0 10px 24px -16px color-mix(in srgb, var(--p3-cyan, #38bdf8) 38%, rgba(2, 12, 32, 0.25));
}
.judge-podium-card:hover .judge-avatar { transform: scale(1.04); }

/* #6 Balanced 3-part header */
.judge-podium-head { position: relative; z-index: 1; display: flex; align-items: center; gap: 10px; min-width: 0; }
.judge-avatar.is-podium-avatar { width: 42px; height: 42px; }
.judge-podium-card.is-rank-1 .judge-avatar.is-podium-avatar { width: 48px; height: 48px; }
.judge-podium-identity { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.judge-podium-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.judge-tie-chip {
    display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 6px;
    font-size: 0.63rem; font-weight: 700; letter-spacing: 0.02em;
    color: #92400e; background: color-mix(in srgb, #f59e0b 14%, transparent);
    border: 1px solid color-mix(in srgb, #d97706 38%, transparent);
}
[data-mode="dark"] .judge-tie-chip { color: #fcd34d; }
.judge-podium-gap { font-size: 0.66rem; font-weight: 600; color: var(--text-2); opacity: 0.85; font-variant-numeric: tabular-nums; }
.judge-lead-badge.is-compact { margin-left: 0; padding: 0 5px; height: 18px; font-size: 0.59rem; }

/* #7 Compact stat total pill */
.judge-podium-total {
    flex: none; margin-left: 2px; min-width: 52px; padding: 5px 9px; border-radius: 10px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
    border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 40%, var(--border));
    background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 12%, transparent);
    color: var(--p3-text-accent, var(--accent)); cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease, transform 130ms ease;
}
.judge-pt-num { font-family: var(--font-mono); font-size: 1.04rem; font-weight: 800; line-height: 1.05; font-variant-numeric: tabular-nums; }
.judge-pt-unit { font-size: 0.58rem; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase; opacity: 0.82; line-height: 1; }
.judge-podium-total.is-rank-1 { border-color: color-mix(in srgb, #f59e0b 52%, var(--border)); background: color-mix(in srgb, #f59e0b 14%, transparent); color: #92400e; }
.judge-podium-total.is-rank-2 { border-color: color-mix(in srgb, #64748b 44%, var(--border)); background: color-mix(in srgb, #94a3b8 14%, transparent); color: #334155; }
.judge-podium-total.is-rank-3 { border-color: color-mix(in srgb, #9a3412 34%, var(--border)); background: color-mix(in srgb, #b45309 10%, transparent); color: #9a3412; }
[data-mode="dark"] .judge-podium-total.is-rank-1 { color: #fcd34d; }
[data-mode="dark"] .judge-podium-total.is-rank-2 { color: #e2e8f0; }
[data-mode="dark"] .judge-podium-total.is-rank-3 { color: #fdba74; }
.judge-podium-total:hover { transform: scale(1.04); background: var(--p3-slash-grad, var(--accent)); color: #fff; border-color: transparent; }
.judge-podium-total:active { transform: scale(0.96); }

/* #12 Equalized name height so bars & metrics align horizontally */
.judge-podium-name {
    position: relative; z-index: 1; border: 0; background: transparent; padding: 0; text-align: left; cursor: pointer;
    font-size: 0.86rem; line-height: 1.25; color: var(--text); min-height: 2.15em;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.judge-podium-name:hover .judge-person-main { color: var(--p3-text-accent, var(--accent)); text-decoration: underline; }

/* #3 & #4 Meta row */
.judge-podium-meta { position: relative; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; min-height: 18px; }
.judge-progress-text.is-podium { font-size: 0.69rem; }
.judge-replaced-chip.is-podium { font-size: 0.63rem; padding: 1px 6px; }

/* #14 Segmented bar & #23 instant micro-popover tooltip */
.judge-podium-bar-wrap { position: relative; z-index: 3; }
.judge-seg-popover {
    position: absolute; bottom: calc(100% + 7px); left: 0; z-index: 15;
    display: inline-flex; align-items: center; gap: 5px; max-width: 100%;
    padding: 4px 8px; border-radius: 7px; pointer-events: none; white-space: nowrap;
    background: var(--text); color: var(--bg-2, #fff); font-size: 0.69rem; font-weight: 600;
    box-shadow: 0 6px 18px -6px rgba(2, 12, 32, 0.36);
    animation: lb-pop-in 120ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
.judge-seg-popover strong { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.judge-seg-pop-pct { opacity: 0.78; font-family: var(--font-mono); }
@keyframes lb-pop-in { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }

.judge-podium-metrics { position: relative; z-index: 1; display: grid; grid-template-columns: repeat(var(--m-cols, 4), minmax(0, 1fr)); padding-top: 8px; border-top: 1px solid color-mix(in srgb, var(--border-soft, var(--border)) 75%, transparent); }
.judge-podium-metric {
    display: flex; flex-direction: column; align-items: center; gap: 3px; border: 0; border-radius: 7px; padding: 4px 2px;
    background: transparent; cursor: pointer; transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
}
.judge-podium-metric + .judge-podium-metric { border-left: 1px solid color-mix(in srgb, var(--border-soft, var(--border)) 58%, transparent); border-top-left-radius: 0; border-bottom-left-radius: 0; }
.judge-podium-metric:hover:not(:disabled), .judge-podium-metric.is-seg-hot:not(:disabled) { background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent); }
.judge-podium-metric.is-ketua:hover:not(:disabled), .judge-podium-metric.is-ketua.is-seg-hot:not(:disabled) { background: color-mix(in srgb, #0284c7 11%, transparent); color: #0284c7; }
.judge-podium-metric.is-tunggal:hover:not(:disabled), .judge-podium-metric.is-tunggal.is-seg-hot:not(:disabled) { background: color-mix(in srgb, #7c3aed 11%, transparent); color: #7c3aed; }
.judge-podium-metric.is-anggota1:hover:not(:disabled), .judge-podium-metric.is-anggota1.is-seg-hot:not(:disabled) { background: color-mix(in srgb, #0d9488 11%, transparent); color: #0d9488; }
.judge-podium-metric.is-anggota2:hover:not(:disabled), .judge-podium-metric.is-anggota2.is-seg-hot:not(:disabled) { background: color-mix(in srgb, #64748b 12%, transparent); color: #475569; }
.judge-podium-metric.is-pidana:hover:not(:disabled), .judge-podium-metric.is-pidana.is-seg-hot:not(:disabled) { background: color-mix(in srgb, #dc2626 11%, transparent); color: #dc2626; }
.judge-podium-metric.is-perdata:hover:not(:disabled), .judge-podium-metric.is-perdata.is-seg-hot:not(:disabled) { background: color-mix(in srgb, #2563eb 11%, transparent); color: #2563eb; }
.judge-podium-metric.is-perikanan:hover:not(:disabled), .judge-podium-metric.is-perikanan.is-seg-hot:not(:disabled) { background: color-mix(in srgb, #0891b2 11%, transparent); color: #0891b2; }
.judge-podium-metric.is-replaced:hover:not(:disabled) { background: color-mix(in srgb, #f59e0b 14%, transparent); }
.judge-podium-metric:hover:not(:disabled) .judge-pm-value, .judge-podium-metric.is-seg-hot:not(:disabled) .judge-pm-value { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
[data-mode="dark"] .judge-podium-metric.is-ketua:hover:not(:disabled), [data-mode="dark"] .judge-podium-metric.is-ketua.is-seg-hot:not(:disabled) { color: #38bdf8; }
[data-mode="dark"] .judge-podium-metric.is-tunggal:hover:not(:disabled), [data-mode="dark"] .judge-podium-metric.is-tunggal.is-seg-hot:not(:disabled) { color: #a78bfa; }
[data-mode="dark"] .judge-podium-metric.is-anggota1:hover:not(:disabled), [data-mode="dark"] .judge-podium-metric.is-anggota1.is-seg-hot:not(:disabled) { color: #2dd4bf; }
[data-mode="dark"] .judge-podium-metric.is-anggota2:hover:not(:disabled), [data-mode="dark"] .judge-podium-metric.is-anggota2.is-seg-hot:not(:disabled) { color: #cbd5e1; }
[data-mode="dark"] .judge-podium-metric.is-pidana:hover:not(:disabled), [data-mode="dark"] .judge-podium-metric.is-pidana.is-seg-hot:not(:disabled) { color: #f87171; }
[data-mode="dark"] .judge-podium-metric.is-perdata:hover:not(:disabled), [data-mode="dark"] .judge-podium-metric.is-perdata.is-seg-hot:not(:disabled) { color: #60a5fa; }
.judge-pm-label { display: inline-flex; align-items: center; gap: 4px; font-size: 0.65rem; font-weight: 700; letter-spacing: 0.03em; color: var(--text-2); opacity: 0.88; line-height: 1; }
.judge-pm-dot { width: 5px; height: 5px; border-radius: 999px; flex: none; background: #94a3b8; }
.judge-pm-dot.is-ketua { background: #0284c7; }
.judge-pm-dot.is-tunggal { background: #7c3aed; }
.judge-pm-dot.is-anggota1 { background: #0d9488; }
.judge-pm-dot.is-anggota2 { background: #64748b; }
.judge-pm-dot.is-pidana { background: #dc2626; }
.judge-pm-dot.is-perdata { background: #2563eb; }
.judge-pm-dot.is-perikanan { background: #0891b2; }
.judge-pm-dot.is-aktif { background: #16a34a; }
.judge-pm-dot.is-replaced { background: #d97706; }
.judge-pm-value { font-family: var(--font-mono); font-size: 0.88rem; font-weight: 700; color: var(--text); font-variant-numeric: tabular-nums; line-height: 1.1; }
.judge-podium-metric.is-replaced .judge-pm-value { color: #92400e; }
[data-mode="dark"] .judge-podium-metric.is-replaced .judge-pm-value { color: #fcd34d; }
/* #15 Legible muted 0 instead of faint invisible dash */
.judge-podium-metric.is-zero { opacity: 1; cursor: default; }
.judge-podium-metric.is-zero .judge-pm-label { opacity: 0.65; }
.judge-podium-metric.is-zero .judge-pm-value { opacity: 0.45; font-weight: 600; color: var(--text-2); }

/* Legend bar */
.judge-legend-bar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 8px 16px; margin: 13px -20px 0; padding: 7px 20px;
    border-top: 1px solid var(--border-soft, var(--border));
    background: color-mix(in srgb, var(--surface-2) 55%, transparent); font-size: 0.74rem; color: var(--text-2);
}
.judge-legend-items { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
.judge-legend-item { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; }
.judge-legend-dot { width: 8px; height: 8px; border-radius: 999px; flex: none; }
.judge-legend-dot.is-ketua { background: #0284c7; }
.judge-legend-dot.is-tunggal { background: #7c3aed; }
.judge-legend-dot.is-anggota1 { background: #0d9488; }
.judge-legend-dot.is-anggota2 { background: #64748b; }
.judge-legend-dot.is-pidana { background: #dc2626; }
.judge-legend-dot.is-perdata { background: #2563eb; }
.judge-legend-dot.is-perikanan { background: #0891b2; }
.judge-legend-right { display: inline-flex; align-items: center; gap: 12px; }
.judge-legend-hint { font-size: 0.72rem; color: var(--text-2); opacity: 0.85; }
.judge-podium-toggle { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--border-soft, var(--border)); background: transparent; color: var(--text-2); font-size: 0.71rem; font-weight: 600; cursor: pointer; }
.judge-podium-toggle:hover { border-color: var(--p3-cyan, var(--accent)); color: var(--p3-text-accent, var(--accent)); }
.judge-toggle-caret { display: inline-block; transition: transform 160ms ease; }
.judge-toggle-caret.is-collapsed { transform: rotate(-90deg); }

.judge-wipe-enter-active, .judge-wipe-back-enter-active { transition: opacity 175ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 175ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)); }
.judge-wipe-leave-active, .judge-wipe-back-leave-active { transition: opacity 90ms ease-in, transform 90ms ease-in; }
.judge-wipe-enter-from { opacity: 0; transform: translateX(10px); }
.judge-wipe-back-enter-from { opacity: 0; transform: translateX(-10px); }
.judge-wipe-leave-to { opacity: 0; transform: translateX(-6px); }
.judge-wipe-back-leave-to { opacity: 0; transform: translateX(6px); }
.judge-list-move { transition: transform 240ms cubic-bezier(0.16, 1, 0.3, 1); }

/* Table */
.judge-table-scroll { overflow-x: auto; margin: 0 -20px; border-top: 1px solid var(--border-soft, var(--border)); }
.judge-skeleton-list { display: grid; gap: 10px; padding: 16px 0 6px; }
.judge-skel-row { display: grid; grid-template-columns: 40px 38px 1fr 72px; align-items: center; gap: 12px; padding: 6px 0; border-bottom: 1px solid var(--border-soft, var(--border)); }
.judge-skel-row:last-child { border-bottom: 0; }
.judge-skel-rank { height: 22px; border-radius: 5px; }
.judge-skel-avatar { width: 38px; height: 38px; border-radius: 999px; }
.judge-skel-name { height: 14px; width: 58%; border-radius: 6px; }
.judge-skel-metric { height: 16px; border-radius: 6px; }

table { width: 100%; border-collapse: collapse; white-space: nowrap; font-size: 0.89rem; }
th, td { text-align: right; padding: 8px 14px; border-bottom: 1px solid var(--border-soft, var(--border)); font-variant-numeric: tabular-nums; }
[data-mode="dark"] th, [data-mode="dark"] td { border-bottom-color: color-mix(in srgb, var(--border) 55%, transparent); }
thead th {
    background: var(--surface-2); color: var(--text-2);
    font-size: 0.73rem; letter-spacing: 0.05em; text-transform: uppercase;
    font-weight: 700; border-bottom: 1.5px solid var(--border-soft, var(--border));
    transition: color 140ms ease, box-shadow 140ms ease;
}
thead th.is-col-hot { color: var(--p3-text-accent, var(--accent)); box-shadow: inset 0 -2px 0 var(--p3-cyan, #38bdf8); }
th:first-child { text-align: left; padding-left: 20px; }
td:last-child, thead th:last-child { padding-right: 20px; }

/* #20 Subtle zebra striping */
tbody tr:nth-child(even) { background-color: rgba(15, 23, 42, 0.018); }
[data-mode="dark"] tbody tr:nth-child(even) { background-color: rgba(255, 255, 255, 0.018); }

/* #5 PP Table summary footer */
.judge-tfoot-row > * {
    background: color-mix(in srgb, var(--surface-2) 85%, transparent);
    border-top: 1.5px solid var(--border-soft, var(--border));
    border-bottom: 0;
    padding: 9px 14px;
    font-size: 0.82rem;
}
.judge-tfoot-label { font-weight: 700; color: var(--text-2); padding-left: 4px; }
.judge-tfoot-num { font-family: var(--font-mono); font-weight: 700; color: var(--text-2); }
.judge-tfoot-total { font-family: var(--font-mono); font-size: 0.92rem; color: var(--p3-text-accent, var(--accent)); }

@media (min-width: 641px) and (max-width: 1060px) {
    .judge-sticky-col { position: sticky; left: 0; z-index: 2; background: var(--bg-2, var(--surface)); box-shadow: 6px 0 12px -8px rgba(2, 10, 26, 0.22); }
    thead .judge-sticky-col, tfoot .judge-sticky-col { background: var(--surface-2); z-index: 3; }
}

.judge-sort-btn { border: 0; background: transparent; padding: 2px 0; color: inherit; font: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.judge-sort-btn.is-right { justify-content: flex-end; }
.judge-sort-btn.is-active, .judge-sort-btn:hover { color: var(--p3-text-accent, var(--accent)); }

tbody th { font-weight: 600; display: flex; align-items: center; gap: 10px; }
tbody tr { animation: ns-p3-row-in 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; animation-delay: calc(var(--row-idx, 0) * 16ms); transition: background-color 150ms ease, box-shadow 150ms ease; }
tbody tr:hover, tbody tr.is-cross-hot { background-color: var(--row-hover, var(--p3-cobalt-soft, var(--surface-2))); background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 8%, transparent) 0%, transparent 60%); box-shadow: inset 3px 0 0 var(--p3-cyan, var(--accent)); }
tbody tr.is-drawer-active { background-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 9%, transparent); box-shadow: inset 3px 0 0 var(--p3-cyan, #38bdf8); }
tbody tr:last-child > * { border-bottom: 0; }

.judge-person-col { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.judge-person-btn { border: 0; background: transparent; padding: 0; text-align: left; cursor: pointer; line-height: 1.28; font-size: 0.89rem; display: inline-flex; flex-wrap: wrap; align-items: center; }
.judge-person-btn:hover .judge-person-main { color: var(--p3-text-accent, var(--accent)); text-decoration: underline; }
.judge-hover-arrow { display: inline-block; margin-left: 5px; font-size: 0.8em; color: var(--p3-text-accent, var(--accent)); opacity: 0; transform: translateX(-3px); transition: opacity 150ms ease, transform 150ms cubic-bezier(0.16, 1, 0.3, 1); }
.judge-person-btn:hover .judge-hover-arrow, .judge-podium-name:hover .judge-hover-arrow { opacity: 1; transform: translateX(2px); }

/* #17 Harmonized name & title weights */
.judge-person-main { font-weight: 650; color: var(--text); }
.judge-person-titles { font-weight: 500; font-size: 0.84em; color: var(--text-2); opacity: 0.82; }
/* #9 Leadership badge */
.judge-lead-badge {
    display: inline-flex; align-items: center; margin-left: 6px; padding: 1px 6px; border-radius: 999px;
    font-size: 0.62rem; font-weight: 700; letter-spacing: 0.03em; text-transform: uppercase;
    color: #1d4ed8; background: color-mix(in srgb, #2563eb 10%, transparent);
    border: 1px solid color-mix(in srgb, #2563eb 28%, transparent);
}
[data-mode="dark"] .judge-lead-badge { color: #93c5fd; }

.judge-person-sub { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.judge-role-bar { position: relative; width: 112px; height: 4px; border-radius: 999px; overflow: hidden; background: color-mix(in srgb, var(--border-soft, var(--border)) 65%, transparent); }
.judge-role-bar.is-podium { width: 100%; height: 6px; overflow: visible; background: transparent; }
.judge-role-fill { display: flex; height: 100%; border-radius: 999px; overflow: hidden; transform-origin: left center; animation: lb-bar-grow 380ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.judge-role-bar.is-podium .judge-role-fill { display: flex; gap: 2px; height: 100%; overflow: visible; animation: none; }
.judge-role-bar.is-podium .judge-role-seg { border-radius: 999px; cursor: pointer; transform-origin: left center; animation: lb-seg-grow 260ms cubic-bezier(0.16, 1, 0.3, 1) both; animation-delay: calc(var(--podium-delay, 0ms) + 120ms); }
@keyframes lb-seg-grow { from { transform: scaleX(0); opacity: 0.35; } to { transform: scaleX(1); opacity: 1; } }
.judge-role-fill.is-full { width: 100%; }
@keyframes lb-bar-grow { from { transform: scaleX(0); opacity: 0.4; } to { transform: scaleX(1); opacity: 1; } }
.judge-role-seg { height: 100%; transform-origin: center; transition: opacity 150ms ease, transform 150ms cubic-bezier(0.16, 1, 0.3, 1); }
.judge-role-seg.is-highlight { transform: scaleY(1.6); opacity: 1; }
.judge-role-seg.is-dim { opacity: 0.28; }
.judge-role-seg.is-ketua { background: #0284c7; }
.judge-role-seg.is-tunggal { background: #7c3aed; }
.judge-role-seg.is-anggota1 { background: #0d9488; }
.judge-role-seg.is-anggota2 { background: #64748b; }
.judge-role-seg.is-pidana { background: #dc2626; }
.judge-role-seg.is-perdata { background: #2563eb; }
.judge-role-seg.is-perikanan { background: #0891b2; }
.judge-role-seg.is-lainnya { background: #94a3b8; }

.judge-progress-text { font-size: 0.71rem; color: var(--text-2); font-weight: 600; }
.judge-share-pct { color: var(--text-2); opacity: 0.85; margin-left: 3px; font-family: var(--font-mono); font-size: 0.68rem; }
.judge-inline-link { border: 0; background: transparent; padding: 0; color: inherit; font: inherit; cursor: pointer; transition: color 120ms ease; }
.judge-inline-link:hover { color: var(--p3-text-accent, var(--accent)); text-decoration: underline; }
.judge-replaced-chip {
    border: 1px solid color-mix(in srgb, #f59e0b 38%, transparent); background: color-mix(in srgb, #f59e0b 10%, transparent);
    color: #b45309; font-size: 0.66rem; font-weight: 700; line-height: 1.2;
    padding: 1px 6px; border-radius: 999px; cursor: pointer; transition: background-color 140ms ease, border-color 140ms ease;
}
.judge-replaced-chip:hover { border-color: #f59e0b; background: color-mix(in srgb, #f59e0b 18%, transparent); }
[data-mode="dark"] .judge-replaced-chip { color: #fcd34d; }

/* Numeric pills */
.judge-num-pill {
    display: inline-flex; align-items: center; justify-content: center; min-width: 32px; height: 26px; padding: 0 9px;
    border-radius: 7px; border: 1px solid var(--border-soft, var(--border)); border-bottom-width: 2px;
    background: var(--surface-2); color: var(--text); font-family: var(--font-mono); font-size: 0.83rem; font-weight: 700; cursor: pointer;
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease, transform 120ms ease;
}
.judge-num-pill:active { transform: scale(0.93); }
.judge-num-pill.is-ketua { border-bottom-color: color-mix(in srgb, #0284c7 65%, transparent); background: color-mix(in srgb, #0284c7 7%, var(--surface-2)); }
.judge-num-pill.is-tunggal { border-bottom-color: color-mix(in srgb, #7c3aed 65%, transparent); background: color-mix(in srgb, #7c3aed 7%, var(--surface-2)); }
.judge-num-pill.is-anggota1 { border-bottom-color: color-mix(in srgb, #0d9488 65%, transparent); background: color-mix(in srgb, #0d9488 7%, var(--surface-2)); }
.judge-num-pill.is-anggota2 { border-bottom-color: color-mix(in srgb, #64748b 65%, transparent); }
.judge-num-pill.is-pidana { border-bottom-color: color-mix(in srgb, #dc2626 62%, transparent); background: color-mix(in srgb, #dc2626 6%, var(--surface-2)); }
.judge-num-pill.is-perdata { border-bottom-color: color-mix(in srgb, #2563eb 62%, transparent); background: color-mix(in srgb, #2563eb 6%, var(--surface-2)); }
.judge-num-pill.is-perikanan { border-bottom-color: color-mix(in srgb, #0891b2 62%, transparent); background: color-mix(in srgb, #0891b2 6%, var(--surface-2)); }
.judge-num-pill.is-aktif { border-bottom-color: color-mix(in srgb, #16a34a 62%, transparent); background: color-mix(in srgb, #16a34a 6%, var(--surface-2)); }
.judge-num-pill.is-replaced { border-bottom-color: color-mix(in srgb, #d97706 70%, transparent); background: color-mix(in srgb, #f59e0b 10%, var(--surface-2)); color: #92400e; }
[data-mode="dark"] .judge-num-pill.is-replaced { color: #fcd34d; background: color-mix(in srgb, #f59e0b 8%, var(--surface-2)); }
.judge-num-pill:hover { transform: translateY(-1px); border-color: var(--p3-cyan, var(--accent)); background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 14%, transparent); color: var(--p3-text-accent, var(--accent)); }
.judge-num-pill.is-replaced:hover { border-color: #d97706; color: #78350f; background: color-mix(in srgb, #f59e0b 18%, transparent); }
[data-mode="dark"] .judge-num-pill.is-replaced:hover { color: #fde68a; }
.judge-num-zero { display: inline-block; min-width: 32px; text-align: center; font-family: var(--font-mono); color: var(--text-3); opacity: 0.35; font-size: 0.88rem; }

.judge-total-cell { position: relative; }
.judge-share-bg { position: absolute; inset: 0 0 0 auto; width: var(--share-pct, 0%); background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--p3-cyan, #38bdf8) 12%, transparent)); transform-origin: right center; animation: lb-share-in 420ms cubic-bezier(0.16, 1, 0.3, 1) both; pointer-events: none; }
@keyframes lb-share-in { from { transform: scaleX(0); opacity: 0; } to { transform: scaleX(1); opacity: 1; } }
.judge-total-wrap { position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: flex-end; gap: 7px; }
/* #23 Mini SVG Sparkline */
.judge-sparkline { color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 78%, var(--text-2)); flex: none; opacity: 0.82; }
.judge-delta-pill { font-family: var(--font-mono); font-size: 0.68rem; font-weight: 700; padding: 2px 6px; border-radius: 999px; background: var(--surface-2); color: var(--text-2); }
.judge-delta-pill.is-up { color: #15803d; background: color-mix(in srgb, #16a34a 12%, transparent); }
.judge-delta-pill.is-down { color: #b91c1c; background: color-mix(in srgb, #dc2626 12%, transparent); }
[data-mode="dark"] .judge-delta-pill.is-up { color: #4ade80; }
[data-mode="dark"] .judge-delta-pill.is-down { color: #fca5a5; }
.judge-total-btn { display: inline-flex; align-items: center; justify-content: center; min-width: 38px; height: 28px; padding: 0 10px; border-radius: var(--radius-control, 8px); border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 42%, var(--border)); background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent); cursor: pointer; transition: background-color 140ms ease, border-color 140ms ease, transform 110ms ease; }
.judge-total-btn:active { transform: scale(0.94); }
.judge-total-arrow { display: inline-block; width: 0; margin-left: 0; overflow: hidden; font-size: 0.72rem; color: var(--p3-text-accent, var(--accent)); opacity: 0; transform: translateX(-2px); transition: width 150ms cubic-bezier(0.16, 1, 0.3, 1), margin-left 150ms ease, opacity 140ms ease, transform 150ms cubic-bezier(0.16, 1, 0.3, 1), color 140ms ease; }
tbody tr:hover .judge-total-arrow, .judge-total-btn:hover .judge-total-arrow, .judge-total-btn:focus-visible .judge-total-arrow { width: 11px; margin-left: 4px; opacity: 0.9; transform: translateX(0); }
.judge-total-btn:hover { background: var(--p3-slash-grad, var(--accent)); border-color: transparent; }
.judge-total-btn:hover .judge-total, .judge-total-btn:hover .judge-total-arrow { color: #fff; opacity: 1; }
.judge-total { color: var(--p3-text-accent, var(--accent)); font-family: var(--font-mono); }

/* Ranks (fixed 40px width) */
.judge-rank { position: relative; overflow: hidden; flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 3px; width: 40px; min-width: 40px; height: 22px; padding: 0 6px; box-sizing: border-box; border-radius: 7px; font-family: var(--font-mono); font-size: 0.74rem; font-weight: 700; background: var(--surface-2); color: var(--text-3); }
.judge-rank.is-podium-rank { width: auto; min-width: 34px; height: 20px; padding: 0 7px; font-size: 0.71rem; }
.judge-rank.is-plain { background: transparent; color: var(--text-2); font-weight: 600; font-size: 0.8rem; opacity: 0.78; }
.judge-rank-crest { flex: none; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.2)); }
/* #9 & #10 Pure medal gradients with consistent rounded pill shape */
.judge-rank.is-top-1 { background: linear-gradient(135deg, #d97706 0%, #f59e0b 100%); color: #FFFFFF; }
.judge-rank.is-top-2 { background: linear-gradient(135deg, #475569 0%, #64748b 100%); color: #FFFFFF; }
.judge-rank.is-top-3 { background: linear-gradient(135deg, #9a3412 0%, #c2410c 100%); color: #FFFFFF; }
.judge-rank:is(.is-top-1, .is-top-2, .is-top-3)::after { content: ""; position: absolute; inset: 0 auto 0 -45%; width: 42%; background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.36), transparent); transform: translateX(-140%) skewX(-24deg); animation: ns-p3-sheen 540ms 180ms cubic-bezier(0.16, 1, 0.3, 1) both; pointer-events: none; }

.judge-avatar-btn { border: 0; background: transparent; padding: 0; cursor: pointer; display: inline-flex; flex: none; border-radius: 999px; }
.judge-avatar {
    position: relative; flex: none; width: 38px; height: 38px; border-radius: 999px; overflow: hidden;
    display: inline-flex; align-items: center; justify-content: center; background: var(--surface-2);
    border: 1.5px solid var(--border-soft, var(--border)); box-shadow: 0 1px 4px rgba(2, 12, 32, 0.1);
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), border-color 180ms ease;
}
/* #11 Soft neutral inner gap ring between red portrait background and medal ring */
.judge-avatar.is-top-1 { border: 0; box-shadow: 0 0 0 2px var(--bg-2, var(--surface)), 0 0 0 4px #f59e0b; }
.judge-avatar.is-top-2 { border: 0; box-shadow: 0 0 0 2px var(--bg-2, var(--surface)), 0 0 0 4px #94a3b8; }
.judge-avatar.is-top-3 { border: 0; box-shadow: 0 0 0 2px var(--bg-2, var(--surface)), 0 0 0 4px #b45309; }
.judge-avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 18%; display: block; opacity: 0; transition: opacity 180ms ease, transform 200ms cubic-bezier(0.16, 1, 0.3, 1); }
.judge-avatar img.is-loaded { opacity: 1; }
tbody tr:hover .judge-avatar img, .judge-avatar-btn:hover .judge-avatar img { transform: scale(1.06); }
.judge-avatar-initials { font-family: var(--font-display); font-size: 0.78rem; font-weight: 700; color: var(--p3-text-accent, var(--accent)); }

.judge-caption-sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.judge-notes { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-soft, var(--border)); animation: lb-notes-in 240ms ease both; }
@keyframes lb-notes-in { from { opacity: 0; } to { opacity: 1; } }
.judge-notes-details { font-size: 0.75rem; }
.judge-notes-summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; cursor: pointer; list-style: none; user-select: none; }
.judge-notes-summary::-webkit-details-marker { display: none; }
.judge-cache-line { color: var(--text-2); opacity: 0.85; }
.judge-method-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 6px; color: var(--p3-text-accent, var(--accent)); font-weight: 600; background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 8%, transparent); }
.judge-method-pill::before { content: 'ⓘ'; font-size: 0.8em; }
.judge-notes-body { margin-top: 8px; padding: 10px 12px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--border-soft, var(--border)); font-size: 0.78rem; color: var(--text-2); }
.judge-state-msg { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 18px 0 6px; font-size: 0.9rem; color: var(--text-2); }
.judge-state-msg.is-error { color: var(--danger); }

/* #15 Portrait Preview Modal */
.lb-portrait-backdrop { position: fixed; inset: 0; z-index: 1300; display: grid; place-items: center; padding: 16px; background: rgba(2, 10, 26, 0.62); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }
.lb-portrait-card {
    position: relative; width: min(340px, 92vw); padding: 22px 20px 20px; border-radius: 16px;
    background: var(--bg-2, var(--surface)); border: 1px solid var(--border);
    box-shadow: 0 24px 60px rgba(2, 10, 26, 0.42);
    display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center;
}
.lb-portrait-close { position: absolute; top: 12px; right: 12px; width: 32px; height: 32px; border-radius: 8px; border: 1px solid var(--border-soft, var(--border)); background: var(--surface-2); color: var(--text-2); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.lb-portrait-img-wrap { width: 124px; height: 124px; border-radius: 999px; overflow: hidden; border: 3px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 50%, var(--border)); background: var(--surface-2); display: grid; place-items: center; }
.lb-portrait-img-wrap img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 18%; }
.lb-portrait-initials { font-family: var(--font-display); font-size: 2rem; font-weight: 700; color: var(--p3-text-accent, var(--accent)); }
.lb-portrait-role { margin: 0; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--p3-text-accent, var(--accent)); }
.lb-portrait-name { margin: 4px 0 0; font-family: var(--font-display); font-size: 1.05rem; color: var(--text); }
.lb-portrait-meta { margin: 4px 0 14px; font-size: 0.84rem; color: var(--text-2); }
.lb-portrait-cta { display: inline-flex; align-items: center; justify-content: center; gap: 6px; width: 100%; height: 38px; border-radius: 10px; border: 0; background: var(--p3-slash-grad, var(--accent)); color: #fff; font-weight: 600; font-size: 0.86rem; cursor: pointer; }
.lb-modal-fade-enter-active, .lb-modal-fade-leave-active { transition: opacity 180ms cubic-bezier(0.16, 1, 0.3, 1); }
.lb-modal-fade-enter-from, .lb-modal-fade-leave-to { opacity: 0; }

@media (max-width: 960px) {
    .judge-sparkline { display: none; }
    .judge-kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .judge-podium { grid-template-columns: 1fr; }
    .judge-podium-card.is-rank-1 { order: -1; padding-top: 15px; }
    .judge-podium-name { min-height: 0; }
}
@media (max-width: 768px) {
    .judge-card { padding: 14px; }
    .judge-role-tabs { width: 100%; }
    .judge-role-tab { min-height: 34px; height: 34px; }
    .judge-controls { width: 100%; justify-content: space-between; flex-wrap: nowrap; }
    .judge-period-group { flex: 1; min-width: 0; flex-wrap: wrap; gap: 6px; }
    .judge-stepper { flex: 1; min-width: 140px; }
    .judge-step-select { flex: 1.28; min-width: 68px; }
    .judge-step-year { flex: 0.9; min-width: 58px; }
    .judge-step-select select { width: 100%; padding-left: 8px; padding-right: 18px; }
    .judge-step-year input { width: 100%; padding: 0 4px; }
    .judge-search-row { max-width: none; width: 100%; flex: 1 1 100%; }
    .judge-mobile-filter-btn { display: inline-flex; }
    .judge-secondary-filters { display: none; width: 100%; padding-top: 4px; }
    .judge-filter-bar.is-mobile-open .judge-secondary-filters { display: flex; }
    .judge-jenis-pills { width: 100%; }
    .judge-bar-actions { margin-left: 0; }
    .lb-portrait-backdrop { backdrop-filter: none; -webkit-backdrop-filter: none; }
}
@media (max-width: 640px) {
    .judge-title-heading { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .judge-title-block { padding-left: 0; width: 100%; }
    .judge-title-block::before { display: none; }
    .judge-count-chip { font-size: 0.7rem; }
    /* #13 Clean 2-row mobile period controls: Row 1 [Bulanan]...[Refresh], Row 2 full-width [< Des 2026 >] */
    .judge-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px; width: 100%; }
    .judge-period-group { display: contents; }
    .judge-period-select { grid-column: 1; grid-row: 1; justify-self: start; width: auto; min-width: 112px; height: 36px; }
    .judge-refresh-icon-btn { grid-column: 2; grid-row: 1; height: 36px; width: 36px; }
    .judge-stepper { grid-column: 1 / -1; grid-row: 2; width: 100%; min-width: 0; height: 38px; }
    .judge-step-select { flex: 1.3; min-width: 84px; }
    .judge-step-year { flex: 1; min-width: 68px; }
    .judge-step-select select { width: 100%; padding-left: 10px; padding-right: 18px; font-size: 0.9rem; }
    .judge-step-year input { width: 100%; padding: 0 6px; font-size: 0.9rem; }
    /* #15 Comfortable mobile touch targets */
    .judge-mobile-filter-btn { min-height: 40px; height: 40px; padding: 0 12px; }
    .judge-podium-toggle { min-height: 36px; height: 36px; padding: 0 11px; font-size: 0.76rem; }
    .judge-podium-metric { min-height: 44px; justify-content: center; }
    .judge-header { gap: 8px; padding-bottom: 10px; }
    .judge-header p { margin: 2px 0 0; font-size: 0.74rem; }
    .judge-kpi-strip { gap: 6px; margin-top: 8px; }
    .judge-kpi-item { padding: 7px 9px 7px 11px; gap: 2px; }
    .judge-kpi-label { font-size: 0.62rem; }
    .judge-kpi-value { font-size: 0.98rem; }
    .judge-spread-pill { font-size: 0.67rem; padding: 2px 7px; gap: 4px; }
    .judge-spread-ratio { font-size: 0.66rem; }
    .judge-legend-bar { margin: 10px -14px 0; padding: 7px 14px; }
    .judge-legend-hint { display: none; }
    .judge-avatar { width: 34px; height: 34px; }
    .judge-table-scroll { margin: 0 -14px; border: 0; background: transparent; overflow: visible; padding: 10px 14px 0; }
    .judge-table-scroll table, .judge-table-scroll tbody { display: block; }
    .judge-table-scroll thead, .judge-table-scroll tfoot { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .judge-table-scroll tbody { display: grid; gap: 10px; }
    .judge-table-scroll tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; padding: 12px; border-radius: 12px; border: 1px solid var(--border-soft, var(--border)); background: var(--bg-2); white-space: normal; }
    .judge-table-scroll tbody th { grid-column: 1 / -1; padding: 0 0 8px; border-bottom: 1px solid var(--border-soft, var(--border)); text-align: left; }
    .judge-person-btn { overflow-wrap: anywhere; }
    .judge-role-bar { width: 90px; }
    .judge-share-bg { display: none; }
    .judge-table-scroll tbody td { display: flex; flex-direction: row; align-items: center; justify-content: space-between; padding: 6px 9px; border-radius: 8px; background: var(--surface-2); border: 0; text-align: left; font-size: 0.84rem; }
    .judge-table-scroll tbody td:last-child { grid-column: 1 / -1; background: var(--p3-cobalt-soft, var(--accent-soft)); font-weight: 700; }
    .judge-table-scroll tbody td::before { content: attr(data-label); font-size: 0.72rem; font-weight: 700; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.02em; }
}

html.ns-tab-hidden .judge-top-loader.is-active::after,
html.ns-vt-theme .judge-top-loader.is-active::after,
html.ns-tab-hidden .judge-reload-icon.is-spinning,
html.ns-vt-theme .judge-reload-icon.is-spinning { animation-play-state: paused !important; }

@media (prefers-reduced-motion: reduce) {
    .judge-avatar, .judge-podium-card, .judge-podium-card.is-rank-1::after, .judge-podium-collapse,
    .judge-role-bar.is-podium .judge-role-seg, .judge-seg-popover, .judge-num-pill, .judge-jenis-glider,
    .judge-role-fill, .judge-share-bg, .judge-kpi-item, .judge-top-loader::after, .judge-reload-icon.is-spinning,
    .judge-list-move, .judge-notes, .lb-num-fade-enter-active, .lb-num-fade-leave-active, .lb-modal-fade-enter-active, .lb-modal-fade-leave-active {
        animation: none !important; transition: none !important; transform: none !important;
    }
    .judge-jenis-glider { transform: translateX(calc(var(--active-idx, 0) * 100%)); }
}
html.ns-reduced-motion .judge-avatar,
html.ns-reduced-motion .judge-podium-card,
html.ns-reduced-motion .judge-podium-card.is-rank-1::after,
html.ns-reduced-motion .judge-podium-collapse,
html.ns-reduced-motion .judge-role-bar.is-podium .judge-role-seg,
html.ns-reduced-motion .judge-seg-popover,
html.ns-reduced-motion .judge-num-pill,
html.ns-reduced-motion .judge-jenis-glider,
html.ns-reduced-motion .judge-role-fill,
html.ns-reduced-motion .judge-share-bg,
html.ns-reduced-motion .judge-kpi-item,
html.ns-reduced-motion .judge-top-loader::after,
html.ns-reduced-motion .judge-reload-icon.is-spinning,
html.ns-reduced-motion .judge-list-move,
html.ns-reduced-motion .judge-notes,
html.ns-reduced-motion .lb-num-fade-enter-active,
html.ns-reduced-motion .lb-num-fade-leave-active,
html.ns-reduced-motion .lb-modal-fade-enter-active,
html.ns-reduced-motion .lb-modal-fade-leave-active {
    animation: none !important; transition: none !important;
}
</style>
