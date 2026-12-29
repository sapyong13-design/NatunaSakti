<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '../Icon.vue'

const props = defineProps({
    items: { type: Array, default: () => [] }
})

const emit = defineEmits(['close', 'clear'])

const router = useRouter()
const open = ref(false)

function openItem(item) {
    open.value = false
    emit('close')
    if (item?.id) {
        router.push({ name: 'Data', query: { perkara: item.id } })
    } else if (item?.nomor_perkara) {
        router.push({ name: 'Data', query: { q: item.nomor_perkara } })
    }
}

function onKeydown(e) {
    if (e.key === 'Escape' && open.value) {
        open.value = false
        emit('close')
    }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

function getTimeAgo(isoDate) {
    if (!isoDate) return ''
    const now = new Date()
    const date = new Date(isoDate)
    const diff = now - date
    const minutes = Math.floor(diff / 60000)
    const hours = Math.floor(diff / 3600000)
    const days = Math.floor(diff / 86400000)

    if (minutes < 1) return 'Baru saja'
    if (minutes < 60) return `${minutes} menit lalu`
    if (hours < 24) return `${hours} jam lalu`
    return `${days} hari lalu`
}
</script>

<template>
    <div class="ns-notification-dropdown" :class="{ 'is-open': open }">
        <button
            class="ns-bell-btn"
            type="button"
            :aria-label="items.length ? `${items.length} notifikasi baru` : 'Tidak ada notifikasi'"
            @click="open = !open"
        >
            <Icon name="bell" :size="16" />
            <span v-if="items.length" class="ns-badge">{{ items.length > 99 ? '99+' : items.length }}</span>
        </button>

        <Transition name="ns-pop">
            <div v-if="open" class="ns-dropdown" role="dialog" aria-label="Notifikasi perkara baru">
                <div class="ns-sheet-handle" aria-hidden="true" />
                <div class="ns-dropdown-header">
                    <span class="ns-dropdown-title">Perkara Baru</span>
                    <div class="ns-dropdown-actions">
                        <button
                            v-if="items.length"
                            class="ns-clear-btn"
                            type="button"
                            @click="emit('clear')"
                        >
                            Hapus semua
                        </button>
                        <button
                            class="ns-close-sheet-btn"
                            type="button"
                            aria-label="Tutup notifikasi"
                            @click="open = false; emit('close')"
                        >
                            Tutup
                        </button>
                    </div>
                </div>

                <div v-if="!items.length" class="ns-empty">
                    <Icon name="inbox" :size="24" />
                    <span>Tidak ada notifikasi</span>
                </div>

                <div v-else class="ns-list">
                    <button
                        v-for="item in items"
                        :key="item.nomor_perkara"
                        type="button"
                        class="ns-item"
                        @click="openItem(item)"
                    >
                        <div class="ns-item-icon">
                            <Icon name="document" :size="14" />
                        </div>
                        <div class="ns-item-content">
                            <div class="ns-item-title">{{ item.nomor_perkara }}</div>
                            <div class="ns-item-meta">
                                <span>{{ item.jenis_perkara }}</span>
                                <span v-if="item.para_pihak" class="ns-item-pihak">
                                    &middot; {{ item.para_pihak.slice(0, 30) }}{{ item.para_pihak.length > 30 ? '…' : '' }}
                                </span>
                            </div>
                        </div>
                        <div class="ns-item-time">
                            {{ getTimeAgo(item.created_at) }}
                        </div>
                    </button>
                </div>
            </div>
        </Transition>

        <div v-if="open" class="ns-backdrop" @click="open = false" />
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
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 16px;
    text-align: center;
    border-radius: 8px;
    border: 2px solid var(--bg, #fff);
}

[data-mode="dark"] .ns-badge {
    border-color: var(--bg, #070E1A);
}

[data-mode="dark"] .ns-dropdown {
    background: var(--bg-2, #0E192D);
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.5);
}

.ns-dropdown {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    width: min(320px, calc(100vw - 24px));
    max-height: 400px;
    background: var(--bg-2, #fff);
    border: 1px solid var(--border);
    border-top: 2px solid var(--p3-cyan, var(--accent));
    border-radius: 12px;
    box-shadow: 0 14px 36px rgba(2, 12, 32, 0.24);
    z-index: var(--z-dropdown, 1200);
    overflow: hidden;
}

.ns-dropdown-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
}

.ns-dropdown-title {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text);
}

.ns-clear-btn {
    padding: 4px 8px;
    min-height: 0;
    border: none;
    background: transparent;
    color: var(--accent);
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    border-radius: 4px;
}

.ns-clear-btn:hover {
    background: var(--accent-soft);
}

.ns-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 32px 16px;
    color: var(--text-3);
}

.ns-empty span {
    font-size: 0.75rem;
}

.ns-list {
    max-height: 340px;
    overflow-y: auto;
}

.ns-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    min-height: 0;
    padding: 12px 16px;
    border: 0;
    border-bottom: 1px solid var(--border-soft);
    background: transparent;
    text-align: left;
    font: inherit;
    cursor: pointer;
    transition: background-color 100ms ease;
}

.ns-item:hover {
    background: var(--surface-2);
}

.ns-item:last-child {
    border-bottom: none;
}

.ns-item-icon {
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    background: var(--accent-soft);
    color: var(--accent);
    border-radius: 8px;
}

.ns-item-content {
    flex: 1;
    min-width: 0;
}

.ns-item-title {
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--text);
    margin-bottom: 2px;
}

.ns-item-meta {
    font-size: 0.75rem;
    color: var(--text-3);
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
}

.ns-item-pihak {
    color: var(--text-2);
}

.ns-item-time {
    flex-shrink: 0;
    font-size: 0.75rem;
    color: var(--text-3);
    white-space: nowrap;
}

.ns-backdrop {
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-dropdown, 1200) - 1);
}

.ns-sheet-handle,
.ns-close-sheet-btn {
    display: none;
}

.ns-dropdown-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

@media (max-width: 640px) {
    .ns-backdrop {
        background: rgba(4, 10, 22, 0.55);
        backdrop-filter: blur(3px);
    }

    .ns-dropdown {
        position: fixed;
        top: auto;
        right: 0;
        bottom: 0;
        left: 0;
        width: 100%;
        max-height: 76dvh;
        border-radius: 16px 16px 0 0;
        border-inline: 0;
        border-bottom: 0;
        padding-bottom: env(safe-area-inset-bottom, 0px);
        box-shadow: 0 -16px 40px rgba(2, 12, 32, 0.42);
    }

    .ns-sheet-handle {
        display: block;
        width: 40px;
        height: 4px;
        margin: 8px auto 2px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--text-2) 35%, transparent);
    }

    .ns-dropdown-header {
        padding: 10px 16px 12px;
    }

    .ns-dropdown-title {
        font-size: 0.92rem;
        font-weight: 700;
    }

    .ns-close-sheet-btn {
        display: inline-flex;
        align-items: center;
        min-height: 34px;
        padding: 4px 12px;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: var(--surface-2);
        color: var(--text);
        font: inherit;
        font-size: 0.78rem;
        font-weight: 700;
        cursor: pointer;
    }

    .ns-list {
        max-height: calc(76dvh - 80px);
    }

    .ns-item {
        min-height: 52px;
        padding: 12px 16px;
    }
}
</style>
