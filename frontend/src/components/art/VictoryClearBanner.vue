<script setup>
defineProps({
    title: { type: String, default: 'NIHIL TEMUAN · 100% TERTIB' },
    subtitle: { type: String, default: '' },
    stamp: { type: String, default: 'TUNTAS · 0 TEMUAN' },
    compact: { type: Boolean, default: false }
})

const artUrl = `${import.meta.env.BASE_URL}art/victory-clear-banner.png`
</script>

<template>
    <div class="ns-victory-banner" :class="{ 'is-compact': compact }" role="status">
        <img
            :src="artUrl"
            alt=""
            class="ns-victory-art"
            aria-hidden="true"
            decoding="async"
        />
        <div class="ns-victory-slash" aria-hidden="true" />
        <div class="ns-victory-left">
            <div class="ns-victory-emblem" aria-hidden="true">
                <svg viewBox="0 0 36 36" width="32" height="32">
                    <circle
                        class="ns-victory-ripple"
                        cx="18"
                        cy="18"
                        r="14"
                        fill="none"
                        stroke="var(--p3-cyan, #38bdf8)"
                        stroke-width="1.6"
                    />
                    <polygon
                        class="ns-victory-star ns-victory-star-outer"
                        points="18,2 22.2,13.8 34,18 22.2,22.2 18,34 13.8,22.2 2,18 13.8,13.8"
                        fill="var(--p3-cyan, #38bdf8)"
                        opacity="0.92"
                    />
                    <polygon
                        class="ns-victory-star ns-victory-star-inner"
                        points="18,7 20.6,15.4 29,18 20.6,20.6 18,29 15.4,20.6 7,18 15.4,15.4"
                        fill="#ffffff"
                        opacity="0.9"
                    />
                </svg>
            </div>
            <div class="ns-victory-copy">
                <div class="ns-victory-title">{{ title }}</div>
                <div v-if="subtitle" class="ns-victory-sub">{{ subtitle }}</div>
            </div>
        </div>
        <span class="ns-angled-stamp ns-victory-stamp">{{ stamp }}</span>
    </div>
</template>

<style scoped>
.ns-victory-banner {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 13px 16px;
    border-radius: 12px;
    border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 44%, var(--border));
    background: linear-gradient(118deg, rgba(16, 185, 129, 0.14) 0%, rgba(14, 165, 233, 0.14) 55%, var(--bg-2, #0e192d) 100%);
    animation: ns-victory-in 240ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.ns-victory-banner.is-compact {
    padding: 10px 14px;
}

[data-mode="light"] .ns-victory-banner {
    background: linear-gradient(118deg, #ecfdf5 0%, #eff6ff 60%, #ffffff 100%);
    border-color: #93c5fd;
    color: #0c1b33;
}

.ns-victory-art {
    position: absolute;
    right: -12px;
    top: 50%;
    transform: translateY(-50%);
    height: 150%;
    width: auto;
    max-width: 280px;
    object-fit: cover;
    opacity: 0.24;
    pointer-events: none;
    -webkit-mask-image: linear-gradient(105deg, transparent 8%, rgba(0, 0, 0, 0.85) 55%, #000 100%);
    mask-image: linear-gradient(105deg, transparent 8%, rgba(0, 0, 0, 0.85) 55%, #000 100%);
}

[data-mode="light"] .ns-victory-art {
    opacity: 0.16;
}

.ns-victory-slash {
    position: absolute;
    inset: 0 auto 0 -45%;
    width: 30%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.32), transparent);
    transform: translateX(-140%) skewX(-24deg);
    animation: ns-slash-lock 560ms 100ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    pointer-events: none;
}

.ns-victory-left {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 11px;
    min-width: 0;
    flex: 1 1 240px;
}

.ns-victory-emblem {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: rgba(14, 165, 233, 0.14);
    border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 38%, transparent);
}

.ns-victory-ripple {
    transform-box: fill-box;
    transform-origin: center;
    opacity: 0;
    animation: ns-victory-ripple-once 580ms 80ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) forwards;
}

.ns-victory-star {
    transform-box: fill-box;
    transform-origin: center;
    animation: ns-victory-star-in 360ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.ns-victory-star-inner {
    animation-delay: 60ms;
}

@keyframes ns-victory-ripple-once {
    0% { transform: scale(0.65); opacity: 0.72; }
    100% { transform: scale(1.22); opacity: 0; }
}

@keyframes ns-victory-star-in {
    from { opacity: 0; transform: scale(0.72) rotate(15deg); }
    to { opacity: 0.92; transform: scale(1) rotate(0deg); }
}

.ns-victory-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
}

.ns-victory-title {
    font-family: var(--font-display);
    font-size: 0.86rem;
    font-weight: 800;
    letter-spacing: 0.03em;
    color: var(--text);
}

.ns-victory-sub {
    font-size: 0.8rem;
    color: var(--text-2);
    line-height: 1.38;
}

.ns-victory-stamp {
    position: relative;
    z-index: 1;
    background: var(--p3-clear-grad, linear-gradient(125deg, #059669 0%, #0284c7 100%));
    color: #fff;
    padding: 4px 13px;
}

@keyframes ns-victory-in {
    from {
        opacity: 0;
        transform: translateY(6px);
        clip-path: polygon(0 0, 96% 0, 100% 100%, 0 100%);
    }
    to {
        opacity: 1;
        transform: translateY(0);
        clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%);
    }
}

@media (prefers-reduced-motion: reduce) {
    .ns-victory-banner,
    .ns-victory-slash,
    .ns-victory-ripple,
    .ns-victory-star {
        animation: none !important;
    }
    .ns-victory-slash,
    .ns-victory-ripple {
        display: none;
    }
}

html.ns-reduced-motion .ns-victory-banner,
html.ns-reduced-motion .ns-victory-slash,
html.ns-reduced-motion .ns-victory-ripple,
html.ns-reduced-motion .ns-victory-star {
    animation: none !important;
}

html.ns-reduced-motion .ns-victory-slash,
html.ns-reduced-motion .ns-victory-ripple {
    display: none;
}
</style>
