<script setup>
import { ref, nextTick } from 'vue'

const activeTab = ref('data')
const tabButtons = ref([])
const tabs = [
    { key: 'data', label: 'Data Perkara' },
    { key: 'leaderboard', label: 'Leaderboard Hakim' }
]

async function onTabKeydown(event, index) {
    let target
    if (event.key === 'ArrowRight') target = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') target = (index + tabs.length - 1) % tabs.length
    else if (event.key === 'Home') target = 0
    else if (event.key === 'End') target = tabs.length - 1
    else return
    event.preventDefault()
    activeTab.value = tabs[target].key
    await nextTick()
    tabButtons.value[target]?.focus()
}
</script>

<template>
    <div class="dashboard-tabs">
        <div class="dashboard-tab-list" role="tablist" aria-label="Tampilan dashboard">
            <button v-for="(tab, index) in tabs" :id="`dashboard-tab-${tab.key}`" :key="tab.key" :ref="el => tabButtons[index] = el"
                type="button" role="tab" :aria-selected="activeTab === tab.key"
                :aria-controls="`dashboard-panel-${tab.key}`" :tabindex="activeTab === tab.key ? 0 : -1"
                @click="activeTab = tab.key" @keydown="onTabKeydown($event, index)">{{ tab.label }}</button>
        </div>
        <section v-for="tab in tabs" :id="`dashboard-panel-${tab.key}`" :key="tab.key"
            role="tabpanel" :aria-labelledby="`dashboard-tab-${tab.key}`" :hidden="activeTab !== tab.key" tabindex="0">
            <slot :name="tab.key" />
        </section>
    </div>
</template>

<style scoped>
.dashboard-tab-list { display: flex; gap: 6px; margin-bottom: 20px; border-bottom: 2px solid var(--border); }
.dashboard-tab-list button {
    position: relative;
    font-family: var(--font-display, 'Barlow Semi Condensed', 'IBM Plex Sans', sans-serif);
    font-size: 1rem;
    font-weight: 700;
    color: var(--text-2);
    background: transparent;
    border: 0;
    padding: 10px 20px;
    cursor: pointer;
    clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%);
    transition: background 170ms var(--p3-ease, ease), color 170ms var(--p3-ease, ease), transform 140ms var(--p3-ease, ease);
}
.dashboard-tab-list button::after {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 0;
    height: 2px;
    background: var(--p3-cyan, #38bdf8);
    transform: scaleX(0);
    transform-origin: left center;
    transition: transform 200ms var(--p3-ease, ease);
}
.dashboard-tab-list button:hover:not([aria-selected="true"]) {
    background: var(--p3-cobalt-soft, var(--accent-soft));
    color: var(--text);
}
.dashboard-tab-list button[aria-selected="true"] {
    background: var(--p3-slash-grad, var(--accent));
    color: #fff;
}
.dashboard-tab-list button[aria-selected="true"]::after {
    transform: scaleX(1);
}
[role="tabpanel"]:not([hidden]) {
    animation: ns-p3-tab-in 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
.dashboard-tab-list button:focus-visible, [role="tabpanel"]:focus-visible { outline: 2px solid var(--p3-cyan, var(--accent)); outline-offset: 3px; }
[hidden] { display: none !important; }
</style>
