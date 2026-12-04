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
    <div v-if="item.children" class="ns-nav-group">
        <button type="button" class="ns-nav-item ns-nav-branch" :class="{ 'is-active': active, 'ns-nav-nested': nested }"
            :aria-label="item.label" :aria-expanded="expanded" @click="emit('toggle-group', item.id)">
            <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 16 : 18" /></span>
            <span v-if="showLabels" class="ns-nav-label">{{ item.label }}</span>
            <span v-if="showLabels" class="ns-nav-chevron" aria-hidden="true">
                <Icon :name="expanded ? 'chevronDown' : 'chevronRight'" :size="14" />
            </span>
        </button>
        <div v-if="expanded" class="ns-nav-children">
            <SidebarEntry v-for="child in item.children" :key="child.id" :item="child" :active-path="activePath"
                :expanded-groups="expandedGroups" :show-labels="showLabels" nested
                @toggle-group="emit('toggle-group', $event)" @navigate="emit('navigate')" />
        </div>
    </div>
    <button v-else-if="item.disabled" type="button" disabled class="ns-nav-item ns-nav-disabled" :class="{ 'ns-nav-nested': nested }">
        <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 16 : 18" /></span>
        <span class="ns-nav-label">
            {{ item.label }}
            <small>Belum aktif</small>
        </span>
    </button>
    <RouterLink v-else :to="item.to" class="ns-nav-item" :class="{ 'is-active': active, 'ns-nav-nested': nested }"
        :aria-label="item.label" @click="emit('navigate')">
        <span class="ns-nav-icon" aria-hidden="true"><Icon :name="item.icon" :size="nested ? 16 : 18" /></span>
        <span v-if="showLabels" class="ns-nav-label">{{ item.label }}</span>
    </RouterLink>
</template>

<style scoped>
.ns-nav-branch .ns-nav-label { white-space: normal; }
.ns-nav-nested { min-height: 36px; padding-block: 7px; font-size: 13px; }
.ns-nav-children { margin-inline-start: 8px; }
.ns-nav-disabled, .ns-nav-disabled:hover { background: transparent; color: var(--text-2); cursor: default; }
.ns-nav-disabled .ns-nav-icon { color: inherit; }
.ns-nav-disabled .ns-nav-label { display: grid; white-space: normal; }
.ns-nav-disabled small { font-size: .75rem; font-weight: 400; }
</style>
