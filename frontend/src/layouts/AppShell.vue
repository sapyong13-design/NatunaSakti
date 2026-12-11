<script setup>
import { ref, reactive, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useTheme } from '../composables/useTheme'
import { useToast } from '../composables/useToast'
import Sidebar from '../components/shell/Sidebar.vue'
import TopBar from '../components/shell/TopBar.vue'
import ToastContainer from '../components/feedback/ToastContainer.vue'
import CommandPalette from '../components/shell/CommandPalette.vue'
import { SIDEBAR_ITEMS } from '../data/sidebarItems.js'

const theme = useTheme()
const toast = useToast()
const collapsed = ref(false)
const mobileMenuOpen = ref(false)
const expandedGroups = reactive({})
const route = useRoute()

function revealActive(items, path) {
    return items.some(item => {
        if (!item.children) return item.to === path
        if (!revealActive(item.children, path)) return false
        expandedGroups[item.id] = true
        return true
    })
}

watch(() => route.path, path => revealActive(SIDEBAR_ITEMS, path), { immediate: true })

let mq = null
function onMqChange(e) {
    if (e.matches) collapsed.value = true
}

onMounted(() => {
    mq = window.matchMedia('(max-width: 768px)')
    if (mq.matches) collapsed.value = true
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

// Close mobile menu when clicking outside
function handleBackdropClick() {
    mobileMenuOpen.value = false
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
            <TopBar :mobile-menu-open="mobileMenuOpen" @toggle-menu="toggleMobileMenu" />
            <div class="ns-page">
                <slot />
            </div>
        </main>

        <ToastContainer :items="toast.state.items" @remove="removeToast" />
        <CommandPalette />
    </div>
</template>
