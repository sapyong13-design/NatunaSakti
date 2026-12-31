<script setup>
import { ref, computed, onMounted, onUnmounted, watch, nextTick, provide } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '../components/shell/PageHeader.vue'
import StatsStrip from '../components/dashboard/StatsStrip.vue'
import TrendCard from '../components/dashboard/TrendCard.vue'
import JudgeLeaderboard from '../components/dashboard/JudgeLeaderboard.vue'
import DashboardTabs from '../components/dashboard/DashboardTabs.vue'
import MiniStatCard from '../components/dashboard/MiniStatCard.vue'
import ToolbarFilters from '../components/dashboard/ToolbarFilters.vue'
import SyncCluster from '../components/dashboard/SyncCluster.vue'
import QuickActions from '../components/dashboard/QuickActions.vue'
import PerkaraTable from '../components/dashboard/PerkaraTable.vue'
import KanbanBoard from '../components/dashboard/KanbanBoard.vue'
import DetailPanel from '../components/dashboard/DetailPanel.vue'
import EmptyState from '../components/base/EmptyState.vue'
import Icon from '../components/Icon.vue'
import { useToast } from '../composables/useToast'
import { getPerkara, getPerkaraById, getSippStatus, getPerkaraTrendMonthly, getPerkaraTrendYearly } from '../lib/api'
import { getOperationalTriageStats, isPerkaraAktif } from '../lib/perkaraStats'
import {
    applyPerkaraFilters,
    createDefaultFilters,
    getActiveFilterChips,
    getActiveFilterSummary,
    hasActiveFilters as hasFilters
} from '../lib/dashboardFilters'
import { sortDashboardRows } from '../lib/dashboardSort'
import { dashboardStateFromQuery, dashboardStateToQuery } from '../lib/dashboardViewState'

const rows = ref([])
const trendData = ref([])
const syncStatus = ref({ total: 0, sipp_synced: 0, last_sync: null })
const isDark = ref(document.documentElement.dataset.mode === 'dark')
const loading = ref(true)
const loadError = ref('')
const density = ref('default')
const viewMode = ref('table') // table, kanban
const route = useRoute()
const router = useRouter()
const globalToast = useToast()

const dashboardTab = ref(route.query.tab === 'leaderboard' ? 'leaderboard' : 'data')
const leaderboardRole = ref(route.query.role === 'panitera' ? 'panitera' : 'hakim')
provide('nsDashboardActiveTab', dashboardTab)
provide('nsLeaderboardRole', leaderboardRole)

const defaultFilters = createDefaultFilters()
const search = ref(defaultFilters.search)
const filterJenis = ref(defaultFilters.jenis)
const filterTahun = ref(defaultFilters.tahun)
const filterBulan = ref(defaultFilters.bulan)
const filterTriwulan = ref(defaultFilters.triwulan)
const filterStatus = ref(defaultFilters.status)
const filterTriage = ref(defaultFilters.triage)
const sortBy = ref('register')
const sortDir = ref('desc')
const selectedRow = ref(null)
const scrollPosition = ref(0)
const syncClusterRef = ref(null)
const quickActionsRef = ref(null)

// Pagination state
const currentPage = ref(1)
const itemsPerPage = 50
let syncingRouteState = false

const savedAnalytics = typeof localStorage !== 'undefined' ? localStorage.getItem('ns-dashboard-analytics') : null
const showAnalytics = ref(savedAnalytics !== null ? savedAnalytics === '1' : (typeof window !== 'undefined' ? window.innerWidth > 768 : true))
const mobileFiltersOpen = ref(false)
const secondaryFilterCount = computed(() => {
    let count = 0
    if (filterJenis.value !== 'Semua') count++
    if (filterTahun.value) count++
    if (filterStatus.value !== 'Semua') count++
    return count
})
const viewMenuOpen = ref(false)
const viewMenuRef = ref(null)
function toggleAnalytics() {
    showAnalytics.value = !showAnalytics.value
    try {
        localStorage.setItem('ns-dashboard-analytics', showAnalytics.value ? '1' : '0')
    } catch {
        // Ignore storage errors.
    }
}
function setDensity(val) {
    density.value = val
    document.documentElement.dataset.density = val
}
function onDocClickForViewMenu(event) {
    if (viewMenuOpen.value && viewMenuRef.value && !viewMenuRef.value.contains(event.target)) {
        viewMenuOpen.value = false
    }
}
function onKeydownForViewMenu(event) {
    if (event.key === 'Escape') viewMenuOpen.value = false
}

function applyRouteState() {
    const state = dashboardStateFromQuery(route.query)
    syncingRouteState = true
    search.value = state.search
    filterJenis.value = state.jenis
    filterTahun.value = state.tahun
    filterStatus.value = state.status
    viewMode.value = state.viewMode
    density.value = state.density
    currentPage.value = state.page
    dashboardTab.value = route.query.tab === 'leaderboard' ? 'leaderboard' : 'data'
    leaderboardRole.value = route.query.role === 'panitera' ? 'panitera' : 'hakim'
    nextTick(() => {
        syncingRouteState = false
    })
}

function syncRouteState() {
    if (syncingRouteState) return
    const query = dashboardStateToQuery({
        search: search.value,
        jenis: filterJenis.value,
        tahun: filterTahun.value,
        status: filterStatus.value,
        viewMode: viewMode.value,
        density: density.value,
        page: currentPage.value
    })
    if (dashboardTab.value === 'leaderboard') {
        query.tab = 'leaderboard'
        if (leaderboardRole.value === 'panitera') query.role = 'panitera'
    }
    if (typeof route.query.perkara === 'string') query.perkara = route.query.perkara
    router.replace({ query })
}

watch([dashboardTab, leaderboardRole], () => {
    syncRouteState()
})

const todayWibIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
}).format(new Date())

const filtered = computed(() => {
    const result = applyPerkaraFilters(rows.value, {
        search: search.value,
        jenis: filterJenis.value,
        tahun: filterTahun.value,
        bulan: filterBulan.value,
        triwulan: filterTriwulan.value,
        status: filterStatus.value,
        triage: filterTriage.value
    }, todayWibIso)

    return sortDashboardRows(result, { sortBy: sortBy.value, sortDir: sortDir.value })
})
// Pagination
const totalPages = computed(() => Math.ceil(filtered.value.length / itemsPerPage))
const paginatedRows = computed(() => {
    const start = (currentPage.value - 1) * itemsPerPage
    const end = start + itemsPerPage
    return filtered.value.slice(start, end)
})

const pageNumbers = computed(() => {
    const pages = []
    const maxVisible = 5
    let startPage = Math.max(1, currentPage.value - Math.floor(maxVisible / 2))
    let endPage = Math.min(totalPages.value, startPage + maxVisible - 1)

    if (endPage - startPage < maxVisible - 1) {
        startPage = Math.max(1, endPage - maxVisible + 1)
    }

    for (let i = startPage; i <= endPage; i++) {
        pages.push(i)
    }
    return pages
})

function goToPage(page) {
    if (page >= 1 && page <= totalPages.value) {
        currentPage.value = page
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }
}

const activeFilterSummary = computed(() => getActiveFilterSummary({
    search: search.value,
    jenis: filterJenis.value,
    tahun: filterTahun.value,
    bulan: filterBulan.value,
    triwulan: filterTriwulan.value,
    status: filterStatus.value,
    triage: filterTriage.value
}))

const activeFilterChips = computed(() => getActiveFilterChips({
    search: search.value,
    jenis: filterJenis.value,
    tahun: filterTahun.value,
    bulan: filterBulan.value,
    triwulan: filterTriwulan.value,
    status: filterStatus.value,
    triage: filterTriage.value
}))

const hasActiveFilters = computed(() => hasFilters({
    search: search.value,
    jenis: filterJenis.value,
    tahun: filterTahun.value,
    bulan: filterBulan.value,
    triwulan: filterTriwulan.value,
    status: filterStatus.value,
    triage: filterTriage.value
}))

function resetFilters() {
    const filters = createDefaultFilters()
    search.value = filters.search
    filterJenis.value = filters.jenis
    filterStatus.value = filters.status
    filterTahun.value = filters.tahun
    filterBulan.value = filters.bulan
    filterTriwulan.value = filters.triwulan
    filterTriage.value = filters.triage
    currentPage.value = 1
}

function removeFilterChip(key) {
    if (key === 'jenis') filterJenis.value = 'Semua'
    if (key === 'tahun') filterTahun.value = ''
    if (key === 'bulan') filterBulan.value = ''
    if (key === 'triwulan') filterTriwulan.value = ''
    if (key === 'status') filterStatus.value = 'Semua'
    if (key === 'triage') filterTriage.value = ''
    if (key === 'search') search.value = ''
    currentPage.value = 1
}

function toggleTriage(item) {
    if (!item.clickable) return
    filterTriage.value = filterTriage.value === item.key ? '' : item.key
    currentPage.value = 1
}

function toggleSort(column) {
    if (sortBy.value === column) {
        sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
    } else {
        sortBy.value = column
        sortDir.value = column === 'nomor' ? 'asc' : 'desc'
    }
    currentPage.value = 1
}
function handleEmptyAction(action) {
    if (action.key === 'sync') triggerSippSync()
    if (action.key === 'reset') resetFilters()
}

function triggerSippSync() {
    syncClusterRef.value?.sync()
}

const stats = computed(() => ({
    total: rows.value.length,
    pidana: rows.value.filter(r => r.jenis_perkara === 'Pidana').length,
    perdata: rows.value.filter(r => r.jenis_perkara === 'Perdata').length,
    perikanan: rows.value.filter(r => r.jenis_perkara === 'Perikanan').length,
    aktif: rows.value.filter(isPerkaraAktif).length
}))

// Perkara yang sedang bersidang (highlight kuning)
const upcomingPerkaraNumbers = computed(() => {
    return rows.value
        .filter(r => {
            // Highlight if actively in court (status contains "sidang")
            const status = (r.sipp_status || '').toLowerCase()
            return status.includes('sidang') || r.first_sidang_soon
        })
        .map(r => r.nomor_perkara)
})

const avgDaysByType = computed(() => {
    // Filter by sipp_status === 'Minutasi' dan 3 tahun terakhir
    const currentYear = new Date().getFullYear()
    const completed = rows.value.filter(r => r.sipp_status === 'Minutasi' && r.tahun_masuk >= currentYear - 2)
    if (!completed.length) return { pidana: '-', perdata: '-', perikanan: '-' }

    let pidanaTotal = 0, pidanaCount = 0
    let perdataTotal = 0, perdataCount = 0
    let perikananTotal = 0, perikananCount = 0

    for (const r of completed) {
        // Parse sipp_lama_proses (e.g., "15 Hari", "1 Hari")
        const lamaProses = r.sipp_lama_proses || ''
        const match = lamaProses.match(/(\d+)\s*(Hari|hari)/)
        if (match) {
            const days = parseInt(match[1])
            if (r.jenis_perkara === 'Pidana') {
                pidanaTotal += days
                pidanaCount++
            } else if (r.jenis_perkara === 'Perdata') {
                perdataTotal += days
                perdataCount++
            } else if (r.jenis_perkara === 'Perikanan') {
                perikananTotal += days
                perikananCount++
            }
        }
    }

    return {
        pidana: pidanaCount > 0 ? `${Math.round(pidanaTotal / pidanaCount)} Hari` : '-',
        perdata: perdataCount > 0 ? `${Math.round(perdataTotal / perdataCount)} Hari` : '-',
        perikanan: perikananCount > 0 ? `${Math.round(perikananTotal / perikananCount)} Hari` : '-',
        pidanaNum: pidanaCount > 0 ? Math.round(pidanaTotal / pidanaCount) : 0,
        perdataNum: perdataCount > 0 ? Math.round(perdataTotal / perdataCount) : 0,
        perikananNum: perikananCount > 0 ? Math.round(perikananTotal / perikananCount) : 0
    }
})

const avgBars = computed(() => {
    const d = avgDaysByType.value
    const maxDays = Math.max(d.pidanaNum, d.perdataNum, d.perikananNum, 1)
    return [
        { key: 'pidana', label: 'Pidana', num: d.pidanaNum || 0, unit: 'Hari', value: d.pidana, pct: d.pidanaNum ? Math.max(12, Math.round((d.pidanaNum / maxDays) * 100)) : 0 },
        { key: 'perdata', label: 'Perdata', num: d.perdataNum || 0, unit: 'Hari', value: d.perdata, pct: d.perdataNum ? Math.max(12, Math.round((d.perdataNum / maxDays) * 100)) : 0 },
        { key: 'perikanan', label: 'Perikanan', num: d.perikananNum || 0, unit: 'Hari', value: d.perikanan, pct: d.perikananNum ? Math.max(12, Math.round((d.perikananNum / maxDays) * 100)) : 0 }
    ]
})

const minutasiRatio = computed(() => {
    const total = rows.value.length
    if (!total) return { rate: '0.00', deltaText: 'Belum ada data' }
    const finalized = rows.value.filter(r => !isPerkaraAktif(r)).length
    return {
        rate: ((finalized / total) * 100).toFixed(2),
        deltaText: `${finalized.toLocaleString('id-ID')} selesai`
    }
})

const attentionStats = computed(() => getOperationalTriageStats(rows.value, syncStatus.value, todayWibIso))
const tahunOptions = computed(() => {
    const set = new Set(rows.value.map(r => r.tahun_masuk).filter(Boolean))
    return Array.from(set).sort((a, b) => b - a)
})

const jenisOptions = ['Semua', 'Pidana', 'Perdata', 'Perikanan', 'Hukum']
const monthNames = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des']

async function loadTrendData() {
    try {
        if (filterTahun.value) {
            trendData.value = await getPerkaraTrendMonthly(Number(filterTahun.value))
        } else {
            trendData.value = await getPerkaraTrendYearly()
        }
    } catch (err) {
        console.error('Failed to load trend:', err.message)
    }
}

// Reset page when filters change
watch([search, filterJenis, filterTahun, filterBulan, filterTriwulan, filterStatus, filterTriage], () => {
    currentPage.value = 1
})
watch([search, filterJenis, filterTahun, filterStatus, viewMode, density, currentPage], syncRouteState)
watch(() => route.query, applyRouteState)
watch(() => route.name === 'Data' ? route.query.perkara : null, async (id, previous, onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    if (typeof id !== 'string' || !/^[1-9]\d{0,14}$/.test(id)) {
        if (previous) selectedRow.value = null
        return
    }
    try {
        const row = await getPerkaraById(id)
        if (!stale) handleRowClick(row)
    } catch {
        if (!stale) showToast('error', 'Perkara tidak dapat dibuka dari tautan')
    }
}, { immediate: true })

let skipPeriodReset = false
watch(filterTahun, () => {
    if (skipPeriodReset) {
        skipPeriodReset = false
    } else {
        filterBulan.value = ''
        filterTriwulan.value = ''
    }
    loadTrendData()
})

async function loadAll({ silent = false } = {}) {
    if (!silent) {
        loading.value = true
        loadError.value = ''
    }
    try {
        const [perkaraRes, statusRes] = await Promise.all([
            getPerkara({ limit: 5000 }),
            getSippStatus()
        ])
        rows.value = Array.isArray(perkaraRes) ? perkaraRes : (perkaraRes.data || [])
        syncStatus.value = statusRes
        await loadTrendData()
    } catch (err) {
        console.error('Load failed:', err.message)
        if (!silent) loadError.value = err.message || 'Gagal memuat data perkara'
    } finally {
        if (!silent) loading.value = false
    }
}

function onExternalSippSynced(event) {
    if (event?.detail?.source === 'dashboard') return
    void loadAll({ silent: true })
}

function onRowDeleted(nomor) {
    rows.value = rows.value.filter(r => r.nomor_perkara !== nomor)
    selectedRow.value = null
}

function onMonthClick(payload) {
    if (!payload) return
    if (payload.mode === 'yearly' && payload.year) {
        filterBulan.value = ''
        filterTriwulan.value = ''
        filterTahun.value = filterTahun.value === String(payload.year) ? '' : String(payload.year)
        return
    }
    if (payload.mode === 'quarterly' && payload.quarter) {
        const nextTw = String(payload.quarter)
        const nextYr = payload.year ? String(payload.year) : filterTahun.value
        const isSame = filterTriwulan.value === nextTw && (!nextYr || filterTahun.value === nextYr)
        if (nextYr && filterTahun.value !== nextYr) {
            skipPeriodReset = true
            filterTahun.value = nextYr
        }
        filterBulan.value = ''
        filterTriwulan.value = isSame ? '' : nextTw
        return
    }
    if (payload.mode === 'monthly' && payload.monthIndex) {
        const nextBln = String(payload.monthIndex)
        const nextYr = payload.year ? String(payload.year) : filterTahun.value
        const isSame = filterBulan.value === nextBln && (!nextYr || filterTahun.value === nextYr)
        if (nextYr && filterTahun.value !== nextYr) {
            skipPeriodReset = true
            filterTahun.value = nextYr
        }
        filterTriwulan.value = ''
        filterBulan.value = isSame ? '' : nextBln
        return
    }
    // Legacy fallback
    if (!filterTahun.value && payload?.year) {
        filterTahun.value = String(payload.year)
        return
    }
    const monthNum = monthNames.indexOf(String(payload?.month || payload?.label || '').slice(0, 3).toLowerCase()) + 1
    if (monthNum > 0) {
        filterTriwulan.value = ''
        filterBulan.value = filterBulan.value === String(monthNum) ? '' : String(monthNum)
    }
}

function onTrendYearChange(yr) {
    const nextYr = String(yr || '')
    if (!nextYr || nextYr === filterTahun.value) return
    filterTahun.value = nextYr
}

function showToast(type, message) {
    globalToast.add({ type, message })
}

function handleRefresh() {
    loadAll()
    showToast('success', 'Data diperbarui')
    // Trigger notification check
    window.dispatchEvent(new CustomEvent('sipp-synced', { detail: { source: 'dashboard' } }))
}

const selectedRowIndex = computed(() => {
    if (!selectedRow.value) return -1
    const selId = selectedRow.value.id
    const selNum = selectedRow.value.nomor_perkara
    return paginatedRows.value.findIndex(r => (selId && r.id === selId) || (selNum && r.nomor_perkara === selNum))
})

function navigateSelectedRow(delta) {
    const idx = selectedRowIndex.value
    if (idx === -1) return
    const nextIdx = idx + delta
    if (nextIdx >= 0 && nextIdx < paginatedRows.value.length) {
        selectedRow.value = paginatedRows.value[nextIdx]
    }
}

// Save scroll position before opening detail panel
function handleRowClick(row) {
    scrollPosition.value = window.pageYOffset || document.documentElement.scrollTop
    selectedRow.value = row
}

async function openLeaderboardCase(payload) {
    const nomor = payload?.nomor_perkara
    if (!nomor) return
    const existing = rows.value.find(r => r.nomor_perkara === nomor)
    if (existing) {
        handleRowClick(existing)
        return
    }
    if (payload?.local_id) {
        try {
            const byId = await getPerkaraById(payload.local_id)
            const row = byId?.data || byId
            if (row?.id || row?.nomor_perkara) {
                handleRowClick(row)
                return
            }
        } catch {
            showToast('error', `Gagal membuka detail perkara ${nomor}`)
            return
        }
    }
    showToast('warning', `Detail perkara ${nomor} belum tersedia di tabel lokal`)
}

function closeCaseDetail() {
    selectedRow.value = null
    if ('perkara' in route.query) {
        const query = { ...route.query }
        delete query.perkara
        router.replace({ query })
    }
}

// Handle context menu actions
function handleMenuAction({ key, row }) {
    switch (key) {
        case 'detail':
            handleRowClick(row)
            break
        case 'refresh':
            showToast('success', `Refresh jadwal ${row.nomor_perkara}`)
            // TODO: Implement jadwal refresh
            break
        case 'copy':
            navigator.clipboard.writeText(row.nomor_perkara)
            showToast('success', 'Nomor perkara disalin')
            break
        case 'sipp':
            const sippUrl = `https://sipp.badilum.net/natuna/perkara/${row.nomor_perkara.replace(/\//g, '-')}`
            window.open(sippUrl, '_blank')
            break
    }
}

// Watch for detail panel close to restore scroll position
watch(selectedRow, (newVal, oldVal) => {
    if (oldVal && !newVal) {
        // Detail panel was just closed
        nextTick(() => {
            window.scrollTo({
                top: scrollPosition.value,
                behavior: 'instant'
            })
        })
    }
})

let modeObserver = null
onMounted(() => {
    applyRouteState()
    loadAll()
    modeObserver = new MutationObserver(() => {
        isDark.value = document.documentElement.dataset.mode === 'dark'
    })
    modeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] })
    document.addEventListener('click', onDocClickForViewMenu)
    document.addEventListener('keydown', onKeydownForViewMenu)
    window.addEventListener('sipp-synced', onExternalSippSynced)
})
onUnmounted(() => {
    modeObserver?.disconnect()
    document.removeEventListener('click', onDocClickForViewMenu)
    document.removeEventListener('keydown', onKeydownForViewMenu)
    window.removeEventListener('sipp-synced', onExternalSippSynced)
})
</script>

<template>
    <div class="ns-dashboard-view">
        <PageHeader
            title="Dashboard Perkara"
            sub="Register Perkara SIPP"
            :art-active="loading"
        >
            <StatsStrip :stats="stats" />
        </PageHeader>
        <div v-if="route.query.from === 'eis'" class="ns-eis-return-bar">
            <span>Dibuka dari Monitoring EIS<template v-if="route.query.period"> · {{ route.query.period }}</template></span>
            <RouterLink
                class="ns-eis-return-link"
                :to="{ name: 'MonitoringEis', query: { period: route.query.period || undefined, tab: route.query.tab || undefined } }"
            >
                ← Kembali ke Monitoring EIS
            </RouterLink>
        </div>

        <DashboardTabs>
        <template #actions="{ activeTab }">
            <button
                v-if="activeTab === 'data'"
                type="button"
                class="ns-analytics-toggle"
                :aria-expanded="showAnalytics"
                @click="toggleAnalytics"
            >
                <Icon name="chartBar" :size="14" />
                <span class="ns-analytics-label-full">{{ showAnalytics ? 'Sembunyikan Grafik' : 'Tampilkan Grafik' }}</span>
                <span class="ns-analytics-label-short">Grafik</span>
                <span aria-hidden="true">{{ showAnalytics ? '▴' : '▾' }}</span>
            </button>
        </template>
        <template #data>
        <div class="ns-analytics-accordion" :class="{ 'is-open': showAnalytics }" :aria-hidden="!showAnalytics">
            <div class="ns-analytics-accordion-inner">
                <div class="ns-c-cards-row">
                    <div class="ns-c-trend-wrapper">
                        <TrendCard
                            :rows="rows"
                            :yearly-data="trendData"
                            :selected-year="filterTahun"
                            :available-years="tahunOptions"
                            :active-bulan="filterBulan"
                            :active-triwulan="filterTriwulan"
                            @period-click="onMonthClick"
                            @year-change="onTrendYearChange"
                        />
                    </div>
                    <div class="ns-c-side-cards">
                        <div class="ns-c-avg-card" :class="{ 'is-dark': isDark }">
                            <div class="ns-c-avg-head">
                                <span class="ns-stat-label">Rata-Rata Minutasi</span>
                                <span class="ns-c-avg-tag">3 Tahun</span>
                            </div>
                            <div class="ns-c-avg-rows">
                                <div v-for="item in avgBars" :key="item.key" class="ns-c-avg-row" :class="`ns-c-avg-${item.key}`">
                                    <span class="ns-c-avg-dot" aria-hidden="true"></span>
                                    <span class="ns-c-avg-type">{{ item.label }}</span>
                                    <div class="ns-c-avg-track" aria-hidden="true">
                                        <div class="ns-c-avg-fill ns-telemetry-fill" :style="{ width: `${item.pct}%` }"></div>
                                    </div>
                                    <span class="ns-c-avg-value">
                                        <template v-if="item.num > 0">{{ item.num }} <span class="ns-unit-soft">{{ item.unit }}</span></template>
                                        <template v-else>—</template>
                                    </span>
                                </div>
                            </div>
                        </div>
                        <MiniStatCard
                            label="Rasio Minutasi"
                            :value="minutasiRatio.rate"
                            unit="%"
                            :delta-text="minutasiRatio.deltaText"
                            delta-trend="up"
                            delta-icon="fileCheck"
                        />
                    </div>
                </div>
            </div>
        </div>

        <div class="ns-toolbar" :class="{ 'is-mobile-filters-collapsed': !mobileFiltersOpen, 'ns-radar-scan-active': loading }">
            <div class="ns-toolbar-top-mobile">
                <ToolbarFilters
                    v-model:search="search"
                    v-model:jenis="filterJenis"
                    v-model:tahun="filterTahun"
                    v-model:status="filterStatus"
                    :jenis-options="jenisOptions"
                    :tahun-options="tahunOptions"
                />
                <button
                    type="button"
                    class="ns-mobile-filter-toggle"
                    :class="{ 'is-open': mobileFiltersOpen || secondaryFilterCount > 0 }"
                    :aria-expanded="mobileFiltersOpen"
                    @click="mobileFiltersOpen = !mobileFiltersOpen"
                >
                    <Icon name="filter" :size="14" />
                    <span>Filter</span>
                    <span v-if="secondaryFilterCount > 0" class="ns-mobile-filter-count">{{ secondaryFilterCount }}</span>
                </button>
            </div>
            <div class="ns-toolbar-action-row">
                <div ref="viewMenuRef" class="ns-view-popover-wrap">
                    <button
                        type="button"
                        class="ns-view-trigger"
                        :class="{ 'is-open': viewMenuOpen }"
                        :aria-expanded="viewMenuOpen"
                        aria-haspopup="dialog"
                        aria-label="Pengaturan tampilan dan kerapatan tabel"
                        title="Tampilan & kerapatan tabel"
                        @click.stop="viewMenuOpen = !viewMenuOpen"
                    >
                        <Icon :name="viewMode === 'kanban' ? 'layoutGrid' : 'table'" :size="15" />
                        <Icon name="chevronDown" :size="12" />
                    </button>
                    <Transition name="ns-pop">
                        <div v-if="viewMenuOpen" class="ns-view-popover" role="dialog" aria-label="Pengaturan tampilan tabel">
                            <div class="ns-view-pop-section ns-desktop-only-pop">
                                <span class="ns-view-pop-label">Mode</span>
                                <div class="ns-view-pop-seg is-two">
                                    <span
                                        class="ns-view-pop-glider"
                                        :style="{ transform: viewMode === 'kanban' ? 'translateX(calc(100% + 4px))' : 'translateX(0)' }"
                                        aria-hidden="true"
                                    />
                                    <button
                                        type="button"
                                        class="ns-view-pop-btn"
                                        :class="{ 'is-active': viewMode === 'table' }"
                                        @click="viewMode = 'table'"
                                    >
                                        <Icon name="table" :size="13" />
                                        <span>Tabel</span>
                                    </button>
                                    <button
                                        type="button"
                                        class="ns-view-pop-btn"
                                        :class="{ 'is-active': viewMode === 'kanban' }"
                                        @click="viewMode = 'kanban'"
                                    >
                                        <Icon name="layoutGrid" :size="13" />
                                        <span>Kanban</span>
                                    </button>
                                </div>
                            </div>
                            <div class="ns-view-pop-section">
                                <span class="ns-view-pop-label">Kerapatan</span>
                                <div class="ns-view-pop-seg is-three">
                                    <span
                                        class="ns-view-pop-glider"
                                        :style="{ transform: density === 'compact' ? 'translateX(0)' : density === 'spacious' ? 'translateX(calc(200% + 8px))' : 'translateX(calc(100% + 4px))' }"
                                        aria-hidden="true"
                                    />
                                    <button
                                        type="button"
                                        class="ns-view-pop-btn"
                                        :class="{ 'is-active': density === 'compact' }"
                                        @click="setDensity('compact')"
                                    >
                                        Rapat
                                    </button>
                                    <button
                                        type="button"
                                        class="ns-view-pop-btn"
                                        :class="{ 'is-active': density === 'default' }"
                                        @click="setDensity('default')"
                                    >
                                        Normal
                                    </button>
                                    <button
                                        type="button"
                                        class="ns-view-pop-btn"
                                        :class="{ 'is-active': density === 'spacious' }"
                                        @click="setDensity('spacious')"
                                    >
                                        Lega
                                    </button>
                                </div>
                            </div>
                            <div class="ns-view-pop-section ns-mobile-only-pop">
                                <button
                                    type="button"
                                    class="ns-view-pop-btn ns-view-pop-export"
                                    @click="quickActionsRef?.exportToCSV(); viewMenuOpen = false"
                                >
                                    <Icon name="download" :size="13" />
                                    <span>Ekspor CSV</span>
                                </button>
                            </div>
                        </div>
                    </Transition>
                </div>
                <SyncCluster ref="syncClusterRef" :count="filtered.length" :total="rows.length" @synced="loadAll" />
                <QuickActions ref="quickActionsRef" :rows="filtered" @refresh="handleRefresh" />
            </div>
        </div>

        <div v-if="hasActiveFilters" class="ns-filter-summary" aria-live="polite">
            <div class="ns-filter-summary-main">
                <span class="ns-filter-summary-label">Filter</span>
                <strong v-if="!activeFilterChips.length">{{ activeFilterSummary }}</strong>
                <TransitionGroup v-if="activeFilterChips.length" name="ns-chip-anim" tag="div" class="ns-filter-chip-list">
                    <button
                        v-for="chip in activeFilterChips"
                        :key="chip.key"
                        type="button"
                        class="ns-filter-summary-chip"
                        :aria-label="`Hapus filter ${chip.label}`"
                        @click="removeFilterChip(chip.key)"
                    >
                        {{ chip.label }}
                        <span aria-hidden="true">x</span>
                    </button>
                </TransitionGroup>
            </div>
            <div class="ns-filter-summary-meta">
                <span>{{ filtered.length }} dari {{ rows.length }}</span>
                <button
                    type="button"
                    class="ns-filter-summary-reset"
                    @click="resetFilters"
                >
                    Reset
                </button>
            </div>
        </div>

        <div
            v-if="attentionStats.length"
            class="ns-attention-strip"
            :class="{ 'is-table-attached': viewMode === 'table' && !loading && filtered.length > 0 }"
            aria-label="Peringatan operasional dashboard"
        >
            <component
                :is="item.clickable ? 'button' : 'div'"
                v-for="item in attentionStats"
                :key="item.key"
                :type="item.clickable ? 'button' : undefined"
                class="ns-attention-item"
                :class="[`is-${item.tone}`, { 'is-clickable': item.clickable, 'is-active': filterTriage === item.key }]"
                @click="toggleTriage(item)"
            >
                <span class="ns-attention-dot"></span>
                <span class="ns-attention-label">{{ item.label }}</span>
                <strong class="ns-attention-value">{{ item.value }}</strong>
                <span v-if="item.clickable" class="ns-attention-cue" aria-hidden="true">{{ filterTriage === item.key ? '✕' : '›' }}</span>
            </component>
        </div>
        <div v-if="loadError" class="ns-dashboard-error" role="alert">
            <div class="ns-dashboard-error-icon">
                <Icon name="alert" :size="18" />
            </div>
            <div class="ns-dashboard-error-copy">
                <strong>Data belum bisa dimuat</strong>
                <span>{{ loadError }}</span>
            </div>
            <button type="button" class="ns-dashboard-error-action" @click="loadAll">
                Coba lagi
            </button>
        </div>

        <!-- Table with Skeleton Loading -->
        <div v-if="loading" class="ns-table-skeleton-panel" aria-label="Memuat tabel perkara">
            <div class="ns-table-skeleton-head"></div>
            <div v-for="i in 8" :key="i" class="ns-table-skeleton-row">
                <span v-for="j in 8" :key="j"></span>
            </div>
        </div>
        <EmptyState
            v-else-if="!filtered.length"
            icon="document"
            title="Tidak ada perkara"
            :description="search || filterJenis !== 'Semua' ? 'Coba sesuaikan filter pencarian Anda' : 'Belum ada data perkara yang tersedia'"
            :actions="[
                { key: 'sync', label: 'Sync dari SIPP', icon: 'refresh', class: 'primary' },
                { key: 'reset', label: 'Reset Filter', icon: 'filter' }
            ]"
            @action="handleEmptyAction"
        />
        <template v-else>
            <Transition :name="viewMode === 'kanban' ? 'ns-view-wipe' : 'ns-view-wipe-back'" mode="out-in">
                <!-- Table View -->
                <PerkaraTable
                    v-if="viewMode === 'table'"
                    key="table"
                    :rows="paginatedRows"
                    :total-count="filtered.length"
                    :start-index="(currentPage - 1) * itemsPerPage"
                    :upcoming-perkara-numbers="upcomingPerkaraNumbers"
                    :selected-id="selectedRow?.id ?? selectedRow?.nomor_perkara ?? null"
                    :density="density"
                    :sort-by="sortBy"
                    :sort-dir="sortDir"
                    @row-click="handleRowClick"
                    @menu-action="handleMenuAction"
                    @sort="toggleSort"
                />
                <!-- Kanban View -->
                <KanbanBoard
                    v-else
                    key="kanban"
                    :rows="filtered"
                    @row-click="handleRowClick"
                />
            </Transition>

            <!-- Pagination (only for table view) -->
            <div v-if="viewMode === 'table' && totalPages > 1" class="ns-pagination">
                <span class="ns-pagination-info">
                    Menampilkan {{ ((currentPage - 1) * itemsPerPage) + 1 }}-{{ Math.min(currentPage * itemsPerPage, filtered.length) }} dari {{ filtered.length }} perkara
                </span>

                <div class="ns-pagination-controls">
                    <button
                        class="ns-pagination-btn"
                        :disabled="currentPage === 1"
                        aria-label="Halaman sebelumnya"
                        @click="goToPage(currentPage - 1)"
                    >
                        &laquo; Sebelumnya
                    </button>

                    <button
                        v-if="pageNumbers[0] > 1"
                        class="ns-pagination-btn ns-page-num-btn"
                        aria-label="Halaman 1"
                        @click="goToPage(1)"
                    >
                        1
                    </button>
                    <span v-if="pageNumbers[0] > 2" class="ns-pagination-ellipsis">…</span>

                    <button
                        v-for="page in pageNumbers"
                        :key="page"
                        class="ns-pagination-btn ns-page-num-btn"
                        :class="{ 'is-active': page === currentPage }"
                        :aria-label="`Halaman ${page}`"
                        :aria-current="page === currentPage ? 'page' : undefined"
                        @click="goToPage(page)"
                    >
                        {{ page }}
                    </button>

                    <span v-if="pageNumbers[pageNumbers.length - 1] < totalPages - 1" class="ns-pagination-ellipsis">…</span>
                    <button
                        v-if="pageNumbers[pageNumbers.length - 1] < totalPages"
                        class="ns-pagination-btn ns-page-num-btn"
                        :aria-label="`Halaman ${totalPages}`"
                        @click="goToPage(totalPages)"
                    >
                        {{ totalPages }}
                    </button>

                    <span class="ns-pagination-mobile-state">Hal {{ currentPage }} / {{ totalPages }}</span>

                    <button
                        class="ns-pagination-btn"
                        :disabled="currentPage === totalPages"
                        aria-label="Halaman berikutnya"
                        @click="goToPage(currentPage + 1)"
                    >
                        Berikutnya &raquo;
                    </button>
                </div>
            </div>
        </template>

        </template>
        <template #leaderboard>
            <JudgeLeaderboard :refresh-key="syncStatus.last_sync" @open-case="openLeaderboardCase" />
        </template>
        </DashboardTabs>

        <DetailPanel
            :row="selectedRow"
            :open="!!selectedRow"
            :has-prev="selectedRowIndex > 0"
            :has-next="selectedRowIndex >= 0 && selectedRowIndex < paginatedRows.length - 1"
            :position-label="selectedRowIndex >= 0 ? `${(currentPage - 1) * itemsPerPage + selectedRowIndex + 1}/${filtered.length}` : ''"
            @close="closeCaseDetail"
            @navigate="navigateSelectedRow"
            @deleted="onRowDeleted"
        />
    </div>
</template>

<style scoped>
.ns-dashboard-view {
    width: 100%;
    max-width: 1480px;
    margin-inline: auto;
}

/* Cards Row Layout */
.ns-c-cards-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 16px;
    align-items: stretch;
    margin-bottom: 12px;
}

.ns-c-trend-wrapper {
    position: relative;
    overflow-x: auto;
    overflow-y: visible;
    min-width: 0;
}

.ns-c-side-cards {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 288px;
    flex-shrink: 0;
}

.ns-analytics-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 0;
    height: 32px;
    padding: 0 11px;
    white-space: nowrap;
    flex-shrink: 0;
    border-radius: 7px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, var(--bg-2));
    box-shadow: var(--control-shadow, none);
    color: var(--text-2);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-analytics-toggle:hover {
    border-color: var(--p3-cyan, var(--accent));
    color: var(--accent);
    background: var(--control-hover, var(--surface-2));
}

.ns-analytics-accordion {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    pointer-events: none;
    margin-bottom: 0;
    transition: grid-template-rows 250ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), opacity 190ms var(--p3-ease, ease), margin-bottom 250ms var(--p3-ease, ease);
}

.ns-analytics-accordion.is-open {
    grid-template-rows: 1fr;
    opacity: 1;
    pointer-events: auto;
    margin-bottom: 14px;
}

.ns-analytics-accordion-inner {
    overflow: hidden;
    min-height: 0;
}

.ns-view-wipe-enter-active,
.ns-view-wipe-back-enter-active {
    transition: opacity 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), clip-path 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-view-wipe-leave-active,
.ns-view-wipe-back-leave-active {
    transition: opacity 90ms ease-in, transform 90ms ease-in;
}
.ns-view-wipe-enter-from {
    opacity: 0;
    transform: translateX(10px);
    clip-path: polygon(3% 0, 100% 0, 100% 100%, 0 100%);
}
.ns-view-wipe-back-enter-from {
    opacity: 0;
    transform: translateX(-10px);
    clip-path: polygon(0 0, 97% 0, 100% 100%, 0 100%);
}
.ns-view-wipe-enter-to,
.ns-view-wipe-back-enter-to {
    opacity: 1;
    transform: translateX(0);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%);
}
.ns-view-wipe-leave-to { opacity: 0; transform: translateX(-6px); }
.ns-view-wipe-back-leave-to { opacity: 0; transform: translateX(6px); }

.ns-chip-anim-enter-active,
.ns-chip-anim-move {
    transition: opacity 160ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 160ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-chip-anim-leave-active {
    transition: opacity 110ms ease-in, transform 110ms ease-in;
}
.ns-chip-anim-enter-from,
.ns-chip-anim-leave-to {
    opacity: 0;
    transform: translateY(-3px) scale(0.92);
}

.ns-c-avg-card {
    flex: 1;
    background: var(--bg-2, #fff);
    border-radius: var(--radius-lg, 12px);
    padding: 14px 16px;
    border: 1px solid var(--border);
    box-shadow: var(--card-shadow, none);
    animation: ns-p3-card-in 210ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) 20ms both;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 12px;
}

.ns-c-avg-card.is-dark {
    background: var(--bg-2, #0e192d);
    border: 1px solid var(--border);
}

.ns-c-avg-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.ns-c-avg-head .ns-stat-label {
    font-family: var(--font-display);
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--text);
    letter-spacing: -0.01em;
}

.ns-c-avg-tag {
    padding: 2px 7px;
    border-radius: var(--radius-sm, 6px);
    font-size: 0.75rem;
    font-weight: 700;
    background: var(--surface-2);
    border: 1px solid var(--border);
    color: var(--text-3);
}

.ns-c-avg-rows {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.ns-c-avg-row {
    display: grid;
    grid-template-columns: 8px 66px 1fr auto;
    align-items: center;
    gap: 8px;
}

.ns-c-avg-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
}

.ns-c-avg-type {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--text-2);
}

.ns-c-avg-track {
    height: 6px;
    border-radius: 999px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    overflow: hidden;
}

@keyframes ns-avg-bar-grow {
    from { transform: scaleX(0); }
    to { transform: scaleX(1); }
}

.ns-c-avg-fill {
    height: 100%;
    border-radius: 999px;
    transform-origin: left center;
    animation: ns-avg-bar-grow 380ms var(--p3-ease, cubic-bezier(0.22, 1, 0.36, 1)) both;
    transition: width 260ms ease;
}

.ns-c-avg-value {
    font-family: var(--font-display);
    font-size: 1.05rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    white-space: nowrap;
}

.ns-unit-soft {
    font-size: 0.76em;
    font-weight: 500;
    color: var(--text-2);
}

@media (prefers-reduced-motion: reduce) {
    .ns-c-avg-fill {
        animation: none;
    }
}

html.ns-reduced-motion .ns-c-avg-fill {
    animation: none;
}

.ns-c-avg-pidana .ns-c-avg-dot,
.ns-c-avg-pidana .ns-c-avg-fill { background: var(--danger, #B91C1C); }
.ns-c-avg-pidana .ns-c-avg-value { color: var(--danger, #B91C1C); }

.ns-c-avg-perdata .ns-c-avg-dot,
.ns-c-avg-perdata .ns-c-avg-fill { background: var(--success, #047857); }
.ns-c-avg-perdata .ns-c-avg-value { color: var(--success, #047857); }

.ns-c-avg-perikanan .ns-c-avg-dot,
.ns-c-avg-perikanan .ns-c-avg-fill { background: var(--p3-cyan, #0284C7); }
.ns-c-avg-perikanan .ns-c-avg-value { color: var(--p3-text-accent, #0369a1); }

.ns-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
    padding: 10px 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--card-shadow, none);
}

.ns-toolbar-action-row {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    flex: 0 0 auto;
    min-width: max-content;
}

@media (max-width: 1240px) {
    .ns-toolbar {
        align-items: stretch;
        flex-direction: column;
    }

    .ns-toolbar-action-row {
        justify-content: flex-start;
        min-width: 0;
        flex-wrap: wrap;
    }
}

.ns-filter-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 0 0 12px;
    padding: 8px 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
}

.ns-filter-summary-main {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    font-size: 0.8125rem;
}

.ns-filter-summary-label {
    color: var(--text-3);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
}

.ns-filter-summary-main strong {
    min-width: 0;
    color: var(--text);
    font-weight: 650;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.ns-filter-chip-list {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
}

.ns-filter-summary-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 220px;
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--text-2);
    cursor: pointer;
    font-size: 0.75rem;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
}

.ns-filter-summary-chip:hover {
    background: var(--accentSoft);
    border-color: var(--accent);
    color: var(--accent);
}

.ns-filter-summary-chip:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
}

.ns-filter-summary-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
    color: var(--text-2);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
}

.ns-filter-summary-reset {
    padding: 5px 9px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
    font-size: 0.75rem;
    font-weight: 600;
    transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
}

.ns-filter-summary-reset:hover {
    background: var(--accentSoft);
    border-color: var(--accent);
    color: var(--accent);
}

.ns-filter-summary-reset:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
}

.ns-attention-strip {
    display: flex;
    flex-wrap: wrap;
    border: 1px solid color-mix(in srgb, var(--border) 76%, transparent);
    border-bottom: 1px solid var(--border-soft, var(--border));
    border-radius: 14px;
    background: var(--bg-2, var(--surface));
    box-shadow: none;
    overflow: hidden;
    margin-bottom: 12px;
}

.ns-attention-strip.is-table-attached {
    margin-bottom: 0;
    border-bottom: 0;
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
}

.ns-attention-strip.is-table-attached + :deep(.ns-register) {
    border-top-left-radius: 0;
    border-top-right-radius: 0;
    border-top: 1px solid var(--border-soft, var(--border));
}

.ns-attention-item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    flex: 1 1 200px;
    min-width: 0;
    padding: 9px 14px;
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    animation: ns-p3-card-in 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
.ns-attention-item + .ns-attention-item {
    border-inline-start: 1px solid var(--border-soft, var(--border));
}
.ns-attention-item:nth-child(2) { animation-delay: 25ms; }
.ns-attention-item:nth-child(3) { animation-delay: 50ms; }
.ns-attention-item.is-clickable {
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    cursor: pointer;
    text-align: left;
    font: inherit;
    transition: background 150ms var(--p3-ease, ease), box-shadow 150ms var(--p3-ease, ease);
}
.ns-attention-item.is-clickable:hover,
.ns-attention-item.is-active {
    background: var(--p3-cobalt-soft, var(--accentSoft));
    box-shadow: inset 0 -2px 0 var(--p3-cyan, var(--accent));
}
@media (max-width: 760px) {
    .ns-attention-item + .ns-attention-item {
        border-inline-start: 1px solid var(--border-soft, var(--border));
        border-top: 0;
    }
}
.ns-attention-cue {
    margin-left: 2px;
    color: var(--text-3);
    font-size: 0.9rem;
    font-weight: 700;
    line-height: 1;
    transition: transform 150ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), color 150ms ease;
}
.ns-attention-item.is-clickable:hover .ns-attention-cue,
.ns-attention-item.is-active .ns-attention-cue {
    color: var(--accent);
    transform: translateX(2px);
}
.ns-attention-item.is-info .ns-attention-dot {
    background: var(--info, #60a5fa);
}
.ns-eis-return-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
    padding: 8px 14px;
    border-radius: 10px;
    background: var(--accentSoft);
    border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border));
    font-size: 0.8125rem;
}
.ns-eis-return-link {
    color: var(--accent);
    font-weight: 600;
    text-decoration: none;
}
.ns-eis-return-link:hover {
    text-decoration: underline;
}

.ns-attention-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--text-3);
}

.ns-attention-item.is-warn .ns-attention-dot {
    background: #f59e0b;
}

.ns-attention-item.is-danger .ns-attention-dot {
    background: #ef4444;
}

.ns-attention-item.is-safe .ns-attention-dot {
    background: #10b981;
}

.ns-attention-label {
    min-width: 0;
    color: var(--text-2);
    font-size: 0.75rem;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.ns-attention-value {
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 0.9375rem;
    font-variant-numeric: tabular-nums;
}

.ns-dashboard-error {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
    padding: 12px;
    background: color-mix(in srgb, var(--danger, #C75B4A) 10%, var(--surface));
    border: 1px solid color-mix(in srgb, var(--danger, #C75B4A) 32%, var(--border));
    border-radius: 10px;
}

.ns-dashboard-error-icon {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 8px;
    color: var(--danger, #C75B4A);
    background: color-mix(in srgb, var(--danger, #C75B4A) 12%, transparent);
}

.ns-dashboard-error-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
}

.ns-dashboard-error-copy strong {
    color: var(--text);
    font-size: 0.8125rem;
}

.ns-dashboard-error-copy span {
    color: var(--text-2);
    font-size: 0.75rem;
    overflow-wrap: anywhere;
}

.ns-dashboard-error-action {
    min-height: 34px;
    padding: 7px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    font-size: 0.75rem;
    font-weight: 700;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

.ns-dashboard-error-action:hover {
    border-color: var(--danger, #C75B4A);
    color: var(--danger, #C75B4A);
}

.ns-table-skeleton-panel {
    display: flex;
    flex-direction: column;
    gap: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
}

.ns-table-skeleton-head,
.ns-table-skeleton-row {
    display: grid;
    grid-template-columns: 5% 9% 20% 19% 17% 10% 11% 9%;
    gap: 10px;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
}

.ns-table-skeleton-head {
    min-height: 44px;
    background: var(--bg-2);
}

.ns-table-skeleton-head::before,
.ns-table-skeleton-row span {
    content: '';
    display: block;
    height: 12px;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--surface2) 25%, var(--surface3) 50%, var(--surface2) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.5s infinite;
}

.ns-table-skeleton-head::before {
    grid-column: 1 / -1;
    width: 34%;
}

.ns-table-skeleton-row:last-child {
    border-bottom: none;
}

/* Consolidated View Mode + Density Popover */
.ns-view-popover-wrap {
    position: relative;
    flex-shrink: 0;
}

.ns-view-trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 0;
    height: 36px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, var(--bg-2));
    box-shadow: var(--control-shadow, none);
    color: var(--text);
    font: inherit;
    font-size: 0.84rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-view-trigger:hover,
.ns-view-trigger.is-open {
    border-color: var(--p3-cyan, var(--accent));
    background: var(--control-hover, var(--surface-2));
    color: var(--accent);
}

.ns-view-popover {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: var(--z-dropdown, 1200);
    min-width: 236px;
    padding: 12px;
    border-radius: 12px;
    border: 1px solid var(--border);
    border-top: 2px solid var(--p3-cyan, var(--accent));
    background: var(--bg2, var(--bg-2));
    box-shadow: 0 16px 36px -8px rgba(2, 12, 32, 0.28);
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.ns-view-pop-section {
    display: flex;
    flex-direction: column;
    gap: 5px;
}

.ns-view-pop-label {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--text-2);
    letter-spacing: 0.03em;
    text-transform: uppercase;
}

.ns-view-pop-seg {
    position: relative;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 4px;
    padding: 3px;
    border-radius: 8px;
    background: var(--surface-2);
    border: 1px solid var(--border);
}

.ns-view-pop-glider {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 3px;
    border-radius: 6px;
    background: var(--bg-2);
    box-shadow: 0 1px 3px rgba(12, 27, 51, 0.14);
    pointer-events: none;
    z-index: 0;
    transition: transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}

.ns-view-pop-seg.is-two .ns-view-pop-glider {
    width: calc(50% - 5px);
}

.ns-view-pop-seg.is-three .ns-view-pop-glider {
    width: calc((100% - 14px) / 3);
}

.ns-view-pop-btn {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 0;
    height: 30px;
    padding: 0 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-2);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: color 140ms ease;
}

.ns-view-pop-btn.is-active {
    color: var(--accent);
}

.ns-dashboard-view {
    position: relative;
}

/* Stats Skeleton Loading */
.ns-stats-skeleton {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
    margin-bottom: 24px;
}

.ns-stat-skeleton-card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px 18px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    animation: skeletonPulse 1.5s ease-in-out infinite;
}

.ns-stat-skeleton-card:nth-child(2) {
    animation-delay: 0.2s;
}

.ns-stat-skeleton-card:nth-child(3) {
    animation-delay: 0.4s;
}

.ns-stat-skeleton-icon {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: linear-gradient(90deg, var(--surface2) 25%, var(--surface3) 50%, var(--surface2) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.5s infinite;
}

.ns-stat-skeleton-content {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
}

.ns-stat-skeleton-value {
    width: 40px;
    height: 22px;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--surface2) 25%, var(--surface3) 50%, var(--surface2) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.5s infinite;
}

.ns-stat-skeleton-label {
    width: 80px;
    height: 11px;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--surface2) 25%, var(--surface3) 50%, var(--surface2) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.5s infinite;
}

@keyframes skeletonPulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.7; }
}

@keyframes shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
}

@media (max-width: 768px) {
    .ns-stats-skeleton {
        grid-template-columns: 1fr;
    }

    .ns-filter-summary {
        align-items: flex-start;
        flex-direction: column;
    }

    .ns-filter-summary-main,
    .ns-filter-summary-meta {
        width: 100%;
    }

    .ns-filter-summary-main strong {
        white-space: normal;
    }

    .ns-filter-chip-list {
        width: 100%;
    }

    .ns-attention-strip {
        grid-template-columns: 1fr;
    }

    .ns-dashboard-error {
        grid-template-columns: auto minmax(0, 1fr);
    }

    .ns-dashboard-error-action {
        grid-column: 1 / -1;
        width: 100%;
    }

    .ns-attention-label {
        white-space: normal;
    }

    .ns-table-skeleton-panel {
        gap: 10px;
        padding: 10px;
        background: transparent;
        border: 0;
    }

    .ns-table-skeleton-head {
        display: none;
    }

    .ns-table-skeleton-row {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px 12px;
        padding: 14px;
        border: 1px solid var(--border);
        border-radius: 10px;
        background: var(--bg-2, var(--surface));
    }

    .ns-table-skeleton-row span:nth-child(-n+3) {
        grid-column: 1 / -1;
    }

    .ns-table-skeleton-row span:nth-child(n+6) {
        display: none;
    }
}

/* Pagination */
.ns-pagination {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 18px;
    background: var(--bg-2, var(--surface));
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--card-shadow, none);
    margin-top: 8px;
}

.ns-pagination-info {
    font-size: 0.8125rem;
    color: var(--text-2);
}

.ns-pagination-controls {
    display: flex;
    align-items: center;
    gap: 6px;
}

.ns-pagination-btn {
    min-width: 36px;
    height: 36px;
    padding: 0 12px;
    border: 1px solid var(--control-border, var(--border));
    border-radius: 8px;
    background: var(--control-bg, var(--bg));
    box-shadow: var(--control-shadow, none);
    color: var(--text);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

.ns-pagination-btn:hover:not(:disabled) {
    border-color: var(--p3-cyan, var(--accent));
    background: var(--control-hover, var(--accentSoft));
    color: var(--p3-text-accent, var(--accent));
}

.ns-pagination-btn.is-active {
    background: var(--p3-slash-grad, var(--accent));
    border-color: transparent;
    color: #fff;
}

.ns-pagination-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

.ns-pagination-ellipsis {
    padding: 0 4px;
    color: var(--text3);
    font-size: 0.8125rem;
}

.ns-pagination-mobile-state {
    display: none;
}

/* Responsive */
.ns-toolbar-top-mobile {
    display: contents;
}

.ns-mobile-filter-toggle,
.ns-analytics-label-short {
    display: none;
}

.ns-analytics-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 0;
    height: 32px;
    padding: 0 11px;
    white-space: nowrap;
    flex-shrink: 0;
    border-radius: 7px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, var(--bg-2));
    box-shadow: var(--control-shadow, none);
    color: var(--text-2);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-analytics-toggle:hover {
    border-color: var(--p3-cyan, var(--accent));
    color: var(--accent);
    background: var(--control-hover, var(--surface-2));
}

.ns-analytics-accordion {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    pointer-events: none;
    margin-bottom: 0;
    transition: grid-template-rows 250ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), opacity 190ms var(--p3-ease, ease), margin-bottom 250ms var(--p3-ease, ease);
}

.ns-analytics-accordion.is-open {
    grid-template-rows: 1fr;
    opacity: 1;
    pointer-events: auto;
    margin-bottom: 14px;
}

.ns-analytics-accordion-inner {
    overflow: hidden;
    min-height: 0;
}

.ns-view-wipe-enter-active,
.ns-view-wipe-back-enter-active {
    transition: opacity 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), clip-path 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-view-wipe-leave-active,
.ns-view-wipe-back-leave-active {
    transition: opacity 90ms ease-in, transform 90ms ease-in;
}
.ns-view-wipe-enter-from {
    opacity: 0;
    transform: translateX(10px);
    clip-path: polygon(3% 0, 100% 0, 100% 100%, 0 100%);
}
.ns-view-wipe-back-enter-from {
    opacity: 0;
    transform: translateX(-10px);
    clip-path: polygon(0 0, 97% 0, 100% 100%, 0 100%);
}
.ns-view-wipe-enter-to,
.ns-view-wipe-back-enter-to {
    opacity: 1;
    transform: translateX(0);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%);
}
.ns-view-wipe-leave-to { opacity: 0; transform: translateX(-6px); }
.ns-view-wipe-back-leave-to { opacity: 0; transform: translateX(6px); }

.ns-chip-anim-enter-active,
.ns-chip-anim-move {
    transition: opacity 160ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 160ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-chip-anim-leave-active {
    transition: opacity 110ms ease-in, transform 110ms ease-in;
}
.ns-chip-anim-enter-from,
.ns-chip-anim-leave-to {
    opacity: 0;
    transform: translateY(-3px) scale(0.92);
}

@media (max-width: 1024px) {
    .ns-c-cards-row {
        grid-template-columns: 1fr;
    }

    .ns-c-side-cards {
        width: 100%;
        flex-direction: row;
        flex-wrap: wrap;
    }

    .ns-c-avg-card {
        flex: 1;
        min-width: 200px;
    }
}

.ns-mobile-only-pop {
    display: none;
}

.ns-view-pop-export {
    width: 100%;
    justify-content: flex-start;
    padding-inline: 10px;
}

@media (max-width: 768px) {
    .ns-analytics-label-full {
        display: none;
    }

    .ns-analytics-label-short {
        display: inline;
    }

    .ns-analytics-toggle {
        height: 30px;
        padding: 0 9px;
        font-size: 0.76rem;
    }

    .ns-toolbar {
        flex-direction: column;
        align-items: stretch;
        gap: 8px;
    }

    .ns-toolbar-top-mobile {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 8px;
        align-items: center;
    }

    .ns-toolbar-top-mobile :deep(.ns-toolbar-filters) {
        display: contents;
    }

    .ns-toolbar-top-mobile :deep(.ns-search-wrap) {
        grid-column: 1;
        grid-row: 1;
        width: 100%;
        min-width: 0;
    }

    .ns-toolbar :deep(.ns-connected-filters) {
        max-height: 120px;
        opacity: 1;
        transition: max-height 180ms ease, opacity 160ms ease, margin 180ms ease;
    }

    .ns-toolbar.is-mobile-filters-collapsed :deep(.ns-connected-filters) {
        max-height: 0;
        opacity: 0;
        overflow: hidden;
        pointer-events: none;
        margin: -4px 0;
        border-width: 0;
    }

    .ns-toolbar:not(.is-mobile-filters-collapsed) .ns-toolbar-top-mobile :deep(.ns-connected-filters) {
        grid-column: 1 / -1;
    }

    .ns-mobile-filter-toggle {
        grid-column: 2;
        grid-row: 1;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 0;
        height: 36px;
        padding: 0 11px;
        border-radius: 8px;
        border: 1px solid var(--control-border, var(--border));
        background: var(--control-bg, var(--bg-2));
        color: var(--text);
        font: inherit;
        font-size: 0.8rem;
        font-weight: 600;
        cursor: pointer;
    }

    .ns-mobile-filter-toggle.is-open {
        border-color: var(--p3-cyan, var(--accent));
        color: var(--p3-text-accent, var(--accent));
        background: var(--p3-cobalt-soft, var(--accent-soft));
    }

    .ns-mobile-filter-count {
        display: inline-grid;
        place-items: center;
        min-width: 18px;
        height: 18px;
        padding: 0 5px;
        border-radius: 999px;
        background: var(--p3-cobalt, var(--accent));
        color: #fff;
        font-family: var(--font-mono);
        font-size: 0.7rem;
        font-weight: 700;
    }

    .ns-toolbar-action-row {
        display: flex;
        flex-wrap: nowrap;
        gap: 8px;
        align-items: center;
        justify-content: flex-start;
    }

    .ns-toolbar-action-row > * {
        min-width: 0;
    }

    .ns-toolbar-action-row :deep(.ns-sync-wrapper) {
        flex: 0 1 auto;
        width: auto;
        order: 1;
    }

    .ns-toolbar-action-row .ns-view-popover-wrap {
        flex: 0 0 auto;
        order: 2;
    }

    .ns-toolbar-action-row :deep(.ns-quick-actions) {
        display: none;
    }

    .ns-desktop-only-pop {
        display: none !important;
    }

    .ns-mobile-only-pop {
        display: block;
    }

    .ns-view-trigger {
        width: auto;
        min-width: 44px;
        justify-content: center;
        min-height: 0;
        height: 36px;
        padding: 0 10px;
        font-size: 0.78rem;
        white-space: nowrap;
    }

    .ns-toolbar-action-row :deep(.ns-sync-idle-btn) {
        width: auto;
        justify-content: center;
        min-height: 36px;
        height: 36px;
        padding: 0 14px;
        font-size: 0.78rem;
        white-space: nowrap;
    }

    .ns-attention-strip {
        display: flex !important;
        flex-wrap: nowrap;
        overflow-x: auto;
        scroll-snap-type: x proximity;
        gap: 0;
        padding: 0 22px 0 0;
        scrollbar-width: none;
        -webkit-overflow-scrolling: touch;
        -webkit-mask-image: linear-gradient(to right, #000 90%, transparent 100%);
        mask-image: linear-gradient(to right, #000 90%, transparent 100%);
    }

    .ns-attention-strip::-webkit-scrollbar {
        display: none;
    }

    .ns-attention-item {
        flex: 0 0 auto;
        white-space: nowrap;
        padding: 10px 14px;
        scroll-snap-align: start;
    }

    .ns-pagination {
        flex-direction: column;
        align-items: stretch;
        gap: 8px;
        padding: 10px 12px;
    }

    .ns-pagination-info {
        text-align: center;
    }

    .ns-pagination-controls {
        flex-wrap: wrap;
        justify-content: center;
        gap: 5px;
    }

    .ns-pagination-btn {
        min-width: 32px;
        min-height: 0;
        height: 32px;
        padding: 0 9px;
        font-size: 0.78rem;
    }
}

@media (max-width: 640px) {
    .ns-page-num-btn,
    .ns-pagination-ellipsis {
        display: none;
    }

    .ns-pagination-mobile-state {
        display: inline-flex;
        align-items: center;
        font-family: var(--font-mono);
        font-size: 0.84rem;
        font-weight: 700;
        color: var(--text);
        white-space: nowrap;
    }

    .ns-pagination-controls {
        width: 100%;
        justify-content: space-between;
        flex-wrap: nowrap;
    }

    .ns-pagination-btn {
        min-height: 40px;
        height: 40px;
        padding: 0 14px;
        font-size: 0.84rem;
    }
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-c-cards-row {
        grid-template-columns: 1fr;
    }

    .ns-attention-strip {
        display: flex !important;
        flex-wrap: nowrap;
        overflow-x: auto;
        scroll-snap-type: x proximity;
        gap: 0;
        scrollbar-width: none;
    }

    .ns-attention-item {
        flex: 0 0 auto;
        white-space: nowrap;
        scroll-snap-align: start;
    }

    .ns-toolbar {
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
    }
}
</style>
