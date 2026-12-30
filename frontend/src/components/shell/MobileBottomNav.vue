<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { SIDEBAR_ITEMS, getMobileNavItems } from '../../data/sidebarItems.js'
import Icon from '../Icon.vue'

const props = defineProps({
    items: { type: Array, default: () => SIDEBAR_ITEMS },
    badges: { type: Object, default: () => ({}) }
})

const emit = defineEmits(['open-menu'])

const route = useRoute()

const navConfig = computed(() => getMobileNavItems(props.items, 5))
const navItems = computed(() => navConfig.value.items)
const showMenuButton = computed(() => navConfig.value.showMenuButton)
const slotCount = computed(() => navConfig.value.slotCount)

const currentPath = computed(() => route.path || '/data')

function isActive(to) {
    return currentPath.value === to || currentPath.value.startsWith(`${to}/`)
}

const activeIndex = computed(() => {
    const idx = navItems.value.findIndex(item => isActive(item.to))
    if (idx >= 0) return idx
    return showMenuButton.value ? navItems.value.length : -1
})
const isMenuRouteActive = computed(() =>
    showMenuButton.value && navItems.value.findIndex(item => isActive(item.to)) === -1
)
</script>

<template>
    <nav
        class="ns-mobile-bnav"
        :style="{ '--nav-cols': slotCount }"
        aria-label="Navigasi cepat seluler"
    >
        <div
            v-if="activeIndex >= 0"
            class="ns-bnav-indicator"
            :style="{ '--active-idx': activeIndex }"
            aria-hidden="true"
        >
            <span />
        </div>
        <router-link
            v-for="item in navItems"
            :key="item.id"
            :to="item.to"
            :title="item.fullLabel"
            class="ns-mobile-bnav-item"
            :class="{ 'is-active': isActive(item.to) }"
        >
            <span class="ns-bnav-icon-wrap">
                <Icon :name="item.icon" :size="18" />
                <span
                    v-if="badges?.[item.id]?.text"
                    class="ns-bnav-badge"
                    :class="`is-${badges[item.id].tone || 'warn'}`"
                >
                    {{ badges[item.id].text }}
                </span>
                <span
                    v-else-if="badges?.[item.id]?.dot"
                    class="ns-bnav-dot"
                    :class="`is-${badges[item.id].dot}`"
                    aria-hidden="true"
                />
            </span>
            <span class="ns-mobile-bnav-label">{{ item.label }}</span>
        </router-link>

        <button
            v-if="showMenuButton"
            type="button"
            class="ns-mobile-bnav-item ns-mobile-bnav-btn"
            :class="{ 'is-active': isMenuRouteActive }"
            aria-label="Buka menu lengkap"
            @click="emit('open-menu')"
        >
            <Icon name="menu" :size="18" />
            <span class="ns-mobile-bnav-label">Menu</span>
        </button>
    </nav>
</template>

<style scoped>
.ns-mobile-bnav {
    display: none;
}

@media (max-width: 768px) {
    .ns-mobile-bnav {
        position: fixed;
        inset: auto 0 0 0;
        z-index: 95;
        display: grid;
        grid-template-columns: repeat(var(--nav-cols, 5), minmax(0, 1fr));
        align-items: center;
        gap: 2px;
        padding: 6px calc(8px + env(safe-area-inset-right, 0px)) calc(6px + env(safe-area-inset-bottom, 0px)) calc(8px + env(safe-area-inset-left, 0px));
        background: rgba(12, 27, 51, 0.98);
        border-top: 1px solid rgba(148, 197, 255, 0.22);
        box-shadow: 0 -8px 24px rgba(5, 11, 24, 0.34);
    }

    .ns-mobile-bnav-item {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 3px;
        min-height: 44px;
        padding: 4px 2px;
        border: none;
        border-radius: 10px;
        background: transparent;
        color: rgba(214, 228, 248, 0.72);
        text-decoration: none;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 600;
        letter-spacing: 0.01em;
        cursor: pointer;
        transition: color 160ms ease, background-color 160ms ease, transform 140ms ease;
    }

    .ns-mobile-bnav-item:active {
        transform: scale(0.94);
    }

    .ns-mobile-bnav-item.is-active {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.11);
    }

    .ns-bnav-indicator {
        position: absolute;
        top: 2px;
        left: calc(8px + env(safe-area-inset-left, 0px));
        width: calc((100% - 16px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)) / var(--nav-cols, 5));
        display: flex;
        justify-content: center;
        pointer-events: none;
        transition: transform 240ms cubic-bezier(0.16, 1, 0.3, 1);
        transform: translateX(calc(var(--active-idx, 0) * 100%));
        z-index: 2;
    }

    .ns-bnav-indicator > span {
        width: 26px;
        height: 2.5px;
        border-radius: 99px;
        background: var(--p3-cyan, #38bdf8);
    }

    html.ns-reduced-motion .ns-bnav-indicator {
        transition: none;
    }

    @media (prefers-reduced-motion: reduce) {
        .ns-bnav-indicator {
            transition: none;
        }
    }

    .ns-mobile-bnav-label {
        line-height: 1.1;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
    }

    .ns-bnav-icon-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
    }

    .ns-bnav-badge {
        position: absolute;
        top: -5px;
        right: -11px;
        min-width: 16px;
        height: 16px;
        padding: 0 4px;
        border-radius: 999px;
        font-family: var(--font-mono);
        font-size: 10px;
        font-weight: 700;
        line-height: 15px;
        text-align: center;
        font-variant-numeric: tabular-nums;
    }

    .ns-bnav-badge.is-danger {
        background: #DC2626;
        color: #FFFFFF;
    }

    .ns-bnav-badge.is-warn {
        background: #F59E0B;
        color: #0F172A;
    }

    .ns-bnav-dot {
        position: absolute;
        top: -2px;
        right: -5px;
        width: 7px;
        height: 7px;
        border-radius: 999px;
        border: 1.5px solid rgba(12, 27, 51, 0.9);
    }

    .ns-bnav-dot.is-success {
        background: #22C55E;
    }

    .ns-bnav-dot.is-warn {
        background: #F59E0B;
    }

    .ns-bnav-dot.is-danger {
        background: #EF4444;
    }
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-mobile-bnav {
        display: none !important;
    }
}
</style>
