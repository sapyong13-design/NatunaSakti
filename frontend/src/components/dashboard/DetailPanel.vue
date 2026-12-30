<script setup>
import { ref, watch, computed, nextTick } from 'vue'
import Icon from '../Icon.vue'
import TacticalEmptyArt from '../art/TacticalEmptyArt.vue'
import { useTheme } from '../../composables/useTheme'
import { useCopyText } from '../../composables/useCopyText'
import { getJadwalSidang, refreshJadwal, getPutusanPerkara, refreshPutusan, deletePerkara } from '../../lib/api'
import { parseDateIndo, formatDateIndo } from '../../lib/date'
import { buildPutusanDisplay } from '../../lib/putusanDisplay'
import { formatPartyText, formatRoomName } from '../../lib/sicepuFormat'

const props = defineProps({
    row: { type: Object, default: null },
    open: { type: Boolean, default: false },
    hasPrev: { type: Boolean, default: false },
    hasNext: { type: Boolean, default: false },
    positionLabel: { type: String, default: '' }
})

const emit = defineEmits(['close', 'deleted', 'navigate'])

const navDir = ref('next')

function emitNavigate(dir) {
    navDir.value = dir < 0 ? 'prev' : 'next'
    emit('navigate', dir)
}

function onPanelKeydown(event) {
    if (event.key === 'Escape') {
        if (deleteConfirmOpen.value) {
            event.stopPropagation()
            cancelDelete()
            return
        }
        closePanel()
        return
    }
    const tag = event.target?.tagName
    if (tag && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tag)) return
    if (event.key === 'ArrowUp' && props.hasPrev) {
        event.preventDefault()
        emitNavigate(-1)
    } else if (event.key === 'ArrowDown' && props.hasNext) {
        event.preventDefault()
        emitNavigate(1)
    }
}

const { copiedKey, copyText } = useCopyText()

const jadwal = ref([])
const putusan = ref(null)
const activeTab = ref('jadwal')
const theme = useTheme()
const isDark = computed(() => theme.mode.value === 'dark')
const loadingJadwal = ref(false)
const loadingPutusan = ref(false)
const refreshing = ref(false)
const refreshingPutusan = ref(false)
const deleting = ref(false)
const deleteConfirmOpen = ref(false)
const panelRef = ref(null)
const actionError = ref('')

// Get month and year from Indonesian/ISO date string
function getMonthFromIndoDate(dateStr) {
    if (!dateStr) return null
    const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
                    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
    const date = parseDateIndo(dateStr)
    return date ? `${months[date.getMonth()]} ${date.getFullYear()}` : null
}
// Format date to Indonesian
function formatDate(date) {
    return formatDateIndo(date)
}

function getJadwalDateParts(dateStr) {
    const date = parseDateIndo(dateStr)
    if (!date) {
        return {
            day: '-',
            month: 'TBD',
            weekday: 'Tanggal',
            year: ''
        }
    }

    return {
        day: String(date.getDate()).padStart(2, '0'),
        month: date.toLocaleDateString('id-ID', { month: 'short' }).replace('.', '').toUpperCase(),
        weekday: date.toLocaleDateString('id-ID', { weekday: 'long' }),
        year: String(date.getFullYear())
    }
}

// Group jadwal by month - hanya yang punya tanggal valid
const groupedJadwal = computed(() => {
    const groups = {}
    jadwal.value.forEach((j, i) => {
        const month = getMonthFromIndoDate(j.tanggal)
        if (!month) return // Skip jadwal tanpa tanggal valid
        if (!groups[month]) groups[month] = []
        groups[month].push({ ...j, originalIndex: i })
    })
    return groups
})

// Jadwal tanpa tanggal valid (pisah)
const jadwalTanpaTanggal = computed(() => {
    return jadwal.value.filter((j, i) => !getMonthFromIndoDate(j.tanggal))
})

// Get the last jadwal index (for Minutasi "Selesai" badge)
const lastJadwalIndex = computed(() => {
    return jadwal.value.length > 0 ? jadwal.value.length - 1 : -1
})

// Check if this is the last jadwal
function isLastJadwal(originalIndex) {
    return originalIndex === lastJadwalIndex.value
}

// Check if a jadwal object is the last one (for jadwal tanpa tanggal)
function isLastJadwalItem(jadwalItem) {
    if (lastJadwalIndex.value < 0) return false
    const lastJadwal = jadwal.value[lastJadwalIndex.value]
    // Compare by reference or by unique properties
    return lastJadwal === jadwalItem ||
           (lastJadwal.tanggal === jadwalItem.tanggal &&
            lastJadwal.agenda === jadwalItem.agenda &&
            lastJadwal.ruangan === jadwalItem.ruangan)
}

// Get jenis sidang color
function getJenisColor(jenis) {
    const colors = {
        'Pembacaan Putusan': '#10b981',
        'Pemeriksaan Saksi': '#3b82f6',
        'Pembuktian': '#f59e0b',
        'Konsolidasi': '#8b5cf6',
        'Tanggapan Terdakwa': '#ef4444',
        'Tuntutan': '#ec4899',
        'Pledoi': '#06b6d4',
        'Replik': '#84cc16'
    }
    return colors[jenis] || '#9ca3af'
}

// Get jenis perkara top accent color for clean flat header
function getJenisPerkaraAccent(jenis) {
    const accents = {
        'Pidana': '#ef4444',
        'Perdata': '#10b981',
        'Perikanan': '#3b82f6',
        'Hukum': '#f59e0b'
    }
    return accents[jenis] || 'var(--accent)'
}

// Calculate progress
const jadwalProgress = computed(() => {
    if (!jadwal.value.length) return { completed: 0, total: 0, percentage: 0 }
    const isMinutasi = props.row?.sipp_status === 'Minutasi'
    if (isMinutasi) return { completed: jadwal.value.length, total: jadwal.value.length, percentage: 100 }
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const completed = jadwal.value.filter(j => {
        const date = parseDateIndo(j.tanggal)
        return date && date < today
    }).length
    return {
        completed,
        total: jadwal.value.length,
        percentage: Math.round((completed / jadwal.value.length) * 100)
    }
})

async function loadJadwal(nomor) {
    loadingJadwal.value = true
    jadwal.value = []
    try {
        const res = await getJadwalSidang(nomor)
        jadwal.value = res.jadwal || []
    } catch (err) {
        console.error('Load jadwal failed:', err.message)
    } finally {
        loadingJadwal.value = false
    }
}

async function handleRefreshJadwal() {
    if (!props.row) return
    refreshing.value = true
    actionError.value = ''
    try {
        const res = await refreshJadwal(props.row.nomor_perkara)
        jadwal.value = res.jadwal || []
    } catch (err) {
        console.error('Refresh jadwal failed:', err.message)
        actionError.value = 'Gagal refresh jadwal: ' + err.message
    } finally {
        refreshing.value = false
    }
}

function requestDelete() {
    if (!props.row || deleting.value) return
    actionError.value = ''
    deleteConfirmOpen.value = true
}

function cancelDelete() {
    if (deleting.value) return
    deleteConfirmOpen.value = false
}

async function confirmDelete() {
    if (!props.row) return
    deleting.value = true
    actionError.value = ''
    try {
        await deletePerkara(props.row.id)
        deleteConfirmOpen.value = false
        emit('deleted', props.row.nomor_perkara)
        emit('close')
    } catch (err) {
        console.error('Delete failed:', err.message)
        actionError.value = 'Gagal hapus: ' + err.message
    } finally {
        deleting.value = false
        deleteConfirmOpen.value = false
    }
}

async function loadPutusan(nomor) {
    loadingPutusan.value = true
    putusan.value = null
    try {
        const res = await getPutusanPerkara(nomor)
        putusan.value = res.putusan || null
    } catch (err) {
        console.error('Load putusan failed:', err.message)
    } finally {
        loadingPutusan.value = false
    }
}

function closePanel() {
    deleteConfirmOpen.value = false
    emit('close')
}

async function handleRefreshPutusan() {
    if (!props.row) return
    refreshingPutusan.value = true
    actionError.value = ''
    try {
        const res = await refreshPutusan(props.row.nomor_perkara)
        putusan.value = res.putusan || null
    } catch (err) {
        console.error('Refresh putusan failed:', err.message)
        actionError.value = 'Gagal refresh putusan: ' + err.message
    } finally {
        refreshingPutusan.value = false
    }
}

const hasPutusanData = computed(() => {
    return putusanDisplay.value.hasData
})

const putusanDisplay = computed(() => buildPutusanDisplay(putusan.value))

const putusanRows = computed(() => {
    return putusanDisplay.value.summary
})

// Check if jadwal is upcoming, past, or completed
function getJadwalStatus(jadwalItem, isMinutasi) {
    if (!jadwalItem.tanggal) return 'unknown'
    // Parse Indonesian date format using utility
    const jadwalDate = parseDateIndo(jadwalItem.tanggal)
    if (!jadwalDate) return 'unknown'

    const today = new Date()
    today.setHours(0, 0, 0, 0)
    return jadwalDate >= today ? 'upcoming' : 'past'
}

watch(() => props.row, (newRow) => {
    deleteConfirmOpen.value = false
    if (newRow) {
        activeTab.value = 'jadwal'
        loadJadwal(newRow.nomor_perkara)
        loadPutusan(newRow.nomor_perkara)
    }
})

const dragStartY = ref(null)
const dragY = ref(0)

function onSheetTouchStart(e) {
    if (typeof window !== 'undefined' && window.innerWidth > 768) return
    const touch = e.touches?.[0]
    if (!touch) return
    dragStartY.value = touch.clientY
}

function onSheetTouchMove(e) {
    if (dragStartY.value === null) return
    const touch = e.touches?.[0]
    if (!touch) return
    const delta = touch.clientY - dragStartY.value
    dragY.value = delta > 0 ? Math.min(delta, 240) : 0
}

function onSheetTouchEnd() {
    if (dragStartY.value === null) return
    const shouldClose = dragY.value > 84
    dragStartY.value = null
    dragY.value = 0
    if (shouldClose) closePanel()
}

watch(() => props.open, async (open) => {
    dragStartY.value = null
    dragY.value = 0
    if (!open) return
    await nextTick()
    panelRef.value?.focus()
})
</script>

<template>
    <Teleport to="body">
        <Transition name="ns-backdrop">
            <div v-if="open" class="ns-detail-backdrop" @click="closePanel" />
        </Transition>
        <Transition name="ns-panel">
            <aside
                v-if="open && row"
                ref="panelRef"
                class="ns-detail-panel"
                :style="dragY > 0 ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined"
                role="dialog"
                aria-modal="true"
                :aria-label="`Detail perkara ${row.nomor_perkara}`"
                tabindex="-1"
                @keydown="onPanelKeydown"
            >
                <header
                    class="ns-detail-head"
                    :style="{ '--jenis-accent': getJenisPerkaraAccent(row.jenis_perkara) }"
                    @touchstart.passive="onSheetTouchStart"
                    @touchmove.passive="onSheetTouchMove"
                    @touchend="onSheetTouchEnd"
                >
                    <div class="ns-sheet-handle" aria-hidden="true">
                        <span class="ns-sheet-grip" />
                    </div>
                    <div>
                        <div class="ns-detail-eyebrow">
                            <span class="ns-detail-type-pill" :class="`is-${String(row.jenis_perkara || '').toLowerCase()}`">
                                {{ row.jenis_perkara || 'Perkara' }}
                            </span>
                        </div>
                        <div class="ns-detail-title-row">
                            <h2 class="ns-detail-title ns-mono">{{ row.nomor_perkara }}</h2>
                            <button
                                v-if="row.nomor_perkara"
                                type="button"
                                class="ns-detail-copy-btn"
                                :class="{ 'is-copied': copiedKey === `dp-${row.id || row.nomor_perkara}` }"
                                :title="`Salin ${row.nomor_perkara}`"
                                :aria-label="`Salin nomor perkara ${row.nomor_perkara}`"
                                @click="copyText(row.nomor_perkara, `dp-${row.id || row.nomor_perkara}`)"
                            >
                                <Icon :name="copiedKey === `dp-${row.id || row.nomor_perkara}` ? 'check' : 'copy'" :size="13" />
                            </button>
                        </div>
                        <div class="ns-detail-pihak">{{ formatPartyText(row.para_pihak) || '—' }}</div>
                    </div>
                    <div class="ns-detail-head-actions">
                        <span v-if="positionLabel" class="ns-detail-pos-pill">{{ positionLabel }}</span>
                        <button
                            v-if="hasPrev || hasNext"
                            type="button"
                            class="ns-icon-btn ns-icon-btn-light"
                            :disabled="!hasPrev"
                            title="Perkara sebelumnya (↑)"
                            aria-label="Perkara sebelumnya"
                            @click="emitNavigate(-1)"
                        >
                            ↑
                        </button>
                        <button
                            v-if="hasPrev || hasNext"
                            type="button"
                            class="ns-icon-btn ns-icon-btn-light"
                            :disabled="!hasNext"
                            title="Perkara berikutnya (↓)"
                            aria-label="Perkara berikutnya"
                            @click="emitNavigate(1)"
                        >
                            ↓
                        </button>
                        <button class="ns-icon-btn ns-icon-btn-light" type="button" @click="closePanel" aria-label="Tutup detail perkara">
                            <Icon name="close" :size="18" class="close-icon" />
                        </button>
                    </div>
                </header>

                <div class="ns-detail-body">
                    <Transition :name="navDir === 'prev' ? 'ns-case-slide-down' : 'ns-case-slide-up'" mode="out-in">
                    <div :key="row.id || row.nomor_perkara" class="ns-detail-case-wrap">
                    <div class="ns-detail-status-card">
                        <span class="ns-detail-status-pulse" />
                        <div>
                            <div>{{ row.sipp_status || 'Status tidak diketahui' }}</div>
                            <div class="ns-detail-status-sub">Lama proses: {{ row.sipp_lama_proses || '—' }}</div>
                        </div>
                    </div>
                    <div v-if="(row.sipp_status === 'Minutasi' && !row.tanggal_putus) || (Number(row.tahun_masuk) >= 2023 && !['T', 'Y'].includes(row.sipp_pihak_dipublikasikan))" class="ns-detail-warning" role="status">
                        <Icon name="alert" :size="14" />
                        <span>
                            Kelengkapan SIPP:
                            <template v-if="row.sipp_status === 'Minutasi' && !row.tanggal_putus">tanggal putus belum terisi</template>
                            <template v-if="row.sipp_status === 'Minutasi' && !row.tanggal_putus && Number(row.tahun_masuk) >= 2023 && !['T', 'Y'].includes(row.sipp_pihak_dipublikasikan)"> · </template>
                            <template v-if="Number(row.tahun_masuk) >= 2023 && !['T', 'Y'].includes(row.sipp_pihak_dipublikasikan)">flag anonimisasi belum diisi</template>
                        </span>
                    </div>

                    <div class="ns-detail-section">
                        <div class="ns-detail-section-title">Informasi Perkara</div>
                        <div class="ns-detail-grid">
                            <div v-if="row.sipp_klasifikasi" class="ns-detail-field">
                                <div class="ns-detail-field-label">Klasifikasi</div>
                                <div class="ns-detail-field-value">{{ row.sipp_klasifikasi }}</div>
                            </div>
                            <div v-if="row.sipp_tanggal_register" class="ns-detail-field">
                                <div class="ns-detail-field-label">Tanggal Register</div>
                                <div class="ns-detail-field-value">{{ formatDate(row.sipp_tanggal_register) }}</div>
                            </div>
                            <div v-if="row.tahun_masuk" class="ns-detail-field">
                                <div class="ns-detail-field-label">Tahun Masuk</div>
                                <div class="ns-detail-field-value">{{ row.tahun_masuk }}</div>
                            </div>
                            <div v-if="row.tanggal_putus" class="ns-detail-field">
                                <div class="ns-detail-field-label">Tanggal Putus</div>
                                <div class="ns-detail-field-value">{{ formatDate(row.tanggal_putus) }}</div>
                            </div>
                            <div class="ns-detail-field">
                                <div class="ns-detail-field-label">Anonimisasi</div>
                                <div class="ns-detail-field-value">
                                    <span v-if="row.sipp_pihak_dipublikasikan === 'T'" class="ns-anon-pill is-masked">
                                        Disamarkan (T)
                                    </span>
                                    <span v-else-if="row.sipp_pihak_dipublikasikan === 'Y'" class="ns-anon-pill is-public">
                                        Publik (Y)
                                    </span>
                                    <span v-else class="ns-anon-pill is-unknown">
                                        Belum diisi
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="ns-detail-tabs" role="tablist" aria-label="Detail SIPP">
                        <span class="ns-detail-tab-glider" :class="{ 'is-right': activeTab === 'putusan' }" aria-hidden="true" />
                        <button
                            type="button"
                            class="ns-detail-tab"
                            :class="{ 'is-active': activeTab === 'jadwal' }"
                            role="tab"
                            :aria-selected="activeTab === 'jadwal'"
                            @click="activeTab = 'jadwal'"
                        >
                            <Icon name="calendar" :size="13" />
                            Jadwal
                        </button>
                        <button
                            type="button"
                            class="ns-detail-tab"
                            :class="{ 'is-active': activeTab === 'putusan' }"
                            role="tab"
                            :aria-selected="activeTab === 'putusan'"
                            @click="activeTab = 'putusan'"
                        >
                            <Icon name="scale" :size="13" />
                            Putusan
                        </button>
                    </div>

                    <Transition name="ns-detail-wipe" mode="out-in">
                    <div v-if="activeTab === 'jadwal'" key="detail-jadwal" class="ns-detail-section ns-jadwal-section">
                        <div class="ns-detail-section-title">Jadwal Sidang</div>

                        <!-- Progress Bar / Compact Minutasi Pill -->
                        <div v-if="jadwal.length > 0 && row.sipp_status === 'Minutasi'" class="ns-jadwal-minutasi-pill">
                            <Icon name="check" :size="12" />
                            <span>{{ jadwal.length }} Sidang · Selesai</span>
                        </div>
                        <div v-else-if="jadwal.length > 0" class="ns-jadwal-progress-wrap">
                            <div class="ns-jadwal-progress-info">
                                <span class="ns-progress-label">Progres Sidang</span>
                                <span class="ns-progress-value">{{ jadwalProgress.completed }} dari {{ jadwalProgress.total }} selesai ({{ jadwalProgress.percentage }}%)</span>
                            </div>
                            <div class="ns-jadwal-progress-bar">
                                <div class="ns-jadwal-progress-fill" :style="{ width: `${jadwalProgress.percentage}%` }"></div>
                            </div>
                        </div>

                        <!-- Loading Skeleton -->
                        <div v-if="loadingJadwal" class="ns-jadwal-loading">
                            <div v-for="i in 3" :key="i" class="ns-jadwal-skeleton">
                                <div class="ns-jadwal-skeleton-date"></div>
                                <div class="ns-jadwal-skeleton-time"></div>
                                <div class="ns-jadwal-skeleton-content"></div>
                                <div class="ns-jadwal-skeleton-content-sm"></div>
                            </div>
                        </div>

                        <!-- Empty State -->
                        <TacticalEmptyArt
                            v-else-if="!jadwal.length"
                            compact
                            title="Tidak ada jadwal sidang"
                            subtitle="Klik Refresh Jadwal untuk memuat data terbaru dari SIPP."
                        />

                        <!-- Jadwal Timeline with Month Grouping -->
                        <div v-else class="ns-jadwal-timeline">
                            <template v-for="(group, month) in groupedJadwal" :key="month">
                                <!-- Month Header -->
                                <div class="ns-jadwal-month-header">{{ month }}</div>

                                <div
                                    v-for="(j, i) in group"
                                    :key="j.originalIndex"
                                    class="ns-jadwal-card"
                                    :class="{
                                        'is-upcoming': getJadwalStatus(j, false) === 'upcoming' && row.sipp_status !== 'Minutasi',
                                        'is-past': getJadwalStatus(j, false) === 'past' && row.sipp_status !== 'Minutasi',
                                        'is-completed': row.sipp_status === 'Minutasi' && isLastJadwal(j.originalIndex) && (!j.alasanDitunda || j.alasanDitunda === '0'),
                                        'is-postponed': j.alasanDitunda && j.alasanDitunda !== '0'
                                    }"
                                    :style="{
                                        '--card-idx': Math.min(j.originalIndex, 7)
                                    }"
                                >
                                    <div class="ns-jadwal-date-inline">
                                        <strong>{{ getJadwalDateParts(j.tanggal).day }} {{ getJadwalDateParts(j.tanggal).month }} {{ getJadwalDateParts(j.tanggal).year }}</strong>
                                        <span class="ns-jadwal-weekday">{{ getJadwalDateParts(j.tanggal).weekday }}</span>
                                    </div>

                                    <!-- Badges -->
                                    <div class="ns-jadwal-badges">
                                        <!-- Selesai Badge HANYA untuk jadwal terakhir saat Minutasi -->
                                        <div v-if="row.sipp_status === 'Minutasi' && isLastJadwal(j.originalIndex) && (!j.alasanDitunda || j.alasanDitunda === '0')" class="ns-jadwal-completed-badge">
                                            <Icon name="check" :size="9" />
                                            Selesai
                                        </div>

                                        <!-- Postponed Badge (tetap tampil meskipun Minutasi) -->
                                        <div v-if="j.alasanDitunda && j.alasanDitunda !== '0'" class="ns-jadwal-postponed-badge">
                                            <Icon name="gavel" :size="11" />
                                            Ditunda
                                        </div>

                                        <!-- Scheduled Badge untuk Upcoming (bukan Minutasi) -->
                                        <div v-else-if="getJadwalStatus(j, false) === 'upcoming' && row.sipp_status !== 'Minutasi'" class="ns-jadwal-scheduled-badge">
                                            <Icon name="clock" :size="11" />
                                            Dijadwalkan
                                        </div>

                                        <!-- Past Badge untuk jadwal yang sudah lewat (bukan Minutasi) -->
                                        <div v-else-if="getJadwalStatus(j, false) === 'past' && row.sipp_status !== 'Minutasi'" class="ns-jadwal-past-badge">
                                            Lewat
                                        </div>
                                    </div>

                                    <!-- Jam & Ruangan (tanggal sudah ditampilkan di tile kalender) -->
                                    <div v-if="j.jam || j.ruangan" class="ns-jadwal-datetime-row">
                                        <div v-if="j.jam" class="ns-jadwal-time">
                                            <Icon name="clock" :size="11" />
                                            {{ j.jam }}
                                        </div>
                                        <div v-if="j.ruangan" class="ns-jadwal-room">
                                            <Icon name="location" :size="11" />
                                            {{ formatRoomName(j.ruangan) }}
                                        </div>
                                    </div>

                                    <!-- Agenda -->
                                    <div class="ns-jadwal-agenda">{{ j.agenda || '—' }}</div>

                                    <!-- Alasan Ditunda -->
                                    <div v-if="j.alasanDitunda && j.alasanDitunda !== '0'" class="ns-jadwal-postponed">
                                        <Icon name="alert" :size="11" />
                                        Ditunda: {{ j.alasanDitunda }}
                                    </div>
                                </div>
                            </template>

                            <!-- Jadwal tanpa tanggal valid -->
                            <template v-if="jadwalTanpaTanggal.length > 0">
                                <div class="ns-jadwal-month-header is-undated">Tanggal belum diisi</div>
                                <div
                                    v-for="(j, i) in jadwalTanpaTanggal"
                                    :key="'no-date-' + i"
                                    class="ns-jadwal-card is-undated"
                                    :style="{ '--card-idx': Math.min(i, 7) }"
                                    :class="{
                                        'is-postponed': j.alasanDitunda && j.alasanDitunda !== '0'
                                    }"
                                >
                                    <div class="ns-jadwal-date-inline">
                                        <span class="ns-jadwal-undated-tag">Tanggal belum diisi</span>
                                    </div>

                                    <!-- Badges -->
                                    <div class="ns-jadwal-badges">
                                        <!-- Postponed Badge (prioritas) -->
                                        <div v-if="j.alasanDitunda && j.alasanDitunda !== '0'" class="ns-jadwal-postponed-badge">
                                            <Icon name="gavel" :size="11" />
                                            Ditunda
                                        </div>
                                        <!-- Selesai Badge hanya untuk item terakhir saat Minutasi -->
                                        <div v-else-if="row.sipp_status === 'Minutasi' && isLastJadwalItem(j) && (!j.alasanDitunda || j.alasanDitunda === '0')" class="ns-jadwal-completed-badge">
                                            <Icon name="check" :size="9" />
                                            Selesai
                                        </div>
                                    </div>

                                    <!-- Agenda -->
                                    <div class="ns-jadwal-agenda">{{ j.agenda || 'Jadwal sidang' }}</div>

                                    <!-- Ruangan -->
                                    <div v-if="j.ruangan" class="ns-jadwal-room">
                                        <Icon name="location" :size="11" />
                                        {{ formatRoomName(j.ruangan) }}
                                    </div>
                                </div>
                            </template>
                        </div>
                    </div>

                    <div v-else key="detail-putusan" class="ns-detail-section ns-jadwal-section ns-putusan-section">
                        <div class="ns-detail-section-title">Putusan</div>

                        <div v-if="loadingPutusan" class="ns-jadwal-loading">
                            <div v-for="i in 2" :key="i" class="ns-jadwal-skeleton">
                                <div class="ns-jadwal-skeleton-date"></div>
                                <div class="ns-jadwal-skeleton-content"></div>
                                <div class="ns-jadwal-skeleton-content-sm"></div>
                            </div>
                        </div>

                        <TacticalEmptyArt
                            v-else-if="!hasPutusanData"
                            compact
                            title="Data putusan belum tersedia"
                            subtitle="Klik Refresh Putusan untuk memuat tab putusan dari SIPP."
                        />

                        <div v-else class="ns-putusan-content">
                            <div v-if="putusanRows.length" class="ns-putusan-grid">
                                <div v-for="[label, value] in putusanRows" :key="label" class="ns-detail-field">
                                    <div class="ns-detail-field-label">{{ label }}</div>
                                    <div class="ns-detail-field-value">{{ value }}</div>
                                </div>
                            </div>

                            <div v-if="putusanDisplay.amar" class="ns-putusan-amar">
                                <div class="ns-detail-field-label">Amar Putusan</div>
                                <p>{{ putusanDisplay.amar }}</p>
                            </div>

                        </div>
                    </div>
                    </Transition>
                    </div>
                    </Transition>
                </div>

                <div class="ns-detail-actions">
                    <div v-if="actionError" class="ns-detail-action-error" role="alert">{{ actionError }}</div>
                    <div
                        v-if="deleteConfirmOpen"
                        class="ns-detail-delete-confirm"
                        role="alertdialog"
                        aria-label="Konfirmasi hapus perkara"
                    >
                        <span class="ns-detail-delete-text">
                            Hapus perkara <strong class="ns-mono">{{ row.nomor_perkara }}</strong>?
                        </span>
                        <div class="ns-detail-delete-btns">
                            <button class="ns-btn ns-btn-ghost" type="button" :disabled="deleting" @click="cancelDelete">
                                Batal
                            </button>
                            <button class="ns-btn ns-btn-danger" type="button" :disabled="deleting" @click="confirmDelete">
                                {{ deleting ? 'Menghapus…' : 'Ya, Hapus' }}
                            </button>
                        </div>
                    </div>
                    <template v-else>
                        <button v-if="activeTab === 'jadwal'" class="ns-btn ns-btn-ghost" type="button" :disabled="refreshing" @click="handleRefreshJadwal">
                            <Icon :name="refreshing ? 'sync' : 'refresh'" :size="14" :class="{ 'ns-spin': refreshing, 'refresh-icon': !refreshing }" />
                            {{ refreshing ? 'Memperbarui…' : 'Refresh Jadwal' }}
                        </button>
                        <button v-else class="ns-btn ns-btn-ghost" type="button" :disabled="refreshingPutusan" @click="handleRefreshPutusan">
                            <Icon :name="refreshingPutusan ? 'sync' : 'refresh'" :size="14" :class="{ 'ns-spin': refreshingPutusan, 'refresh-icon': !refreshingPutusan }" />
                            {{ refreshingPutusan ? 'Memperbarui...' : 'Refresh Putusan' }}
                        </button>
                        <button class="ns-btn ns-btn-danger" type="button" :disabled="deleting" @click="requestDelete">
                            <Icon name="trash" :size="14" />
                            Hapus
                        </button>
                    </template>
                </div>
            </aside>
        </Transition>
    </Teleport>
</template>

<style scoped>
.ns-backdrop-enter-active {
    transition: opacity var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-backdrop-leave-active {
    transition: opacity var(--motion-modal-out, 140ms ease-in);
}
.ns-backdrop-enter-from,
.ns-backdrop-leave-to {
    opacity: 0;
}
.ns-panel-enter-active {
    transition: transform var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-panel-leave-active {
    transition: transform var(--motion-modal-out, 140ms ease-in);
}
.ns-panel-enter-from,
.ns-panel-leave-to {
    transform: translateX(100%);
}
.ns-detail-wipe-enter-active {
    transition: opacity 180ms cubic-bezier(0.16, 1, 0.3, 1), transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
}
.ns-detail-wipe-leave-active {
    transition: opacity 95ms ease-in, transform 95ms ease-in;
}
.ns-detail-wipe-enter-from {
    opacity: 0;
    transform: translateX(10px);
}
.ns-detail-wipe-leave-to {
    opacity: 0;
    transform: translateX(-8px);
}

/* Staggered content animations */
.ns-detail-panel > * {
    animation: slideInUp 0.4s ease-out backwards;
}

.ns-detail-head {
    animation-delay: 0ms;
}

.ns-detail-body {
    animation-delay: 60ms;
}

.ns-detail-actions {
    animation-delay: 120ms;
}

@keyframes slideInUp {
    from {
        opacity: 0;
        transform: translateY(12px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

.ns-detail-warning {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 14px;
    padding: 9px 12px;
    border-radius: 8px;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--warning, #b45309);
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.32);
}
/* Progress Bar Styles */
.ns-jadwal-progress-wrap {
    margin-bottom: 16px;
    padding: 12px;
    background: var(--surface-2);
    border-radius: 10px;
    border: 1px solid var(--border);
}

[data-mode="light"] .ns-jadwal-progress-wrap {
    background: var(--bg3);
    border-color: var(--border);
}

[data-mode="dark"] .ns-jadwal-progress-wrap {
    background: var(--bg2);
    border-color: var(--border);
}

.ns-jadwal-progress-info {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
}

.ns-progress-label {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--text);
    text-transform: uppercase;
    letter-spacing: 0.06em;
}

[data-mode="dark"] .ns-progress-label {
    color: var(--text);
}

.ns-progress-value {
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-2);
    font-family: var(--font-mono);
}

[data-mode="dark"] .ns-progress-value {
    color: var(--text-2);
}

.ns-jadwal-progress-bar {
    position: relative;
    height: 8px;
    background: var(--surface);
    border-radius: 10px;
    overflow: hidden;
}

[data-mode="light"] .ns-jadwal-progress-bar {
    background: var(--border);
}

[data-mode="dark"] .ns-jadwal-progress-bar {
    background: var(--surface-2);
}

.ns-jadwal-progress-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--p3-cobalt, #1d4ed8), var(--p3-cyan, #0ea5e9));
    box-shadow: 0 0 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 55%, transparent);
    border-radius: 10px;
    transform-origin: left center;
    animation: ns-detail-bar-grow 360ms 90ms cubic-bezier(0.16, 1, 0.3, 1) both;
    transition: width 0.6s cubic-bezier(0.16, 1, 0.3, 1);
    position: relative;
    overflow: hidden;
}

@keyframes ns-detail-bar-grow {
    from { transform: scaleX(0); }
    to { transform: scaleX(1); }
}

.ns-jadwal-progress-fill::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 -45%;
    width: 34%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.52), transparent);
    animation: ns-telemetry-sheen 440ms 160ms cubic-bezier(0.16, 1, 0.3, 1) both;
    pointer-events: none;
}

/* Vertical Timeline Rail & Spine Draw Animation (#6, #14) */
.ns-jadwal-timeline {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-left: 2px;
}

.ns-jadwal-timeline::before {
    content: "";
    position: absolute;
    left: 7px;
    top: 14px;
    bottom: 14px;
    width: 2px;
    background: linear-gradient(180deg, var(--p3-cyan, var(--accent)) 0%, var(--border) 100%);
    transform-origin: top center;
    animation: ns-spine-draw 280ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

@keyframes ns-spine-draw {
    from { transform: scaleY(0); opacity: 0.2; }
    to { transform: scaleY(1); opacity: 1; }
}

.ns-jadwal-month-header {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0 2px 18px;
    padding: 2px 0;
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--p3-text-accent, var(--accent));
    text-transform: uppercase;
    letter-spacing: 0.08em;
}

.ns-jadwal-month-header::before {
    content: '';
    position: absolute;
    left: -15px;
    width: 10px;
    height: 10px;
    background: var(--p3-cyan, var(--accent));
    border-radius: 50%;
    box-shadow: 0 0 0 3px var(--bg-2, #0E192D);
}

.ns-jadwal-card {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 9px 4px 11px 24px;
    background: transparent;
    border: 0;
    border-bottom: 1px solid var(--border-soft, var(--border));
    border-radius: 0;
    animation: ns-p3-card-up 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    animation-delay: calc(var(--card-idx, 0) * 20ms + 45ms);
    transition: background-color 140ms ease;
}

.ns-jadwal-card::after {
    content: "";
    position: absolute;
    left: 4px;
    top: 15px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--bg-2, #0E192D);
    border: 2px solid var(--border);
    z-index: 1;
}

.ns-jadwal-card:last-child {
    border-bottom: 0;
}

.ns-jadwal-card:hover {
    background: color-mix(in srgb, var(--p3-cyan, var(--accent)) 5%, transparent);
}

.ns-jadwal-card:hover::after,
.ns-jadwal-card.is-upcoming::after {
    background: var(--p3-cyan, var(--accent));
    border-color: var(--p3-cyan, var(--accent));
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--p3-cyan, var(--accent)) 22%, transparent);
}

.ns-jadwal-card.is-completed::after {
    background: var(--success);
    border-color: var(--success);
    box-shadow: 0 0 0 3px var(--success-soft);
}

.ns-jadwal-card.is-past {
    opacity: 0.78;
}

.ns-jadwal-card.is-postponed::after {
    background: var(--warn);
    border-color: var(--warn);
}

.ns-jadwal-date-inline {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 0.84rem;
}

.ns-jadwal-date-inline strong {
    font-family: var(--font-mono);
    font-size: 0.84rem;
    font-weight: 700;
    color: var(--text);
}

.ns-jadwal-weekday {
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--text-3);
}

@keyframes ns-p3-card-up {
    from {
        opacity: 0;
        transform: translateY(6px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

/* Badges Container */
.ns-jadwal-badges {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
}

/* Badges */
.ns-jadwal-scheduled-badge,
.ns-jadwal-completed-badge,
.ns-jadwal-postponed-badge,
.ns-jadwal-past-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border-radius: 6px;
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
}

.ns-jadwal-scheduled-badge {
    background: linear-gradient(135deg, #0891b2, #0ea5e9);
    color: #ffffff;
    box-shadow: 0 2px 8px rgba(8, 145, 178, 0.3);
}

.ns-jadwal-completed-badge {
    background: linear-gradient(135deg, #10b981, #059669);
    color: #ffffff;
    box-shadow: 0 2px 8px rgba(16, 185, 129, 0.4);
    border: 1px solid #059669;
}

/* Ensure completed badge overrides other styles */
.ns-jadwal-badges .ns-jadwal-completed-badge {
    background: linear-gradient(135deg, #10b981, #059669) !important;
    color: #ffffff !important;
    box-shadow: 0 2px 8px rgba(16, 185, 129, 0.5) !important;
}

.ns-jadwal-postponed-badge {
    background: linear-gradient(135deg, #f59e0b, #d97706);
    color: #ffffff;
    box-shadow: 0 2px 8px rgba(245, 158, 11, 0.3);
}

.ns-jadwal-past-badge {
    background: var(--surface-2);
    color: var(--text-2);
    border: 1px solid var(--border);
}

[data-mode="light"] .ns-jadwal-past-badge {
    background: var(--bg3);
    color: var(--text-2);
    border-color: var(--border);
}

[data-mode="dark"] .ns-jadwal-past-badge {
    background: var(--surface-2);
    color: var(--text-2);
    border-color: var(--text-2);
}

/* Date & Time Row */
.ns-jadwal-datetime-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}

.ns-jadwal-date {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--text);
    text-transform: uppercase;
    letter-spacing: 0.04em;
}

[data-mode="dark"] .ns-jadwal-date {
    color: var(--text);
}

.ns-jadwal-time {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px;
    background: rgba(8, 145, 178, 0.12);
    color: #0891b2;
    border-radius: 6px;
    font-size: 0.78125rem;
    font-weight: 600;
    letter-spacing: 0.02em;
}

[data-mode="dark"] .ns-jadwal-time {
    background: rgba(8, 145, 178, 0.2);
    color: #22d3ee;
}

.ns-jadwal-agenda {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text);
    line-height: 1.5;
}

[data-mode="dark"] .ns-jadwal-agenda {
    color: #f3f4f6;
}

.ns-jadwal-room {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    font-size: 0.75rem;
    color: var(--text-2);
    background: var(--bg3);
    border-radius: 6px;
}

[data-mode="dark"] .ns-jadwal-room {
    color: var(--text-2);
    background: var(--surface-2);
}

.ns-jadwal-postponed {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    background: rgba(245, 158, 11, 0.12);
    color: #d97706;
    border: 1px solid rgba(245, 158, 11, 0.25);
    border-radius: 8px;
    font-size: 0.78125rem;
    font-weight: 600;
}

[data-mode="dark"] .ns-jadwal-postponed {
    background: rgba(245, 158, 11, 0.18);
    color: #fbbf24;
    border-color: rgba(245, 158, 11, 0.35);
}

/* Loading Skeleton */
.ns-jadwal-loading {
    display: flex;
    flex-direction: column;
    gap: 12px;
    position: relative;
}

.ns-jadwal-skeleton {
    position: relative;
    padding: 14px 16px 14px 40px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
}

[data-mode="light"] .ns-jadwal-skeleton {
    background: var(--bg2);
    border-color: var(--border);
}

[data-mode="dark"] .ns-jadwal-skeleton {
    background: var(--bg3);
    border-color: var(--border);
}

.ns-jadwal-skeleton::before {
    content: '';
    position: absolute;
    left: 19px;
    top: 18px;
    width: 8px;
    height: 8px;
    background: var(--border);
    border: 2px solid #d1d5db;
    border-radius: 50%;
}

[data-mode="dark"] .ns-jadwal-skeleton::before {
    background: var(--surface-2);
    border-color: var(--text-2);
}

.ns-jadwal-skeleton-date {
    width: 120px;
    height: 14px;
    background: linear-gradient(
        90deg,
        #e5e7eb 0%,
        #f3f4f6 40%,
        #e5e7eb 100%
    );
    background-size: 200% 100%;
    border-radius: 4px;
    animation: shimmer 1.8s ease-in-out infinite;
}

[data-mode="dark"] .ns-jadwal-skeleton-date {
    background: linear-gradient(
        90deg,
        #2d3748 0%,
        #4a5568 40%,
        #2d3748 100%
    );
}

.ns-jadwal-skeleton-time {
    width: 80px;
    height: 12px;
    margin-top: 8px;
    background: linear-gradient(
        90deg,
        #e5e7eb 0%,
        #f3f4f6 40%,
        #e5e7eb 100%
    );
    background-size: 200% 100%;
    border-radius: 4px;
    animation: shimmer 1.8s ease-in-out infinite 0.3s;
}

[data-mode="dark"] .ns-jadwal-skeleton-time {
    background: linear-gradient(
        90deg,
        #2d3748 0%,
        #4a5568 40%,
        #2d3748 100%
    );
}

.ns-jadwal-skeleton-content {
    width: 70%;
    height: 14px;
    margin-top: 10px;
    background: linear-gradient(
        90deg,
        #e5e7eb 0%,
        #f3f4f6 40%,
        #e5e7eb 100%
    );
    background-size: 200% 100%;
    border-radius: 4px;
    animation: shimmer 1.8s ease-in-out infinite 0.5s;
}

[data-mode="dark"] .ns-jadwal-skeleton-content {
    background: linear-gradient(
        90deg,
        #2d3748 0%,
        #4a5568 40%,
        #2d3748 100%
    );
}

.ns-jadwal-skeleton-content-sm {
    width: 50%;
    height: 12px;
    margin-top: 8px;
    background: linear-gradient(
        90deg,
        #e5e7eb 0%,
        #f3f4f6 40%,
        #e5e7eb 100%
    );
    background-size: 200% 100%;
    border-radius: 4px;
    animation: shimmer 1.8s ease-in-out infinite 0.7s;
}

[data-mode="dark"] .ns-jadwal-skeleton-content-sm {
    background: linear-gradient(
        90deg,
        #2d3748 0%,
        #4a5568 40%,
        #2d3748 100%
    );
}

@keyframes shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
}

/* Empty State */
.ns-jadwal-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 40px 24px;
    text-align: center;
    background: var(--surface-2);
    border: 2px dashed var(--border);
    border-radius: 16px;
}

[data-mode="light"] .ns-jadwal-empty {
    background: var(--bg3);
    border-color: var(--border);
}

[data-mode="dark"] .ns-jadwal-empty {
    background: var(--bg2);
    border-color: var(--border);
}

.ns-jadwal-empty-icon {
    width: 56px;
    height: 56px;
    display: grid;
    place-items: center;
    background: var(--surface);
    border-radius: 14px;
    margin-bottom: 16px;
    color: var(--text-2);
}

[data-mode="light"] .ns-jadwal-empty-icon {
    background: var(--bg2);
    color: var(--text-2);
}

[data-mode="dark"] .ns-jadwal-empty-icon {
    background: var(--bg3);
    color: var(--text-2);
}

.ns-jadwal-empty p {
    margin: 0 0 6px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text);
}

[data-mode="dark"] .ns-jadwal-empty p {
    color: var(--text);
}

.ns-jadwal-empty span {
    font-size: 0.75rem;
    color: var(--text-2);
    line-height: 1.5;
}

[data-mode="dark"] .ns-jadwal-empty span {
    color: var(--text-2);
}

/* Micro-interaction pada Buttons */
.ns-icon-btn:active {
    transform: scale(0.92);
}

.ns-icon-btn-light:active {
    transform: scale(0.92);
}

.ns-icon-btn:hover :deep(.refresh-icon) {
    transform: rotate(180deg);
}

.ns-icon-btn:hover :deep(.close-icon) {
    transform: rotate(90deg);
}

.ns-icon-btn-light:hover :deep(.close-icon) {
    transform: rotate(90deg);
}

.ns-icon-btn :deep(.refresh-icon),
.ns-icon-btn :deep(.close-icon),
.ns-icon-btn-light :deep(.close-icon) {
    transition: transform 220ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}

.ns-spin {
    animation: smoothSpin 0.8s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}

@keyframes smoothSpin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
}

/* Detail Panel Styles - Dark Mode Fixes */
.ns-detail-panel {
    background: var(--surface);
    color: var(--text);
    /* GPU acceleration for smooth animations */
    will-change: transform;
    backface-visibility: hidden;
    -webkit-font-smoothing: antialiased;
    outline: 0;
    overscroll-behavior: contain;
}

.ns-detail-panel::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2px;
    z-index: 20;
    background: linear-gradient(90deg, var(--p3-cyan, #38bdf8), var(--accent, #2563eb), transparent);
    transform-origin: left center;
    animation: ns-hud-laser-x 230ms cubic-bezier(0.16, 1, 0.3, 1) both;
    pointer-events: none;
}

.ns-detail-panel:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
}

[data-mode="light"] .ns-detail-panel {
    background: var(--bg2);
}

[data-mode="dark"] .ns-detail-panel {
    background: var(--bg2);
}

.ns-detail-case-wrap {
    display: flex;
    flex-direction: column;
    gap: 0;
}
.ns-case-slide-up-enter-active,
.ns-case-slide-down-enter-active {
    transition: opacity 140ms cubic-bezier(0.16, 1, 0.3, 1), transform 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.ns-case-slide-up-leave-active,
.ns-case-slide-down-leave-active {
    transition: opacity 90ms ease-in, transform 90ms ease-in;
}
.ns-case-slide-up-enter-from { opacity: 0; transform: translateY(8px); }
.ns-case-slide-up-leave-to { opacity: 0; transform: translateY(-6px); }
.ns-case-slide-down-enter-from { opacity: 0; transform: translateY(-8px); }
.ns-case-slide-down-leave-to { opacity: 0; transform: translateY(6px); }

@media (prefers-reduced-motion: reduce) {
    .ns-case-slide-up-enter-active,
    .ns-case-slide-up-leave-active,
    .ns-case-slide-down-enter-active,
    .ns-case-slide-down-leave-active {
        transition: none;
    }
}
html.ns-reduced-motion .ns-case-slide-up-enter-active,
html.ns-reduced-motion .ns-case-slide-up-leave-active,
html.ns-reduced-motion .ns-case-slide-down-enter-active,
html.ns-reduced-motion .ns-case-slide-down-leave-active {
    transition: none;
}

.ns-jadwal-minutasi-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    margin-bottom: 12px;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--success-soft, rgba(16, 185, 129, 0.14));
    border: 1px solid color-mix(in srgb, var(--success, #10b981) 36%, transparent);
    color: var(--success, #059669);
    font-size: 0.78rem;
    font-weight: 700;
}

.ns-jadwal-month-header.is-undated {
    color: var(--text-3);
}
.ns-jadwal-month-header.is-undated::before {
    background: var(--text-3);
}
.ns-jadwal-undated-tag {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 6px;
    background: var(--surface-2);
    color: var(--text-3);
    font-size: 0.75rem;
    font-weight: 600;
}

.ns-detail-head {
    position: relative;
    overflow: hidden;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    padding: 18px 20px 16px;
    background: var(--surface);
    border-top: 3px solid var(--jenis-accent, var(--accent));
    border-bottom: 1px solid var(--border);
}

.ns-detail-head > div:not(.ns-sheet-handle):not(.ns-detail-head-actions) {
    position: relative;
    z-index: 1;
    flex: 1 1 auto;
    min-width: 0;
}

.ns-detail-eyebrow {
    margin-bottom: 8px;
}

.ns-detail-type-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 0.74rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    background: var(--surface-2);
    border: 1px solid var(--border);
    color: var(--text-2);
}

.ns-detail-type-pill.is-pidana {
    background: rgba(239, 68, 68, 0.12);
    border-color: rgba(239, 68, 68, 0.34);
    color: #dc2626;
}

.ns-detail-type-pill.is-perdata {
    background: rgba(16, 185, 129, 0.12);
    border-color: rgba(16, 185, 129, 0.34);
    color: #059669;
}

.ns-detail-type-pill.is-perikanan {
    background: rgba(59, 130, 246, 0.12);
    border-color: rgba(59, 130, 246, 0.34);
    color: #2563eb;
}

[data-mode="dark"] .ns-detail-type-pill.is-pidana { color: #fca5a5; }
[data-mode="dark"] .ns-detail-type-pill.is-perdata { color: #6ee7b7; }
[data-mode="dark"] .ns-detail-type-pill.is-perikanan { color: #7dd3fc; }

.ns-detail-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 6px;
}

.ns-detail-title {
    font-family: var(--font-mono);
    font-size: 1.14rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--text);
    margin: 0;
}

.ns-detail-copy-btn {
    display: inline-grid;
    place-items: center;
    width: 26px;
    height: 26px;
    min-height: 0;
    padding: 0;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text-2);
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 80ms ease;
}

.ns-detail-copy-btn:hover {
    background: var(--accent-soft);
    border-color: var(--p3-cyan, var(--accent));
    color: var(--p3-text-accent, var(--accent));
}

.ns-detail-copy-btn.is-copied {
    background: var(--success-soft);
    border-color: var(--success);
    color: var(--success);
}

.ns-detail-copy-btn:active {
    transform: scale(0.95);
}

.ns-anon-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 6px;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.01em;
}

.ns-anon-pill.is-masked {
    background: var(--info-soft);
    color: var(--p3-text-accent, var(--accent));
    border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 38%, transparent);
}

.ns-anon-pill.is-public {
    background: var(--surface-2);
    color: var(--text-2);
    border: 1px solid var(--border);
}

.ns-anon-pill.is-unknown {
    background: var(--warn-soft);
    color: var(--warn);
    border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent);
}

.ns-detail-pihak {
    font-size: 0.86rem;
    color: var(--text-2);
    line-height: 1.48;
    white-space: pre-line;
    overflow-wrap: anywhere;
}

.ns-detail-head-actions {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
}

.ns-detail-pos-pill {
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text-2);
    padding: 3px 7px;
    border-radius: 6px;
    background: var(--surface-2);
    border: 1px solid var(--border);
}

.ns-icon-btn.ns-icon-btn-light {
    color: var(--text-2);
    background: var(--surface-2);
    border: 1px solid var(--border);
    min-height: 0;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    font-size: 0.85rem;
    font-weight: 700;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 80ms ease;
}

.ns-icon-btn.ns-icon-btn-light:disabled {
    opacity: 0.35;
    cursor: not-allowed;
}

.ns-icon-btn.ns-icon-btn-light:hover:not(:disabled) {
    color: var(--p3-text-accent, var(--accent));
    background: var(--accent-soft);
    border-color: var(--p3-cyan, var(--accent));
}

.ns-detail-body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 16px 22px 88px;
    position: relative;
    /* Smooth scroll optimizations */
    -webkit-overflow-scrolling: touch;
    /* Enable GPU acceleration for smoother scrolling */
    transform: translateZ(0);
    overscroll-behavior: contain;
}

.ns-detail-body::before {
    content: "";
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: linear-gradient(180deg, #ffffff 0%, var(--p3-cyan, #38bdf8) 45%, transparent 100%);
    transform-origin: top center;
    animation: ns-blade-lock 240ms cubic-bezier(0.16, 1, 0.3, 1) both;
    pointer-events: none;
    z-index: 20;
}

.ns-detail-panel .ns-detail-status-card {
    animation: ns-p3-row-in 190ms 30ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
.ns-detail-panel .ns-detail-section:nth-of-type(1) {
    animation: ns-p3-row-in 190ms 60ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
.ns-detail-panel .ns-detail-section:nth-of-type(2) {
    animation: ns-p3-row-in 190ms 90ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
@media (prefers-reduced-motion: reduce) {
    .ns-detail-body::before,
    .ns-detail-panel .ns-detail-status-card,
    .ns-detail-panel .ns-detail-section { animation: none !important; }
}

/* Custom scrollbar for webkit browsers */
.ns-detail-body::-webkit-scrollbar {
    width: 6px;
}

.ns-detail-body::-webkit-scrollbar-track {
    background: transparent;
}

.ns-detail-body::-webkit-scrollbar-thumb {
    background: var(--border);
    border-radius: 3px;
}

.ns-detail-body::-webkit-scrollbar-thumb:hover {
    background: var(--text-3);
}

.ns-detail-tabs {
    position: relative;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 4px;
    margin: 6px 0 16px;
    border-radius: 10px;
    background: var(--surface-2);
    border: 1px solid var(--border);
}

.ns-detail-tab-glider {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: 4px;
    width: calc(50% - 6px);
    border-radius: 7px;
    background: var(--p3-slash-grad, var(--accent));
    box-shadow: 0 2px 8px -2px var(--accent-glow), 0 0 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 28%, transparent);
    pointer-events: none;
    z-index: 0;
    transition: transform 200ms cubic-bezier(0.16, 1, 0.3, 1);
}

.ns-detail-tab-glider.is-right {
    transform: translateX(calc(100% + 4px));
}

.ns-detail-tab {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-height: 0;
    height: 36px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--text-2);
    font-size: 0.84375rem;
    font-weight: 700;
    cursor: pointer;
    transition: color 150ms ease;
}

.ns-detail-tab:hover:not(.is-active) {
    color: var(--text);
}

.ns-detail-tab.is-active {
    color: #ffffff;
}

.ns-detail-tab:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
}

.ns-putusan-content {
    display: grid;
    gap: 14px;
}

.ns-putusan-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 16px;
    border-top: 1px solid var(--border-soft, var(--border));
}

.ns-putusan-section .ns-detail-field {
    padding: 9px 2px;
}

.ns-putusan-section .ns-detail-field-label {
    font-size: 0.75rem;
}

.ns-putusan-section .ns-detail-field-value {
    font-size: 0.875rem;
    line-height: 1.5;
}

.ns-putusan-amar {
    padding: 12px 14px;
    border: 1px solid var(--border-soft, var(--border));
    border-radius: 8px;
    background: var(--surface-2);
}

.ns-putusan-amar p {
    margin: 8px 0 0;
    color: var(--text);
    font-size: 0.90625rem;
    line-height: 1.65;
}

/* Non-sticky clean Jadwal/Putusan container */
.ns-jadwal-section {
    position: static !important;
    background: transparent !important;
    padding: 0 !important;
    margin: 0 !important;
    border: 0 !important;
    box-shadow: none !important;
    -webkit-backdrop-filter: none !important;
    backdrop-filter: none !important;
}

.ns-detail-status-card {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    background: var(--surface-2);
    border: 1px solid var(--border-soft, var(--border));
    border-radius: 8px;
    margin-bottom: 14px;
}

[data-mode="light"] .ns-detail-status-card {
    background: var(--bg3);
}

[data-mode="dark"] .ns-detail-status-card {
    background: var(--bg3);
}

.ns-detail-status-card > div {
    font-size: 0.8125rem;
    color: var(--text);
    font-weight: 500;
}

[data-mode="dark"] .ns-detail-status-card > div {
    color: var(--text);
}

.ns-detail-status-sub {
    font-size: 0.75rem;
    color: var(--text-2);
    margin-top: 2px;
}

[data-mode="dark"] .ns-detail-status-sub {
    color: var(--text-2);
}

.ns-detail-section {
    margin-bottom: 20px;
}

.ns-detail-section-title {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--text-2);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-top: 4px;
    margin-bottom: 10px;
}

[data-mode="dark"] .ns-detail-section-title {
    color: var(--text);
}

.ns-detail-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 14px;
    border-top: 1px solid var(--border-soft, var(--border));
}

.ns-detail-field {
    padding: 9px 2px;
    background: transparent;
    border: 0;
    border-bottom: 1px solid var(--border-soft, var(--border));
    border-radius: 0;
}

[data-mode="light"] .ns-detail-field {
    background: transparent;
}

[data-mode="dark"] .ns-detail-field {
    background: transparent;
}

.ns-detail-field-label {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-2);
    text-transform: uppercase;
    letter-spacing: 0.03em;
    margin-bottom: 4px;
}

[data-mode="dark"] .ns-detail-field-label {
    color: var(--text-2);
}

.ns-detail-field-value {
    font-size: 0.84375rem;
    font-weight: 500;
    color: var(--text);
}

[data-mode="dark"] .ns-detail-field-value {
    color: var(--text);
}

.ns-detail-actions {
    position: sticky;
    bottom: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 14px 0 calc(14px + env(safe-area-inset-bottom));
    margin: 16px 0 0 0;
    border-top: 1px solid var(--border);
    background: linear-gradient(180deg, transparent, var(--surface) 22%);
    z-index: 5;
}

.ns-detail-action-error {
    flex: 1 0 100%;
    padding: 9px 10px;
    border: 1px solid color-mix(in srgb, var(--danger, #C75B4A) 30%, var(--border));
    border-radius: 8px;
    background: color-mix(in srgb, var(--danger, #C75B4A) 10%, var(--surface));
    color: var(--text);
    font-size: 0.78125rem;
    font-weight: 600;
}

.ns-detail-delete-confirm {
    flex: 1 0 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px 12px;
    padding: 10px 12px;
    border: 1px solid color-mix(in srgb, var(--danger, #C75B4A) 42%, var(--border));
    border-radius: 10px;
    background: color-mix(in srgb, var(--danger, #C75B4A) 10%, var(--surface));
    color: var(--text);
    font-size: 0.82rem;
}

.ns-detail-delete-text {
    font-weight: 500;
    line-height: 1.4;
}

.ns-detail-delete-btns {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
}

.ns-icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    color: var(--text-2);
    background: transparent;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease;
}

[data-mode="dark"] .ns-icon-btn {
    color: var(--text-2);
}

.ns-icon-btn:hover {
    color: var(--text);
    background: var(--bg3);
}

[data-mode="dark"] .ns-icon-btn:hover {
    color: #f3f4f6;
    background: var(--surface-2);
}

/* Button Styles */
.ns-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 14px;
    font-size: 0.8125rem;
    font-weight: 500;
    border-radius: 8px;
    border: none;
    cursor: pointer;
    transition: background-color 150ms ease, color 150ms ease, transform 150ms ease, opacity 150ms ease;
}

.ns-btn-ghost {
    color: #4b5563;
    background: var(--bg3);
}

[data-mode="dark"] .ns-btn-ghost {
    color: #d1d5db;
    background: var(--surface-2);
}

.ns-btn-danger {
    color: #ffffff;
    background: #ef4444;
}

.ns-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

.ns-sheet-handle {
    display: none;
}

.ns-sheet-grip {
    width: 38px;
    height: 4px;
    border-radius: 99px;
    background: rgba(255, 255, 255, 0.35);
}

@media (max-width: 768px) {
    .ns-detail-panel {
        top: auto !important;
        right: 0 !important;
        bottom: 0 !important;
        left: 0 !important;
        width: 100% !important;
        max-width: 100% !important;
        max-height: 90dvh !important;
        border-left: 0 !important;
        border-top: 2px solid var(--p3-cyan, #38bdf8);
        border-radius: 18px 18px 0 0;
        box-shadow: 0 -18px 48px rgba(2, 12, 32, 0.48);
    }

    .ns-panel-enter-from,
    .ns-panel-leave-to {
        transform: translateY(100%) !important;
    }

    .ns-sheet-handle {
        display: flex;
        justify-content: center;
        width: 100%;
        flex: 0 0 100%;
        padding: 0 0 8px;
        background: transparent;
        touch-action: none;
    }

    .ns-detail-head {
        position: relative;
        flex-shrink: 0;
        flex-wrap: wrap;
        gap: 6px 10px;
        padding: 10px 14px 14px;
    }

    .ns-detail-eyebrow {
        padding-right: 132px;
        min-height: 36px;
        display: flex;
        align-items: center;
    }

    .ns-detail-head > .ns-detail-head-actions {
        position: absolute;
        top: 28px;
        right: 14px;
        z-index: 3;
        flex: 0 0 auto;
        justify-content: flex-end;
        align-items: center;
        gap: 6px;
    }

    .ns-detail-pos-pill {
        display: none;
    }

    .ns-detail-head-actions .ns-icon-btn {
        width: 36px;
        height: 36px;
        min-width: 36px;
        min-height: 36px;
    }

    .ns-detail-body {
        padding: 12px 16px 20px;
    }

    .ns-jadwal-section {
        margin: -8px -16px 12px;
    }

    .ns-detail-actions {
        padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    }
}

@media (max-width: 560px) {
    .ns-detail-grid,
    .ns-putusan-grid {
        grid-template-columns: 1fr;
    }
}
@media (prefers-reduced-motion: reduce) {
    .ns-detail-panel::before,
    .ns-jadwal-progress-fill::after {
        animation: none !important;
    }
}
html.ns-reduced-motion .ns-detail-panel::before,
html.ns-reduced-motion .ns-jadwal-progress-fill::after {
    animation: none !important;
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-detail-panel {
        top: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        left: auto !important;
        width: min(56vw, 480px) !important;
        max-width: 56vw !important;
        max-height: 100dvh !important;
        border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 45%, var(--border)) !important;
        border-right: 0 !important;
        border-radius: 14px 0 0 14px;
    }

    .ns-panel-enter-from,
    .ns-panel-leave-to {
        transform: translateX(100%) !important;
    }

    .ns-sheet-handle {
        display: none;
    }

    .ns-detail-head {
        padding: 12px 16px;
    }

    .ns-detail-body {
        padding: 12px 16px 72px;
    }
}
</style>
