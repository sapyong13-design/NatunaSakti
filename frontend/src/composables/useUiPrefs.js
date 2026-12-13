import { computed, ref, watch } from 'vue'

const TEXT_SCALE_KEY = 'ns-text-scale'
const MOTION_KEY = 'sicepu_motion_enabled'

const SCALE_MAP = {
    normal: { factor: 1, label: 'Teks: Normal', title: 'Ukuran teks Normal (100%)' },
    comfort: { factor: 1.06, label: 'Teks: Besar', title: 'Ukuran teks Besar (106%)' }
}
const SCALE_ORDER = ['normal', 'comfort']

function readInitialScale() {
    if (typeof window === 'undefined') return 'normal'
    const saved = window.localStorage?.getItem(TEXT_SCALE_KEY)
    if (saved === 'large') {
        window.localStorage?.setItem(TEXT_SCALE_KEY, 'comfort')
        return 'comfort'
    }
    return SCALE_ORDER.includes(saved) ? saved : 'normal'
}

function readInitialMotion() {
    if (typeof window === 'undefined') return true
    const saved = window.localStorage?.getItem(MOTION_KEY)
    if (saved === '0' || saved === 'false') return false
    if (saved === '1' || saved === 'true') return true
    return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

const textScale = ref(readInitialScale())
const motionEnabled = ref(readInitialMotion())

function applyScale(scaleKey) {
    if (typeof document === 'undefined') return
    const meta = SCALE_MAP[scaleKey] || SCALE_MAP.normal
    document.documentElement.style.setProperty('--ns-font-scale', String(meta.factor))
}

function applyMotion(enabled) {
    if (typeof document === 'undefined') return
    document.documentElement.classList.toggle('ns-reduced-motion', !enabled)
    document.documentElement.dataset.motion = enabled ? 'full' : 'reduced'
}

watch(
    textScale,
    val => {
        applyScale(val)
        if (typeof window !== 'undefined') {
            window.localStorage?.setItem(TEXT_SCALE_KEY, val)
        }
    },
    { immediate: true }
)

watch(
    motionEnabled,
    val => {
        applyMotion(val)
        if (typeof window !== 'undefined') {
            window.localStorage?.setItem(MOTION_KEY, val ? '1' : '0')
        }
    },
    { immediate: true }
)

export function useUiPrefs() {
    const scaleMeta = computed(() => SCALE_MAP[textScale.value] || SCALE_MAP.normal)

    function cycleTextScale() {
        const idx = SCALE_ORDER.indexOf(textScale.value)
        textScale.value = SCALE_ORDER[(idx + 1) % SCALE_ORDER.length]
    }

    function stepUp() {
        textScale.value = 'comfort'
    }

    function stepDown() {
        textScale.value = 'normal'
    }

    function resetScale() {
        textScale.value = 'normal'
    }

    function setTextScale(val) {
        textScale.value = SCALE_ORDER.includes(val) ? val : 'normal'
    }

    function toggleMotion() {
        motionEnabled.value = !motionEnabled.value
    }

    return {
        textScale,
        scaleMeta,
        motionEnabled,
        cycleTextScale,
        setTextScale,
        stepUp,
        stepDown,
        resetScale,
        toggleMotion
    }
}
