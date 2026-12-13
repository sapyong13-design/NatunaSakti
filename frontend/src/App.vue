<script setup>
import AppShell from './layouts/AppShell.vue'
</script>

<template>
    <AppShell>
        <router-view v-slot="{ Component, route }">
            <Transition name="ns-p3-page" mode="out-in">
                <component :is="Component" :key="route.path" />
            </Transition>
        </router-view>
    </AppShell>
</template>
