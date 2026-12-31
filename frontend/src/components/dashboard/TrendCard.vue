<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import Icon from '../Icon.vue'
import TrendChart from './TrendChart.vue'
import {
    buildMonthlySeries,
    buildQuarterlySeries,
    buildYearlySeries,
    summarizePeriodSeries
} from '../../lib/perkaraPeriodStats.js'

const props = defineProps({
    rows: { type: Array, default: () => [] },
    yearlyData: { type: Array, default: () => [] },
    selectedYear: { type: [Number, String], default: '' },
    availableYears: { type: Array, default: () => [] },
    activeBulan: { type: [Number, String], default: '' },
    activeTriwulan: { type: [Number, String], default: '' },
    // Backward-compat fallback props
    data: { type: Array, default: () => [] },
    mode: { type: String, default: '' },
    year: { type: Number, default: new Date().getFullYear() }
})

const emit = defineEmits(['period-click', 'year-change'])

const chartMode = ref(props.mode === 'yearly' ? 'yearly' : props.activeTriwulan ? 'quarterly' : 'monthly')
const yearRange = ref('5y')
const hoveredBar = ref(null)
const chartWrapRef = ref(null)
const chartWidth = ref(560)
let resizeObserver = null

const fallbackYear = computed(() => {
    const sel = Number(props.selectedYear)
    if (Number.isInteger(sel) && sel > 0) return sel
    if (props.availableYears.length > 0) return Number(props.availableYears[0])
    return props.year || new Date().getFullYear()
})

const displayYear = ref(fallbackYear.value)

watch(() => props.selectedYear, (val) => {
    const num = Number(val)
    if (Number.isInteger(num) && num > 0) {
        displayYear.value = num
    }
})

watch(() => props.availableYears, (list) => {
    if (!props.selectedYear && list.length > 0 && !list.includes(displayYear.value)) {
        displayYear.value = Number(list[0])
    }
})

watch(() => props.activeTriwulan, (tw) => {
    if (tw && chartMode.value !== 'quarterly') chartMode.value = 'quarterly'
})

watch(() => props.activeBulan, (bln) => {
    if (bln && chartMode.value !== 'monthly') chartMode.value = 'monthly'
})

const effectiveYears = computed(() => {
    if (props.availableYears.length > 0) return props.availableYears
    const yrs = yearlySeriesAll.value.map(y => Number(y.year)).filter(Boolean)
    return yrs.sort((a, b) => b - a)
})

const monthlySeries = computed(() => buildMonthlySeries(props.rows, displayYear.value))
const quarterlySeries = computed(() => buildQuarterlySeries(monthlySeries.value))
const yearlySeriesAll = computed(() => buildYearlySeries(props.rows, props.yearlyData.length ? props.yearlyData : props.data))
const canToggleYearRange = computed(() => chartMode.value === 'yearly' && yearlySeriesAll.value.length > 6)

const activeSeries = computed(() => {
    if (chartMode.value === 'quarterly') return quarterlySeries.value
    if (chartMode.value === 'yearly') {
        return (canToggleYearRange.value && yearRange.value === '5y')
            ? yearlySeriesAll.value.slice(-5)
            : yearlySeriesAll.value
    }
    return monthlySeries.value
})

const summary = computed(() => summarizePeriodSeries(activeSeries.value, chartMode.value))

const activeChartKey = computed(() => {
    if (chartMode.value === 'monthly' && props.activeBulan && Number(props.selectedYear || displayYear.value) === Number(displayYear.value)) {
        return `m-${Number(props.activeBulan)}`
    }
    if (chartMode.value === 'quarterly' && props.activeTriwulan && Number(props.selectedYear || displayYear.value) === Number(displayYear.value)) {
        return `q-${Number(props.activeTriwulan)}`
    }
    if (chartMode.value === 'yearly' && props.selectedYear) {
        return `y-${props.selectedYear}`
    }
    return ''
})

const chartTitle = computed(() => {
    if (chartMode.value === 'quarterly') return `Pendaftaran Triwulan ${displayYear.value}`
    if (chartMode.value === 'yearly') return 'Tren Pendaftaran Tahunan'
    return `Pendaftaran Bulanan ${displayYear.value}`
})

const periodScopeLabel = computed(() => {
    if (chartMode.value === 'yearly') {
        return (canToggleYearRange.value && yearRange.value === '5y') ? '5 Thn Terakhir' : 'Semua Tahun'
    }
    return String(displayYear.value)
})

function handleYearSelect(event) {
    const yr = Number(event.target.value)
    if (!Number.isInteger(yr)) return
    displayYear.value = yr
    emit('year-change', yr)
}

function selectPeriod(item) {
    if (!item) return
    if (chartMode.value === 'yearly') {
        emit('period-click', { mode: 'yearly', year: item.year })
    } else if (chartMode.value === 'quarterly') {
        emit('period-click', { mode: 'quarterly', year: displayYear.value, quarter: item.quarter })
    } else {
        emit('period-click', { mode: 'monthly', year: displayYear.value, monthIndex: item.monthIndex })
    }
}

function segWidthPct(part, total) {
    if (!total || total <= 0) return '0%'
    return `${Math.round((Number(part || 0) / total) * 100)}%`
}

function formatCompactBreakdown(item) {
    const parts = []
    if (item.pidana > 0) parts.push(`${item.pidana} Pid`)
    if (item.perdata > 0) parts.push(`${item.perdata} Pdt`)
    if (item.perikanan > 0) parts.push(`${item.perikanan} Prk`)
    return parts.length ? parts.join(' · ') : 'Belum ada'
}

function updateWidth() {
    if (!chartWrapRef.value) return
    const next = Math.max(260, Math.floor(chartWrapRef.value.clientWidth - 4))
    if (next !== chartWidth.value) chartWidth.value = next
}

onMounted(() => {
    updateWidth()
    if (typeof ResizeObserver !== 'undefined' && chartWrapRef.value) {
        resizeObserver = new ResizeObserver(() => updateWidth())
        resizeObserver.observe(chartWrapRef.value)
    } else {
        window.addEventListener('resize', updateWidth)
    }
})

onBeforeUnmount(() => {
    if (resizeObserver) {
        resizeObserver.disconnect()
        resizeObserver = null
    } else {
        window.removeEventListener('resize', updateWidth)
    }
})
</script>

<template>
    <div class="ns-trend-card">
        <!-- Header with Bulanan / Triwulan / Tahunan Switcher -->
        <div class="ns-trend-head">
            <div class="ns-trend-title-wrap">
                <h3>{{ chartTitle }}</h3>
                <span class="ns-trend-subtitle">Klik batang atau kartu angka untuk memfilter tabel</span>
            </div>

            <div class="ns-trend-controls">
                <div class="ns-trend-mode-seg" role="tablist" aria-label="Mode periode grafik">
                    <button
                        type="button"
                        role="tab"
                        :aria-selected="chartMode === 'monthly'"
                        class="ns-trend-mode-btn"
                        :class="{ 'is-active': chartMode === 'monthly' }"
                        @click="chartMode = 'monthly'"
                    >
                        Bulanan
                    </button>
                    <button
                        type="button"
                        role="tab"
                        :aria-selected="chartMode === 'quarterly'"
                        class="ns-trend-mode-btn"
                        :class="{ 'is-active': chartMode === 'quarterly' }"
                        @click="chartMode = 'quarterly'"
                    >
                        Triwulan
                    </button>
                    <button
                        type="button"
                        role="tab"
                        :aria-selected="chartMode === 'yearly'"
                        class="ns-trend-mode-btn"
                        :class="{ 'is-active': chartMode === 'yearly' }"
                        @click="chartMode = 'yearly'"
                    >
                        Tahunan
                    </button>
                </div>

                <label v-if="chartMode !== 'yearly' && effectiveYears.length > 0" class="ns-trend-year-select">
                    <span class="sr-only">Pilih tahun grafik</span>
                    <select :value="displayYear" @change="handleYearSelect">
                        <option v-for="yr in effectiveYears" :key="yr" :value="yr">{{ yr }}</option>
                    </select>
                </label>

                <div v-else-if="canToggleYearRange" class="ns-trend-range-seg" role="group" aria-label="Rentang tahun grafik">
                    <button
                        type="button"
                        class="ns-trend-range-btn"
                        :class="{ 'is-active': yearRange === '5y' }"
                        @click="yearRange = '5y'"
                    >
                        5 Thn
                    </button>
                    <button
                        type="button"
                        class="ns-trend-range-btn"
                        :class="{ 'is-active': yearRange === 'all' }"
                        @click="yearRange = 'all'"
                    >
                        Semua
                    </button>
                </div>
            </div>
        </div>

        <!-- Bar Chart -->
        <div ref="chartWrapRef" class="ns-trend-chart-wrap">
            <TrendChart
                :data="activeSeries"
                :width="chartWidth"
                :height="154"
                :hovered="hoveredBar"
                :active-key="activeChartKey"
                @bar-click="selectPeriod"
                @bar-hover="hoveredBar = $event"
                @bar-leave="hoveredBar = null"
            />
        </div>

        <!-- Numeric Breakdown Grid: Quarterly (4 executive cards) -->
        <div v-if="chartMode === 'quarterly'" class="ns-q-grid" role="list" aria-label="Rincian perkara per triwulan">
            <button
                v-for="q in quarterlySeries"
                :key="q.key"
                type="button"
                role="listitem"
                class="ns-q-card"
                :class="{ 'is-active': activeChartKey === q.key, 'is-peak': q.isPeak }"
                @click="selectPeriod(q)"
                @mouseenter="hoveredBar = null"
            >
                <div class="ns-q-top">
                    <span class="ns-q-label">{{ q.label }}</span>
                    <span class="ns-q-range">{{ q.sublabel }}</span>
                    <span
                        v-if="q.deltaPrev !== null"
                        class="ns-q-delta"
                        :class="{ 'is-up': q.deltaPrev > 0, 'is-down': q.deltaPrev < 0 }"
                    >
                        {{ q.deltaPrev > 0 ? `+${q.deltaPrev}` : q.deltaPrev }}
                    </span>
                </div>
                <div class="ns-q-value-row">
                    <strong class="ns-q-total">{{ q.total.toLocaleString('id-ID') }}</strong>
                    <span class="ns-q-share">{{ q.sharePct }}%</span>
                </div>
                <div class="ns-q-bar" aria-hidden="true">
                    <span class="is-pidana" :style="{ width: segWidthPct(q.pidana, q.total) }" />
                    <span class="is-perdata" :style="{ width: segWidthPct(q.perdata, q.total) }" />
                    <span class="is-perikanan" :style="{ width: segWidthPct(q.perikanan, q.total) }" />
                </div>
                <div class="ns-q-meta">{{ formatCompactBreakdown(q) }}</div>
            </button>
        </div>

        <!-- Numeric Breakdown Grid: Monthly (12 compact clickable tiles) -->
        <div v-else-if="chartMode === 'monthly'" class="ns-m-grid" role="list" aria-label="Rincian perkara per bulan">
            <button
                v-for="m in monthlySeries"
                :key="m.key"
                type="button"
                role="listitem"
                class="ns-m-tile"
                :class="{
                    'is-active': activeChartKey === m.key,
                    'is-peak': m.isPeak,
                    'is-zero': m.total === 0
                }"
                :title="`${m.fullMonth} ${displayYear}: ${m.total} perkara (${formatCompactBreakdown(m)})`"
                @click="selectPeriod(m)"
            >
                <div class="ns-m-head">
                    <span class="ns-m-name">{{ m.month }}</span>
                    <strong class="ns-m-total">{{ m.total }}</strong>
                </div>
                <div class="ns-m-bar" aria-hidden="true">
                    <span class="is-pidana" :style="{ width: segWidthPct(m.pidana, m.total) }" />
                    <span class="is-perdata" :style="{ width: segWidthPct(m.perdata, m.total) }" />
                    <span class="is-perikanan" :style="{ width: segWidthPct(m.perikanan, m.total) }" />
                </div>
                <span class="ns-m-sub">
                    <template v-if="m.total > 0">{{ m.pidana }}P · {{ m.perdata }}Pdt<template v-if="m.perikanan > 0"> · {{ m.perikanan }}Prk</template></template>
                    <template v-else>—</template>
                </span>
            </button>
        </div>

        <!-- Summary KPI Footer -->
        <div class="ns-trend-footer">
            <span class="ns-trend-summary">
                {{ periodScopeLabel }}: <strong>{{ summary.total.toLocaleString('id-ID') }}</strong> perkara
            </span>
            <span class="ns-trend-legend-item is-pidana">
                <span class="ns-trend-dot" aria-hidden="true" />
                Pidana <strong>{{ summary.pidana.toLocaleString('id-ID') }}</strong>
            </span>
            <span class="ns-trend-legend-item is-perdata">
                <span class="ns-trend-dot" aria-hidden="true" />
                Perdata <strong>{{ summary.perdata.toLocaleString('id-ID') }}</strong>
            </span>
            <span class="ns-trend-legend-item is-perikanan">
                <span class="ns-trend-dot" aria-hidden="true" />
                Perikanan <strong>{{ summary.perikanan.toLocaleString('id-ID') }}</strong>
            </span>
            <span v-if="summary.avgPerPeriod > 0" class="ns-trend-kpi-chip">
                Rata-rata <strong>{{ summary.avgPerPeriod.toLocaleString('id-ID') }}</strong>{{ summary.avgUnit }}
            </span>
            <span v-if="summary.peak" class="ns-trend-kpi-chip is-peak">
                Puncak <strong>{{ summary.peak.label }} ({{ summary.peak.total }})</strong>
            </span>
            <div class="ns-trend-stat-spacer" />
            <div
                v-if="summary.trend !== null"
                class="ns-trend-trend"
                :class="{ 'is-up': summary.trend > 0, 'is-down': summary.trend < 0 }"
                title="Perubahan dua periode terakhir yang memiliki pendaftaran"
            >
                <Icon :name="summary.trend >= 0 ? 'trendUp' : 'trendDown'" :size="12" />
                <span>{{ summary.trendText }}</span>
            </div>
        </div>
    </div>
</template>

<style scoped>
.ns-trend-card {
    position: relative;
    background: var(--bg-2, #ffffff);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 12px);
    box-shadow: var(--card-shadow, none);
    padding: 15px 18px;
    transition: border-color 180ms ease, box-shadow 180ms ease;
}

[data-mode="dark"] .ns-trend-card {
    background: var(--bg-2, #0e192d);
}

.ns-trend-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 10px 14px;
    margin-bottom: 10px;
}

.ns-trend-title-wrap {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
}

.ns-trend-title-wrap h3 {
    font-family: var(--font-display);
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--text);
    margin: 0;
}

.ns-trend-subtitle {
    font-size: 0.72rem;
    color: var(--text-3);
}

.ns-trend-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}

.ns-trend-mode-seg,
.ns-trend-range-seg {
    display: inline-flex;
    padding: 2px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    gap: 2px;
}

.ns-trend-mode-btn,
.ns-trend-range-btn {
    padding: 4px 10px;
    min-height: 28px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-2);
    font: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease;
}

.ns-trend-mode-btn.is-active,
.ns-trend-range-btn.is-active {
    background: var(--p3-slash-grad, var(--accent));
    color: #ffffff;
}

.ns-trend-year-select select {
    height: 34px;
    min-height: 0;
    padding: 0 26px 0 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 0.78rem;
    font-weight: 700;
    cursor: pointer;
}

.ns-trend-chart-wrap {
    margin: 4px -4px 10px;
    min-height: 182px;
    overflow-x: auto;
    overflow-y: visible;
    scrollbar-width: thin;
}

/* Quarterly 4-card breakdown grid */
.ns-q-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
    margin-bottom: 12px;
}

.ns-q-card {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 9px 11px;
    border-radius: 10px;
    border: 1px solid var(--border-soft, var(--border));
    background: color-mix(in srgb, var(--surface-2) 60%, var(--bg-2));
    text-align: left;
    cursor: pointer;
    transition: border-color 150ms ease, background-color 150ms ease, transform 130ms ease;
}

.ns-q-card:hover {
    border-color: var(--p3-cyan, var(--accent));
    transform: translateY(-1px);
}

.ns-q-card.is-peak {
    border-color: color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border));
}

.ns-q-card.is-active {
    border-color: var(--p3-cyan, var(--accent));
    background: color-mix(in srgb, var(--p3-cyan, var(--accent)) 10%, var(--bg-2));
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--p3-cyan, var(--accent)) 35%, transparent);
}

.ns-q-top {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
}

.ns-q-label {
    font-size: 0.74rem;
    font-weight: 800;
    color: var(--text);
}

.ns-q-range {
    font-size: 0.67rem;
    color: var(--text-3);
    font-weight: 600;
}

.ns-q-delta {
    margin-left: auto;
    font-family: var(--font-mono);
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--text-3);
}
.ns-q-delta.is-up { color: #15803d; }
.ns-q-delta.is-down { color: #b91c1c; }
[data-mode="dark"] .ns-q-delta.is-up { color: #4ade80; }
[data-mode="dark"] .ns-q-delta.is-down { color: #f87171; }

.ns-q-value-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
}

.ns-q-total {
    font-family: var(--font-mono);
    font-size: 1.2rem;
    font-weight: 800;
    line-height: 1.1;
    color: var(--text);
    font-variant-numeric: tabular-nums;
}

.ns-q-share {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    color: var(--p3-text-accent, var(--accent));
}

.ns-q-bar,
.ns-m-bar {
    display: flex;
    width: 100%;
    height: 4px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--border-soft, var(--border));
}

.ns-q-bar span.is-pidana, .ns-m-bar span.is-pidana { background: #dc2626; }
.ns-q-bar span.is-perdata, .ns-m-bar span.is-perdata { background: #2563eb; }
.ns-q-bar span.is-perikanan, .ns-m-bar span.is-perikanan { background: #0891b2; }

.ns-q-meta {
    font-size: 0.68rem;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

/* Monthly 12-tile breakdown grid */
.ns-m-grid {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 6px;
    margin-bottom: 12px;
}

.ns-m-tile {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid var(--border-soft, var(--border));
    background: color-mix(in srgb, var(--surface-2) 52%, var(--bg-2));
    text-align: left;
    cursor: pointer;
    transition: border-color 140ms ease, background-color 140ms ease;
}

.ns-m-tile:hover {
    border-color: var(--p3-cyan, var(--accent));
}

.ns-m-tile.is-peak {
    border-color: color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border));
}

.ns-m-tile.is-active {
    border-color: var(--p3-cyan, var(--accent));
    background: color-mix(in srgb, var(--p3-cyan, var(--accent)) 10%, var(--bg-2));
}

.ns-m-tile.is-zero {
    opacity: 0.58;
}

.ns-m-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px;
}

.ns-m-name {
    font-size: 0.69rem;
    font-weight: 700;
    color: var(--text-2);
}

.ns-m-total {
    font-family: var(--font-mono);
    font-size: 0.9rem;
    font-weight: 800;
    color: var(--text);
    font-variant-numeric: tabular-nums;
}

.ns-m-sub {
    font-size: 0.63rem;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

/* Footer Summary */
.ns-trend-footer {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border-soft, var(--border));
    font-size: 0.77rem;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
}

.ns-trend-summary strong {
    color: var(--text);
    font-weight: 700;
}

.ns-trend-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
}

.ns-trend-legend-item strong {
    font-family: var(--font-mono);
    font-weight: 700;
    color: var(--text);
}

.ns-trend-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
}

.ns-trend-legend-item.is-pidana .ns-trend-dot { background: #dc2626; }
.ns-trend-legend-item.is-perdata .ns-trend-dot { background: #2563eb; }
.ns-trend-legend-item.is-perikanan .ns-trend-dot { background: #0891b2; }

.ns-trend-kpi-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--surface-2);
    border: 1px solid var(--border-soft, var(--border));
    font-size: 0.71rem;
    color: var(--text-2);
}

.ns-trend-kpi-chip strong {
    font-family: var(--font-mono);
    color: var(--text);
}

.ns-trend-kpi-chip.is-peak strong {
    color: var(--p3-text-accent, var(--accent));
}

.ns-trend-stat-spacer {
    flex: 1;
}

.ns-trend-trend {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 0.73rem;
    font-weight: 700;
}

.ns-trend-trend.is-up {
    background: var(--success-soft);
    color: var(--success);
}

.ns-trend-trend.is-down {
    background: var(--danger-soft);
    color: var(--danger);
}

@media (max-width: 960px) {
    .ns-m-grid {
        grid-template-columns: repeat(4, minmax(0, 1fr));
    }
}

@media (max-width: 640px) {
    .ns-trend-card {
        padding: 12px;
    }
    .ns-trend-head {
        align-items: flex-start;
    }
    .ns-trend-controls {
        width: 100%;
        justify-content: space-between;
    }
    .ns-trend-mode-seg {
        flex: 1;
    }
    .ns-trend-mode-btn {
        flex: 1;
        min-height: 36px;
        padding: 5px 8px;
    }
    .ns-q-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .ns-m-grid {
        grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .ns-trend-stat-spacer {
        display: none;
    }
}
</style>
