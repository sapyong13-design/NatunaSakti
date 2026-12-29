<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import Icon from '../Icon.vue'
import { getSiCepuBotPlanner, previewSiCepuPlannerSlot } from '../../lib/sicepuApi'
import { useCopyText } from '../../composables/useCopyText'

const props = defineProps({
    adminWriteLocked: { type: Boolean, default: false },
    savingHolidays: { type: Boolean, default: false },
    refreshKey: { type: [String, Number], default: '' }
})

const emit = defineEmits(['toggle-custom-holiday', 'open-holidays', 'send-slot-now'])

const { copiedKey, copyText } = useCopyText()

const MONTH_NAMES = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]
const WEEKDAY_LABELS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']

const currentMonth = ref('')
const selectedDate = ref('')
const plan = shallowRef(null)
const loading = ref(false)
const errorMsg = ref('')
let requestSeq = 0

const activePreviewKey = ref('')
const slotPreview = shallowRef(null)
const previewLoading = ref(false)
const previewError = ref('')
const previewPageIdx = ref(0)
const zoomImageUrl = ref('')
let previewSeq = 0
let previewAbort = null

const monthLabel = computed(() => {
    const raw = plan.value?.month || currentMonth.value
    if (!/^\d{4}-\d{2}$/.test(String(raw || ''))) return 'Memuat…'
    const y = Number(raw.slice(0, 4))
    const m = Number(raw.slice(5, 7))
    return `${MONTH_NAMES[m - 1] || raw} ${y}`
})

const leadingBlankCount = computed(() => {
    const first = plan.value?.days?.[0]
    if (!first) return 0
    return (Number(first.weekday) + 6) % 7
})

const selectedDay = computed(() => plan.value?.selectedDay || null)

const selectedStatusBadge = computed(() => {
    const d = selectedDay.value
    if (!d) return { label: '—', tone: 'muted' }
    if (!d.isWorkday) {
        if (d.holiday?.tipe === 'cuti') return { label: 'Senyap · Cuti Bersama', tone: 'warn' }
        if (d.holiday?.tipe === 'custom') return { label: 'Senyap · Libur Lokal', tone: 'accent' }
        if (d.holiday) return { label: 'Senyap · Libur Nasional', tone: 'danger' }
        return { label: 'Senyap · Akhir Pekan', tone: 'muted' }
    }
    if (d.isPaused) return { label: 'Dijeda', tone: 'warn' }
    if (!plan.value?.botEnabled || !plan.value?.autoSendEnabled) return { label: 'Mode Pantau (Auto-WA Mati)', tone: 'muted' }
    return { label: 'Hari Kerja Aktif', tone: 'success' }
})

const hasCaseOrDeadlineDetails = computed(() => {
    const d = selectedDay.value
    if (!d) return false
    return (d.totalHearings || 0) > 0 || (d.deadlines?.totalCount || 0) > 0
})

const hearingContextNote = computed(() => {
    const ctx = slotPreview.value?.hearingContext
    if (!ctx || !ctx.totalToday) return ''
    if (!ctx.upcomingCount && !ctx.cleanCount) return ''
    const parts = []
    if (ctx.shownInCard > 0) parts.push(`${ctx.shownInCard} belum update (ditampilkan)`)
    if (ctx.cleanCount > 0) parts.push(`${ctx.cleanCount} sudah lengkap`)
    if (ctx.upcomingCount > 0) {
        const times = (ctx.upcomingList || []).map(x => x.jam).filter(Boolean).slice(0, 4).join(', ')
        const timeText = times ? ` (${times} WIB — otomatis dicek 30 mnt setelah jam mulai)` : ''
        parts.push(`${ctx.upcomingCount} belum mulai${timeText}`)
    }
    return `Info Sidang Hari Ini (${ctx.totalToday} total): ${parts.join(' · ')}.`
})

const hiddenDeadlinesNote = computed(() => {
    const count = Number(slotPreview.value?.hiddenDeadlinesCount || 0)
    if (count <= 0) return ''
    const scope = slotPreview.value?.alarmDeadlineScope
    const label = scope === 'due_today_only' ? 'di luar jatuh tempo tepat hari ini' : 'yang masih jauh hari / belum jatuh tempo'
    return `+${count} tenggat BHT/Inzage ${label} tidak dilampirkan di WA otomatis (tetap terlihat di tab Audit & perintah !cepu inzage).`
})

const previewPages = computed(() => {
    const list = slotPreview.value?.images
    return Array.isArray(list) ? list : []
})

const currentPreviewImage = computed(() => {
    if (previewPages.value.length > 0) {
        return previewPages.value[Math.min(previewPageIdx.value, previewPages.value.length - 1)]
    }
    if (slotPreview.value?.imageDataUrl) {
        return { dataUrl: slotPreview.value.imageDataUrl, pageNumber: 1, totalPages: 1 }
    }
    return null
})

// Safely parse simple WhatsApp *bold* markup into template tokens (zero v-html)
const captionLines = computed(() => {
    const raw = String(slotPreview.value?.caption || slotPreview.value?.text || '').trim()
    if (!raw) return []
    return raw.split('\n').map(line => {
        const tokens = []
        const re = /\*([^*\n]+)\*/g
        let last = 0
        let m
        while ((m = re.exec(line)) !== null) {
            if (m.index > last) tokens.push({ bold: false, text: line.slice(last, m.index) })
            tokens.push({ bold: true, text: m[1] })
            last = re.lastIndex
        }
        if (last < line.length) tokens.push({ bold: false, text: line.slice(last) })
        return tokens
    })
})

function buildDayTooltip(day) {
    if (!day.isWorkday) {
        return `${day.date} · Senyap: ${day.offReason?.nama || 'Hari libur'}`
    }
    const parts = []
    if (day.hearingCount > 0) parts.push(`${day.hearingCount} sidang`)
    if (day.exactDueCount > 0) parts.push(`${day.exactDueCount} tenggat`)
    if (day.hasWeeklyRecap) parts.push('Rekap Mingguan')
    if (day.isPaused) parts.push('Dijeda')
    return parts.length > 0 ? `${day.date} · ${parts.join(' · ')}` : `${day.date} · Hari kerja`
}

async function loadSlotPreview({ targetDate, key, slotId = null, slotTime = null, scope = null, mode = 'slot' }) {
    if (!targetDate) return
    if (previewAbort) previewAbort.abort()
    previewAbort = new AbortController()
    const seq = ++previewSeq
    activePreviewKey.value = key
    previewLoading.value = true
    previewError.value = ''
    previewPageIdx.value = 0
    try {
        const res = await previewSiCepuPlannerSlot(
            { targetDate, slotId, slotTime, scope, mode },
            { signal: previewAbort.signal }
        )
        if (seq !== previewSeq) return
        slotPreview.value = res
    } catch (err) {
        if (err?.name === 'AbortError' || seq !== previewSeq) return
        previewError.value = err?.message || 'Gagal memuat pratinjau pesan.'
        slotPreview.value = null
    } finally {
        if (seq === previewSeq) previewLoading.value = false
    }
}

function selectTimelineSlot(item) {
    const d = selectedDay.value
    if (!d || !d.isWorkday || !item) return
    void loadSlotPreview({
        targetDate: d.date,
        key: item.id,
        slotId: item.id,
        slotTime: item.time,
        scope: item.scope,
        mode: 'slot'
    })
}

function selectAllClearPreview() {
    const d = selectedDay.value
    if (!d || !d.isWorkday) return
    void loadSlotPreview({
        targetDate: d.date,
        key: 'all_clear',
        slotId: 'all_clear',
        mode: 'all_clear'
    })
}

function autoLoadDefaultPreview(day) {
    if (!day || !day.isWorkday) {
        activePreviewKey.value = ''
        slotPreview.value = null
        previewError.value = ''
        return
    }
    const firstSlot = (day.timeline || []).find(t => t.status !== 'skip_disabled' && t.status !== 'skip_offday') || day.timeline?.[0]
    if (firstSlot) {
        selectTimelineSlot(firstSlot)
    } else if (day.allClearFlow?.available) {
        selectAllClearPreview()
    } else {
        activePreviewKey.value = ''
        slotPreview.value = null
    }
}

async function fetchPlan({ month = currentMonth.value, date = selectedDate.value } = {}) {
    const seq = ++requestSeq
    loading.value = true
    errorMsg.value = ''
    try {
        const res = await getSiCepuBotPlanner({ month: month || null, date: date || null })
        if (seq !== requestSeq) return
        plan.value = res
        currentMonth.value = res.month
        selectedDate.value = res.selectedDay?.date || res.today
        autoLoadDefaultPreview(res.selectedDay)
    } catch (err) {
        if (seq !== requestSeq) return
        errorMsg.value = err?.message || 'Gagal memuat rencana aksi bot.'
    } finally {
        if (seq === requestSeq) loading.value = false
    }
}

function shiftMonth(delta) {
    const base = currentMonth.value || plan.value?.month
    if (!/^\d{4}-\d{2}$/.test(String(base || ''))) return
    const y = Number(base.slice(0, 4))
    const m = Number(base.slice(5, 7))
    const d = new Date(Date.UTC(y, m - 1 + delta, 1))
    const nextMonth = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    const today = plan.value?.today || ''
    const nextDate = today.startsWith(nextMonth) ? today : `${nextMonth}-01`
    currentMonth.value = nextMonth
    selectedDate.value = nextDate
    void fetchPlan({ month: nextMonth, date: nextDate })
}

function selectDay(day) {
    if (!day?.date) return
    selectedDate.value = day.date
    void fetchPlan({ month: currentMonth.value, date: day.date })
}

function goToday() {
    const today = plan.value?.today || ''
    if (today) {
        const m = today.slice(0, 7)
        currentMonth.value = m
        selectedDate.value = today
        void fetchPlan({ month: m, date: today })
    } else {
        void fetchPlan({ month: null, date: null })
    }
}

function onToggleCustomHoliday() {
    const d = selectedDay.value
    if (!d || props.adminWriteLocked || props.savingHolidays) return
    if (d.holiday?.tipe === 'custom') {
        emit('toggle-custom-holiday', { tanggal: d.date, add: false, nama: d.holiday.nama })
    } else if (d.isWorkday) {
        emit('toggle-custom-holiday', { tanggal: d.date, add: true, nama: 'Cuti / Libur Lokal' })
    }
}

watch(
    () => props.refreshKey,
    (next, prev) => {
        if (prev === undefined || next === prev) return
        void fetchPlan({ month: currentMonth.value || null, date: selectedDate.value || null })
    }
)

onMounted(() => {
    void fetchPlan({ month: null, date: null })
})

onBeforeUnmount(() => {
    if (previewAbort) previewAbort.abort()
})
</script>

<template>
    <section class="sc-card sc-pl-card sc-mt" aria-label="Kalender dan rencana aksi bot Si Cepu">
        <div class="sc-pl-head">
            <div>
                <div class="sc-pl-head-title-row">
                    <h2 class="sc-card-title">Kalender &amp; Rencana Aksi Bot</h2>
                    <span v-if="plan?.nextAutoAction?.summaryText" class="sc-badge is-accent sc-pl-next-pill">
                        Berikutnya: {{ plan.nextAutoAction.summaryText }}
                    </span>
                </div>
                <p class="sc-card-desc">Klik tanggal mana pun, lalu klik jam kirim untuk melihat contoh <strong>teks &amp; gambar PNG</strong>.</p>
            </div>
            <div class="sc-btn-row">
                <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="goToday">Hari Ini</button>
                <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('open-holidays')">
                    <Icon name="calendar" :size="14" />
                    <span>Daftar SKB</span>
                </button>
            </div>
        </div>

        <div v-if="errorMsg" class="sc-alert is-danger">{{ errorMsg }}</div>

        <div class="sc-pl-grid">
            <!-- Mini monthly calendar -->
            <div class="sc-pl-cal-col">
                <div class="sc-pl-month-bar">
                    <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost sc-pl-nav-btn" aria-label="Bulan sebelumnya" @click="shiftMonth(-1)">‹</button>
                    <strong class="sc-pl-month-title">{{ monthLabel }}</strong>
                    <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost sc-pl-nav-btn" aria-label="Bulan berikutnya" @click="shiftMonth(1)">›</button>
                </div>

                <div class="sc-pl-weekdays" aria-hidden="true">
                    <span v-for="wd in WEEKDAY_LABELS" :key="wd">{{ wd }}</span>
                </div>

                <div class="sc-pl-days" role="grid" :aria-busy="loading">
                    <span v-for="idx in leadingBlankCount" :key="`blank-${idx}`" class="sc-pl-blank" aria-hidden="true" />
                    <button
                        v-for="day in plan?.days || []"
                        :key="day.date"
                        type="button"
                        class="sc-pl-day"
                        :class="{
                            'is-selected': selectedDate === day.date,
                            'is-today': day.isToday,
                            'is-off': !day.isWorkday,
                            'is-holiday': Boolean(day.holiday),
                            'is-weekend': !day.holiday && !day.isWorkday,
                            'is-paused': day.isPaused,
                            'is-past': day.isPast && !day.isToday
                        }"
                        :title="buildDayTooltip(day)"
                        :aria-pressed="selectedDate === day.date"
                        @click="selectDay(day)"
                    >
                        <span class="sc-pl-day-num">{{ day.dayNumber }}</span>
                        <span class="sc-pl-dots" aria-hidden="true">
                            <span v-if="day.hearingCount > 0" class="sc-pl-dot is-hearing" />
                            <span v-if="day.exactDueCount > 0" class="sc-pl-dot is-due" />
                            <span v-if="day.hasWeeklyRecap" class="sc-pl-dot is-recap" />
                        </span>
                    </button>
                </div>

                <div class="sc-pl-legend">
                    <span><i class="sc-pl-dot is-hearing" /> Sidang</span>
                    <span><i class="sc-pl-dot is-due" /> Tenggat</span>
                    <span><i class="sc-pl-dot is-recap" /> Rekap</span>
                    <span><i class="sc-pl-swatch is-holiday" /> Libur/Cuti</span>
                    <span><i class="sc-pl-swatch is-weekend" /> Akhir Pekan</span>
                </div>
            </div>

            <!-- Selected day plan + interactive WA message preview -->
            <div class="sc-pl-detail-col">
                <div v-if="loading && !selectedDay" class="sc-empty-sm">Menghitung prediksi rencana bot…</div>
                <template v-else-if="selectedDay">
                    <div class="sc-pl-day-head">
                        <div class="sc-pl-day-title-group">
                            <strong>{{ selectedDay.formattedDate }}</strong>
                            <span class="sc-badge" :class="`is-${selectedStatusBadge.tone}`">{{ selectedStatusBadge.label }}</span>
                        </div>
                        <button
                            v-if="selectedDay.holiday?.tipe === 'custom'"
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost sc-hol-del-btn"
                            :disabled="adminWriteLocked || savingHolidays"
                            @click="onToggleCustomHoliday"
                        >
                            {{ savingHolidays ? 'Menyimpan…' : 'Batalkan Libur Lokal' }}
                        </button>
                        <button
                            v-else-if="selectedDay.isWorkday"
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            :disabled="adminWriteLocked || savingHolidays"
                            @click="onToggleCustomHoliday"
                        >
                            {{ savingHolidays ? 'Menyimpan…' : 'Tandai Libur Lokal' }}
                        </button>
                    </div>

                    <div v-if="!selectedDay.isWorkday" class="sc-pl-off-card">
                        <strong>Bot Senyap Sepanjang Hari</strong>
                        <p>
                            Alasan: <strong>{{ selectedDay.offReason?.nama || 'Hari libur' }}</strong>.
                            Bot tidak akan mengirim pesan otomatis di akhir pekan, libur nasional, cuti bersama SKB, atau libur lokal.
                        </p>
                    </div>

                    <template v-else>
                        <div class="sc-pl-kpi-row">
                            <div class="sc-pl-kpi-item">
                                <strong>{{ selectedDay.totalHearings }}</strong>
                                <span>Jadwal Sidang</span>
                            </div>
                            <div class="sc-pl-kpi-item">
                                <strong>{{ selectedDay.deadlines?.totalCount || 0 }}</strong>
                                <span>Tenggat BHT / Inzage</span>
                            </div>
                            <div class="sc-pl-kpi-item">
                                <strong>{{ selectedDay.timeline?.length || 0 }}</strong>
                                <span>Slot Pengingat</span>
                            </div>
                        </div>

                        <details v-if="hasCaseOrDeadlineDetails" class="sc-pl-details">
                            <summary>Lihat rincian perkara pada tanggal ini</summary>
                            <div class="sc-pl-details-body">
                                <div v-if="selectedDay.hearings?.length" class="sc-pl-detail-group">
                                    <div class="sc-pl-detail-label">Jadwal Sidang ({{ selectedDay.totalHearings }})</div>
                                    <ul class="sc-pl-detail-list">
                                        <li v-for="(h, idx) in selectedDay.hearings.slice(0, 8)" :key="`${h.nomor_perkara}-${idx}`">
                                            <span class="sc-mono">{{ h.jam || '--:--' }}</span>
                                            <strong>{{ h.nomor_perkara }}</strong>
                                            <span v-if="h.agenda" class="sc-meta-line">· {{ h.agenda }}</span>
                                        </li>
                                    </ul>
                                </div>
                                <div v-if="selectedDay.deadlines?.totalCount > 0" class="sc-pl-detail-group">
                                    <div class="sc-pl-detail-label">Tenggat Diprediksi ({{ selectedDay.deadlines.totalCount }})</div>
                                    <ul class="sc-pl-detail-list">
                                        <li v-for="item in selectedDay.deadlines.bht.items.slice(0, 3)" :key="`bht-${item.nomor_perkara}`">
                                            <span class="sc-badge is-warn">BHT</span>
                                            <strong>{{ item.nomor_perkara }}</strong>
                                            <span class="sc-meta-line">· {{ item.exactToday ? 'Jatuh tempo hari ini' : item.label }}</span>
                                        </li>
                                        <li v-for="item in selectedDay.deadlines.inzage.items.slice(0, 3)" :key="`inz-${item.nomor_perkara}`">
                                            <span class="sc-badge is-accent">Inzage</span>
                                            <strong>{{ item.nomor_perkara }}</strong>
                                            <span class="sc-meta-line">· {{ item.appealLevel }} · {{ item.label }}</span>
                                        </li>
                                        <li v-for="item in selectedDay.deadlines.detention.items.slice(0, 2)" :key="`det-${item.nomor_perkara}`">
                                            <span class="sc-badge is-danger">Tahanan</span>
                                            <strong>{{ item.nomor_perkara }}</strong>
                                            <span class="sc-meta-line">· {{ item.label }}</span>
                                        </li>
                                    </ul>
                                </div>
                            </div>
                        </details>

                        <!-- Clickable Timeline Slots -->
                        <div class="sc-pl-timeline" :class="{ 'is-loading': loading }">
                            <button
                                v-for="item in selectedDay.timeline"
                                :key="item.id"
                                type="button"
                                class="sc-pl-slot-row is-interactive"
                                :class="{ 'is-active': activePreviewKey === item.id }"
                                :aria-pressed="activePreviewKey === item.id"
                                @click="selectTimelineSlot(item)"
                            >
                                <span class="sc-mono sc-pl-slot-time">{{ item.time }}</span>
                                <div class="sc-pl-slot-info">
                                    <strong>{{ item.label }}</strong>
                                    <span class="sc-meta-line">{{ item.reason }}</span>
                                </div>
                                <div class="sc-pl-slot-right">
                                    <span class="sc-badge sc-pl-slot-badge" :class="`is-${item.tone}`">{{ item.statusLabel }}</span>
                                    <button
                                        v-if="item.isMissedToday"
                                        type="button"
                                        class="sc-btn sc-btn-sm sc-btn-primary sc-pl-slot-send-btn"
                                        :disabled="adminWriteLocked"
                                        @click.stop="emit('send-slot-now', item)"
                                    >
                                        Kirim Sekarang
                                    </button>
                                    <span v-else class="sc-pl-slot-cta">{{ activePreviewKey === item.id ? 'Ditampilkan' : 'Lihat contoh →' }}</span>
                                </div>
                            </button>

                            <!-- Special All-Clear flow button -->
                            <button
                                v-if="selectedDay.allClearFlow"
                                type="button"
                                class="sc-pl-slot-row is-interactive is-clear-flow"
                                :class="{ 'is-active': activePreviewKey === 'all_clear' }"
                                :aria-pressed="activePreviewKey === 'all_clear'"
                                @click="selectAllClearPreview"
                            >
                                <span class="sc-pl-slot-time is-clear-time">0 Tmn</span>
                                <div class="sc-pl-slot-info">
                                    <strong>{{ selectedDay.allClearFlow.title }}</strong>
                                    <span class="sc-meta-line">{{ selectedDay.allClearFlow.summary }}</span>
                                </div>
                                <div class="sc-pl-slot-right">
                                    <span class="sc-badge sc-pl-slot-badge" :class="selectedDay.allClearFlow.enabled ? 'is-success' : 'is-muted'">
                                        {{ selectedDay.allClearFlow.enabled ? 'Otomatis' : 'Nonaktif' }}
                                    </span>
                                    <span class="sc-pl-slot-cta">{{ activePreviewKey === 'all_clear' ? 'Ditampilkan' : 'Lihat kartu →' }}</span>
                                </div>
                            </button>
                        </div>

                        <!-- Live WhatsApp Chat Bubble Preview (PNG + Caption Text) -->
                        <div class="sc-pl-wa-wrap" aria-live="polite">
                            <div class="sc-pl-wa-head">
                                <div class="sc-pl-wa-title">
                                    <strong>Pratinjau Pesan Grup WA</strong>
                                    <span v-if="slotPreview?.slotTime" class="sc-mono">· {{ slotPreview.slotTime }} WIB</span>
                                    <span v-if="slotPreview?.isProjected" class="sc-badge is-accent">Simulasi Proyeksi</span>
                                </div>
                                <button
                                    v-if="slotPreview?.caption"
                                    type="button"
                                    class="sc-btn sc-btn-sm sc-btn-ghost"
                                    @click="copyText(slotPreview.caption, 'pl-wa-caption')"
                                >
                                    {{ copiedKey === 'pl-wa-caption' ? 'Teks Disalin ✓' : 'Salin Teks' }}
                                </button>
                            </div>

                            <div v-if="previewLoading" class="sc-empty-sm">Menyiapkan pratinjau teks &amp; gambar PNG…</div>
                            <div v-else-if="previewError" class="sc-alert is-danger">{{ previewError }}</div>
                            <div v-else-if="slotPreview" class="sc-pl-wa-bubble">
                                <button
                                    v-if="currentPreviewImage"
                                    type="button"
                                    class="sc-pl-wa-img-btn"
                                    title="Klik untuk memperbesar gambar bukti PNG"
                                    @click="zoomImageUrl = currentPreviewImage.dataUrl"
                                >
                                    <img :src="currentPreviewImage.dataUrl" :alt="`Pratinjau gambar WA ${slotPreview.slotLabel || ''}`" class="sc-pl-wa-img" />
                                </button>

                                <div v-if="previewPages.length > 1" class="sc-pl-page-bar">
                                    <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" :disabled="previewPageIdx <= 0" @click="previewPageIdx -= 1">‹</button>
                                    <span class="sc-mono sc-meta-line">Halaman {{ previewPageIdx + 1 }} / {{ previewPages.length }}</span>
                                    <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" :disabled="previewPageIdx >= previewPages.length - 1" @click="previewPageIdx += 1">›</button>
                                </div>

                                <div v-if="captionLines.length" class="sc-pl-wa-caption">
                                    <p v-for="(tokens, lIdx) in captionLines" :key="lIdx" class="sc-pl-wa-line">
                                        <template v-for="(tok, tIdx) in tokens" :key="tIdx">
                                            <strong v-if="tok.bold">{{ tok.text }}</strong>
                                            <template v-else>{{ tok.text }}</template>
                                        </template>
                                    </p>
                                </div>
                                <div v-else class="sc-meta-line">Tidak ada pesan teks untuk dikirim pada slot ini.</div>

                                <div v-if="hearingContextNote" class="sc-pl-wa-note is-info">
                                    {{ hearingContextNote }}
                                </div>
                                <div v-if="hiddenDeadlinesNote" class="sc-pl-wa-note is-info">
                                    {{ hiddenDeadlinesNote }}
                                </div>
                                <div v-if="slotPreview.silentReason" class="sc-pl-wa-note is-warn">
                                    {{ slotPreview.silentReason }}
                                </div>
                                <div v-if="slotPreview.nextStepNote" class="sc-pl-wa-note">
                                    <strong>Lanjutannya:</strong> {{ slotPreview.nextStepNote }}
                                </div>
                            </div>
                        </div>
                    </template>
                </template>
            </div>
        </div>

        <Teleport to="body">
            <div v-if="zoomImageUrl" class="sc-pl-zoom-backdrop" role="dialog" aria-modal="true" aria-label="Perbesar pratinjau PNG" @click.self="zoomImageUrl = ''">
                <div class="sc-pl-zoom-box">
                    <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost sc-pl-zoom-close" @click="zoomImageUrl = ''">Tutup ×</button>
                    <img :src="zoomImageUrl" alt="Pratinjau gambar WA ukuran penuh" class="sc-pl-zoom-img" />
                </div>
            </div>
        </Teleport>
    </section>
</template>
