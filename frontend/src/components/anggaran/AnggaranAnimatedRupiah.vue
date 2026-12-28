<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useUiPrefs } from '../../composables/useUiPrefs'
import { formatRupiah, splitCompactRupiah } from '../../lib/anggaranFormat'

const props = defineProps({
    value: { type: Number, default: 0 },
    compact: { type: Boolean, default: true },
    duration: { type: Number, default: 440 }
})

const { motionEnabled } = useUiPrefs()
const targetValue = computed(() => {
    const n = Number(props.value || 0)
    return Number.isFinite(n) ? n : 0
})

const displayed = ref(targetValue.value)
let rafId = null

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

function animateTo(nextVal, fromVal) {
    stopAnim()
    if (!motionEnabled.value || prefersReducedMotion() || typeof window === 'undefined' || Math.abs(nextVal - fromVal) < 1) {
        displayed.value = nextVal
        return
    }
    const start = performance.now()
    const dur = Math.max(120, Number(props.duration || 440))
    const step = now => {
        const t = Math.min(1, (now - start) / dur)
        const eased = 1 - Math.pow(1 - t, 3.2)
        displayed.value = fromVal + (nextVal - fromVal) * eased
        if (t < 1) {
            rafId = window.requestAnimationFrame(step)
        } else {
            displayed.value = nextVal
            rafId = null
        }
    }
    rafId = window.requestAnimationFrame(step)
}

onMounted(() => {
    if (targetValue.value !== 0 && motionEnabled.value && !prefersReducedMotion()) {
        displayed.value = 0
        animateTo(targetValue.value, 0)
    }
})

watch(targetValue, nextVal => {
    animateTo(nextVal, Number(displayed.value || 0))
})

onBeforeUnmount(() => {
    stopAnim()
})

const compactParts = computed(() => splitCompactRupiah(displayed.value))
const fullText = computed(() => formatRupiah(displayed.value))
</script>

<template>
    <span class="ag-anim-rupiah" :aria-label="fullText">
        <template v-if="compact">
            <span class="ag-rupiah-num" aria-hidden="true">{{ compactParts.numPart }}</span>
            <span v-if="compactParts.unitPart" class="ag-rupiah-unit" aria-hidden="true">{{ compactParts.unitPart }}</span>
        </template>
        <template v-else>{{ fullText }}</template>
    </span>
</template>
