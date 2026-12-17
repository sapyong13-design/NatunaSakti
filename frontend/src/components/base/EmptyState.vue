<script setup>
import Icon from '../Icon.vue'
import TacticalEmptyArt from '../art/TacticalEmptyArt.vue'

defineProps({
    icon: { type: String, default: 'folder' },
    title: { type: String, default: 'Tidak Ada Data' },
    description: { type: String, default: '' },
    actions: { type: Array, default: () => [] }
})

const emit = defineEmits(['action'])
</script>

<template>
    <div class="ns-empty-state">
        <TacticalEmptyArt :title="title" :subtitle="description">
            <div v-if="actions.length" class="ns-empty-actions">
                <button
                    v-for="(action, i) in actions"
                    :key="i"
                    type="button"
                    class="ns-empty-action"
                    :class="action.class"
                    :aria-label="action.label"
                    @click="emit('action', action)"
                >
                    <Icon v-if="action.icon" :name="action.icon" :size="14" />
                    {{ action.label }}
                </button>
            </div>
        </TacticalEmptyArt>
    </div>
</template>

<style scoped>
.ns-empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 20px 16px;
}

.ns-empty-actions {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    justify-content: center;
}

.ns-empty-action {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 0;
    height: 36px;
    padding: 0 16px;
    border: 1px solid var(--control-border, var(--border));
    border-radius: var(--radius-md, 8px);
    background: var(--control-bg, var(--surface));
    color: var(--text);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, transform 140ms ease;
}

.ns-empty-action:hover {
    border-color: var(--p3-cyan, var(--accent));
    background: var(--p3-cobalt-soft, var(--accent-soft));
    color: var(--p3-text-accent, var(--accent));
}

.ns-empty-action.primary {
    background: var(--p3-slash-grad, var(--accent));
    color: #fff;
    border-color: transparent;
    box-shadow: 0 3px 10px -2px var(--accent-glow);
}

.ns-empty-action.primary:hover {
    filter: brightness(1.06);
}

.ns-empty-action:active {
    transform: scale(0.97);
}
</style>
