<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { formatPartyText } from '../../lib/sicepuFormat'
import Icon from '../Icon.vue'

defineProps({
    items: { type: Array, default: () => [] }
})

const emit = defineEmits(['close', 'clear'])

const router = useRouter()
const open = ref(false)
const isMobile = ref(typeof window !== 'undefined' ? window.innerWidth <= 640 : false)
const sheetDragY = ref(0)
let dragStartY = 0
let isDragging = false
let mq = null
let prevBodyOverflow = ''

function onMqChange(e) {
    isMobile.value = e.matches
}

function closeDropdown() {
    open.value = false
    sheetDragY.value = 0
    emit('close')
}

function openItem(item) {
    closeDropdown()
    if (item?.id) {
        router.push({ name: 'Data', query: { perkara: item.id } })
    } else if (item?.nomor_perkara) {
        router.push({ name: 'Data', query: { q: item.nomor_perkara } })
    }
}

function onKeydown(e) {
    if (e.key === 'Escape' && open.value) {
        closeDropdown()
    }
}

function onSheetTouchStart(e) {
    if (!isMobile.value) return
    dragStartY = e.touches?.[0]?.clientY || 0
    isDragging = true
    sheetDragY.value = 0
}

function onSheetTouchMove(e) {
    if (!isDragging || !isMobile.value) return
    const curY = e.touches?.[0]?.clientY || 0
    const delta = curY - dragStartY
    sheetDragY.value = delta > 0 ? delta : 0
}

function onSheetTouchEnd() {
    if (!isDragging) return
    isDragging = false
    if (sheetDragY.value > 72) {
        closeDropdown()
    } else {
        sheetDragY.value = 0
    }
}

const sheetStyle = computed(() => {
    if (!sheetDragY.value) return undefined
    return {
        transform: `translateY(${sheetDragY.value}px)`,
        transition: 'none'
    }
})

function restoreBodyScroll() {
    if (typeof document === 'undefined') return
    document.body.style.overflow = prevBodyOverflow
}

watch([open, isMobile], ([isOpen, mob]) => {
    if (typeof document === 'undefined') return
    if (isOpen && mob) {
        prevBodyOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
    } else {
        restoreBodyScroll()
    }
})

onMounted(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
        mq = window.matchMedia('(max-width: 640px)')
        isMobile.value = mq.matches
        mq.addEventListener('change', onMqChange)
    }
    window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
    if (mq) mq.removeEventListener('change', onMqChange)
    window.removeEventListener('keydown', onKeydown)
    restoreBodyScroll()
})

function getTimeAgo(isoDate) {
    if (!isoDate) return ''
    const now = new Date()
    const date = new Date(isoDate)
    const diff = Math.max(0, now - date)
    const minutes = Math.floor(diff / 60000)
    const hours = Math.floor(diff / 3600000)
    const days = Math.floor(diff / 86400000)

    if (minutes < 1) return 'Baru saja'
    if (minutes < 60) return `${minutes} mnt lalu`
    if (hours < 24) return `${hours} jam lalu`
    return `${days} hr lalu`
}

function jenisClass(jenis) {
    const low = String(jenis || '').toLowerCase()
    if (low.includes('pidana')) return 'is-pidana'
    if (low.includes('perdata')) return 'is-perdata'
    if (low.includes('perikanan')) return 'is-perikanan'
    return ''
}

function displayParty(raw) {
    const text = formatPartyText(raw || '')
    return text.length > 48 ? `${text.slice(0, 48).trim()}…` : text
}
</script>

<template>
    <div class="ns-notification-dropdown" :class="{ 'is-open': open }">
        <button
            class="ns-bell-btn"
            type="button"
            :aria-label="items.length ? `${items.length} notifikasi baru` : 'Tidak ada notifikasi'"
            :aria-expanded="open"
            @click="open = !open"
        >
            <Icon name="bell" :size="16" />
            <span v-if="items.length" class="ns-badge">{{ items.length > 99 ? '99+' : items.length }}</span>
        </button>

        <!-- Desktop anchored popover -->
        <template v-if="!isMobile">
            <Transition name="ns-pop">
                <div v-if="open" class="ns-dropdown" role="dialog" aria-label="Notifikasi perkara baru">
                    <div class="ns-dropdown-header">
                        <span class="ns-dropdown-title">Perkara Baru</span>
                        <div class="ns-dropdown-actions">
                            <button
                                v-if="items.length"
                                class="ns-clear-btn"
                                type="button"
                                @click="emit('clear')"
                            >
                                Tandai dibaca
                            </button>
                        </div>
                    </div>

                    <div v-if="!items.length" class="ns-empty">
                        <Icon name="inbox" :size="24" />
                        <span>Semua perkara terbaru sudah dilihat</span>
                    </div>

                    <div v-else class="ns-list">
                        <button
                            v-for="item in items"
                            :key="item.nomor_perkara"
                            type="button"
                            class="ns-item"
                            @click="openItem(item)"
                        >
                            <div class="ns-item-icon" :class="jenisClass(item.jenis_perkara)">
                                <Icon name="document" :size="14" />
                            </div>
                            <div class="ns-item-content">
                                <div class="ns-item-title-row">
                                    <span class="ns-item-title">{{ item.nomor_perkara }}</span>
                                    <span class="ns-item-time">{{ getTimeAgo(item.created_at) }}</span>
                                </div>
                                <div class="ns-item-meta">
                                    <span v-if="item.jenis_perkara" class="ns-jenis-pill" :class="jenisClass(item.jenis_perkara)">
                                        {{ item.jenis_perkara }}
                                    </span>
                                    <span v-if="item.para_pihak" class="ns-item-pihak">
                                        {{ displayParty(item.para_pihak) }}
                                    </span>
                                </div>
                            </div>
                        </button>
                    </div>
                </div>
            </Transition>

            <div v-if="open" class="ns-backdrop" @click="closeDropdown" />
        </template>

        <!-- Mobile full-viewport Teleported bottom sheet (escapes TopBar backdrop-filter) -->
        <Teleport v-if="isMobile" to="body">
            <Transition name="ns-fade">
                <div v-if="open" class="ns-notif-backdrop" @click="closeDropdown" />
            </Transition>
            <Transition name="ns-sheet-up">
                <div
                    v-if="open"
                    class="ns-notif-sheet"
                    :style="sheetStyle"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Notifikasi perkara baru"
                >
                    <div
                        class="ns-sheet-handle-zone"
                        @touchstart.passive="onSheetTouchStart"
                        @touchmove.passive="onSheetTouchMove"
                        @touchend="onSheetTouchEnd"
                    >
                        <div class="ns-sheet-handle" aria-hidden="true" />
                    </div>
                    <div
                        class="ns-dropdown-header is-sheet"
                        @touchstart.passive="onSheetTouchStart"
                        @touchmove.passive="onSheetTouchMove"
                        @touchend="onSheetTouchEnd"
                    >
                        <span class="ns-dropdown-title">
                            Perkara Baru
                            <span v-if="items.length" class="ns-title-count">{{ items.length }}</span>
                        </span>
                        <div class="ns-dropdown-actions">
                            <button
                                v-if="items.length"
                                class="ns-clear-btn"
                                type="button"
                                @click="emit('clear')"
                            >
                                Tandai dibaca
                            </button>
                            <button
                                class="ns-close-sheet-btn"
                                type="button"
                                aria-label="Tutup notifikasi"
                                @click="closeDropdown"
                            >
                                Tutup
                            </button>
                        </div>
                    </div>

                    <div v-if="!items.length" class="ns-empty is-sheet">
                        <Icon name="inbox" :size="26" />
                        <span>Semua perkara terbaru sudah dilihat</span>
                    </div>

                    <div v-else class="ns-list is-sheet">
                        <button
                            v-for="item in items"
                            :key="item.nomor_perkara"
                            type="button"
                            class="ns-item is-sheet"
                            @click="openItem(item)"
                        >
                            <div class="ns-item-icon" :class="jenisClass(item.jenis_perkara)">
                                <Icon name="document" :size="15" />
                            </div>
                            <div class="ns-item-content">
                                <div class="ns-item-title-row">
                                    <span class="ns-item-title">{{ item.nomor_perkara }}</span>
                                    <span class="ns-item-time">{{ getTimeAgo(item.created_at) }}</span>
                                </div>
                                <div class="ns-item-meta">
                                    <span v-if="item.jenis_perkara" class="ns-jenis-pill" :class="jenisClass(item.jenis_perkara)">
                                        {{ item.jenis_perkara }}
                                    </span>
                                    <span v-if="item.para_pihak" class="ns-item-pihak">
                                        {{ displayParty(item.para_pihak) }}
                                    </span>
                                </div>
                            </div>
                        </button>
                    </div>
                </div>
            </Transition>
        </Teleport>
    </div>
</template>

<style scoped>
.ns-notification-dropdown {
    position: relative;
}

.ns-bell-btn {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    min-height: 0;
    padding: 0;
    border: 1px solid var(--control-border, var(--border));
    border-radius: 8px;
    background: var(--control-bg, var(--surface));
    box-shadow: var(--control-shadow, none);
    color: var(--text-2);
    cursor: pointer;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

.ns-bell-btn:hover {
    background: var(--control-hover, var(--surface-2));
    border-color: var(--p3-cyan, var(--accent));
    color: var(--p3-text-accent, var(--accent));
}

@media (max-width: 768px) {
    .ns-bell-btn {
        width: 38px;
        height: 38px;
    }
}

.ns-badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    background: var(--danger, #C75B4A);
    color: white;
    font-size: 0.7rem;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
    border-radius: 999px;
    border: 2px solid var(--bg, #fff);
    font-variant-numeric: tabular-nums;
}

[data-mode="dark"] .ns-badge {
    border-color: var(--bg, #070E1A);
}

.ns-dropdown {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    width: min(352px, calc(100vw - 24px));
    max-height: 420px;
    background: var(--bg-2, #fff);
    border: 1px solid var(--border);
    border-top: 2px solid var(--p3-cyan, var(--accent));
    border-radius: 12px;
    box-shadow: 0 14px 36px rgba(2, 12, 32, 0.24);
    z-index: var(--z-dropdown, 1200);
    overflow: hidden;
}

[data-mode="dark"] .ns-dropdown {
    background: var(--bg-2, #0E192D);
    box-shadow: 0 14px 38px rgba(0, 0, 0, 0.56);
}

.ns-dropdown-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
}

.ns-dropdown-header.is-sheet {
    padding: 6px 16px 12px;
}

.ns-dropdown-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 0.875rem;
    font-weight: 700;
    color: var(--text);
}

.ns-title-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent-soft, rgba(29, 78, 216, 0.12));
    color: var(--p3-text-accent, var(--accent));
    font-family: var(--font-mono);
    font-size: 0.72rem;
    font-weight: 700;
}

.ns-dropdown-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

.ns-clear-btn {
    padding: 5px 10px;
    min-height: 32px;
    border: none;
    background: transparent;
    color: var(--p3-text-accent, var(--accent));
    font: inherit;
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    border-radius: 7px;
}

.ns-clear-btn:hover {
    background: var(--accent-soft);
}

.ns-close-sheet-btn {
    display: inline-flex;
    align-items: center;
    min-height: 36px;
    padding: 4px 13px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 700;
    cursor: pointer;
}

.ns-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 32px 16px;
    color: var(--text-3);
    text-align: center;
}

.ns-empty.is-sheet {
    padding: 36px 20px 40px;
}

.ns-empty span {
    font-size: 0.8rem;
}

.ns-list {
    max-height: 350px;
    overflow-y: auto;
    overscroll-behavior: contain;
}

.ns-list.is-sheet {
    max-height: calc(78dvh - 84px);
    -webkit-overflow-scrolling: touch;
}

.ns-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    min-height: 0;
    padding: 12px 16px;
    border: 0;
    border-bottom: 1px solid var(--border-soft, var(--border));
    background: transparent;
    text-align: left;
    font: inherit;
    cursor: pointer;
    transition: background-color 120ms ease;
}

.ns-item.is-sheet {
    min-height: 58px;
    padding: 13px 16px;
}

.ns-item:hover {
    background: var(--surface-2);
}

.ns-item:active {
    background: color-mix(in srgb, var(--p3-cyan, var(--accent)) 10%, var(--surface-2));
}

.ns-item:last-child {
    border-bottom: none;
}

.ns-item-icon {
    flex-shrink: 0;
    width: 30px;
    height: 30px;
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent);
    border-radius: 9px;
}

.ns-item-icon.is-pidana {
    background: color-mix(in srgb, #dc2626 12%, transparent);
    color: #dc2626;
}

.ns-item-icon.is-perdata {
    background: color-mix(in srgb, #2563eb 12%, transparent);
    color: #2563eb;
}

.ns-item-icon.is-perikanan {
    background: color-mix(in srgb, #0891b2 12%, transparent);
    color: #0891b2;
}

[data-mode="dark"] .ns-item-icon.is-pidana { color: #f87171; }
[data-mode="dark"] .ns-item-icon.is-perdata { color: #60a5fa; }
[data-mode="dark"] .ns-item-icon.is-perikanan { color: #22d3ee; }

.ns-item-content {
    flex: 1;
    min-width: 0;
}

.ns-item-title-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
}

.ns-item-title {
    font-family: var(--font-mono);
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.ns-item-time {
    flex-shrink: 0;
    font-size: 0.71rem;
    font-weight: 600;
    color: var(--text-3);
    white-space: nowrap;
}

.ns-item-meta {
    font-size: 0.75rem;
    color: var(--text-2);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    line-height: 1.3;
}

.ns-jenis-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 5px;
    font-size: 0.66rem;
    font-weight: 700;
    background: var(--surface-2);
    color: var(--text-2);
    border: 1px solid var(--border-soft, var(--border));
}

.ns-jenis-pill.is-pidana { color: #b91c1c; background: color-mix(in srgb, #dc2626 10%, transparent); border-color: color-mix(in srgb, #dc2626 24%, transparent); }
.ns-jenis-pill.is-perdata { color: #1d4ed8; background: color-mix(in srgb, #2563eb 10%, transparent); border-color: color-mix(in srgb, #2563eb 24%, transparent); }
.ns-jenis-pill.is-perikanan { color: #0e7490; background: color-mix(in srgb, #0891b2 10%, transparent); border-color: color-mix(in srgb, #0891b2 24%, transparent); }

[data-mode="dark"] .ns-jenis-pill.is-pidana { color: #fca5a5; }
[data-mode="dark"] .ns-jenis-pill.is-perdata { color: #93c5fd; }
[data-mode="dark"] .ns-jenis-pill.is-perikanan { color: #67e8f9; }

.ns-item-pihak {
    color: var(--text-2);
    min-width: 0;
}

.ns-backdrop {
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-dropdown, 1200) - 1);
}

/* Mobile Teleported Bottom Sheet */
.ns-notif-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1199;
    background: rgba(4, 10, 22, 0.56);
}

.ns-notif-sheet {
    position: fixed;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 1200;
    width: 100%;
    max-height: 78dvh;
    background: var(--bg-2, #ffffff);
    color: var(--text, #0f172a);
    border-top: 2px solid var(--p3-cyan, var(--accent, #2563eb));
    border-radius: 18px 18px 0 0;
    padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    box-shadow: 0 -16px 42px rgba(2, 12, 32, 0.36);
    overscroll-behavior: contain;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
}

[data-mode="dark"] .ns-notif-sheet {
    background: var(--bg-2, #0e192d);
    color: var(--text, #e2e8f0);
    box-shadow: 0 -18px 46px rgba(0, 0, 0, 0.62);
}

.ns-sheet-handle-zone {
    display: flex;
    justify-content: center;
    padding: 10px 0 6px;
    touch-action: pan-y;
    cursor: grab;
}

.ns-sheet-handle {
    width: 42px;
    height: 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-2, #64748b) 38%, transparent);
}

/* Transitions */
.ns-fade-enter-active,
.ns-fade-leave-active {
    transition: opacity 180ms ease;
}
.ns-fade-enter-from,
.ns-fade-leave-to {
    opacity: 0;
}

.ns-sheet-up-enter-active,
.ns-sheet-up-leave-active {
    transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
}
.ns-sheet-up-enter-from,
.ns-sheet-up-leave-to {
    transform: translateY(100%);
}

@media (prefers-reduced-motion: reduce) {
    .ns-fade-enter-active,
    .ns-fade-leave-active,
    .ns-sheet-up-enter-active,
    .ns-sheet-up-leave-active,
    .ns-notif-sheet {
        transition: none !important;
    }
}
</style>
