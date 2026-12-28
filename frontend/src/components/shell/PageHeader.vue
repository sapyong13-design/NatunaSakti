<script setup>
import CourtFacadeArt from '../art/CourtFacadeArt.vue'

defineProps({
    eyebrow: { type: String, default: '' },
    title: { type: String, required: true },
    sub: { type: String, default: '' }
})
</script>

<template>
    <div class="ns-c-page-header">
        <CourtFacadeArt class="ns-header-art" />
        <div class="ns-header-content">
            <div v-if="eyebrow" class="ns-c-eyebrow ns-eyebrow-kinetic">{{ eyebrow }}</div>
            <h1 class="ns-h1 ns-h1-c ns-title-kinetic">{{ title }}</h1>
            <p v-if="sub" class="ns-h1-sub">{{ sub }}</p>
        </div>
        <div v-if="$slots.default" class="ns-header-slot">
            <slot />
        </div>
    </div>
</template>

<style scoped>
.ns-c-page-header {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 0 18px 0;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
}

.ns-header-art {
    position: absolute;
    inset: 0 22% 0 18%;
    height: 100%;
    width: 60%;
    pointer-events: none;
    z-index: 0;
    -webkit-mask-image: linear-gradient(90deg, transparent 0%, rgba(0, 0, 0, 0.88) 22%, rgba(0, 0, 0, 0.94) 74%, transparent 100%);
    mask-image: linear-gradient(90deg, transparent 0%, rgba(0, 0, 0, 0.88) 22%, rgba(0, 0, 0, 0.94) 74%, transparent 100%);
}

@media (max-width: 1020px) {
    .ns-header-art {
        inset: 0 0 0 22%;
        width: 78%;
    }
}

.ns-header-slot {
    position: relative;
    z-index: 1;
}

.ns-title-kinetic {
    animation: ns-title-slash-in 210ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.ns-eyebrow-kinetic {
    animation: ns-eyebrow-lock 170ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

@keyframes ns-hero-art-slide {
    from { opacity: 0; transform: translateX(18px); }
    to { opacity: 0.22; transform: translateX(0); }
}

.ns-header-content {
    flex: 1;
    position: relative;
    z-index: 1;
    padding-left: 14px;
}

.ns-header-content::before {
    content: '';
    position: absolute;
    left: 0;
    top: 2px;
    bottom: 2px;
    width: 3px;
    border-radius: 2px;
    background: linear-gradient(180deg, var(--p3-cyan, var(--accent)), var(--accent));
    transform-origin: top center;
    animation: ns-p3-rail-reveal 340ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

@keyframes ns-p3-rail-reveal {
    from { transform: scaleY(0); opacity: 0; }
    to { transform: scaleY(1); opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
    .ns-header-content::before,
    .ns-header-art,
    .ns-title-kinetic,
    .ns-eyebrow-kinetic {
        animation: none;
    }
}

html.ns-reduced-motion .ns-header-content::before,
html.ns-reduced-motion .ns-header-art,
html.ns-reduced-motion .ns-title-kinetic,
html.ns-reduced-motion .ns-eyebrow-kinetic {
    animation: none;
}

.ns-c-eyebrow {
    font-family: var(--font-sans);
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--p3-text-accent, var(--accent));
    text-transform: uppercase;
    letter-spacing: 0.08em;
    margin-bottom: 4px;
}

.ns-h1-c {
    font-family: var(--font-display);
    font-size: var(--text-page-title, 1.85rem);
    letter-spacing: var(--tracking-page-title, -0.025em);
    font-weight: 700;
    line-height: 1.15;
    margin: 0;
}

.ns-h1-sub {
    margin: 5px 0 0;
    font-size: 0.92rem;
    color: var(--text-2);
    line-height: 1.45;
    max-width: 66ch;
}

@media (max-width: 900px) {
    .ns-c-page-header {
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
        padding: 4px 0 12px 0;
    }

    .ns-header-content {
        padding-left: 11px;
    }

    .ns-h1-c {
        font-size: 1.38rem;
    }

    .ns-h1-sub {
        display: none;
    }
}

@media (max-width: 640px) {
    .ns-header-art {
        display: none;
    }
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-c-page-header {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 2px 0 8px 0;
    }

    .ns-c-eyebrow {
        font-size: 0.75rem;
        margin-bottom: 1px;
    }

    .ns-h1-c {
        font-size: 1.24rem;
    }

    .ns-h1-sub {
        display: none;
    }
}
</style>
