<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import Icon from '../components/Icon.vue'
import PageHeader from '../components/shell/PageHeader.vue'
import AnggaranRingGauge from '../components/anggaran/AnggaranRingGauge.vue'
import AnggaranAnimatedRupiah from '../components/anggaran/AnggaranAnimatedRupiah.vue'
import AnggaranDetailDrawer from '../components/anggaran/AnggaranDetailDrawer.vue'
import '../components/anggaran/anggaran.css'
import { useToast } from '../composables/useToast'
import { getAnggaranDetail, getAnggaranOverview, syncAnggaranNow } from '../lib/anggaranApi'
import {
    JENIS_BELANJA_META,
    buildDipaRiskCue,
    buildExecutiveSummaryCopy,
    buildExecutiveVerdict,
    buildTrendPointDelta,
    computeMonthlyAverage,
    computePaceBenchmark,
    computeRingGainMeta,
    computeTargetGapRupiah,
    computeTrendAcceleration,
    computeTrendNarrative,
    computeYearEndProjection,
    detectPaguRevisions,
    formatBurnRateContext,
    formatDeltaPersen,
    formatMonthlyVelocity,
    formatPersen,
    formatQuarterProgress,
    formatRelativeSyncAge,
    formatRupiah,
    formatRupiahCompact,
    formatRupiahSpoken,
    formatSyncTimeWib,
    formatYoyTooltip,
    friendlyGroupLabel,
    friendlyGroupPurpose,
    jenisBelanjaSubtitle,
    paceBadgeForSummary,
    realizationTone,
    shortPeriodLabel,
    spotlightStatusTag
} from '../lib/anggaranFormat'

const toast = useToast()

const loading = ref(true)
const switchingPeriod = ref(false)
const syncing = ref(false)
const syncingAll = ref(false)
const syncJustDone = ref(false)
const dataSweepActive = ref(false)
const deltaPulseActive = ref(false)
const errorMsg = ref('')
const overview = shallowRef(null)
const showMoreMenu = ref(false)
const copySummaryDone = ref(false)
const focusMode = ref(false)
const liveAnnouncement = ref('')
const bandsInView = ref(false)
const scrollY = ref(0)

// Hover magnetic rail states (#33)
const compRail = ref({ top: 0, h: 0, show: false })
const spot01Rail = ref({ top: 0, h: 0, show: false })
const spot03Rail = ref({ top: 0, h: 0, show: false })
const analyticsBandRef = ref(null)
const spotlightBandRef = ref(null)

const selectedYear = ref(null)
const selectedPeriodKey = ref('') // "annual" or "1".."12"

const compositionScope = ref('combined') // combined | 01 | 03
const hoveredJenis = ref('')
const hoveredDipaZone = ref('') // '' | '01' | '03'
const trendMode = ref('pct') // pct | monthly
const trendScope = ref('combined') // combined | 01 | 03
const hoveredTrend = ref(null)
const hoveredTrendIdx = ref(-1)
const clickedTrendBulan = ref(-1)

const heroBandRef = ref(null)
const activeHeroSlide = ref(0)
const moreMenuRef = ref(null)
const moreBtnRef = ref(null)

const compTabsRef = ref(null)
const trendTabsRef = ref(null)
const compGlider = ref({ x: 0, w: 0, ready: false })
const trendGlider = ref({ x: 0, w: 0, ready: false })

const drawerOpen = ref(false)
const drawerLoading = ref(false)
const drawerData = shallowRef(null)
const drawerInitialDipa = ref('all')
const drawerInitialSearch = ref('')
const drawerInitialJenis = ref('all')
const drawerInitialStatus = ref('all')
const drawerInitialViewMode = ref('')
const drawerAutoFocusSearch = ref(false)

let autoPollTimer = null
let clockTickTimer = null
let sweepTimer = null
let syncDoneTimer = null
let copyDoneTimer = null
let deltaTimer = null
let clickPulseTimer = null
let resizeObserver = null
let bandObserver = null
let pageScrollEl = null
let lastTriggerEl = null

const nowTick = ref(Date.now())
const syncAge = computed(() => formatRelativeSyncAge(syncMeta.value?.lastSyncAt, nowTick.value))

const hasData = computed(() => Boolean(overview.value?.hasData))
const combined = computed(() => overview.value?.combined || null)
const dipa01 = computed(() => overview.value?.dipa01 || null)
const dipa03 = computed(() => overview.value?.dipa03 || null)
const syncMeta = computed(() => overview.value?.syncMeta || null)
const selectedPeriod = computed(() => overview.value?.selectedPeriod || null)
const availablePeriods = computed(() => Array.isArray(overview.value?.availablePeriods) ? overview.value.availablePeriods : [])
const monthlyTrend = computed(() => Array.isArray(overview.value?.monthlyTrend) ? overview.value.monthlyTrend : [])
const trendWithRevisions = computed(() => detectPaguRevisions(monthlyTrend.value))
const prevMonthDelta = computed(() => overview.value?.prevMonthDelta || null)
const yoyComparison = computed(() => overview.value?.yoyComparison || null)

const combinedSummary = computed(() => combined.value?.summary || null)
const isSyncBusy = computed(() => Boolean(syncing.value || syncingAll.value || syncMeta.value?.syncInProgress))

const headerSub = computed(() => {
    if (syncMeta.value?.lastSyncAt) {
        return `Pengadilan Negeri Natuna · Diperbarui ${formatSyncTimeWib(syncMeta.value.lastSyncAt)}`
    }
    return 'Pengadilan Negeri Natuna · Data resmi SAKTI & OMSPAN'
})

const sourceLabelShort = computed(() => (selectedPeriod.value?.format === 'sakti_detail' ? 'SP2D SAKTI' : 'Ringkasan OMSPAN'))

const pace = computed(() => computePaceBenchmark({
    bulan: selectedPeriod.value?.bulan || 1,
    isAnnualSummary: Boolean(selectedPeriod.value?.isAnnualSummary),
    persen: combinedSummary.value?.persen || 0,
    pagu: combinedSummary.value?.pagu || 0,
    lockPagu: combinedSummary.value?.lockPagu || 0,
    realisasiSd: combinedSummary.value?.realisasiSd || 0,
    sisa: combinedSummary.value?.sisa || 0
}))

const targetGap = computed(() => computeTargetGapRupiah(combinedSummary.value, pace.value.targetPersen))
const combinedInsights = computed(() => combined.value?.insights || { overPaguItems: 0, zeroRealizationItems: 0, activeMonthItems: 0, totalItems: 0 })
const hasAnomalySignals = computed(() => Boolean(hasData.value && (combinedInsights.value.overPaguItems > 0 || combinedInsights.value.zeroRealizationItems > 0)))
const trendAcceleration = computed(() => computeTrendAcceleration(trendWithRevisions.value))
const yearEndProjection = computed(() => computeYearEndProjection(trendWithRevisions.value))
const executiveVerdict = computed(() => buildExecutiveVerdict(overview.value, pace.value))
const quarterSteps = computed(() => formatQuarterProgress(selectedPeriod.value?.bulan || 1, Boolean(selectedPeriod.value?.isAnnualSummary)))
const dipa01PaceBadge = computed(() => paceBadgeForSummary(dipa01.value?.summary, selectedPeriod.value?.bulan || 1, Boolean(selectedPeriod.value?.isAnnualSummary)))
const dipa03PaceBadge = computed(() => paceBadgeForSummary(dipa03.value?.summary, selectedPeriod.value?.bulan || 1, Boolean(selectedPeriod.value?.isAnnualSummary)))
const dipa01RiskCue = computed(() => selectedPeriod.value?.format === 'sakti_detail' ? buildDipaRiskCue(dipa01.value?.insights) : null)
const dipa03RiskCue = computed(() => selectedPeriod.value?.format === 'sakti_detail' ? buildDipaRiskCue(dipa03.value?.insights) : null)
const heroGainMeta = computed(() => computeRingGainMeta(combinedSummary.value?.persen || 0, prevPersenOf(combinedSummary.value)))
const dipa01MomText = computed(() => formatMonthlyVelocity(prevMonthDelta.value?.deltaDipa01Persen, prevMonthDelta.value?.prevShortLabel))
const dipa03MomText = computed(() => formatMonthlyVelocity(prevMonthDelta.value?.deltaDipa03Persen, prevMonthDelta.value?.prevShortLabel))
const trendNarrative = computed(() => computeTrendNarrative(trendWithRevisions.value, trendMode.value === 'monthly' ? yearEndProjection.value : null))
const burnRateHint = computed(() => formatBurnRateContext(pace.value))
const overBreakdownTooltip = computed(() => `DIPA 01: ${Number(dipa01.value?.insights?.overPaguItems || 0)} · DIPA 03: ${Number(dipa03.value?.insights?.overPaguItems || 0)}`)
const zeroBreakdownTooltip = computed(() => `DIPA 01: ${Number(dipa01.value?.insights?.zeroRealizationItems || 0)} · DIPA 03: ${Number(dipa03.value?.insights?.zeroRealizationItems || 0)}`)
const quarterRanges = { TW1: 'Jan–Mar', TW2: 'Apr–Jun', TW3: 'Jul–Sep', TW4: 'Okt–Des' }
const quarterStateLabel = { done: 'Selesai', current: 'Berjalan', upcoming: 'Mendatang' }

function trendPctOf(m) {
    if (!m) return 0
    if (trendScope.value === '01') return Number(m.dipa01Persen || 0)
    if (trendScope.value === '03') return Number(m.dipa03Persen || 0)
    return Number(m.persen || 0)
}

function trendMonthlyOf(m) {
    if (!m) return 0
    if (trendScope.value === '01') return Number(m.dipa01BulanIni || 0)
    if (trendScope.value === '03') return Number(m.dipa03BulanIni || 0)
    return Number(m.realisasiBulanIni || 0)
}

const trendMonthlyAvg = computed(() => computeMonthlyAverage(trendWithRevisions.value, trendScope.value))
const trendAvgLineBottomPct = computed(() => {
    if (trendMode.value !== 'monthly' || trendMonthlyAvg.value <= 0) return null
    return Math.min(96, Math.max(4, (trendMonthlyAvg.value / trendMaxMonthly.value) * 100))
})
const hoveredTrendDelta = computed(() => buildTrendPointDelta(trendWithRevisions.value, hoveredTrendIdx.value, trendScope.value))

const projectionLineCoords = computed(() => {
    const proj = yearEndProjection.value
    const list = trendWithRevisions.value
    if (!proj || list.length < 2) return null
    const maxY = Math.max(trendMaxPct.value, Math.min(115, proj.projectedPct))
    const x1 = ((proj.fromIdx + 0.5) / list.length) * 100
    const y1 = Math.max(0, Math.min(100, 100 - (proj.fromPct / maxY) * 100))
    const x2 = 100
    const y2 = Math.max(0, Math.min(100, 100 - (proj.toPct / maxY) * 100))
    return {
        x1: x1.toFixed(2),
        y1: y1.toFixed(2),
        x2: x2.toFixed(2),
        y2: y2.toFixed(2),
        projectedPct: proj.projectedPct
    }
})

function effectivePersenOf(summary) {
    if (!summary) return 0
    const eff = Math.max(0, Number(summary.pagu || 0) - Number(summary.lockPagu || 0))
    return eff > 0 ? Number(((Number(summary.realisasiSd || 0) / eff) * 100).toFixed(2)) : 0
}

function setMagneticRail(railRef, e) {
    const el = e?.currentTarget
    if (!el) return
    railRef.value = { top: el.offsetTop + 8, h: Math.max(16, el.offsetHeight - 16), show: true }
}

function toggleFocusMode() {
    focusMode.value = !focusMode.value
    showMoreMenu.value = false
    if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('ag-focus-mode', focusMode.value)
    }
}

const dipa01SharePct = computed(() => {
    const total = Number(combinedSummary.value?.pagu || 0)
    const p1 = Number(dipa01.value?.summary?.pagu || 0)
    if (!total) return 0
    return Number(((p1 / total) * 100).toFixed(1))
})

const dipa03SharePct = computed(() => {
    const total = Number(combinedSummary.value?.pagu || 0)
    const p3 = Number(dipa03.value?.summary?.pagu || 0)
    if (!total) return 0
    return Number(((p3 / total) * 100).toFixed(1))
})

function ringToneFor(summary, preferred = 'cobalt') {
    if (!summary) return preferred
    if (Number(summary.sisa) < 0 || Number(summary.persen) > 100) return 'danger'
    if (Number(summary.persen) >= 75) return 'emerald'
    return preferred
}

function toneTextClass(summary, fallback = 'is-accent-text') {
    if (!summary) return fallback
    const t = realizationTone(summary.persen, summary.sisa)
    if (t === 'danger') return 'is-danger-text'
    if (t === 'success') return 'is-ok-text'
    if (t === 'warn') return 'is-warn-text'
    if (t === 'muted') return ''
    return fallback
}

function prevPersenOf(summary) {
    if (!summary || !summary.pagu) return 0
    return Math.max(0, Math.min(100, (Number(summary.realisasiLalu || 0) / Number(summary.pagu)) * 100))
}

function triggerDataSweep() {
    dataSweepActive.value = false
    if (typeof window === 'undefined') return
    window.clearTimeout(sweepTimer)
    window.requestAnimationFrame(() => {
        dataSweepActive.value = true
        sweepTimer = window.setTimeout(() => { dataSweepActive.value = false }, 720)
    })
}

function triggerDeltaPulse() {
    deltaPulseActive.value = false
    if (typeof window === 'undefined') return
    window.clearTimeout(deltaTimer)
    window.requestAnimationFrame(() => {
        deltaPulseActive.value = true
        deltaTimer = window.setTimeout(() => { deltaPulseActive.value = false }, 1200)
    })
}

function onZoneMouseMove(e) {
    const el = e.currentTarget
    if (!el || typeof el.getBoundingClientRect !== 'function') return
    const rect = el.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100
    el.style.setProperty('--mx', `${x.toFixed(1)}%`)
    el.style.setProperty('--my', `${y.toFixed(1)}%`)
}

function onHeroScroll() {
    const el = heroBandRef.value
    if (!el || typeof window === 'undefined' || window.innerWidth > 720) return
    const width = Math.max(1, el.clientWidth)
    const idx = Math.round(el.scrollLeft / width)
    activeHeroSlide.value = Math.max(0, Math.min(2, idx))
}

function scrollToHeroSlide(idx) {
    const el = heroBandRef.value
    if (!el) return
    activeHeroSlide.value = idx
    el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' })
}

function updateGlider(containerEl, targetRef) {
    if (!containerEl) return
    const active = containerEl.querySelector('.ag-tab-line.is-active')
    if (!active) return
    targetRef.value = {
        x: active.offsetLeft,
        w: active.offsetWidth,
        ready: true
    }
}

function syncAllGliders() {
    updateGlider(compTabsRef.value, compGlider)
    updateGlider(trendTabsRef.value, trendGlider)
}

watch(compositionScope, () => nextTick(() => updateGlider(compTabsRef.value, compGlider)))
watch(trendMode, () => nextTick(() => updateGlider(trendTabsRef.value, trendGlider)))
watch(hasData, () => nextTick(() => syncAllGliders()))

const activeComposition = computed(() => {
    if (compositionScope.value === '01') return dipa01.value?.byJenisBelanja || null
    if (compositionScope.value === '03') return dipa03.value?.byJenisBelanja || null
    return combined.value?.byJenisBelanja || null
})

const activeCompositionTotal = computed(() => {
    const b = activeComposition.value
    if (!b) return 0
    return Number(b.pegawai?.pagu || 0) + Number(b.barang?.pagu || 0) + Number(b.modal?.pagu || 0) + Number(b.lainnya?.pagu || 0)
})

const compositionRows = computed(() => {
    const b = activeComposition.value
    if (!b) return []
    const total = activeCompositionTotal.value || 1
    return JENIS_BELANJA_META
        .map(meta => ({
            ...meta,
            ...(b[meta.key] || { pagu: 0, realisasiSd: 0, realisasiBulanIni: 0, sisa: 0, persen: 0 }),
            sharePct: Number(((Number(b[meta.key]?.pagu || 0) / total) * 100).toFixed(1))
        }))
        .filter(row => row.pagu > 0 || row.realisasiSd > 0)
})

const dipa01AllGroupsCount = computed(() => (dipa01.value?.topGroups || []).length)
const dipa03AllGroupsCount = computed(() => (dipa03.value?.topGroups || []).length)
const dipa01TopGroups = computed(() => (dipa01.value?.topGroups || []).slice(0, 4))
const dipa03TopGroups = computed(() => (dipa03.value?.topGroups || []).slice(0, 4))

const trendMaxMonthly = computed(() => {
    const vals = trendWithRevisions.value.map(m => trendMonthlyOf(m))
    return Math.max(1, ...vals)
})

const trendMaxPct = computed(() => {
    const vals = trendWithRevisions.value.map(m => trendPctOf(m))
    return Math.max(100, ...vals)
})

const trendPeakBulan = computed(() => {
    const list = trendWithRevisions.value
    if (!list.length) return -1
    let best = list[0]
    for (const m of list) {
        const val = trendMode.value === 'monthly' ? trendMonthlyOf(m) : trendPctOf(m)
        const bestVal = trendMode.value === 'monthly' ? trendMonthlyOf(best) : trendPctOf(best)
        if (val >= bestVal) best = m
    }
    return best?.bulan ?? -1
})

function shouldShowBarValue(m, idx) {
    if (!m) return false
    const isActive = !selectedPeriod.value?.isAnnualSummary && selectedPeriod.value?.bulan === m.bulan
    return isActive || hoveredTrendIdx.value === idx || m.bulan === trendPeakBulan.value
}

const targetLinePoints = computed(() => {
    const list = trendWithRevisions.value
    if (list.length < 2) return ''
    const maxY = trendMaxPct.value
    return list
        .map((m, idx) => {
            const x = ((idx + 0.5) / list.length) * 100
            const ideal = (Number(m.bulan) / 12) * 100
            const y = Math.max(0, Math.min(100, 100 - (ideal / maxY) * 100))
            return `${x.toFixed(2)},${y.toFixed(2)}`
        })
        .join(' ')
})

const tooltipStyle = computed(() => {
    const total = trendWithRevisions.value.length
    if (!total || hoveredTrendIdx.value < 0) return null
    const rawPct = ((hoveredTrendIdx.value + 0.5) / total) * 100
    const clamped = Math.max(18, Math.min(82, rawPct))
    return { left: `${clamped.toFixed(1)}%` }
})

const needleStyle = computed(() => {
    const total = trendWithRevisions.value.length
    if (!total || hoveredTrendIdx.value < 0) return null
    const pct = ((hoveredTrendIdx.value + 0.5) / total) * 100
    return { left: `${pct.toFixed(2)}%` }
})

const activeTrendSummary = computed(() => {
    if (hoveredTrend.value) return hoveredTrend.value
    if (selectedPeriod.value && !selectedPeriod.value.isAnnualSummary) {
        return trendWithRevisions.value.find(m => m.bulan === selectedPeriod.value.bulan) || null
    }
    return trendWithRevisions.value[trendWithRevisions.value.length - 1] || null
})

const hasSpotlight = computed(() => dipa01TopGroups.value.length > 0 || dipa03TopGroups.value.length > 0)
const isOmspanPeriod = computed(() => Boolean(hasData.value && !hasSpotlight.value && selectedPeriod.value && selectedPeriod.value.format !== 'sakti_detail'))
const isHistoricalPeriod = computed(() => {
    const years = overview.value?.availableYears || []
    const periods = availablePeriods.value
    if (!years.length || !periods.length || !selectedPeriod.value) return false
    const latestYear = years[0]
    if (selectedYear.value !== latestYear) return true
    const latestPeriod = periods[periods.length - 1]
    return latestPeriod && latestPeriod.fileId !== selectedPeriod.value.fileId
})

function parsePeriodKey(key) {
    if (key === 'annual') return { annual: true, bulan: null }
    const num = Number(key)
    if (Number.isInteger(num) && num >= 1 && num <= 12) return { annual: false, bulan: num }
    return { annual: false, bulan: null }
}

function syncSelectorsFromResponse(data) {
    if (!data?.selectedPeriod) return
    selectedYear.value = data.selectedYear
    selectedPeriodKey.value = data.selectedPeriod.isAnnualSummary ? 'annual' : String(data.selectedPeriod.bulan)
}

function announce(msg) {
    liveAnnouncement.value = ''
    if (typeof window === 'undefined') return
    window.requestAnimationFrame(() => { liveAnnouncement.value = msg })
}

async function loadOverview({ tahun = null, bulan = null, annual = false, quiet = false } = {}) {
    const alreadyLoaded = hasData.value
    const prevBulanIni = Number(combinedSummary.value?.realisasiBulanIni || 0)
    if (!quiet) {
        if (alreadyLoaded) switchingPeriod.value = true
        else loading.value = true
    }
    errorMsg.value = ''
    try {
        const res = await getAnggaranOverview({ tahun, bulan, annual })
        overview.value = res
        syncSelectorsFromResponse(res)
        if (alreadyLoaded && !quiet) {
            triggerDataSweep()
            const p = res?.selectedPeriod
            const s = res?.combined?.summary
            if (p && s) announce(`Menampilkan ${p.label}, realisasi ${formatPersen(s.persen)}.`)
        }
        const nextBulanIni = Number(res?.combined?.summary?.realisasiBulanIni || 0)
        if (alreadyLoaded && quiet && nextBulanIni > prevBulanIni) triggerDeltaPulse()
        await nextTick()
        syncAllGliders()
    } catch (err) {
        errorMsg.value = err?.message || 'Gagal memuat data Realisasi Anggaran.'
    } finally {
        loading.value = false
        switchingPeriod.value = false
    }
}

async function onYearChange() {
    selectedPeriodKey.value = ''
    await loadOverview({ tahun: selectedYear.value })
}

async function onPeriodChange() {
    const { annual, bulan } = parsePeriodKey(selectedPeriodKey.value)
    await loadOverview({ tahun: selectedYear.value, bulan, annual })
}

async function selectTrendMonth(bulan) {
    clickedTrendBulan.value = bulan
    if (typeof window !== 'undefined') {
        window.clearTimeout(clickPulseTimer)
        clickPulseTimer = window.setTimeout(() => { clickedTrendBulan.value = -1 }, 420)
    }
    if (!selectedPeriod.value?.isAnnualSummary && selectedPeriod.value?.bulan === bulan) return
    selectedPeriodKey.value = String(bulan)
    await loadOverview({ tahun: selectedYear.value, bulan, annual: false })
}

function stepPeriod(delta) {
    const list = availablePeriods.value
    if (list.length < 2) return
    const curIdx = list.findIndex(per => (per.isAnnualSummary ? 'annual' : String(per.bulan)) === selectedPeriodKey.value)
    if (curIdx < 0) return
    const nextIdx = curIdx + delta
    if (nextIdx < 0 || nextIdx >= list.length) return
    const nextPer = list[nextIdx]
    selectedPeriodKey.value = nextPer.isAnnualSummary ? 'annual' : String(nextPer.bulan)
    void onPeriodChange()
}

function onHoverTrend(m, idx) {
    hoveredTrend.value = m
    hoveredTrendIdx.value = idx
}

async function handleSync(allYears = false) {
    showMoreMenu.value = false
    if (syncing.value || syncingAll.value) return
    const prevRealized = Number(combinedSummary.value?.realisasiSd || 0)
    if (allYears) syncingAll.value = true
    else syncing.value = true
    try {
        const { annual, bulan } = parsePeriodKey(selectedPeriodKey.value)
        const res = await syncAnggaranNow({
            force: true,
            allYears,
            tahun: selectedYear.value,
            bulan,
            annual
        })
        overview.value = res.overview
        syncSelectorsFromResponse(res.overview)
        triggerDataSweep()
        const nextRealized = Number(res.overview?.combined?.summary?.realisasiSd || 0)
        if (nextRealized > prevRealized) triggerDeltaPulse()
        syncJustDone.value = true
        if (typeof window !== 'undefined') {
            window.clearTimeout(syncDoneTimer)
            syncDoneTimer = window.setTimeout(() => { syncJustDone.value = false }, 1500)
        }
        const info = res.sync
        if (info?.errors?.length) {
            const firstErr = info.errors[0]
            const detail = firstErr ? ` (${firstErr.filename || firstErr.scope}: ${firstErr.message})` : ''
            toast.warning(`Sinkron parsial: ${info.filesDownloaded} diproses, ${info.errors.length} kendala${detail}`, 7000)
            announce(`Sinkron parsial selesai dengan ${info.errors.length} kendala${detail}.`)
        } else {
            toast.success(`Data anggaran diperbarui (${info.filesDownloaded} baru, ${info.filesSkipped} tetap)`)
            announce(`Data anggaran berhasil disinkronkan. Realisasi ${formatPersen(res.overview?.combined?.summary?.persen || 0)}.`)
        }
        if (drawerOpen.value) {
            await loadDrawerDetail()
        }
        await nextTick()
        syncAllGliders()
    } catch (err) {
        toast.error(err?.message || 'Gagal menyinkronkan data dari Google Drive.')
    } finally {
        syncing.value = false
        syncingAll.value = false
    }
}

async function handleCopySummary() {
    showMoreMenu.value = false
    const text = buildExecutiveSummaryCopy(overview.value)
    if (!text) return
    let ok = false
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text)
            ok = true
        } catch {
            ok = false
        }
    }
    if (!ok && typeof document !== 'undefined') {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        try { ok = document.execCommand('copy') } catch { ok = false }
        document.body.removeChild(area)
    }
    if (ok) {
        copySummaryDone.value = true
        if (typeof window !== 'undefined') {
            window.clearTimeout(copyDoneTimer)
            copyDoneTimer = window.setTimeout(() => { copySummaryDone.value = false }, 1600)
        }
        const s = combinedSummary.value
        const preview = s ? `${formatPersen(s.persen)} · ${formatRupiahCompact(s.realisasiSd)} / ${formatRupiahCompact(s.pagu)}` : ''
        toast.success(preview ? `Disalin: ${preview}` : 'Ringkasan anggaran disalin untuk WhatsApp', 2600)
    } else {
        toast.error('Gagal menyalin ringkasan')
    }
}

async function loadDrawerDetail() {
    const p = selectedPeriod.value
    if (!p) return
    drawerLoading.value = true
    try {
        drawerData.value = await getAnggaranDetail({
            tahun: p.tahun,
            bulan: p.isAnnualSummary ? null : p.bulan,
            annual: p.isAnnualSummary
        })
    } catch (err) {
        toast.error(err?.message || 'Gagal memuat rincian anggaran.')
    } finally {
        drawerLoading.value = false
    }
}

async function openDetailDrawer({ dipa = 'all', search = '', jenis = 'all', status = 'all', viewMode = '', focusSearch = false } = {}) {
    if (!hasData.value) return
    lastTriggerEl = typeof document !== 'undefined' ? document.activeElement : null
    drawerInitialDipa.value = dipa
    drawerInitialSearch.value = search
    drawerInitialJenis.value = jenis
    drawerInitialStatus.value = status
    drawerInitialViewMode.value = viewMode
    drawerAutoFocusSearch.value = focusSearch
    drawerOpen.value = true
    await loadDrawerDetail()
}

function closeDetailDrawer() {
    drawerOpen.value = false
    nextTick(() => {
        if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
            lastTriggerEl.focus()
            lastTriggerEl = null
        }
    })
}

function onCmdAction(event) {
    if (event?.detail === 'anggaran-sync') {
        void handleSync(false)
    }
}

function onGlobalKeydown(e) {
    if (showMoreMenu.value) {
        if (e.key === 'Escape') {
            e.preventDefault()
            showMoreMenu.value = false
            moreBtnRef.value?.focus()
            return
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const items = Array.from(moreMenuRef.value?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [])
            if (items.length) {
                e.preventDefault()
                const cur = items.indexOf(document.activeElement)
                const next = e.key === 'ArrowDown'
                    ? (cur < 0 ? 0 : (cur + 1) % items.length)
                    : (cur <= 0 ? items.length - 1 : cur - 1)
                items[next]?.focus()
            }
            return
        }
    }
    if (focusMode.value && e.key === 'Escape' && !drawerOpen.value) {
        e.preventDefault()
        focusMode.value = false
        document.documentElement.classList.remove('ag-focus-mode')
        return
    }
    if (drawerOpen.value || !hasData.value) return
    const tag = e.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        void openDetailDrawer({ dipa: 'all', viewMode: 'items', focusSearch: true })
        return
    }
    if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        stepPeriod(-1)
    } else if (e.key === 'ArrowRight' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        stepPeriod(1)
    } else if (e.key === 'Home' && !e.ctrlKey && !e.metaKey && !e.altKey && availablePeriods.value.length > 1) {
        e.preventDefault()
        const first = availablePeriods.value[0]
        selectedPeriodKey.value = first.isAnnualSummary ? 'annual' : String(first.bulan)
        void onPeriodChange()
    } else if (e.key === 'End' && !e.ctrlKey && !e.metaKey && !e.altKey && availablePeriods.value.length > 1) {
        e.preventDefault()
        const last = availablePeriods.value[availablePeriods.value.length - 1]
        selectedPeriodKey.value = last.isAnnualSummary ? 'annual' : String(last.bulan)
        void onPeriodChange()
    } else if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        toggleFocusMode()
    } else if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        void handleCopySummary()
    }
}

function toggleMoreMenu() {
    showMoreMenu.value = !showMoreMenu.value
    if (showMoreMenu.value) {
        nextTick(() => {
            const first = moreMenuRef.value?.querySelector('[role="menuitem"]:not(:disabled)')
            first?.focus?.()
        })
    }
}

function closeMenuOnOutside(e) {
    if (showMoreMenu.value && !e.target?.closest?.('.ag-more-wrap')) {
        showMoreMenu.value = false
    }
}

function onPageScroll() {
    if (!pageScrollEl) return
    scrollY.value = Math.min(260, Math.max(0, pageScrollEl.scrollTop || 0))
}

onMounted(async () => {
    window.addEventListener('ns-cmd-action', onCmdAction)
    window.addEventListener('click', closeMenuOnOutside)
    window.addEventListener('keydown', onGlobalKeydown)
    window.addEventListener('resize', syncAllGliders)
    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => syncAllGliders())
    }
    if (typeof document !== 'undefined') {
        pageScrollEl = document.querySelector('.ns-page')
        pageScrollEl?.addEventListener('scroll', onPageScroll, { passive: true })
    }
    await loadOverview()
    if (resizeObserver) {
        if (compTabsRef.value) resizeObserver.observe(compTabsRef.value)
        if (trendTabsRef.value) resizeObserver.observe(trendTabsRef.value)
    }
    if (typeof IntersectionObserver !== 'undefined') {
        bandObserver = new IntersectionObserver(entries => {
            if (entries.some(en => en.isIntersecting)) {
                bandsInView.value = true
                bandObserver?.disconnect()
            }
        }, { threshold: 0.08 })
        if (analyticsBandRef.value) bandObserver.observe(analyticsBandRef.value)
        if (spotlightBandRef.value) bandObserver.observe(spotlightBandRef.value)
    } else {
        bandsInView.value = true
    }
    clockTickTimer = window.setInterval(() => { nowTick.value = Date.now() }, 60000)
    autoPollTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible' && hasData.value) {
            const { annual, bulan } = parsePeriodKey(selectedPeriodKey.value)
            void loadOverview({ tahun: selectedYear.value, bulan, annual, quiet: true })
        }
    }, 120000)
})

onBeforeUnmount(() => {
    window.removeEventListener('ns-cmd-action', onCmdAction)
    window.removeEventListener('click', closeMenuOnOutside)
    window.removeEventListener('keydown', onGlobalKeydown)
    window.removeEventListener('resize', syncAllGliders)
    pageScrollEl?.removeEventListener('scroll', onPageScroll)
    if (typeof document !== 'undefined') document.documentElement.classList.remove('ag-focus-mode')
    resizeObserver?.disconnect()
    bandObserver?.disconnect()
    if (autoPollTimer) window.clearInterval(autoPollTimer)
    if (clockTickTimer) window.clearInterval(clockTickTimer)
    if (sweepTimer) window.clearTimeout(sweepTimer)
    if (syncDoneTimer) window.clearTimeout(syncDoneTimer)
    if (copyDoneTimer) window.clearTimeout(copyDoneTimer)
    if (deltaTimer) window.clearTimeout(deltaTimer)
    if (clickPulseTimer) window.clearTimeout(clickPulseTimer)
})
</script>

<template>
    <section
        class="ag-page"
        :class="{
            'is-switching': switchingPeriod,
            'is-data-sweep': dataSweepActive,
            'is-drawer-open': drawerOpen,
            'is-bands-ready': bandsInView,
            'is-focus-active': focusMode
        }"
        :style="{ '--ag-scroll-y': `${scrollY}px`, '--ag-scroll-n': (scrollY / 260).toFixed(3) }"
        aria-labelledby="ag-heading"
    >
        <!-- Polite screen-reader announcer (#58) -->
        <div class="ag-sr-only" aria-live="polite" aria-atomic="true">{{ liveAnnouncement }}</div>

        <!-- Floating Exit Presentation Mode chip (#11) -->
        <Transition name="ag-pop">
            <button v-if="focusMode" type="button" class="ag-focus-exit" @click="toggleFocusMode">
                <Icon name="close" :size="14" />
                <span>Mode Presentasi<template v-if="selectedPeriod?.label"> · {{ selectedPeriod.label }}</template> · Esc</span>
            </button>
        </Transition>

        <!-- Clean Header: 3 controls + Last Sync timestamp merged into desktop subtitle (#8) -->
        <PageHeader
            eyebrow="TRANSPARANSI ANGGARAN · PN NATUNA"
            title="Realisasi Anggaran"
            :sub="headerSub"
            :art-active="syncing || syncingAll"
            art-tone="emerald"
        >
            <div class="ag-top-controls">
                <div v-if="overview?.availableYears?.length" class="ag-select-wrap">
                    <select
                        v-model="selectedYear"
                        class="ag-input ag-select"
                        aria-label="Pilih tahun anggaran"
                        @change="onYearChange"
                    >
                        <option v-for="yr in overview.availableYears" :key="yr" :value="yr">TA {{ yr }}</option>
                    </select>
                    <Icon name="chevronDown" :size="14" class="ag-select-chev" />
                </div>

                <div v-if="availablePeriods.length" class="ag-select-wrap is-wide">
                    <select
                        v-model="selectedPeriodKey"
                        class="ag-input ag-select"
                        aria-label="Pilih bulan atau periode"
                        @change="onPeriodChange"
                    >
                        <option
                            v-for="per in availablePeriods"
                            :key="per.fileId"
                            :value="per.isAnnualSummary ? 'annual' : String(per.bulan)"
                        >
                            {{ shortPeriodLabel(per) }}
                        </option>
                    </select>
                    <Icon name="chevronDown" :size="14" class="ag-select-chev" />
                </div>

                <button
                    type="button"
                    class="ag-btn ag-btn-primary ag-sync-btn"
                    :class="{ 'is-done': syncJustDone }"
                    :disabled="syncing || syncingAll"
                    :aria-label="syncing ? 'Sedang menyinkronkan' : syncJustDone ? 'Tersinkron' : 'Sinkron data terbaru'"
                    @click="handleSync(false)"
                >
                    <Icon :name="syncJustDone ? 'check' : 'refresh'" :size="15" :class="{ 'is-spinning': syncing }" />
                    <span class="ag-sync-label">{{ syncing ? 'Menyinkron…' : syncJustDone ? 'Tersinkron' : 'Sinkron' }}</span>
                </button>
            </div>
        </PageHeader>

        <!-- Ultra-Quiet 1-Line Meta Bar (PDF link hidden on mobile #55) -->
        <div class="ag-quiet-bar">
            <div class="ag-quiet-left">
                <span
                    class="ag-status-dot"
                    :title="syncMeta?.lastSyncAt ? 'Sinkron otomatis tiap 10 menit dari Google Drive' : 'Menunggu sinkronisasi pertama'"
                    :class="[
                        syncMeta?.lastSyncStatus === 'error' ? 'is-danger' : (isSyncBusy || syncAge.isStale) ? 'is-warn' : 'is-success',
                        { 'is-live-pulse': isSyncBusy }
                    ]"
                />
                <span class="ag-quiet-time ag-hide-xs">
                    {{ sourceLabelShort }}
                    <span v-if="isHistoricalPeriod" class="ag-archive-tag">Arsip</span>
                    <template v-if="syncAge.label"> · <span :class="{ 'is-warn-text': syncAge.isStale }">{{ syncAge.label }}</span></template>
                </span>
                <span class="ag-quiet-time ag-show-xs-inline">
                    <template v-if="syncMeta?.lastSyncAt">Diperbarui <strong>{{ formatSyncTimeWib(syncMeta.lastSyncAt) }}</strong></template>
                    <template v-else>{{ sourceLabelShort }}</template>
                </span>
            </div>

            <div class="ag-quiet-right">
                <a
                    v-if="selectedPeriod?.driveUrl"
                    :href="selectedPeriod.driveUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="ag-quiet-link ag-hide-xs"
                >
                    Lihat PDF Asli ↗
                </a>

                <div class="ag-more-wrap">
                    <button
                        ref="moreBtnRef"
                        type="button"
                        class="ag-more-btn"
                        aria-label="Opsi lainnya"
                        :aria-expanded="showMoreMenu"
                        @click.stop="toggleMoreMenu"
                    >
                        <Icon name="moreHorizontal" :size="16" />
                    </button>

                    <Transition name="ag-pop">
                        <div v-if="showMoreMenu" ref="moreMenuRef" class="ag-more-menu" role="menu">
                            <div class="ag-more-meta">
                                Sumber: <strong>{{ selectedPeriod?.format === 'sakti_detail' ? 'SP2D SAKTI (Rinci)' : 'OMSPAN (Ringkasan)' }}</strong>
                            </div>
                            <a
                                v-if="selectedPeriod?.driveUrl"
                                :href="selectedPeriod.driveUrl"
                                target="_blank"
                                rel="noopener noreferrer"
                                class="ag-more-item"
                                role="menuitem"
                                @click="showMoreMenu = false"
                            >
                                <Icon name="document" :size="14" />
                                <span>Lihat PDF Asli ↗</span>
                            </a>
                            <button v-if="hasData" type="button" class="ag-more-item" :class="{ 'is-ok-text': copySummaryDone }" role="menuitem" @click="handleCopySummary">
                                <Icon :name="copySummaryDone ? 'check' : 'copy'" :size="14" />
                                <span>{{ copySummaryDone ? 'Ringkasan tersalin!' : 'Salin ringkasan untuk WA' }}</span>
                            </button>
                            <button v-if="hasData" type="button" class="ag-more-item ag-hide-xs" role="menuitem" @click="toggleFocusMode">
                                <Icon name="expand" :size="14" />
                                <span>{{ focusMode ? 'Keluar Mode Presentasi' : 'Mode Presentasi Proyektor' }}</span>
                            </button>
                            <button v-if="hasData" type="button" class="ag-more-item" role="menuitem" :disabled="syncing || syncingAll" @click="handleSync(true)">
                                <Icon name="sync" :size="14" :class="{ 'is-spinning': syncingAll }" />
                                <span>{{ syncingAll ? 'Menarik arsip…' : 'Tarik arsip 2021–sekarang' }}</span>
                            </button>
                            <a
                                v-if="syncMeta?.folderUrl"
                                :href="syncMeta.folderUrl"
                                target="_blank"
                                rel="noopener noreferrer"
                                class="ag-more-item"
                                role="menuitem"
                                @click="showMoreMenu = false"
                            >
                                <Icon name="folder" :size="14" />
                                <span>Buka folder Google Drive ↗</span>
                            </a>
                            <div class="ag-more-tip">
                                Tips: <kbd>←</kbd> <kbd>→</kbd> bulan · <kbd>/</kbd> cari · <kbd>P</kbd> proyektor · <kbd>C</kbd> salin
                            </div>
                        </div>
                    </Transition>
                </div>
            </div>
        </div>

        <div v-if="errorMsg" class="ag-error-banner">
            <span>{{ errorMsg }}</span>
            <button type="button" class="ag-btn ag-btn-sm ag-btn-ghost" @click="loadOverview()">Coba Lagi</button>
        </div>

        <!-- Initial Skeleton -->
        <div v-if="loading && !overview" class="ag-band ag-hero-band" aria-busy="true">
            <div class="ag-hero-zone is-primary ag-skeleton-card is-lg">
                <div class="ag-skel ag-skel-title" />
                <div class="ag-skel ag-skel-ring" />
                <div class="ag-skel ag-skel-line" />
            </div>
            <div class="ag-hero-side-band">
                <div v-for="i in 2" :key="i" class="ag-hero-zone is-sub ag-skeleton-card">
                    <div class="ag-skel ag-skel-title" />
                    <div class="ag-skel ag-skel-line" />
                </div>
            </div>
        </div>

        <!-- Empty State -->
        <div v-else-if="!hasData" class="ag-band ag-empty-state">
            <Icon name="wallet" :size="36" />
            <h2>Belum Ada Data Realisasi Anggaran</h2>
            <p>Klik tombol di bawah untuk mengambil laporan resmi DIPA 01 &amp; DIPA 03 dari Google Drive PN Natuna.</p>
            <button type="button" class="ag-btn ag-btn-primary" :disabled="syncingAll" @click="handleSync(true)">
                <Icon name="sync" :size="15" :class="{ 'is-spinning': syncingAll }" />
                <span>{{ syncingAll ? 'Mengunduh PDF…' : 'Ambil Data dari Google Drive' }}</span>
            </button>
        </div>

        <!-- Main Serene Executive Content — 3 Unified Hairline Bands -->
        <template v-else>
            <!-- Mobile swipe indicator dots with sliding pill glider (placed ABOVE hero card on mobile) -->
            <div class="ag-hero-mob-dots" role="tablist" aria-label="Pilih ringkasan DIPA">
                <div class="ag-mob-dot-track">
                    <span class="ag-mob-dot-glider" :style="{ transform: `translateX(${activeHeroSlide * 100}%)` }" aria-hidden="true" />
                    <button type="button" role="tab" :aria-selected="activeHeroSlide === 0" class="ag-mob-dot-btn" :class="{ 'is-active': activeHeroSlide === 0 }" @click="scrollToHeroSlide(0)">Total</button>
                    <button type="button" role="tab" :aria-selected="activeHeroSlide === 1" class="ag-mob-dot-btn" :class="{ 'is-active': activeHeroSlide === 1 }" @click="scrollToHeroSlide(1)">DIPA 01</button>
                    <button type="button" role="tab" :aria-selected="activeHeroSlide === 2" class="ag-mob-dot-btn" :class="{ 'is-active': activeHeroSlide === 2 }" @click="scrollToHeroSlide(2)">DIPA 03</button>
                </div>
            </div>

            <!-- BAND 1: Unified Executive Band (Swipeable on mobile #52!) -->
            <div ref="heroBandRef" class="ag-band ag-hero-band" @scroll.passive="onHeroScroll">
                <!-- TOTAL KESELURUHAN -->
                <article
                    role="button"
                    tabindex="0"
                    class="ag-hero-zone is-primary ag-click-zone"
                    style="--card-idx: 0"
                    aria-label="Total Keseluruhan DIPA 01 dan 03. Klik untuk melihat rincian."
                    @mousemove="onZoneMouseMove"
                    @click="openDetailDrawer({ dipa: 'all' })"
                    @keydown.enter.prevent="openDetailDrawer({ dipa: 'all' })"
                    @keydown.space.prevent="openDetailDrawer({ dipa: 'all' })"
                >
                    <div class="ag-card-head">
                        <div>
                            <h2 class="ag-hero-title">Total Keseluruhan</h2>
                            <p class="ag-hero-sub">
                                <template v-if="!selectedPeriod?.isAnnualSummary">
                                    <span class="ag-hero-sub-tri">{{ pace.triwulan }}</span>
                                    <span class="ag-hero-sub-dot" aria-hidden="true">·</span>
                                </template>
                                <span class="ag-hero-sub-period">{{ selectedPeriod?.label }}</span>
                            </p>
                        </div>
                        <span class="ag-status-inline" :class="`is-${pace.statusTone}`">
                            <i class="ag-status-inline-dot" aria-hidden="true" />
                            {{ pace.statusLabel }}
                            <template v-if="!selectedPeriod?.isAnnualSummary">
                                <span class="ag-status-sep" aria-hidden="true">·</span>
                                <span class="ag-status-target ag-has-exact" :data-exact="targetGap.text"><i class="ag-diamond-glyph" aria-hidden="true">◆</i> Target {{ Math.round(pace.targetPersen) }}%</span>
                            </template>
                        </span>
                    </div>

                    <Transition name="ag-fade-soft" mode="out-in">
                        <p v-if="executiveVerdict" :key="`${selectedPeriod?.fileId || 'p'}-${executiveVerdict.tone}-${executiveVerdict.headline}`" class="ag-verdict-line" :class="`is-${executiveVerdict.tone}`">
                            <strong>{{ executiveVerdict.headline }}</strong><span v-if="executiveVerdict.detail" class="ag-verdict-detail">{{ executiveVerdict.detail }}</span>
                        </p>
                    </Transition>

                    <div v-if="!selectedPeriod?.isAnnualSummary" class="ag-quarter-rail" aria-label="Progres triwulan tahun anggaran">
                        <span
                            v-for="qs in quarterSteps"
                            :key="qs.id"
                            class="ag-quarter-seg"
                            :class="`is-${qs.state}`"
                            :title="`${qs.label} (${quarterRanges[qs.id] || ''}) · ${quarterStateLabel[qs.state] || ''}`"
                        >
                            <i class="ag-quarter-bar" aria-hidden="true" />
                            <span>{{ qs.label }}</span>
                        </span>
                    </div>

                    <div class="ag-hero-primary-body">
                        <div class="ag-ring-col">
                            <AnggaranRingGauge
                                :persen="combinedSummary?.persen || 0"
                                :prev-persen="prevPersenOf(combinedSummary)"
                                :target-persen="selectedPeriod?.isAnnualSummary ? null : pace.targetPersen"
                                :delta-text="heroGainMeta.label"
                                :enter-delay="0"
                                size="lg"
                                :tone="ringToneFor(combinedSummary, 'cobalt')"
                                subtitle="Terealisasi"
                                :interactive="false"
                            />
                        </div>

                        <div class="ag-primary-stats">
                            <div class="ag-stat-row-main">
                                <div class="ag-stat-block ag-has-exact" :data-exact="formatRupiahSpoken(combinedSummary?.pagu)">
                                    <span class="ag-stat-lbl">Pagu</span>
                                    <strong class="ag-stat-val is-secondary-val"><AnggaranAnimatedRupiah :value="combinedSummary?.pagu || 0" /></strong>
                                </div>
                                <div class="ag-stat-block ag-has-exact" :data-exact="formatRupiahSpoken(combinedSummary?.realisasiSd)">
                                    <span class="ag-stat-lbl">Terealisasi</span>
                                    <strong class="ag-stat-val" :class="toneTextClass(combinedSummary, 'is-accent-text')"><AnggaranAnimatedRupiah :value="combinedSummary?.realisasiSd || 0" /></strong>
                                </div>
                                <div class="ag-stat-block ag-has-exact" :data-exact="formatRupiahSpoken(combinedSummary?.sisa)">
                                    <span class="ag-stat-lbl">Sisa</span>
                                    <strong class="ag-stat-val is-secondary-val" :class="{ 'is-danger-text': (combinedSummary?.sisa || 0) < 0 }"><AnggaranAnimatedRupiah :value="combinedSummary?.sisa || 0" /></strong>
                                </div>
                            </div>

                            <p v-if="(combinedSummary?.realisasiBulanIni || 0) > 0 || yoyComparison || prevMonthDelta || (!selectedPeriod?.isAnnualSummary && targetGap.text) || (pace.remainingMonths > 0 && pace.neededPerMonth > 0)" class="ag-calm-line" :class="{ 'is-delta-pulse': deltaPulseActive }">
                                <template v-if="(combinedSummary?.realisasiBulanIni || 0) > 0">
                                    Bulan ini <strong>+{{ formatRupiahCompact(combinedSummary?.realisasiBulanIni) }}</strong>
                                </template>
                                <template v-if="yoyComparison">
                                    <template v-if="(combinedSummary?.realisasiBulanIni || 0) > 0"> · </template>vs {{ yoyComparison.prevYear }}
                                    <span class="ag-yoy-pill ag-has-exact" :class="yoyComparison.diffPersen >= 0 ? 'is-ok' : 'is-warn'" :data-exact="formatYoyTooltip(yoyComparison)">
                                        {{ formatDeltaPersen(yoyComparison.diffPersen) }}
                                    </span>
                                </template>
                                <template v-else-if="prevMonthDelta">
                                    <template v-if="(combinedSummary?.realisasiBulanIni || 0) > 0"> · </template>dari {{ prevMonthDelta.prevShortLabel }}:
                                    <strong>{{ formatDeltaPersen(prevMonthDelta.deltaPersen) }}</strong>
                                </template>
                                <span v-if="(combinedSummary?.lockPagu || 0) > 0" class="ag-lock-inline">
                                    Efektif tanpa blokir: <strong>{{ formatPersen(effectivePersenOf(combinedSummary)) }}</strong>
                                </span>
                                <template v-if="!selectedPeriod?.isAnnualSummary && targetGap.text">
                                    <span class="ag-burn-rate" :title="burnRateHint || undefined">{{ targetGap.text }}<template v-if="pace.remainingMonths > 0 && pace.neededPerMonth > 0"> · Target sisa ~<strong>{{ formatRupiahCompact(pace.neededPerMonth) }}</strong>/bln</template></span>
                                </template>
                                <template v-else-if="pace.remainingMonths > 0 && pace.neededPerMonth > 0">
                                    <span class="ag-burn-rate" :title="burnRateHint || undefined">Target sisa ~<strong>{{ formatRupiahCompact(pace.neededPerMonth) }}</strong>/bln</span>
                                </template>
                            </p>

                            <div class="ag-split-wrap" @mouseleave="hoveredDipaZone = ''">
                                <div class="ag-split-labels">
                                    <span :class="{ 'is-lit': hoveredDipaZone === '01' }" @mouseenter="hoveredDipaZone = '01'" @click.stop="openDetailDrawer({ dipa: '01' })">DIPA 01 <strong>{{ String(dipa01SharePct).replace('.', ',') }}%</strong></span>
                                    <span :class="{ 'is-lit': hoveredDipaZone === '03' }" @mouseenter="hoveredDipaZone = '03'" @click.stop="openDetailDrawer({ dipa: '03' })">DIPA 03 <strong>{{ String(dipa03SharePct).replace('.', ',') }}%</strong></span>
                                </div>
                                <div class="ag-split-bar" aria-hidden="true">
                                    <span class="ag-split-01" :class="{ 'is-dimmed': hoveredDipaZone === '03' }" :style="{ width: `${Math.max(2, dipa01SharePct)}%` }" title="Buka rincian DIPA 01" @mouseenter="hoveredDipaZone = '01'" @click.stop="openDetailDrawer({ dipa: '01' })" />
                                    <span class="ag-split-03" :class="{ 'is-dimmed': hoveredDipaZone === '01' }" :style="{ width: `${Math.max(2, dipa03SharePct)}%` }" title="Buka rincian DIPA 03" @mouseenter="hoveredDipaZone = '03'" @click.stop="openDetailDrawer({ dipa: '03' })" />
                                </div>
                            </div>

                            <div class="ag-hero-cue-row">
                                <span class="ag-card-cue">
                                    Lihat rincian lengkap <Icon name="arrowRight" :size="14" />
                                </span>
                            </div>
                        </div>
                    </div>
                </article>

                <!-- RIGHT COLUMN: DIPA 01 & DIPA 03 -->
                <div class="ag-hero-side-band">
                    <article
                        role="button"
                        tabindex="0"
                        class="ag-hero-zone is-sub ag-click-zone"
                        :class="{ 'is-cross-lit': hoveredDipaZone === '01' }"
                        style="--card-idx: 1"
                        aria-label="DIPA 01 Operasional dan Gaji. Klik untuk melihat rincian."
                        @mousemove="onZoneMouseMove"
                        @click="openDetailDrawer({ dipa: '01' })"
                        @keydown.enter.prevent="openDetailDrawer({ dipa: '01' })"
                        @keydown.space.prevent="openDetailDrawer({ dipa: '01' })"
                    >
                        <div class="ag-subcard-head">
                            <div>
                                <h2 class="ag-subcard-title">DIPA 01 · Operasional &amp; Gaji</h2>
                                <p class="ag-subcard-meta">
                                    <strong>{{ String(dipa01SharePct).replace('.', ',') }}%</strong> dari total · <span class="ag-satker-code">672948</span>
                                    <span v-if="(dipa01?.summary?.lockPagu || 0) > 0" class="ag-lock-pill" :title="`Blokir pagu ${formatRupiah(dipa01.summary.lockPagu)}`">
                                        Blokir · Efektif {{ formatPersen(effectivePersenOf(dipa01.summary)) }}
                                    </span>
                                </p>
                            </div>
                            <span class="ag-subcard-head-right">
                                <span v-if="dipa01PaceBadge" class="ag-mini-pace" :class="`is-${dipa01PaceBadge.tone}`" :title="`Target linier ${Math.round(dipa01PaceBadge.targetPersen)}%`">
                                    <i class="ag-status-inline-dot" aria-hidden="true" />
                                    {{ dipa01PaceBadge.label }}
                                </span>
                                <span class="ag-card-arrow" aria-hidden="true"><Icon name="arrowRight" :size="15" /></span>
                            </span>
                        </div>

                        <div class="ag-subcard-body">
                            <AnggaranRingGauge
                                :persen="dipa01?.summary?.persen || 0"
                                :prev-persen="prevPersenOf(dipa01?.summary)"
                                :target-persen="selectedPeriod?.isAnnualSummary ? null : pace.targetPersen"
                                :enter-delay="90"
                                size="md"
                                :tone="ringToneFor(dipa01?.summary, 'cobalt')"
                                subtitle="DIPA 01"
                                :interactive="false"
                            />
                            <div class="ag-subcard-metrics">
                                <div class="ag-sm-item ag-has-exact" :data-exact="formatRupiahSpoken(dipa01?.summary?.pagu)">
                                    <span>Pagu</span>
                                    <strong class="is-secondary-val"><AnggaranAnimatedRupiah :value="dipa01?.summary?.pagu || 0" /></strong>
                                </div>
                                <div class="ag-sm-item ag-has-exact" :data-exact="formatRupiahSpoken(dipa01?.summary?.realisasiSd)">
                                    <span>Terealisasi</span>
                                    <strong :class="toneTextClass(dipa01?.summary, 'is-accent-text')"><AnggaranAnimatedRupiah :value="dipa01?.summary?.realisasiSd || 0" /></strong>
                                </div>
                                <div class="ag-sm-item ag-has-exact" :data-exact="formatRupiahSpoken(dipa01?.summary?.sisa)">
                                    <span>Sisa</span>
                                    <strong class="is-secondary-val" :class="{ 'is-danger-text': (dipa01?.summary?.sisa || 0) < 0 }"><AnggaranAnimatedRupiah :value="dipa01?.summary?.sisa || 0" /></strong>
                                </div>
                                <div v-if="(dipa01?.summary?.realisasiBulanIni || 0) > 0" class="ag-sub-calm-row" :class="{ 'is-delta-pulse': deltaPulseActive }">
                                    <span>Bulan ini</span>
                                    <span>
                                        <strong>+{{ formatRupiahCompact(dipa01?.summary?.realisasiBulanIni) }}</strong>
                                        <span v-if="dipa01MomText" class="ag-mom-chip ag-hide-xs" title="Kenaikan persentase serapan dibanding bulan sebelumnya">{{ dipa01MomText }}</span>
                                    </span>
                                </div>
                                <button
                                    v-if="dipa01RiskCue"
                                    type="button"
                                    class="ag-dipa-risk-cue"
                                    :class="`is-${dipa01RiskCue.tone}`"
                                    @click.stop="openDetailDrawer({ dipa: '01', status: dipa01RiskCue.status, viewMode: dipa01RiskCue.status === 'all' ? 'tree' : 'items' })"
                                >
                                    <i class="ag-status-inline-dot" aria-hidden="true" />
                                    <span>{{ dipa01RiskCue.text }}</span>
                                </button>
                            </div>
                        </div>
                    </article>

                    <article
                        role="button"
                        tabindex="0"
                        class="ag-hero-zone is-sub is-dipa03 ag-click-zone"
                        :class="{ 'is-cross-lit': hoveredDipaZone === '03' }"
                        style="--card-idx: 2"
                        aria-label="DIPA 03 Teknis Peradilan. Klik untuk melihat rincian."
                        @mousemove="onZoneMouseMove"
                        @click="openDetailDrawer({ dipa: '03' })"
                        @keydown.enter.prevent="openDetailDrawer({ dipa: '03' })"
                        @keydown.space.prevent="openDetailDrawer({ dipa: '03' })"
                    >
                        <div class="ag-subcard-head">
                            <div>
                                <h2 class="ag-subcard-title">DIPA 03 · Teknis Peradilan</h2>
                                <p class="ag-subcard-meta">
                                    <strong>{{ String(dipa03SharePct).replace('.', ',') }}%</strong> dari total · <span class="ag-satker-code">672949</span>
                                    <span v-if="(dipa03?.summary?.lockPagu || 0) > 0" class="ag-lock-pill" :title="`Blokir pagu ${formatRupiah(dipa03.summary.lockPagu)}`">
                                        Blokir · Efektif {{ formatPersen(effectivePersenOf(dipa03.summary)) }}
                                    </span>
                                </p>
                            </div>
                            <span class="ag-subcard-head-right">
                                <span v-if="dipa03PaceBadge" class="ag-mini-pace" :class="`is-${dipa03PaceBadge.tone}`" :title="`Target linier ${Math.round(dipa03PaceBadge.targetPersen)}%`">
                                    <i class="ag-status-inline-dot" aria-hidden="true" />
                                    {{ dipa03PaceBadge.label }}
                                </span>
                                <span class="ag-card-arrow" aria-hidden="true"><Icon name="arrowRight" :size="15" /></span>
                            </span>
                        </div>

                        <div class="ag-subcard-body">
                            <AnggaranRingGauge
                                :persen="dipa03?.summary?.persen || 0"
                                :prev-persen="prevPersenOf(dipa03?.summary)"
                                :target-persen="selectedPeriod?.isAnnualSummary ? null : pace.targetPersen"
                                :enter-delay="170"
                                size="md"
                                :tone="ringToneFor(dipa03?.summary, 'cyan')"
                                subtitle="DIPA 03"
                                :interactive="false"
                            />
                            <div class="ag-subcard-metrics">
                                <div class="ag-sm-item ag-has-exact" :data-exact="formatRupiahSpoken(dipa03?.summary?.pagu)">
                                    <span>Pagu</span>
                                    <strong class="is-secondary-val"><AnggaranAnimatedRupiah :value="dipa03?.summary?.pagu || 0" /></strong>
                                </div>
                                <div class="ag-sm-item ag-has-exact" :data-exact="formatRupiahSpoken(dipa03?.summary?.realisasiSd)">
                                    <span>Terealisasi</span>
                                    <strong :class="toneTextClass(dipa03?.summary, 'is-accent-text')"><AnggaranAnimatedRupiah :value="dipa03?.summary?.realisasiSd || 0" /></strong>
                                </div>
                                <div class="ag-sm-item ag-has-exact" :data-exact="formatRupiahSpoken(dipa03?.summary?.sisa)">
                                    <span>Sisa</span>
                                    <strong class="is-secondary-val" :class="{ 'is-danger-text': (dipa03?.summary?.sisa || 0) < 0 }"><AnggaranAnimatedRupiah :value="dipa03?.summary?.sisa || 0" /></strong>
                                </div>
                                <div v-if="(dipa03?.summary?.realisasiBulanIni || 0) > 0" class="ag-sub-calm-row" :class="{ 'is-delta-pulse': deltaPulseActive }">
                                    <span>Bulan ini</span>
                                    <span>
                                        <strong>+{{ formatRupiahCompact(dipa03?.summary?.realisasiBulanIni) }}</strong>
                                        <span v-if="dipa03MomText" class="ag-mom-chip ag-hide-xs" title="Kenaikan persentase serapan dibanding bulan sebelumnya">{{ dipa03MomText }}</span>
                                    </span>
                                </div>
                                <button
                                    v-if="dipa03RiskCue"
                                    type="button"
                                    class="ag-dipa-risk-cue"
                                    :class="`is-${dipa03RiskCue.tone}`"
                                    @click.stop="openDetailDrawer({ dipa: '03', status: dipa03RiskCue.status, viewMode: dipa03RiskCue.status === 'all' ? 'tree' : 'items' })"
                                >
                                    <i class="ag-status-inline-dot" aria-hidden="true" />
                                    <span>{{ dipa03RiskCue.text }}</span>
                                </button>
                            </div>
                        </div>
                    </article>
                </div>
            </div>

            <!-- Quiet Anomaly Signal Bar (#1, #10 — appears only when anomalies exist) -->
            <div v-if="hasAnomalySignals" class="ag-signal-bar" role="status">
                <span class="ag-signal-lead">Perhatian:</span>
                <button
                    v-if="combinedInsights.overPaguItems > 0"
                    type="button"
                    class="ag-signal-link is-danger"
                    :title="overBreakdownTooltip"
                    @click="openDetailDrawer({ dipa: 'all', status: 'over', viewMode: 'items' })"
                >
                    <i class="ag-status-inline-dot" aria-hidden="true" />
                    <strong>{{ combinedInsights.overPaguItems }}</strong> pos melebihi pagu →
                </button>
                <button
                    v-if="combinedInsights.zeroRealizationItems > 0"
                    type="button"
                    class="ag-signal-link is-warn"
                    :title="zeroBreakdownTooltip"
                    @click="openDetailDrawer({ dipa: 'all', status: 'zero', viewMode: 'items' })"
                >
                    <i class="ag-status-inline-dot" aria-hidden="true" />
                    <strong>{{ combinedInsights.zeroRealizationItems }}</strong> pos belum cair (0%) →
                </button>
                <button
                    v-if="selectedPeriod?.format === 'sakti_detail'"
                    type="button"
                    class="ag-signal-link is-accent"
                    @click="openDetailDrawer({ dipa: 'all', status: 'priority', viewMode: 'items' })"
                >
                    Prioritas pimpinan →
                </button>
            </div>

            <!-- BAND 2: Unified Analytical Canvas (Jenis Belanja | Tren TA) -->
            <div ref="analyticsBandRef" class="ag-band ag-split-band ag-analytics-band ag-reveal-card" style="--card-idx: 1">
                <section class="ag-split-pane">
                    <div class="ag-section-head">
                        <h2 class="ag-section-title">Jenis Belanja</h2>
                        <div ref="compTabsRef" class="ag-tabs-line has-glider" role="tablist" aria-label="Pilih cakupan jenis belanja">
                            <span
                                v-if="compGlider.ready"
                                class="ag-tab-glider"
                                :style="{ transform: `translateX(${compGlider.x}px)`, width: `${compGlider.w}px` }"
                                aria-hidden="true"
                            />
                            <button type="button" role="tab" :aria-selected="compositionScope === 'combined'" class="ag-tab-line" :class="{ 'is-active': compositionScope === 'combined' }" @click="compositionScope = 'combined'">Semua</button>
                            <button type="button" role="tab" :aria-selected="compositionScope === '01'" class="ag-tab-line" :class="{ 'is-active': compositionScope === '01' }" @click="compositionScope = '01'">DIPA 01</button>
                            <button type="button" role="tab" :aria-selected="compositionScope === '03'" class="ag-tab-line" :class="{ 'is-active': compositionScope === '03' }" @click="compositionScope = '03'">DIPA 03</button>
                        </div>
                    </div>

                    <div v-if="activeCompositionTotal > 0 && compositionRows.length > 1" class="ag-stacked-bar" aria-hidden="true">
                        <span
                            v-for="row in compositionRows"
                            :key="row.key"
                            class="ag-stacked-seg"
                            :class="[`is-${row.tone}`, { 'is-highlighted': hoveredJenis === row.key, 'is-dimmed': hoveredJenis && hoveredJenis !== row.key }]"
                            :style="{ width: `${row.sharePct}%` }"
                            :title="`${row.label}: ${String(row.sharePct).replace('.', ',')}%`"
                            @mouseenter="hoveredJenis = row.key"
                            @mouseleave="hoveredJenis = ''"
                        />
                    </div>

                    <Transition name="ag-scope-fade" mode="out-in">
                    <div :key="compositionScope" class="ag-clean-list ag-has-rail" @mouseleave="compRail.show = false">
                        <span
                            class="ag-magnetic-rail"
                            :class="{ 'is-visible': compRail.show }"
                            :style="{ transform: `translateY(${compRail.top}px)`, height: `${compRail.h}px` }"
                            aria-hidden="true"
                        />
                        <button
                            v-for="(row, rIdx) in compositionRows"
                            :key="row.key"
                            type="button"
                            class="ag-comp-item is-compact"
                            :class="{ 'is-linked-hover': hoveredJenis === row.key }"
                            :style="{ '--bar-order': rIdx }"
                            @mouseenter="hoveredJenis = row.key; setMagneticRail(compRail, $event)"
                            @mouseleave="hoveredJenis = ''"
                            @focus="hoveredJenis = row.key; setMagneticRail(compRail, $event)"
                            @blur="hoveredJenis = ''; compRail.show = false"
                            @click="openDetailDrawer({ dipa: compositionScope === 'combined' ? 'all' : compositionScope, jenis: row.key })"
                        >
                            <div class="ag-comp-top">
                                <span class="ag-comp-left-col">
                                    <span class="ag-comp-left">
                                        <span class="ag-comp-swatch" :class="`is-${row.tone}`" />
                                        <span class="ag-comp-label">{{ row.label }}</span>
                                        <span class="ag-porsi-tag ag-hide-xs">{{ String(row.sharePct).replace('.', ',') }}% pagu</span>
                                        <span
                                            v-if="!selectedPeriod?.isAnnualSummary && Number(row.pagu || 0) > 0 && Number(row.persen || 0) < pace.targetPersen - 10"
                                            class="ag-lag-tag"
                                        >
                                            Perlu pacu
                                        </span>
                                    </span>
                                    <span v-if="jenisBelanjaSubtitle(row.key)" class="ag-comp-sub">{{ jenisBelanjaSubtitle(row.key) }}</span>
                                </span>
                                <span class="ag-comp-right">
                                    <span class="ag-pct-text" :class="`is-${realizationTone(row.persen, row.sisa)}`">
                                        {{ formatPersen(row.persen) }}
                                    </span>
                                    <Icon name="chevronRight" :size="13" class="ag-row-chev" />
                                </span>
                            </div>

                            <div class="ag-progress-track">
                                <span
                                    class="ag-progress-fill"
                                    :class="`is-${row.tone}`"
                                    :style="{ width: `${Math.min(100, Math.max(0, row.persen || 0))}%` }"
                                />
                                <span
                                    v-if="!selectedPeriod?.isAnnualSummary"
                                    class="ag-bar-target-tick"
                                    :style="{ left: `${Math.min(99, Math.max(1, pace.targetPersen))}%` }"
                                    :title="`Target linier ${Math.round(pace.targetPersen)}%`"
                                    aria-hidden="true"
                                />
                            </div>
                            <div class="ag-comp-foot">
                                <span>
                                    <span class="ag-hide-xs">Terserap </span><strong>{{ formatRupiahCompact(row.realisasiSd) }}</strong><span class="ag-hide-xs"> dari</span><span class="ag-show-xs-inline"> /</span> {{ formatRupiahCompact(row.pagu) }}
                                    <template v-if="Number(row.realisasiBulanIni || 0) > 0">
                                        <span class="ag-foot-delta ag-hide-xs"> · +{{ formatRupiahCompact(row.realisasiBulanIni) }} bln ini</span>
                                    </template>
                                </span>
                                <span class="ag-comp-sisa-hover" :class="{ 'is-always': row.sisa < 0, 'is-danger-text': row.sisa < 0 }">Sisa {{ formatRupiahCompact(row.sisa) }}</span>
                            </div>
                        </button>
                    </div>
                    </Transition>
                </section>

                <section class="ag-split-pane is-trend">
                    <div class="ag-section-head is-trend-head">
                        <div class="ag-trend-title-wrap">
                            <h2 class="ag-section-title">Tren TA {{ selectedYear }}</h2>
                            <span v-if="trendAcceleration.label" class="ag-accel-pill ag-has-exact" :class="`is-${trendAcceleration.direction}`" :data-exact="trendAcceleration.reason">
                                {{ trendAcceleration.label }}
                            </span>
                        </div>
                        <div ref="trendTabsRef" class="ag-tabs-line has-glider" role="tablist" aria-label="Pilih tampilan tren">
                            <span
                                v-if="trendGlider.ready"
                                class="ag-tab-glider"
                                :style="{ transform: `translateX(${trendGlider.x}px)`, width: `${trendGlider.w}px` }"
                                aria-hidden="true"
                            />
                            <button type="button" role="tab" :aria-selected="trendMode === 'pct'" class="ag-tab-line" :class="{ 'is-active': trendMode === 'pct' }" @click="trendMode = 'pct'">Kumulatif</button>
                            <button type="button" role="tab" :aria-selected="trendMode === 'monthly'" class="ag-tab-line" :class="{ 'is-active': trendMode === 'monthly' }" @click="trendMode = 'monthly'">Per Bulan</button>
                        </div>
                    </div>

                    <!-- Legend + compact scope switcher (Semua | 01 | 03) -->
                    <div v-if="trendWithRevisions.length" class="ag-trend-meta-row">
                        <div class="ag-trend-scope-pills" role="group" aria-label="Cakupan grafik tren">
                            <button type="button" class="ag-scope-mini" :class="{ 'is-active': trendScope === 'combined' }" @click="trendScope = 'combined'">Semua</button>
                            <button type="button" class="ag-scope-mini" :class="{ 'is-active': trendScope === '01' }" @click="trendScope = '01'">01</button>
                            <button type="button" class="ag-scope-mini" :class="{ 'is-active': trendScope === '03' }" @click="trendScope = '03'">03</button>
                        </div>
                        <div class="ag-trend-legend is-top">
                            <span v-if="trendMode === 'pct'"><i class="ag-leg-dash" /> Target linier</span>
                            <span v-if="trendMode === 'pct' && trendScope === 'combined' && projectionLineCoords"><i class="ag-leg-proj" /> Proyeksi Des ~{{ String(projectionLineCoords.projectedPct).replace('.', ',') }}%</span>
                            <span v-if="trendMode === 'pct' && trendWithRevisions.some(m => m.paguChanged)"><i class="ag-leg-rev" /> Revisi</span>
                            <span v-if="trendMode === 'monthly' && trendMonthlyAvg > 0"><i class="ag-leg-avg" /> Rata-rata {{ formatRupiahCompact(trendMonthlyAvg) }}/bln</span>
                        </div>
                    </div>
                    <p v-if="trendNarrative" class="ag-trend-narrative">{{ trendNarrative }}</p>

                    <div v-if="trendWithRevisions.length === 0" class="ag-empty-inline">
                        Belum ada histori bulanan untuk TA {{ selectedYear }}.
                    </div>

                    <div v-else class="ag-trend-shell" @mouseleave="hoveredTrend = null; hoveredTrendIdx = -1">
                        <div class="ag-trend-scroll-wrap">
                            <div class="ag-trend-plot" :class="{ 'is-many': trendWithRevisions.length > 9 }">
                                <Transition name="ag-tt-pop">
                                    <div v-if="hoveredTrend" class="ag-trend-tooltip is-dynamic" :style="tooltipStyle" role="status">
                                        <div class="ag-tt-head">
                                            <strong>{{ hoveredTrend.label }}</strong>
                                            <span v-if="hoveredTrend.isSingleMonthOmspan" class="ag-tt-badge">OMSPAN</span>
                                            <span v-else-if="hoveredTrend.paguChanged" class="ag-tt-badge is-rev">REVISI</span>
                                        </div>
                                        <div class="ag-tt-grid">
                                            <span>Serapan</span><strong>{{ formatPersen(trendPctOf(hoveredTrend)) }}</strong>
                                            <template v-if="hoveredTrendDelta && hoveredTrendDelta.momDelta !== null">
                                                <span>Naik dr bln lalu</span><strong>{{ formatDeltaPersen(hoveredTrendDelta.momDelta) }}</strong>
                                            </template>
                                            <template v-if="trendMode === 'pct' && hoveredTrendDelta">
                                                <span>Target linier</span><strong>{{ formatPersen(hoveredTrendDelta.targetPct) }} ({{ formatDeltaPersen(hoveredTrendDelta.targetGap) }})</strong>
                                            </template>
                                            <span>DIPA 01 / 03</span><strong>{{ formatPersen(hoveredTrend.dipa01Persen) }} · {{ formatPersen(hoveredTrend.dipa03Persen) }}</strong>
                                            <span>Bulan Ini</span><strong>{{ formatRupiahCompact(trendMonthlyOf(hoveredTrend)) }}</strong>
                                        </div>
                                    </div>
                                </Transition>

                                <div class="ag-trend-gridlines" aria-hidden="true">
                                    <span class="ag-gl" style="bottom: 100%">
                                        <Transition name="ag-fade-soft" mode="out-in">
                                            <small :key="`top-${trendMode}`">{{ trendMode === 'monthly' ? formatRupiahCompact(trendMaxMonthly) : '100%' }}</small>
                                        </Transition>
                                    </span>
                                    <span class="ag-gl" style="bottom: 50%">
                                        <Transition name="ag-fade-soft" mode="out-in">
                                            <small :key="`mid-${trendMode}`">{{ trendMode === 'monthly' ? formatRupiahCompact(trendMaxMonthly * 0.5) : '50%' }}</small>
                                        </Transition>
                                    </span>
                                    <span class="ag-gl is-base" style="bottom: 0%" />
                                </div>

                                <!-- Smooth horizontal monthly average line in Per Bulan mode -->
                                <span
                                    v-if="trendMode === 'monthly' && trendAvgLineBottomPct !== null"
                                    class="ag-trend-avg-line"
                                    :style="{ bottom: `${trendAvgLineBottomPct.toFixed(1)}%` }"
                                    :title="`Rata-rata pencairan: ${formatRupiahCompact(trendMonthlyAvg)}/bulan`"
                                    aria-hidden="true"
                                />

                                <!-- Smooth gliding hover indicator needle (#25) -->
                                <span v-if="needleStyle" class="ag-trend-needle" :style="needleStyle" aria-hidden="true" />

                                <Transition name="ag-fade-soft">
                                    <svg
                                        v-if="trendMode === 'pct' && targetLinePoints"
                                        :key="`tl-${selectedYear}-${trendScope}`"
                                        class="ag-target-line-svg"
                                        viewBox="0 0 100 100"
                                        preserveAspectRatio="none"
                                        aria-hidden="true"
                                    >
                                        <polyline
                                            :points="targetLinePoints"
                                            pathLength="100"
                                            class="ag-target-line-poly"
                                            fill="none"
                                            stroke="currentColor"
                                            stroke-width="1.6"
                                            stroke-dasharray="4 3"
                                            vector-effect="non-scaling-stroke"
                                        />
                                        <line
                                            v-if="trendScope === 'combined' && projectionLineCoords"
                                            :x1="projectionLineCoords.x1"
                                            :y1="projectionLineCoords.y1"
                                            :x2="projectionLineCoords.x2"
                                            :y2="projectionLineCoords.y2"
                                            class="ag-proj-line"
                                            stroke-width="1.4"
                                            stroke-dasharray="2 3"
                                            vector-effect="non-scaling-stroke"
                                        />
                                        <circle
                                            v-if="trendScope === 'combined' && projectionLineCoords"
                                            :cx="projectionLineCoords.x2"
                                            :cy="projectionLineCoords.y2"
                                            r="2.4"
                                            class="ag-proj-dot"
                                        />
                                    </svg>
                                </Transition>

                                <div class="ag-trend-bars" :class="{ 'has-hover': hoveredTrendIdx >= 0 }">
                                    <button
                                        v-for="(m, idx) in trendWithRevisions"
                                        :key="m.bulan"
                                        type="button"
                                        class="ag-trend-col"
                                        :class="{
                                            'is-active': !selectedPeriod?.isAnnualSummary && selectedPeriod?.bulan === m.bulan,
                                            'is-hovered': hoveredTrendIdx === idx,
                                            'is-omspan': m.isSingleMonthOmspan,
                                            'is-revised': trendMode === 'pct' && m.paguChanged,
                                            'is-click-pulse': clickedTrendBulan === m.bulan
                                        }"
                                        :style="{ '--bar-idx': idx }"
                                        @mouseenter="onHoverTrend(m, idx)"
                                        @focus="onHoverTrend(m, idx)"
                                        @click="onHoverTrend(m, idx); selectTrendMonth(m.bulan)"
                                    >
                                        <span class="ag-trend-val" :class="{ 'is-shown': shouldShowBarValue(m, idx) }">
                                            <template v-if="trendMode === 'pct'">{{ trendPctOf(m).toFixed(0) }}%</template>
                                            <template v-else>{{ (trendMonthlyOf(m) / 1_000_000_000 >= 1 ? `${(trendMonthlyOf(m) / 1_000_000_000).toFixed(1)}M` : `${Math.round(trendMonthlyOf(m) / 1_000_000)}Jt`).replace('.', ',') }}</template>
                                        </span>

                                        <span class="ag-trend-track">
                                            <span
                                                class="ag-bar-fill"
                                                :style="{
                                                    height: trendMode === 'pct'
                                                        ? `${Math.max(5, (trendPctOf(m) / trendMaxPct) * 100)}%`
                                                        : `${Math.max(5, (trendMonthlyOf(m) / trendMaxMonthly) * 100)}%`
                                                }"
                                            />
                                        </span>

                                        <span class="ag-trend-lbl">
                                            {{ m.shortLabel }}
                                            <i v-if="trendMode === 'pct' && m.paguChanged" class="ag-rev-dot" :title="`Revisi pagu (${formatRupiahCompact(m.paguDelta)})`" />
                                        </span>
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div v-if="activeTrendSummary" class="ag-trend-mob-summary">
                            <div class="ag-tms-top">
                                <strong>{{ activeTrendSummary.label }}</strong>
                                <span class="ag-tms-pct" :class="activeTrendSummary.persen >= (Number(activeTrendSummary.bulan) / 12) * 100 - 5 ? 'is-ok-text' : 'is-warn-text'">
                                    {{ formatPersen(trendPctOf(activeTrendSummary)) }}
                                </span>
                            </div>
                            <div class="ag-tms-sub">
                                <span>Bulan ini <strong>{{ formatRupiahCompact(trendMonthlyOf(activeTrendSummary)) }}</strong></span>
                                <span>Target {{ Math.round((Number(activeTrendSummary.bulan) / 12) * 100) }}%</span>
                            </div>
                        </div>
                    </div>
                </section>
            </div>

            <!-- Quiet OMSPAN notice OR Band 3 Spotlight with smooth morph (#20, #60) -->
            <Transition name="ag-band-reveal" mode="out-in">
            <p v-if="isOmspanPeriod" key="omspan-note" class="ag-omspan-notice">
                Periode <strong>{{ selectedPeriod?.label }}</strong> memakai data ringkasan OMSPAN per jenis belanja. Klik pita utama untuk melihat tabel lengkap.
            </p>

            <!-- BAND 3: Unified Spotlight Canvas (DIPA 01 | DIPA 03) -->
            <div v-else-if="hasSpotlight" ref="spotlightBandRef" key="spotlight-band" class="ag-band ag-split-band ag-spotlight-band">
                <section v-if="dipa01TopGroups.length" class="ag-split-pane">
                    <div class="ag-section-head">
                        <h2 class="ag-section-title">Penggunaan Utama · DIPA 01</h2>
                        <button type="button" class="ag-link-btn" @click="openDetailDrawer({ dipa: '01' })">
                            {{ dipa01AllGroupsCount > 4 ? 'Semua →' : 'Rincian →' }}
                        </button>
                    </div>
                    <div class="ag-clean-list ag-has-rail" @mouseleave="spot01Rail.show = false">
                        <span
                            class="ag-magnetic-rail"
                            :class="{ 'is-visible': spot01Rail.show }"
                            :style="{ transform: `translateY(${spot01Rail.top}px)`, height: `${spot01Rail.h}px` }"
                            aria-hidden="true"
                        />
                        <button
                            v-for="(grp, gIdx) in dipa01TopGroups"
                            :key="grp.code"
                            type="button"
                            class="ag-spot-item"
                            :style="{ '--bar-order': gIdx }"
                            :title="grp.uraian"
                            @mouseenter="setMagneticRail(spot01Rail, $event)"
                            @focus="setMagneticRail(spot01Rail, $event)"
                            @blur="spot01Rail.show = false"
                            @click="openDetailDrawer({ dipa: '01', search: grp.code })"
                        >
                            <div class="ag-spot-top">
                                <div class="ag-spot-name-wrap">
                                    <span class="ag-spot-title-row">
                                        <span class="ag-spot-title">{{ friendlyGroupLabel(grp.code, grp.uraian) }}</span>
                                        <span
                                            v-if="spotlightStatusTag(grp, pace.targetPersen, selectedPeriod?.isAnnualSummary)"
                                            class="ag-spot-tag"
                                            :class="`is-${spotlightStatusTag(grp, pace.targetPersen, selectedPeriod?.isAnnualSummary).tone}`"
                                        >
                                            {{ spotlightStatusTag(grp, pace.targetPersen, selectedPeriod?.isAnnualSummary).label }}
                                        </span>
                                    </span>
                                    <span v-if="friendlyGroupPurpose(grp.code)" class="ag-spot-purpose">{{ friendlyGroupPurpose(grp.code) }}</span>
                                </div>
                                <span class="ag-comp-right">
                                    <span class="ag-pct-text" :class="`is-${realizationTone(grp.persen, grp.sisa)}`">{{ formatPersen(grp.persen) }}</span>
                                    <Icon name="chevronRight" :size="13" class="ag-row-chev" />
                                </span>
                            </div>
                            <div class="ag-progress-track">
                                <span
                                    class="ag-progress-fill"
                                    :class="`is-${realizationTone(grp.persen, grp.sisa)}`"
                                    :style="{ width: `${Math.min(100, Math.max(0, grp.persen || 0))}%` }"
                                />
                                <span
                                    v-if="!selectedPeriod?.isAnnualSummary"
                                    class="ag-bar-target-tick"
                                    :style="{ left: `${Math.min(99, Math.max(1, pace.targetPersen))}%` }"
                                    :title="`Target linier ${Math.round(pace.targetPersen)}%`"
                                    aria-hidden="true"
                                />
                            </div>
                            <div class="ag-comp-foot">
                                <span>
                                    <span class="ag-hide-xs">Terserap </span><strong>{{ formatRupiahCompact(grp.realisasiSd) }}</strong><span class="ag-hide-xs"> dari</span><span class="ag-show-xs-inline"> /</span> {{ formatRupiahCompact(grp.pagu) }}
                                    <template v-if="Number(grp.realisasiBulanIni || 0) > 0">
                                        <span class="ag-foot-delta ag-hide-xs"> · +{{ formatRupiahCompact(grp.realisasiBulanIni) }} bln ini</span>
                                    </template>
                                    <template v-else-if="Number(grp.persen || 0) < 99">
                                        <span class="ag-foot-muted ag-hide-xs"> · Nihil bln ini</span>
                                    </template>
                                </span>
                                <span class="ag-comp-sisa-hover" :class="{ 'is-always': grp.sisa < 0, 'is-danger-text': grp.sisa < 0 }">Sisa {{ formatRupiahCompact(grp.sisa) }}</span>
                            </div>
                        </button>
                    </div>
                </section>

                <section v-if="dipa03TopGroups.length" class="ag-split-pane">
                    <div class="ag-section-head">
                        <h2 class="ag-section-title">Layanan Publik · DIPA 03</h2>
                        <button type="button" class="ag-link-btn" @click="openDetailDrawer({ dipa: '03' })">
                            {{ dipa03AllGroupsCount > 4 ? 'Semua →' : 'Rincian →' }}
                        </button>
                    </div>
                    <div class="ag-clean-list ag-has-rail" @mouseleave="spot03Rail.show = false">
                        <span
                            class="ag-magnetic-rail"
                            :class="{ 'is-visible': spot03Rail.show }"
                            :style="{ transform: `translateY(${spot03Rail.top}px)`, height: `${spot03Rail.h}px` }"
                            aria-hidden="true"
                        />
                        <button
                            v-for="(grp, gIdx) in dipa03TopGroups"
                            :key="grp.code"
                            type="button"
                            class="ag-spot-item"
                            :style="{ '--bar-order': gIdx }"
                            :title="grp.uraian"
                            @mouseenter="setMagneticRail(spot03Rail, $event)"
                            @focus="setMagneticRail(spot03Rail, $event)"
                            @blur="spot03Rail.show = false"
                            @click="openDetailDrawer({ dipa: '03', search: grp.code })"
                        >
                            <div class="ag-spot-top">
                                <div class="ag-spot-name-wrap">
                                    <span class="ag-spot-title-row">
                                        <span class="ag-spot-title">{{ friendlyGroupLabel(grp.code, grp.uraian) }}</span>
                                        <span
                                            v-if="spotlightStatusTag(grp, pace.targetPersen, selectedPeriod?.isAnnualSummary)"
                                            class="ag-spot-tag"
                                            :class="`is-${spotlightStatusTag(grp, pace.targetPersen, selectedPeriod?.isAnnualSummary).tone}`"
                                        >
                                            {{ spotlightStatusTag(grp, pace.targetPersen, selectedPeriod?.isAnnualSummary).label }}
                                        </span>
                                    </span>
                                    <span v-if="friendlyGroupPurpose(grp.code)" class="ag-spot-purpose">{{ friendlyGroupPurpose(grp.code) }}</span>
                                </div>
                                <span class="ag-comp-right">
                                    <span class="ag-pct-text" :class="`is-${realizationTone(grp.persen, grp.sisa)}`">{{ formatPersen(grp.persen) }}</span>
                                    <Icon name="chevronRight" :size="13" class="ag-row-chev" />
                                </span>
                            </div>
                            <div class="ag-progress-track">
                                <span
                                    class="ag-progress-fill"
                                    :class="`is-${realizationTone(grp.persen, grp.sisa)}`"
                                    :style="{ width: `${Math.min(100, Math.max(0, grp.persen || 0))}%` }"
                                />
                                <span
                                    v-if="!selectedPeriod?.isAnnualSummary"
                                    class="ag-bar-target-tick"
                                    :style="{ left: `${Math.min(99, Math.max(1, pace.targetPersen))}%` }"
                                    :title="`Target linier ${Math.round(pace.targetPersen)}%`"
                                    aria-hidden="true"
                                />
                            </div>
                            <div class="ag-comp-foot">
                                <span>
                                    <span class="ag-hide-xs">Terserap </span><strong>{{ formatRupiahCompact(grp.realisasiSd) }}</strong><span class="ag-hide-xs"> dari</span><span class="ag-show-xs-inline"> /</span> {{ formatRupiahCompact(grp.pagu) }}
                                    <template v-if="Number(grp.realisasiBulanIni || 0) > 0">
                                        <span class="ag-foot-delta ag-hide-xs"> · +{{ formatRupiahCompact(grp.realisasiBulanIni) }} bln ini</span>
                                    </template>
                                    <template v-else-if="Number(grp.persen || 0) < 99">
                                        <span class="ag-foot-muted ag-hide-xs"> · Nihil bln ini</span>
                                    </template>
                                </span>
                                <span class="ag-comp-sisa-hover" :class="{ 'is-always': grp.sisa < 0, 'is-danger-text': grp.sisa < 0 }">Sisa {{ formatRupiahCompact(grp.sisa) }}</span>
                            </div>
                        </button>
                    </div>
                </section>
            </div>
            </Transition>
        </template>

        <AnggaranDetailDrawer
            :open="drawerOpen"
            :detail-data="drawerData"
            :loading="drawerLoading"
            :initial-dipa="drawerInitialDipa"
            :initial-search="drawerInitialSearch"
            :initial-jenis="drawerInitialJenis"
            :initial-status="drawerInitialStatus"
            :initial-view-mode="drawerInitialViewMode"
            :auto-focus-search="drawerAutoFocusSearch"
            @close="closeDetailDrawer"
        />
    </section>
</template>
