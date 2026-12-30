<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, provide, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTheme } from '../composables/useTheme'
import { useToast } from '../composables/useToast'
import { useUiPrefs } from '../composables/useUiPrefs'
import Sidebar from '../components/shell/Sidebar.vue'
import TopBar from '../components/shell/TopBar.vue'
import ToastContainer from '../components/feedback/ToastContainer.vue'
import CommandPalette from '../components/shell/CommandPalette.vue'
import MobileBottomNav from '../components/shell/MobileBottomNav.vue'
import AmbientCausticsCanvas from '../components/art/AmbientCausticsCanvas.vue'
import Icon from '../components/Icon.vue'
import { SIDEBAR_ITEMS } from '../data/sidebarItems.js'
import { getSiCepuBadgeSummary } from '../lib/sicepuApi'

const SIDEBAR_COLLAPSED_KEY = 'ns-sidebar-collapsed'

function readInitialCollapsed() {
    if (typeof window === 'undefined') return false
    const saved = window.localStorage?.getItem(SIDEBAR_COLLAPSED_KEY)
    if (saved === '1' || saved === 'true') return true
    if (saved === '0' || saved === 'false') return false
    return window.matchMedia?.('(max-width: 1024px) and (min-width: 769px)').matches || false
}

const theme = useTheme()
const toast = useToast()
const uiPrefs = useUiPrefs()
provide('sicepuMotionEnabled', uiPrefs.motionEnabled)

const collapsed = ref(readInitialCollapsed())
const mobileMenuOpen = ref(false)
const expandedGroups = reactive({
    monitoring: true
})
const route = useRoute()
const router = useRouter()
const pageRef = ref(null)
const mainRef = ref(null)
const showBackToTop = ref(false)
const headerScrolled = ref(false)
const routeLoading = ref(false)
const routeDir = ref('forward')
const ROUTE_ORDER = ['/data', '/realisasi-anggaran', '/monitoring-eis', '/si-cepu', '/monitor-sinkron', '/bulanan', '/mingguan', '/kasir']
function routeIdx(path) {
    return ROUTE_ORDER.findIndex(prefix => path === prefix || path.startsWith(`${prefix}/`))
}
const sicepuBadge = ref(null)
const waBannerDismissed = ref(false)
let sicepuBadgeTimer = null
let routeLoadTimer = null
let removeBeforeHook = null
let removeAfterHook = null

const activePageTitle = computed(() => {
    const path = String(route.path || '')
    const jenis = route.params?.jenis
        ? String(route.params.jenis).charAt(0).toUpperCase() + String(route.params.jenis).slice(1)
        : ''
    if (path.startsWith('/realisasi-anggaran')) return 'Realisasi Anggaran'
    if (path.startsWith('/monitoring-eis')) return 'Monitoring EIS'
    if (path.startsWith('/si-cepu')) return 'Si Cepu'
    if (path.startsWith('/monitor-sinkron')) return 'Monitoring Sinkron'
    if (path.startsWith('/bulanan')) return jenis ? `Laporan Bulanan · ${jenis}` : 'Laporan Bulanan'
    if (path.startsWith('/mingguan')) return jenis ? `Laporan Mingguan · ${jenis}` : 'Laporan Mingguan'
    if (path.startsWith('/kasir/rekap')) return 'Rekap Excel Kasir'
    if (path.startsWith('/kasir')) return 'Template Kasir'
    if (path.startsWith('/data')) return 'Dashboard Perkara'
    return ''
})

async function refreshSiCepuBadge() {
    try {
        sicepuBadge.value = await getSiCepuBadgeSummary()
    } catch {
        // Ignore transient offline or test-mode errors on background shell poll.
    }
}

const navBadges = computed(() => {
    const info = sicepuBadge.value
    if (!info) return {}
    if (info.waAlert) {
        return {
            'si-cepu': {
                text: 'WA!',
                tone: 'danger',
                title: 'Sesi Bot WhatsApp terputus atau konflik'
            },
            monitoring: { dot: 'danger', title: 'Perhatian: koneksi WhatsApp Si Cepu' }
        }
    }
    if ((info.todayFindingsCases || 0) > 0) {
        return {
            'si-cepu': {
                text: String(info.todayFindingsCases),
                tone: 'warn',
                title: `${info.todayFindingsCases} perkara sidang hari ini ada temuan`
            },
            monitoring: { dot: 'warn', title: `${info.todayFindingsCases} temuan Si Cepu hari ini` }
        }
    }
    if (info.botHealth === 'healthy') {
        return {
            'si-cepu': {
                dot: 'success',
                title: 'Bot WA Si Cepu aktif & sehat (0 temuan hari ini)'
            },
            monitoring: { dot: 'success', title: 'Bot WA Si Cepu aktif & sehat' }
        }
    }
    return {
        'si-cepu': {
            dot: 'warn',
            title: 'Bot WA Si Cepu mode pantau / belum terhubung'
        }
    }
})

watch(collapsed, val => {
    if (typeof window !== 'undefined') {
        window.localStorage?.setItem(SIDEBAR_COLLAPSED_KEY, val ? '1' : '0')
    }
})

function revealActive(items, path) {
    return items.some(item => {
        if (item.disabled) return false
        if (!item.children) return item.to === path
        if (!revealActive(item.children, path)) return false
        expandedGroups[item.id] = true
        return true
    })
}

watch(() => route.path, path => revealActive(SIDEBAR_ITEMS, path), { immediate: true })

let mq = null
function onMqChange(e) {
    if (!e.matches) mobileMenuOpen.value = false
}

function updateScrollState() {
    const pageY = pageRef.value?.scrollTop || 0
    const mainY = mainRef.value?.scrollTop || 0
    const winY = window.scrollY || window.pageYOffset || 0
    const maxY = Math.max(pageY, mainY, winY)
    showBackToTop.value = maxY > 420
    headerScrolled.value = maxY > 68
}

function syncTabVisibility() {
    if (typeof document === 'undefined') return
    document.documentElement.classList.toggle('ns-tab-hidden', Boolean(document.hidden))
}

watch(() => sicepuBadge.value?.waAlertReason, () => {
    waBannerDismissed.value = false
})

watch(() => route.path, () => {
    headerScrolled.value = false
})

function scrollToTop() {
    const behavior = uiPrefs.motionEnabled.value ? 'smooth' : 'auto'
    pageRef.value?.scrollTo?.({ top: 0, behavior })
    mainRef.value?.scrollTo?.({ top: 0, behavior })
    window.scrollTo?.({ top: 0, behavior })
}

onMounted(() => {
    mq = window.matchMedia('(max-width: 768px)')
    mq.addEventListener('change', onMqChange)
    window.addEventListener('scroll', updateScrollState, { passive: true })
    pageRef.value?.addEventListener('scroll', updateScrollState, { passive: true })
    mainRef.value?.addEventListener('scroll', updateScrollState, { passive: true })
    syncTabVisibility()
    document.addEventListener('visibilitychange', syncTabVisibility)
    void refreshSiCepuBadge()
    window.addEventListener('sicepu-updated', refreshSiCepuBadge)
    sicepuBadgeTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
            void refreshSiCepuBadge()
        }
    }, 60000)

    removeBeforeHook = router.beforeEach((to, from) => {
        if (to.path !== from.path) {
            const ti = routeIdx(to.path)
            const fi = routeIdx(from.path)
            routeDir.value = ti !== -1 && fi !== -1 && ti < fi ? 'back' : 'forward'
            if (routeLoadTimer) clearTimeout(routeLoadTimer)
            routeLoading.value = true
        }
    })
    removeAfterHook = router.afterEach(() => {
        if (routeLoadTimer) clearTimeout(routeLoadTimer)
        routeLoadTimer = setTimeout(() => {
            routeLoading.value = false
            routeLoadTimer = null
        }, 280)
    })
})

onUnmounted(() => {
    if (mq) mq.removeEventListener('change', onMqChange)
    window.removeEventListener('scroll', updateScrollState)
    window.removeEventListener('sicepu-updated', refreshSiCepuBadge)
    document.removeEventListener('visibilitychange', syncTabVisibility)
    document.documentElement.classList.remove('ns-tab-hidden')
    pageRef.value?.removeEventListener('scroll', updateScrollState)
    mainRef.value?.removeEventListener('scroll', updateScrollState)
    if (sicepuBadgeTimer) clearInterval(sicepuBadgeTimer)
    if (routeLoadTimer) clearTimeout(routeLoadTimer)
    removeBeforeHook?.()
    removeAfterHook?.()
})

function toggleGroup(id) {
    expandedGroups[id] = !expandedGroups[id]
}

function toggleMobileMenu() {
    mobileMenuOpen.value = !mobileMenuOpen.value
}

function removeToast(id) {
    toast.remove(id)
}
</script>

<template>
    <div class="ns-app ns-skin-c" :data-mode="theme.mode.value">
        <a class="sr-only sr-only-focusable" href="#main-content">Lewati ke konten utama</a>
        <AmbientCausticsCanvas />
        <Sidebar
            :items="SIDEBAR_ITEMS"
            :collapsed="collapsed"
            :expanded-groups="expandedGroups"
            :mobile-open="mobileMenuOpen"
            :badges="navBadges"
            @update:collapsed="collapsed = $event"
            @toggle-group="toggleGroup"
            @close-mobile="mobileMenuOpen = false"
        />
        <main id="main-content" ref="mainRef" class="ns-main" tabindex="-1">
            <TopBar
                :collapsed="collapsed"
                :mobile-menu-open="mobileMenuOpen"
                :scrolled="headerScrolled"
                :page-title="activePageTitle"
                @toggle-collapse="collapsed = !collapsed"
                @toggle-menu="toggleMobileMenu"
            />
            <div class="ns-route-progress-track" aria-hidden="true">
                <div v-if="routeLoading" class="ns-route-progress-bar" :class="`is-${routeDir}`" />
                <div v-if="routeLoading" class="ns-route-guillotine" :class="`is-${routeDir}`" />
            </div>
            <div
                v-if="sicepuBadge?.waAlert && !waBannerDismissed"
                class="ns-wa-alert-bar"
                role="alert"
            >
                <div class="ns-wa-alert-text">
                    <strong>Perhatian Bot WA Si Cepu:</strong>
                    <span>{{ sicepuBadge.waAlertReason || 'Sesi WhatsApp terputus / perlu ditautkan ulang.' }}</span>
                </div>
                <div class="ns-wa-alert-actions">
                    <button type="button" class="ns-wa-alert-cta" @click="router.push('/si-cepu')">
                        Buka Pengaturan WA →
                    </button>
                    <button
                        type="button"
                        class="ns-wa-alert-close"
                        aria-label="Tutup peringatan sementara"
                        @click="waBannerDismissed = true"
                    >
                        ×
                    </button>
                </div>
            </div>
            <div ref="pageRef" class="ns-page">
                <slot />
            </div>
        </main>

        <MobileBottomNav :items="SIDEBAR_ITEMS" :badges="navBadges" @open-menu="toggleMobileMenu" />

        <Transition name="ns-pop">
            <button
                v-if="showBackToTop"
                type="button"
                class="ns-back-to-top"
                aria-label="Kembali ke atas"
                title="Kembali ke atas"
                @click="scrollToTop"
            >
                <Icon name="arrowUp" :size="17" />
            </button>
        </Transition>

        <ToastContainer :items="toast.state.items" @remove="removeToast" />
        <CommandPalette />
    </div>
</template>

<style scoped>
@keyframes ns-route-sweep {
    0% {
        transform: translateX(-35%) scaleX(0.25);
        opacity: 0.9;
    }
    55% {
        transform: translateX(30%) scaleX(0.75);
        opacity: 1;
    }
    100% {
        transform: translateX(100%) scaleX(0.35);
        opacity: 0;
    }
}

.ns-route-progress-track {
    position: relative;
    width: 100%;
    height: 3px;
    margin-top: -2px;
    overflow: visible;
    pointer-events: none;
    z-index: 45;
}

.ns-route-progress-bar {
    position: absolute;
    inset: 0;
    transform-origin: left center;
    background: var(--p3-slash-grad, linear-gradient(90deg, var(--p3-cyan, #38bdf8), var(--accent, #2563eb)));
    box-shadow: 0 0 10px rgba(56, 189, 248, 0.72);
    animation: ns-route-sweep 240ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.ns-route-progress-bar.is-back {
    animation-direction: reverse;
}

.ns-route-guillotine {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 6px;
    overflow: hidden;
    pointer-events: none;
}

.ns-route-guillotine::before,
.ns-route-guillotine::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    pointer-events: none;
}

.ns-route-guillotine::before {
    width: 140px;
    background: linear-gradient(125deg, transparent 10%, rgba(29, 78, 216, 0.10) 45%, rgba(56, 189, 248, 0.16) 75%, transparent 92%);
    clip-path: polygon(22% 0, 100% 0, 78% 100%, 0 100%);
    animation: ns-guillotine-fwd 240ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.ns-route-guillotine::after {
    width: 6px;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.78), rgba(56, 189, 248, 0.65), transparent);
    transform: skewX(-24deg);
    animation: ns-guillotine-fwd 240ms 20ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.ns-route-guillotine.is-back::before,
.ns-route-guillotine.is-back::after {
    animation-name: ns-guillotine-back;
}

@keyframes ns-guillotine-fwd {
    0% { transform: translateX(-220px) skewX(-24deg); opacity: 0.95; }
    100% { transform: translateX(115vw) skewX(-24deg); opacity: 0; }
}

@keyframes ns-guillotine-back {
    0% { transform: translateX(115vw) skewX(-24deg); opacity: 0.95; }
    100% { transform: translateX(-220px) skewX(-24deg); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
    .ns-route-progress-bar {
        animation: none;
        opacity: 0.7;
    }
    .ns-route-guillotine {
        display: none;
    }
}

html.ns-reduced-motion .ns-route-progress-bar {
    animation: none;
    opacity: 0.7;
}

html.ns-reduced-motion .ns-route-guillotine {
    display: none;
}

.ns-back-to-top {
    position: fixed;
    right: calc(20px + env(safe-area-inset-right, 0px));
    bottom: calc(22px + env(safe-area-inset-bottom, 0px));
    z-index: 94;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    min-height: 0;
    border-radius: 999px;
    border: 1px solid rgba(56, 189, 248, 0.36);
    background: rgba(12, 27, 51, 0.9);
    color: #f0f9ff;
    box-shadow: 0 8px 20px rgba(5, 11, 24, 0.34);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    cursor: pointer;
    transition: transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), background-color 160ms ease, border-color 160ms ease, box-shadow 180ms ease;
}

.ns-back-to-top :deep(svg) {
    transition: transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}

.ns-back-to-top:hover {
    background: var(--p3-cobalt, #1d4ed8);
    border-color: var(--p3-cyan, #38bdf8);
    box-shadow: 0 12px 24px -6px rgba(2, 132, 199, 0.45);
}

.ns-back-to-top:hover :deep(svg) {
    transform: translateY(-2px);
}

.ns-back-to-top:active {
    transform: scale(0.94);
}

@media (max-width: 768px) {
    .ns-back-to-top {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        background: rgba(12, 27, 51, 0.96);
        right: calc(14px + env(safe-area-inset-right, 0px));
        bottom: calc(80px + env(safe-area-inset-bottom, 0px));
    }
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-back-to-top {
        width: 36px;
        height: 36px;
        right: calc(14px + env(safe-area-inset-right, 0px));
        bottom: calc(14px + env(safe-area-inset-bottom, 0px));
    }
}

.ns-wa-alert-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin: 8px 16px 0;
    padding: 9px 14px;
    border-radius: 10px;
    border: 1px solid rgba(220, 38, 38, 0.35);
    background: rgba(254, 242, 242, 0.96);
    color: #991b1b;
    font-size: 13px;
}

.ns-wa-alert-text {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}

.ns-wa-alert-actions {
    display: flex;
    align-items: center;
    gap: 8px;
}

.ns-wa-alert-cta {
    padding: 5px 11px;
    border-radius: 7px;
    border: 1px solid rgba(185, 28, 28, 0.45);
    background: #dc2626;
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
}

.ns-wa-alert-cta:hover {
    background: #b91c1c;
}

.ns-wa-alert-close {
    width: 26px;
    height: 26px;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: #991b1b;
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
}

.ns-wa-alert-close:hover {
    background: rgba(220, 38, 38, 0.12);
}

[data-mode="dark"] .ns-wa-alert-bar {
    background: rgba(127, 29, 29, 0.32);
    border-color: rgba(248, 113, 113, 0.4);
    color: #fecaca;
}

[data-mode="dark"] .ns-wa-alert-close {
    color: #fecaca;
}
</style>
