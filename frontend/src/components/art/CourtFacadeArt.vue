<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'

defineProps({
    active: { type: Boolean, default: false },
    tone: {
        type: String,
        default: 'default',
        validator: val => ['default', 'emerald', 'clear', 'warn', 'danger'].includes(val)
    }
})

const uid = useId()
const svgRef = ref(null)
const isOffscreen = ref(false)
let observer = null

onMounted(() => {
    if (typeof IntersectionObserver !== 'undefined' && svgRef.value) {
        observer = new IntersectionObserver(
            entries => {
                const entry = entries[0]
                if (entry) isOffscreen.value = !entry.isIntersecting
            },
            { threshold: 0.01 }
        )
        observer.observe(svgRef.value)
    }
})

onBeforeUnmount(() => {
    observer?.disconnect()
    observer = null
})
</script>

<template>
    <svg
        ref="svgRef"
        class="ns-court-facade"
        :class="[`is-tone-${tone}`, { 'is-active': active, 'is-offscreen': isOffscreen }]"
        viewBox="0 0 680 148"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        aria-hidden="true"
    >
        <defs>
            <radialGradient :id="`cfa-aura-${uid}`" cx="56%" cy="54%" r="44%">
                <stop offset="0%" stop-color="var(--cfa-glow, rgba(56, 189, 248, 0.22))" />
                <stop offset="68%" stop-color="var(--cfa-glow-mid, rgba(29, 78, 216, 0.08))" />
                <stop offset="100%" stop-color="transparent" />
            </radialGradient>
            <linearGradient :id="`cfa-col-${uid}`" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="var(--cfa-accent, rgba(56, 189, 248, 0.42))" stop-opacity="0.9" />
                <stop offset="100%" stop-color="var(--cfa-stroke, rgba(148, 197, 255, 0.26))" stop-opacity="0.18" />
            </linearGradient>
            <linearGradient :id="`cfa-plane-${uid}`" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="var(--cfa-fill, rgba(56, 189, 248, 0.09))" />
                <stop offset="100%" stop-color="transparent" />
            </linearGradient>
            <linearGradient :id="`cfa-mask-g-${uid}`" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="black" />
                <stop offset="14%" stop-color="white" stop-opacity="0.78" />
                <stop offset="50%" stop-color="white" stop-opacity="1" />
                <stop offset="86%" stop-color="white" stop-opacity="0.80" />
                <stop offset="100%" stop-color="black" />
            </linearGradient>
            <linearGradient :id="`cfa-sweep-${uid}`" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="var(--cfa-accent, rgba(56, 189, 248, 0.42))" stop-opacity="0" />
                <stop offset="50%" stop-color="var(--cfa-accent, rgba(56, 189, 248, 0.42))" stop-opacity="0.30" />
                <stop offset="100%" stop-color="var(--cfa-accent, rgba(56, 189, 248, 0.42))" stop-opacity="0" />
            </linearGradient>
            <linearGradient :id="`cfa-scan-${uid}`" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="var(--cfa-accent, rgba(56, 189, 248, 0.56))" stop-opacity="0" />
                <stop offset="50%" stop-color="var(--cfa-accent, rgba(56, 189, 248, 0.56))" stop-opacity="0.44" />
                <stop offset="100%" stop-color="var(--cfa-accent, rgba(56, 189, 248, 0.56))" stop-opacity="0" />
            </linearGradient>
            <clipPath :id="`cfa-portico-clip-${uid}`">
                <rect x="262" y="26" width="248" height="108" />
            </clipPath>
            <mask :id="`cfa-fade-${uid}`">
                <rect x="0" y="0" width="680" height="148" :fill="`url(#cfa-mask-g-${uid})`" />
            </mask>
        </defs>

        <g :mask="`url(#cfa-fade-${uid})`">
            <!-- Soft atmospheric radial glow behind portico -->
            <ellipse class="cfa-aura" cx="386" cy="82" rx="260" ry="74" :fill="`url(#cfa-aura-${uid})`" />

            <!-- Fine architectural perspective grid & framing hairlines -->
            <g class="cfa-blueprint" stroke="var(--cfa-grid, rgba(148, 197, 255, 0.14))" stroke-width="0.75">
                <line x1="20" y1="132" x2="660" y2="132" />
                <line x1="72" y1="140" x2="628" y2="140" stroke-dasharray="2 6" />
                <line x1="110" y1="30" x2="640" y2="30" stroke-dasharray="1 7" />
                <line x1="386" y1="6" x2="386" y2="132" stroke-dasharray="2 5" opacity="0.5" />
                <!-- Registration ticks -->
                <path class="cfa-draw" pathLength="1" d="M180 26v8 M176 30h8 M592 26v8 M588 30h8" stroke-width="0.85" opacity="0.65" />
                <!-- Active telemetry scanline shown only during live operations -->
                <rect
                    v-if="active"
                    class="cfa-scan-beam ns-svg-ambient"
                    x="110"
                    y="20"
                    width="90"
                    height="114"
                    :fill="`url(#cfa-scan-${uid})`"
                    stroke="none"
                />
            </g>

            <!-- Left Neoclassical Wing -->
            <g class="cfa-wing">
                <rect x="136" y="64" width="128" height="68" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.28))" stroke-width="1" />
                <rect x="130" y="57" width="134" height="7" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.34))" stroke-width="1" />
                <line x1="136" y1="88" x2="264" y2="88" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.22))" stroke-width="0.8" />
                <!-- Vertical modernist louver fins -->
                <g stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.26))" stroke-width="0.9">
                    <line v-for="x in [150, 162, 174, 186, 198, 210, 222, 234, 246, 258]" :key="`lf-${x}`" :x1="x" y1="68" :x2="x" y2="84" />
                    <line v-for="x in [150, 168, 186, 204, 222, 240, 258]" :key="`lfl-${x}`" :x1="x" y1="95" :x2="x" y2="128" opacity="0.5" />
                </g>
            </g>

            <!-- Right Neoclassical Wing -->
            <g class="cfa-wing">
                <rect x="508" y="64" width="128" height="68" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.28))" stroke-width="1" />
                <rect x="508" y="57" width="134" height="7" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.34))" stroke-width="1" />
                <line x1="508" y1="88" x2="636" y2="88" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.22))" stroke-width="0.8" />
                <g stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.26))" stroke-width="0.9">
                    <line v-for="x in [520, 532, 544, 556, 568, 580, 592, 604, 616, 628]" :key="`rf-${x}`" :x1="x" y1="68" :x2="x" y2="84" />
                    <line v-for="x in [520, 538, 556, 574, 592, 610, 628]" :key="`rfl-${x}`" :x1="x" y1="95" :x2="x" y2="128" opacity="0.5" />
                </g>
            </g>

            <!-- Central Elevated Portico (Mahkamah Agung silhouette) -->
            <g class="cfa-portico">
                <!-- Back glass cavity -->
                <rect x="272" y="52" width="228" height="80" :fill="`url(#cfa-plane-${uid})`" opacity="0.9" />
                <!-- Upper stepped parapet / cornice -->
                <rect class="cfa-draw" pathLength="1" x="284" y="26" width="204" height="8" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.45))" stroke-width="1" />
                <rect class="cfa-draw cfa-draw-delay" pathLength="1" x="268" y="34" width="236" height="10" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.48))" stroke-width="1.15" />
                <rect class="cfa-draw cfa-draw-delay" pathLength="1" x="262" y="44" width="248" height="11" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.42))" stroke-width="1.05" />

                <!-- Upper entablature frieze fins -->
                <g stroke="var(--cfa-accent, rgba(56, 189, 248, 0.36))" stroke-width="0.85">
                    <line v-for="x in [278, 290, 302, 314, 326, 338, 350, 362, 374, 398, 410, 422, 434, 446, 458, 470, 482, 494]" :key="`ff-${x}`" :x1="x" y1="36" :x2="x" y2="42" />
                </g>

                <!-- 4 Monumental Central Columns -->
                <g v-for="cx in [296, 344, 428, 476]" :key="`col-${cx}`">
                    <!-- Column capital -->
                    <rect :x="cx - 10" y="55" width="20" height="4" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.45))" stroke-width="1" />
                    <!-- Column shaft -->
                    <rect class="cfa-draw cfa-draw-delay" pathLength="1" :x="cx - 7.5" y="59" width="15" height="63" :fill="`url(#cfa-col-${uid})`" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.46))" stroke-width="1" opacity="0.85" />
                    <!-- Fine flute highlight -->
                    <line :x1="cx - 2.5" y1="62" :x2="cx - 2.5" y2="119" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.45))" stroke-width="0.6" opacity="0.55" />
                    <line :x1="cx + 2.5" y1="62" :x2="cx + 2.5" y2="119" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.3))" stroke-width="0.6" opacity="0.4" />
                    <!-- Column pedestal base -->
                    <rect :x="cx - 10" y="122" width="20" height="4" :fill="`url(#cfa-plane-${uid})`" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.38))" stroke-width="0.95" />
                </g>

                <!-- Subtle central ceremonial portal arch -->
                <path class="cfa-draw cfa-draw-delay" pathLength="1" d="M364 126 V88 A22 22 0 0 1 408 88 V126" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.38))" stroke-width="1" fill="none" />
                <line x1="386" y1="66" x2="386" y2="126" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.25))" stroke-width="0.7" />

                <!-- Gentle architectural light sweep across the 4 fluted columns -->
                <g :clip-path="`url(#cfa-portico-clip-${uid})`">
                    <rect
                        class="cfa-light-sweep ns-svg-ambient ns-svg-ambient-loop"
                        x="210"
                        y="24"
                        width="56"
                        height="112"
                        :fill="`url(#cfa-sweep-${uid})`"
                        transform="skewX(-18)"
                    />
                </g>

                <!-- Stepped ceremonial entrance stairs -->
                <line x1="274" y1="126" x2="498" y2="126" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.4))" stroke-width="1" />
                <line x1="262" y1="130" x2="510" y2="130" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.32))" stroke-width="0.9" />
                <line x1="248" y1="134" x2="524" y2="134" stroke="var(--cfa-stroke, rgba(148, 197, 255, 0.22))" stroke-width="0.8" />

                <!-- Delicate central vertical spire / flagstaff accent -->
                <line class="cfa-draw" pathLength="1" x1="386" y1="5" x2="386" y2="26" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.65))" stroke-width="1.2" stroke-linecap="round" />
                <circle class="cfa-pinnacle ns-svg-ambient ns-svg-ambient-loop" cx="386" cy="5" r="2.2" fill="var(--cfa-accent, rgba(56, 189, 248, 0.72))" />
                <path class="cfa-pennant ns-svg-ambient ns-svg-ambient-loop" d="M386 7.5 L399 10.5 L386 13.5 Z" fill="var(--cfa-accent, rgba(56, 189, 248, 0.32))" stroke="var(--cfa-accent, rgba(56, 189, 248, 0.5))" stroke-width="0.75" />
            </g>
        </g>
    </svg>
</template>

<style scoped>
.ns-court-facade {
    display: block;
    width: 100%;
    height: 100%;
    pointer-events: none;
    user-select: none;
    opacity: var(--cfa-opacity, 0.88);
    animation: ns-facade-arrive 380ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.ns-court-facade.is-tone-emerald {
    --cfa-glow: rgba(16, 185, 129, 0.22);
    --cfa-glow-mid: rgba(2, 132, 199, 0.09);
    --cfa-accent: rgba(45, 212, 191, 0.56);
    --cfa-stroke: rgba(125, 211, 252, 0.30);
}

.ns-court-facade.is-tone-clear {
    --cfa-glow: rgba(16, 185, 129, 0.24);
    --cfa-glow-mid: rgba(14, 165, 233, 0.09);
    --cfa-accent: rgba(52, 211, 153, 0.56);
}

.ns-court-facade.is-tone-warn {
    --cfa-glow: rgba(245, 158, 11, 0.20);
    --cfa-glow-mid: rgba(56, 189, 248, 0.08);
    --cfa-accent: rgba(251, 191, 36, 0.52);
}

.ns-court-facade.is-tone-danger {
    --cfa-glow: rgba(239, 68, 68, 0.18);
    --cfa-glow-mid: rgba(245, 158, 11, 0.08);
    --cfa-accent: rgba(248, 113, 113, 0.52);
}

[data-mode="light"] .ns-court-facade.is-tone-emerald {
    --cfa-glow: rgba(13, 148, 136, 0.15);
    --cfa-glow-mid: rgba(29, 78, 216, 0.06);
    --cfa-accent: rgba(13, 148, 136, 0.48);
    --cfa-stroke: rgba(29, 78, 216, 0.28);
}

[data-mode="light"] .ns-court-facade.is-tone-clear {
    --cfa-glow: rgba(5, 150, 105, 0.16);
    --cfa-glow-mid: rgba(2, 132, 199, 0.06);
    --cfa-accent: rgba(5, 150, 105, 0.50);
}

[data-mode="light"] .ns-court-facade.is-tone-warn {
    --cfa-glow: rgba(217, 119, 6, 0.15);
    --cfa-glow-mid: rgba(2, 132, 199, 0.06);
    --cfa-accent: rgba(180, 83, 9, 0.48);
}

[data-mode="light"] .ns-court-facade.is-tone-danger {
    --cfa-glow: rgba(220, 38, 38, 0.14);
    --cfa-glow-mid: rgba(180, 83, 9, 0.05);
    --cfa-accent: rgba(185, 28, 28, 0.44);
}

.cfa-aura {
    transition: opacity 420ms ease;
}

.cfa-draw {
    stroke-dasharray: 1;
    stroke-dashoffset: 0;
    animation: cfa-stroke-draw 520ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.cfa-draw-delay {
    animation-duration: 640ms;
    animation-delay: 80ms;
}

.cfa-light-sweep {
    animation: cfa-portico-sweep 16s cubic-bezier(0.16, 1, 0.3, 1) infinite;
}

.cfa-pennant {
    transform-box: fill-box;
    transform-origin: 0% 50%;
    animation: cfa-pennant-breeze 4.6s ease-in-out infinite alternate;
}

.cfa-pinnacle {
    animation: cfa-pinnacle-breathe 5.2s ease-in-out infinite alternate;
}

.cfa-scan-beam {
    animation: cfa-telemetry-scan 1.9s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}

.ns-court-facade.is-offscreen .ns-svg-ambient,
.ns-court-facade.is-offscreen .ns-svg-ambient-loop {
    animation-play-state: paused;
}

@keyframes ns-facade-arrive {
    from { opacity: 0; transform: translateX(14px); }
    to { opacity: var(--cfa-opacity, 0.88); transform: translateX(0); }
}

@keyframes cfa-stroke-draw {
    from { stroke-dashoffset: 1; opacity: 0.25; }
    to { stroke-dashoffset: 0; opacity: 1; }
}

@keyframes cfa-portico-sweep {
    0% { transform: translateX(-60px) skewX(-18deg); opacity: 0; }
    4% { opacity: 0.85; }
    18% { transform: translateX(340px) skewX(-18deg); opacity: 0; }
    100% { transform: translateX(340px) skewX(-18deg); opacity: 0; }
}

@keyframes cfa-pennant-breeze {
    from { transform: scaleX(1) skewY(0deg); }
    to { transform: scaleX(0.92) skewY(-4deg); }
}

@keyframes cfa-pinnacle-breathe {
    from { opacity: 0.55; }
    to { opacity: 0.95; }
}

@keyframes cfa-telemetry-scan {
    from { transform: translateX(-90px); opacity: 0.35; }
    50% { opacity: 0.9; }
    to { transform: translateX(520px); opacity: 0.35; }
}

@media (max-width: 768px) {
    .cfa-light-sweep,
    .cfa-pennant,
    .cfa-pinnacle {
        animation: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .ns-court-facade,
    .cfa-draw,
    .cfa-light-sweep,
    .cfa-pennant,
    .cfa-pinnacle,
    .cfa-scan-beam {
        animation: none;
    }
    .cfa-light-sweep {
        display: none;
    }
    .cfa-draw {
        stroke-dashoffset: 0;
    }
}

html.ns-reduced-motion .ns-court-facade,
html.ns-reduced-motion .cfa-draw,
html.ns-reduced-motion .cfa-light-sweep,
html.ns-reduced-motion .cfa-pennant,
html.ns-reduced-motion .cfa-pinnacle,
html.ns-reduced-motion .cfa-scan-beam {
    animation: none;
}

html.ns-reduced-motion .cfa-light-sweep {
    display: none;
}

html.ns-reduced-motion .cfa-draw {
    stroke-dashoffset: 0;
}
</style>
