<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const activeTab = ref('data')
const tabButtons = ref([])
const tabListRef = ref(null)
const tabSlider = ref({ left: 0, width: 0, visible: false })
let tabResizeObserver = null
const tabs = [
    { key: 'data', label: 'Data Perkara' },
    { key: 'leaderboard', label: 'Leaderboard' }
]

async function syncTabSlider() {
    await nextTick()
    const idx = tabs.findIndex(t => t.key === activeTab.value)
    const btn = tabButtons.value[idx]
    if (!btn) {
        tabSlider.value = { left: 0, width: 0, visible: false }
        return
    }
    const slantOffset = 9
    tabSlider.value = {
        left: btn.offsetLeft,
        width: Math.max(0, btn.offsetWidth - slantOffset),
        visible: true
    }
}

const tabSliderStyle = computed(() => ({
    transform: `translateX(${tabSlider.value.left}px)`,
    width: `${tabSlider.value.width}px`,
    opacity: tabSlider.value.visible ? 1 : 0
}))

watch(activeTab, () => { void syncTabSlider() })

onMounted(() => {
    void syncTabSlider()
    if (typeof document !== 'undefined' && document.fonts?.ready) {
        document.fonts.ready.then(() => { void syncTabSlider() }).catch(() => {})
    }
    if (typeof ResizeObserver !== 'undefined' && tabListRef.value) {
        tabResizeObserver = new ResizeObserver(() => { void syncTabSlider() })
        tabResizeObserver.observe(tabListRef.value)
    }
})

onBeforeUnmount(() => {
    tabResizeObserver?.disconnect()
})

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
        <div class="dashboard-tabs-bar">
            <div ref="tabListRef" class="dashboard-tab-list" role="tablist" aria-label="Tampilan dashboard">
                <span class="dashboard-tab-slider" :style="tabSliderStyle" aria-hidden="true" />
                <button v-for="(tab, index) in tabs" :id="`dashboard-tab-${tab.key}`" :key="tab.key" :ref="el => tabButtons[index] = el"
                    type="button" role="tab" :aria-selected="activeTab === tab.key"
                    :aria-controls="`dashboard-panel-${tab.key}`" :tabindex="activeTab === tab.key ? 0 : -1"
                    @click="activeTab = tab.key" @keydown="onTabKeydown($event, index)">{{ tab.label }}</button>
            </div>
            <div v-if="$slots.actions" class="dashboard-tabs-actions">
                <slot name="actions" :active-tab="activeTab" />
            </div>
        </div>
        <section v-for="tab in tabs" :id="`dashboard-panel-${tab.key}`" :key="tab.key"
            role="tabpanel" :aria-labelledby="`dashboard-tab-${tab.key}`" :hidden="activeTab !== tab.key" tabindex="0">
            <slot :name="tab.key" />
        </section>
    </div>
</template>

<style scoped>
.dashboard-tabs-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 18px;
    border-bottom: 2px solid var(--border);
}
.dashboard-tab-list { position: relative; display: flex; gap: 6px; }
.dashboard-tabs-actions { display: flex; align-items: center; gap: 8px; padding-bottom: 4px; }
.dashboard-tab-slider {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    clip-path: polygon(1px 0, 100% 0, calc(100% - 1px) 100%, 0 100%);
    background: var(--p3-cyan, #38bdf8);
    box-shadow: 0 -1px 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 45%, transparent);
    pointer-events: none;
    z-index: 2;
    transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;
}
.dashboard-tab-list button {
    position: relative;
    z-index: 1;
    font-family: var(--font-display);
    font-size: 0.96rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--text-2);
    background: transparent;
    border: 0;
    padding: 10px 18px;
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
    display: none;
}
[role="tabpanel"]:not([hidden]) {
    animation: ns-p3-tab-in 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
.dashboard-tab-list button:focus-visible, [role="tabpanel"]:focus-visible { outline: 2px solid var(--p3-cyan, var(--accent)); outline-offset: 3px; }
[hidden] { display: none !important; }

@media (max-width: 768px) {
    .dashboard-tabs-bar {
        flex-wrap: nowrap;
        gap: 8px;
        margin-bottom: 12px;
    }
    .dashboard-tab-list {
        flex: 1 1 auto;
        min-width: 0;
        flex-wrap: nowrap;
        overflow-x: auto;
        scrollbar-width: none;
        -webkit-overflow-scrolling: touch;
        scroll-snap-type: x proximity;
        -webkit-mask-image: linear-gradient(to right, #000 90%, transparent 100%);
        mask-image: linear-gradient(to right, #000 90%, transparent 100%);
    }
    .dashboard-tab-list::-webkit-scrollbar {
        display: none;
    }
    .dashboard-tab-list button {
        min-height: 0;
        padding: 8px 14px;
        font-size: 0.88rem;
        white-space: nowrap;
        scroll-snap-align: start;
    }
}

@media (orientation: landscape) and (max-height: 500px) {
    .dashboard-tabs-bar {
        margin-bottom: 10px;
    }
    .dashboard-tab-list button {
        min-height: 0;
        padding: 6px 13px;
        font-size: 0.84rem;
    }
}
</style>
