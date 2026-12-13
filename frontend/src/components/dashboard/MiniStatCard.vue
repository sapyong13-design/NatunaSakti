<script setup>
import Icon from '../Icon.vue'

defineProps({
    label: { type: String, required: true },
    value: { type: [Number, String], required: true },
    unit: { type: String, default: '' },
    deltaText: { type: String, default: '' },
    deltaTrend: { type: String, default: 'flat' },
    deltaIcon: { type: String, default: 'activity' }
})
</script>

<template>
    <div class="ns-c-mini-card">
        <div class="ns-c-mini-head">
            <span class="ns-stat-label">{{ label }}</span>
            <div
                v-if="deltaText"
                class="ns-stat-delta"
                :class="{ 'is-up': deltaTrend === 'up', 'is-down': deltaTrend === 'down' }"
            >
                <Icon :name="deltaIcon" :size="11" />
                {{ deltaText }}
            </div>
        </div>
        <div class="ns-c-mini-value">
            {{ value }}<span v-if="unit" class="ns-c-mini-unit">{{ unit }}</span>
        </div>
        <div v-if="unit === '%' && !Number.isNaN(Number(value))" class="ns-c-mini-bar" aria-hidden="true">
            <div class="ns-c-mini-fill" :style="{ width: `${Math.max(0, Math.min(100, Number(value)))}%` }"></div>
        </div>
    </div>
</template>

<style scoped>
.ns-c-mini-card {
    background: var(--bg-2, #fff);
    border-radius: 8px;
    padding: 14px 16px;
    border: 1px solid var(--border);
    box-shadow: var(--card-shadow, none);
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
}

.ns-app[data-mode="dark"] .ns-c-mini-card {
    background: var(--bg-2, #0e192d);
    border: 1px solid var(--border);
}

.ns-c-mini-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.ns-stat-label {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--text-2);
    text-transform: uppercase;
    letter-spacing: 0.04em;
}

.ns-c-mini-value {
    font-family: var(--font-display, 'Barlow Semi Condensed', sans-serif);
    font-size: 2rem;
    font-weight: 700;
    color: var(--text);
    line-height: 1;
    font-variant-numeric: tabular-nums;
}

.ns-c-mini-unit {
    font-size: 0.95rem;
    font-weight: 600;
    color: var(--text-2);
    margin-left: 3px;
}

.ns-c-mini-bar {
    height: 5px;
    border-radius: 999px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    overflow: hidden;
}

.ns-c-mini-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--p3-clear-grad, var(--success));
    transition: width 300ms ease;
}

.ns-stat-delta {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--text-3);
    padding: 2px 8px;
    border-radius: 4px;
    background: var(--surface-2);
}

.ns-stat-delta.is-up {
    background: var(--success-soft);
    color: var(--success);
}

.ns-stat-delta.is-down {
    background: var(--danger-soft);
    color: var(--danger);
}
</style>
