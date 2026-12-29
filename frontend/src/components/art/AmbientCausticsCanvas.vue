<script setup>
import { computed, useId } from 'vue'
import { useRoute } from 'vue-router'

const uid = useId()
const route = useRoute()

const routeTheme = computed(() => {
    const path = String(route.path || '')
    if (path.startsWith('/realisasi-anggaran')) return 'anggaran'
    if (path.startsWith('/si-cepu')) return 'sicepu'
    if (path.startsWith('/monitor-sinkron')) return 'sync'
    if (path.startsWith('/monitoring-eis')) return 'eis'
    return 'default'
})
</script>

<template>
    <div class="ns-caustic-canvas" :data-route-tint="routeTheme" aria-hidden="true">
        <svg class="ns-caustic-ribbons" viewBox="0 0 1440 420" preserveAspectRatio="xMidYMin slice">
            <defs>
                <linearGradient :id="`ns-cw-a-${uid}`" x1="0%" y1="0%" x2="100%" y2="25%">
                    <stop offset="0%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0" />
                    <stop offset="44%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0.14" />
                    <stop offset="76%" stop-color="var(--amb-b, var(--p3-cobalt, #1d4ed8))" stop-opacity="0.09" />
                    <stop offset="100%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0" />
                </linearGradient>
                <linearGradient :id="`ns-cw-b-${uid}`" x1="100%" y1="0%" x2="0%" y2="60%">
                    <stop offset="0%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0" />
                    <stop offset="52%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0.10" />
                    <stop offset="100%" stop-color="var(--amb-b, var(--p3-cobalt, #1d4ed8))" stop-opacity="0" />
                </linearGradient>
                <linearGradient :id="`ns-cb-${uid}`" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0" />
                    <stop offset="32%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0.065" />
                    <stop offset="55%" stop-color="var(--amb-b, var(--p3-cobalt, #1d4ed8))" stop-opacity="0.045" />
                    <stop offset="100%" stop-color="var(--amb-a, var(--p3-cyan, #38bdf8))" stop-opacity="0" />
                </linearGradient>
                <linearGradient :id="`ns-cc-${uid}`" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stop-color="var(--amb-contour, var(--p3-cyan, #38bdf8))" stop-opacity="0" />
                    <stop offset="22%" stop-color="var(--amb-contour, var(--p3-cyan, #38bdf8))" stop-opacity="1" />
                    <stop offset="78%" stop-color="var(--amb-contour, var(--p3-cyan, #38bdf8))" stop-opacity="1" />
                    <stop offset="100%" stop-color="var(--amb-contour, var(--p3-cyan, #38bdf8))" stop-opacity="0" />
                </linearGradient>
            </defs>

            <!-- Soft feathered diagonal light beam replacing hard polygon clip-path -->
            <path
                class="ns-caustic-beam ns-svg-ambient ns-svg-ambient-loop"
                d="M 860 -40 L 1220 -40 L 1010 460 L 620 460 Z"
                :fill="`url(#ns-cb-${uid})`"
            />

            <!-- Dual-layer phase-drifting caustic wave ribbons -->
            <path
                class="ns-caustic-wave-a ns-svg-ambient ns-svg-ambient-loop"
                d="M -160 96 C 180 22, 510 176, 860 88 C 1140 16, 1340 94, 1600 44 L 1600 -24 L -160 -24 Z"
                :fill="`url(#ns-cw-a-${uid})`"
            />
            <path
                class="ns-caustic-wave-b ns-svg-ambient ns-svg-ambient-loop"
                d="M -140 148 C 260 218, 600 56, 980 142 C 1220 198, 1400 112, 1600 132 L 1600 -24 L -140 -24 Z"
                :fill="`url(#ns-cw-b-${uid})`"
            />

            <!-- Delicate Natuna archipelagic maritime contour lines -->
            <g
                class="ns-caustic-contours ns-svg-ambient ns-svg-ambient-loop"
                fill="none"
                :stroke="`url(#ns-cc-${uid})`"
                stroke-width="0.85"
                stroke-linecap="round"
            >
                <path d="M -80 178 C 190 128, 420 216, 720 162 C 1020 108, 1260 184, 1520 138" opacity="0.85" />
                <path d="M -100 206 C 210 162, 460 242, 760 192 C 1060 142, 1280 210, 1540 168" opacity="0.6" stroke-dasharray="6 10" />
                <path d="M -60 236 C 260 194, 520 264, 830 218 C 1110 176, 1310 232, 1520 198" opacity="0.42" />
            </g>
        </svg>
    </div>
</template>

<style scoped>
.ns-caustic-canvas {
    --amb-a: #38bdf8;
    --amb-b: #1d4ed8;
    --amb-contour: rgba(148, 197, 255, 0.085);
    position: absolute;
    inset: 0;
    z-index: 0;
    pointer-events: none;
    overflow: hidden;
    transition: opacity 320ms ease;
}

.ns-caustic-canvas[data-route-tint="anggaran"] {
    --amb-a: #2dd4bf;
    --amb-b: #1d4ed8;
    --amb-contour: rgba(45, 212, 191, 0.085);
}

.ns-caustic-canvas[data-route-tint="sicepu"] {
    --amb-a: #38bdf8;
    --amb-b: #0284c7;
    --amb-contour: rgba(56, 189, 248, 0.09);
}

.ns-caustic-canvas[data-route-tint="sync"] {
    --amb-a: #22d3ee;
    --amb-b: #2563eb;
    --amb-contour: rgba(56, 189, 248, 0.085);
}

.ns-caustic-canvas[data-route-tint="eis"] {
    --amb-a: #60a5fa;
    --amb-b: #1e40af;
    --amb-contour: rgba(96, 165, 250, 0.085);
}

[data-mode="light"] .ns-caustic-canvas {
    --amb-a: #0284c7;
    --amb-b: #1d4ed8;
    --amb-contour: rgba(29, 78, 216, 0.09);
}

[data-mode="light"] .ns-caustic-canvas[data-route-tint="anggaran"] {
    --amb-a: #0d9488;
    --amb-b: #1d4ed8;
    --amb-contour: rgba(13, 148, 136, 0.095);
}

[data-mode="light"] .ns-caustic-canvas[data-route-tint="sicepu"] {
    --amb-a: #0284c7;
    --amb-b: #0369a1;
    --amb-contour: rgba(2, 132, 199, 0.095);
}

[data-mode="light"] .ns-caustic-canvas[data-route-tint="sync"] {
    --amb-a: #0891b2;
    --amb-b: #1d4ed8;
    --amb-contour: rgba(8, 145, 178, 0.09);
}

[data-mode="light"] .ns-caustic-canvas[data-route-tint="eis"] {
    --amb-a: #2563eb;
    --amb-b: #1e40af;
    --amb-contour: rgba(37, 99, 235, 0.09);
}

.ns-caustic-ribbons {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 380px;
    opacity: 0.78;
    transition: opacity 420ms ease;
}

[data-mode="light"] .ns-caustic-ribbons {
    opacity: 0.62;
}

.ns-caustic-wave-a {
    animation: ns-wave-drift-a 26s ease-in-out infinite alternate;
    transform-origin: center top;
}

.ns-caustic-wave-b {
    animation: ns-wave-drift-b 34s ease-in-out infinite alternate-reverse;
    transform-origin: center top;
}

.ns-caustic-beam {
    animation: ns-beam-sway 28s ease-in-out infinite alternate;
    transform-origin: 50% 0%;
}

.ns-caustic-contours {
    animation: ns-contour-drift 42s ease-in-out infinite alternate;
}

@keyframes ns-wave-drift-a {
    from { transform: translate3d(-3.2%, 0, 0); }
    to { transform: translate3d(3.2%, 1.6%, 0); }
}

@keyframes ns-wave-drift-b {
    from { transform: translate3d(2.8%, -1%, 0); }
    to { transform: translate3d(-2.8%, 1.4%, 0); }
}

@keyframes ns-beam-sway {
    from { transform: translate3d(-28px, 0, 0) scaleX(0.96); opacity: 0.76; }
    to { transform: translate3d(36px, 0, 0) scaleX(1.06); opacity: 1; }
}

@keyframes ns-contour-drift {
    from { transform: translate3d(-22px, 0, 0); }
    to { transform: translate3d(22px, 4px, 0); }
}

@media (max-width: 768px) {
    .ns-caustic-wave-a,
    .ns-caustic-wave-b,
    .ns-caustic-beam,
    .ns-caustic-contours {
        animation: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .ns-caustic-wave-a,
    .ns-caustic-wave-b,
    .ns-caustic-beam,
    .ns-caustic-contours {
        animation: none;
    }
}

html.ns-reduced-motion .ns-caustic-wave-a,
html.ns-reduced-motion .ns-caustic-wave-b,
html.ns-reduced-motion .ns-caustic-beam,
html.ns-reduced-motion .ns-caustic-contours {
    animation: none;
}
</style>
