<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getEisExportUrl, getEisFindings, getEisReconcile, getEisScore, getEisTrend, getMisStatus, getOfficialEis } from '../lib/eisApi'
import { buildLostOpportunities, buildMonevSummaryText, extractSippVersionAlert, simulateEisScore } from '../lib/eisAnalysis'
import { API_BASE } from '../lib/api'
import { getStoredAdminPin, setStoredAdminPin } from '../lib/sicepuApi'
import EisScheduleList from '../components/dashboard/EisScheduleList.vue'
import EisComplianceList from '../components/dashboard/EisComplianceList.vue'
import EisTrendSection from '../components/dashboard/EisTrendSection.vue'
import AnimatedNumber from '../components/sicepu/AnimatedNumber.vue'
import VictoryClearBanner from '../components/art/VictoryClearBanner.vue'
import CourtFacadeArt from '../components/art/CourtFacadeArt.vue'

const tabs = [
    { id: 'kinerja', label: 'Kinerja' },
    { id: 'kepatuhan', label: 'Kepatuhan' },
    { id: 'kelengkapan', label: 'Kelengkapan' },
    { id: 'kesesuaian', label: 'Kesesuaian' },
    { id: 'konversi', label: 'Konversi' }
]
const route = useRoute()
const router = useRouter()
const jakarta = 'Asia/Jakarta'
const monthParts = new Intl.DateTimeFormat('en', { timeZone: jakarta, year: 'numeric', month: '2-digit' })
    .formatToParts(new Date())
const defaultPeriod = `${monthParts.find(part => part.type === 'year').value}-${monthParts.find(part => part.type === 'month').value}`
const initialPeriod = typeof route.query.period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(route.query.period)
    ? route.query.period
    : defaultPeriod
const period = ref(initialPeriod)
const monthInputRef = ref(null)
const monthFormat = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const periodLabel = computed(() => validPeriod.value ? monthFormat.format(new Date(`${period.value}-01T00:00:00Z`)) : 'Pilih periode')
const validPeriod = computed(() => /^\d{4}-(0[1-9]|1[0-2])$/.test(period.value))

function stepPeriod(deltaMonths) {
    const base = validPeriod.value ? period.value : defaultPeriod
    const [y, m] = base.split('-').map(Number)
    const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1))
    const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    if (next <= defaultPeriod) period.value = next
}

function openMonthPicker() {
    const input = monthInputRef.value
    if (!input) return
    try {
        if (typeof input.showPicker === 'function') {
            input.showPicker()
            return
        }
    } catch {
        // Fallback to focus/click below.
    }
    input.focus()
    input.click()
}
const dateFormat = new Intl.DateTimeFormat('id-ID', { timeZone: jakarta, dateStyle: 'medium', timeStyle: 'short' })
const shortClockFormat = new Intl.DateTimeFormat('id-ID', { timeZone: jakarta, hour: '2-digit', minute: '2-digit' })
const formatTime = value => value && Number.isFinite(Date.parse(value)) ? `${dateFormat.format(new Date(value))} WIB` : '—'
const formatShortClock = value => value && Number.isFinite(Date.parse(value)) ? `${shortClockFormat.format(new Date(value))} WIB` : '—'
const formatMeasureHeader = label => {
    const raw = String(label ?? '').trim()
    if (/^ver\.\s*terbaru$/i.test(raw)) return 'Versi Terbaru'
    if (/^ver\.\s*satker$/i.test(raw)) return 'Versi Satker'
    return raw
}
const officialStatus = {
    ready: 'Data resmi tersedia',
    unpublished: 'Data resmi belum dipublikasikan untuk periode ini.',
    unavailable: 'Gagal memperoleh data resmi.',
    empty: 'Belum ada snapshot resmi untuk periode ini. Pilih Muat Ulang untuk mencoba mengambilnya.'
}
const localStatus = {
    checked: 'Pemeriksaan lokal selesai',
    partial: 'Pemeriksaan lokal sebagian',
    unavailable: 'Pemeriksaan lokal tidak tersedia',
    not_case_based: 'Indikator tidak berbasis perkara'
}
const initialTab = typeof route.query.tab === 'string' && tabs.some(t => t.id === route.query.tab) ? route.query.tab : tabs[0].id
const active = ref(initialTab)
const lastAspectTab = ref(initialTab === 'konversi' ? tabs[0].id : initialTab)
const eisTabDir = ref('forward')
const activeTabLabel = computed(() => tabs.find(t => t.id === active.value)?.label || 'Indikator')
function toggleKonversiTab() {
    active.value = active.value === 'konversi' ? lastAspectTab.value : 'konversi'
}

const SCORE_ARC_RADIUS = 28
const SCORE_ARC_CIRC = 2 * Math.PI * SCORE_ARC_RADIUS
const SCORE_ARC_SPAN = SCORE_ARC_CIRC * 0.78
const scoreGaugeRatio = computed(() => {
    const raw = Number(animatedScore.value ?? totalScoreNum.value ?? 0)
    if (!Number.isFinite(raw)) return 0
    return Math.max(0, Math.min(1, raw / 100))
})
const scoreArcDasharray = computed(() => `${SCORE_ARC_SPAN.toFixed(1)} ${SCORE_ARC_CIRC.toFixed(1)}`)
const scoreArcFillDashoffset = computed(() => (SCORE_ARC_SPAN * (1 - scoreGaugeRatio.value)).toFixed(1))

watch(active, (nextId, prevId) => {
    if (nextId && nextId !== 'konversi') {
        lastAspectTab.value = nextId
    }
    const nextIdx = tabs.findIndex(t => t.id === nextId)
    const prevIdx = tabs.findIndex(t => t.id === prevId)
    if (nextIdx !== -1 && prevIdx !== -1 && nextIdx !== prevIdx) {
        eisTabDir.value = nextIdx < prevIdx ? 'back' : 'forward'
    }
})
const filterMode = ref('all')
const indicatorQuery = ref('')
const sortByLoss = ref(false)
const insightPanel = ref('') // '' | 'cases' | 'mis' | 'trend' | 'whatif'
const trendItems = shallowRef([])
const misStatus = shallowRef(null)
const misBusy = ref(false)
const misShowAll = ref(false)
const misSyncBusyTable = ref('')
const misSyncMessage = ref('')
const selectedSimKeys = ref([])
const reconcile = shallowRef(null)
const reconcileBusy = ref(false)
const reconcileError = ref('')
const reconcileSearch = ref('')
const reconcileScope = ref('all')
const reconcileScopeTouched = ref(false)
function setReconcileScope(scope) {
    reconcileScopeTouched.value = true
    reconcileScope.value = scope
}
const reconcilePpFilter = ref('')
const copiedMonevSummary = ref(false)
let monevCopyTimer = null
const exportMenuOpen = ref(false)
const exportMenuRef = ref(null)
const showAllDiffChips = ref(false)
const diffChipsOpen = ref(false)
const mobileAlertsOpen = ref(false)
const mobileMoreOpen = ref(false)
const mobileMoreRef = ref(null)
const mobileTechOpen = ref(typeof window === 'undefined' ? true : window.innerWidth > 640)
const eisSwitchRef = ref(null)
const eisSwitchSlider = ref({ left: 0, width: 0, visible: false })
const reconcileSwitchRef = ref(null)
const reconcileSwitchSlider = ref({ left: 0, width: 0, visible: false })
let eisTabsResizeObserver = null
const drawerAsOfSnapshot = ref(false)
const waReminderBusy = ref(false)
const waReminderPin = ref(getStoredAdminPin() || '')
const waReminderPending = shallowRef(null)
const waReminderStatus = ref('')
const exportFindingsUrl = computed(() => validPeriod.value ? getEisExportUrl(period.value) : '#')
const cache = new Map()
const official = shallowRef(null)
const prevOfficial = shallowRef(null)
const prevComputedScore = shallowRef(null)
const busy = ref(false)
const snapshot = computed(() => official.value?.snapshot)
const aspectIds = ['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian']
const implementationScore = computed(() => snapshot.value?.tabs.find(tab => tab.id === 'konversi')?.rows.at(-1)?.points)
const computedScore = shallowRef(null)
const totalScoreNum = computed(() => {
    const raw = implementationScore.value ?? (computedScore.value?.total != null ? String(computedScore.value.total) : null)
    if (!raw) return null
    const n = Number(String(raw).replace(',', '.').replace('%', ''))
    return Number.isFinite(n) ? n : null
})
const animatedScore = ref(null)
let scoreAnimFrame = null
function runScoreCountUp(target) {
    if (scoreAnimFrame) cancelAnimationFrame(scoreAnimFrame)
    if (target === null) { animatedScore.value = null; return }
    const reduced = typeof window !== 'undefined' && (
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement?.classList.contains('ns-reduced-motion')
    )
    if (reduced) {
        animatedScore.value = target
        return
    }
    const from = animatedScore.value ?? Math.max(0, target - 14)
    const start = performance.now()
    const duration = 520
    const step = (now) => {
        const t = Math.min(1, (now - start) / duration)
        const eased = 1 - Math.pow(1 - t, 3)
        animatedScore.value = from + (target - from) * eased
        if (t < 1) scoreAnimFrame = requestAnimationFrame(step)
        else animatedScore.value = target
    }
    scoreAnimFrame = requestAnimationFrame(step)
}
const totalScoreText = computed(() => {
    if (animatedScore.value !== null) return `${animatedScore.value.toFixed(2).replace('.', ',')}%`
    if (implementationScore.value) return percent(implementationScore.value)
    if (computedScore.value?.total != null) return percent(String(computedScore.value.total))
    return null
})
watch(totalScoreNum, (val) => runScoreCountUp(val), { immediate: true })
const rows = computed(() => snapshot.value?.tabs.find(tab => tab.id === active.value)?.rows ?? [])
const scoreDelta = computed(() => {
    const a = computedScore.value
    if (!a || a.total === null || a.officialTotal === null) return null
    const delta = Math.round((a.total - a.officialTotal) * 100) / 100
    return { value: delta, text: (delta > 0 ? '+' : '') + delta.toFixed(2).replace('.', ',') }
})
function previousPeriodOf(p) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p || '')) return null
    const [y, m] = p.split('-').map(Number)
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
function snapshotTotalScore(snap, compScore) {
    const raw = snap?.tabs?.find(tab => tab.id === 'konversi')?.rows?.at(-1)?.points
    if (raw) {
        const parsed = Number(String(raw).replace(',', '.').replace('%', ''))
        if (Number.isFinite(parsed)) return parsed
    }
    return typeof compScore?.total === 'number' ? compScore.total : null
}
// Jam berdetak tiap menit supaya label umur snapshot ikut berubah tanpa reload.
const nowTick = ref(Date.now())
let ageTimer
const snapshotAge = computed(() => {
    const at = snapshot.value?.fetchedAt ? Date.parse(snapshot.value.fetchedAt) : NaN
    if (!Number.isFinite(at)) return null
    const minutes = Math.max(0, Math.floor((nowTick.value - at) / 60_000))
    const text = minutes < 1 ? 'baru saja'
        : minutes < 60 ? `${minutes} menit lalu`
            : minutes < 1440 ? `${Math.floor(minutes / 60)} jam lalu`
                : `${Math.floor(minutes / 1440)} hari lalu`
    // Badilum menerbitkan ulang harian; lewat 24 jam berarti angka kemungkinan sudah basi.
    return { text, stale: minutes >= 1440 }
})
const prevMonthDelta = computed(() => {
    const curr = snapshotTotalScore(snapshot.value, computedScore.value)
    const prev = snapshotTotalScore(prevOfficial.value?.snapshot, prevComputedScore.value)
    if (curr === null || prev === null) return null
    const diff = Math.round((curr - prev) * 100) / 100
    const prevLabel = monthFormat.format(new Date(`${previousPeriodOf(period.value)}-01T00:00:00Z`))
    return {
        value: diff,
        text: `${diff > 0 ? '+' : ''}${diff.toFixed(2).replace('.', ',')} pp vs ${prevLabel}`
    }
})
const versionAlert = computed(() => extractSippVersionAlert(snapshot.value, computedScore.value))
const mobileAlertCount = computed(() =>
    (versionAlert.value ? 1 : 0) +
    (computedScore.value?.snapshotDiff?.changes?.length ? 1 : 0) +
    (waReminderStatus.value && !waReminderPending.value ? 1 : 0) +
    (misSyncMessage.value ? 1 : 0)
)
const lostOpportunities = computed(() => buildLostOpportunities(computedScore.value))
const simResult = computed(() => simulateEisScore(computedScore.value, selectedSimKeys.value))
const misIssueCount = computed(() => (misStatus.value?.summary?.behind ?? 0) + (misStatus.value?.summary?.excess ?? 0))
const visibleMisTables = computed(() => {
    const list = misStatus.value?.tables ?? []
    return misShowAll.value ? list : list.filter(t => t.state !== 'ok')
})
function normalizeMisLabel(text) {
    return String(text ?? '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ').replace(/\s*\/\s*/g, '/')
}
const selectionMisTables = computed(() => {
    if (!selection.value || misStatus.value?.status !== 'ready') return []
    const names = misStatus.value.indicatorMap?.[normalizeMisLabel(selection.value.label)] ?? []
    if (!names.length) return []
    const byName = new Map((misStatus.value.tables ?? []).map(t => [t.tabel, t]))
    return names.map(name => byName.get(name)).filter(Boolean)
})
const reconcileByKey = computed(() => {
    const map = new Map()
    for (const ind of reconcile.value?.indicators ?? []) {
        map.set(`${ind.tabId}|${ind.label}|${ind.detailIndex}`, ind)
    }
    return map
})
function reconcileForRow(tabId, row) {
    if (!row?.details?.length) return null
    const entries = row.details.map((_, idx) => reconcileByKey.value.get(`${tabId}|${row.label}|${idx}`)).filter(Boolean)
    if (!entries.length) return null
    const priority = entries.find(e => ['mis_excess', 'mis_behind', 'fixed_waiting_eis', 'diff', 'external_source'].includes(e.diagnosis?.code))
    return priority || entries[0]
}
function reconcileForPart(tabId, row, index) {
    return reconcileByKey.value.get(`${tabId}|${row.label}|${index}`) ?? null
}
const reconcilePpOptions = computed(() => {
    const names = new Set()
    for (const f of reconcile.value?.allFindings ?? []) {
        if (f.pp) names.add(f.pp)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b))
})
const visibleReconcileFindings = computed(() => {
    const q = reconcileSearch.value.trim().toLowerCase()
    return (reconcile.value?.allFindings ?? []).filter(f => {
        if (reconcileScope.value === 'fixable' && !(f.state === 'review' && f.fixable)) return false
        if (reconcileScope.value === 'historical' && !(f.state === 'review' && !f.fixable)) return false
        if (reconcileScope.value === 'fixed_post' && !(f.state === 'matched' && f.updatedAfterSnapshot)) return false
        if (reconcilePpFilter.value && f.pp !== reconcilePpFilter.value) return false
        if (q) {
            const hay = `${f.nomorPerkara || ''} ${f.label || ''} ${f.pp || ''} ${f.hakim || ''} ${f.note || ''}`.toLowerCase()
            if (!hay.includes(q)) return false
        }
        return true
    })
})
function toggleSimKey(key) {
    if (selectedSimKeys.value.includes(key)) {
        selectedSimKeys.value = selectedSimKeys.value.filter(k => k !== key)
    } else {
        selectedSimKeys.value = [...selectedSimKeys.value, key]
    }
}
function selectSimTop3() {
    selectedSimKeys.value = lostOpportunities.value.slice(0, 3).map(item => item.key)
}
function selectSimFixable() {
    selectedSimKeys.value = lostOpportunities.value.filter(item => item.fixable).map(item => item.key)
}
function toggleInsight(name) {
    insightPanel.value = insightPanel.value === name ? '' : name
}
function lostPointsFor(label) {
    const el = computedElement(label)
    if (!el || !el.denominator) return 0
    return Math.max(0, Math.round((el.denominator - el.points) * 100) / 100)
}
const formatLoss = value => value.toFixed(2).replace(/\.00$/, '').replace('.', ',')
const formatScoreNum = value => {
    const num = Number(String(value ?? '').trim().replace(',', '.'))
    if (!Number.isFinite(num)) return '—'
    return num.toFixed(2).replace(/\.00$/, '').replace('.', ',')
}
const aspectSummaries = computed(() => {
    const convRows = snapshot.value?.tabs.find(tab => tab.id === 'konversi')?.rows ?? []
    return aspectIds.map(id => {
        const tabInfo = tabs.find(tab => tab.id === id)
        const tabRows = snapshot.value?.tabs.find(tab => tab.id === id)?.rows ?? []
        const convRow = convRows.find(row => row.label.toLowerCase() === id)
        const comp = computedScore.value?.components.find(item => item.id === id)
        const officialPct = convRow?.points && !/^[-—]$/.test(convRow.points.trim()) ? convRow.points : null
        const pctText = officialPct ? percent(officialPct) : (comp?.konversi != null ? percent(String(comp.konversi)) : '—')
        const pctNum = officialPct ? Number(String(officialPct).replace(',', '.').replace('%', '')) : (comp?.konversi ?? 0)
        const maks = convRow?.details?.[0]?.values?.[0] ?? comp?.maks
        const peroleh = convRow?.details?.[0]?.values?.[1] ?? comp?.peroleh
        const pointsText = maks != null && peroleh != null ? `${formatScoreNum(peroleh)} / ${formatScoreNum(maks)}` : null
        const issueRows = tabRows.filter(hasIssue).length
        return {
            id,
            label: tabInfo?.label ?? id,
            pctText,
            pctNum: pctText !== '—' && Number.isFinite(pctNum) ? pctNum : null,
            pctWidth: `${Math.max(0, Math.min(100, Number.isFinite(pctNum) ? pctNum : 0))}%`,
            pointsText,
            issueRows,
            unalignedParts: comp?.unalignedParts ?? 0,
            unalignedTier: comp?.unalignedTier ?? 'ok',
            prevDelta: (() => {
                const prevSnap = prevOfficial.value?.snapshot
                const prevConv = prevSnap?.tabs?.find(t => t.id === 'konversi')?.rows?.find(r => r.label.toLowerCase() === id)
                const prevPct = prevConv?.points ? Number(String(prevConv.points).replace(',', '.').replace('%', '')) : prevComputedScore.value?.components?.find(c => c.id === id)?.konversi
                if (!Number.isFinite(pctNum) || !Number.isFinite(prevPct)) return null
                const diff = Math.round((pctNum - prevPct) * 100) / 100
                return { value: diff, text: `${diff > 0 ? '+' : ''}${diff.toFixed(2).replace('.', ',')} pp` }
            })()
        }
    })
})
const hasIssue = row => row.details.some(detail => row.headers.some((header, i) => (officialCount(header, detail.values[i]) ?? 0) > 0))
const hasLoss = row => lostPointsFor(row.label) > 0
const issueCount = computed(() => rows.value.filter(hasIssue).length)
const lostCount = computed(() => active.value === 'konversi' ? 0 : rows.value.filter(hasLoss).length)
const elementParity = (tabId, label) => computedScore.value?.components.find(item => item.id === tabId)?.elements.find(item => item.label === label)?.parity ?? null
const partParity = (tabId, label, index) => elementParity(tabId, label)?.parts?.[index] ?? null
const isUnaligned = (tabId, row) => Boolean(elementParity(tabId, row.label) && !elementParity(tabId, row.label).aligned)
const unalignedCount = computed(() => active.value === 'konversi' ? 0 : rows.value.filter(row => isUnaligned(active.value, row)).length)
const siteLevelLabels = new Set([
    'rilis versi sipp',
    'kesesuaian kode satker nomor perkara',
    'pelaksanaan sinkronisasi sipp web',
    'sinkronisasi sipp web',
    'pelaksanaan sinkronisasi sipp ke data center mari',
    'sinkronisasi sipp ke data center mari',
    'verifikasi dokumen elektronik elitigasi',
    'verifikasi dokumen elektronik e-litigasi'
])
const isSiteLevel = (row) => siteLevelLabels.has(normalizeMisLabel(row?.label))
const firstAuditDetail = (row) => {
    if (!Array.isArray(row?.details)) return null
    for (let i = 0; i < row.details.length; i++) {
        const detail = row.details[i]
        const cellIdx = (row.headers || []).findIndex((h, idx) => /^tidak$/i.test(h?.trim() ?? '') && cellNumber(detail.values?.[idx]) !== null)
        const fallbackIdx = (detail.values || []).findIndex(v => cellNumber(v) !== null)
        const targetIdx = cellIdx >= 0 ? cellIdx : fallbackIdx
        if (targetIdx >= 0) {
            return { detail, index: i, count: officialCount(row.headers[targetIdx], detail.values[targetIdx]) }
        }
    }
    return null
}
const formatPointsPill = (row) => {
    const el = computedElement(row?.label)
    const loss = lostPointsFor(row?.label)
    const ratio = el && el.denominator > 0
        ? `${formatScoreNum(el.points)}/${formatScoreNum(el.denominator)}`
        : (row?.points ? formatScoreNum(row.points) : '—')
    // Satu pill: poin hilang di depan, rasio sebagai konteks.
    return loss > 0 ? `−${formatLoss(loss)} poin · ${ratio}` : ratio
}
const visibleRows = computed(() => {
    if (active.value === 'konversi') return rows.value
    let list = rows.value
    if (filterMode.value === 'issues') list = list.filter(hasIssue)
    else if (filterMode.value === 'lost') list = list.filter(hasLoss)
    else if (filterMode.value === 'unaligned') list = list.filter(row => isUnaligned(active.value, row))
    const q = indicatorQuery.value.trim().toLowerCase()
    if (q) list = list.filter(row => String(row.label || '').toLowerCase().includes(q))
    if (sortByLoss.value) {
        return [...list].sort((a, b) => lostPointsFor(b.label) - lostPointsFor(a.label))
    }
    return list
})
const percent = value => `${String(value).replace('.', ',').replace(/\s*%$/, '')}%`
const computedFor = label => computedScore.value?.components.find(item => item.id === String(label).toLowerCase()) ?? null
const cellNumber = value => {
    const text = String(value ?? '').trim()
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(text)) return null
    const number = Number(text.replaceAll('.', ''))
    return Number.isSafeInteger(number) ? number : null
}
function tabPercent(id) {
    // Satu sumber angka: baris konversi resmi. Hitung ulang hanya muncul di tab Konversi.
    if (id === 'konversi') {
        if (implementationScore.value) return percent(implementationScore.value)
        return computedScore.value?.total != null ? percent(String(computedScore.value.total)) : null
    }
    const item = aspectSummaries.value.find(entry => entry.id === id)
    return item && item.pctText !== '—' ? item.pctText : null
}
const computedElement = label => computedScore.value?.components.flatMap(item => item.elements).find(item => item.label === label) ?? null
function calcText(label) {
    const element = computedElement(label)
    if (!element) return null
    const parts = [`bobot ${element.weight}`, `poin ${element.points}`]
    parts.push(element.denominator > 0 ? `penyebut ${element.denominator}` : 'tidak masuk penyebut')
    if (element.alwaysCounted && element.activeParts === 0) parts.push('unsur wajib walau tanpa data')
    if (element.weightOverridden) parts.push('bobot mengikuti hitungan EIS, bukan teks indikator')
    return parts.join(' · ')
}
let officialRequest
let localRequest

const drawer = ref(null)
const selection = shallowRef(null)
const result = shallowRef(null)
const checking = ref(false)
const evidence = shallowRef(null)
const localContext = computed(() => result.value?.context)
const localCompare = computed(() => {
    const context = localContext.value
    if (!selection.value || !['compliance', 'bas', 'witness'].includes(context?.kind)) return null
    // Jumlah EIS = perkara/BAS/saksi yang dinilai; yang belum bisa dinilai dilaporkan terpisah.
    const local = context.kind === 'bas'
        ? (() => {
            const invalid = context.summary.invalidCounted ?? context.summary.futureSessions ?? 0
            return {
                jumlah: context.summary.counted ?? 0,
                sesuai: Math.max(0, (context.summary.counted ?? 0) - invalid),
                tidak: invalid,
                belum: context.summary.uploadUnknown ?? 0
            }
        })()
        : context.kind === 'witness'
            ? (() => {
                const cohort = context.cohort ?? {}
                return {
                    jumlah: cohort.total ?? 0,
                    sesuai: cohort.sesuai ?? cohort.recorded ?? 0,
                    tidak: cohort.tidak ?? Math.max(0, (cohort.total ?? 0) - (cohort.recorded ?? 0)),
                    belum: 0
                }
            })()
            : (() => {
                const counts = context.counts ?? {}
                return {
                    jumlah: (counts.matched ?? 0) + (counts.review ?? 0),
                    sesuai: counts.matched ?? 0,
                    tidak: counts.review ?? 0,
                    belum: counts.unknown ?? 0
                }
            })()
    const official = new Map(selection.value.metrics.map(metric => [metric.label.trim().toLowerCase(), metric.value]))
    const read = key => {
        const value = official.get(key)
        return value === undefined || value === '' || value === '—' ? null : Number(String(value).replaceAll('.', ''))
    }
    const eis = { jumlah: read('jumlah'), sesuai: read('sesuai'), tidak: read('tidak') }
    const rows = []
    if (eis.jumlah !== null) rows.push({ label: 'Jumlah', eis: eis.jumlah, local: local.jumlah })
    if (eis.sesuai !== null) rows.push({ label: 'Sesuai', eis: eis.sesuai, local: local.sesuai })
    if (eis.tidak !== null) rows.push({ label: 'Tidak', eis: eis.tidak, local: local.tidak })
    const differing = rows.filter(row => row.eis !== row.local)
    const blank = eis.jumlah === null && eis.sesuai === null && eis.tidak === null
    const behindMis = selectionMisTables.value.filter(t => t.state === 'behind').map(t => t.tabel)
    const excessMis = selectionMisTables.value.filter(t => t.state === 'excess')
    const allMisOk = selectionMisTables.value.length > 0 && selectionMisTables.value.every(t => t.state === 'ok' || t.state === 'known_bug')
    const populationComplete = eis.jumlah === null || local.jumlah >= eis.jumlah
    const localBetter = populationComplete && ((eis.tidak !== null && local.tidak < eis.tidak) || (eis.sesuai !== null && local.sesuai > eis.sesuai))
    const fixedAfterSnap = context.kind === 'bas'
        ? (context.summary?.uploadedAfterSnapshot ?? 0)
        : context.kind === 'witness'
            ? (context.cohort?.recordedAfterSnapshotCount ?? 0)
            : (context.fixedAfterSnapshotCount ?? 0)
    const fixedAfterSnapCases = context.kind === 'bas'
        ? (context.rows || []).filter(r => r.uploadedAfterSnapshot).map(r => r.nomorPerkara)
        : context.kind === 'witness'
            ? (context.cohort?.rows || []).filter(r => r.recordedAfterSnapshot).map(r => r.nomorPerkara)
            : (context.rows || []).filter(r => r.updatedAfterSnapshot && r.state === 'matched').map(r => r.nomorPerkara)
    const snapCaseHint = fixedAfterSnapCases.length
        ? ` (${fixedAfterSnapCases.slice(0, 4).join(', ')}${fixedAfterSnapCases.length > 4 ? ` +${fixedAfterSnapCases.length - 4} lainnya` : ''})`
        : ''
    const matchedAtSnap = fixedAfterSnap > 0 &&
        (eis.jumlah === null || eis.jumlah === local.jumlah) &&
        (eis.tidak === null || local.tidak + fixedAfterSnap === eis.tidak)
    let misVerdict = null
    if (behindMis.length && differing.length) {
        misVerdict = {
            tone: 'warn',
            text: `Penyebab selisih: Tabel MIS (${behindMis.join(', ')}) masih tertinggal (Lokal > Badilum) — kirim ke MIS sekarang agar EIS terbarui.`
        }
    } else if (excessMis.length && differing.length) {
        const detail = excessMis.map(t => `${t.tabel}: Lokal ${t.lokal.toLocaleString('id-ID')} vs Badilum ${t.badilum.toLocaleString('id-ID')}`).join('; ')
        misVerdict = {
            tone: 'warn',
            text: `Penyebab selisih: Tabel MIS (${detail}) memiliki baris berlebih di Badilum — jalankan Reset MIS di menu Monitoring Sinkron.`
        }
    } else if (fixedAfterSnap > 0 && differing.length) {
        misVerdict = {
            tone: 'info',
            text: matchedAtSnap
                ? `Cocok tepat dengan snapshot EIS (${formatShortClock(snapshot.value?.fetchedAt)}): ${fixedAfterSnap} perkara${snapCaseHint} baru diisi/diperbaiki setelah snapshot EIS — tinggal menunggu sinkronisasi MIS & kalkulasi ulang Badilum.`
                : `Di SIPP lokal ${fixedAfterSnap} perkara${snapCaseHint} baru diperbaiki/diinput setelah snapshot EIS (${formatShortClock(snapshot.value?.fetchedAt)}); tinggal menunggu sinkronisasi MIS & kalkulasi ulang Badilum.`
        }
    } else if (local.jumlah === 0 && local.belum > 0 && eis.jumlah !== null && eis.jumlah > 0) {
        misVerdict = {
            tone: 'warn',
            text: `${local.belum} perkara belum bisa dinilai karena tanggal acuan di SIPP masih kosong — buka tab "Belum bisa dinilai" di bawah untuk melihat daftar perkaranya.`
        }
    } else if (allMisOk && localBetter && differing.length) {
        misVerdict = {
            tone: 'info',
            text: 'Data SIPP lokal & MIS sudah hijau; angka resmi Badilum menunggu pembaruan periodik.'
        }
    } else if (eis.jumlah !== null && local.jumlah < eis.jumlah) {
        misVerdict = {
            tone: 'warn',
            text: `Populasi lokal (${local.jumlah}) lebih sedikit dari Jumlah EIS (${eis.jumlah}) — periksa perkara periode ini yang belum memiliki baris entri di SIPP.`
        }
    }
    return {
        rows,
        eis,
        belum: local.belum,
        fixedAfterSnap,
        misVerdict,
        verdict: blank ? 'EIS belum menilai indikator ini pada periode ini.'
            : !rows.length ? 'EIS tidak menampilkan angka pembanding untuk indikator ini.'
            : differing.length ? `${differing.length} angka berbeda dari EIS.`
            : 'Semua angka sama dengan EIS.'
    }
})
const drawerVerdict = computed(() => {
    const compare = localCompare.value
    if (compare) {
        if (compare.misVerdict) return compare.misVerdict
        const differing = compare.rows.filter(row => row.eis !== row.local)
        if (!compare.rows.length) return { tone: 'info', text: 'EIS tidak menampilkan angka pembanding untuk indikator ini.' }
        if (!differing.length) {
            return { tone: 'info', text: compare.belum
                ? `Semua angka sama dengan EIS · ${compare.belum} catatan belum dapat dinilai.`
                : 'Semua angka sama dengan EIS.' }
        }
        const detail = differing.map(row => `${row.label} ${row.local > row.eis ? '+' : ''}${row.local - row.eis}`).join(', ')
        return { tone: 'warn', text: `${differing.length} angka berbeda dari EIS (${detail}).` }
    }
    return null
})
const basComparison = computed(() => {
    const context = result.value?.context
    if (context?.kind !== 'bas') return null
    const summary = context.summary ?? {}
    const notes = []
    if (summary.futureSessions) notes.push(`${summary.futureSessions} BAS diunggah untuk sidang yang belum terlaksana — baris itu yang dinilai Tidak.`)
    if (summary.earlyUploads) notes.push(`${summary.earlyUploads} BAS diunggah sebelum hari sidang — unggah ulang berkas BAS pada jadwal tersebut agar dinilai Sesuai.`)
    if (summary.nonPdf) notes.push(`${summary.nonPdf} berkas bukan PDF.`)
    else if (summary.registered) notes.push('Seluruh BAS terdaftar berformat PDF.')
    return notes.join(' ') || null
})
const witnessComparison = computed(() => {
    const cohort = result.value?.context?.cohort
    if (!cohort || !selection.value) return null
    const counts = new Map(selection.value.metrics.map(metric => [metric.label.toLowerCase(), metric.value]))
    const expected = ['jumlah', 'sesuai', 'tidak'].map(label => {
        const value = counts.get(label)
        return value && /^\d+(?:\.\d{3})*$/.test(value) ? Number(value.replaceAll('.', '')) : null
    })
    if (expected.some(value => value === null)) return null
    const afterSnap = cohort.recordedAfterSnapshotCount ?? 0
    if (expected[0] === cohort.total && afterSnap > 0 && cohort.recorded - afterSnap === expected[1]) {
        const names = (cohort.rows || []).filter(r => r.recordedAfterSnapshot).map(r => r.nomorPerkara).join(', ')
        return `Jumlah cocok tepat dengan snapshot EIS (${cohort.total}): ${afterSnap} perkara${names ? ` (${names})` : ''} baru diinput saksi setelah snapshot EIS diambil — tinggal menunggu sinkronisasi ke web EIS.`
    }
    if (expected[0] === cohort.total && expected[1] === cohort.recorded && expected[2] === cohort.total - cohort.recorded) {
        return 'Jumlah dan rincian lokal cocok dengan EIS. Badilum tidak menampilkan identitas perkaranya.'
    }
    if (expected[0] === cohort.total && cohort.recorded > expected[1]) {
        return `Jumlah perkara cocok dengan EIS (${cohort.total}), dan di SIPP lokal sudah tercatat ${cohort.recorded}/${cohort.total} (${cohort.recorded === cohort.total ? 'sudah lengkap semua, ' : ''}tinggal menunggu sinkronisasi dari SIPP ke web EIS agar angka resmi ikut terbarui).`
    }
    return 'Jumlah pembanding lokal berbeda dari EIS. Angka resmi tetap menjadi acuan.'
})
const localCount = computed(() => {
    const audit = result.value
    if (!audit || !['checked', 'partial'].includes(audit.status)) return null
    const count = audit.findings.length
    if (count > 0 || audit.evaluated > 0) return count
    return audit.status === 'checked' && audit.evaluated == null ? 0 : null
})
let trigger

function closeFindings() {
    localRequest?.abort()
    localRequest = undefined
    if (drawer.value?.open) drawer.value.close()
    trigger?.focus()
    trigger = undefined
    selection.value = null
    evidence.value = null
    waReminderPending.value = null
    waReminderStatus.value = ''
}

let reconcileRequest
async function loadReconcile(refresh = false) {
    if (!snapshot.value || !validPeriod.value) return
    reconcileRequest?.abort()
    const controller = new AbortController()
    reconcileRequest = controller
    reconcileBusy.value = true
    reconcileError.value = ''
    const requestedPeriod = period.value
    try {
        const data = await getEisReconcile(requestedPeriod, refresh, controller.signal)
        if (reconcileRequest === controller && period.value === requestedPeriod) {
            reconcile.value = data
            if (!reconcileScopeTouched.value) {
                reconcileScope.value = (data?.summary?.fixableCount || 0) > 0 ? 'fixable' : 'all'
            }
        }
    } catch (err) {
        if (reconcileRequest === controller && err?.name !== 'AbortError') {
            reconcileError.value = err?.message || 'Gagal memindai perkara SIPP.'
        }
    } finally {
        if (reconcileRequest === controller) reconcileBusy.value = false
    }
}

async function copyMonevSummary() {
    try {
        const text = buildMonevSummaryText({
            periodLabel: periodLabel.value,
            totalScoreText: totalScoreText.value,
            aspectSummaries: aspectSummaries.value,
            lostOpportunities: lostOpportunities.value,
            reconcile: reconcile.value
        })
        await navigator.clipboard.writeText(text)
        copiedMonevSummary.value = true
        window.clearTimeout(monevCopyTimer)
        monevCopyTimer = window.setTimeout(() => { copiedMonevSummary.value = false }, 2500)
    } catch {
        reconcileError.value = 'Clipboard browser tidak dapat diakses.'
    }
}

async function syncMisTableNow(tableName) {
    if (!tableName || misSyncBusyTable.value) return
    misSyncBusyTable.value = tableName
    misSyncMessage.value = ''
    try {
        const res = await fetch(`${API_BASE}/sync-monitor/manual?stage=mis`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stage: 'mis', tables: [tableName] }),
            signal: AbortSignal.timeout(10000)
        })
        const data = await res.json().catch(() => null)
        if (!res.ok) {
            misSyncMessage.value = data?.error || `Gagal memulai sinkron ${tableName}.`
            return
        }
        misSyncMessage.value = `Sinkron parsial tabel ${tableName} dimulai (${data?.id || 'aktif'}). Cek progres di Monitoring Sinkron.`
        window.setTimeout(() => { void loadMisStatus() }, 4000)
    } catch (err) {
        misSyncMessage.value = err?.message || `Gagal memulai sinkron tabel ${tableName}.`
    } finally {
        misSyncBusyTable.value = ''
    }
}

async function sendWaReminder(item, indicatorOverride = null) {
    const nomorPerkara = item?.nomorPerkara
    const indicator = indicatorOverride || item?.label || selection.value?.label || ''
    if (!nomorPerkara || !indicator || waReminderBusy.value) return
    waReminderBusy.value = true
    waReminderStatus.value = ''
    const pin = (waReminderPin.value || getStoredAdminPin() || '').trim()
    try {
        const res = await fetch(`${API_BASE}/sicepu/notify-eis-case`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(pin ? { 'X-SiCepu-Pin': pin } : {})
            },
            body: JSON.stringify({
                nomorPerkara,
                indicator,
                note: item?.note || '',
                ppName: item?.pp || ''
            }),
            signal: AbortSignal.timeout(10000)
        })
        const data = await res.json().catch(() => null)
        if (res.status === 401) {
            waReminderPending.value = { ...item, label: indicator }
            waReminderStatus.value = data?.error || 'Masukkan PIN Admin untuk mengirim pengingat WA.'
            return
        }
        if (!res.ok) {
            waReminderStatus.value = data?.error || `Gagal mengirim pengingat (${res.status}).`
            return
        }
        if (pin) setStoredAdminPin(pin)
        waReminderPending.value = null
        waReminderStatus.value = `Terkirim ke ${data.targetType === 'personal' ? `WA PP (${data.recipientLabel})` : data.recipientLabel} untuk ${nomorPerkara}.`
    } catch (err) {
        waReminderStatus.value = err?.message || 'Gagal menghubungi bot WhatsApp Si Cepu.'
    } finally {
        waReminderBusy.value = false
    }
}

async function loadScore(requestedPeriod, signal) {
    computedScore.value = null
    try {
        const data = await getEisScore(requestedPeriod, signal)
        if (period.value === requestedPeriod) computedScore.value = data
    } catch {
        if (period.value === requestedPeriod) computedScore.value = null
    }
}

async function loadTrend() {
    try {
        trendItems.value = await getEisTrend(new AbortController().signal)
    } catch {
        trendItems.value = []
    }
}

async function loadMisStatus() {
    if (misBusy.value) return
    misBusy.value = true
    try {
        misStatus.value = await getMisStatus(new AbortController().signal)
    } catch (error) {
        misStatus.value = { status: 'unavailable', error: error.message, tables: [] }
    } finally {
        misBusy.value = false
    }
}

async function loadPrevMonthComparison(requestedPeriod, signal) {
    prevOfficial.value = null
    prevComputedScore.value = null
    const prev = previousPeriodOf(requestedPeriod)
    if (!prev) return
    try {
        const [prevData, prevScore] = await Promise.all([
            getOfficialEis(prev, false, signal),
            getEisScore(prev, signal).catch(() => null)
        ])
        if (period.value === requestedPeriod) {
            prevOfficial.value = prevData
            prevComputedScore.value = prevScore
        }
    } catch {
        // Silent fallback if previous month is not cached
    }
}
async function loadOfficial(refresh = false, background = false) {
    officialRequest?.abort()
    officialRequest = undefined
    const requestedPeriod = period.value
    const previous = cache.get(requestedPeriod)
    if (!background) {
        closeFindings()
        official.value = previous ?? null
        reconcile.value = null
        reconcileError.value = ''
        busy.value = validPeriod.value
    }
    if (!validPeriod.value) return

    const controller = new AbortController()
    officialRequest = controller
    try {
        const data = await getOfficialEis(requestedPeriod, refresh, controller.signal)
        if (officialRequest !== controller) return
        const received = data.snapshot?.period === requestedPeriod ? data.snapshot : null
        if (data.status === 'ready' && !received) throw new Error('Snapshot periode yang dipilih tidak diterima.')
        official.value = { ...data, snapshot: received ?? previous?.snapshot ?? null }
        void loadScore(requestedPeriod, controller.signal)
        void loadPrevMonthComparison(requestedPeriod, controller.signal)
        if (official.value.snapshot && (!reconcile.value || reconcile.value.period !== requestedPeriod || refresh)) {
            void loadReconcile(Boolean(refresh))
        }
    } catch (error) {
        if (officialRequest !== controller) return
        official.value = {
            status: 'unavailable',
            snapshot: previous?.snapshot ?? null,
            attemptedAt: previous?.attemptedAt,
            error: error.name === 'TimeoutError' ? 'Permintaan melebihi batas waktu.' : error.message
        }
    } finally {
        if (officialRequest === controller) {
            officialRequest = undefined
            cache.set(requestedPeriod, official.value)
            busy.value = false
        }
    }
}

function handleTabKeys(event, index) {
    const aspectIds = aspectSummaries.value.map(item => item.id)
    if (!aspectIds.length) return
    const targets = { Home: 0, End: aspectIds.length - 1, ArrowLeft: (index + aspectIds.length - 1) % aspectIds.length, ArrowRight: (index + 1) % aspectIds.length }
    if (!Object.hasOwn(targets, event.key)) return
    event.preventDefault()
    const tabId = aspectIds[targets[event.key]]
    active.value = tabId
    document.getElementById(`eis-tab-${tabId}`)?.focus()
}

function officialCount(header, value) {
    if (!/^tidak$/i.test(header?.trim() ?? '')) return null
    const text = String(value).trim()
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(text)) return null
    const number = Number(text.replaceAll('.', ''))
    return Number.isSafeInteger(number) ? number : null
}

// Hanya angka Tidak yang bisa dibuka: satu tujuan per baris, bukan tiga tombol ke panel yang sama.
const isIssueCell = (header, value) => (officialCount(header, value) ?? 0) > 0

async function fetchCurrentFindings() {
    if (!selection.value) return
    localRequest?.abort()
    const controller = new AbortController()
    localRequest = controller
    const requestedPeriod = period.value
    const asOf = drawerAsOfSnapshot.value && snapshot.value?.fetchedAt
        ? snapshot.value.fetchedAt.slice(0, 10)
        : undefined
    checking.value = true
    result.value = null
    try {
        const audit = await getEisFindings(requestedPeriod, selection.value.label, selection.value.detailIndex ?? 0, controller.signal, { asOf })
        if (localRequest === controller) result.value = audit
    } catch {
        if (localRequest === controller) {
            result.value = { status: 'unavailable', sshUnavailable: true, findings: [], reason: 'Hasil pemeriksaan lokal tidak dapat dimuat.' }
        }
    } finally {
        if (localRequest === controller) checking.value = false
    }
}

function toggleDrawerAsOf() {
    drawerAsOfSnapshot.value = !drawerAsOfSnapshot.value
    void fetchCurrentFindings()
}

async function openFindings(event, row, detail, index, count) {
    // Keep the snapshot that supplied this detail index fixed while auditing it.
    officialRequest?.abort()
    officialRequest = undefined
    localRequest?.abort()
    trigger = event.currentTarget
    drawerAsOfSnapshot.value = false
    mobileTechOpen.value = typeof window === 'undefined' ? true : window.innerWidth > 640
    waReminderPending.value = null
    waReminderStatus.value = ''
    selection.value = {
        label: row.label, detail: detail.label, detailIndex: index, count, points: row.points,
        description: row.details.length === 1 && row.description !== detail.label ? row.description : '',
        calc: calcText(row.label),
        metrics: row.headers.map((header, i) => ({ label: header, value: detail.values[i] || '—' }))
    }
    evidence.value = null
    result.value = null
    checking.value = true
    drawer.value.showModal()
    await fetchCurrentFindings()
}

watch([period, active], () => {
    const query = { ...route.query }
    if (period.value) query.period = period.value
    if (active.value) query.tab = active.value
    router.replace({ query })
})
watch(period, () => {
    reconcileScopeTouched.value = false
    loadOfficial()
}, { immediate: true, flush: 'sync' })
// Read the backend snapshot only; scheduled and startup syncs run on the server.
const snapshotPollInterval = 60_000
let snapshotPoll
function pollSnapshot() {
    if (document.visibilityState === 'visible' && !officialRequest && !selection.value && validPeriod.value) {
        void loadOfficial(false, true)
    }
}
function onExternalSippSynced() {
    if (document.visibilityState === 'visible') {
        pollSnapshot()
        void loadMisStatus()
        if (insightPanel.value === 'cases' && snapshot.value && !reconcileBusy.value) {
            void loadReconcile(true)
        }
    }
}

function onDocClickExport(event) {
    if (exportMenuOpen.value && exportMenuRef.value && !exportMenuRef.value.contains(event.target)) {
        exportMenuOpen.value = false
    }
    if (mobileMoreOpen.value && mobileMoreRef.value && !mobileMoreRef.value.contains(event.target)) {
        mobileMoreOpen.value = false
    }
}
function onKeydownExport(event) {
    if (event.key === 'Escape') {
        exportMenuOpen.value = false
        mobileMoreOpen.value = false
    }
}
function onCmdAction(event) {
    if (event?.detail === 'eis-reconcile') {
        insightPanel.value = 'cases'
        if (snapshot.value) void loadReconcile(true)
    }
}
async function syncSwitchSlider(containerRef, targetRef) {
    await nextTick()
    const el = containerRef.value
    if (!el) {
        targetRef.value = { left: 0, width: 0, visible: false }
        return
    }
    const activeBtn = el.querySelector('button[aria-pressed="true"]')
    if (!activeBtn) {
        targetRef.value = { left: 0, width: 0, visible: false }
        return
    }
    targetRef.value = {
        left: activeBtn.offsetLeft,
        width: activeBtn.offsetWidth,
        visible: true
    }
}
watch(eisSwitchRef, el => {
    if (el) {
        eisTabsResizeObserver?.observe(el)
        void syncSwitchSlider(eisSwitchRef, eisSwitchSlider)
    }
})
watch(reconcileSwitchRef, el => {
    if (el) {
        eisTabsResizeObserver?.observe(el)
        void syncSwitchSlider(reconcileSwitchRef, reconcileSwitchSlider)
    }
})
watch([filterMode, active, () => snapshot.value?.period], () => {
    void syncSwitchSlider(eisSwitchRef, eisSwitchSlider)
})
watch([reconcileScope, insightPanel, () => reconcile.value?.allFindings?.length], () => {
    void syncSwitchSlider(reconcileSwitchRef, reconcileSwitchSlider)
})
onMounted(() => {
    if (typeof ResizeObserver !== 'undefined') {
        eisTabsResizeObserver = new ResizeObserver(() => {
            void syncSwitchSlider(eisSwitchRef, eisSwitchSlider)
            void syncSwitchSlider(reconcileSwitchRef, reconcileSwitchSlider)
        })
        if (eisSwitchRef.value) eisTabsResizeObserver.observe(eisSwitchRef.value)
        if (reconcileSwitchRef.value) eisTabsResizeObserver.observe(reconcileSwitchRef.value)
    }
    void syncSwitchSlider(eisSwitchRef, eisSwitchSlider)
    void syncSwitchSlider(reconcileSwitchRef, reconcileSwitchSlider)
    if (typeof document !== 'undefined' && document.fonts?.ready) {
        document.fonts.ready.then(() => {
            void syncSwitchSlider(eisSwitchRef, eisSwitchSlider)
        }).catch(() => {})
    }
    void loadTrend()
    void loadMisStatus()
    snapshotPoll = window.setInterval(pollSnapshot, snapshotPollInterval)
    ageTimer = window.setInterval(() => { nowTick.value = Date.now() }, 60_000)
    document.addEventListener('visibilitychange', pollSnapshot)
    document.addEventListener('click', onDocClickExport)
    document.addEventListener('keydown', onKeydownExport)
    window.addEventListener('sipp-synced', onExternalSippSynced)
    window.addEventListener('ns-cmd-action', onCmdAction)
})
onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
        window.clearTimeout(monevCopyTimer)
    }
    if (scoreAnimFrame) cancelAnimationFrame(scoreAnimFrame)
    window.clearInterval(snapshotPoll)
    window.clearInterval(ageTimer)
    document.removeEventListener('visibilitychange', pollSnapshot)
    document.removeEventListener('click', onDocClickExport)
    document.removeEventListener('keydown', onKeydownExport)
    window.removeEventListener('sipp-synced', onExternalSippSynced)
    window.removeEventListener('ns-cmd-action', onCmdAction)
    officialRequest?.abort()
    officialRequest = undefined
    reconcileRequest?.abort()
    reconcileRequest = undefined
    eisTabsResizeObserver?.disconnect()
    eisTabsResizeObserver = null
    localRequest?.abort()
    localRequest = undefined
})
</script>

<template>
    <section class="eis-page" aria-labelledby="eis-heading">
        <header class="eis-hero" :class="{ 'ns-radar-scan-active': busy || reconcileBusy }">
            <div class="eis-hero-top">
                <CourtFacadeArt class="eis-hero-art" :active="busy || reconcileBusy" />
                <div class="eis-hero-copy">
                    <h1 id="eis-heading" class="ns-title-kinetic">Monitoring EIS</h1>
                    <p class="eis-hero-sub">Pengadilan Negeri Natuna <span aria-hidden="true">·</span> PT Kepulauan Riau</p>
                </div>
                <div v-if="totalScoreText" class="eis-score">
                    <div class="eis-score-gauge" aria-hidden="true">
                        <svg viewBox="0 0 72 72" width="68" height="68" class="eis-gauge-svg">
                            <circle
                                cx="36"
                                cy="36"
                                r="28"
                                fill="none"
                                class="eis-gauge-track"
                                stroke-width="5.5"
                                stroke-linecap="butt"
                                :stroke-dasharray="scoreArcDasharray"
                            />
                            <circle
                                cx="36"
                                cy="36"
                                r="28"
                                fill="none"
                                class="eis-gauge-fill"
                                stroke-width="5.5"
                                stroke-linecap="butt"
                                :stroke-dasharray="scoreArcDasharray"
                                :stroke-dashoffset="scoreArcFillDashoffset"
                            />
                            <circle cx="36" cy="36" r="21.5" fill="none" class="eis-gauge-tick-ring" stroke-width="1.2" stroke-dasharray="2 5.5" />
                        </svg>
                        <span class="eis-gauge-core">EIS</span>
                        <span :key="`shock-${totalScoreText}`" class="eis-gauge-shock" />
                    </div>
                    <div class="eis-score-meta">
                        <span class="eis-score-label">Implementasi SIPP <span aria-hidden="true">·</span> {{ periodLabel }}</span>
                        <strong class="eis-score-value">
                            <AnimatedNumber v-if="totalScoreNum !== null && Number.isFinite(totalScoreNum)" :value="totalScoreNum" :decimals="2" decimal-comma suffix="%" />
                            <template v-else>{{ totalScoreText }}</template>
                        </strong>
                        <div class="eis-score-subline">
                            <span v-if="prevMonthDelta" class="eis-score-mom ns-angled-stamp" :data-trend="prevMonthDelta.value > 0 ? 'up' : prevMonthDelta.value < 0 ? 'down' : 'flat'">
                                {{ prevMonthDelta.text }}
                            </span>
                        </div>
                        <div class="eis-score-bar" aria-hidden="true">
                            <span class="ns-telemetry-fill" :style="{ transform: `scaleX(${Math.max(0, Math.min(1, Number(animatedScore ?? totalScoreNum ?? 0) / 100))})` }"></span>
                        </div>
                    </div>
                </div>
            </div>
            <div v-if="snapshot" class="eis-pillars" role="tablist" aria-label="Aspek penilaian EIS">
                <div
                    v-for="(item, idx) in aspectSummaries"
                    :id="`eis-tab-${item.id}`"
                    :key="item.id"
                    class="eis-pillar is-clickable"
                    :class="{ 'is-active': active === item.id }"
                    role="tab"
                    :aria-selected="active === item.id"
                    :aria-controls="`eis-panel-${item.id}`"
                    :tabindex="active === item.id ? 0 : -1"
                    :title="`Lihat rincian ${item.label}`"
                    @click="active = item.id"
                    @keydown="handleTabKeys($event, idx)"
                    @keydown.enter.prevent="active = item.id"
                    @keydown.space.prevent="active = item.id"
                >
                    <div class="eis-pillar-inner">
                        <div class="eis-pillar-head">
                            <span class="eis-pillar-name">{{ item.label }}</span>
                            <span v-if="item.issueRows" class="eis-pillar-issue">
                                <span class="eis-pillar-issue-full">{{ item.issueRows }} Tidak Sesuai</span>
                                <span class="eis-pillar-issue-short" :aria-label="`${item.issueRows} tidak sesuai`">● {{ item.issueRows }}</span>
                            </span>
                        </div>
                        <strong class="eis-pillar-pct">
                            <AnimatedNumber v-if="item.pctNum !== null" :value="item.pctNum" :decimals="2" decimal-comma suffix="%" />
                            <template v-else>{{ item.pctText }}</template>
                        </strong>
                        <span v-if="item.prevDelta" class="eis-pillar-pts">
                            <span class="eis-pillar-mom" :data-trend="item.prevDelta.value > 0 ? 'up' : item.prevDelta.value < 0 ? 'down' : 'flat'">{{ item.prevDelta.text }}</span>
                        </span>
                        <span class="eis-pillar-bar" aria-hidden="true"><span class="ns-telemetry-fill" :style="{ transform: `scaleX(${Math.max(0, Math.min(1, parseFloat(item.pctWidth) / 100 || 0))})`, transitionDelay: `${idx * 45}ms` }"></span></span>
                    </div>
                </div>
            </div>
        </header>

        <div class="eis-toolbar">
            <div class="eis-controls">
                <div class="eis-period-wrap">
                    <span class="eis-period-caption">Periode (WIB)</span>
                    <div class="eis-period-picker" role="group" aria-label="Pilih periode bulan">
                        <button
                            type="button"
                            class="eis-period-step"
                            aria-label="Bulan sebelumnya"
                            title="Bulan sebelumnya"
                            @click="stepPeriod(-1)"
                        >
                            ‹
                        </button>
                        <div class="eis-period-center">
                            <button
                                type="button"
                                class="eis-period-label-btn"
                                :title="`Klik untuk memilih bulan (${periodLabel})`"
                                @click="openMonthPicker"
                            >
                                <span>{{ periodLabel }}</span>
                                <span class="eis-period-caret" aria-hidden="true">▾</span>
                            </button>
                            <input
                                id="eis-month"
                                ref="monthInputRef"
                                v-model="period"
                                type="month"
                                :max="defaultPeriod"
                                class="eis-period-native"
                                aria-label="Periode bulan (WIB)"
                                required
                            >
                        </div>
                        <button
                            type="button"
                            class="eis-period-step"
                            :disabled="period >= defaultPeriod"
                            aria-label="Bulan berikutnya"
                            title="Bulan berikutnya"
                            @click="stepPeriod(1)"
                        >
                            ›
                        </button>
                    </div>
                </div>
                <button type="button" class="eis-primary" :disabled="busy || !validPeriod" @click="loadOfficial(true)">
                    <span v-if="busy" class="eis-spinner" aria-hidden="true" />
                    <span class="eis-btn-label-full">{{ busy ? 'Memuat EIS…' : 'Muat ulang EIS' }}</span>
                    <span class="eis-btn-label-short">{{ busy ? 'Memuat…' : 'Muat Ulang' }}</span>
                </button>
                <button v-if="snapshot" type="button" class="eis-secondary eis-desktop-only-ctrl" :disabled="reconcileBusy" @click="loadReconcile(true)">
                    <span v-if="reconcileBusy" class="eis-micro-spinner" aria-hidden="true" />
                    {{ reconcileBusy ? 'Memindai SIPP…' : 'Pindai Perkara SIPP' }}
                </button>
                <div v-if="snapshot" ref="exportMenuRef" class="eis-export-wrap eis-desktop-only-ctrl">
                    <button
                        type="button"
                        class="eis-secondary eis-export-trigger"
                        :class="{ 'is-open': exportMenuOpen }"
                        aria-haspopup="menu"
                        :aria-expanded="exportMenuOpen"
                        @click.stop="exportMenuOpen = !exportMenuOpen"
                    >
                        <span>{{ copiedMonevSummary ? 'Tersalin!' : 'Ekspor' }}</span>
                        <span class="eis-period-caret" aria-hidden="true">▾</span>
                    </button>
                    <Transition name="ns-pop">
                        <div v-if="exportMenuOpen" class="eis-export-popover" role="menu">
                            <button type="button" class="eis-export-item" role="menuitem" @click="copyMonevSummary(); exportMenuOpen = false">
                                Salin Ringkasan Monev
                            </button>
                            <a :href="exportFindingsUrl" class="eis-export-item" role="menuitem" download @click="exportMenuOpen = false">
                                Unduh Temuan CSV
                            </a>
                        </div>
                    </Transition>
                </div>
                <div v-if="snapshot" ref="mobileMoreRef" class="eis-export-wrap eis-mobile-more-wrap">
                    <button
                        type="button"
                        class="eis-secondary eis-mobile-more-btn"
                        aria-label="Aksi lainnya"
                        aria-haspopup="menu"
                        :aria-expanded="mobileMoreOpen"
                        @click.stop="mobileMoreOpen = !mobileMoreOpen"
                    >
                        ⋯
                    </button>
                    <Transition name="ns-pop">
                        <div v-if="mobileMoreOpen" class="eis-export-popover" role="menu">
                            <button type="button" class="eis-export-item" role="menuitem" :disabled="reconcileBusy" @click="loadReconcile(true); mobileMoreOpen = false">
                                {{ reconcileBusy ? 'Memindai SIPP…' : 'Pindai Perkara SIPP' }}
                            </button>
                            <button type="button" class="eis-export-item" role="menuitem" @click="copyMonevSummary(); mobileMoreOpen = false">
                                {{ copiedMonevSummary ? 'Ringkasan Tersalin!' : 'Salin Ringkasan Monev' }}
                            </button>
                            <a :href="exportFindingsUrl" class="eis-export-item" role="menuitem" download @click="mobileMoreOpen = false">
                                Unduh Temuan CSV
                            </a>
                        </div>
                    </Transition>
                </div>
            </div>
            <div
                class="eis-source"
                :data-state="official?.status"
                :title="!validPeriod ? 'Pilih satu bulan' : `${officialStatus[official?.status] || ''}${snapshot ? ` · Diambil dari Badilum ${formatTime(snapshot.fetchedAt)}` : ''}`"
            >
                <span class="eis-source-dot" aria-hidden="true" />
                <span class="eis-source-inline" aria-live="polite">
                    <strong v-if="busy">Memuat Badilum…</strong>
                    <strong v-else-if="!validPeriod">Pilih bulan</strong>
                    <strong v-else-if="snapshot">Badilum · {{ formatShortClock(snapshot.fetchedAt) }}</strong>
                    <strong v-else>{{ officialStatus[official?.status] }}</strong>
                </span>
                <span v-if="snapshotAge" class="eis-age" :data-stale="snapshotAge.stale">
                    · {{ snapshotAge.text }}
                </span>
            </div>
        </div>
        <button
            v-if="mobileAlertCount > 0"
            type="button"
            class="eis-mobile-alert-toggle"
            :aria-expanded="mobileAlertsOpen"
            @click="mobileAlertsOpen = !mobileAlertsOpen"
        >
            <span><strong>{{ mobileAlertCount }}</strong> catatan &amp; perubahan penting</span>
            <span class="eis-mobile-alert-cta">{{ mobileAlertsOpen ? 'Tutup ▴' : 'Lihat ▾' }}</span>
        </button>

        <div class="eis-alert-stack" :class="{ 'is-mobile-open': mobileAlertsOpen }">
        <Transition name="eis-reveal">
            <div v-if="versionAlert" class="eis-version-banner" role="status">
                <div class="eis-version-title">
                    <span class="eis-alert-pill">Versi SIPP</span>
                    <strong>{{ versionAlert.label }} bernilai 0 (−{{ formatLoss(versionAlert.lostPoints) }} poin<template v-if="versionAlert.totalImpactPp"> / −{{ formatLoss(versionAlert.totalImpactPp) }} pp total</template>)</strong>
                </div>
                <span class="eis-version-meta">Terpasang <code>{{ versionAlert.installed }}</code> · Rilis terbaru Badilum <code>{{ versionAlert.latest }}</code></span>
            </div>
        </Transition>

        <Transition name="eis-reveal">
            <div v-if="computedScore?.snapshotDiff?.changes?.length" class="eis-diff-banner" role="status">
                <div class="eis-diff-head">
                    <span class="eis-alert-pill" :data-tone="computedScore.snapshotDiff.totalDeltaPp >= 0 ? 'up' : 'down'">Perubahan Harian</span>
                    <strong>
                        Sejak snapshot {{ formatShortClock(computedScore.snapshotDiff.previousFetchedAt) }}:
                        <template v-if="computedScore.snapshotDiff.totalDeltaPp !== null && computedScore.snapshotDiff.totalDeltaPp !== 0">
                            Implementasi SIPP {{ computedScore.snapshotDiff.totalDeltaPp > 0 ? '+' : '' }}{{ formatLoss(computedScore.snapshotDiff.totalDeltaPp) }} pp ·
                        </template>
                        {{ computedScore.snapshotDiff.changes.length }} indikator berubah
                    </strong>
                    <button
                        type="button"
                        class="eis-diff-more-btn eis-diff-toggle-btn"
                        :aria-expanded="diffChipsOpen"
                        @click="diffChipsOpen = !diffChipsOpen"
                    >
                        {{ diffChipsOpen ? 'Sembunyikan ▴' : 'Lihat rincian ▾' }}
                    </button>
                </div>
                <div v-if="diffChipsOpen" class="eis-diff-chips">
                    <span v-for="ch in (showAllDiffChips ? computedScore.snapshotDiff.changes : computedScore.snapshotDiff.changes.slice(0, 4))" :key="`${ch.tabId}-${ch.label}`" class="eis-diff-chip" :data-dir="ch.direction">
                        {{ ch.label }}
                        <template v-if="ch.tidakBefore !== null && ch.tidakAfter !== null && ch.tidakBefore !== ch.tidakAfter">
                            (Tidak {{ ch.tidakBefore }} → {{ ch.tidakAfter }})
                        </template>
                        <template v-else-if="ch.pointsBefore !== null && ch.pointsAfter !== null">
                            ({{ formatScoreNum(ch.pointsBefore) }} → {{ formatScoreNum(ch.pointsAfter) }} poin)
                        </template>
                    </span>
                    <button
                        v-if="computedScore.snapshotDiff.changes.length > 4"
                        type="button"
                        class="eis-diff-more-btn"
                        @click="showAllDiffChips = !showAllDiffChips"
                    >
                        {{ showAllDiffChips ? 'Ringkas' : `+${computedScore.snapshotDiff.changes.length - 4} lainnya` }}
                    </button>
                </div>
            </div>
        </Transition>

        <div v-if="waReminderStatus && !waReminderPending" class="eis-wa-bar" role="status">
            <span>{{ waReminderStatus }}</span>
        </div>

        <div v-if="misSyncMessage" class="eis-wa-bar" role="status">{{ misSyncMessage }}</div>
        </div>

        <div v-if="waReminderPending" class="eis-wa-bar" role="status">
            <span>{{ waReminderStatus }}</span>
            <div class="eis-wa-pin-form">
                <input v-model="waReminderPin" type="password" autocomplete="off" placeholder="PIN Admin" aria-label="PIN Admin Si Cepu">
                <button type="button" class="eis-secondary" :disabled="waReminderBusy || !waReminderPin.trim()" @click="sendWaReminder(waReminderPending)">Kirim WA</button>
                <button type="button" class="eis-secondary" @click="waReminderPending = null; waReminderStatus = ''">Batal</button>
            </div>
        </div>

        <div class="eis-insight-strip" aria-label="Panel analisis EIS dan MIS">
            <button type="button" class="eis-insight-btn" :class="{ 'is-active': insightPanel === 'cases', 'is-alert': (reconcile?.summary?.fixableCount || 0) > 0 }" :aria-expanded="insightPanel === 'cases'" @click="toggleInsight('cases')">
                <span>Lacak Temuan</span>
                <span v-if="reconcileBusy" class="eis-micro-spinner" aria-hidden="true" />
                <strong v-else-if="reconcile?.summary">
                    {{ reconcile.summary.totalFindings }} ({{ reconcile.summary.fixableCount }} aktif)
                </strong>
                <strong v-else>Pindai</strong>
            </button>
            <button type="button" class="eis-insight-btn" :class="{ 'is-active': insightPanel === 'mis', 'is-alert': misIssueCount > 0 }" :aria-expanded="insightPanel === 'mis'" @click="toggleInsight('mis')">
                <span>Status MIS</span>
                <span v-if="misBusy" class="eis-micro-spinner" aria-hidden="true" />
                <strong v-if="misBusy">Memuat…</strong>
                <strong v-else-if="misStatus?.status === 'ready'">
                    {{ misIssueCount > 0 ? `${misIssueCount} selisih` : `${misStatus.summary.ok}/${misStatus.summary.total} Hijau` }}
                </strong>
                <strong v-else>Offline</strong>
            </button>
            <button type="button" class="eis-insight-btn" :class="{ 'is-active': insightPanel === 'whatif' }" :aria-expanded="insightPanel === 'whatif'" @click="toggleInsight('whatif')">
                <span>Simulasi Skor</span>
                <strong>{{ lostOpportunities.length }} peluang</strong>
            </button>
            <button type="button" class="eis-insight-btn" :class="{ 'is-active': insightPanel === 'trend' }" :aria-expanded="insightPanel === 'trend'" @click="toggleInsight('trend')">
                <span>Tren Bulanan</span>
                <strong>{{ trendItems.length }} bln</strong>
            </button>
        </div>

        <Transition name="eis-reveal" mode="out-in">
            <div v-if="insightPanel" :key="insightPanel" class="eis-insight-shell">
                <div class="eis-insight-shell-inner">
                    <section v-if="insightPanel === 'cases'" class="eis-insight-card" aria-label="Daftar perkara bermasalah lintas semua aspek EIS">
                <header class="eis-insight-head">
                    <div>
                        <h3>Lacak Perkara Penggerus Poin ({{ periodLabel }})</h3>
                        <p v-if="reconcile?.summary">
                            <strong>{{ reconcile.summary.totalFindings }} temuan</strong> pada <strong>{{ reconcile.summary.uniqueCases }} perkara</strong> ·
                            <span class="eis-sim-gain">{{ reconcile.summary.fixableCount }} bisa diperbaiki</span> ·
                            {{ reconcile.summary.historicalCount }} terlambat historis ·
                            {{ reconcile.summary.fixedWaitingEisCount }} sudah diperbaiki lokal pasca-snapshot ·
                            Kecocokan lokal vs EIS: <strong>{{ reconcile.summary.exactIndicators }}/{{ reconcile.summary.totalEvaluatedIndicators }}</strong> indikator
                        </p>
                        <p v-else-if="reconcileError" class="eis-stage-err">{{ reconcileError }}</p>
                        <p v-else>Klik “Pindai Perkara SIPP” untuk melacak seluruh perkara penyebab nilai Tidak di semua aspek.</p>
                    </div>
                    <div class="eis-insight-actions">
                        <button type="button" class="eis-secondary" :disabled="reconcileBusy || !snapshot" @click="loadReconcile(true)">
                            {{ reconcileBusy ? 'Memindai…' : 'Pindai Ulang SIPP' }}
                        </button>
                    </div>
                </header>
                <div v-if="reconcile?.allFindings?.length" class="eis-reconcile-tools">
                    <input v-model="reconcileSearch" type="search" class="eis-search-input" placeholder="Cari nomor perkara / indikator / PP…" aria-label="Cari di semua temuan">
                    <div ref="reconcileSwitchRef" class="eis-switch" role="group" aria-label="Filter kategori temuan">
                        <span
                            class="eis-switch-glider"
                            :style="{
                                transform: `translateX(${reconcileSwitchSlider.left}px)`,
                                width: `${reconcileSwitchSlider.width}px`,
                                opacity: reconcileSwitchSlider.visible ? 1 : 0
                            }"
                            aria-hidden="true"
                        />
                        <button type="button" :aria-pressed="reconcileScope === 'fixable'" @click="setReconcileScope('fixable')">Bisa Diperbaiki ({{ reconcile.summary.fixableCount }})</button>
                        <button type="button" :aria-pressed="reconcileScope === 'all'" @click="setReconcileScope('all')">Semua ({{ reconcile.allFindings.length }})</button>
                        <button type="button" :aria-pressed="reconcileScope === 'historical'" @click="setReconcileScope('historical')">Terlambat Historis ({{ reconcile.summary.historicalCount }})</button>
                        <button type="button" :aria-pressed="reconcileScope === 'fixed_post'" @click="setReconcileScope('fixed_post')">Sudah Diperbaiki ({{ reconcile.summary.fixedWaitingEisCount }})</button>
                    </div>
                    <select v-if="reconcilePpOptions.length" v-model="reconcilePpFilter" class="eis-pp-select" aria-label="Filter PP">
                        <option value="">Semua PP ({{ reconcilePpOptions.length }})</option>
                        <option v-for="pp in reconcilePpOptions" :key="pp" :value="pp">{{ pp }}</option>
                    </select>
                </div>
                <div v-if="visibleReconcileFindings.length" class="eis-table-scroll">
                    <table class="eis-reconcile-table">
                        <thead>
                            <tr>
                                <th scope="col">Perkara</th>
                                <th scope="col">Aspek &amp; Indikator</th>
                                <th scope="col">Petugas</th>
                                <th scope="col">Status / Selisih</th>
                                <th scope="col">Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="(f, idx) in visibleReconcileFindings.slice(0, 150)" :key="`${f.tabId}-${f.label}-${f.nomorPerkara}-${idx}`">
                                <th scope="row" data-label="Perkara">
                                    <RouterLink v-if="f.id" :to="{ name: 'Data', query: { perkara: f.id, from: 'eis', period, tab: f.tabId } }">{{ f.nomorPerkara }}</RouterLink>
                                    <span v-else>{{ f.nomorPerkara || 'Satker' }}</span>
                                    <small v-if="f.track && f.track !== 'lainnya'" class="eis-track-tag">{{ f.track }}</small>
                                </th>
                                <td data-label="Aspek & Indikator">
                                    <strong style="text-transform: capitalize">{{ f.tabId }}</strong>: {{ f.label }}
                                    <small>{{ f.note }}</small>
                                </td>
                                <td data-label="Petugas">
                                    <span v-if="f.pp">PP: {{ f.pp }}</span>
                                    <small v-if="f.hakim">Hakim: {{ f.hakim }}</small>
                                    <template v-if="!f.pp && !f.hakim">—</template>
                                </td>
                                <td data-label="Status">
                                    <span class="eis-rec-badge" :data-kind="f.state === 'matched' ? 'post' : f.fixable ? 'fixable' : 'hist'">
                                        {{ f.state === 'matched' ? 'Menunggu Update EIS' : f.fixable ? 'Bisa Diperbaiki' : 'Terlambat Historis' }}
                                    </span>
                                    <small v-if="f.deltaBadge">{{ f.deltaBadge }}</small>
                                </td>
                                <td data-label="Aksi">
                                    <button v-if="f.state === 'review' && f.fixable" type="button" class="eis-wa-mini-btn" :disabled="waReminderBusy" @click="sendWaReminder(f)">
                                        Ingatkan WA
                                    </button>
                                    <span v-else class="eis-muted-dash">—</span>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <VictoryClearBanner
                    v-else-if="reconcile?.status && (reconcile?.summary?.totalFindings ?? 0) === 0"
                    compact
                    title="TIDAK ADA TEMUAN PENGURANG SKOR EIS"
                    subtitle="Seluruh perkara aktif pada indikator teraudit telah lengkap di SIPP."
                    stamp="100% TERTIB"
                />
                <p v-else-if="reconcile?.status" class="eis-provenance">Tidak ada perkara yang cocok dengan filter ini.</p>
            </section>

                    <section v-if="insightPanel === 'mis'" class="eis-insight-card" aria-label="Status sinkronisasi MIS">
                <header class="eis-insight-head">
                    <div>
                        <h3>Status Sinkronisasi MIS (<code>192.168.1.2/mis</code>)</h3>
                        <p v-if="misStatus?.status === 'ready'">
                            {{ misStatus.summary.ok }}/{{ misStatus.summary.total }} hijau ·
                            {{ misStatus.summary.behind }} lokal &gt; Badilum ·
                            {{ misStatus.summary.excess }} Badilum &gt; lokal ·
                            {{ misStatus.summary.knownBug }} dikecualikan (bug MIS) ·
                            Remote: <strong>{{ misStatus.remoteStatus }}</strong>
                            <template v-if="misStatus.checkedAt"> · Dicek {{ formatTime(misStatus.checkedAt) }}</template>
                        </p>
                    </div>
                    <div class="eis-insight-actions">
                        <label v-if="misStatus?.tables?.length" class="eis-check-inline">
                            <input v-model="misShowAll" type="checkbox">
                            Tampilkan semua {{ misStatus?.summary?.total ?? 102 }} tabel
                        </label>
                        <button type="button" class="eis-secondary" :disabled="misBusy" @click="loadMisStatus">
                            {{ misBusy ? 'Mengecek…' : 'Cek ulang MIS' }}
                        </button>
                    </div>
                </header>
                <div v-if="visibleMisTables.length" class="eis-table-scroll eis-num-table">
                    <table>
                        <thead>
                            <tr><th scope="col">Tabel MIS</th><th scope="col">Lokal</th><th scope="col">Badilum</th><th scope="col">Selisih</th><th scope="col">Status</th><th scope="col">Selesai</th></tr>
                        </thead>
                        <tbody>
                            <tr v-for="t in visibleMisTables" :key="t.tabel">
                                <th scope="row"><code>{{ t.tabel }}</code></th>
                                <td>{{ t.lokal.toLocaleString('id-ID') }}</td>
                                <td>{{ t.badilum.toLocaleString('id-ID') }}</td>
                                <td>{{ t.diff > 0 ? `+${t.diff.toLocaleString('id-ID')}` : t.diff.toLocaleString('id-ID') }}</td>
                                <td>
                                    <span class="eis-mis-badge" :data-state="t.state">
                                        {{ t.state === 'ok' ? 'Hijau' : t.state === 'behind' ? 'Perlu Sinkron Parsial' : t.state === 'excess' ? 'Badilum > Lokal' : 'Bug MIS (dilewati)' }}
                                    </span>
                                    <button
                                        v-if="t.state === 'behind'"
                                        type="button"
                                        class="eis-mis-sync-btn"
                                        :disabled="misSyncBusyTable === t.tabel"
                                        @click="syncMisTableNow(t.tabel)"
                                    >
                                        {{ misSyncBusyTable === t.tabel ? 'Mengirim…' : 'Kirim Sekarang' }}
                                    </button>
                                </td>
                                <td>{{ t.selesai || '—' }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <p v-else-if="misStatus?.status === 'ready'" class="eis-provenance">Semua tabel aktif sudah sinkron (hijau).</p>
            </section>

                    <section v-if="insightPanel === 'whatif'" class="eis-insight-card" aria-label="Simulasi dampak perbaikan indikator">
                <header class="eis-insight-head">
                    <div>
                        <h3>Simulasi Dampak Skor ("What-If")</h3>
                        <p v-if="simResult">
                            Skor sekarang <strong>{{ formatScoreNum(simResult.baseTotal) }}%</strong> →
                            Simulasi <strong>{{ formatScoreNum(simResult.simulatedTotal) }}%</strong>
                            <span v-if="simResult.deltaPp > 0" class="eis-sim-gain"> (+{{ formatLoss(simResult.deltaPp) }} pp)</span>
                        </p>
                    </div>
                    <div class="eis-insight-actions">
                        <button type="button" class="eis-secondary" @click="selectSimTop3">Pilih Top 3</button>
                        <button type="button" class="eis-secondary" @click="selectSimFixable">Pilih Bisa Diperbaiki</button>
                        <button type="button" class="eis-secondary" :disabled="!selectedSimKeys.length" @click="selectedSimKeys = []">Reset</button>
                    </div>
                </header>
                <div v-if="lostOpportunities.length" class="eis-table-scroll eis-num-table">
                    <table class="eis-sim-table">
                        <thead>
                            <tr><th scope="col">Simulasi</th><th scope="col">Indikator</th><th scope="col">Aspek</th><th scope="col">Status</th><th scope="col">Poin hilang</th><th scope="col">Dampak total</th></tr>
                        </thead>
                        <tbody>
                            <tr v-for="item in lostOpportunities" :key="item.key">
                                <td data-label="Pilih"><input type="checkbox" :checked="selectedSimKeys.includes(item.key)" :aria-label="`Simulasikan ${item.label}`" @change="toggleSimKey(item.key)"></td>
                                <th scope="row" data-label="Indikator">
                                    <button type="button" class="eis-trend-jump" @click="active = item.tabId; insightPanel = ''">{{ item.label }}</button>
                                </th>
                                <td data-label="Aspek" style="text-transform: capitalize">{{ item.tabId }}</td>
                                <td data-label="Status"><span class="eis-rec-badge" :data-kind="item.fixable ? 'fixable' : 'hist'">{{ item.fixLabel }}</span></td>
                                <td data-label="Poin hilang">−{{ formatLoss(item.lostPoints) }} ({{ formatLoss(item.points) }}/{{ formatLoss(item.denominator) }})</td>
                                <td data-label="Dampak"><strong class="eis-sim-gain">+{{ formatLoss(item.totalImpactPp) }} pp</strong> <small>({{ formatScoreNum(item.aspectBefore) }}% → {{ formatScoreNum(item.aspectAfter) }}%)</small></td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <p v-else class="eis-provenance">Tidak ada kehilangan poin pada periode ini.</p>
            </section>

                    <section v-if="insightPanel === 'trend'" class="eis-insight-card" aria-label="Tren skor EIS bulanan">
                <header class="eis-insight-head">
                    <div>
                        <h3>Tren Skor EIS ({{ trendItems.length }} Bulan Tersimpan)</h3>
                        <p>Klik bulan pada grafik atau tabel untuk membuka snapshot periode tersebut.</p>
                    </div>
                </header>
                <EisTrendSection :items="trendItems" :active-period="period" @select-period="period = $event" />
            </section>
                </div>
            </div>
        </Transition>

        <div class="eis-tabs-rail">
            <div class="eis-active-bar">
                <h2 class="eis-active-bar-title">{{ activeTabLabel }}</h2>
                <button
                    id="eis-tab-konversi"
                    type="button"
                    class="eis-konversi-toggle"
                    :class="{ 'is-active': active === 'konversi' }"
                    :aria-pressed="active === 'konversi'"
                    @click="toggleKonversiTab"
                >
                    {{ active === 'konversi' ? '← Kembali ke Indikator' : 'Tabel Konversi' }}
                </button>
            </div>
            <div v-if="snapshot && active !== 'konversi'" class="eis-toolbar-switches">
                <div class="eis-count-inline">{{ visibleRows.length }}{{ visibleRows.length !== rows.length ? `/${rows.length}` : '' }} ind.</div>
                <div class="eis-search-wrap">
                    <input v-model="indicatorQuery" type="search" class="eis-search-input" aria-label="Cari indikator" placeholder="Cari indikator…" @keydown.escape="indicatorQuery = ''">
                    <button
                        v-if="indicatorQuery"
                        type="button"
                        class="eis-search-clear"
                        aria-label="Hapus pencarian indikator"
                        title="Hapus pencarian"
                        @click="indicatorQuery = ''"
                    >×</button>
                </div>
                <div ref="eisSwitchRef" class="eis-switch" role="group" aria-label="Filter indikator resmi">
                    <span
                        class="eis-switch-glider"
                        :style="{
                            transform: `translateX(${eisSwitchSlider.left}px)`,
                            width: `${eisSwitchSlider.width}px`,
                            opacity: eisSwitchSlider.visible ? 1 : 0
                        }"
                        aria-hidden="true"
                    />
                    <button type="button" :aria-pressed="filterMode === 'all'" @click="filterMode = 'all'">Semua</button>
                    <button type="button" :aria-pressed="filterMode === 'lost'" :disabled="!lostCount" @click="filterMode = 'lost'">Poin hilang <span>{{ lostCount }}</span></button>
                    <button type="button" :aria-pressed="filterMode === 'issues'" :disabled="!issueCount" @click="filterMode = 'issues'">Tidak Sesuai <span>{{ issueCount }}</span></button>
                    <button type="button" class="eis-switch-unaligned" :aria-pressed="filterMode === 'unaligned'" :disabled="!unalignedCount" @click="filterMode = 'unaligned'">Belum sama <span>{{ unalignedCount }}</span></button>
                </div>
                <button type="button" class="eis-sort-loss-btn" :aria-pressed="sortByLoss" @click="sortByLoss = !sortByLoss">
                    {{ sortByLoss ? 'Poin hilang ↓' : 'Urutkan hilang' }}
                </button>
            </div>
        </div>

        <section v-for="tab in tabs" v-show="active === tab.id" :id="`eis-panel-${tab.id}`" :key="tab.id"
            :aria-labelledby="`eis-tab-${tab.id}`" :aria-busy="busy" :data-dir="eisTabDir" role="tabpanel" tabindex="0" class="eis-panel">
            <template v-if="active === tab.id && snapshot">
                <div v-if="tab.id === 'konversi'" class="eis-register-bar">
                    <p class="eis-register-count">{{ visibleRows.length }} kategori<template v-if="tabPercent(tab.id)"> · nilai resmi {{ tabPercent(tab.id) }}</template></p>
                </div>
                <div v-if="tab.id === 'konversi' && rows.length" class="eis-register eis-conversion eis-num-table">
                    <table>
                        <thead><tr><th scope="col">Kategori</th><th scope="col">Nilai maksimal</th><th scope="col">Nilai satker</th><th scope="col">Konversi</th><th scope="col">Hitung ulang</th></tr></thead>
                        <tbody><tr v-for="row in rows.slice(0, -1)" :key="row.label">
                            <th scope="row">{{ row.label }}</th>
                            <td>{{ row.details[0]?.values[0] ? formatScoreNum(row.details[0].values[0]) : '—' }}</td><td>{{ row.details[0]?.values[1] ? formatScoreNum(row.details[0].values[1]) : '—' }}</td>
                            <td class="eis-conversion-value">{{ row.points ? percent(row.points) : '—' }}</td>
                            <td class="eis-conversion-check"><template v-if="computedFor(row.label)"><template v-if="computedFor(row.label).konversi !== null && percent(String(computedFor(row.label).konversi)) === percent(row.points)"><span class="eis-sr-only">Konversi</span>sama</template><template v-else-if="computedFor(row.label).konversi === null">—</template><template v-else>{{ percent(String(computedFor(row.label).konversi)) }}</template><small>{{ formatScoreNum(computedFor(row.label).maks) }} / {{ formatScoreNum(computedFor(row.label).peroleh) }}</small></template><template v-else>—</template></td>
                        </tr></tbody>
                    </table>
                    <div class="eis-conversion-total"><span>Implementasi SIPP</span><strong>{{ implementationScore ? percent(implementationScore) : '—' }}<small v-if="computedScore"> · hitung ulang {{ computedScore.total === null ? '—' : percent(String(computedScore.total)) }}<template v-if="scoreDelta"> ({{ scoreDelta.text }} pp)</template></small></strong></div>
                </div>
                <TransitionGroup v-else-if="visibleRows.length" name="eis-row" tag="div" class="eis-register">
                    <article v-for="(row, rowIdx) in visibleRows" :key="row.label" class="eis-indicator"
                        :class="{ 'eis-indicator-issue': hasIssue(row), 'eis-indicator-lost': lostPointsFor(row.label) > 0, 'eis-indicator-unaligned': isUnaligned(tab.id, row) }"
                        :data-parity="elementParity(tab.id, row.label)?.tier"
                        :style="{ '--row-idx': Math.min(rowIdx, 7) }">
                        <header>
                            <div class="eis-indicator-name">
                                <h3>{{ row.label }}</h3>
                                <span class="eis-points" :data-loss="lostPointsFor(row.label) > 0">{{ formatPointsPill(row) }}</span>
                                <span
                                    v-if="reconcileForRow(tab.id, row)?.diagnosis"
                                    class="eis-rec-pill"
                                    :data-tone="reconcileForRow(tab.id, row).diagnosis.tone"
                                >
                                    {{ reconcileForRow(tab.id, row).diagnosis.label }}
                                </span>
                                <span v-else-if="isUnaligned(tab.id, row)" class="eis-unaligned-badge" :data-parity="elementParity(tab.id, row.label)?.tier">
                                    {{ elementParity(tab.id, row.label)?.tier === 'warn' ? 'Mendekati' : 'Belum sama' }}<template v-if="(elementParity(tab.id, row.label)?.totalParts ?? 1) > 1"> · {{ elementParity(tab.id, row.label).unalignedCount }}/{{ elementParity(tab.id, row.label).totalParts }}</template>
                                </span>
                                <span v-if="isSiteLevel(row)" class="eis-meta-dot" title="Dihitung di tingkat satker — tidak ada perkara lokal untuk diperiksa">· Tingkat Satker</span>
                                <button
                                    v-if="firstAuditDetail(row)"
                                    type="button"
                                    class="eis-audit-btn"
                                    :disabled="busy"
                                    @click="openFindings($event, row, firstAuditDetail(row).detail, firstAuditDetail(row).index, firstAuditDetail(row).count)"
                                >
                                    <template v-if="isSiteLevel(row)">Cek Riwayat Sinkron →</template>
                                    <template v-else-if="firstAuditDetail(row).count > 0">Lacak {{ firstAuditDetail(row).count }} Tidak →</template>
                                    <template v-else>Lihat bukti →</template>
                                </button>
                            </div>
                            <p v-if="isUnaligned(tab.id, row) && (elementParity(tab.id, row.label)?.totalParts ?? 1) === 1" class="eis-unaligned-note">
                                {{ elementParity(tab.id, row.label).note }}
                            </p>
                            <details v-if="row.description && !row.details.some(detail => detail.label)" class="eis-indicator-rule">
                                <summary>Kriteria penilaian</summary><p>{{ row.description }}</p>
                            </details>
                        </header>
                        <div v-if="row.details.length" class="eis-measures">
                            <div v-for="(detail, index) in row.details" :key="index" class="eis-measure"
                                :class="{ 'eis-measure-unaligned': partParity(tab.id, row.label, index) && !partParity(tab.id, row.label, index).aligned }" :data-parity="partParity(tab.id, row.label, index)?.tier">
                                <p v-if="detail.label" class="eis-submeasure">
                                    {{ detail.label }}
                                    <span v-if="reconcileForPart(tab.id, row, index)?.diagnosis" class="eis-rec-pill" :data-tone="reconcileForPart(tab.id, row, index).diagnosis.tone">
                                        {{ reconcileForPart(tab.id, row, index).diagnosis.label }}
                                    </span>
                                    <span v-else-if="partParity(tab.id, row.label, index) && !partParity(tab.id, row.label, index).aligned" class="eis-unaligned-badge" :data-parity="partParity(tab.id, row.label, index)?.tier">
                                        {{ partParity(tab.id, row.label, index)?.tier === 'warn' ? 'Mendekati' : 'Belum sama' }} · {{ partParity(tab.id, row.label, index).note }}
                                    </span>
                                    <button v-if="row.details.length > 1" type="button" class="eis-subaudit-btn" :disabled="busy" @click="openFindings($event, row, detail, index, 0)">
                                        Periksa →
                                    </button>
                                </p>
                                <dl><div v-for="(header, cell) in row.headers" :key="cell" :data-status="header.toLowerCase()">
                                    <dt>{{ formatMeasureHeader(header) }}</dt>
                                    <dd>
                                        <button v-if="isIssueCell(header, detail.values[cell])" type="button" class="eis-count eis-count-alert" :disabled="busy"
                                            :aria-label="`Lihat temuan lokal untuk ${row.label}${detail.label ? ` — ${detail.label}` : ''}; Tidak resmi: ${detail.values[cell]}`"
                                            @click="openFindings($event, row, detail, index, officialCount(header, detail.values[cell]))">{{ detail.values[cell] }}</button>
                                        <template v-else>{{ detail.values[cell] || '—' }}</template>
                                    </dd>
                                </div></dl>
                            </div>
                        </div>
                    </article>
                </TransitionGroup>
                <div v-else class="eis-empty">
                    <p>{{ indicatorQuery.trim() ? `Tidak ada indikator yang cocok dengan “${indicatorQuery.trim()}”.` : filterMode === 'lost' && rows.length ? 'Tidak ada indikator yang kehilangan poin di tab ini.' : filterMode === 'issues' && rows.length ? 'Tidak ada indikator dengan angka “Tidak” di tab ini.' : filterMode === 'unaligned' && rows.length ? 'Semua indikator di tab ini sudah sama persis dengan EIS.' : 'Belum ada indikator untuk tab ini.' }}</p>
                    <button v-if="indicatorQuery.trim() || filterMode !== 'all'" type="button" class="eis-secondary" @click="indicatorQuery = ''; filterMode = 'all'">
                        Tampilkan semua indikator
                    </button>
                </div>
            </template>
        </section>

        <dialog ref="drawer" class="eis-drawer" aria-labelledby="eis-drawer-title" @cancel.prevent="closeFindings">
            <div class="eis-drawer-handle" aria-hidden="true" />
            <header class="eis-drawer-header">
                <div>
                    <p class="eis-kicker">{{ periodLabel }} · EIS Badilum</p>
                    <h2 id="eis-drawer-title">{{ selection?.label }}<span v-if="selection?.points" class="eis-points eis-header-points">{{ formatScoreNum(selection.points) }} poin</span></h2>
                    <p v-if="selection?.detail" class="eis-subtitle">{{ selection.detail }}</p>
                </div>
                <button type="button" class="eis-secondary eis-drawer-close" autofocus @click="closeFindings">Tutup</button>
            </header>
            <div v-if="selection" class="eis-drawer-body">
                <p v-if="drawerVerdict" class="eis-verdict" :data-tone="drawerVerdict.tone" role="status">{{ drawerVerdict.text }}</p>
                <section v-if="!localCompare" aria-labelledby="eis-official-title">
                    <div class="eis-section-heading">
                        <h3 id="eis-official-title">Angka resmi EIS</h3>
                    </div>
                    <dl class="eis-comparison">
                        <div v-for="metric in selection.metrics" :key="metric.label" :data-status="metric.label.toLowerCase()">
                            <dt>{{ metric.label }}</dt><dd>{{ metric.value }}</dd>
                        </div>
                    </dl>
                </section>
                <details v-if="selectionMisTables.length || localCompare" class="eis-drawer-tech" :open="mobileTechOpen" @toggle="mobileTechOpen = $event.target.open">
                    <summary>Perbandingan angka &amp; status tabel MIS</summary>
                    <div class="eis-drawer-tech-inner">
                        <section v-if="selectionMisTables.length" class="eis-mis-drawer-box" aria-label="Status tabel MIS terkait">
                            <div class="eis-mis-drawer-head">
                                <strong>Status Tabel MIS Terkait</strong>
                                <RouterLink :to="{ name: 'SyncMonitor' }" class="eis-sync-jump-link">Buka Monitoring Sinkron →</RouterLink>
                            </div>
                            <ul>
                                <li v-for="t in selectionMisTables" :key="t.tabel">
                                    <code>{{ t.tabel }}</code>: Lokal {{ t.lokal.toLocaleString('id-ID') }} vs Badilum {{ t.badilum.toLocaleString('id-ID') }}
                                    <span class="eis-mis-badge" :data-state="t.state">
                                        {{ t.state === 'ok' ? 'Hijau' : t.state === 'behind' ? 'Perlu Sinkron Parsial' : t.state === 'excess' ? 'Badilum > Lokal' : 'Bug MIS' }}
                                    </span>
                                    <button
                                        v-if="t.state === 'behind'"
                                        type="button"
                                        class="eis-mis-sync-btn"
                                        :disabled="misSyncBusyTable === t.tabel"
                                        @click="syncMisTableNow(t.tabel)"
                                    >
                                        {{ misSyncBusyTable === t.tabel ? 'Mengirim…' : 'Kirim ke MIS' }}
                                    </button>
                                </li>
                            </ul>
                        </section>
                        <section v-if="localCompare" aria-labelledby="eis-compare-title" class="eis-compare">
                            <div class="eis-section-heading"><h3 id="eis-compare-title">Perbandingan angka</h3></div>
                            <table v-if="localCompare.rows.length">
                                <thead><tr><th scope="col">Angka</th><th scope="col">EIS</th><th scope="col">SIPP lokal</th><th scope="col">Selisih</th></tr></thead>
                                <tbody><tr v-for="line in localCompare.rows" :key="line.label">
                                    <th scope="row">{{ line.label }}</th>
                                    <td>{{ line.eis }}</td>
                                    <td>{{ line.local }}</td>
                                    <td :data-diff="line.local - line.eis !== 0">{{ line.local - line.eis === 0 ? 'sama' : (line.local - line.eis > 0 ? '+' : '') + (line.local - line.eis) }}</td>
                                </tr></tbody>
                            </table>
                        </section>
                    </div>
                </details>
                <div class="eis-local-bar">
                    <h3>Pemeriksaan SIPP lokal</h3>
                    <div class="eis-local-bar-tools">
                        <div v-if="localContext?.kind === 'compliance' && snapshot?.fetchedAt" class="eis-cutoff-pills" role="group" aria-label="Batas waktu pembacaan SIPP">
                            <button type="button" :aria-pressed="!drawerAsOfSnapshot" :disabled="checking" @click="drawerAsOfSnapshot && toggleDrawerAsOf()">SIPP Live</button>
                            <button type="button" :aria-pressed="drawerAsOfSnapshot" :disabled="checking" @click="!drawerAsOfSnapshot && toggleDrawerAsOf()">Per Tanggal Snapshot ({{ snapshot.fetchedAt.slice(0, 10) }})</button>
                        </div>
                        <span v-if="localContext?.checkedAt">Diperiksa {{ formatTime(localContext.checkedAt) }}</span>
                    </div>
                </div>
                <div v-if="result?.sshUnavailable" class="eis-ssh-retry" role="alert">
                    <span>Koneksi pembacaan langsung SIPP (SSH/DB) sedang sibuk atau gagal sementara.</span>
                    <button type="button" class="eis-secondary" :disabled="checking" @click="fetchCurrentFindings">Coba Baca Ulang SIPP</button>
                </div>
                <section v-if="localContext?.kind === 'satker_sync'" class="eis-satker-sync-box" aria-label="Riwayat sinkronisasi satker">
                    <dl class="eis-times">
                        <div><dt>Terakhir dijalankan</dt><dd>{{ formatTime(localContext.syncInfo?.lastRunAt) }}</dd></div>
                        <div><dt>Terakhir sukses kirim data</dt><dd>{{ formatTime(localContext.syncInfo?.lastDataSuccessAt) }}</dd></div>
                        <div><dt>Status terakhir</dt><dd>{{ localContext.syncInfo?.lastStatus || 'Belum tercatat' }}</dd></div>
                        <div><dt>Sinkron berhasil di bulan ini</dt><dd>{{ localContext.syncInfo?.dataOkInPeriod ?? 0 }} / {{ localContext.syncInfo?.runsInPeriod ?? 0 }} kali</dd></div>
                    </dl>
                    <RouterLink :to="{ name: 'SyncMonitor' }" class="eis-sync-jump-link">Lihat Detail &amp; Jalankan Sinkron di Monitoring Sinkron →</RouterLink>
                </section>
                <div v-if="checking" class="eis-audit-skeleton" role="status" aria-label="Memeriksa data SIPP lokal">
                    <span class="eis-skeleton-bar" style="width: 46%"></span>
                    <span class="eis-skeleton-bar" style="width: 88%"></span>
                    <span class="eis-skeleton-bar" style="width: 72%"></span>
                    <span class="eis-skeleton-bar" style="width: 60%"></span>
                </div>
                <EisComplianceList
                    v-else-if="localContext?.kind === 'compliance'"
                    :audit="localContext"
                    :eis-tidak="localCompare?.eis?.tidak ?? null"
                    :eis-jumlah="localCompare?.eis?.jumlah ?? null"
                    :return-context="{ from: 'eis', period, tab: active }"
                    @remind-wa="sendWaReminder"
                />
                <template v-else-if="result && !localContext?.summary">
                    <p class="eis-provenance" role="status"><strong>{{ localStatus[result.status] }}.</strong> {{ result.reason }}</p>
                    <p v-if="localCount !== null" class="eis-mismatch">{{ localCount }} temuan lokal{{ localCount !== selection.count ? `; angka resmi: ${selection.count}.` : '.' }}</p>
                    <dl v-if="result.evaluated != null || result.unknown != null || result.localSyncedAt" class="eis-times">
                        <div v-if="result.evaluated != null"><dt>Perkara dievaluasi</dt><dd>{{ result.evaluated }}</dd></div>
                        <div v-if="result.unknown != null"><dt>Tidak dapat dinilai</dt><dd>{{ result.unknown }}</dd></div>
                        <div v-if="result.localSyncedAt"><dt>Sinkronisasi SIPP</dt><dd>{{ formatTime(result.localSyncedAt) }}</dd></div>
                    </dl>
                </template>
                <section v-if="localContext?.kind === 'witness' || localContext?.kind === 'bas'" class="eis-hearing-context" aria-label="Daftar jadwal lokal">
                    <p v-if="witnessComparison" class="eis-subtitle">{{ witnessComparison }}</p>
                    <p v-if="basComparison" class="eis-subtitle">{{ basComparison }}</p>
                    <p v-if="localContext.kind === 'bas' && localContext.summary?.nonPdf" class="eis-bas-nonpdf" role="status">
                        Format non-PDF: <strong>{{ localContext.summary.nonPdf }}</strong> berkas BAS yang diunggah bukan PDF.
                    </p>
                    <EisScheduleList :kind="localContext.kind" :checked-at="localContext.checkedAt"
                        :snapshot-at="localContext.snapshotAt ?? null"
                        :return-context="{ from: 'eis', period, tab: active }"
                        :rows="localContext.kind === 'witness' ? localContext.cohort?.rows ?? [] : localContext.rows"
                        @remind-wa="sendWaReminder" />
                    <details class="eis-method">
                        <summary>Cara membaca daftar ini</summary>
                        <p>{{ result.reason }} Jadwal hari ini dan mendatang tidak masuk kelompok “Perlu dicek” kecuali BAS yang sudah diunggah untuk sidang yang belum terlaksana. Tanggal yang sudah lewat juga bukan bukti sidang terlaksana.</p>
                    </details>
                </section>
                <section v-if="localContext?.kind === 'witness'" class="eis-hearing-context" aria-labelledby="eis-witness-title">
                    <details class="eis-raw-entries">
                        <summary>{{ result.context.summary.total }} entri saksi berdasarkan tanggal input <span>Daftar terpisah, bukan jumlah EIS</span></summary>
                    <h4 id="eis-witness-title" class="eis-sr-only">Rincian entri saksi</h4>
                    <p>{{ result.context.summary.cases }} perkara · {{ result.context.summary.incomplete }} catatan dengan kolom inti belum lengkap · {{ result.context.summary.noQa }} tanpa catatan tanya-jawab · {{ result.context.summary.incompleteQa }} dengan isian tanya-jawab belum lengkap.</p>
                    <p v-if="!result.context.rows.length">Tidak ada input saksi tercatat untuk bulan ini.</p>
                    <div v-else class="eis-table-scroll" role="region" aria-labelledby="eis-witness-title" tabindex="0">
                        <table>
                            <thead><tr><th scope="col">Perkara</th><th scope="col">Saksi</th><th scope="col">Tanggal input (WIB)</th><th scope="col">Kolom inti</th><th scope="col">Tanya-jawab</th></tr></thead>
                            <tbody><tr v-for="row in result.context.rows" :key="row.sourceId">
                                <th scope="row">
                                    <RouterLink v-if="row.id" :to="{ name: 'Data', query: { perkara: row.id, from: 'eis', period, tab: active } }">{{ row.nomorPerkara }}</RouterLink>
                                    <template v-else>{{ row.nomorPerkara }}</template>
                                </th>
                                <td>{{ row.nama || 'Nama kosong' }}<small v-if="row.jenisSaksi">{{ row.jenisSaksi }}</small></td>
                                <td>{{ row.tanggalInput.replace('T', ' ') }}</td>
                                <td>{{ row.missing.length ? `Periksa: ${row.missing.join(', ')}` : 'Terisi' }}</td>
                                <td>{{ row.qaCount ? `${row.qaComplete}/${row.qaCount} terisi` : 'Tidak tercatat' }}</td>
                            </tr></tbody>
                        </table>
                    </div>
                    </details>
                </section>
                <section v-else-if="localContext && !localContext.summary && localContext.kind !== 'compliance'" class="eis-hearing-context" aria-labelledby="eis-context-title">
                    <h4 id="eis-context-title">{{ result.context.kind === 'witness_schedule' ? 'Agenda yang menyebut saksi' : 'Jadwal sidang untuk pembanding BAS' }}</h4>
                    <p>{{ result.context.rows.length }} jadwal berdasarkan tanggal sidang pada bulan terpilih, bukan tanggal input saksi atau tanggal unggah BAS. Jadwal mendatang juga dapat tercantum.</p>
                    <p v-if="!result.context.rows.length">Tidak ada jadwal pembanding di cache untuk bulan ini.</p>
                    <div v-else class="eis-table-scroll" role="region" aria-labelledby="eis-context-title" tabindex="0">
                        <table>
                            <thead><tr>
                                <th scope="col">Perkara</th><th scope="col">Tanggal sidang</th><th scope="col">Agenda</th>
                                <th scope="col">{{ result.context.kind === 'witness_schedule' ? 'Kelengkapan saksi' : 'Status unggah BAS' }}</th>
                            </tr></thead>
                            <tbody><tr v-for="hearing in result.context.rows" :key="hearing.hearingId">
                                <th scope="row"><RouterLink :to="{ name: 'Data', query: { perkara: hearing.id, from: 'eis', period, tab: active } }">{{ hearing.nomorPerkara }}</RouterLink></th>
                                <td>{{ hearing.tanggal }}</td><td>{{ hearing.agenda || '—' }}</td><td>Belum dapat diverifikasi</td>
                            </tr></tbody>
                        </table>
                    </div>
                </section>
                <ul v-if="result?.findings.length" class="eis-findings">
                    <li v-for="(finding, index) in result.findings" :key="index">
                        <button type="button" class="eis-evidence-btn" :aria-expanded="evidence === finding"
                            :aria-controls="`eis-evidence-${index}`" @click="evidence = evidence === finding ? null : finding">
                            {{ finding.nomorPerkara || 'Bukti perkara' }} <span>{{ evidence === finding ? '−' : '+' }}</span>
                        </button>
                        <Transition name="ns-pop">
                            <div v-if="evidence === finding" :id="`eis-evidence-${index}`" class="eis-evidence">
                                <p>{{ finding.reason }}</p>
                                <dl class="eis-times">
                                    <div v-for="(field, fieldIndex) in finding.fields" :key="fieldIndex"><dt>{{ field.label }}</dt><dd>{{ field.value }}</dd></div>
                                </dl>
                                <RouterLink v-if="Number.isSafeInteger(finding.id) && finding.id > 0" :to="{ name: 'Data', query: { perkara: finding.id, from: 'eis', period, tab: active } }">
                                    Buka detail di Dashboard
                                </RouterLink>
                            </div>
                        </Transition>
                    </li>
                </ul>
                <details class="eis-about">
                    <summary>Tentang angka ini</summary>
                    <p v-if="selection.calc">Hitungan: {{ selection.calc }}</p>
                    <p>Badilum tidak menampilkan batas waktu data atau daftar perkara yang dinilai.</p>
                    <p v-if="selection.description">{{ selection.description }}</p>
                    <p v-if="localContext?.kind === 'bas' && localContext.snapshotAt">
                        Snapshot EIS diambil <strong>{{ formatTime(localContext.snapshotAt) }}</strong>; berkas yang diunggah sesudah jam itu belum masuk angka resmi. Tanggal unggah berasal dari epoch pada nama berkas SIPP, dan sekitar 5% berkas membawa jam 12 jam lebih awal — jamnya perkiraan, tanggalnya yang dipakai menghitung.
                    </p>
                </details>
            </div>
        </dialog>
    </section>
</template>

<style scoped>
.eis-score-mom { font-size: 0.75rem; font-weight: 700; color: var(--text); white-space: nowrap; background: var(--surface-2); }
.eis-score-mom[data-trend='up'] { background: var(--success-soft); color: var(--success); }
.eis-score-mom[data-trend='down'] { background: var(--danger-soft); color: var(--danger); }
.eis-score-mom[data-trend='flat'] { background: var(--surface-2); color: var(--text-2); font-weight: 600; }
.eis-pillar-mom[data-trend='up'] { color: var(--success); }
.eis-pillar-mom[data-trend='down'] { color: var(--danger); }
.eis-pillar-mom[data-trend='flat'] { color: var(--text-2); font-weight: 600; }
/* Version banner (full border + pill, no side stripe) */
.eis-version-banner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem 1rem; padding: .75rem 1.05rem; border: 1px solid color-mix(in srgb, var(--warn) 42%, transparent); border-radius: 12px; background: color-mix(in srgb, var(--warn-soft) 75%, var(--bg2)); color: var(--text); font-size: .86rem; }
.eis-version-title { display: flex; flex-wrap: wrap; align-items: center; gap: .55rem; }
.eis-alert-pill { display: inline-flex; align-items: center; padding: .15rem .5rem; border-radius: 999px; background: var(--warn); color: #16120b; font-size: 0.75rem; font-weight: 700; letter-spacing: .02em; text-transform: uppercase; }
.eis-version-meta { color: var(--text-2); font-size: .82rem; }
.eis-version-banner code { font-family: var(--font-mono); font-weight: 700; color: var(--warn); }

/* Tactical Telemetry Strip & collapsible cards — flush hairline bar */
.eis-insight-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; border: 0; border-block: 1px solid var(--border-soft, var(--border)); border-radius: 0; padding: 4px 0; background: transparent; box-shadow: none; overflow: hidden; }
.eis-insight-btn { position: relative; display: flex; align-items: center; justify-content: space-between; gap: .45rem; min-height: 36px; padding: 7px 14px; border: 0; border-radius: 0; background: transparent; color: var(--text-2); font: inherit; font-size: .81rem; font-weight: 600; text-align: start; white-space: nowrap; transition: background-color 150ms cubic-bezier(0.16, 1, 0.3, 1), color 150ms cubic-bezier(0.16, 1, 0.3, 1); }
.eis-insight-btn + .eis-insight-btn { border-inline-start: 1px solid var(--border-soft, var(--border)); }
.eis-insight-btn:hover { background: var(--p3-cobalt-soft, var(--surface-2)); color: var(--text); }
.eis-insight-btn:active { background: var(--accent-soft); }
.eis-insight-btn strong { color: var(--text); font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 700; font-size: .78rem; margin-inline-start: auto; }
.eis-insight-btn::after { content: '▾'; font-size: 0.75rem; opacity: .65; margin-inline-start: .2rem; flex: none; }
.eis-insight-btn.is-active::after { content: '▴'; opacity: 1; }
.eis-insight-btn.is-active { background: color-mix(in srgb, var(--p3-cobalt-soft, var(--accent-soft)) 65%, transparent); color: var(--p3-text-accent, var(--accent)); box-shadow: inset 0 -2px 0 var(--p3-cyan, var(--accent)); }
.eis-insight-btn.is-active strong { color: var(--p3-text-accent, var(--accent)); }
.eis-insight-btn.is-alert strong { color: var(--danger); }
.eis-insight-card { display: grid; gap: .8rem; padding: 1rem 1.15rem; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); background: var(--bg2); }
.eis-insight-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .6rem 1rem; }
.eis-insight-head h3 { font-size: 1rem; }
.eis-insight-head p { margin-top: .25rem; color: var(--text-2); font-size: .83rem; line-height: 1.5; }
.eis-insight-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.eis-check-inline { display: inline-flex; align-items: center; gap: .35rem; font-size: .82rem; color: var(--text-2); }
.eis-mis-badge { display: inline-block; padding: .12rem .45rem; border-radius: 6px; font-size: 0.75rem; font-weight: 700; background: var(--bg3); color: var(--text-2); }
.eis-mis-badge[data-state='ok'] { background: var(--success-soft); color: var(--success); }
.eis-mis-badge[data-state='behind'], .eis-mis-badge[data-state='excess'] { background: var(--danger-soft); color: var(--danger); }
.eis-mis-badge[data-state='known_bug'] { background: var(--warn-soft); color: var(--warn); }
.eis-sim-gain { color: var(--success); font-weight: 700; }
.eis-trend-jump { border: 0; padding: 0; background: none; color: var(--accent); font: inherit; font-weight: 650; text-align: start; cursor: pointer; text-decoration: underline; text-underline-offset: .16em; }
.eis-mis-drawer-box { display: grid; gap: .45rem; padding: .85rem 0 0; border-top: 1px solid var(--border-soft, var(--border)); font-size: .83rem; }
.eis-mis-drawer-box ul { margin: 0; padding-left: 1.15rem; display: grid; gap: .3rem; }

/* Toolbar & source status pill (unified 36px rhythm) */
.eis-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .65rem 1rem; }
.eis-controls { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.eis-period-wrap { display: inline-flex; align-items: center; gap: .5rem; }
.eis-period-caption { font-size: .8rem; font-weight: 650; color: var(--text-2); }
.eis-period-picker { display: inline-flex; align-items: center; height: 36px; border: 1px solid var(--control-border, var(--border)); border-radius: var(--radius-md, 8px); background: var(--control-bg, var(--bg2)); box-shadow: var(--control-shadow, none); overflow: hidden; }
.eis-period-step { min-height: 0; height: 100%; width: 2rem; border: 0; background: transparent; color: var(--text-2); font: inherit; font-size: 1.05rem; font-weight: 700; display: grid; place-items: center; transition: background-color 140ms ease, color 140ms ease; }
.eis-period-step:hover:not(:disabled) { background: var(--control-hover, var(--surface-2)); color: var(--accent); }
.eis-period-step:disabled { opacity: .4; cursor: not-allowed; }
.eis-period-center { position: relative; height: 100%; display: flex; align-items: center; border-inline: 1px solid var(--border-soft, var(--border)); }
.eis-period-label-btn { min-height: 0; height: 100%; display: inline-flex; align-items: center; gap: .45rem; padding: 0 .75rem; border: 0; background: transparent; color: var(--text); font: inherit; font-size: .86rem; font-weight: 650; text-transform: capitalize; white-space: nowrap; transition: background-color 140ms ease, color 140ms ease; }
.eis-period-label-btn:hover { background: var(--control-hover, var(--surface-2)); color: var(--accent); }
.eis-period-caret { font-size: 0.75rem; color: var(--text-2); }
.eis-period-native { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; opacity: 0; pointer-events: none; }
.eis-primary, .eis-secondary { display: inline-flex; align-items: center; justify-content: center; gap: .45rem; min-height: 0; height: 36px; padding: 0 .85rem; border: 1px solid var(--control-border, var(--border)); border-radius: var(--radius-md, 8px); background: var(--control-bg, var(--bg2)); box-shadow: var(--control-shadow, none); color: var(--text); font: inherit; font-size: .85rem; font-weight: 600; white-space: nowrap; transition: border-color 150ms ease, background-color 150ms ease, transform 120ms ease; }
.eis-secondary:hover:not(:disabled), .eis-secondary.is-open { border-color: var(--p3-cyan, var(--accent)); background: var(--control-hover, var(--surface-2)); }
.eis-primary { position: relative; overflow: hidden; background: var(--p3-slash-grad, var(--accent)); color: #fff; border-color: transparent; box-shadow: 0 3px 10px -2px var(--accent-glow); font-weight: 700; }
.eis-export-wrap { position: relative; }
.eis-export-popover { position: absolute; top: calc(100% + 6px); right: 0; z-index: var(--z-dropdown, 1200); min-width: 196px; padding: 6px; border-radius: 10px; border: 1px solid var(--border); border-top: 2px solid var(--p3-cyan, var(--accent)); background: var(--bg2, var(--bg-2)); box-shadow: 0 14px 36px rgba(2, 12, 32, 0.28); display: grid; gap: 2px; }
.eis-export-item { display: flex; align-items: center; width: 100%; min-height: 0; padding: 8px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--text); font: inherit; font-size: .84rem; font-weight: 600; text-align: left; text-decoration: none; cursor: pointer; transition: background-color 140ms ease, color 140ms ease; }
.eis-export-item:hover { background: var(--surface-2); color: var(--accent); }
.eis-primary::after { content: ''; position: absolute; inset: 0 auto 0 -45%; width: 38%; background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.28), transparent); transform: translateX(-140%) skewX(-24deg); pointer-events: none; }
.eis-primary:hover:not(:disabled)::after { animation: ns-p3-sheen 440ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.eis-primary:hover:not(:disabled) { filter: brightness(1.06); }
.eis-primary:active:not(:disabled), .eis-secondary:active:not(:disabled) { transform: scale(0.98); }
.eis-spinner { width: 14px; height: 14px; border: 2px solid color-mix(in srgb, var(--text-tooltip) 30%, transparent); border-top-color: var(--text-tooltip); border-radius: 50%; animation: eis-spin 700ms linear infinite; }
.eis-micro-spinner { width: 10px; height: 10px; border: 1.5px solid color-mix(in srgb, var(--accent) 28%, transparent); border-top-color: var(--accent); border-radius: 50%; animation: eis-spin 700ms linear infinite; flex-shrink: 0; }
@keyframes eis-spin { to { transform: rotate(360deg); } }
.eis-source { display: inline-flex; align-items: center; gap: .4rem; height: 36px; padding: 0 .85rem; border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--bg2); color: var(--text-2); font-size: .82rem; white-space: nowrap; }
.eis-source-dot { width: 8px; height: 8px; flex: none; border-radius: 50%; background: var(--success); box-shadow: 0 0 8px color-mix(in srgb, var(--success) 55%, transparent); }
.eis-source[data-state='unavailable'] .eis-source-dot { background: var(--warn); box-shadow: none; }
.eis-source-inline { color: var(--text); font-variant-numeric: tabular-nums; }
.eis-count-inline { font-size: .8rem; font-weight: 600; color: var(--text-2); white-space: nowrap; font-variant-numeric: tabular-nums; margin-inline-end: .25rem; }
.eis-age { margin-inline-start: .1rem; padding: 0; border: 0; background: transparent; color: var(--text-2); font-size: .78rem; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.eis-age[data-stale='true'] { color: var(--warn); font-weight: 600; }

/* Indicators list & readability */
.eis-toolbar-switches { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem; margin-left: auto; padding-bottom: 6px; }
.eis-search-wrap { position: relative; display: inline-flex; align-items: center; }
.eis-search-input { min-height: 0; height: 32px; width: 10.25rem; padding: .24rem 1.75rem .24rem .62rem; border: 1px solid var(--control-border, var(--border)); border-radius: var(--radius-md, 8px); background: var(--control-bg, var(--bg2)); box-shadow: var(--control-shadow, none); color: var(--text); font: inherit; font-size: .8rem; transition: border-color 150ms ease, box-shadow 150ms ease, width 180ms ease; }
.eis-search-input::placeholder { color: var(--text-2); opacity: 1; }
.eis-search-input:focus { border-color: var(--p3-cyan, var(--accent)); box-shadow: 0 0 0 3px var(--accent-soft); outline: none; width: 12rem; }
.eis-search-clear { position: absolute; right: 5px; top: 50%; transform: translateY(-50%); width: 20px; height: 20px; min-height: 0; display: grid; place-items: center; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--text-3); font-size: .95rem; line-height: 1; cursor: pointer; transition: color 140ms ease, background-color 140ms ease; }
.eis-search-clear:hover { color: var(--text); background: var(--surface-2); }
.eis-sort-loss-btn { min-height: 0; height: 32px; padding: 0 .65rem; border: 1px solid var(--control-border, var(--border)); border-radius: var(--radius-md, 8px); background: var(--control-bg, var(--bg2)); box-shadow: var(--control-shadow, none); color: var(--text-2); font: inherit; font-size: .78rem; font-weight: 600; transition: all 150ms ease; }
.eis-sort-loss-btn[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 700; }
.eis-meta-dot { font-size: .78rem; color: var(--text-2); font-weight: 500; white-space: nowrap; }
.eis-audit-btn { display: inline-flex; align-items: center; padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: .78rem; font-weight: 700; white-space: nowrap; text-decoration: underline; text-underline-offset: .18em; }
.eis-audit-btn:hover:not(:disabled) { color: color-mix(in srgb, var(--accent) 80%, var(--text)); }
.eis-compare table { width: 100%; border-collapse: collapse; font-size: .84rem; }
.eis-compare th, .eis-compare td { padding: .36rem .45rem; border-bottom: 1px solid var(--border); text-align: start; }
.eis-compare td[data-diff='true'] { color: var(--danger); font-weight: 700; }
.eis-switch-unaligned { color: var(--danger) !important; }
.eis-switch-unaligned[aria-pressed='true'] { border-color: var(--danger) !important; background: var(--danger-soft) !important; }
.eis-switch button:disabled,
.eis-switch-unaligned:disabled { color: var(--text-3) !important; opacity: 0.62; cursor: default; }
.eis-unaligned-badge { display: inline-block; padding: .14rem .45rem; border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent); border-radius: 6px; background: var(--danger-soft); color: var(--danger); font-size: 0.75rem; font-weight: 750; }
.eis-unaligned-note { margin-top: .28rem !important; color: var(--danger); font-size: .79rem; font-weight: 600; line-height: 1.45; }
.eis-unaligned-badge[data-parity='warn'] { border-color: color-mix(in srgb, var(--warn) 45%, transparent); background: var(--warn-soft); color: var(--warn); }
.eis-indicator-unaligned[data-parity='warn'] .eis-unaligned-note { color: var(--warn); }
.eis-bas-nonpdf { margin: 0; padding: .55rem .75rem; border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); border-radius: 8px; background: var(--warn-soft); color: var(--warn); font-size: .82rem; font-weight: 600; }

.eis-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.1rem; width: 100%; max-width: 1480px; min-width: 0; margin-inline: auto; color: var(--text); }
.eis-page :is(h1, h2, h3, h4, p, dl, dd) { margin: 0; }
.eis-page :is(button, input, summary):focus-visible, .eis-page a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.eis-page button:not(:disabled), .eis-page summary { cursor: pointer; }
.eis-page button:disabled { opacity: .65; }

/* Hero & Score Summary */
.eis-hero { display: grid; border: 1px solid var(--border); border-radius: var(--radius-card, 14px); background: var(--bg2); box-shadow: var(--card-shadow, none); overflow: hidden; }
.eis-hero-top { position: relative; overflow: hidden; display: flex; justify-content: space-between; align-items: center; gap: 1rem 1.5rem; flex-wrap: wrap; padding: 1.2rem 1.45rem; }
.eis-hero-art { position: absolute; inset: 0 27% 0 18%; width: 55%; height: 100%; pointer-events: none; z-index: 0; }
.eis-hero-copy { position: relative; z-index: 1; display: grid; gap: .25rem; min-width: 0; padding-left: 14px; }
.eis-hero-copy::before { content: ''; position: absolute; left: 0; top: 2px; bottom: 2px; width: 4px; border-radius: 2px; background: var(--p3-cyan, var(--accent)); transform-origin: top center; animation: ns-p3-card-in 260ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.eis-hero-copy h1 { font-family: var(--font-display); font-size: var(--text-page-title, 1.85rem); font-weight: 700; letter-spacing: var(--tracking-page-title, -0.025em); line-height: 1.15; }
.eis-hero-sub, .eis-subtitle { color: var(--text-2); font-size: .9rem; }
.eis-score { position: relative; z-index: 1; overflow: hidden; display: flex; align-items: center; gap: .85rem; flex: none; padding-inline-start: 1.25rem; border-inline-start: 1px solid var(--border); min-width: 240px; }
.eis-score-gauge { position: relative; flex: none; width: 68px; height: 68px; display: grid; place-items: center; }
.eis-gauge-svg { display: block; transform: rotate(130deg); }
.eis-gauge-track { stroke: color-mix(in srgb, var(--border) 98%, var(--text-2) 12%); }
.eis-gauge-fill { stroke: var(--p3-cyan, var(--accent)); transition: stroke-dashoffset 480ms cubic-bezier(0.16, 1, 0.3, 1); filter: drop-shadow(0 0 6px color-mix(in srgb, var(--p3-cyan, var(--accent)) 40%, transparent)); }
.eis-gauge-tick-ring { stroke: color-mix(in srgb, var(--text-2) 48%, transparent); }
.eis-gauge-core { position: absolute; font-family: var(--font-mono); font-size: 0.65rem; font-weight: 800; letter-spacing: 0.08em; color: var(--text-2); pointer-events: none; user-select: none; }
.eis-gauge-shock { position: absolute; inset: 4px; border-radius: 999px; border: 1.5px solid var(--p3-cyan, var(--accent)); opacity: 0; pointer-events: none; animation: ns-gauge-shockwave 620ms 120ms cubic-bezier(0.16, 1, 0.3, 1) both; }
@keyframes ns-gauge-shockwave {
    0% { opacity: 0.72; transform: scale(0.75); }
    100% { opacity: 0; transform: scale(1.28); }
}
.eis-score::after { content: ''; position: absolute; inset: 0 auto 0 -45%; width: 34%; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--p3-cyan, var(--accent)) 18%, transparent), transparent); transform: translateX(-140%) skewX(-24deg); animation: ns-p3-sheen 600ms 160ms cubic-bezier(0.16, 1, 0.3, 1) both; pointer-events: none; }
.eis-score-meta { display: grid; justify-items: end; text-align: end; gap: .16rem; width: 100%; }
.eis-score-label { color: var(--text-2); font-size: .82rem; font-weight: 600; }
.eis-score-value { font-family: var(--font-display); line-height: 1.05; font-size: 2.25rem; font-weight: 700; color: var(--accent); font-variant-numeric: tabular-nums; white-space: nowrap; }
.eis-score-subline { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .25rem .65rem; }
.eis-score-bar { width: 100%; height: 4px; margin-top: .22rem; border-radius: 999px; background: color-mix(in srgb, var(--border) 85%, transparent); overflow: hidden; }
.eis-score-bar > span { display: block; width: 100%; height: 100%; border-radius: inherit; background: var(--p3-slash-grad, var(--accent)); transform-origin: left center; transition: transform 420ms cubic-bezier(0.16, 1, 0.3, 1); }

/* Pillars summary strip (passive; category switching is owned by tabs below) */
.eis-pillars { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 1px solid var(--border); background: var(--surface-2); }
.eis-pillar { position: relative; padding: 0; color: var(--text); text-align: start; transition: background-color 180ms ease, box-shadow 180ms ease; }
.eis-pillar.is-clickable { cursor: pointer; }
.eis-pillar.is-clickable:hover { background: color-mix(in srgb, var(--p3-cyan, var(--accent)) 6%, var(--bg-2)); }
.eis-pillar + .eis-pillar { border-inline-start: 1px solid var(--border); }
.eis-pillar-inner { display: grid; gap: .24rem; padding: .9rem 1.15rem; }
.eis-pillar.is-active { background: var(--bg-2); box-shadow: inset 0 3px 0 var(--accent); }
.eis-pillar-head { display: flex; align-items: center; justify-content: space-between; gap: .4rem; }
.eis-pillar-name { font-size: .8rem; font-weight: 650; color: var(--text-2); }
.eis-pillar.is-active .eis-pillar-name { color: var(--accent); }
.eis-pillar-issue { padding: .1rem .4rem; border-radius: 5px; background: var(--danger-soft); color: var(--danger); font-size: 0.75rem; font-weight: 700; white-space: nowrap; }
.eis-pillar-pct { font-size: 1.32rem; font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; color: var(--text); }
.eis-pillar-pts { display: flex; flex-wrap: wrap; align-items: center; gap: .15rem .45rem; font-size: .76rem; color: var(--text-2); font-variant-numeric: tabular-nums; }
.eis-pillar-ratio { white-space: nowrap; }
.eis-pillar-mom { white-space: nowrap; font-weight: 700; color: var(--text); }
.eis-pillar-bar { height: 3px; margin-top: .28rem; border-radius: 999px; background: color-mix(in srgb, var(--border) 85%, transparent); overflow: hidden; }
.eis-pillar-bar > span { display: block; width: 100%; height: 100%; border-radius: inherit; background: var(--accent); transform-origin: left center; transition: transform 480ms cubic-bezier(0.16, 1, 0.3, 1); }

/* Tabs & unified rail */
.eis-tabs-rail { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .6rem 1rem; border-bottom: 1.5px solid var(--border); padding-bottom: .55rem; }
.eis-active-bar { display: inline-flex; align-items: center; gap: 10px; min-width: 0; }
.eis-active-bar-title { margin: 0; font-family: var(--font-display); font-size: 1.05rem; font-weight: 700; letter-spacing: -0.015em; color: var(--text); white-space: nowrap; }
.eis-konversi-toggle { min-height: 32px; padding: 4px 11px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); color: var(--text-2); font: inherit; font-size: 0.78rem; font-weight: 600; cursor: pointer; white-space: nowrap; transition: border-color 140ms ease, color 140ms ease, background 140ms ease; }
.eis-konversi-toggle:hover { border-color: var(--p3-cyan, var(--accent)); color: var(--text); }
.eis-konversi-toggle.is-active { border-color: var(--p3-cyan, var(--accent)); background: var(--p3-cobalt-soft, var(--accent-soft)); color: var(--p3-text-accent, var(--accent)); }
.eis-tabs { position: relative; display: flex; gap: .3rem; overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; }
.eis-tab-slider { position: absolute; left: 0; bottom: 0; height: 3px; clip-path: polygon(1px 0, 100% 0, calc(100% - 1px) 100%, 0 100%); background: var(--p3-cyan, #38bdf8); box-shadow: 0 -1px 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 45%, transparent); pointer-events: none; z-index: 2; transition: transform 240ms cubic-bezier(0.16, 1, 0.3, 1), width 240ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms ease; }
.eis-tab-slider::before { content: ''; position: absolute; left: 3px; right: -4px; top: -35px; height: 34px; border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 55%, transparent); clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%); opacity: 0.72; pointer-events: none; }
.eis-tab-slider::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.92), var(--p3-cyan, #38bdf8)); clip-path: inherit; pointer-events: none; transform-origin: center center; opacity: 0; }
.eis-tab-slider.is-gliding::after { opacity: 1; animation: ns-slider-smear-x 220ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.eis-tabs button { position: relative; z-index: 1; flex: 0 0 auto; overflow: hidden; padding: 10px 18px; border: 0; background: transparent; color: var(--text-2); font-family: var(--font-display); font-size: .96rem; font-weight: 700; letter-spacing: -.01em; clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%); transition: color 150ms ease, background-color 180ms ease; }
.eis-tabs button:hover:not([aria-selected='true']) { color: var(--text); background: var(--p3-cobalt-soft, var(--accent-soft)); }
.eis-tabs button:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--p3-cyan, var(--accent)); }
.eis-tabs button[aria-selected='true'] { background: var(--p3-slash-grad, var(--accent)); color: #fff; font-weight: 700; animation: ns-cyan-edge-flash 260ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.eis-tabs button[aria-selected='true']::before { content: ''; position: absolute; inset: 0 auto 0 -45%; width: 36%; background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.34), transparent); transform: translateX(-140%) skewX(-24deg); animation: ns-slash-lock 240ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; pointer-events: none; }
.eis-panel { min-width: 0; animation: ns-p3-tab-in 200ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.eis-panel[data-dir='back'] { animation: eis-tab-back 200ms cubic-bezier(0.16, 1, 0.3, 1) both; }
@keyframes eis-tab-back {
    from { opacity: 0; transform: translateX(-8px); }
    to { opacity: 1; transform: translateX(0); }
}

.eis-register-bar, .eis-local-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5rem .8rem; }
.eis-register-bar { margin-bottom: .55rem; }
.eis-register-count { color: var(--text-2); font-size: .82rem; }
.eis-register-bar span, .eis-local-bar span { color: var(--text-2); font-size: .82rem; }
.eis-switch { position: relative; display: flex; flex-wrap: nowrap; overflow-x: auto; padding: .2rem; gap: .15rem; background: var(--bg3); border: 0; border-radius: var(--radius-md, 8px); }
.eis-switch-glider { position: absolute; top: .2rem; bottom: .2rem; left: 0; border-radius: var(--radius-sm, 6px); background: var(--bg2); border: 1px solid var(--border); box-shadow: 0 1px 2px rgba(12, 27, 51, 0.08); pointer-events: none; z-index: 0; transition: transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), width 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), opacity 140ms ease; }
.eis-switch button { position: relative; z-index: 1; background: transparent; color: var(--text-2); padding: .28rem .62rem; border: 1px solid transparent; border-radius: var(--radius-sm, 6px); font: inherit; font-size: .8rem; white-space: nowrap; transition: color 140ms ease; }
.eis-switch button[aria-pressed='true'] { color: var(--text); font-weight: 700; }
.eis-switch button span { color: inherit; margin-left: .18rem; font-weight: 700; }

/* Indicator cards list */
.eis-register { position: relative; border: 1px solid var(--border); border-top: 2px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 42%, var(--border)); border-radius: var(--radius-lg, 12px); background: var(--bg2); box-shadow: var(--card-shadow, none); overflow: hidden; }
.eis-indicator { position: relative; display: grid; grid-template-columns: minmax(0, 1.45fr) auto; align-items: center; gap: .65rem 1.4rem; padding: 1rem 1.25rem; animation: ns-p3-row-in 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; animation-delay: calc(var(--row-idx, 0) * 18ms); transition: background-color 160ms ease; }
.eis-indicator::before { content: ''; position: absolute; left: 0; top: 4px; bottom: 4px; width: 3px; border-radius: 0 2px 2px 0; background: var(--p3-cyan, var(--accent)); transform: scaleY(0.22); opacity: 0; transform-origin: center; transition: transform 140ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), opacity 120ms ease; pointer-events: none; }
.eis-indicator::after { content: ''; position: absolute; top: 7px; right: 7px; width: 10px; height: 10px; border-top: 2px solid var(--p3-cyan, var(--accent)); border-right: 2px solid var(--p3-cyan, var(--accent)); opacity: 0; transform: translate(3px, -3px); transition: opacity 150ms ease, transform 160ms cubic-bezier(0.16, 1, 0.3, 1); pointer-events: none; }
.eis-indicator:hover::after { opacity: 0.9; transform: translate(0, 0); }
.eis-indicator + .eis-indicator { border-top: 1px solid var(--border-soft, var(--border)); }
.eis-indicator:hover { background-color: var(--row-hover, var(--p3-cobalt-soft, color-mix(in srgb, var(--surface-2) 60%, transparent))); background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent) 0%, transparent 60%); }
.eis-indicator:hover::before { transform: scaleY(1); opacity: 1; }
.eis-indicator-lost { background: color-mix(in srgb, var(--danger-soft) 18%, transparent); }
.eis-indicator-issue { background: color-mix(in srgb, var(--danger-soft) 28%, transparent); }
.eis-indicator-lost::before, .eis-indicator-issue::before { background: var(--danger); transform: scaleY(1); opacity: 1; }
.eis-indicator-name { display: flex; align-items: center; gap: .4rem .55rem; flex-wrap: wrap; transition: transform 160ms var(--p3-ease, ease); }
.eis-indicator:hover .eis-indicator-name { transform: translateX(2px); }
.eis-indicator-name h3 { font-size: 1.04rem; font-weight: 700; line-height: 1.34; color: var(--text); }
.eis-indicator-rule, .eis-method { color: var(--text-2); font-size: .88rem; line-height: 1.5; }
.eis-indicator-rule { margin-top: 6px; }
.eis-indicator-rule p, .eis-method p { margin-top: .35rem; white-space: pre-line; max-width: 66ch; line-height: 1.55; }
.eis-indicator-rule[open] p { animation: ns-p3-expand-in 170ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.eis-points { display: inline-block; flex: none; background: var(--accent-soft); color: var(--accent); border-radius: 5px; padding: .18rem .52rem; font-size: .78rem; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
.eis-points[data-loss='true'] { background: var(--danger-soft); color: var(--danger); }
.eis-header-points { margin-inline-start: .55rem; vertical-align: middle; font-size: .82rem; }
.eis-measures { display: grid; gap: .45rem; min-width: 0; }
.eis-measure + .eis-measure { padding-top: .48rem; border-top: 1px solid var(--border-soft, var(--border)); }
.eis-measure dl { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 0; margin: 0; padding: 0; background: transparent; border: 0; border-radius: 0; }
.eis-measure dl > div { display: grid; justify-items: end; text-align: end; gap: .12rem; padding: .15rem .78rem; min-width: 5.2rem; border: 0; border-radius: 0; background: transparent; }
.eis-measure dl > div:last-child { padding-inline-end: 0; }
.eis-measure dl > div + div { border-inline-start: 1px solid var(--border-soft, var(--border)); }
.eis-measure dt { font-size: 0.75rem; font-weight: 600; color: var(--text-2); letter-spacing: .02em; overflow-wrap: anywhere; }
.eis-measure dd { display: flex; align-items: center; justify-content: flex-end; min-height: 1.75rem; font-family: var(--font-mono); font-size: .98rem; font-weight: 700; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.eis-measure [data-status='sesuai'] dd { color: var(--success); }
.eis-submeasure { color: var(--text-2); font-size: .8rem; font-weight: 600; margin-bottom: .35rem !important; text-align: end; }
.eis-conversion-value { font-weight: 750; color: var(--accent); }
.eis-conversion-check { color: var(--text-2); }
.eis-conversion-check small { display: block; margin-top: .1rem; font-size: 0.75rem; color: var(--text-2); font-variant-numeric: tabular-nums; }
.eis-conversion-total { display: flex; justify-content: space-between; gap: .6rem; padding: .85rem 1rem; background: var(--accent-soft); color: var(--accent); font-weight: 700; }
.eis-table-scroll { overflow: auto; max-width: 100%; scrollbar-width: thin; border-radius: 10px; border: 1px solid var(--border-soft, var(--border)); }
.eis-page table { border-collapse: collapse; width: 100%; font-size: .92rem; }
.eis-page th, .eis-page td { padding: .66rem .85rem; border-bottom: 1px solid var(--border-soft, var(--border)); text-align: start; }
.eis-page thead th { background: var(--surface-2); color: var(--text-2); font-size: .78rem; letter-spacing: .045em; text-transform: uppercase; font-weight: 700; border-bottom: 1.5px solid var(--border); }
.eis-page tbody tr { transition: background-color 140ms ease, box-shadow 140ms ease; }
.eis-page tbody tr:hover { background-color: var(--row-hover, var(--p3-cobalt-soft)); background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent) 0%, transparent 60%); box-shadow: inset 3px 0 0 var(--p3-cyan, var(--accent)); }
.eis-page tbody tr:last-child > * { border-bottom: 0; }
.eis-num-table :is(th, td):not(:first-child) { text-align: right; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.eis-num-table thead th:not(:first-child) { font-family: var(--font-sans); }

/* Count button cells */
.eis-count { display: inline-flex; align-items: center; justify-content: center; min-width: 2.35rem; min-height: 1.95rem; padding: .15rem .55rem; border: 1px solid var(--border); border-radius: 7px; background: var(--bg2); color: var(--text); font: inherit; font-size: .95rem; font-weight: 750; font-variant-numeric: tabular-nums; transition: border-color 140ms ease, background-color 140ms ease, transform 120ms ease, box-shadow 140ms ease; }
.eis-count:hover:not(:disabled) { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); transform: translateY(-1px); }
.eis-count:active:not(:disabled) { transform: scale(0.96); }
.eis-count-alert { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 42%, var(--border)); background: var(--danger-soft); }
.eis-count-alert:hover:not(:disabled) { border-color: var(--danger); background: color-mix(in srgb, var(--danger) 24%, var(--bg2)); color: var(--danger); }
.eis-empty { display: grid; justify-items: center; gap: .75rem; padding: 2.25rem 1rem; text-align: center; color: var(--text-2); }

/* Drawer with smooth entrance & leave motion */
.eis-drawer { position: fixed; inset: 0; margin: auto; width: min(58rem, calc(100% - 2rem)); max-width: none; max-height: calc(100dvh - 2rem); padding: 0; border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 42%, var(--border)); border-radius: 14px; background: var(--bg2); color: var(--text); box-shadow: 0 24px 80px rgb(0 0 0 / .45); overflow: auto; overscroll-behavior: contain; opacity: 0; transform: translateY(8px) translateX(6px); transition: opacity 190ms cubic-bezier(0.16, 1, 0.3, 1), transform 190ms cubic-bezier(0.16, 1, 0.3, 1), overlay 190ms allow-discrete, display 190ms allow-discrete; }
.eis-drawer::before { content: ''; display: block; position: sticky; top: 0; left: 0; width: 100%; height: 2px; z-index: 4; background: linear-gradient(90deg, var(--p3-cyan, #38bdf8), var(--accent), transparent); transform-origin: left center; }
.eis-drawer[open] { opacity: 1; transform: translateY(0) translateX(0); }
.eis-drawer[open]::before { animation: ns-hud-laser-x 230ms cubic-bezier(0.16, 1, 0.3, 1) both; }
@starting-style { .eis-drawer[open] { opacity: 0; transform: translateY(8px) translateX(6px); } }
.eis-drawer::backdrop { background: rgb(4 10 22 / 0); backdrop-filter: blur(0px); transition: background-color 220ms ease, backdrop-filter 220ms ease, overlay 220ms allow-discrete, display 220ms allow-discrete; }
.eis-drawer[open]::backdrop { background: rgb(4 10 22 / .64); backdrop-filter: blur(5px); }
@media (max-width: 768px) {
    .eis-drawer[open]::backdrop { backdrop-filter: none; background: rgb(4 10 22 / .68); }
}
@starting-style { .eis-drawer[open]::backdrop { background: rgb(4 10 22 / 0); backdrop-filter: blur(0px); } }
.eis-drawer-header { position: sticky; top: 0; z-index: 1; display: flex; align-items: flex-start; justify-content: space-between; gap: .7rem; padding: 1.05rem clamp(1rem, 3vw, 1.5rem); border-bottom: 1px solid var(--border); background: var(--bg2); }
.eis-drawer-header h2 { margin-top: .2rem; font-size: clamp(1.15rem, 3vw, 1.6rem); line-height: 1.24; }
.eis-drawer-body { display: grid; gap: .95rem; padding: 1.05rem clamp(1rem, 3vw, 1.5rem) 1.5rem; }
.eis-drawer[open] .eis-drawer-body > * { animation: ns-drawer-cascade 220ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.eis-drawer[open] .eis-drawer-body > *:nth-child(2) { animation-delay: 35ms; }
.eis-drawer[open] .eis-drawer-body > *:nth-child(3) { animation-delay: 70ms; }
.eis-drawer[open] .eis-drawer-body > *:nth-child(4) { animation-delay: 105ms; }
@keyframes ns-drawer-cascade {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
}
.eis-section-heading { display: flex; justify-content: space-between; align-items: center; gap: .5rem; margin-bottom: .55rem; }
.eis-section-heading h3, .eis-local-bar h3 { font-size: 1rem; }
.eis-verdict { padding: .62rem .8rem; border: 1px solid var(--border); border-radius: 10px; font-size: .92rem; font-weight: 700; line-height: 1.4; }
.eis-verdict[data-tone='warn'] { background: var(--warn-soft); border-color: color-mix(in srgb, var(--warn) 45%, transparent); color: var(--warn); }
.eis-verdict[data-tone='info'] { background: color-mix(in srgb, var(--success-soft) 70%, transparent); border-color: color-mix(in srgb, var(--success) 35%, transparent); color: var(--text); }
.eis-about { color: var(--text-2); font-size: .82rem; }
.eis-about summary { cursor: pointer; font-weight: 650; }
.eis-about p { margin-top: .35rem; line-height: 1.5; }
.eis-local-bar { padding-top: .75rem; border-top: 1px solid var(--border); }
.eis-audit-skeleton { display: grid; gap: .5rem; padding: .2rem 0; }
.eis-skeleton-bar { display: block; height: .95rem; border-radius: 6px; background: linear-gradient(90deg, var(--bg3) 25%, color-mix(in srgb, var(--bg3) 55%, var(--bg2)) 37%, var(--bg3) 63%); background-size: 400% 100%; animation: eis-shimmer 1.4s ease-in-out infinite; }
@keyframes eis-shimmer { 0% { background-position: 100% 50%; } 100% { background-position: 0 50%; } }
.eis-drawer .eis-provenance { margin-top: .4rem; color: var(--text-2); font-size: .82rem; line-height: 1.48; }
.eis-method { margin-top: .55rem; }
.eis-comparison { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(5rem, 100%), 1fr)); gap: 0; border-top: 1px solid var(--border-soft, var(--border)); border-bottom: 1px solid var(--border-soft, var(--border)); }
.eis-comparison div { min-width: 0; padding: .6rem .75rem; }
.eis-comparison div + div { border-inline-start: 1px solid var(--border-soft, var(--border)); }
.eis-comparison dt { color: var(--text-2); font-size: .78rem; }
.eis-comparison dd { font-family: var(--font-mono); font-size: 1.12rem; font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.eis-comparison [data-status='sesuai'] dd { color: var(--success); }
.eis-comparison [data-status='tidak'] dd { color: var(--danger); }
.eis-drawer-body [role='status'], .eis-hearing-context > p { color: var(--text-2); font-size: .86rem; line-height: 1.5; }
.eis-times { display: flex; flex-wrap: wrap; gap: .45rem 1.1rem; font-size: .8rem; }
.eis-drawer-body .eis-times { margin-top: .45rem; }
.eis-times dt { color: var(--text-2); }
.eis-times dd { font-weight: 650; font-variant-numeric: tabular-nums; }
.eis-mismatch { margin-top: .35rem !important; color: var(--text); font-weight: 650; }
.eis-hearing-context h4 { font-size: .95rem; }
.eis-hearing-context .eis-table-scroll { margin-top: .55rem; border: 1px solid var(--border); border-radius: 10px; }
.eis-hearing-context small { display: block; margin-top: .12rem; color: var(--text-2); font-size: .77rem; }
.eis-hearing-context a, .eis-evidence a { color: var(--accent); text-underline-offset: .16em; }
.eis-raw-entries { padding: .8rem 0 0; border-top: 1px solid var(--border-soft, var(--border)); }
.eis-raw-entries summary { font-weight: 700; font-size: .88rem; }
.eis-raw-entries summary span { display: block; color: var(--text-2); font-weight: 450; }
.eis-raw-entries[open] summary { margin-bottom: .6rem; }
.eis-findings { list-style: none; margin: 0; padding: 0; }
.eis-findings li { border: 1px solid var(--border); border-radius: 10px; margin-bottom: .5rem; overflow: hidden; }
.eis-evidence-btn { display: flex; justify-content: space-between; width: 100%; padding: .7rem .8rem; border: 0; background: var(--bg3); color: var(--text); font: inherit; font-weight: 650; text-align: start; transition: background-color 140ms ease; }
.eis-evidence-btn:hover { background: var(--surface-2); }
.eis-evidence { padding: .75rem .8rem; }
.eis-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* Vue Transitions: Insight grid-accordion & FLIP row reorder */
.eis-insight-shell { display: grid; grid-template-rows: 1fr; }
.eis-insight-shell-inner { overflow: hidden; min-height: 0; }
.eis-reveal-enter-active { transition: grid-template-rows 240ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms cubic-bezier(0.16, 1, 0.3, 1), transform 220ms cubic-bezier(0.16, 1, 0.3, 1); }
.eis-reveal-leave-active { transition: grid-template-rows 170ms ease-out, opacity 140ms ease-out, transform 140ms ease-out; }
.eis-reveal-enter-from,
.eis-reveal-leave-to { grid-template-rows: 0fr; opacity: 0; transform: translateY(-4px); }
.eis-reveal-enter-to,
.eis-reveal-leave-from { grid-template-rows: 1fr; opacity: 1; transform: translateY(0); }

@media (max-width: 1180px) {
    .eis-tabs-rail { flex-direction: column; align-items: stretch; gap: .55rem; border-bottom: 0; }
    .eis-tabs { border-bottom: 2px solid var(--border); }
    .eis-toolbar-switches { margin-left: 0; padding-bottom: 0; }
}
.eis-row-move { transition: transform 320ms cubic-bezier(0.16, 1, 0.3, 1); }
.eis-row-enter-active { transition: opacity 200ms cubic-bezier(0.16, 1, 0.3, 1), transform 200ms cubic-bezier(0.16, 1, 0.3, 1); }
.eis-row-leave-active { transition: opacity 120ms ease; }
.eis-row-enter-from, .eis-row-leave-to { opacity: 0; transform: translateY(4px); }

.eis-mobile-more-wrap,
.eis-btn-label-short,
.eis-pillar-issue-short,
.eis-drawer-handle,
.eis-mobile-alert-toggle { display: none; }

@media (max-width: 830px) {
    .eis-insight-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .eis-insight-btn:nth-child(odd) { border-inline-start: 0; }
    .eis-insight-btn:nth-child(n+3) { border-top: 1px solid var(--border-soft, var(--border)); }
    .eis-pillars { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .eis-pillar + .eis-pillar { border-inline-start: 0; }
    .eis-pillar:nth-child(even) { border-inline-start: 1px solid var(--border); }
    .eis-pillar:nth-child(n+3) { border-top: 1px solid var(--border); }
    .eis-indicator { grid-template-columns: minmax(0, 1fr); gap: .7rem; }
    .eis-measure dl { justify-content: flex-start; }
    .eis-measure dl > div { justify-items: start; text-align: start; padding-inline-start: 0; padding-inline-end: .75rem; }
    .eis-measure dl > div + div { padding-inline-start: .75rem; }
    .eis-measure dd { justify-content: flex-start; }
    .eis-submeasure { text-align: start; }
}
@media (max-width: 560px) {
    .eis-hero-top { padding: .85rem .95rem; gap: .6rem; }
    .eis-hero-art { display: none; }
    .eis-hero-sub { font-size: .78rem; }
    .eis-score { width: 100%; border-inline-start: 0; border-top: 1px solid var(--border); padding-inline-start: 0; padding-top: .7rem; justify-content: flex-start; gap: .9rem; }
    .eis-score::after { display: none; }
    .eis-score-meta { justify-items: start; text-align: start; min-width: 0; flex: 1 1 auto; }
    .eis-score-subline { justify-content: flex-start; }
    .eis-score-value { font-size: 1.72rem; }
    .eis-toolbar-switches, .eis-tabs-rail { min-width: 0; }
    .eis-active-bar { width: 100%; justify-content: space-between; }
    .eis-count-inline { display: none; }
    .eis-toolbar-switches { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; width: 100%; }
    .eis-search-wrap { grid-row: 1; grid-column: 1; }
    .eis-sort-loss-btn { grid-row: 1; grid-column: 2; min-height: 38px; height: 38px; white-space: nowrap; }
    .eis-switch { grid-row: 2; grid-column: 1 / -1; padding-right: 18px; -webkit-mask-image: linear-gradient(to right, #000 88%, transparent 100%); mask-image: linear-gradient(to right, #000 88%, transparent 100%); }
    .eis-controls { width: 100%; display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; }
    .eis-period-wrap { flex: 1 1 0; min-width: 0; gap: 0; }
    .eis-period-caption { display: none; }
    .eis-period-picker { width: 100%; display: grid; grid-template-columns: 34px minmax(0, 1fr) 34px; height: 40px; }
    .eis-period-step { width: 34px; flex: 0 0 34px; }
    .eis-period-center { width: 100%; min-width: 0; justify-content: center; }
    .eis-period-label-btn { width: 100%; justify-content: center; padding: 0 .35rem; font-size: .8rem; gap: .25rem; overflow: hidden; text-overflow: ellipsis; }
    .eis-desktop-only-ctrl { display: none !important; }
    .eis-mobile-more-wrap { display: inline-flex; flex: 0 0 auto; }
    .eis-mobile-more-btn { width: 40px; min-width: 40px; min-height: 40px; height: 40px; padding: 0; font-size: 1.2rem; line-height: 1; justify-content: center; }
    .eis-btn-label-full { display: none; }
    .eis-btn-label-short { display: inline; white-space: nowrap; }
    .eis-mobile-alert-toggle { display: flex; }
    .eis-page .eis-alert-stack { display: none; }
    .eis-page .eis-alert-stack.is-mobile-open { display: grid; gap: .55rem; }
    .eis-insight-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; padding: 8px 0; border-block: 0; }
    .eis-insight-btn { flex-direction: column; align-items: flex-start; justify-content: center; gap: 3px; white-space: normal; min-width: 0; min-height: 54px; padding: 10px 26px 10px 12px; font-size: .76rem; line-height: 1.25; border-radius: 10px; background: var(--bg2); border: 1px solid var(--border-soft, var(--border)); }
    .eis-insight-btn strong { margin-inline-start: 0; font-size: .78rem; overflow-wrap: anywhere; }
    .eis-insight-btn::after { position: absolute; top: 10px; right: 10px; margin-inline-start: 0; }
    .eis-insight-btn:nth-child(odd),
    .eis-insight-btn:nth-child(even) { border-inline-start: 1px solid var(--border-soft, var(--border)) !important; }
    .eis-insight-btn:nth-child(n+3) { border-top: 1px solid var(--border-soft, var(--border)); }
    .eis-diff-banner { padding: 10px 12px; gap: 6px; }
    .eis-diff-head { justify-content: space-between; align-items: center; gap: 6px 8px; }
    .eis-diff-head strong { order: 3; width: 100%; font-size: .8rem; line-height: 1.38; }
    .eis-diff-toggle-btn { order: 2; margin-inline-start: 0; }
    .eis-primary, .eis-secondary { min-height: 40px; height: 40px; padding: .35rem .72rem; font-size: .8rem; flex: 0 0 auto; white-space: nowrap; }
    .eis-source { display: none; }
    .eis-pillar-head { gap: 4px; flex-wrap: nowrap; }
    .eis-pillar-name { font-size: .76rem; min-width: 0; }
    .eis-pillar-issue-full { display: none; }
    .eis-pillar-issue-short { display: inline-flex; align-items: center; gap: 3px; font-size: 0.72rem; font-weight: 700; line-height: 1.2; }
    .eis-pillar-issue { display: inline-flex; align-items: center; flex: 0 0 auto; padding: 2px 6px; border-radius: 999px; line-height: 1.2; }
    .eis-tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; scroll-snap-type: x proximity; -webkit-overflow-scrolling: touch; -webkit-mask-image: linear-gradient(to right, #000 88%, transparent 100%); mask-image: linear-gradient(to right, #000 88%, transparent 100%); }
    .eis-tabs::-webkit-scrollbar { display: none; }
    .eis-tabs button { min-height: 40px; padding: 8px 14px; font-size: .84rem; scroll-snap-align: start; clip-path: none; border-radius: 8px 8px 0 0; }
    .eis-tab-slider::before { display: none; }
    .eis-pillar-inner { padding: .72rem .85rem; }
    .eis-search-wrap, .eis-search-input, .eis-search-input:focus { width: 100%; }
    .eis-switch { flex-wrap: nowrap; width: 100%; overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
    .eis-switch::-webkit-scrollbar { display: none; }
    .eis-switch button { white-space: nowrap; flex: 0 0 auto; min-height: 36px; }
    .eis-indicator { padding: .9rem; gap: .55rem; }
    .eis-indicator-name { gap: .38rem .5rem; }
    .eis-audit-btn { width: 100%; justify-content: center; min-height: 38px; margin-top: .25rem; padding: 0 12px; border-radius: 8px; background: var(--accent-soft); text-decoration: none; }
    .eis-meta-dot { display: none; }
    .eis-measure dl { gap: .4rem; }
    .eis-conversion th, .eis-conversion td { padding: .48rem .38rem; }
    .eis-hearing-context table { min-width: 22rem; }
}
@media (max-width: 640px) {
    .eis-reconcile-table,
    .eis-reconcile-table tbody,
    .eis-sim-table,
    .eis-sim-table tbody { display: block; width: 100%; min-width: 0; }
    .eis-reconcile-table thead,
    .eis-sim-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .eis-reconcile-table tbody,
    .eis-sim-table tbody { display: grid; gap: 10px; }
    .eis-reconcile-table tr,
    .eis-sim-table tr { display: grid; gap: 6px; padding: 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
    .eis-reconcile-table th,
    .eis-reconcile-table td,
    .eis-sim-table th,
    .eis-sim-table td { display: grid; gap: 2px; padding: 0; border: 0; text-align: left !important; min-width: 0; }
    .eis-reconcile-table td[data-label="Status"],
    .eis-sim-table td[data-label="Status"] { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .eis-reconcile-table .eis-wa-mini-btn { width: 100%; min-height: 40px; justify-content: center; margin-top: 4px; }
    .eis-sim-table tr { grid-template-columns: auto minmax(0, 1fr); align-items: start; }
    .eis-sim-table td[data-label="Pilih"] { grid-row: 1; grid-column: 1; padding-top: 2px; }
    .eis-sim-table th[data-label="Indikator"] { grid-row: 1; grid-column: 2; }
    .eis-sim-table td[data-label="Aspek"],
    .eis-sim-table td[data-label="Status"],
    .eis-sim-table td[data-label="Poin hilang"],
    .eis-sim-table td[data-label="Dampak"] { grid-column: 1 / -1; }
    .eis-drawer { margin: auto 0 0 0; width: 100%; max-height: 88dvh; border-radius: 16px 16px 0 0; border-bottom: 0; transform: translateY(24px); }
    .eis-drawer[open] { transform: translateY(0); }
    @starting-style { .eis-drawer[open] { opacity: 0; transform: translateY(24px); } }
    .eis-drawer-handle { display: block; width: 42px; height: 4px; margin: 8px auto 0; border-radius: 999px; background: color-mix(in srgb, var(--text-2) 38%, transparent); }
    .eis-drawer-close { min-height: 40px; min-width: 68px; }
    .eis-drawer-body { padding-bottom: calc(1.5rem + env(safe-area-inset-bottom, 0px)); }
}
@media (orientation: landscape) and (max-height: 500px) {
    .eis-hero-top { padding: .7rem 1rem; gap: .5rem 1rem; }
    .eis-hero-copy h1 { font-size: 1.25rem; }
    .eis-hero-sub { display: none; }
    .eis-score { padding-inline-start: 1rem; min-width: 170px; }
    .eis-score-value { font-size: 1.6rem; }
    .eis-pillars { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .eis-pillar-inner { padding: .55rem .75rem; }
    .eis-pillar-pct { font-size: 1.08rem; }
    .eis-tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
    .eis-tabs button { min-height: 0; padding: 7px 13px; font-size: .84rem; }
    .eis-indicator { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); padding: .75rem .95rem; }
}
@media (prefers-reduced-motion: reduce) {
    .eis-pillar-bar > span, .eis-score-bar > span, .eis-count, .eis-drawer, .eis-audit-btn, .eis-search-input,
    .eis-switch-glider, .eis-reveal-enter-active, .eis-reveal-leave-active, .eis-row-move, .eis-row-enter-active, .eis-row-leave-active {
        transition-duration: 1ms !important;
        transform: none !important;
    }
    .eis-panel, .eis-spinner, .eis-hero-top::after, .eis-score::after, .eis-hero-copy::before, .eis-skeleton-bar, .eis-indicator,
    .eis-tabs button[aria-selected='true'], .eis-tabs button[aria-selected='true']::before, .eis-drawer[open]::before,
    .eis-gauge-shock, .eis-drawer[open] .eis-drawer-body > * {
        animation: none !important;
    }
}
html.ns-reduced-motion .eis-hero-top::after,
html.ns-reduced-motion .eis-score::after,
html.ns-reduced-motion .eis-hero-copy::before,
html.ns-reduced-motion .eis-panel,
html.ns-reduced-motion .eis-indicator,
html.ns-reduced-motion .eis-skeleton-bar,
html.ns-reduced-motion .eis-tabs button[aria-selected='true'],
html.ns-reduced-motion .eis-tabs button[aria-selected='true']::before,
html.ns-reduced-motion .eis-drawer[open]::before,
html.ns-reduced-motion .eis-gauge-shock,
html.ns-reduced-motion .eis-drawer[open] .eis-drawer-body > * {
    animation: none !important;
}
html.ns-reduced-motion .eis-drawer,
html.ns-reduced-motion .eis-switch-glider,
html.ns-reduced-motion .eis-pillar-bar > span,
html.ns-reduced-motion .eis-score-bar > span,
html.ns-reduced-motion .eis-gauge-fill {
    transition-duration: 1ms !important;
}
.eis-diff-more-btn { border: 1px solid var(--border); border-radius: 6px; background: var(--bg2); color: var(--accent); padding: .15rem .5rem; min-height: 0; font: inherit; font-size: 0.75rem; font-weight: 700; cursor: pointer; }
.eis-alert-stack { display: grid; gap: .65rem; }
.eis-mobile-alert-toggle { align-items: center; justify-content: space-between; width: 100%; min-height: 40px; padding: .48rem .85rem; border: 1px solid color-mix(in srgb, var(--warn) 38%, var(--border)); border-radius: 10px; background: color-mix(in srgb, var(--warn-soft) 72%, var(--bg2)); color: var(--text); font: inherit; font-size: .82rem; font-weight: 600; cursor: pointer; transition: border-color 140ms cubic-bezier(0.16, 1, 0.3, 1), background-color 140ms cubic-bezier(0.16, 1, 0.3, 1); }
.eis-mobile-alert-cta { color: var(--warn); font-weight: 700; font-size: .78rem; }
.eis-drawer-tech { border: 0; border-block: 1px solid var(--border-soft, var(--border)); border-radius: 0; background: transparent; padding: .55rem 0; }
.eis-drawer-tech summary { cursor: pointer; font-size: .84rem; font-weight: 700; color: var(--text-2); list-style-position: inside; }
.eis-drawer-tech-inner { display: grid; gap: .7rem; margin-top: .6rem; }
.eis-diff-banner { display: grid; gap: .45rem; padding: .6rem .95rem; border: 0; border-inline-start: 3px solid var(--accent); border-radius: 0 8px 8px 0; background: color-mix(in srgb, var(--accent-soft) 50%, transparent); font-size: .83rem; }
.eis-diff-head { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.eis-diff-toggle-btn { margin-inline-start: auto; }
.eis-diff-banner .eis-alert-pill[data-tone='up'] { background: var(--success); color: #fff; }
.eis-diff-banner .eis-alert-pill[data-tone='down'] { background: var(--danger); color: #fff; }
.eis-diff-chips { display: flex; flex-wrap: wrap; gap: .35rem; }
.eis-diff-chip { padding: .16rem .52rem; border-radius: 6px; font-size: .75rem; font-weight: 650; border: 0; background: color-mix(in srgb, var(--bg2) 85%, var(--border)); }
.eis-diff-chip[data-dir='improved'] { background: var(--success-soft); color: var(--success); }
.eis-diff-chip[data-dir='regressed'] { background: var(--danger-soft); color: var(--danger); }
.eis-wa-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; padding: .6rem .9rem; border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border)); border-radius: 10px; background: var(--accent-soft); font-size: .83rem; font-weight: 600; }
.eis-wa-pin-form { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
.eis-wa-pin-form input { height: 34px; padding: 0 .55rem; border: 1px solid var(--border); border-radius: 7px; background: var(--bg2); color: var(--text); font: inherit; }
.eis-reconcile-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem; }
.eis-pp-select { height: 34px; max-width: 14rem; border: 1px solid var(--border); border-radius: 8px; background: var(--bg2); color: var(--text); font: inherit; font-size: .78rem; padding: 0 .5rem; }
.eis-track-tag { display: inline-block; margin-inline-start: .35rem; padding: 1px 5px; border-radius: 4px; background: var(--bg3); color: var(--text-2); font-size: 0.75rem; text-transform: uppercase; }
.eis-rec-badge { display: inline-flex; padding: .12rem .45rem; border-radius: 5px; font-size: 0.75rem; font-weight: 700; background: var(--bg3); color: var(--text-2); white-space: nowrap; }
.eis-rec-badge[data-kind='fixable'] { background: var(--success-soft); color: var(--success); }
.eis-rec-badge[data-kind='hist'] { background: var(--warn-soft); color: var(--warn); }
.eis-rec-badge[data-kind='post'] { background: var(--info-soft); color: var(--info); }
.eis-rec-pill { display: inline-flex; align-items: center; padding: .12rem .45rem; border-radius: 6px; font-size: 0.75rem; font-weight: 700; background: var(--bg3); color: var(--text-2); }
.eis-rec-pill[data-tone='success'] { background: var(--success-soft); color: var(--success); }
.eis-rec-pill[data-tone='warn'] { background: var(--warn-soft); color: var(--warn); }
.eis-rec-pill[data-tone='danger'] { background: var(--danger-soft); color: var(--danger); }
.eis-rec-pill[data-tone='info'] { background: transparent; padding-inline: 2px; color: var(--text-3); font-weight: 600; }
.eis-subaudit-btn { margin-inline-start: .4rem; border: 0; padding: 0; background: none; color: var(--accent); font: inherit; font-size: 0.75rem; font-weight: 700; text-decoration: underline; cursor: pointer; }
.eis-wa-mini-btn, .eis-mis-sync-btn { border: 1px solid color-mix(in srgb, var(--success) 45%, var(--border)); border-radius: 6px; background: var(--success-soft); color: var(--success); padding: .16rem .48rem; font: inherit; font-size: 0.75rem; font-weight: 700; cursor: pointer; margin-inline-start: .35rem; }
.eis-mis-drawer-head { display: flex; justify-content: space-between; align-items: center; gap: .5rem; flex-wrap: wrap; }
.eis-sync-jump-link { font-size: .78rem; font-weight: 700; color: var(--accent); text-decoration: underline; }
.eis-local-bar-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.eis-cutoff-pills { display: inline-flex; gap: .25rem; }
.eis-cutoff-pills button { border: 1px solid var(--border); border-radius: 6px; background: var(--bg2); color: var(--text-2); padding: .2rem .48rem; font: inherit; font-size: 0.75rem; cursor: pointer; }
.eis-cutoff-pills button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 700; }
.eis-ssh-retry { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; padding: .6rem .8rem; border: 1px solid color-mix(in srgb, var(--danger) 45%, transparent); border-radius: 8px; background: var(--danger-soft); color: var(--danger); font-size: .82rem; font-weight: 600; }
.eis-satker-sync-box { display: grid; gap: .55rem; padding: .8rem 0 0; border-top: 1px solid var(--border-soft, var(--border)); }
.eis-stage-err { color: var(--danger); font-weight: 600; }
.eis-muted-dash { color: var(--text-2); }
</style>
