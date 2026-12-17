<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useUiPrefs } from '../../composables/useUiPrefs'

const props = defineProps({
    value: { type: Number, default: 0 },
    duration: { type: Number, default: 320 },
    suffix: { type: String, default: '' },
    decimals: { type: Number, default: 0 },
    decimalComma: { type: Boolean, default: false },
    formatThousands: { type: Boolean, default: false }
})

const injectedMotion = inject('sicepuMotionEnabled', null)
const { motionEnabled: globalMotion } = useUiPrefs()
const motionActive = computed(() => {
    if (injectedMotion && injectedMotion.value === false) return false
    return Boolean(globalMotion.value)
})

const numericTarget = computed(() => {
    const num = Number(props.value)
    return Number.isFinite(num) ? num : 0
})

const displayedValue = ref(numericTarget.value)
const deltaTone = ref('')
const liveChanged = ref(false)
let rafId = null
let deltaTimer = null
let liveTimer = null
let initTimer = null
let initialized = false

function prefersReducedMotion() {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function stopAnimation() {
    if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId)
        rafId = null
    }
}

function triggerDeltaPulse(nextVal, prevVal) {
    if (typeof window === 'undefined' || !motionActive.value || prefersReducedMotion()) return
    if (prevVal === undefined || nextVal === prevVal) return
    deltaTone.value = nextVal > prevVal ? 'up' : 'down'
    window.clearTimeout(deltaTimer)
    deltaTimer = window.setTimeout(() => {
        deltaTone.value = ''
    }, 460)
    if (initialized) {
        liveChanged.value = false
        window.clearTimeout(liveTimer)
        window.requestAnimationFrame?.(() => {
            liveChanged.value = true
            liveTimer = window.setTimeout(() => {
                liveChanged.value = false
            }, 650)
        })
    }
}

function animateTo(nextVal, fromVal) {
    stopAnimation()
    if (!motionActive.value || prefersReducedMotion() || fromVal === nextVal || typeof window === 'undefined') {
        displayedValue.value = nextVal
        return
    }

    const duration = Math.max(80, props.duration)
    const startTime = performance.now()
    const step = now => {
        const elapsed = now - startTime
        const progress = Math.min(1, elapsed / duration)
        const eased = 1 - Math.pow(1 - progress, 3)
        displayedValue.value = fromVal + (nextVal - fromVal) * eased
        if (progress < 1) {
            rafId = window.requestAnimationFrame(step)
        } else {
            displayedValue.value = nextVal
            rafId = null
        }
    }
    rafId = window.requestAnimationFrame(step)
}

onMounted(() => {
    if (numericTarget.value !== 0 && motionActive.value && !prefersReducedMotion()) {
        displayedValue.value = 0
        animateTo(numericTarget.value, 0)
    }
    if (typeof window !== 'undefined') {
        initTimer = window.setTimeout(() => {
            initialized = true
        }, 900)
    }
})

watch(numericTarget, (nextVal, prevVal) => {
    animateTo(nextVal, Number(displayedValue.value) || 0)
    triggerDeltaPulse(nextVal, prevVal)
})

const formattedValue = computed(() => {
    const val = Number(displayedValue.value) || 0
    if (props.decimals > 0) {
        const fixed = val.toFixed(props.decimals)
        return props.decimalComma ? fixed.replace('.', ',') : fixed
    }
    const rounded = Math.round(val)
    return props.formatThousands ? rounded.toLocaleString('id-ID') : String(rounded)
})

onBeforeUnmount(() => {
    stopAnimation()
    if (typeof window !== 'undefined') {
        window.clearTimeout(deltaTimer)
        window.clearTimeout(liveTimer)
        window.clearTimeout(initTimer)
    }
})
</script>

<template>
    <span
        class="sc-anim-num"
        :class="{ 'is-delta-up': deltaTone === 'up', 'is-delta-down': deltaTone === 'down', 'is-live-changed': liveChanged }"
    >{{ formattedValue }}{{ suffix }}</span>
</template>

<style scoped>
.sc-anim-num {
    display: inline-block;
    font-variant-numeric: tabular-nums;
}

.sc-anim-num.is-delta-up,
.sc-anim-num.is-delta-down {
    animation: ns-num-delta-pulse 440ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

@keyframes ns-num-delta-pulse {
    0% { transform: scale(1); }
    35% {
        transform: scale(1.06);
        filter: brightness(1.22);
        text-shadow: 0 0 12px color-mix(in srgb, currentColor 42%, transparent);
    }
    100% {
        transform: scale(1);
        filter: none;
        text-shadow: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .sc-anim-num.is-delta-up,
    .sc-anim-num.is-delta-down {
        animation: none;
    }
}

:global(html.ns-reduced-motion) .sc-anim-num.is-delta-up,
:global(html.ns-reduced-motion) .sc-anim-num.is-delta-down {
    animation: none;
}
</style>
