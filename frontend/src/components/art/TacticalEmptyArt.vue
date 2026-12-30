<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'

defineProps({
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    compact: { type: Boolean, default: false }
})

const uid = useId()
const frameRef = ref(null)
const isOffscreen = ref(false)
let observer = null

const emblemUrl = `${import.meta.env.BASE_URL}art/empty-radar-dossier.png`

onMounted(() => {
    if (typeof IntersectionObserver !== 'undefined' && frameRef.value) {
        observer = new IntersectionObserver(
            entries => {
                const entry = entries[0]
                if (entry) isOffscreen.value = !entry.isIntersecting
            },
            { threshold: 0.01 }
        )
        observer.observe(frameRef.value)
    }
})

onBeforeUnmount(() => {
    observer?.disconnect()
    observer = null
})
</script>

<template>
    <div class="ns-tactical-empty" :class="{ 'is-compact': compact }">
        <div ref="frameRef" class="ns-empty-art-frame" :class="{ 'is-offscreen': isOffscreen }" aria-hidden="true">
            <img :src="emblemUrl" alt="" class="ns-empty-art-img" decoding="async" />
            <svg class="ns-empty-radar-ring" viewBox="0 0 120 120">
                <defs>
                    <linearGradient :id="`ns-radar-wedge-${uid}`" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stop-color="var(--p3-cyan, #38bdf8)" stop-opacity="0.34" />
                        <stop offset="100%" stop-color="var(--p3-cyan, #38bdf8)" stop-opacity="0" />
                    </linearGradient>
                </defs>
                <!-- Subtle 55-degree sweep wedge -->
                <path
                    class="ns-radar-wedge ns-svg-ambient ns-svg-ambient-loop"
                    d="M 60 60 L 60 6 A 54 54 0 0 1 104.2 29 Z"
                    :fill="`url(#ns-radar-wedge-${uid})`"
                />
                <!-- Outer dashed radar ring -->
                <circle
                    class="ns-radar-outer ns-svg-ambient ns-svg-ambient-loop"
                    cx="60"
                    cy="60"
                    r="54"
                    fill="none"
                    stroke="var(--p3-cyan, #38bdf8)"
                    stroke-width="1.5"
                    stroke-dasharray="36 22 10 22"
                    opacity="0.72"
                />
                <!-- Inner counter-rotating micro-tick ring -->
                <circle
                    class="ns-radar-inner ns-svg-ambient ns-svg-ambient-loop"
                    cx="60"
                    cy="60"
                    r="44"
                    fill="none"
                    stroke="var(--p3-cyan, #38bdf8)"
                    stroke-width="1.15"
                    stroke-dasharray="2 8"
                    opacity="0.58"
                />
            </svg>
        </div>
        <div class="ns-empty-copy">
            <p class="ns-empty-heading">{{ title }}</p>
            <p v-if="subtitle" class="ns-empty-subtext">{{ subtitle }}</p>
        </div>
        <div v-if="$slots.default" class="ns-empty-slot">
            <slot />
        </div>
    </div>
</template>

<style scoped>
.ns-tactical-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 12px;
    padding: 28px 18px;
}

.ns-tactical-empty.is-compact {
    padding: 20px 14px;
    gap: 9px;
}

.ns-empty-art-frame {
    position: relative;
    width: 84px;
    height: 84px;
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 40%, var(--border));
    background: #0b1528;
    box-shadow: 0 10px 26px -10px rgba(2, 132, 199, 0.35);
    display: grid;
    place-items: center;
}

[data-mode="light"] .ns-empty-art-frame {
    background: linear-gradient(145deg, #0f2547 0%, #1d4ed8 100%);
    border-color: color-mix(in srgb, #1d4ed8 28%, var(--border));
    box-shadow: 0 10px 22px -12px rgba(15, 37, 71, 0.36);
}

.ns-tactical-empty.is-compact .ns-empty-art-frame {
    width: 64px;
    height: 64px;
    border-radius: 12px;
}

.ns-empty-art-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
}

.ns-empty-radar-ring {
    position: absolute;
    inset: -3px;
    width: calc(100% + 6px);
    height: calc(100% + 6px);
    pointer-events: none;
}

.ns-radar-wedge {
    transform-origin: 60px 60px;
    animation: ns-radar-rotate 7.5s linear infinite;
}

.ns-radar-outer {
    transform-box: fill-box;
    transform-origin: center;
    animation: ns-radar-rotate 18s linear infinite;
}

.ns-radar-inner {
    transform-box: fill-box;
    transform-origin: center;
    animation: ns-radar-rotate-ccw 26s linear infinite;
}

.ns-empty-art-frame.is-offscreen .ns-svg-ambient,
.ns-empty-art-frame.is-offscreen .ns-svg-ambient-loop {
    animation-play-state: paused;
}

.ns-empty-copy {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 46ch;
}

.ns-empty-heading {
    margin: 0;
    font-family: var(--font-display);
    font-size: 0.96rem;
    font-weight: 700;
    color: var(--text);
}

.ns-empty-subtext {
    margin: 0;
    font-size: 0.84rem;
    color: var(--text-2);
    line-height: 1.45;
}

.ns-empty-slot {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 4px;
}

@keyframes ns-radar-rotate {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
}

@keyframes ns-radar-rotate-ccw {
    from { transform: rotate(0deg); }
    to { transform: rotate(-360deg); }
}

@media (max-width: 768px) {
    .ns-radar-wedge,
    .ns-radar-outer,
    .ns-radar-inner {
        animation: none !important;
    }
}

@media (prefers-reduced-motion: reduce) {
    .ns-radar-wedge,
    .ns-radar-outer,
    .ns-radar-inner {
        animation: none !important;
    }
    .ns-radar-wedge {
        display: none;
    }
}

html.ns-reduced-motion .ns-radar-wedge,
html.ns-reduced-motion .ns-radar-outer,
html.ns-reduced-motion .ns-radar-inner {
    animation: none !important;
}

html.ns-reduced-motion .ns-radar-wedge {
    display: none;
}
</style>
