<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { formatDateIndoShort } from '../../lib/date'
import { formatPartyText } from '../../lib/sicepuFormat'
import { useCopyText } from '../../composables/useCopyText'
import StatusBadge from './StatusBadge.vue'
import ContextualActionMenu from './ContextualActionMenu.vue'
import JadwalQuickPreview from './JadwalQuickPreview.vue'
import TacticalEmptyArt from '../art/TacticalEmptyArt.vue'
import Icon from '../Icon.vue'

const props = defineProps({
    rows: { type: Array, required: true },
    totalCount: { type: Number, default: null },
    startIndex: { type: Number, default: 0 },
    upcomingPerkaraNumbers: { type: Array, default: () => [] },
    selectedId: { type: [Number, String], default: null },
    density: { type: String, default: 'default' },
    sortBy: { type: String, default: 'register' },
    sortDir: { type: String, default: 'desc' }
})

function isSelectedRow(row) {
    if (props.selectedId == null || !row) return false
    return row.id === props.selectedId || row.nomor_perkara === props.selectedId
}

const emit = defineEmits(['rowClick', 'menuAction', 'sort'])
const { copiedKey, copyText } = useCopyText()
// Context menu state
const contextMenu = ref({
    show: false,
    x: 0,
    y: 0,
    row: null
})

// Jadwal preview state
const jadwalPreview = ref({
    show: false,
    x: 0,
    y: 0,
    row: null
})


let previewTimeout = null

function handleContextMenu(e, row) {
    e.preventDefault()
    contextMenu.value = {
        show: true,
        x: e.clientX,
        y: e.clientY,
        row
    }
}

function handleMenuAction({ key, row }) {
    emit('menuAction', { key, row })
}

function handleRowClick(e, row) {
    if (e.target.closest('button, a, input, select, summary')) return
    emit('rowClick', row)
}

function handleMouseEnter(e, row) {
    // Clear existing timeout
    if (previewTimeout) {
        clearTimeout(previewTimeout)
    }

    // Show preview after 300ms delay
    previewTimeout = setTimeout(() => {
        const rect = e.target.getBoundingClientRect()
        jadwalPreview.value = {
            show: true,
            x: rect.left,
            y: rect.bottom + 4,
            row
        }
    }, 300)
}

function handleMouseLeave() {
    if (previewTimeout) {
        clearTimeout(previewTimeout)
    }
    jadwalPreview.value.show = false
}


function cancelQuickPreview() {
    if (previewTimeout) {
        clearTimeout(previewTimeout)
        previewTimeout = null
    }
    jadwalPreview.value.show = false
}

onMounted(() => {
    if (typeof window !== 'undefined') {
        window.addEventListener('scroll', cancelQuickPreview, { passive: true, capture: true })
    }
})

onUnmounted(() => {
    cancelQuickPreview()
    if (typeof window !== 'undefined') {
        window.removeEventListener('scroll', cancelQuickPreview, { capture: true })
    }
})


const expandedNumber = ref(null)
const tableScrolled = ref(false)
function onTableScroll(e) {
    tableScrolled.value = (e.target?.scrollTop || 0) > 4
    cancelQuickPreview()
}
const tableRows = computed(() => props.rows.map(row => {
    const parties = []
    for (const line of String(row.para_pihak || '').split('\n').filter(Boolean)) {
        const colon = line.indexOf(':')
        if (colon >= 0) {
            parties.push({
                role: formatPartyText(line.slice(0, colon).trim()),
                name: formatPartyText(line.slice(colon + 1).trim())
            })
        } else if (parties.length) {
            parties[parties.length - 1].name += `\n${formatPartyText(line)}`
        } else {
            parties.push({ role: 'Pihak', name: formatPartyText(line) })
        }
    }
    const primary = parties.find(party => !/penuntut umum/i.test(party.role)) || parties[0]
    return { row, parties, primary }
}))

function toggleParties(number) {
    expandedNumber.value = expandedNumber.value === number ? null : number
}

function formatDate(value) {
    return formatDateIndoShort(value)
}

const todayWibIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
}).format(new Date())

function isTodayIso(iso) {
    return Boolean(iso && iso.slice(0, 10) === todayWibIso)
}

function isOverdue(row) {
    if (Number(row?.tahun_masuk) < 2016) return false
    const status = String(row?.sipp_status || '').toLowerCase()
    if (status === 'minutasi' || status === 'putusan') return false
    const match = String(row?.sipp_lama_proses || '').match(/(\d+)\s*hari/i)
    return Boolean(match && Number(match[1]) > 150)
}

function sortIndicator(column) {
    if (props.sortBy !== column) return '↕'
    return props.sortDir === 'asc' ? '↑' : '↓'
}

function ariaSort(column) {
    if (props.sortBy !== column) return 'none'
    return props.sortDir === 'asc' ? 'ascending' : 'descending'
}
</script>

<template>
    <section class="ns-register" :class="`is-density-${density}`" aria-label="Register perkara">
        <div
            class="ns-table-scroll"
            :class="{ 'is-scrolled': tableScrolled }"
            tabindex="0"
            role="region"
            aria-label="Tabel perkara, dapat digulir"
            @scroll.passive="onTableScroll"
        >
            <table class="ns-data-table">
                <caption class="ns-sr-only">Register perkara SIPP lokal. Anonimisasi merupakan flag publikasi, bukan penggantian nama.</caption>
                <colgroup><col class="col-no"/><col class="col-number"/><col class="col-party"/><col class="col-kind"/><col class="col-date"/><col class="col-status"/><col class="col-days"/><col class="col-anon"/></colgroup>
                <thead><tr>
                    <th scope="col" class="ns-col-no-h">No</th>
                    <th scope="col" :aria-sort="ariaSort('nomor')"><button type="button" class="ns-sort-btn" :class="{ 'is-active': sortBy === 'nomor' }" @click="emit('sort', 'nomor')">Nomor perkara <span>{{ sortIndicator('nomor') }}</span></button></th>
                    <th scope="col">Nama pihak</th>
                    <th scope="col">Klasifikasi</th>
                    <th scope="col" :aria-sort="ariaSort('register')"><button type="button" class="ns-sort-btn" :class="{ 'is-active': sortBy === 'register' }" @click="emit('sort', 'register')">Register <span>{{ sortIndicator('register') }}</span></button></th>
                    <th scope="col" :aria-sort="ariaSort('status')"><button type="button" class="ns-sort-btn" :class="{ 'is-active': sortBy === 'status' }" @click="emit('sort', 'status')">Status <span>{{ sortIndicator('status') }}</span></button></th>
                    <th scope="col" class="align-right" :aria-sort="ariaSort('hari')"><button type="button" class="ns-sort-btn is-right" :class="{ 'is-active': sortBy === 'hari' }" @click="emit('sort', 'hari')">Hari <span>{{ sortIndicator('hari') }}</span></button></th>
                    <th scope="col" class="align-center"><abbr title="Flag anonimisasi publikasi SIPP">Anon.</abbr></th>
                </tr></thead>
                <tbody>
                    <tr v-if="!rows.length">
                        <td colspan="8" class="ns-empty-cell">
                            <TacticalEmptyArt
                                compact
                                title="Tidak ada perkara yang cocok"
                                subtitle="Ubah kata kunci pencarian atau atur ulang filter aktif untuk menampilkan data."
                            />
                        </td>
                    </tr>
                    <template v-for="({ row, parties, primary }, idx) in tableRows" :key="row.id || row.nomor_perkara">
                        <tr
                            class="ns-data-row"
                            :class="{
                                'is-expanded': expandedNumber === row.nomor_perkara,
                                'is-selected': isSelectedRow(row),
                                'is-overdue-row': isOverdue(row),
                                'is-today-row': !isOverdue(row) && isTodayIso(row.next_sidang_tanggal) && row.sipp_status !== 'Minutasi',
                                'is-done-row': String(row.sipp_status || '').toLowerCase() === 'minutasi'
                            }"
                            :style="{ '--row-idx': Math.min(idx, 7) }"
                            @click="handleRowClick($event, row)"
                            @contextmenu="handleContextMenu($event, row)"
                        >
                            <td class="ns-row-number">{{ idx + 1 + startIndex }}</td>
                            <td class="cell-number">
                                <div class="ns-number-head">
                                    <button class="ns-number" type="button" @click="emit('rowClick', row)" @mouseenter="handleMouseEnter($event, row)" @mouseleave="handleMouseLeave">{{ row.nomor_perkara }}</button>
                                    <span v-if="row.jenis_perkara" class="ns-case-type" :class="`type-${row.jenis_perkara?.toLowerCase()}`">{{ row.jenis_perkara }}</span>
                                    <button
                                        v-if="row.nomor_perkara"
                                        type="button"
                                        class="ns-copy-btn"
                                        :class="{ 'is-copied': copiedKey === `tbl-${row.id || row.nomor_perkara}` }"
                                        :title="`Salin ${row.nomor_perkara}`"
                                        :aria-label="`Salin nomor perkara ${row.nomor_perkara}`"
                                        @click.stop="copyText(row.nomor_perkara, `tbl-${row.id || row.nomor_perkara}`)"
                                    >
                                        <Icon :name="copiedKey === `tbl-${row.id || row.nomor_perkara}` ? 'check' : 'copy'" :size="12" />
                                    </button>
                                </div>
                            </td>
                            <td class="cell-party">
                                <span class="ns-party-name" :title="primary?.name">{{ primary?.name || 'Nama belum tersedia' }}</span>
                                <button v-if="parties.length > 1" class="ns-party-button" type="button" :aria-expanded="expandedNumber === row.nomor_perkara" :aria-controls="`parties-${row.id || idx}`" :aria-label="`Semua pihak perkara ${row.nomor_perkara}`" @click="toggleParties(row.nomor_perkara)">
                                    <span class="ns-party-role">{{ primary?.role }}</span><span class="ns-party-more">Semua pihak <Icon :name="expandedNumber === row.nomor_perkara ? 'chevronDown' : 'chevronRight'" :size="11" /></span>
                                </button>
                                <span v-else-if="primary?.role" class="ns-party-role ns-party-role-single">{{ primary.role }}</span>
                            </td>
                            <td class="cell-kind" data-label="Klasifikasi"><span class="ns-classification" :title="row.sipp_klasifikasi || row.nama_perkara">{{ row.sipp_klasifikasi || row.nama_perkara || '—' }}</span></td>
                            <td class="ns-date" data-label="Register"><time :datetime="row.sipp_tanggal_register || undefined">{{ formatDate(row.sipp_tanggal_register) }}</time></td>
                            <td class="cell-status" data-label="Status">
                                <StatusBadge v-if="row.sipp_status" :status="row.sipp_status" size="sm"/>
                                <span v-else class="ns-muted">Belum diisi</span>
                                <span
                                    v-if="row.next_sidang_tanggal && row.sipp_status !== 'Minutasi'"
                                    class="ns-next-hearing"
                                    :class="{ 'is-today': isTodayIso(row.next_sidang_tanggal) }"
                                    :title="row.next_sidang_agenda || 'Jadwal sidang berikutnya'"
                                >
                                    {{ isTodayIso(row.next_sidang_tanggal) ? 'Sidang hari ini' : `Sidang ${formatDate(row.next_sidang_tanggal)}` }}
                                </span>
                            </td>
                            <td class="ns-days align-right" :class="{ 'is-overdue': isOverdue(row), 'has-days': Boolean(row.sipp_lama_proses) }" data-label="Hari proses" :title="isOverdue(row) ? `${row.sipp_lama_proses} (Aktif > 150 hari / batas 5 bln SEMA 2/2014)` : (row.sipp_lama_proses || 'Belum tersedia')">{{ row.sipp_lama_proses?.replace(/\s*Hari/i, '') || '—' }}</td>
                            <td class="cell-anon align-center" data-label="Anonimisasi">
                                <span
                                    v-if="row.sipp_pihak_dipublikasikan === 'T'"
                                    class="ns-anon-pill is-masked"
                                    title="Anonimisasi: Ya (Disamarkan)"
                                >Disamarkan</span>
                                <span
                                    v-else-if="row.sipp_pihak_dipublikasikan === 'Y'"
                                    class="ns-anon-muted"
                                    title="Anonimisasi: Tidak (Publik)"
                                    aria-label="Publik"
                                >—</span>
                                <span v-else class="ns-unknown" aria-label="Anonimisasi belum diketahui" title="Flag anonimisasi belum diisi pada SIPP">—</span>
                            </td>
                        </tr>
                        <tr v-if="expandedNumber === row.nomor_perkara" class="ns-expanded-row">
                            <td colspan="8">
                                <div :id="`parties-${row.id || idx}`" class="ns-parties-detail">
                                    <div class="ns-parties-heading"><strong>Semua pihak</strong><button type="button" class="ns-close-parties" :aria-label="`Tutup pihak perkara ${row.nomor_perkara}`" @click="toggleParties(row.nomor_perkara)"><Icon name="close" :size="16"/></button></div>
                                    <dl><div v-for="(party, i) in parties" :key="i"><dt>{{ party.role }}</dt><dd>{{ party.name }}</dd></div></dl>
                                    <button class="ns-detail-link" type="button" @click="emit('rowClick', row)">Buka detail perkara <Icon name="arrowRight" :size="14"/></button>
                                </div>
                            </td>
                        </tr>
                    </template>
                </tbody>
            </table>
        </div>
        <div class="ns-register-footer">
            <span class="ns-legend-group">
                <span class="ns-legend-item"><span class="ns-legend-dot is-red" aria-hidden="true" />Aktif &gt;150 hari</span>
                <span class="ns-legend-sep" aria-hidden="true">·</span>
                <span class="ns-legend-item"><span class="ns-legend-dot is-amber" aria-hidden="true" />Sidang hari ini</span>
                <span class="ns-legend-sep" aria-hidden="true">·</span>
                <span>— : belum diisi</span>
            </span>
        </div>
        <ContextualActionMenu :show="contextMenu.show" :x="contextMenu.x" :y="contextMenu.y" :row="contextMenu.row" @close="contextMenu.show = false" @action="handleMenuAction"/>
        <JadwalQuickPreview :show="jadwalPreview.show" :x="jadwalPreview.x" :y="jadwalPreview.y" :row="jadwalPreview.row" @close="jadwalPreview.show = false"/>
    </section>
</template>

<style scoped>
.ns-register { border: 1px solid var(--border); border-top: 2px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border)); border-radius: 12px; overflow: hidden; background: var(--bg2, var(--surface)); box-shadow: var(--card-shadow, none); }
.ns-register-heading { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 14px 20px; border-bottom: 1px solid var(--border-soft, var(--border)); background: var(--surface-2); }
.ns-register-heading strong { font-size: 1rem; color: var(--text); font-weight: 700; }
.ns-register-heading div { display: flex; align-items: center; gap: 10px; }
.ns-register-pill { display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 999px; font-size: 0.76rem; font-weight: 700; background: var(--accent-soft); color: var(--p3-text-accent, var(--accent)); font-variant-numeric: tabular-nums; }
.ns-register-heading span, .ns-register-footer { font-size: 0.8125rem; color: var(--text-2); }
.ns-table-scroll { overflow: auto; max-height: min(640px, 72vh); scrollbar-gutter: stable; scrollbar-color: var(--border) transparent; }
.ns-data-table { width: 100%; min-width: 1020px; table-layout: fixed; border-spacing: 0; border-collapse: separate; font-size: 0.92rem; line-height: 1.45; color: var(--text); font-variant-numeric: tabular-nums; }
.col-no { width: 38px; }.col-number { width: 248px; }.col-party { width: auto; }.col-kind { width: 154px; }.col-date { width: 110px; }.col-status { width: 146px; }.col-days { width: 68px; }.col-anon { width: 98px; }
.ns-data-table th { position: sticky; top: 0; z-index: 3; text-align: left; background: var(--bg-2); color: var(--text-2); font-size: 0.75rem; letter-spacing: 0.05em; text-transform: uppercase; font-weight: 700; padding: 11px 14px; box-shadow: inset 0 -1.5px 0 var(--border); white-space: nowrap; transition: box-shadow 160ms ease; }
[data-mode="light"] .ns-data-table th { background: #f2f6fc; }
.ns-table-scroll.is-scrolled .ns-data-table th { box-shadow: inset 0 -1.5px 0 var(--border), 0 6px 14px -4px rgba(12, 27, 51, 0.24); }
[data-mode="light"] .ns-data-table th { background: rgba(242, 246, 252, 0.94); }
.ns-data-table td { padding: 12px 14px; border-bottom: 1px solid var(--border-soft, var(--border)); vertical-align: middle; }
.ns-data-table tbody tr:last-child td { border-bottom: 0; }
.ns-sort-btn { display: inline-flex; align-items: center; gap: 4px; min-height: 0; border: 0; padding: 2px 0; background: none; color: inherit; font: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; transition: color 140ms ease; }
.ns-sort-btn.is-right { width: 100%; justify-content: flex-end; }
.ns-sort-btn span { opacity: 0.45; font-size: 0.75rem; }
.ns-sort-btn.is-active, .ns-sort-btn:hover { color: var(--accent); }
.ns-sort-btn.is-active span { opacity: 1; }
.ns-next-hearing { display: block; margin-top: 4px; font-size: 0.74rem; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.ns-next-hearing.is-today { color: var(--warn, #b45309); font-weight: 600; }
.ns-days.is-overdue { color: var(--danger, #dc2626); font-weight: 700; }
.ns-data-row { height: 54px; cursor: pointer; animation: ns-p3-row-in 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; animation-delay: calc(var(--row-idx, 0) * 18ms); transition: background-color 150ms var(--p3-ease, ease), box-shadow 150ms var(--p3-ease, ease); }
.ns-data-row.is-overdue-row { background: color-mix(in srgb, var(--danger-soft) 24%, transparent); }
.ns-data-row.is-today-row { background: color-mix(in srgb, var(--warn-soft) 26%, transparent); }
.ns-data-row.is-done-row { background: color-mix(in srgb, var(--success-soft) 18%, transparent); }
.ns-data-row:hover { background-color: var(--row-hover, var(--p3-cobalt-soft, var(--surface-2))); background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent) 0%, transparent 60%); box-shadow: inset 4px 0 0 var(--p3-cyan, var(--accent)); }
.ns-data-row:hover .ns-number { color: var(--p3-text-accent, var(--accent)); transform: translateX(2px); }
.ns-data-row.is-expanded { background: var(--accentSoft); box-shadow: inset 4px 0 0 var(--p3-cyan, var(--accent)); }
.ns-data-row.is-selected { background: var(--p3-cobalt-soft, var(--accent-soft)); box-shadow: inset 4px 0 0 var(--p3-cyan, var(--accent)); }
.ns-data-row.is-selected .ns-number { color: var(--p3-text-accent, var(--accent)); }
.ns-row-number { color: var(--text-3); font-size: 0.6875rem; font-variant-numeric: tabular-nums; }
.ns-number-head { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; max-width: 100%; }
.ns-number { display: block; min-height: 0; border: 0; padding: 0; background: none; color: var(--text); font-family: var(--font-mono); font-size: 0.85rem; font-weight: 600; letter-spacing: -0.01em; text-align: left; cursor: pointer; white-space: nowrap; text-underline-offset: 3px; transition: transform 150ms var(--p3-ease, ease), color 150ms var(--p3-ease, ease); }
.ns-copy-btn { display: inline-grid; place-items: center; width: 28px; height: 28px; min-height: 28px; padding: 0; border-radius: 6px; border: 0; background: var(--surface-2); color: var(--text-2); cursor: pointer; flex-shrink: 0; opacity: 0; pointer-events: none; transition: opacity 140ms var(--p3-ease, ease), color 140ms var(--p3-ease, ease), background-color 140ms var(--p3-ease, ease), transform 80ms ease; }
.ns-data-row:hover .ns-copy-btn, .ns-data-row:focus-within .ns-copy-btn, .ns-copy-btn:focus-visible, .ns-copy-btn.is-copied { opacity: 1; pointer-events: auto; }
@media (hover: none) { .ns-copy-btn { opacity: 0.85; pointer-events: auto; } }
.ns-copy-btn:hover { border-color: var(--p3-cyan, var(--accent)); color: var(--accent); background: var(--p3-cobalt-soft, var(--accent-soft)); }
.ns-copy-btn.is-copied { border-color: var(--success); color: var(--success); background: var(--success-soft); }
.ns-copy-btn:active { transform: scale(0.92); }
.ns-number:hover { text-decoration: underline; color: var(--p3-text-accent, var(--accent)); }
.ns-anon-pill { display: inline-flex; align-items: center; justify-content: center; padding: 2px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 700; white-space: nowrap; letter-spacing: 0.01em; }
.ns-anon-pill.is-masked { background: var(--info-soft); color: var(--p3-text-accent, var(--accent)); border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 35%, transparent); }
.ns-anon-pill.is-public, .ns-anon-muted { color: var(--text-3); font-weight: 500; opacity: 0.72; }
.ns-case-type { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 5px; font-size: 0.75rem; font-weight: 700; letter-spacing: 0.02em; line-height: 1.35; background: var(--surface-2); border: 0; color: var(--text-2); }
.type-pidana { color: #fca5a5; border-color: rgba(248, 113, 113, 0.35); background: rgba(239, 68, 68, 0.12); }.type-perdata { color: #6ee7b7; border-color: rgba(52, 211, 153, 0.35); background: rgba(16, 185, 129, 0.12); }.type-perikanan { color: #7dd3fc; border-color: rgba(56, 189, 248, 0.35); background: rgba(14, 165, 233, 0.12); }
[data-mode="light"] .type-pidana { color: #b91c1c; border-color: #fecaca; background: #fee2e2; }
[data-mode="light"] .type-perdata { color: #047857; border-color: #a7f3d0; background: #d1fae5; }
[data-mode="light"] .type-perikanan { color: #0369a1; border-color: #bae6fd; background: #e0f2fe; }
.ns-party-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 650; color: var(--text); }
.ns-party-button { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 0; margin-top: 2px; border: 0; padding: 1px 0; background: none; color: var(--text-3); font: inherit; font-size: 0.76rem; text-align: left; cursor: pointer; }
.ns-party-role { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-3); }
.ns-party-role-single { display: block; margin-top: 2px; font-size: 0.76rem; }
.ns-party-more { display: inline-flex; align-items: center; flex-shrink: 0; gap: 2px; padding: 1px 4px; border-radius: 4px; background: transparent; border: 0; font-size: 0.74rem; font-weight: 600; color: var(--text-2); transition: color 140ms ease, background-color 140ms ease; }
.ns-party-button:hover .ns-party-more { color: var(--p3-text-accent, var(--accent)); background: var(--p3-cobalt-soft, var(--accent-soft)); }
.ns-classification { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; color: var(--text-2); font-size: 0.8rem; }
.ns-date { font-family: var(--font-mono); font-size: 0.82rem; letter-spacing: -0.01em; color: var(--text-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ns-days { font-family: var(--font-mono); font-size: 0.84rem; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
.ns-data-table .align-right { text-align: right; }.ns-data-table .align-center { text-align: center; }
.ns-data-table input[type="checkbox"] { width: 16px; height: 16px; min-height: 0; margin: 0; accent-color: var(--accent); vertical-align: middle; opacity: 1; }
.ns-unknown, .ns-muted { color: var(--text-2); }
.ns-data-table abbr { text-decoration: none; cursor: help; }
.ns-expanded-row > td { padding: 0 20px 20px 54px; background: var(--accentSoft); border-bottom: 1px solid var(--border-soft, var(--border)); }
.ns-parties-detail { padding: 14px 0 0 14px; border-left: 3px solid var(--p3-cyan, var(--accent)); animation: ns-p3-expand-in 140ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.ns-parties-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.ns-parties-heading strong { font-size: 0.8125rem; }
.ns-close-parties { display: grid; place-items: center; width: 32px; height: 32px; min-height: 0; background: none; border: 1px solid var(--border); border-radius: 6px; color: var(--text); cursor: pointer; }
.ns-parties-detail dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 28px; margin: 10px 0 14px; }
.ns-parties-detail dt { font-size: 0.72rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-3); margin-bottom: 3px; }
.ns-parties-detail dd { margin: 0; color: var(--text); font-weight: 500; line-height: 1.5; white-space: pre-line; overflow-wrap: anywhere; }
.ns-detail-link { display: inline-flex; align-items: center; gap: 8px; min-height: 0; border: 0; padding: 4px 0; background: none; color: var(--accent); cursor: pointer; font: inherit; font-size: 0.75rem; }
.ns-register button:focus-visible, .ns-table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 3px; }
.ns-register-footer { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px 20px; padding: 11px 20px; background: var(--surface-2); border-top: 1px solid var(--border-soft, var(--border)); }
.ns-legend-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ns-legend-item { display: inline-flex; align-items: center; gap: 6px; }
.ns-legend-dot { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; }
.ns-legend-dot.is-red { background: var(--danger, #dc2626); }
.ns-legend-dot.is-amber { background: var(--warn, #d97706); }
.ns-legend-sep { opacity: 0.45; }
.ns-mobile-hint { display: none; }
.ns-empty-cell { padding: 48px 20px !important; text-align: center; }.ns-empty-cell p { color: var(--text-2); }
.ns-sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.is-density-compact .ns-data-row { height: 56px; }.is-density-compact .ns-data-table td { padding-top: 7px; padding-bottom: 7px; }
@media (orientation: landscape) and (max-height: 500px) {
    .ns-table-scroll { max-height: none; }
}
@media (max-width: 1024px) {
    .ns-data-table col.col-no,
    .ns-data-table th.ns-col-no-h,
    .ns-data-table td.ns-row-number {
        display: none;
    }
}
@media (max-width: 760px) {
    .ns-register-heading { align-items: center; padding: 12px 14px; }.ns-register-heading div { flex-direction: row; flex-wrap: wrap; gap: 8px; }.ns-register-help { display: none; }
    .ns-table-scroll { max-height: none; overflow: visible; }
    .ns-data-table { min-width: 0; display: block; }
    .ns-data-table colgroup { display: none; }
    .ns-data-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .ns-data-table tbody { display: block; }
    .ns-data-row, .is-density-compact .ns-data-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; height: auto; padding: 13px 14px; gap: 6px 10px; border-bottom: 1px solid var(--border-soft, var(--border)); transition: transform 140ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), background-color 140ms ease; }
    .ns-data-row:active { transform: scale(0.99); }
    .ns-data-table .ns-data-row td { display: block; padding: 0; border: 0; text-align: left; }
    .ns-data-table .ns-data-row .ns-row-number,
    .ns-data-table .ns-data-row .ns-date,
    .ns-data-table .ns-data-row .cell-anon,
    .ns-copy-btn { display: none; }
    .cell-number, .cell-party, .cell-kind { grid-column: 1 / -1; }
    .cell-party { padding: 0 !important; border: 0 !important; }
    .ns-number { font-size: 0.85rem; white-space: normal; overflow-wrap: anywhere; }
    .ns-party-name { white-space: normal; }
    .ns-party-button { min-height: 38px; }
    .ns-classification { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
    .cell-status { display: flex !important; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
    .ns-next-hearing { display: inline; margin-top: 0; }
    .ns-days { text-align: right !important; white-space: nowrap; font-weight: 700; color: var(--text-2); align-self: center; }
    .ns-days.has-days::after { content: ' hr'; font-weight: 500; opacity: 0.72; }
    td[data-label]::before { display: none; }
    .ns-expanded-row, .ns-expanded-row > td { display: block; }
    .ns-expanded-row > td { padding: 0 14px 14px; }
    .ns-parties-detail dl { grid-template-columns: 1fr; }
    .ns-register-footer { display: none; }
}
</style>
