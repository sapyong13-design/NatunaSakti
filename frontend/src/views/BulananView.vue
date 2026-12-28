<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '../components/shell/PageHeader.vue'
import BulananFilterBar from '../components/report/BulananFilterBar.vue'
import ReportTable from '../components/report/ReportTable.vue'
import ReportHistoryModal from '../components/report/ReportHistoryModal.vue'
import { getPerkaraLaporanBulanan, downloadLaporanBulanan, getLaporanHistory, deleteLaporanHistory } from '../lib/api'
import { buildReportPreviewSummary, isPerdataEksekusiRow, isDispensasiNikahRow, isReportRowIncomplete, isTilangRow } from '../lib/reportPreviewSummary'

const route = useRoute()

const jenisCanonical = computed(() => {
    const j = (route.params.jenis || 'pidana').toLowerCase()
    return j.charAt(0).toUpperCase() + j.slice(1)
})

const bulan = ref(new Date().getMonth() + 1)
const tahun = ref(new Date().getFullYear())
const end = ref(defaultMonthlyEndIso(bulan.value, tahun.value))
const format = ref('docx')
const rows = ref([])
const loading = ref(false)
const exporting = ref(false)
const errorMessage = ref('')
const historyOpen = ref(false)
const historyLoading = ref(false)
const historyItems = ref([])
const highlightHistoryId = ref(null)
const previewFilter = ref('all')

const summary = computed(() => buildReportPreviewSummary(rows.value, jenisCanonical.value))
const filteredRows = computed(() => {
    if (previewFilter.value === 'registered') return rows.value.filter(r => r.laporan_terdaftar_bulan_ini)
    if (previewFilter.value === 'hearing') return rows.value.filter(r => r.laporan_sidang_bulan_ini)
    if (previewFilter.value === 'incomplete') return rows.value.filter(isReportRowIncomplete)
    if (previewFilter.value === 'tilang') return rows.value.filter(isTilangRow)
    if (previewFilter.value === 'anonMinutasi') return rows.value.filter(r => r.sipp_status === 'Minutasi' && r.sipp_pihak_dipublikasikan === 'T')
    if (previewFilter.value === 'eksekusi') return rows.value.filter(isPerdataEksekusiRow)
    if (previewFilter.value === 'dispensasi') return rows.value.filter(isDispensasiNikahRow)
    if (previewFilter.value === 'minutasi') return rows.value.filter(r => r.sipp_status === 'Minutasi')
    return rows.value
})
function toIsoDate(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function defaultMonthlyEndIso(month, year) {
    const date = new Date(year, month, 0)
    while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() - 1)
    return toIsoDate(date)
}

async function fetchData() {
    loading.value = true
    errorMessage.value = ''
    try {
        // Fetch perkara yang daftar ATAU sidang di bulan ini
        const data = await getPerkaraLaporanBulanan(
            jenisCanonical.value,
            bulan.value,
            tahun.value,
            end.value
        )
        rows.value = Array.isArray(data) ? data : []
    } catch (err) {
        console.error('Fetch failed:', err.message)
        errorMessage.value = 'Gagal mengambil data: ' + err.message
    } finally {
        loading.value = false
    }
}

async function handleExport() {
    exporting.value = true
    errorMessage.value = ''
    try {
        const download = await downloadLaporanBulanan(jenisCanonical.value, bulan.value, tahun.value, format.value, undefined, end.value)
        const url  = URL.createObjectURL(download.blob)
        const a    = document.createElement('a')
        a.href     = url
        a.download = download.filename
        a.click()
        URL.revokeObjectURL(url)
        await loadHistory()
        highlightHistoryId.value = historyItems.value[0]?.id ?? null
        historyOpen.value = true
    } catch (err) {
        console.error('Export failed:', err.message)
        errorMessage.value = 'Gagal membuat file: ' + err.message
    } finally {
        exporting.value = false
    }
}

async function loadHistory() {
    historyLoading.value = true
    try {
        historyItems.value = await getLaporanHistory({ tipe: 'bulanan', jenis: jenisCanonical.value })
    } catch (err) {
        errorMessage.value = 'Gagal mengambil riwayat laporan: ' + err.message
    } finally {
        historyLoading.value = false
    }
}

async function openHistory() {
    highlightHistoryId.value = null
    historyOpen.value = true
    await loadHistory()
}

async function removeHistory(item) {
    await deleteLaporanHistory(item.id)
    await loadHistory()
}

watch(() => route.params.jenis, () => { previewFilter.value = 'all'; fetchData() })
watch([tahun, bulan], () => {
    end.value = defaultMonthlyEndIso(bulan.value, tahun.value)
})
watch(end, () => fetchData())

onMounted(fetchData)
</script>

<template>
    <div>
        <PageHeader
            eyebrow="Laporan Bulanan"
            :title="`Perkara ${jenisCanonical}`"
        />

        <BulananFilterBar
            v-model:bulan="bulan"
            v-model:tahun="tahun"
            v-model:end="end"
            v-model:format="format"
            :loading="loading"
            :exporting="exporting"
            :can-export="true"
            @fetch="fetchData"
            @export="handleExport"
            @history="openHistory"
        >
            <template v-if="!loading && rows.length" #summary>
                <div class="ns-report-summary-chips" aria-label="Ringkasan komposisi laporan">
                    <button type="button" class="ns-summary-chip" :class="{ 'is-active': previewFilter === 'all' }" @click="previewFilter = 'all'">
                        Semua <strong>{{ summary.total }}</strong>
                    </button>
                    <button
                        v-for="sec in summary.sections"
                        :key="sec.key"
                        type="button"
                        class="ns-summary-chip"
                        :class="{ 'is-active': previewFilter === sec.key }"
                        @click="previewFilter = previewFilter === sec.key ? 'all' : sec.key"
                    >
                        {{ sec.label }} <strong>{{ sec.value }}</strong>
                    </button>
                    <button
                        v-if="summary.incomplete > 0"
                        type="button"
                        class="ns-summary-chip is-warn"
                        :class="{ 'is-active': previewFilter === 'incomplete' }"
                        :title="`Anonimisasi belum diisi: ${summary.missingAnon} · Minutasi tanpa tgl putus: ${summary.missingPutus}`"
                        @click="previewFilter = previewFilter === 'incomplete' ? 'all' : 'incomplete'"
                    >
                        Perlu cek data <strong>{{ summary.incomplete }}</strong>
                    </button>
                </div>
            </template>
        </BulananFilterBar>

        <div v-if="errorMessage" class="ns-report-error" role="alert">
            <strong>Proses laporan gagal</strong>
            <span>{{ errorMessage }}</span>
            <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost ns-report-retry" @click="fetchData">Coba lagi</button>
        </div>

        <ReportTable :rows="filteredRows" :loading="loading" />
        <ReportHistoryModal
            :show="historyOpen"
            :items="historyItems"
            :loading="historyLoading"
            :highlight-id="highlightHistoryId"
            title="Riwayat Generate Laporan Bulanan"
            @close="historyOpen = false; highlightHistoryId = null"
            @delete="removeHistory"
        />
    </div>
</template>

<style scoped>
.ns-report-summary {
    margin: 0 0 12px;
}
.ns-report-summary-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
@media (max-width: 768px) {
    .ns-report-summary-chips {
        flex-wrap: nowrap;
        overflow-x: auto;
        scrollbar-width: none;
        padding-bottom: 2px;
        padding-right: 18px;
        -webkit-mask-image: linear-gradient(to right, #000 88%, transparent 100%);
        mask-image: linear-gradient(to right, #000 88%, transparent 100%);
    }
    .ns-report-summary-chips::-webkit-scrollbar {
        display: none;
    }
    .ns-summary-chip {
        flex: 0 0 auto;
        white-space: nowrap;
    }
}
.ns-summary-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 11px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text-2);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
}
.ns-summary-chip strong {
    color: var(--text);
    font-variant-numeric: tabular-nums;
}
.ns-summary-chip.is-active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
}
.ns-summary-chip.is-warn {
    border-color: color-mix(in srgb, var(--warn) 42%, transparent);
    color: var(--warn);
}
.ns-summary-chip.is-warn.is-active {
    background: var(--warn-soft);
    border-color: var(--warn);
}
.ns-report-error {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 12px;
    align-items: center;
    margin: 0 0 12px;
    padding: 12px;
    background: color-mix(in srgb, var(--danger, #C75B4A) 10%, var(--surface));
    border: 1px solid color-mix(in srgb, var(--danger, #C75B4A) 30%, var(--border));
    border-radius: 10px;
}

.ns-report-error strong,
.ns-report-error span {
    min-width: 0;
}

.ns-report-error span {
    color: var(--text-2);
    font-size: 12px;
}

.ns-report-retry {
    grid-row: 1 / span 2;
    grid-column: 2;
}

@media (max-width: 560px) {
    .ns-report-error {
        grid-template-columns: 1fr;
    }

    .ns-report-retry {
        grid-row: auto;
        grid-column: 1;
        width: 100%;
    }
}
</style>
