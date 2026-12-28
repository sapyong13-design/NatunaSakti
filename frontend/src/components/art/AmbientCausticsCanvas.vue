<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

const tabHidden = ref(typeof document !== 'undefined' ? Boolean(document.hidden) : false)

function onVisibilityChange() {
    tabHidden.value = Boolean(document.hidden)
}

onMounted(() => {
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange)
    }
})

onBeforeUnmount(() => {
    if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
    }
})
</script>

<template>
    <div class="ns-caustic-canvas" :class="{ 'is-tab-hidden': tabHidden }" aria-hidden="true">
        <div class="ns-caustic-slash" />
        <svg class="ns-caustic-ribbons" viewBox="0 0 1440 420" preserveAspectRatio="xMidYMin slice">
            <defs>
                <linearGradient id="nsCausticWaveA" x1="0%" y1="0%" x2="100%" y2="25%">
                    <stop offset="0%" stop-color="var(--p3-cyan, #38bdf8)" stop-opacity="0" />
                    <stop offset="45%" stop-color="var(--p3-cyan, #38bdf8)" stop-opacity="0.14" />
                    <stop offset="78%" stop-color="var(--p3-cobalt, #1d4ed8)" stop-opacity="0.09" />
                    <stop offset="100%" stop-color="var(--p3-cyan, #38bdf8)" stop-opacity="0" />
                </linearGradient>
                <linearGradient id="nsCausticWaveB" x1="100%" y1="0%" x2="0%" y2="60%">
                    <stop offset="0%" stop-color="var(--p3-cyan, #38bdf8)" stop-opacity="0" />
                    <stop offset="52%" stop-color="var(--p3-cyan, #38bdf8)" stop-opacity="0.10" />
                    <stop offset="100%" stop-color="var(--p3-cobalt, #1d4ed8)" stop-opacity="0" />
                </linearGradient>
            </defs>
            <path
                class="ns-caustic-wave-a"
                d="M -120 96 C 210 24, 520 176, 860 88 C 1130 18, 1320 92, 1560 44 L 1560 0 L -120 0 Z"
                fill="url(#nsCausticWaveA)"
            />
            <path
                class="ns-caustic-wave-b"
                d="M -80 148 C 280 218, 610 56, 980 142 C 1220 198, 1380 112, 1540 132 L 1540 0 L -80 0 Z"
                fill="url(#nsCausticWaveB)"
            />
        </svg>
    </div>
</template>

<style scoped>
.ns-caustic-canvas {
    position: absolute;
    inset: 0;
    z-index: 0;
    pointer-events: none;
    overflow: hidden;
}

.ns-caustic-slash {
    position: absolute;
    top: -18%;
    right: 8%;
    width: 460px;
    height: 136%;
    background: linear-gradient(
        155deg,
        color-mix(in srgb, var(--p3-cyan, #38bdf8) 8%, transparent) 0%,
        color-mix(in srgb, var(--p3-cobalt, #1d4ed8) 5%, transparent) 45%,
        transparent 74%
    );
    clip-path: polygon(28% 0, 68% 0, 42% 100%, 2% 100%);
}

.ns-caustic-ribbons {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 360px;
    opacity: 0.72;
}

[data-mode="light"] .ns-caustic-ribbons {
    opacity: 0.56;
}
</style>
