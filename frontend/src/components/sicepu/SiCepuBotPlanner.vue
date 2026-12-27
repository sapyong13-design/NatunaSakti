<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import Icon from '../Icon.vue'
import { getSiCepuBotPlanner } from '../../lib/sicepuApi'

const props = defineProps({
    adminWriteLocked: { type: Boolean, default: false },
    savingHolidays: { type: Boolean, default: false },
    refreshKey: { type: [String, Number], default: '' }
})

const emit = defineEmits(['toggle-custom-holiday', 'open-holidays'])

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
    // Convert JS weekday (0=Sun..6=Sat) to Monday-first index (0=Mon..6=Sun)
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
    if (!plan.value?.botEnabled || !plan.value?.autoSendEnabled) return { label: 'Mode Pantau', tone: 'muted' }
    return { label: 'Hari Kerja Aktif', tone: 'success' }
})

const hasCaseOrDeadlineDetails = computed(() => {
    const d = selectedDay.value
    if (!d) return false
    return (d.totalHearings || 0) > 0 || (d.deadlines?.totalCount || 0) > 0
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
</script>

<template>
    <section class="sc-card sc-pl-card sc-mt" aria-label="Kalender dan rencana aksi bot Si Cepu">
        <div class="sc-pl-head">
            <div>
                <h2 class="sc-card-title">Kalender &amp; Rencana Aksi Bot</h2>
                <p class="sc-card-desc">Klik tanggal untuk melihat prediksi jam demi jam apakah bot akan mengirim, siaga, atau senyap.</p>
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

            <!-- Selected day plan -->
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

                    <div v-if="selectedDay.offReason" class="sc-meta-line sc-pl-off-note">
                        Alasan: <strong>{{ selectedDay.offReason.nama }}</strong>
                    </div>

                    <div class="sc-pl-stats-line">
                        <span><strong>{{ selectedDay.totalHearings }}</strong> Jadwal Sidang</span>
                        <span aria-hidden="true">·</span>
                        <span><strong>{{ selectedDay.deadlines?.totalCount || 0 }}</strong> Tenggat Aktif</span>
                        <span aria-hidden="true">·</span>
                        <span>H-1 Kerja: <strong>{{ selectedDay.prevWorkdayLabel }}</strong> ({{ selectedDay.prevWorkdayHearingsCount }} sidang)</span>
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
                                <div v-if="selectedDay.totalHearings > 8" class="sc-meta-line">
                                    +{{ selectedDay.totalHearings - 8 }} jadwal sidang lainnya
                                </div>
                            </div>

                            <div v-if="selectedDay.deadlines?.totalCount > 0" class="sc-pl-detail-group">
                                <div class="sc-pl-detail-label">Tenggat Diprediksi ({{ selectedDay.deadlines.totalCount }})</div>
                                <ul class="sc-pl-detail-list">
                                    <li v-for="item in selectedDay.deadlines.detention.items.slice(0, 3)" :key="`det-${item.nomor_perkara}`">
                                        <span class="sc-badge is-danger">Tahanan</span>
                                        <strong>{{ item.nomor_perkara }}</strong>
                                        <span class="sc-meta-line">· {{ item.label }}</span>
                                    </li>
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
                                    <li v-for="item in selectedDay.deadlines.minutasi.items.slice(0, 3)" :key="`min-${item.nomor_perkara}`">
                                        <span class="sc-badge is-warn">Minutasi</span>
                                        <strong>{{ item.nomor_perkara }}</strong>
                                        <span class="sc-meta-line">· {{ item.label }}</span>
                                    </li>
                                    <li v-for="item in selectedDay.deadlines.appeals.items.slice(0, 3)" :key="`app-${item.nomor_perkara}`">
                                        <span class="sc-badge is-muted">Upaya</span>
                                        <strong>{{ item.nomor_perkara }}</strong>
                                        <span class="sc-meta-line">· {{ item.label }}</span>
                                    </li>
                                </ul>
                            </div>
                        </div>
                    </details>

                    <div class="sc-pl-timeline" :class="{ 'is-loading': loading }">
                        <div v-if="!selectedDay.timeline?.length" class="sc-empty-sm">
                            Tidak ada slot alarm yang aktif pada hari ini.
                        </div>
                        <div v-for="item in selectedDay.timeline" :key="item.id" class="sc-pl-slot-row">
                            <span class="sc-mono sc-pl-slot-time">{{ item.time }}</span>
                            <div class="sc-pl-slot-info">
                                <strong>{{ item.label }}</strong>
                                <span class="sc-meta-line">{{ item.reason }}</span>
                            </div>
                            <span class="sc-badge sc-pl-slot-badge" :class="`is-${item.tone}`">{{ item.statusLabel }}</span>
                        </div>
                    </div>

                    <div v-if="selectedDay.autoNotes?.length" class="sc-pl-notes">
                        <div v-for="(note, idx) in selectedDay.autoNotes" :key="idx" class="sc-meta-line">{{ note }}</div>
                    </div>
                </template>
            </div>
        </div>
    </section>
</template>
