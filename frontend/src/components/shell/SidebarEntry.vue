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
        :title="`${item.label} (Belum aktif)`"
        :aria-label="`${item.label} — belum aktif`"
    >
        <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 17 : 20" /></span>
        <span v-if="showLabels" class="ns-nav-label">
            <span class="ns-nav-text">{{ item.label }}</span>
            <small class="ns-nav-soon-badge">Belum aktif</small>
        </span>
    </button>
    <div v-else-if="item.children" class="ns-nav-group">
        <button
            type="button"
            class="ns-nav-item ns-nav-branch"
            :class="{ 'is-active': active, 'ns-nav-nested': nested, 'is-icon-only': !showLabels }"
            :title="!showLabels ? item.label : undefined"
            :aria-label="item.label"
            :aria-expanded="expanded"
            @click="emit('toggle-group', item.id)"
        >
            <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 17 : 20" /></span>
            <span v-if="showLabels" class="ns-nav-label">{{ item.label }}</span>
            <span v-if="showLabels" class="ns-nav-chevron" aria-hidden="true">
                <Icon :name="expanded ? 'chevronDown' : 'chevronRight'" :size="15" />
            </span>
        </button>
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
    </div>
    <RouterLink
        v-else
        :to="item.to"
        class="ns-nav-item"
        :class="{ 'is-active': active, 'ns-nav-nested': nested, 'is-icon-only': !showLabels }"
        :title="!showLabels ? item.label : undefined"
        :aria-label="item.label"
        @click="emit('navigate')"
    >
        <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 17 : 20" /></span>
        <span v-if="showLabels" class="ns-nav-label">{{ item.label }}</span>
    </RouterLink>
</template>

<style scoped>
.ns-nav-branch .ns-nav-label { white-space: nowrap; }
.ns-nav-nested { min-height: 36px; padding-block: 6px; font-size: 0.87rem; }
.ns-nav-children { margin-inline-start: 10px; }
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
    gap: 6px;
    flex-wrap: nowrap;
    overflow: hidden;
}
.ns-nav-disabled .ns-nav-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
</style>
