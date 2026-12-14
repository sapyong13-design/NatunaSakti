<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Icon from '../Icon.vue'

const props = defineProps({
    item: { type: Object, required: true },
    activePath: { type: String, required: true },
    expandedGroups: { type: Object, required: true },
    showLabels: { type: Boolean, required: true },
    nested: Boolean
})
const emit = defineEmits(['toggle-group', 'navigate'])
const expanded = computed(() => props.showLabels && !!props.expandedGroups[props.item.id])

function containsRoute(item, path) {
    return item.children ? item.children.some(child => containsRoute(child, path)) : item.to === path
}

const active = computed(() => containsRoute(props.item, props.activePath))
</script>

<template>
    <button
        v-if="item.disabled"
        type="button"
        disabled
        aria-disabled="true"
        class="ns-nav-item ns-nav-disabled"
        :class="{ 'ns-nav-nested': nested, 'is-icon-only': !showLabels }"
        :aria-label="`${item.label} — belum aktif`"
    >
        <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 17 : 20" /></span>
        <span v-if="showLabels" class="ns-nav-label">
            <span class="ns-nav-text">{{ item.label }}</span>
            <small v-if="nested" class="ns-nav-soon-badge">Segera</small>
        </span>
        <span v-if="!showLabels" class="ns-nav-tooltip" role="tooltip">{{ item.label }} · Segera</span>
    </button>
    <div v-else-if="item.children" class="ns-nav-group">
        <button
            type="button"
            class="ns-nav-item ns-nav-branch"
            :class="{ 'is-active': active, 'ns-nav-nested': nested, 'is-icon-only': !showLabels }"
            :aria-label="item.label"
            :aria-expanded="expanded"
            @click="emit('toggle-group', item.id)"
        >
            <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 17 : 20" /></span>
            <span v-if="showLabels" class="ns-nav-label">{{ item.label }}</span>
            <span v-if="showLabels" class="ns-nav-chevron" :class="{ 'is-open': expanded }" aria-hidden="true">
                <Icon name="chevronRight" :size="15" />
            </span>
            <span v-if="!showLabels" class="ns-nav-tooltip" role="tooltip">{{ item.label }}</span>
        </button>
        <Transition name="ns-subnav">
            <div v-if="expanded" class="ns-nav-children">
                <SidebarEntry
                    v-for="child in item.children"
                    :key="child.id"
                    :item="child"
                    :active-path="activePath"
                    :expanded-groups="expandedGroups"
                    :show-labels="showLabels"
                    nested
                    @toggle-group="emit('toggle-group', $event)"
                    @navigate="emit('navigate')"
                />
            </div>
        </Transition>
    </div>
    <RouterLink
        v-else
        :to="item.to"
        class="ns-nav-item"
        :class="{ 'is-active': active, 'ns-nav-nested': nested, 'is-icon-only': !showLabels }"
        :aria-label="item.label"
        @click="emit('navigate')"
    >
        <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 17 : 20" /></span>
        <span v-if="showLabels" class="ns-nav-label">{{ item.label }}</span>
        <span v-if="!showLabels" class="ns-nav-tooltip" role="tooltip">{{ item.label }}</span>
    </RouterLink>
</template>

<style scoped>
.ns-nav-branch .ns-nav-label { white-space: nowrap; }
.ns-nav-nested { min-height: 36px; padding-block: 6px; font-size: 0.87rem; }
.ns-nav-children { margin-inline-start: 4px; }
.ns-nav-item.is-icon-only { justify-content: center; padding: 10px 8px; }
.ns-nav-disabled, .ns-nav-disabled:hover {
    background: transparent;
    color: #7D95B5;
    opacity: 0.88;
    cursor: not-allowed;
}
.ns-nav-disabled .ns-nav-icon { color: #6E87A8; }
.ns-nav-disabled .ns-nav-label {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: nowrap;
    white-space: normal;
}
.ns-nav-disabled .ns-nav-text {
    flex: 1;
    min-width: 0;
    white-space: normal;
    line-height: 1.22;
}
.ns-nav-soon-badge {
    flex-shrink: 0;
    padding: 1px 5px;
    border-radius: 4px;
    font-size: 0.64rem;
    font-weight: 600;
    background: rgba(148, 197, 255, 0.10);
    color: #9CB2D1;
    border: 1px solid rgba(148, 197, 255, 0.18);
    white-space: nowrap;
}

.ns-nav-chevron {
    transition: transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-nav-chevron.is-open {
    transform: rotate(90deg);
}

.ns-subnav-enter-active {
    transition: opacity 170ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 170ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-subnav-leave-active {
    transition: opacity 110ms ease-in, transform 110ms ease-in;
}
.ns-subnav-enter-from,
.ns-subnav-leave-to {
    opacity: 0;
    transform: translateY(-4px);
}

.ns-nav-item.is-icon-only {
    position: relative;
    overflow: visible !important;
}

.ns-nav-tooltip {
    position: absolute;
    left: calc(100% + 12px);
    top: 50%;
    transform: translateY(-50%) translateX(-4px);
    padding: 5px 10px;
    border-radius: 6px;
    background: #0B1930;
    color: #F8FAFC;
    font-size: 0.78rem;
    font-weight: 600;
    white-space: nowrap;
    border: 1px solid rgba(56, 189, 248, 0.45);
    border-left: 3px solid #38BDF8;
    box-shadow: 0 10px 26px -4px rgba(2, 12, 32, 0.55);
    opacity: 0;
    pointer-events: none;
    z-index: 80;
    transition: opacity 120ms var(--p3-ease, ease), transform 120ms var(--p3-ease, ease);
}

.ns-nav-item.is-icon-only:hover .ns-nav-tooltip,
.ns-nav-item.is-icon-only:focus-visible .ns-nav-tooltip {
    opacity: 1;
    transform: translateY(-50%) translateX(0);
}
</style>
