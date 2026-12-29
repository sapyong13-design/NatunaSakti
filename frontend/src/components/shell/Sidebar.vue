<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useTheme } from '../../composables/useTheme'
import { useUiPrefs } from '../../composables/useUiPrefs'
import { CURRENT_VERSION } from '../../data/releaseNotes'
import Icon from '../Icon.vue'
import ReleaseNotesModal from './ReleaseNotesModal.vue'
import SidebarEntry from './SidebarEntry.vue'

const props = defineProps({
    items: { type: Array, required: true },
    collapsed: { type: Boolean, default: false },
    expandedGroups: { type: Object, required: true },
    mobileOpen: { type: Boolean, default: false },
    badges: { type: Object, default: () => ({}) }
})

const emit = defineEmits(['update:collapsed', 'toggleGroup', 'close-mobile'])

const route = useRoute()
const theme = useTheme()
const uiPrefs = useUiPrefs()
const uid = useId()

const brandLogoSrc = computed(() => {
    const variant = 'dark'
    return `${import.meta.env.BASE_URL}brand-logo-horizontal-${variant}.png?v=brand-2026b`
})

const collapsedLogoSrc = `${import.meta.env.BASE_URL}brand-logo-icon.png?v=brand-2026b`
const showReleaseNotes = ref(false)
const navRef = ref(null)
const navSlider = ref({ top: 0, height: 0, visible: false })
const navSliderGliding = ref(false)
let navGlideTimer = null
let navResizeObserver = null

function triggerNavGlide() {
    if (typeof window === 'undefined') return
    navSliderGliding.value = false
    window.clearTimeout(navGlideTimer)
    window.requestAnimationFrame(() => {
        navSliderGliding.value = true
        navGlideTimer = window.setTimeout(() => {
            navSliderGliding.value = false
        }, 230)
    })
}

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
    const moved = Math.abs(navSlider.value.top - top) > 2
    navSlider.value = { top, height, visible: true }
    if (moved) triggerNavGlide()
}

const navSliderStyle = computed(() => ({
    transform: `translateY(${navSlider.value.top}px)`,
    height: `${navSlider.value.height}px`,
    opacity: navSlider.value.visible ? 1 : 0
}))

const sidebarParallaxStyle = computed(() => ({
    '--nav-parallax': `${-Math.round((navSlider.value.top || 0) * 0.03)}px`,
    '--nav-compass-deg': `${(((navSlider.value.top || 0) * 0.08) % 24 - 12).toFixed(1)}deg`
}))

watch(
    [() => route.path, () => props.collapsed, () => props.mobileOpen, () => props.expandedGroups],
    () => { void syncNavSlider() },
    { deep: true }
)

function openReleaseNotesFromCmd() {
    showReleaseNotes.value = true
}

onMounted(() => {
    void syncNavSlider()
    if (typeof document !== 'undefined' && document.fonts?.ready) {
        document.fonts.ready.then(() => { void syncNavSlider() }).catch(() => {})
    }
    if (typeof ResizeObserver !== 'undefined' && navRef.value) {
        navResizeObserver = new ResizeObserver(() => { void syncNavSlider() })
        navResizeObserver.observe(navRef.value)
    }
    window.addEventListener('ns-open-release-notes', openReleaseNotesFromCmd)
})

onBeforeUnmount(() => {
    navResizeObserver?.disconnect()
    window.removeEventListener('ns-open-release-notes', openReleaseNotesFromCmd)
    if (typeof window !== 'undefined') window.clearTimeout(navGlideTimer)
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
        <div class="ns-sidebar-watermark" :style="sidebarParallaxStyle" aria-hidden="true">
            <svg viewBox="0 0 240 240" width="220" height="220">
                <defs>
                    <pattern :id="`ns-sidebar-dots-${uid}`" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
                        <circle cx="3" cy="3" r="1.35" fill="#38BDF8" />
                    </pattern>
                </defs>
                <polygon points="0,240 164,240 0,84" :fill="`url(#ns-sidebar-dots-${uid})`" opacity="0.28" />
                <g transform="translate(82 158)">
                    <circle
                        class="ns-wm-ring-outer ns-svg-ambient ns-svg-ambient-loop"
                        cx="0"
                        cy="0"
                        r="66"
                        fill="none"
                        stroke="#38BDF8"
                        stroke-width="1"
                        stroke-dasharray="18 10 5 10"
                    />
                    <circle
                        class="ns-wm-ring-inner ns-svg-ambient ns-svg-ambient-loop"
                        cx="0"
                        cy="0"
                        r="46"
                        fill="none"
                        stroke="#60A5FA"
                        stroke-width="1"
                        stroke-dasharray="28 6 4 6"
                    />
                    <line x1="-74" y1="0" x2="74" y2="0" stroke="#93C5FD" stroke-width="0.9" opacity="0.55" />
                    <line x1="0" y1="-74" x2="0" y2="74" stroke="#93C5FD" stroke-width="0.9" opacity="0.55" />
                    <polygon
                        class="ns-wm-star"
                        points="0,-54 6,-6 54,0 6,6 0,54 -6,6 -54,0 -6,-6"
                        fill="#38BDF8"
                        opacity="0.34"
                    />
                </g>
            </svg>
        </div>
        <div class="ns-brand">
            <img
                class="ns-brand-logo ns-brand-logo--main ns-brand-logo--wide"
                :src="brandLogoSrc"
                alt="Natuna Sakti"
                width="900"
                height="372"
            />
            <img
                class="ns-brand-logo ns-brand-logo--main ns-brand-logo--compact"
                :src="collapsedLogoSrc"
                alt="Natuna Sakti"
                width="256"
                height="256"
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
            <span class="ns-nav-slider" :class="{ 'is-gliding': navSliderGliding }" :style="navSliderStyle" aria-hidden="true" />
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
                    :badges="badges"
                    @toggle-group="toggleGroup"
                    @navigate="emit('close-mobile')"
                />
            </template>
        </nav>

        <div v-if="mobileOpen" class="ns-sidebar-mobile-prefs" aria-label="Pengaturan tampilan">
            <div class="ns-sidebar-pref-row">
                <span class="ns-sidebar-pref-label">Teks</span>
                <div class="ns-sidebar-pref-seg">
                    <button
                        type="button"
                        class="ns-sidebar-pref-btn"
                        :class="{ 'is-active': uiPrefs.textScale.value === 'normal' }"
                        @click="uiPrefs.setTextScale('normal')"
                    >Normal</button>
                    <button
                        type="button"
                        class="ns-sidebar-pref-btn"
                        :class="{ 'is-active': uiPrefs.textScale.value === 'comfort' }"
                        @click="uiPrefs.setTextScale('comfort')"
                    >Besar</button>
                </div>
            </div>
            <div class="ns-sidebar-pref-row">
                <span class="ns-sidebar-pref-label">Animasi</span>
                <button
                    type="button"
                    class="ns-sidebar-pref-toggle"
                    :class="{ 'is-on': uiPrefs.motionEnabled.value }"
                    @click="uiPrefs.toggleMotion()"
                >{{ uiPrefs.motionEnabled.value ? 'ON' : 'OFF' }}</button>
            </div>
        </div>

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
.ns-sidebar-mobile-prefs {
    display: none;
}

@media (max-width: 768px) {
    .ns-sidebar-mobile-prefs {
        display: grid;
        gap: 8px;
        margin: 8px 10px 4px;
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.12);
    }

    .ns-sidebar-pref-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }

    .ns-sidebar-pref-label {
        font-size: 0.78rem;
        font-weight: 600;
        color: rgba(226, 238, 255, 0.85);
    }

    .ns-sidebar-pref-seg {
        display: inline-flex;
        gap: 4px;
        padding: 2px;
        border-radius: 7px;
        background: rgba(15, 23, 42, 0.45);
    }

    .ns-sidebar-pref-btn,
    .ns-sidebar-pref-toggle {
        min-height: 36px;
        padding: 5px 11px;
        border-radius: 7px;
        border: 0;
        background: transparent;
        color: rgba(214, 228, 248, 0.85);
        font: inherit;
        font-size: 0.78rem;
        font-weight: 600;
        cursor: pointer;
    }

    .ns-sidebar-pref-btn.is-active,
    .ns-sidebar-pref-toggle.is-on {
        background: var(--p3-cyan, #38bdf8);
        color: #0b1628;
    }

    .ns-sidebar-pref-toggle:not(.is-on) {
        background: rgba(255, 255, 255, 0.12);
        color: rgba(226, 238, 255, 0.85);
    }
}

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
    transition: transform 240ms cubic-bezier(0.16, 1, 0.3, 1), height 240ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms ease;
}

.ns-nav-slider::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: inherit;
    pointer-events: none;
    transform-origin: center center;
}

.ns-nav-slider.is-gliding::after {
    animation: ns-slider-smear-y 220ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.ns-sidebar-watermark {
    position: absolute;
    left: -10px;
    bottom: 48px;
    pointer-events: none;
    z-index: 0;
    opacity: 0.09;
    transform: translateY(var(--nav-parallax, 0px));
    transition: transform 320ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease;
    overflow: hidden;
}

[data-mode="light"] .ns-sidebar-watermark {
    opacity: 0.1;
}

.ns-sidebar.is-collapsed .ns-sidebar-watermark {
    display: none;
    pointer-events: none;
}

.ns-wm-ring-outer {
    transform-box: fill-box;
    transform-origin: center;
    animation: ns-wm-spin-cw 95s linear infinite;
}

.ns-wm-ring-inner {
    transform-box: fill-box;
    transform-origin: center;
    animation: ns-wm-spin-ccw 60s linear infinite;
}

.ns-wm-star {
    transform-box: fill-box;
    transform-origin: center;
    transform: rotate(var(--nav-compass-deg, 0deg));
    transition: transform 420ms cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes ns-wm-spin-cw {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
}

@keyframes ns-wm-spin-ccw {
    from { transform: rotate(0deg); }
    to { transform: rotate(-360deg); }
}

@media (max-width: 768px) {
    .ns-wm-ring-outer,
    .ns-wm-ring-inner {
        animation: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .ns-wm-ring-outer,
    .ns-wm-ring-inner { animation: none; }
    .ns-wm-star { transition: none; }
}

html.ns-reduced-motion .ns-wm-ring-outer,
html.ns-reduced-motion .ns-wm-ring-inner {
    animation: none;
}

html.ns-reduced-motion .ns-wm-star {
    transition: none;
}

.ns-nav-section-title {
    margin: 12px 10px 4px;
    padding-top: 10px;
    border-top: 1px solid rgba(148, 197, 255, 0.14);
    font-size: 0.75rem;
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
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid transparent;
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
    border-color: rgba(148, 197, 255, 0.28);
    background: rgba(255, 255, 255, 0.08);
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
    font-size: 0.75rem;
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
    height: 32px;
    min-height: 0;
    padding: 0 9px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: #CBD8EB;
    font: inherit;
    font-size: 0.81rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-collapse-btn:hover {
    border-color: transparent;
    color: #FFFFFF;
    background: rgba(255, 255, 255, 0.08);
}

.is-collapsed:not(.is-mobile-open) .ns-collapse-btn {
    width: 48px;
    height: 34px;
    min-height: 0;
    padding: 0;
}

.ns-brand {
    position: relative;
}

.ns-brand-logo {
    width: 204px;
    height: auto;
    max-height: 84px;
    flex: 0 1 204px;
    object-fit: contain;
    object-position: left center;
    filter: drop-shadow(0 4px 12px rgba(0, 0, 0, 0.34));
    transition: opacity 190ms cubic-bezier(0.16, 1, 0.3, 1), transform 190ms cubic-bezier(0.16, 1, 0.3, 1);
}

.ns-brand-logo--compact {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 42px;
    height: 42px;
    flex: 0 0 42px;
    object-position: center;
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.84);
    pointer-events: none;
}

.is-collapsed:not(.is-mobile-open) .ns-brand {
    justify-content: center;
    padding-inline: 0;
    min-height: 54px;
}

.is-collapsed:not(.is-mobile-open) .ns-brand-logo--wide {
    opacity: 0;
    transform: translateX(-8px) scale(0.92);
    pointer-events: none;
}

.is-collapsed:not(.is-mobile-open) .ns-brand-logo--compact {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
}

.is-collapsed:not(.is-mobile-open) .ns-brand-logo--rail {
    display: none;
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
        z-index: 950;
        width: 272px !important;
        padding-bottom: calc(14px + env(safe-area-inset-bottom, 0px));
        transform: translateX(-100%);
        transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.25s ease;
    }

    .ns-sidebar.is-mobile-open {
        transform: translateX(0);
        box-shadow: 16px 0 42px rgba(4, 10, 22, 0.56);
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

<style>
.ns-sidebar-backdrop {
    position: fixed;
    inset: 0;
    z-index: 940;
    background: rgba(6, 12, 24, 0.58);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
}
@media (min-width: 769px) {
    .ns-sidebar-backdrop {
        display: none;
    }
}
</style>
