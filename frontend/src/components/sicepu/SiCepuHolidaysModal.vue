<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Icon from '../Icon.vue'

const props = defineProps({
    open: { type: Boolean, default: false },
    holidayData: { type: Object, default: null },
    loading: { type: Boolean, default: false },
    saving: { type: Boolean, default: false },
    adminWriteLocked: { type: Boolean, default: false }
})

const emit = defineEmits(['close', 'save-custom-holidays'])

const selectedYear = ref('all')
const selectedType = ref('all')
const onlyUpcoming = ref(false)
const newDate = ref('')
const newName = ref('')
let prevBodyOverflow = null

const years = computed(() => Array.isArray(props.holidayData?.years) ? props.holidayData.years : [])
const allHolidays = computed(() => Array.isArray(props.holidayData?.holidays) ? props.holidayData.holidays : [])
const counts = computed(() => props.holidayData?.counts || { total: 0, libur: 0, cuti: 0, custom: 0, upcoming: 0 })
const nextHoliday = computed(() => props.holidayData?.nextHoliday || null)
const todayHoliday = computed(() => props.holidayData?.todayHoliday || null)
const isTodayWorkday = computed(() => props.holidayData?.isTodayWorkday !== false)

const filteredHolidays = computed(() =>
    allHolidays.value.filter(item => {
        if (selectedYear.value !== 'all' && String(item.year) !== String(selectedYear.value)) return false
        if (selectedType.value !== 'all' && item.tipe !== selectedType.value) return false
        if (onlyUpcoming.value && item.isPast) return false
        return true
    })
)

const currentCustomHolidays = computed(() =>
    allHolidays.value
        .filter(item => item.source === 'custom')
        .map(item => ({ tanggal: item.tanggal, nama: item.nama }))
)

function typeLabel(tipe) {
    if (tipe === 'cuti') return 'Cuti Bersama'
    if (tipe === 'custom') return 'Libur Lokal'
    return 'Libur Nasional'
}

function typeBadgeClass(tipe) {
    if (tipe === 'cuti') return 'is-warn'
    if (tipe === 'custom') return 'is-accent'
    return 'is-danger'
}

function submitAddCustomHoliday() {
    const tanggal = newDate.value.trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || props.adminWriteLocked || props.saving) return
    const nama = newName.value.trim() || 'Libur / Cuti Lokal'
    const map = new Map(currentCustomHolidays.value.map(item => [item.tanggal, item]))
    map.set(tanggal, { tanggal, nama })
    const next = Array.from(map.values()).sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    emit('save-custom-holidays', next)
    newDate.value = ''
    newName.value = ''
}

function removeCustomHoliday(tanggal) {
    if (props.adminWriteLocked || props.saving) return
    const next = currentCustomHolidays.value.filter(item => item.tanggal !== tanggal)
    emit('save-custom-holidays', next)
}

function handleModalKeydown(e) {
    if (!props.open) return
    if (e.key === 'Escape') {
        e.preventDefault()
        emit('close')
    }
}

watch(
    () => props.holidayData?.today,
    today => {
        if (!today || selectedYear.value !== 'all') return
        const currentYear = Number(String(today).slice(0, 4))
        if (years.value.includes(currentYear)) {
            selectedYear.value = String(currentYear)
        }
    },
    { immediate: true }
)

watch(
    () => props.open,
    isOpen => {
        if (typeof document !== 'undefined') {
            if (isOpen) {
                if (prevBodyOverflow === null) prevBodyOverflow = document.body.style.overflow || ''
                document.body.style.overflow = 'hidden'
                window.addEventListener('keydown', handleModalKeydown)
            } else {
                if (prevBodyOverflow !== null) {
                    document.body.style.overflow = prevBodyOverflow
                    prevBodyOverflow = null
                }
                window.removeEventListener('keydown', handleModalKeydown)
            }
        }
    },
    { immediate: true }
)

onBeforeUnmount(() => {
    if (typeof window !== 'undefined') window.removeEventListener('keydown', handleModalKeydown)
    if (typeof document !== 'undefined' && prevBodyOverflow !== null) {
        document.body.style.overflow = prevBodyOverflow
        prevBodyOverflow = null
    }
})
</script>

<template>
    <Transition name="sc-p3-modal">
        <div
            v-if="open"
            class="sc-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="holidays-modal-title"
            @click.self="emit('close')"
        >
            <div class="sc-modal sc-hol-modal">
                <div class="sc-modal-head-pinned">
                    <div class="sc-modal-head-compact">
                        <div class="sc-modal-title-group">
                            <Icon name="calendar" :size="18" />
                            <h2 id="holidays-modal-title">Daftar Hari Libur &amp; Cuti Bersama</h2>
                        </div>
                        <div class="sc-modal-head-right">
                            <span class="sc-meta-line">{{ counts.total }} tanggal · {{ counts.cuti }} cuti bersama</span>
                            <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('close')">Tutup</button>
                        </div>
                    </div>
                </div>

                <div class="sc-modal-scroll-body">
                    <div v-if="loading && !holidayData" class="sc-empty-sm">Memuat daftar hari libur &amp; cuti bersama…</div>
                    <div v-else class="sc-hol-body">
                        <div class="sc-hol-status" :class="isTodayWorkday ? 'is-workday' : 'is-offday'">
                            <div class="sc-hol-status-head">
                                <strong>
                                    {{
                                        todayHoliday
                                            ? `Hari Ini ${typeLabel(todayHoliday.tipe)}: ${todayHoliday.nama}`
                                            : isTodayWorkday
                                                ? 'Hari Ini Hari Kerja Aktif'
                                                : 'Hari Ini Akhir Pekan (Libur Rutin)'
                                    }}
                                </strong>
                                <span v-if="nextHoliday && !todayHoliday" class="sc-meta-line">
                                    Libur terdekat: <strong>{{ nextHoliday.formattedDate }}</strong> ({{ nextHoliday.nama }})
                                </span>
                            </div>
                            <p class="sc-hol-rule-note">
                                Bot senyap total di akhir pekan, libur nasional, cuti bersama, dan libur lokal. Pada hari kerja tanpa jadwal sidang, pengingat BHT, Inzage, Memori/Upaya Hukum, Minutasi &amp; Penahanan tetap dikirim bila ada tenggat.
                            </p>
                        </div>

                        <div class="sc-hol-toolbar">
                            <div class="sc-seg-group" role="group" aria-label="Filter tahun libur">
                                <button
                                    type="button"
                                    class="sc-seg-btn"
                                    :class="{ 'is-active': selectedYear === 'all' }"
                                    @click="selectedYear = 'all'"
                                >
                                    Semua
                                </button>
                                <button
                                    v-for="yr in years"
                                    :key="yr"
                                    type="button"
                                    class="sc-seg-btn"
                                    :class="{ 'is-active': String(selectedYear) === String(yr) }"
                                    @click="selectedYear = String(yr)"
                                >
                                    {{ yr }}
                                </button>
                            </div>

                            <div class="sc-hol-filter-pills">
                                <button
                                    type="button"
                                    class="sc-pill"
                                    :class="{ 'is-active': selectedType === 'all' }"
                                    @click="selectedType = 'all'"
                                >
                                    Semua ({{ allHolidays.length }})
                                </button>
                                <button
                                    type="button"
                                    class="sc-pill"
                                    :class="{ 'is-active': selectedType === 'libur' }"
                                    @click="selectedType = 'libur'"
                                >
                                    Libur Nasional ({{ counts.libur }})
                                </button>
                                <button
                                    type="button"
                                    class="sc-pill"
                                    :class="{ 'is-active': selectedType === 'cuti' }"
                                    @click="selectedType = 'cuti'"
                                >
                                    Cuti Bersama ({{ counts.cuti }})
                                </button>
                                <button
                                    type="button"
                                    class="sc-pill"
                                    :class="{ 'is-active': selectedType === 'custom' }"
                                    @click="selectedType = 'custom'"
                                >
                                    Lokal ({{ counts.custom }})
                                </button>
                                <button
                                    type="button"
                                    class="sc-pill"
                                    :class="{ 'is-active': onlyUpcoming }"
                                    @click="onlyUpcoming = !onlyUpcoming"
                                >
                                    Mendatang saja
                                </button>
                            </div>
                        </div>

                        <div v-if="filteredHolidays.length === 0" class="sc-empty-sm">
                            Tidak ada tanggal libur / cuti bersama pada filter ini.
                        </div>
                        <div v-else class="sc-hol-list" role="list">
                            <div
                                v-for="item in filteredHolidays"
                                :key="item.tanggal"
                                role="listitem"
                                class="sc-hol-row"
                                :class="{
                                    'is-past': item.isPast && !item.isToday,
                                    'is-today': item.isToday,
                                    'is-next': !item.isToday && nextHoliday?.tanggal === item.tanggal
                                }"
                            >
                                <div class="sc-hol-date">
                                    <strong>{{ item.formattedDate }}</strong>
                                    <span class="sc-mono sc-meta-line">{{ item.tanggal }}</span>
                                </div>
                                <div class="sc-hol-name">
                                    <span>{{ item.nama }}</span>
                                    <span v-if="item.isWeekend" class="sc-meta-line"> (Akhir pekan)</span>
                                    <div v-if="item.skbNama && item.skbNama !== item.nama" class="sc-meta-line">
                                        Mengganti label SKB: {{ item.skbNama }}
                                    </div>
                                </div>
                                <div class="sc-hol-badges">
                                    <span v-if="item.isToday" class="sc-badge is-accent">Hari Ini</span>
                                    <span v-else-if="nextHoliday?.tanggal === item.tanggal" class="sc-badge is-success">Terdekat</span>
                                    <span class="sc-badge" :class="typeBadgeClass(item.tipe)">
                                        {{ typeLabel(item.tipe) }}
                                    </span>
                                    <button
                                        v-if="item.removable"
                                        type="button"
                                        class="sc-btn sc-btn-sm sc-btn-ghost sc-hol-del-btn"
                                        :disabled="adminWriteLocked || saving"
                                        @click="removeCustomHoliday(item.tanggal)"
                                    >
                                        Hapus
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="sc-modal-foot-pinned sc-hol-foot">
                    <div class="sc-hol-add-form">
                        <input
                            v-model="newDate"
                            type="date"
                            class="sc-input sc-hol-date-input"
                            aria-label="Tanggal libur lokal"
                            :disabled="adminWriteLocked || saving"
                        />
                        <input
                            v-model="newName"
                            type="text"
                            class="sc-input sc-hol-name-input"
                            placeholder="Tambah libur / cuti lokal (mis. Cuti Lokal PN)"
                            maxlength="120"
                            aria-label="Keterangan libur lokal"
                            :disabled="adminWriteLocked || saving"
                            @keyup.enter="submitAddCustomHoliday"
                        />
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-primary"
                            :disabled="adminWriteLocked || saving || !newDate"
                            @click="submitAddCustomHoliday"
                        >
                            {{ saving ? 'Menyimpan…' : '+ Tambah' }}
                        </button>
                    </div>
                    <div v-if="adminWriteLocked" class="sc-meta-line sc-hol-lock-note">
                        Buka kunci PIN Admin untuk menambah atau menghapus libur lokal.
                    </div>
                </div>
            </div>
        </div>
    </Transition>
</template>
