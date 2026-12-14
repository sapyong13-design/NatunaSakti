<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import Icon from '../Icon.vue'
import TrendChart from './TrendChart.vue'

const props = defineProps({
    data: { type: Array, required: true },
    mode: { type: String, default: 'yearly' }, // 'yearly' or 'monthly'
    year: { type: Number, default: new Date().getFullYear() }
})

const emit = defineEmits(['period-click'])

const hoveredBar = ref(null)
const chartWidth = ref(550)
const yearRange = ref('5y')
const isDark = ref(document.documentElement.dataset.mode === 'dark')

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

const canToggleRange = computed(() => props.mode === 'yearly' && props.data.length > 6)

const displayedData = computed(() => {
    if (canToggleRange.value && yearRange.value === '5y') {
        return props.data.slice(-5)
    }
    return props.data
})

const totalStats = computed(() => {
    const src = displayedData.value
    if (!src.length) return { total: 0, pidana: 0, perdata: 0, perikanan: 0, trend: null, trendText: 'Belum ada pembanding' }
    const stats = src.reduce((acc, item) => ({
        total: acc.total + (item.pidana || 0) + (item.perdata || 0) + (item.perikanan || 0),
        pidana: acc.pidana + (item.pidana || 0),
        perdata: acc.perdata + (item.perdata || 0),
        perikanan: acc.perikanan + (item.perikanan || 0)
    }), { total: 0, pidana: 0, perdata: 0, perikanan: 0 })

    const countOf = (item) => (item?.pidana || 0) + (item?.perdata || 0) + (item?.perikanan || 0)
    const nonZero = src.filter(item => countOf(item) > 0)
    let trend = null
    let trendText = 'Periode tunggal'
    if (nonZero.length >= 2) {
        const curr = nonZero[nonZero.length - 1]
        const prev = nonZero[nonZero.length - 2]
        const currVal = countOf(curr)
        const prevVal = countOf(prev)
        if (prevVal > 0) {
            trend = Math.round(((currVal - prevVal) / prevVal) * 100)
            const prevLabel = curr.year ? prev.year : (prev.month || 'lalu')
            const currLabel = curr.year ? curr.year : (curr.month || 'ini')
            trendText = `${trend >= 0 ? '+' : ''}${trend}% (${prevLabel}→${currLabel})`
        }
    }

    return { ...stats, trend, trendText }
})
const chartTitle = computed(() => {
    return props.mode === 'yearly' ? 'Tren Pendaftaran (Tahunan)' : 'Tren Pendaftaran (Bulanan)'
})

const chartData = computed(() => {
    const src = displayedData.value
    const maxTotal = Math.max(...src.map(d => (d.pidana || 0) + (d.perdata || 0) + (d.perikanan || 0)), 1)
    return src.map((d, idx) => ({
        ...d,
        label: props.mode === 'yearly'
            ? (d.year || String(d.label || ''))
            : (d.month || monthNames[idx] || ''),
        intensity: ((d.pidana || 0) + (d.perdata || 0) + (d.perikanan || 0)) / maxTotal,
        isPeak: (d.pidana || 0) + (d.perdata || 0) + (d.perikanan || 0) === maxTotal
    }))
})

const yearOrPeriodLabel = computed(() => {
    if (props.mode === 'yearly') {
        return yearRange.value === '5y' && canToggleRange.value ? '5 Tahun Terakhir' : 'Semua Tahun'
    }
    return String(props.year)
})

function handleBarClick(bar) {
    emit('period-click', bar)
}

function handleBarHover(bar) {
    hoveredBar.value = bar
}

function handleBarLeave() {
    hoveredBar.value = null
}

onMounted(() => {
    const updateWidth = () => {
        const wrapper = document.querySelector('.ns-trend-chart-wrap')
        if (wrapper) {
            chartWidth.value = Math.max(wrapper.offsetWidth - 20, 350)
        }
    }
    updateWidth()
    window.addEventListener('resize', updateWidth)

    const observer = new MutationObserver(() => {
        isDark.value = document.documentElement.dataset.mode === 'dark'
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] })
})
</script>

<template>
    <div class="ns-trend-card" :class="{ 'is-dark': isDark }">
        <!-- Header -->
        <div class="ns-trend-card-header">
            <div class="ns-trend-title">
                <span class="ns-trend-eyebrow">Analitik</span>
                <h3>{{ chartTitle }}</h3>
            </div>
        </div>

        <!-- Year/Period Badge + 5Y / All Toggle -->
        <div class="ns-trend-top-controls">
            <div v-if="canToggleRange" class="ns-trend-range-seg" role="group" aria-label="Rentang tahun grafik">
                <button
                    type="button"
                    class="ns-trend-range-btn"
                    :class="{ 'is-active': yearRange === '5y' }"
                    @click="yearRange = '5y'"
                >
                    5 Tahun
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
            <div v-if="!canToggleRange" class="ns-trend-year-badge">
                <span class="ns-trend-year-text">{{ yearOrPeriodLabel }}</span>
                <span class="ns-trend-year-dot"></span>
            </div>
        </div>

        <!-- Chart Area -->
        <div class="ns-trend-chart-wrap">
            <TrendChart
                :data="chartData"
                :width="chartWidth"
                :height="120"
                :hovered="hoveredBar"
                @bar-click="handleBarClick"
                @bar-hover="handleBarHover"
                @bar-leave="handleBarLeave"
            />
        </div>

        <div class="ns-trend-legend" aria-label="Legenda jenis perkara">
            <span class="ns-trend-legend-item">
                <span class="ns-trend-legend-dot is-pidana"></span>
                Pidana
            </span>
            <span class="ns-trend-legend-item">
                <span class="ns-trend-legend-dot is-perdata"></span>
                Perdata
            </span>
            <span class="ns-trend-legend-item">
                <span class="ns-trend-legend-dot is-perikanan"></span>
                Perikanan
            </span>
        </div>

        <!-- Stats Footer -->
        <div class="ns-trend-footer">
            <div class="ns-trend-stat">
                <span class="ns-trend-stat-value">{{ totalStats.total.toLocaleString('id-ID') }}</span>
                <span class="ns-trend-stat-label">Total</span>
            </div>
            <div class="ns-trend-stat ns-trend-stat-pidana">
                <span class="ns-trend-stat-value">{{ totalStats.pidana.toLocaleString('id-ID') }}</span>
                <span class="ns-trend-stat-label">Pidana</span>
            </div>
            <div class="ns-trend-stat ns-trend-stat-perdata">
                <span class="ns-trend-stat-value">{{ totalStats.perdata.toLocaleString('id-ID') }}</span>
                <span class="ns-trend-stat-label">Perdata</span>
            </div>
            <div class="ns-trend-stat ns-trend-stat-perikanan">
                <span class="ns-trend-stat-value">{{ totalStats.perikanan.toLocaleString('id-ID') }}</span>
                <span class="ns-trend-stat-label">Perikanan</span>
            </div>
            <div class="ns-trend-stat-spacer"></div>
            <div
                v-if="totalStats.trend !== null"
                class="ns-trend-trend"
                :class="{ 'is-up': totalStats.trend > 0, 'is-down': totalStats.trend < 0 }"
                title="Perubahan dua periode terakhir yang memiliki pendaftaran"
            >
                <Icon :name="totalStats.trend >= 0 ? 'trendUp' : 'trendDown'" :size="12" />
                <span>{{ totalStats.trendText }}</span>
            </div>
        </div>
    </div>
</template>

<style scoped>
.ns-trend-card {
    position: relative;
    background: var(--bg-2, #fff);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--card-shadow, none);
    padding: 16px 18px;
    transition: border-color 180ms ease, box-shadow 180ms ease;
}

[data-mode="dark"] .ns-trend-card {
    background: var(--bg-2, #0e192d);
}

.ns-trend-card-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: 16px;
}

.ns-trend-title {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.ns-trend-eyebrow {
    font-size: 0.78rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--p3-text-accent, var(--accent));
}

.ns-trend-title h3 {
    font-family: var(--font-display);
    font-size: 1.15rem;
    font-weight: 700;
    color: var(--text);
    margin: 0;
}

.ns-trend-top-controls {
    position: absolute;
    top: 16px;
    right: 18px;
    display: flex;
    align-items: center;
    gap: 8px;
}

.ns-trend-range-seg {
    display: inline-flex;
    padding: 2px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    gap: 2px;
}

.ns-trend-range-btn {
    padding: 3px 9px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-2);
    font-size: 0.74rem;
    font-weight: 600;
    cursor: pointer;
}

.ns-trend-range-btn.is-active {
    background: var(--control-bg, var(--bg-2));
    color: var(--text);
    box-shadow: 0 1px 2px rgba(12, 27, 51, 0.14);
}

.ns-trend-year-badge {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    background: var(--accent-soft);
    border-radius: 5px;
}

.ns-trend-year-text {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--p3-text-accent, var(--accent));
}

.ns-trend-year-dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--p3-cyan, var(--accent));
}

.ns-trend-chart-wrap {
    margin: 16px -18px;
    padding: 0 18px;
    min-height: 120px;
    overflow-x: auto;
    overflow-y: visible;
}

.ns-trend-chart-wrap .ns-trend-chart {
    overflow: visible;
}

.ns-trend-legend {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: -4px 0 10px;
    color: var(--text-2);
    font-size: 0.78rem;
    font-weight: 600;
}

.ns-trend-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
}

.ns-trend-legend-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
}

.ns-trend-legend-dot.is-pidana {
    background: var(--danger);
}

.ns-trend-legend-dot.is-perdata {
    background: var(--success);
}

.ns-trend-legend-dot.is-perikanan {
    background: var(--p3-text-accent, #0369a1);
}

.ns-trend-footer {
    display: flex;
    align-items: center;
    gap: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
}

.ns-trend-stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.ns-trend-stat-value {
    font-family: var(--font-display);
    font-size: 1.35rem;
    font-weight: 700;
    color: var(--text);
    line-height: 1;
}

.ns-trend-stat-label {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-3);
    text-transform: uppercase;
    letter-spacing: 0.03em;
}

.ns-trend-stat-pidana .ns-trend-stat-value {
    color: var(--danger);
}

.ns-trend-stat-perdata .ns-trend-stat-value {
    color: var(--success);
}

.ns-trend-stat-perikanan .ns-trend-stat-value {
    color: var(--p3-text-accent, #0369a1);
}

.ns-trend-stat-spacer {
    flex: 1;
}

.ns-trend-trend {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px;
    border-radius: 5px;
    font-size: 0.78rem;
    font-weight: 600;
}

.ns-trend-trend.is-up {
    background: var(--success-soft);
    color: var(--success);
}

.ns-trend-trend.is-down {
    background: var(--danger-soft);
    color: var(--danger);
}
</style>
