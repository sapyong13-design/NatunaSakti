<script setup>
defineProps({
    eyebrow: { type: String, default: '' },
    title: { type: String, required: true },
    sub: { type: String, default: '' }
})
</script>

<template>
    <div class="ns-c-page-header">
        <div class="ns-header-content">
            <div v-if="eyebrow" class="ns-c-eyebrow">{{ eyebrow }}</div>
            <h1 class="ns-h1 ns-h1-c">{{ title }}</h1>
            <p v-if="sub" class="ns-h1-sub">{{ sub }}</p>
        </div>
        <div v-if="$slots.default">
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
    padding: 8px 0 18px 0;
    border-bottom: 1px solid var(--border);
}

.ns-c-page-header::after {
    content: '';
    position: absolute;
    top: -18px;
    right: -24px;
    width: 140px;
    height: 150%;
    background: linear-gradient(160deg, color-mix(in srgb, var(--p3-cyan, var(--accent)) 10%, transparent), transparent 72%);
    clip-path: polygon(36% 0, 100% 0, 64% 100%, 0% 100%);
    pointer-events: none;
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
    width: 4px;
    border-radius: 2px;
    background: var(--p3-cyan, var(--accent));
    transform-origin: top center;
    animation: ns-p3-rail-reveal 340ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

@keyframes ns-p3-rail-reveal {
    from { transform: scaleY(0); opacity: 0; }
    to { transform: scaleY(1); opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
    .ns-header-content::before {
        animation: none;
    }
}

:global(html.ns-reduced-motion) .ns-header-content::before {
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
    margin: 6px 0 0;
    font-size: 0.95rem;
    color: var(--text-2);
    line-height: 1.45;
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
        margin-top: 3px;
        font-size: 0.84rem;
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
        font-size: 0.68rem;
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
