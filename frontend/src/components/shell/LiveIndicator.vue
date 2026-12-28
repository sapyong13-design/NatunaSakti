<script setup>
import { computed } from 'vue'

const props = defineProps({
    syncing: { type: Boolean, default: false },
    status: { type: String, default: 'ok' }, // 'ok' | 'warn' | 'error'
    label: { type: String, default: 'Sync OK' },
    lastSync: { type: String, default: '--' },
    title: { type: String, default: '' }
})

const shortClock = computed(() => {
    const raw = String(props.lastSync || '').trim()
    const match = raw.match(/(\d{1,2})[.:](\d{2})/)
    if (match) return `${match[1].padStart(2, '0')}:${match[2]} WIB`
    if (raw && raw !== '--') return raw
    return props.label
})

const computedTitle = computed(() => {
    if (props.title) return `${props.label} · ${props.title}`
    return `${props.label} · ${props.lastSync}`
})
</script>

<template>
    <div
        class="ns-live"
        :class="{ 'is-syncing': syncing, [`is-${status}`]: !syncing }"
        :title="computedTitle"
        :aria-label="`Status sinkronisasi SIPP: ${computedTitle}`"
    >
        <span class="ns-live-pulse">
            <span v-if="syncing" class="ns-sonar-ring" aria-hidden="true" />
            <span v-if="syncing" class="ns-sonar-ring is-delayed" aria-hidden="true" />
            <span class="ns-pulse-dot" />
        </span>
        <Transition name="ns-slot-flip" mode="out-in">
            <span v-if="syncing" key="sync" class="ns-live-label">Syncing…</span>
            <span v-else-if="status === 'ok'" key="clock" class="ns-live-time">
                <span class="ns-live-prefix">Sinkron </span>{{ shortClock }}
            </span>
            <span v-else key="warn" class="ns-live-label">{{ label }}</span>
        </Transition>
        <template v-if="syncing || status !== 'ok'">
            <span class="ns-live-sep">·</span>
            <span class="ns-live-time">{{ shortClock }}</span>
        </template>
    </div>
</template>

<style scoped>
.ns-live-pulse {
    position: relative;
}
@media (max-width: 1024px) {
    .ns-live-prefix { display: none; }
}
.ns-sonar-ring {
    position: absolute;
    inset: -2px;
    border-radius: 999px;
    border: 1.5px solid var(--p3-cyan, #38bdf8);
    animation: ns-sonar-ring 1.3s cubic-bezier(0.16, 1, 0.3, 1) infinite;
    pointer-events: none;
}
.ns-sonar-ring.is-delayed {
    animation-delay: 0.48s;
}
.ns-live.is-warn {
    border-color: rgba(245, 158, 11, 0.35);
}
.ns-live.is-warn .ns-pulse-dot {
    background: var(--warn, #f59e0b);
    box-shadow: 0 0 8px rgba(245, 158, 11, 0.45);
}
@media (prefers-reduced-motion: reduce) {
    .ns-sonar-ring { animation: none; display: none; }
}
html.ns-reduced-motion .ns-sonar-ring {
    animation: none;
    display: none;
}
.ns-live.is-error {
    border-color: rgba(239, 68, 68, 0.35);
}
.ns-live.is-error .ns-pulse-dot {
    background: var(--danger, #ef4444);
    box-shadow: 0 0 8px rgba(239, 68, 68, 0.45);
}
[data-mode="light"] .ns-live.is-ok {
    background: #F0F9FF;
    border-color: #BAE6FD;
}
[data-mode="light"] .ns-live.is-warn {
    background: #FFFBEB;
    border-color: #FDE68A;
}
[data-mode="light"] .ns-live.is-error {
    background: #FEF2F2;
    border-color: #FCA5A5;
}
</style>
