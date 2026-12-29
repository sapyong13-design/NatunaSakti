<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import Icon from '../Icon.vue'

const props = defineProps({
    item: { type: Object, required: true },
    activePath: { type: String, required: true },
    expandedGroups: { type: Object, required: true },
    showLabels: { type: Boolean, required: true },
    badges: { type: Object, default: () => ({}) },
    nested: Boolean
})
const emit = defineEmits(['toggle-group', 'navigate'])
const expanded = computed(() => props.showLabels && !!props.expandedGroups[props.item.id])
const badge = computed(() => props.badges?.[props.item.id] || null)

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
            <span class="ns-nav-icon" aria-hidden="true">
                <Icon :name="item.icon" :size="nested ? 17 : 20" />
                <span v-if="!showLabels && badge?.dot" class="ns-nav-icon-dot" :class="`is-${badge.dot}`" />
            </span>
            <span v-if="showLabels" class="ns-nav-label">
                <span>{{ item.label }}</span>
                <span v-if="badge?.dot && !expanded" class="ns-nav-live-dot" :class="`is-${badge.dot}`" :title="badge.title" />
            </span>
            <span v-if="showLabels" class="ns-nav-chevron" :class="{ 'is-open': expanded }" aria-hidden="true">
                <Icon name="chevronRight" :size="15" />
            </span>
            <span v-if="!showLabels" class="ns-nav-tooltip" role="tooltip">
                {{ item.label }}<template v-if="badge?.title"> · {{ badge.title }}</template>
            </span>
        </button>
        <Transition name="ns-subnav">
            <div v-if="expanded" class="ns-nav-children">
                <SidebarEntry
                    v-for="(child, idx) in item.children"
                    :key="child.id"
                    :item="child"
                    :active-path="activePath"
                    :expanded-groups="expandedGroups"
                    :show-labels="showLabels"
                    :badges="badges"
                    nested
                    :style="{ '--sub-idx': idx }"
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
        :aria-label="badge?.title ? `${item.label} — ${badge.title}` : item.label"
        :title="badge?.title || undefined"
        @click="emit('navigate')"
    >
        <span class="ns-nav-icon" aria-hidden="true">
            <Icon :name="item.icon" :size="nested ? 17 : 20" />
            <span
                v-if="!showLabels && (badge?.text || badge?.dot)"
                class="ns-nav-icon-dot"
                :class="`is-${badge.tone || badge.dot || 'warn'}`"
            />
        </span>
        <span v-if="showLabels" class="ns-nav-label ns-nav-label-row">
            <span class="ns-nav-text-wrap">
                <svg v-if="active" class="ns-shard-arrow" viewBox="0 0 8 10" width="7" height="9" aria-hidden="true">
                    <polygon points="0,0.5 8,5 0,9.5 2,5" fill="#7DD3FC" />
                </svg>
                <span>{{ item.label }}</span>
            </span>
            <span v-if="badge?.text" class="ns-nav-live-badge" :class="`is-${badge.tone || 'warn'}`">
                {{ badge.text }}
            </span>
        </span>
        <span v-if="!showLabels" class="ns-nav-tooltip" role="tooltip">
            {{ item.label }}<template v-if="badge?.text"> ({{ badge.text }})</template>
        </span>
    </RouterLink>
</template>

<style scoped>
.ns-nav-branch .ns-nav-label { white-space: nowrap; }
.ns-nav-nested { min-height: 36px; padding: 7px 10px; font-size: 0.855rem; }
.ns-nav-item:not(.is-active):not(:disabled):not(.is-icon-only) {
    transition: transform 150ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), background-color 150ms ease, color 150ms ease;
}
.ns-nav-item:not(.is-active):not(:disabled):not(.is-icon-only):hover {
    transform: translateX(2px);
}
.ns-nav-children { margin-inline-start: 14px; }
.ns-nav-item.is-icon-only { justify-content: center; padding: 10px 8px; }
.ns-nav-icon { position: relative; display: inline-flex; align-items: center; justify-content: center; }
.ns-nav-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex: 1;
    min-width: 0;
}
.ns-nav-text-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
}
.ns-shard-arrow {
    flex-shrink: 0;
    animation: ns-shard-snap 140ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both,
               ns-shard-breathe 2.4s 260ms ease-in-out infinite;
    filter: drop-shadow(0 0 4px rgba(125, 211, 252, 0.75));
}
.ns-nav-live-badge {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    height: 18px;
    padding: 0 6px;
    border-radius: 999px;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}
.ns-nav-live-badge.is-danger {
    background: #DC2626;
    color: #FFFFFF;
}
.ns-nav-live-badge.is-warn {
    background: rgba(245, 158, 11, 0.22);
    color: #FCD34D;
    border: 1px solid rgba(245, 158, 11, 0.45);
}
.ns-nav-live-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    margin-left: 6px;
    vertical-align: middle;
}
.ns-nav-live-dot.is-danger,
.ns-nav-icon-dot.is-danger {
    background: #EF4444;
    box-shadow: 0 0 6px rgba(239, 68, 68, 0.7);
}
.ns-nav-live-dot.is-warn,
.ns-nav-icon-dot.is-warn {
    background: #F59E0B;
}
.ns-nav-live-dot.is-success,
.ns-nav-icon-dot.is-success {
    background: #10B981;
    box-shadow: 0 0 6px rgba(16, 185, 129, 0.7);
}
.ns-nav-icon-dot {
    position: absolute;
    top: -3px;
    right: -4px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    border: 1.5px solid #0C1B33;
}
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
    font-size: 0.75rem;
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
.ns-nav-children > .ns-nav-nested {
    animation: ns-p3-row-in 170ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    animation-delay: calc(var(--sub-idx, 0) * 18ms);
}
@media (prefers-reduced-motion: reduce) {
    .ns-nav-children > .ns-nav-nested {
        animation: none !important;
    }
}
html.ns-reduced-motion .ns-nav-children > .ns-nav-nested {
    animation: none !important;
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
