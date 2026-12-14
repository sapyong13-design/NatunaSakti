<script setup>
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useTheme } from '../../composables/useTheme'
import { CURRENT_VERSION } from '../../data/releaseNotes'
import Icon from '../Icon.vue'
import ReleaseNotesModal from './ReleaseNotesModal.vue'
import SidebarEntry from './SidebarEntry.vue'

const props = defineProps({
    items: { type: Array, required: true },
    collapsed: { type: Boolean, default: false },
    expandedGroups: { type: Object, required: true },
    mobileOpen: { type: Boolean, default: false }
})

const emit = defineEmits(['update:collapsed', 'toggleGroup', 'close-mobile'])

const route = useRoute()
const theme = useTheme()

const brandLogoSrc = computed(() => {
    const variant = 'dark'
    return `${import.meta.env.BASE_URL}brand-logo-horizontal-${variant}.svg?v=brand-2026`
})

const collapsedLogoSrc = `${import.meta.env.BASE_URL}brand-logo-icon.svg?v=brand-2026`
const showReleaseNotes = ref(false)

function toggleGroup(id) {
    if (props.collapsed && !props.mobileOpen) {
        emit('update:collapsed', false)
        if (props.expandedGroups[id]) return
    }
    emit('toggleGroup', id)
}
</script>

<template>
    <!-- Mobile backdrop -->
    <Teleport to="body">
        <div
            v-if="mobileOpen"
            class="ns-sidebar-backdrop"
            @click="emit('close-mobile')"
        />
    </Teleport>

    <aside class="ns-sidebar" :class="{ 'is-collapsed': collapsed, 'is-mobile-open': mobileOpen }">
        <div class="ns-brand">
            <img
                class="ns-brand-logo"
                :src="collapsed && !mobileOpen ? collapsedLogoSrc : brandLogoSrc"
                alt="Natuna Sakti"
                width="768"
                height="256"
            />
        </div>

        <nav class="ns-nav" aria-label="Navigasi utama">
            <template v-for="(item, idx) in items" :key="item.id">
                <div
                    v-if="(!collapsed || mobileOpen) && item.disabled && (idx === 0 || !items[idx - 1]?.disabled)"
                    class="ns-nav-section-title"
                >
                    SEGERA HADIR
                </div>
                <SidebarEntry
                    :item="item"
                    :active-path="route.path"
                    :expanded-groups="expandedGroups"
                    :show-labels="!collapsed || mobileOpen"
                    @toggle-group="toggleGroup"
                    @navigate="emit('close-mobile')"
                />
            </template>
        </nav>

        <div class="ns-sidebar-footer">
            <button
                type="button"
                class="ns-app-version"
                :aria-label="`Versi ${CURRENT_VERSION} — buka catatan rilis`"
                :title="`Versi ${CURRENT_VERSION} · Klik untuk lihat catatan rilis`"
                @click="showReleaseNotes = true"
            >
                {{ CURRENT_VERSION }}
            </button>
            <button
                type="button"
                class="ns-collapse-btn"
                :aria-label="collapsed ? 'Tampilkan label menu' : 'Sembunyikan menu ke ikon'"
                :title="collapsed ? 'Tampilkan label menu' : 'Sembunyikan menu (ikon saja)'"
                @click="emit('update:collapsed', !collapsed)"
            >
                <Icon
                    name="chevronRight"
                    :size="15"
                    :style="collapsed ? '' : 'transform: rotate(180deg)'"
                />
                <span v-if="!collapsed || mobileOpen">Sembunyikan</span>
            </button>
        </div>
    </aside>

    <ReleaseNotesModal :open="showReleaseNotes" @close="showReleaseNotes = false" />
</template>

<style scoped>
.ns-nav-section-title {
    margin: 12px 10px 4px;
    padding-top: 10px;
    border-top: 1px solid rgba(148, 197, 255, 0.14);
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: #6E87A8;
    text-transform: uppercase;
}

.ns-sidebar-footer {
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid rgba(148, 197, 255, 0.16);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.ns-app-version {
    color: #9CB2D1;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 6px;
    font-family: var(--font-mono, monospace);
    font-size: 0.78rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    padding: 4px 8px;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-app-version:hover {
    color: #FFFFFF;
    border-color: rgba(56, 189, 248, 0.45);
    background: rgba(56, 189, 248, 0.14);
}

.is-collapsed:not(.is-mobile-open) .ns-sidebar-footer {
    flex-direction: column;
    justify-content: center;
    gap: 6px;
}

.is-collapsed:not(.is-mobile-open) .ns-app-version {
    padding: 4px 6px;
    text-align: center;
}

.ns-collapse-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 34px;
    padding: 4px 10px;
    border: 1px solid rgba(148, 197, 255, 0.22);
    border-radius: 6px;
    background: rgba(56, 189, 248, 0.08);
    color: #CBD8EB;
    font: inherit;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-collapse-btn:hover {
    border-color: #38BDF8;
    color: #FFFFFF;
    background: rgba(56, 189, 248, 0.18);
}

.is-collapsed:not(.is-mobile-open) .ns-collapse-btn {
    width: 38px;
    padding: 0;
}

.ns-brand-logo {
    width: 182px;
    height: auto;
    max-height: 52px;
    flex: 0 1 182px;
    object-fit: contain;
    object-position: left center;
    filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.25));
}

.is-collapsed:not(.is-mobile-open) .ns-brand {
    justify-content: center;
    padding-inline: 0;
}

.is-collapsed:not(.is-mobile-open) .ns-brand-logo {
    width: 36px;
    height: 36px;
    flex: 0 0 36px;
    object-fit: contain;
    object-position: center;
}

/* Mobile backdrop (outside template) */
:deep(.ns-sidebar-backdrop) {
    position: fixed;
    inset: 0;
    z-index: var(--z-backdrop, 910);
    background: rgba(6, 12, 24, 0.52);
    backdrop-filter: blur(4px);
}

@media (min-width: 769px) {
    :deep(.ns-sidebar-backdrop) {
        display: none;
    }
}

/* Mobile sidebar styles */
@media (max-width: 768px) {
    .ns-sidebar {
        position: fixed !important;
        top: 0;
        left: 0;
        bottom: 0;
        z-index: var(--z-sidebar, 900);
        width: 272px !important;
        transform: translateX(-100%);
        transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .ns-sidebar.is-mobile-open {
        transform: translateX(0);
    }

    .ns-sidebar.is-collapsed {
        width: 272px !important;
    }

    .ns-sidebar.is-mobile-open .ns-nav-item {
        justify-content: flex-start;
    }

    .ns-sidebar.is-mobile-open .ns-collapse-btn {
        display: none;
    }

    .ns-sidebar.is-mobile-open .ns-brand-logo {
        width: 186px;
        height: auto;
        object-fit: contain;
    }
}
</style>
