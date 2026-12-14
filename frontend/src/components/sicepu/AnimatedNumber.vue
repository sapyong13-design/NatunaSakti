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
let rafId = null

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
})

watch(numericTarget, nextVal => {
    animateTo(nextVal, Number(displayedValue.value) || 0)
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
})
</script>

<template>
    <span class="sc-anim-num">{{ formattedValue }}{{ suffix }}</span>
</template>
