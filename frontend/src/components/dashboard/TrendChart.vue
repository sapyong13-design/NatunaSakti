<script setup>
import { computed, ref } from 'vue'

const props = defineProps({
    data: { type: Array, required: true },
    width: { type: Number, default: 560 },
    height: { type: Number, default: 164 },
    hovered: { type: Object, default: null },
    activeKey: { type: String, default: '' }
})

const emit = defineEmits(['barClick', 'barHover', 'barLeave'])

const chartRef = ref(null)

const topPad = 24
const leftPad = 36
const rightPad = 14

const hasSublabels = computed(() => props.data.some(d => Boolean(d.sublabel)))
const bottomPad = computed(() => (hasSublabels.value ? 42 : 28))
const plotHeight = computed(() => Math.max(80, props.height - topPad))

const max = computed(() => {
    const m = Math.max(...props.data.map(d => Number(d.total ?? ((d.pidana || 0) + (d.perdata || 0) + (d.perikanan || 0)))), 1)
    return m
})

const yTicks = computed(() => [
    { value: max.value, y: topPad },
    { value: Math.round(max.value / 2), y: Math.round(topPad + plotHeight.value / 2) },
    { value: 0, y: props.height }
])

const barGeometry = computed(() => {
    const count = Math.max(props.data.length, 1)
    const usable = Math.max(180, props.width - leftPad - rightPad)
    const step = usable / count
    const maxBw = count <= 4 ? 76 : count <= 6 ? 56 : 38
    const minBw = count <= 4 ? 36 : count <= 6 ? 26 : 16
    const bw = Math.max(minBw, Math.min(maxBw, Math.floor(step * 0.66)))
    const gap = Math.max(6, Math.min(28, Math.floor(step - bw)))
    return { bw, gap }
})

const barWidth = computed(() => barGeometry.value.bw)

const bars = computed(() => {
    const bw = barGeometry.value.bw
    const gap = barGeometry.value.gap
    const totalBarsWidth = props.data.length * bw + Math.max(0, props.data.length - 1) * gap
    const startX = leftPad + Math.max(6, (props.width - leftPad - rightPad - totalBarsWidth) / 2)

    return props.data.map((d, i) => {
        const pidana = Number(d.pidana || 0)
        const perdata = Number(d.perdata || 0)
        const perikanan = Number(d.perikanan || 0)
        const total = Number(d.total ?? (pidana + perdata + perikanan))
        const totalH = (total / max.value) * plotHeight.value
        const pidH = (pidana / max.value) * plotHeight.value
        const perH = (perdata / max.value) * plotHeight.value
        const perikH = (perikanan / max.value) * plotHeight.value
        const x = startX + i * (bw + gap)
        const y = props.height - totalH

        return {
            key: d.key || d.year || d.month || String(i),
            x,
            y,
            pidH,
            perH,
            perikH,
            total,
            pidana,
            perdata,
            perikanan,
            sharePct: d.sharePct ?? 0,
            label: d.label || d.month || d.year || '',
            sublabel: d.sublabel || '',
            fullLabel: d.fullLabel || d.fullMonth || d.label || d.month || d.year || '',
            isPeak: Boolean(d.isPeak && total > 0),
            intensity: d.intensity ?? (total / max.value),
            index: i,
            originalData: d
        }
    })
})

const peakBar = computed(() => bars.value.find(b => b.isPeak))

const tooltipStyle = computed(() => {
    if (!props.hovered || !chartRef.value) return {}
    const rect = chartRef.value.getBoundingClientRect()
    const rawX = rect.left + props.hovered.x + barWidth.value / 2
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024
    const clampedX = Math.max(92, Math.min(vw - 92, rawX))
    const topPos = Math.max(12, rect.top + Math.max(0, props.hovered.y) - 8)
    return {
        left: `${clampedX}px`,
        top: `${topPos}px`,
        transform: 'translate(-50%, -100%)'
    }
})

function handleClick(bar) {
    emit('barClick', bar.originalData)
}

function handleHover(bar) {
    emit('barHover', bar)
}

function handleLeave() {
    emit('barLeave')
}

function getBarLabel(bar) {
    return `${bar.fullLabel}: ${bar.total} perkara, Pidana ${bar.pidana}, Perdata ${bar.perdata}, Perikanan ${bar.perikanan}`
}
</script>

<template>
    <div ref="chartRef" class="ns-trend-chart" :style="{ width: `${width}px` }">
        <svg :width="width" :height="height + bottomPad" style="display: block">
            <defs>
                <linearGradient id="ns-trend-peak-bg" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stop-color="var(--p3-cyan, var(--accent))" stop-opacity="0.16" />
                    <stop offset="100%" stop-color="var(--p3-cyan, var(--accent))" stop-opacity="0.02" />
                </linearGradient>
            </defs>

            <!-- Y-axis gridlines & labels -->
            <g class="ns-y-grid">
                <g v-for="t in yTicks" :key="t.y">
                    <line
                        :x1="leftPad"
                        :x2="width - rightPad"
                        :y1="t.y"
                        :y2="t.y"
                        stroke="var(--border)"
                        stroke-opacity="0.72"
                        :stroke-dasharray="t.value === 0 ? undefined : '3 3'"
                    />
                    <text
                        :x="leftPad - 7"
                        :y="t.y + 3.5"
                        text-anchor="end"
                        font-size="10"
                        font-family="var(--font-mono)"
                        fill="var(--text-3)"
                    >{{ t.value }}</text>
                </g>
            </g>

            <!-- Peak highlight column -->
            <rect
                v-if="peakBar"
                :x="peakBar.x - 5"
                :y="topPad - 16"
                :width="barWidth + 10"
                :height="plotHeight + 16"
                fill="url(#ns-trend-peak-bg)"
                rx="6"
            />

            <!-- Hover crosshair -->
            <line
                v-if="hovered"
                :x1="hovered.x + barWidth / 2"
                :x2="hovered.x + barWidth / 2"
                :y1="topPad - 4"
                :y2="height"
                stroke="var(--p3-cyan, #38bdf8)"
                stroke-width="1.25"
                stroke-dasharray="3 3"
                opacity="0.72"
                pointer-events="none"
            />

            <!-- Bars -->
            <g
                v-for="b in bars"
                :key="`${data.length}-${b.key}`"
                class="ns-bar-group"
                :class="{
                    'is-hovered': hovered?.key === b.key,
                    'is-active': activeKey && b.key === activeKey,
                    'is-peak': b.isPeak
                }"
                tabindex="0"
                role="button"
                :aria-label="getBarLabel(b)"
                @mouseenter="handleHover(b)"
                @mouseleave="handleLeave"
                @focus="handleHover(b)"
                @blur="handleLeave"
                @click="handleClick(b)"
                @keydown.enter.prevent="handleClick(b)"
                @keydown.space.prevent="handleClick(b)"
            >
                <!-- Active selection outline -->
                <rect
                    v-if="activeKey && b.key === activeKey"
                    :x="b.x - 5"
                    :y="topPad - 16"
                    :width="barWidth + 10"
                    :height="plotHeight + 16"
                    fill="color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent)"
                    stroke="var(--p3-cyan, var(--accent))"
                    stroke-width="1.5"
                    rx="6"
                />

                <!-- Stacked bar segments (bottom: Perikanan, middle: Perdata, top: Pidana) -->
                <g class="ns-bar-stack" :style="{ '--bar-idx': Math.min(b.index, 12) }">
                    <rect
                        v-if="b.pidH > 0"
                        :x="b.x"
                        :y="b.y"
                        :width="barWidth"
                        :height="b.pidH"
                        rx="2"
                        fill="#dc2626"
                        :fill-opacity="0.78 + (b.intensity * 0.22)"
                        class="ns-bar-rect"
                    />
                    <rect
                        v-if="b.perH > 0"
                        :x="b.x"
                        :y="b.y + b.pidH"
                        :width="barWidth"
                        :height="b.perH"
                        rx="2"
                        fill="#2563eb"
                        :fill-opacity="0.78 + (b.intensity * 0.22)"
                        class="ns-bar-rect"
                    />
                    <rect
                        v-if="b.perikH > 0"
                        :x="b.x"
                        :y="b.y + b.pidH + b.perH"
                        :width="barWidth"
                        :height="b.perikH"
                        rx="2"
                        fill="#0891b2"
                        :fill-opacity="0.78 + (b.intensity * 0.22)"
                        class="ns-bar-rect"
                    />
                    <!-- Hit area for 0-value bars -->
                    <rect
                        :x="b.x - 4"
                        :y="topPad"
                        :width="barWidth + 8"
                        :height="plotHeight"
                        fill="transparent"
                    />
                </g>

                <!-- Direct numeric value above every bar -->
                <text
                    v-if="b.total > 0 || bars.length <= 6"
                    :x="b.x + barWidth / 2"
                    :y="Math.max(12, b.y - 6)"
                    text-anchor="middle"
                    class="ns-bar-value"
                    :class="{
                        'is-zero': b.total === 0,
                        'is-peak': b.isPeak,
                        'is-active': activeKey && b.key === activeKey
                    }"
                >{{ b.total }}</text>

                <!-- X-axis primary label -->
                <text
                    :x="b.x + barWidth / 2"
                    :y="height + 16"
                    text-anchor="middle"
                    class="ns-bar-label"
                    :class="{
                        'is-focus': hovered?.key === b.key || b.isPeak || (activeKey && b.key === activeKey)
                    }"
                >{{ b.label }}</text>

                <!-- Optional X-axis secondary sublabel (e.g. Jan–Mar) -->
                <text
                    v-if="b.sublabel"
                    :x="b.x + barWidth / 2"
                    :y="height + 30"
                    text-anchor="middle"
                    class="ns-bar-sublabel"
                >{{ b.sublabel }}</text>
            </g>

            <!-- Soft trend line connecting bar tops -->
            <polyline
                v-if="bars.length > 1"
                :points="bars.map(b => `${b.x + barWidth / 2},${b.y}`).join(' ')"
                fill="none"
                stroke="var(--p3-cyan, var(--accent))"
                stroke-width="1.4"
                stroke-opacity="0.34"
                stroke-dasharray="4 3"
                pointer-events="none"
            />
        </svg>

        <!-- Clamped Hover Tooltip -->
        <Teleport to="body">
            <Transition name="ns-tooltip">
                <div v-if="hovered" class="ns-chart-tooltip" :style="tooltipStyle">
                    <div class="ns-tooltip-header">
                        <span>{{ hovered.fullLabel }}</span>
                        <span v-if="hovered.sublabel" class="ns-tooltip-range">{{ hovered.sublabel }}</span>
                    </div>
                    <div class="ns-tooltip-row">
                        <span class="ns-tooltip-dot is-pidana" />
                        <span>Pidana</span>
                        <strong>{{ hovered.pidana.toLocaleString('id-ID') }}</strong>
                    </div>
                    <div class="ns-tooltip-row">
                        <span class="ns-tooltip-dot is-perdata" />
                        <span>Perdata</span>
                        <strong>{{ hovered.perdata.toLocaleString('id-ID') }}</strong>
                    </div>
                    <div class="ns-tooltip-row">
                        <span class="ns-tooltip-dot is-perikanan" />
                        <span>Perikanan</span>
                        <strong>{{ hovered.perikanan.toLocaleString('id-ID') }}</strong>
                    </div>
                    <div class="ns-tooltip-total">
                        <span>Total <strong>{{ hovered.total.toLocaleString('id-ID') }}</strong></span>
                        <span v-if="hovered.sharePct > 0">{{ hovered.sharePct }}%</span>
                    </div>
                    <div class="ns-tooltip-hint">Klik untuk filter tabel</div>
                </div>
            </Transition>
        </Teleport>
    </div>
</template>

<style scoped>
.ns-trend-chart {
    position: relative;
    display: inline-block;
}

.ns-bar-group {
    cursor: pointer;
    outline: none;
}

.ns-bar-group:focus-visible .ns-bar-label {
    fill: var(--p3-text-accent, var(--accent));
    font-weight: 700;
}

.ns-bar-stack {
    transform-box: fill-box;
    transform-origin: center bottom;
    animation: ns-chart-rise 280ms cubic-bezier(0.16, 1, 0.3, 1) both;
    animation-delay: calc(var(--bar-idx, 0) * 20ms);
}

@keyframes ns-chart-rise {
    from {
        transform: scaleY(0);
        opacity: 0.4;
    }
    to {
        transform: scaleY(1);
        opacity: 1;
    }
}

.ns-bar-rect {
    transition: filter 160ms ease, fill-opacity 160ms ease;
}

.ns-bar-group:hover .ns-bar-rect,
.ns-bar-group.is-hovered .ns-bar-rect {
    filter: brightness(1.12);
    fill-opacity: 1;
}

.ns-bar-value {
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 700;
    fill: var(--text);
    pointer-events: none;
}

.ns-bar-value.is-zero {
    fill: var(--text-3);
    font-weight: 500;
    opacity: 0.6;
}

.ns-bar-value.is-peak,
.ns-bar-value.is-active {
    fill: var(--p3-text-accent, var(--accent));
    font-weight: 800;
}

.ns-bar-label {
    font-size: 10.5px;
    font-weight: 600;
    fill: var(--text-2);
    pointer-events: none;
}

.ns-bar-label.is-focus {
    fill: var(--text);
    font-weight: 700;
}

.ns-bar-sublabel {
    font-size: 9.5px;
    font-weight: 500;
    fill: var(--text-3);
    pointer-events: none;
}

.ns-chart-tooltip {
    position: fixed;
    background: var(--bg-2, #ffffff);
    color: var(--text, #0f172a);
    border: 1px solid var(--border);
    border-top: 2px solid var(--p3-cyan, var(--accent));
    border-radius: 10px;
    padding: 9px 11px;
    min-width: 158px;
    box-shadow: 0 12px 32px rgba(2, 12, 32, 0.24);
    pointer-events: none;
    z-index: 1200;
}

[data-mode="dark"] .ns-chart-tooltip {
    background: var(--bg-2, #0e192d);
    color: var(--text, #e2e8f0);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.56);
}

.ns-tooltip-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--text);
    margin-bottom: 6px;
    padding-bottom: 5px;
    border-bottom: 1px solid var(--border-soft, var(--border));
}

.ns-tooltip-range {
    font-size: 0.66rem;
    font-weight: 600;
    color: var(--text-3);
}

.ns-tooltip-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.72rem;
    color: var(--text-2);
    line-height: 1.5;
}

.ns-tooltip-row strong {
    margin-left: auto;
    font-family: var(--font-mono);
    color: var(--text);
    font-variant-numeric: tabular-nums;
}

.ns-tooltip-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
}

.ns-tooltip-dot.is-pidana { background: #dc2626; }
.ns-tooltip-dot.is-perdata { background: #2563eb; }
.ns-tooltip-dot.is-perikanan { background: #0891b2; }

.ns-tooltip-total {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 6px;
    padding-top: 5px;
    border-top: 1px solid var(--border-soft, var(--border));
    font-size: 0.7rem;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
}

.ns-tooltip-total strong {
    font-family: var(--font-mono);
    color: var(--p3-text-accent, var(--accent));
}

.ns-tooltip-hint {
    margin-top: 4px;
    font-size: 0.63rem;
    color: var(--text-3);
}

.ns-tooltip-enter-active,
.ns-tooltip-leave-active {
    transition: opacity 150ms ease;
}

.ns-tooltip-enter-from,
.ns-tooltip-leave-to {
    opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
    .ns-bar-stack,
    .ns-bar-rect,
    .ns-tooltip-enter-active,
    .ns-tooltip-leave-active {
        animation: none !important;
        transition: none !important;
    }
}
</style>
