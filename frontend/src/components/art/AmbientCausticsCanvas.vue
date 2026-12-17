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

        <span class="ns-caustic-mote m-1" />
        <span class="ns-caustic-mote m-2" />
        <span class="ns-caustic-mote m-3" />
        <span class="ns-caustic-mote m-4" />
        <span class="ns-caustic-mote m-5" />
        <span class="ns-caustic-mote m-6" />
        <span class="ns-caustic-mote m-7" />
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
    transform: translate3d(-2%, 0, 0);
    animation: ns-caustic-drift 15s ease-in-out infinite alternate;
    will-change: transform;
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

.ns-caustic-wave-a {
    transform-origin: center top;
    animation: ns-wave-glide-a 16s ease-in-out infinite alternate;
    will-change: transform;
}

.ns-caustic-wave-b {
    transform-origin: center top;
    animation: ns-wave-glide-b 20s ease-in-out infinite alternate;
    will-change: transform;
}

.ns-caustic-mote {
    position: absolute;
    bottom: -16px;
    width: 4px;
    height: 4px;
    border-radius: 999px;
    background: var(--p3-cyan, #38bdf8);
    box-shadow: 0 0 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 65%, transparent);
    opacity: 0;
    animation: ns-mote-ascend var(--m-dur, 14s) linear infinite;
    animation-delay: var(--m-delay, 0s);
    will-change: transform, opacity;
}

[data-mode="light"] .ns-caustic-mote {
    background: var(--p3-cobalt, #1d4ed8);
    box-shadow: 0 0 6px rgba(29, 78, 216, 0.35);
}

.ns-caustic-mote.m-1 { left: 14%; --m-dur: 13s; --m-delay: -2s; width: 3px; height: 3px; }
.ns-caustic-mote.m-2 { left: 29%; --m-dur: 16s; --m-delay: -6s; width: 5px; height: 5px; }
.ns-caustic-mote.m-3 { left: 46%; --m-dur: 14s; --m-delay: -1s; width: 3px; height: 3px; }
.ns-caustic-mote.m-4 { left: 61%; --m-dur: 18s; --m-delay: -9s; width: 4px; height: 4px; }
.ns-caustic-mote.m-5 { left: 74%; --m-dur: 12s; --m-delay: -4s; width: 3px; height: 3px; }
.ns-caustic-mote.m-6 { left: 86%; --m-dur: 17s; --m-delay: -7s; width: 5px; height: 5px; }
.ns-caustic-mote.m-7 { left: 93%; --m-dur: 15s; --m-delay: -11s; width: 3px; height: 3px; }

.ns-caustic-canvas.is-tab-hidden .ns-caustic-slash,
.ns-caustic-canvas.is-tab-hidden .ns-caustic-wave-a,
.ns-caustic-canvas.is-tab-hidden .ns-caustic-wave-b,
.ns-caustic-canvas.is-tab-hidden .ns-caustic-mote {
    animation-play-state: paused !important;
}

@keyframes ns-wave-glide-a {
    0% { transform: translate3d(-2.5%, 0, 0) scaleY(1); }
    100% { transform: translate3d(2.5%, 8px, 0) scaleY(1.06); }
}

@keyframes ns-wave-glide-b {
    0% { transform: translate3d(2.2%, 4px, 0) scaleY(1.04); }
    100% { transform: translate3d(-2.2%, -4px, 0) scaleY(0.96); }
}

@keyframes ns-mote-ascend {
    0% { transform: translate3d(0, 0, 0) scale(0.75); opacity: 0; }
    15% { opacity: 0.08; }
    75% { opacity: 0.07; }
    100% { transform: translate3d(18px, -78vh, 0) scale(1.1); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
    .ns-caustic-slash,
    .ns-caustic-wave-a,
    .ns-caustic-wave-b,
    .ns-caustic-mote {
        animation: none !important;
    }
    .ns-caustic-mote {
        display: none;
    }
}

:global(html.ns-reduced-motion) .ns-caustic-slash,
:global(html.ns-reduced-motion) .ns-caustic-wave-a,
:global(html.ns-reduced-motion) .ns-caustic-wave-b,
:global(html.ns-reduced-motion) .ns-caustic-mote {
    animation: none !important;
}

:global(html.ns-reduced-motion) .ns-caustic-mote {
    display: none;
}
</style>
