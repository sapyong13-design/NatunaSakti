<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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
    return `${import.meta.env.BASE_URL}brand-logo-horizontal-${variant}.png?v=brand-2026b`
})

const collapsedLogoSrc = `${import.meta.env.BASE_URL}brand-logo-icon.png?v=brand-2026b`
const showReleaseNotes = ref(false)
const navRef = ref(null)
const navSlider = ref({ top: 0, height: 0, visible: false })
let navResizeObserver = null

async function syncNavSlider() {
    await nextTick()
    const navEl = navRef.value
    if (!navEl) {
        navSlider.value = { top: 0, height: 0, visible: false }
        return
    }
    const leaf = navEl.querySelector('.ns-nav-item.is-active:not(.ns-nav-branch)')
    const target = leaf || navEl.querySelector('.ns-nav-item.is-active')
    if (!target) {
        navSlider.value = { top: 0, height: 0, visible: false }
        return
    }
    const navRect = navEl.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    const pad = 7
    const top = Math.max(0, targetRect.top - navRect.top + navEl.scrollTop + pad)
    const height = Math.max(16, targetRect.height - pad * 2)
    navSlider.value = { top, height, visible: true }
}

const navSliderStyle = computed(() => ({
    transform: `translateY(${navSlider.value.top}px)`,
    height: `${navSlider.value.height}px`,
    opacity: navSlider.value.visible ? 1 : 0
}))

watch(
    [() => route.path, () => props.collapsed, () => props.mobileOpen, () => props.expandedGroups],
    () => { void syncNavSlider() },
    { deep: true }
)

onMounted(() => {
    void syncNavSlider()
    if (typeof document !== 'undefined' && document.fonts?.ready) {
        document.fonts.ready.then(() => { void syncNavSlider() }).catch(() => {})
    }
    if (typeof ResizeObserver !== 'undefined' && navRef.value) {
        navResizeObserver = new ResizeObserver(() => { void syncNavSlider() })
        navResizeObserver.observe(navRef.value)
    }
})

onBeforeUnmount(() => {
    navResizeObserver?.disconnect()
})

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
                class="ns-brand-logo ns-brand-logo--main"
                :src="collapsed && !mobileOpen ? collapsedLogoSrc : brandLogoSrc"
                alt="Natuna Sakti"
                width="900"
                height="372"
            />
            <img
                class="ns-brand-logo ns-brand-logo--rail"
                :src="collapsedLogoSrc"
                alt="Natuna Sakti"
                width="48"
                height="48"
            />
        </div>

        <nav ref="navRef" class="ns-nav" aria-label="Navigasi utama">
            <span class="ns-nav-slider" :style="navSliderStyle" aria-hidden="true" />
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
                <span class="ns-ver-dot" aria-hidden="true" />
                <span>{{ CURRENT_VERSION }}</span>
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
.ns-nav-slider {
    position: absolute;
    left: 2px;
    top: 0;
    width: 3px;
    border-radius: 3px;
    background: #38BDF8;
    box-shadow: 0 0 10px rgba(56, 189, 248, 0.72);
    pointer-events: none;
    z-index: 4;
    transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1), height 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;
}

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
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    min-height: 0;
    color: #CBD8EB;
    background: rgba(56, 189, 248, 0.08);
    border: 1px solid rgba(148, 197, 255, 0.22);
    border-radius: 8px;
    font-family: var(--font-mono);
    font-size: 0.76rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    padding: 0 9px;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-ver-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #38BDF8;
    box-shadow: 0 0 6px rgba(56, 189, 248, 0.65);
    flex-shrink: 0;
}

.ns-app-version:hover {
    color: #FFFFFF;
    border-color: #38BDF8;
    background: rgba(56, 189, 248, 0.18);
}

.is-collapsed:not(.is-mobile-open) .ns-sidebar-footer {
    flex-direction: column;
    justify-content: center;
    gap: 6px;
}

.is-collapsed:not(.is-mobile-open) .ns-app-version {
    width: 48px;
    height: 28px;
    min-height: 0;
    padding: 0;
    justify-content: center;
    font-size: 0.68rem;
    letter-spacing: -0.02em;
    border-radius: 6px;
    text-align: center;
}

.is-collapsed:not(.is-mobile-open) .ns-ver-dot {
    display: none;
}

.ns-collapse-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    min-height: 0;
    padding: 0 10px;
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
    width: 48px;
    height: 34px;
    min-height: 0;
    padding: 0;
}

.ns-brand-logo {
    width: 204px;
    height: auto;
    max-height: 84px;
    flex: 0 1 204px;
    object-fit: contain;
    object-position: left center;
    filter: drop-shadow(0 4px 12px rgba(0, 0, 0, 0.34));
}

.is-collapsed:not(.is-mobile-open) .ns-brand {
    justify-content: center;
    padding-inline: 0;
}

.is-collapsed:not(.is-mobile-open) .ns-brand-logo {
    width: 42px;
    height: 42px;
    flex: 0 0 42px;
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
        width: 204px;
        height: auto;
        max-height: 84px;
        object-fit: contain;
    }
}

.ns-brand-logo--rail {
    display: none;
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-sidebar {
        position: static !important;
        width: calc(54px + env(safe-area-inset-left, 0px)) !important;
        min-width: calc(54px + env(safe-area-inset-left, 0px)) !important;
        padding: 8px 6px 8px calc(6px + env(safe-area-inset-left, 0px)) !important;
        transform: none !important;
        height: 100dvh;
    }

    :deep(.ns-sidebar-backdrop) {
        display: none !important;
    }

    .ns-brand {
        justify-content: center;
        padding: 2px 0 8px !important;
        margin-bottom: 6px !important;
    }

    .ns-brand-logo--main {
        display: none !important;
    }

    .ns-brand-logo--rail {
        display: block !important;
        width: 34px !important;
        height: 34px !important;
        flex: 0 0 34px;
        object-fit: contain;
    }

    .ns-nav {
        gap: 4px;
    }

    .ns-nav-section-title,
    .ns-nav-label,
    .ns-group-chevron,
    .ns-nav-badge,
    .ns-app-version,
    .ns-collapse-btn {
        display: none !important;
    }

    .ns-nav-item {
        justify-content: center !important;
        padding: 8px 0 !important;
        min-height: 36px;
    }

    .ns-nav-group-children {
        padding-left: 0 !important;
        gap: 3px;
    }

    .ns-sidebar-footer {
        display: none;
    }
}
</style>
