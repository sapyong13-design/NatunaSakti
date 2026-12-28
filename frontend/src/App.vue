<script setup>
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppShell from './layouts/AppShell.vue'

const ROUTE_ORDER = [
    '/data',
    '/realisasi-anggaran',
    '/monitoring-eis',
    '/si-cepu',
    '/monitor-sinkron',
    '/bulanan',
    '/mingguan',
    '/kasir'
]

function routeOrderIndex(path) {
    return ROUTE_ORDER.findIndex(prefix => path === prefix || path.startsWith(`${prefix}/`))
}

const route = useRoute()
const pageDir = ref('forward')

watch(
    () => route.path,
    (to, from) => {
        const toIdx = routeOrderIndex(to || '')
        const fromIdx = routeOrderIndex(from || '')
        if (toIdx !== -1 && fromIdx !== -1 && toIdx !== fromIdx) {
            pageDir.value = toIdx < fromIdx ? 'back' : 'forward'
        } else {
            pageDir.value = 'forward'
        }
    }
)
</script>

<template>
    <AppShell>
        <router-view v-slot="{ Component, route: currentRoute }">
            <Transition :name="pageDir === 'back' ? 'ns-p3-page-back' : 'ns-p3-page'" mode="out-in">
                <component :is="Component" :key="currentRoute.path" />
            </Transition>
        </router-view>
    </AppShell>
</template>
