<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useUiPrefs } from '../../composables/useUiPrefs'
import { splitPersenParts } from '../../lib/anggaranFormat'

const props = defineProps({
    persen: { type: Number, default: 0 },
    prevPersen: { type: Number, default: 0 },
    targetPersen: { type: Number, default: null },
    deltaText: { type: String, default: '' },
    enterDelay: { type: Number, default: 0 },
    size: { type: String, default: 'md' }, // lg | md | sm
    tone: { type: String, default: 'cobalt' }, // cobalt | cyan | emerald | warn | danger
    subtitle: { type: String, default: 'Terealisasi' },
    hoverHint: { type: String, default: 'Buka Rincian →' },
    ariaLabel: { type: String, default: 'Lihat rincian realisasi anggaran' },
    interactive: { type: Boolean, default: true }
})

const emit = defineEmits(['inspect'])

const gradientId = useId()
const { motionEnabled } = useUiPrefs()

const CX = 90
const CY = 90
const R = 68
const CIRC = 2 * Math.PI * R

const targetValue = computed(() => Math.max(0, Number(props.persen || 0)))
const targetPrevValue = computed(() => Math.max(0, Math.min(100, Number(props.prevPersen || 0))))
const displayValue = ref(targetValue.value)
const displayPrev = ref(targetPrevValue.value)
const isUpdating = ref(false)
const isRolling = ref(false)
let rafId = null
let prevRafId = null
let delayTimer = null
let pulseTimer = null
let rollTimer = null

function prefersReducedMotion() {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function stopAnim() {
    if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId)
        rafId = null
    }
}

function stopPrevAnim() {
    if (prevRafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(prevRafId)
        prevRafId = null
    }
}

function animateTo(nextVal, fromVal, duration = 480) {
    stopAnim()
    if (!motionEnabled.value || prefersReducedMotion() || typeof window === 'undefined' || Math.abs(nextVal - fromVal) < 0.01) {
        displayValue.value = nextVal
        return
    }
    const start = performance.now()
    const step = now => {
        const t = Math.min(1, (now - start) / duration)
        const eased = 1 - Math.pow(1 - t, 3.2)
        displayValue.value = fromVal + (nextVal - fromVal) * eased
        if (t < 1) {
            rafId = window.requestAnimationFrame(step)
        } else {
            displayValue.value = nextVal
            rafId = null
        }
    }
    rafId = window.requestAnimationFrame(step)
}

function animatePrevTo(nextPrev, fromPrev, duration = 360) {
    stopPrevAnim()
    if (!motionEnabled.value || prefersReducedMotion() || typeof window === 'undefined' || Math.abs(nextPrev - fromPrev) < 0.01) {
        displayPrev.value = nextPrev
        return
    }
    const start = performance.now()
    const step = now => {
        const t = Math.min(1, (now - start) / duration)
        const eased = 1 - Math.pow(1 - t, 3.2)
        displayPrev.value = fromPrev + (nextPrev - fromPrev) * eased
        if (t < 1) {
            prevRafId = window.requestAnimationFrame(step)
        } else {
            displayPrev.value = nextPrev
            prevRafId = null
        }
    }
    prevRafId = window.requestAnimationFrame(step)
}

onMounted(() => {
    if (motionEnabled.value && !prefersReducedMotion() && typeof window !== 'undefined') {
        const delay = Math.max(0, Number(props.enterDelay || 0))
        if (targetValue.value > 0 || targetPrevValue.value > 0) {
            displayValue.value = 0
            displayPrev.value = 0
            delayTimer = window.setTimeout(() => {
                if (targetPrevValue.value > 0) animatePrevTo(targetPrevValue.value, 0, 320)
                animateTo(targetValue.value, 0, 480)
            }, delay)
        }
    }
})

watch(targetPrevValue, nextPrev => {
    animatePrevTo(nextPrev, Number(displayPrev.value || 0), 340)
})

watch(targetValue, (nextVal, prevVal) => {
    if (delayTimer) {
        window.clearTimeout(delayTimer)
        delayTimer = null
    }
    animateTo(nextVal, Number(displayValue.value || 0), 480)
    if (prevVal !== undefined && Math.abs(nextVal - prevVal) > 0.01 && motionEnabled.value && !prefersReducedMotion() && typeof window !== 'undefined') {
        isUpdating.value = false
        isRolling.value = false
        window.clearTimeout(pulseTimer)
        window.clearTimeout(rollTimer)
        window.requestAnimationFrame(() => {
            isUpdating.value = true
            isRolling.value = true
            pulseTimer = window.setTimeout(() => { isUpdating.value = false }, 560)
            rollTimer = window.setTimeout(() => { isRolling.value = false }, 280)
        })
    }
})

onBeforeUnmount(() => {
    stopAnim()
    stopPrevAnim()
    if (typeof window !== 'undefined') {
        window.clearTimeout(delayTimer)
        window.clearTimeout(pulseTimer)
        window.clearTimeout(rollTimer)
    }
})

const clampedDisplay = computed(() => Math.max(0, Math.min(100, Number(displayValue.value || 0))))
const clampedPrev = computed(() => Math.max(0, Math.min(100, Number(displayPrev.value || 0))))
const dashOffset = computed(() => CIRC * (1 - clampedDisplay.value / 100))
const prevDashOffset = computed(() => CIRC * (1 - clampedPrev.value / 100))
const hasMonthlyGainSlice = computed(() => props.size !== 'sm' && clampedPrev.value > 0 && clampedDisplay.value > clampedPrev.value + 0.35)
const gainArcLength = computed(() => Math.max(0, CIRC * ((clampedDisplay.value - clampedPrev.value) / 100)))
const gainArcStartDeg = computed(() => -90 + (clampedPrev.value / 100) * 360)
const gaugeTitleHint = computed(() => {
    const parts = [`Realisasi ${props.persen.toFixed(2).replace('.', ',')}%`]
    if (props.targetPersen !== null && Number.isFinite(Number(props.targetPersen))) {
        parts.push(`Penanda intan kuning = target linier ${String(props.targetPersen).replace('.', ',')}%`)
    }
    if (props.deltaText) parts.push(`Pertumbuhan: ${props.deltaText}`)
    return parts.join(' · ')
})

const parts = computed(() => splitPersenParts(displayValue.value))

const strokeWidth = computed(() => (props.size === 'lg' ? 12 : props.size === 'sm' ? 10 : 11))
const sizePx = computed(() => (props.size === 'lg' ? 208 : props.size === 'sm' ? 46 : 146))

const palette = computed(() => {
    const map = {
        cobalt: { start: '#0ea5e9', end: '#1d4ed8', tip: '#38bdf8', sheen: 'rgba(14, 165, 233, 0.14)' },
        cyan: { start: '#06b6d4', end: '#0284c7', tip: '#22d3ee', sheen: 'rgba(6, 182, 212, 0.14)' },
        emerald: { start: '#10b981', end: '#047857', tip: '#34d399', sheen: 'rgba(16, 185, 129, 0.14)' },
        warn: { start: '#f59e0b', end: '#d97706', tip: '#fbbf24', sheen: 'rgba(245, 158, 11, 0.14)' },
        danger: { start: '#ef4444', end: '#be123c', tip: '#f87171', sheen: 'rgba(239, 68, 68, 0.15)' }
    }
    return map[props.tone] || map.cobalt
})

// 12 radial ticks representing 12 months in the fiscal year
const dialTicks = computed(() => {
    const ticks = []
    for (let i = 0; i < 12; i++) {
        const angle = ((i * 30) - 90) * (Math.PI / 180)
        const isQuarter = i % 3 === 0
        const inner = isQuarter ? 81 : 82.6
        const outer = isQuarter ? 87.5 : 85.8
        ticks.push({
            key: i,
            isQuarter,
            x1: CX + Math.cos(angle) * inner,
            y1: CY + Math.sin(angle) * inner,
            x2: CX + Math.cos(angle) * outer,
            y2: CY + Math.sin(angle) * outer
        })
    }
    return ticks
})

// Glowing tip dot TRAVELS with displayValue in sync with the animated arc
const tipPoint = computed(() => {
    if (clampedDisplay.value <= 0.6 || clampedDisplay.value >= 99.4) return null
    const angle = ((clampedDisplay.value / 100) * 360 - 90) * (Math.PI / 180)
    return {
        x: CX + Math.cos(angle) * R,
        y: CY + Math.sin(angle) * R
    }
})

// Fixed top diamond marker rotated around (90, 90) via smooth CSS transform (#16)
const targetAngleDeg = computed(() => {
    const t = Number(props.targetPersen)
    if (!Number.isFinite(t) || t <= 0 || t >= 100) return null
    return (t / 100) * 360
})

const topDiamondPoints = '90,20 85.4,15 90,10 94.6,15'

function onClick() {
    if (props.interactive) emit('inspect')
}
</script>

<template>
    <component
        :is="interactive ? 'button' : 'div'"
        :type="interactive ? 'button' : undefined"
        class="ag-ring-btn"
        :class="[`is-${size}`, `tone-${tone}`, { 'is-static': !interactive, 'is-updating': isUpdating, 'is-over-pagu': Number(persen || 0) > 100 }]"
        :aria-label="interactive ? ariaLabel : undefined"
        :title="size !== 'sm' ? gaugeTitleHint : undefined"
        @click="onClick"
    >
        <span class="ag-ring-aura" aria-hidden="true" />
        <svg
            :width="sizePx"
            :height="sizePx"
            viewBox="0 0 180 180"
            class="ag-ring-svg"
            aria-hidden="true"
        >
            <defs>
                <linearGradient :id="`ag-grad-${gradientId}`" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" class="ag-grad-stop" :stop-color="palette.start" />
                    <stop offset="100%" class="ag-grad-stop" :stop-color="palette.end" />
                </linearGradient>
                <radialGradient :id="`ag-sheen-${gradientId}`" cx="50%" cy="42%" r="54%">
                    <stop offset="0%" :stop-color="palette.sheen" />
                    <stop offset="100%" stop-color="transparent" />
                </radialGradient>
                <filter :id="`ag-glow-${gradientId}`" x="-60%" y="-60%" width="220%" height="220%">
                    <feGaussianBlur stdDeviation="2.8" result="blur" />
                    <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                    </feMerge>
                </filter>
            </defs>

            <!-- Soft optical inner sheen behind readout -->
            <circle
                v-if="size !== 'sm'"
                :cx="CX"
                :cy="CY"
                r="54"
                :fill="`url(#ag-sheen-${gradientId})`"
                class="ag-ring-inner-sheen"
            />

            <!-- Delicate hairline inner instrument ring -->
            <circle
                v-if="size !== 'sm'"
                :cx="CX"
                :cy="CY"
                r="54"
                fill="none"
                stroke-width="1"
                class="ag-ring-inner-guide"
            />

            <!-- 12-month radial dial ticks -->
            <g v-if="size !== 'sm'" class="ag-ring-dial">
                <line
                    v-for="tick in dialTicks"
                    :key="tick.key"
                    :x1="tick.x1"
                    :y1="tick.y1"
                    :x2="tick.x2"
                    :y2="tick.y2"
                    :stroke-width="tick.isQuarter ? 2 : 1.15"
                    :class="tick.isQuarter ? 'ag-tick-quarter' : 'ag-tick-month'"
                    stroke-linecap="round"
                />
            </g>

            <!-- Track ring -->
            <circle
                :cx="CX"
                :cy="CY"
                :r="R"
                fill="none"
                class="ag-ring-track"
                :stroke-width="strokeWidth"
            />

            <!-- Previous month ghost underlay arc (animated smoothly #14) -->
            <circle
                v-if="clampedPrev > 0 && size !== 'sm'"
                :cx="CX"
                :cy="CY"
                :r="R"
                fill="none"
                class="ag-ring-prev"
                :stroke-width="strokeWidth"
                stroke-linecap="round"
                :stroke-dasharray="CIRC"
                :stroke-dashoffset="prevDashOffset"
                :transform="`rotate(-90 ${CX} ${CY})`"
            />

            <!-- Dual-layer luminous halo behind active arc (#11) -->
            <circle
                v-if="clampedDisplay > 0.5 && size !== 'sm'"
                :cx="CX"
                :cy="CY"
                :r="R"
                fill="none"
                class="ag-ring-glow-arc"
                :stroke="`url(#ag-grad-${gradientId})`"
                :stroke-width="strokeWidth + 2"
                stroke-linecap="round"
                :stroke-dasharray="CIRC"
                :stroke-dashoffset="dashOffset"
                :filter="`url(#ag-glow-${gradientId})`"
                :transform="`rotate(-90 ${CX} ${CY})`"
            />

            <!-- Active gradient realization arc (1:1 synced to RAF displayValue #11) -->
            <circle
                :cx="CX"
                :cy="CY"
                :r="R"
                fill="none"
                class="ag-ring-arc"
                :stroke="`url(#ag-grad-${gradientId})`"
                :stroke-width="strokeWidth"
                stroke-linecap="round"
                :stroke-dasharray="CIRC"
                :stroke-dashoffset="dashOffset"
                :transform="`rotate(-90 ${CX} ${CY})`"
            />

            <!-- Luminous monthly gain highlight slice showing movement since previous month -->
            <circle
                v-if="hasMonthlyGainSlice"
                :cx="CX"
                :cy="CY"
                :r="R"
                fill="none"
                class="ag-ring-gain-slice"
                :stroke="palette.tip"
                :stroke-width="Math.max(3, strokeWidth - 5)"
                stroke-linecap="round"
                :stroke-dasharray="`${gainArcLength} ${CIRC}`"
                :transform="`rotate(${gainArcStartDeg.toFixed(2)} ${CX} ${CY})`"
            />

            <!-- Glowing arc tip dot travelling with active edge + slow breathing in Dark Mode (#15) -->
            <circle
                v-if="tipPoint && size !== 'sm'"
                :cx="tipPoint.x"
                :cy="tipPoint.y"
                :r="size === 'lg' ? 4.4 : 3.7"
                :fill="palette.tip"
                :filter="`url(#ag-glow-${gradientId})`"
                class="ag-ring-tip"
            />

            <!-- Smoothly rotating amber-gold diamond pointer notch for linear target (#16) -->
            <g
                v-if="targetAngleDeg !== null && size !== 'sm'"
                class="ag-ring-target-group"
                :style="{ transform: `rotate(${targetAngleDeg.toFixed(2)}deg)` }"
            >
                <polygon
                    :points="topDiamondPoints"
                    class="ag-ring-target-diamond"
                >
                    <title>Target linier: {{ String(targetPersen).replace('.', ',') }}%</title>
                </polygon>
            </g>
        </svg>

        <span v-if="size !== 'sm'" class="ag-ring-center">
            <span class="ag-ring-value">
                <span class="ag-ring-whole">{{ parts.whole }}</span>
                <span class="ag-ring-frac" :class="{ 'is-rolling': isRolling }">{{ parts.frac }}</span>
            </span>
            <Transition name="ag-fade-soft" mode="out-in">
                <span v-if="subtitle" :key="subtitle" class="ag-ring-sub">{{ subtitle }}</span>
            </Transition>
            <span v-if="size === 'lg' && deltaText" class="ag-ring-delta">{{ deltaText }}</span>
        </span>
        <span v-else class="ag-ring-center">
            <span class="ag-ring-sm-pct">{{ Math.round(displayValue) }}%</span>
        </span>
    </component>
</template>
