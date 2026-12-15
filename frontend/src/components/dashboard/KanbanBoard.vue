<script setup>
import Icon from '../Icon.vue'
import { formatPartyText } from '../../lib/sicepuFormat.js'

const props = defineProps({
    rows: { type: Array, required: true }
})

const emit = defineEmits(['rowClick'])

const columns = [
    { key: 'proses', label: 'Proses', color: 'var(--p3-cyan, var(--accent))' },
    { key: 'bersidang', label: 'Bersidang', color: 'var(--warn, #d97706)' },
    { key: 'minutasi', label: 'Minutasi', color: 'var(--success, #10b981)' }
]

function getStatusCategory(row) {
    const status = (row.sipp_status || '').toLowerCase()
    if (status.includes('minutasi')) return 'minutasi'
    if (status.includes('persidangan') || status.includes('sidang')) return 'bersidang'
    return 'proses'
}

function getRowsByStatus(status) {
    return props.rows.filter(row => getStatusCategory(row) === status)
}

function jenisBadgeClass(jenis) {
    if (jenis === 'Pidana') return 'type-pidana'
    if (jenis === 'Perdata') return 'type-perdata'
    if (jenis === 'Perikanan') return 'type-perikanan'
    return 'type-other'
}

function getAnonMeta(row) {
    const v = String(row.sipp_pihak_dipublikasikan || '').trim().toUpperCase()
    if (v === 'T') return { label: 'Disamarkan (T)', cls: 'is-masked' }
    if (v === 'Y') return { label: 'Publik (Y)', cls: 'is-public' }
    return { label: '—', cls: 'is-unknown' }
}
</script>

<template>
    <div class="ns-kanban-board">
        <div
            v-for="column in columns"
            :key="column.key"
            class="ns-kanban-column"
            :style="{ '--column-color': column.color }"
        >
            <div class="ns-kanban-header">
                <span class="ns-kanban-dot" :style="{ background: column.color }"></span>
                <span class="ns-kanban-title">{{ column.label }}</span>
                <span class="ns-kanban-count">{{ getRowsByStatus(column.key).length }}</span>
            </div>
            <div class="ns-kanban-cards">
                <div
                    v-for="(row, cardIdx) in getRowsByStatus(column.key)"
                    :key="row.id || row.nomor_perkara"
                    class="ns-kanban-card"
                    role="button"
                    tabindex="0"
                    :style="{ '--card-idx': Math.min(cardIdx, 7) }"
                    @click="emit('rowClick', row)"
                    @keydown.enter.prevent="emit('rowClick', row)"
                    @keydown.space.prevent="emit('rowClick', row)"
                >
                    <div class="ns-kanban-card-header">
                        <span class="ns-kanban-jenis" :class="jenisBadgeClass(row.jenis_perkara)">
                            {{ row.jenis_perkara }}
                        </span>
                        <span class="ns-kanban-lama">{{ row.sipp_lama_proses || '—' }}</span>
                    </div>
                    <div class="ns-kanban-nomor">{{ row.nomor_perkara }}</div>
                    <div class="ns-kanban-nama" :title="formatPartyText(row.para_pihak) || ''">
                        {{ formatPartyText(row.para_pihak) || '—' }}
                    </div>
                    <div class="ns-kanban-anonimisasi">
                        <span>Anonimisasi</span>
                        <span class="ns-anon-pill" :class="getAnonMeta(row).cls">
                            {{ getAnonMeta(row).label }}
                        </span>
                    </div>
                </div>
                <div v-if="!getRowsByStatus(column.key).length" class="ns-kanban-empty">
                    <Icon name="folder" :size="24" />
                    <span>Tidak ada perkara</span>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
@keyframes ns-kanban-enter {
    from {
        opacity: 0;
        transform: translateY(8px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

.ns-kanban-board {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
    min-height: 400px;
}

.ns-kanban-column {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
}

.ns-kanban-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 3px solid var(--column-color, var(--accent));
    border-radius: 10px;
    font-weight: 600;
    font-size: 13px;
}

.ns-kanban-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
}

.ns-kanban-title {
    flex: 1;
    color: var(--text);
}

.ns-kanban-count {
    padding: 2px 8px;
    background: var(--surface-2);
    border-radius: 12px;
    font-size: 11px;
    color: var(--text-2);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
}

.ns-kanban-cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 200px;
}

.ns-kanban-card {
    padding: 13px 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 3px solid color-mix(in srgb, var(--column-color, var(--accent)) 65%, transparent);
    border-radius: 10px;
    cursor: pointer;
    opacity: 0;
    animation: ns-kanban-enter 280ms var(--p3-ease, cubic-bezier(0.22, 1, 0.36, 1)) forwards;
    animation-delay: calc(var(--card-idx, 0) * 32ms);
    transition: transform 150ms ease, box-shadow 150ms ease, border-color 150ms ease;
}

.ns-kanban-card:hover {
    transform: translateY(-2px);
    box-shadow: var(--card-shadow, 0 4px 12px rgba(0, 0, 0, 0.1));
    border-color: var(--column-color);
}

.ns-kanban-card:active {
    transform: scale(0.985);
}

[data-mode="dark"] .ns-kanban-card:hover {
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32);
}

.ns-kanban-card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
}

.ns-kanban-jenis {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    background: var(--surface-2);
    color: var(--text-2);
}

.ns-kanban-jenis.type-pidana {
    background: var(--danger-soft, rgba(239, 68, 68, 0.14));
    color: var(--danger, #dc2626);
}

.ns-kanban-jenis.type-perdata {
    background: var(--success-soft, rgba(16, 185, 129, 0.14));
    color: var(--success, #10b981);
}

.ns-kanban-jenis.type-perikanan {
    background: var(--info-soft, rgba(56, 189, 248, 0.14));
    color: var(--p3-text-accent, var(--accent));
}

.ns-kanban-lama {
    font-size: 11px;
    color: var(--text-3);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
}

.ns-kanban-nomor {
    font-family: var(--font-mono);
    font-size: 12.5px;
    font-weight: 700;
    color: var(--text);
    margin-bottom: 6px;
    font-variant-numeric: tabular-nums;
}

.ns-kanban-nama {
    font-size: 12.5px;
    color: var(--text-2);
    line-height: 1.45;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.ns-kanban-anonimisasi {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px dashed var(--border-soft, var(--border));
    font-size: 11.5px;
    color: var(--text-2);
}

.ns-anon-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    line-height: 1.3;
}

.ns-anon-pill.is-masked {
    background: var(--success-soft, rgba(16, 185, 129, 0.14));
    color: var(--success, #10b981);
}

.ns-anon-pill.is-public {
    background: var(--warn-soft, rgba(245, 158, 11, 0.16));
    color: var(--warn, #d97706);
}

.ns-anon-pill.is-unknown {
    background: var(--surface-2);
    color: var(--text-3);
}

.ns-kanban-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 32px 16px;
    color: var(--text-3);
    font-size: 12px;
    gap: 8px;
    border: 1px dashed var(--border-soft, var(--border));
    border-radius: 10px;
}

[data-mode="light"] .ns-kanban-header,
[data-mode="light"] .ns-kanban-card {
    background: var(--bg2);
    border-color: var(--border);
}

[data-mode="dark"] .ns-kanban-header,
[data-mode="dark"] .ns-kanban-card {
    background: var(--bg3);
    border-color: var(--border);
}

@media (max-width: 1024px) {
    .ns-kanban-board {
        grid-template-columns: 1fr;
    }
}

@media (max-width: 768px) {
    .ns-kanban-board {
        display: flex;
        flex-direction: row;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        -webkit-overflow-scrolling: touch;
        gap: 12px;
        padding-bottom: 10px;
        min-height: 0;
    }

    .ns-kanban-column {
        flex: 0 0 84vw;
        max-width: 340px;
        scroll-snap-align: start;
    }

    .ns-kanban-cards {
        min-height: 120px;
    }
}

@media (prefers-reduced-motion: reduce) {
    .ns-kanban-card {
        opacity: 1;
        animation: none;
        transition: border-color 120ms ease;
    }
}

:global(html.ns-reduced-motion) .ns-kanban-card {
    opacity: 1;
    animation: none;
    transition: border-color 120ms ease;
}
</style>
