<script setup>
import { ref, reactive, onMounted, onUnmounted, provide, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useTheme } from '../composables/useTheme'
import { useToast } from '../composables/useToast'
import { useUiPrefs } from '../composables/useUiPrefs'
import Sidebar from '../components/shell/Sidebar.vue'
import TopBar from '../components/shell/TopBar.vue'
import ToastContainer from '../components/feedback/ToastContainer.vue'
import CommandPalette from '../components/shell/CommandPalette.vue'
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

onMounted(() => {
    mq = window.matchMedia('(max-width: 768px)')
    mq.addEventListener('change', onMqChange)
})

onUnmounted(() => {
    if (mq) mq.removeEventListener('change', onMqChange)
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
        <main id="main-content" class="ns-main" tabindex="-1">
            <TopBar
                :collapsed="collapsed"
                :mobile-menu-open="mobileMenuOpen"
                @toggle-collapse="collapsed = !collapsed"
                @toggle-menu="toggleMobileMenu"
            />
            <div class="ns-page">
                <slot />
            </div>
        </main>

        <ToastContainer :items="toast.state.items" @remove="removeToast" />
        <CommandPalette />
    </div>
</template>
