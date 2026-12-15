<script setup>
import { ref, reactive, onMounted, onUnmounted, provide, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTheme } from '../composables/useTheme'
import { useToast } from '../composables/useToast'
import { useUiPrefs } from '../composables/useUiPrefs'
import Sidebar from '../components/shell/Sidebar.vue'
import TopBar from '../components/shell/TopBar.vue'
import ToastContainer from '../components/feedback/ToastContainer.vue'
import CommandPalette from '../components/shell/CommandPalette.vue'
import MobileBottomNav from '../components/shell/MobileBottomNav.vue'
import Icon from '../components/Icon.vue'
import { SIDEBAR_ITEMS } from '../data/sidebarItems.js'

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
const routeLoading = ref(false)
let routeLoadTimer = null
let removeBeforeHook = null
let removeAfterHook = null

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
    showBackToTop.value = Math.max(pageY, mainY, winY) > 420
}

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

    removeBeforeHook = router.beforeEach((to, from) => {
        if (to.path !== from.path) {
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
    pageRef.value?.removeEventListener('scroll', updateScrollState)
    mainRef.value?.removeEventListener('scroll', updateScrollState)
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
        <div class="ns-c-hero-bg" />
        <Sidebar
            :items="SIDEBAR_ITEMS"
            :collapsed="collapsed"
            :expanded-groups="expandedGroups"
            :mobile-open="mobileMenuOpen"
            @update:collapsed="collapsed = $event"
            @toggle-group="toggleGroup"
            @close-mobile="mobileMenuOpen = false"
        />
        <main id="main-content" ref="mainRef" class="ns-main" tabindex="-1">
            <TopBar
                :collapsed="collapsed"
                :mobile-menu-open="mobileMenuOpen"
                @toggle-collapse="collapsed = !collapsed"
                @toggle-menu="toggleMobileMenu"
            />
            <div class="ns-route-progress-track" aria-hidden="true">
                <div v-if="routeLoading" class="ns-route-progress-bar" />
            </div>
            <div ref="pageRef" class="ns-page">
                <slot />
            </div>
        </main>

        <MobileBottomNav @open-menu="toggleMobileMenu" />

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
    height: 2px;
    margin-top: -2px;
    overflow: hidden;
    pointer-events: none;
    z-index: 45;
}

.ns-route-progress-bar {
    position: absolute;
    inset: 0;
    transform-origin: left center;
    background: var(--p3-slash-grad, linear-gradient(90deg, var(--p3-cyan, #38bdf8), var(--accent, #2563eb)));
    box-shadow: 0 0 8px rgba(56, 189, 248, 0.55);
    animation: ns-route-sweep 320ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

@media (prefers-reduced-motion: reduce) {
    .ns-route-progress-bar {
        animation: none;
        opacity: 0.7;
    }
}

:global(html.ns-reduced-motion) .ns-route-progress-bar {
    animation: none;
    opacity: 0.7;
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
    transition: transform 160ms ease, background-color 160ms ease, border-color 160ms ease;
}

.ns-back-to-top:hover {
    transform: translateY(-2px);
    background: var(--p3-cobalt, #1d4ed8);
    border-color: var(--p3-cyan, #38bdf8);
}

.ns-back-to-top:active {
    transform: scale(0.94);
}

@media (max-width: 768px) {
    .ns-back-to-top {
        right: calc(14px + env(safe-area-inset-right, 0px));
        bottom: calc(74px + env(safe-area-inset-bottom, 0px));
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
</style>
