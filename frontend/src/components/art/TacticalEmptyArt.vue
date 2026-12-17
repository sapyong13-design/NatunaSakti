<script setup>
defineProps({
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    compact: { type: Boolean, default: false }
})

const emblemUrl = `${import.meta.env.BASE_URL}art/empty-radar-dossier.png`
</script>

<template>
    <div class="ns-tactical-empty" :class="{ 'is-compact': compact }">
        <div class="ns-empty-art-frame" aria-hidden="true">
            <img :src="emblemUrl" alt="" class="ns-empty-art-img" decoding="async" />
            <svg class="ns-empty-radar-ring" viewBox="0 0 120 120">
                <circle
                    cx="60"
                    cy="60"
                    r="54"
                    fill="none"
                    stroke="var(--p3-cyan, #38bdf8)"
                    stroke-width="1.5"
                    stroke-dasharray="36 22 10 22"
                    opacity="0.72"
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
    animation: ns-radar-rotate 18s linear infinite;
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

@media (prefers-reduced-motion: reduce) {
    .ns-empty-radar-ring {
        animation: none !important;
    }
}

:global(html.ns-reduced-motion) .ns-empty-radar-ring {
    animation: none !important;
}
</style>
