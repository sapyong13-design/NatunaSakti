<script setup>
import { computed, ref } from 'vue'
import Icon from '../Icon.vue'
import TacticalEmptyArt from '../art/TacticalEmptyArt.vue'
import VictoryClearBanner from '../art/VictoryClearBanner.vue'
import AnimatedNumber from './AnimatedNumber.vue'
import SiCepuStaffAvatar from './SiCepuStaffAvatar.vue'
import { useCopyText } from '../../composables/useCopyText'
import { useToast } from '../../composables/useToast'
import { previewSiCepuCaseImage } from '../../lib/sicepuApi'
import { resolveOfficialFullName } from '../../lib/judgePhotos'
import {
    buildSingleCaseWaSummary,
    docTagClass,
    extOf,
    fileBaseName,
    formatIsoDay,
    formatPersonName,
    formatRoomName,
    groupDailyFindings,
    humanizeOperationalError,
    splitPersonNameAndTitles
} from '../../lib/sicepuFormat'

const props = defineProps({
    overview: { type: Object, default: null },
    snapshot: { type: Object, default: null },
    summary: { type: Object, required: true },
    auditSummary: { type: Object, default: () => ({ totalCases: 0, totalFindings: 0, criticalCount: 0 }) },
    selectedDate: { type: String, default: '' },
    ruleMeta: { type: Array, default: () => [] },
    loading: { type: Boolean, default: false },
    checking: { type: Boolean, default: false }
})

const emit = defineEmits(['switch-date', 'check-now', 'open-case', 'open-audit', 'edit-contact'])

const toast = useToast()
const pngBusyId = ref(null)

async function downloadCasePng(row) {
    if (!row?.nomor_perkara || pngBusyId.value) return
    pngBusyId.value = row.sidang_id
    try {
        const res = await previewSiCepuCaseImage(row.nomor_perkara)
        if (!res?.imageDataUrl) throw new Error('Gambar belum tersedia')
        const a = document.createElement('a')
        a.href = res.imageDataUrl
        a.download = `sicepu-${String(row.nomor_perkara).replace(/[^\w.-]+/g, '_')}.png`
        document.body.appendChild(a)
        a.click()
        a.remove()
        toast.success(`Bukti PNG ${row.nomor_perkara} diunduh`)
    } catch (err) {
        toast.error(err.message || 'Gagal membuat gambar bukti')
    } finally {
        pngBusyId.value = null
    }
}

const prevWorkdayFindings = computed(() => Number(props.overview?.datesSummary?.prevWorkday?.caseWithFindings ?? 0))
const prevWorkdayInfo = computed(() => {
    const p = props.overview?.datesSummary?.prevWorkday || null
    const date = props.overview?.prevWorkday || p?.targetDate || ''
    const caseWithFindings = Number(p?.caseWithFindings ?? 0)
    const bhtPendingCount = Number(p?.bhtPendingCount ?? 0)
    const bhtCompletedCount = Number(p?.bhtCompletedCount ?? 0)
    const bhtTotalCount = Number(p?.bhtTotalCount ?? 0)
    const deadlinePendingCount = Number(p?.deadlinePendingCount ?? 0)
    const deadlineCompletedCount = Number(p?.deadlineCompletedCount ?? 0)
    return {
        date,
        formattedDate: p?.formattedDate || (date ? formatIsoDay(date) : ''),
        hasSnapshot: Boolean(p?.hasSnapshot),
        hearingCount: Number(p?.hearingCount ?? 0),
        cleanCount: Number(p?.cleanCount ?? 0),
        caseWithFindings,
        findingCount: Number(p?.findingCount ?? 0),
        bhtPendingCount,
        bhtCompletedCount,
        bhtTotalCount,
        deadlinePendingCount,
        deadlineCompletedCount,
        totalPendingCount: caseWithFindings + deadlinePendingCount
    }
})
const auditCasesCount = computed(() => Number(props.auditSummary?.totalCases ?? 0))
const isShowingPrevWorkday = computed(() => Boolean(props.overview?.prevWorkday && props.selectedDate === props.overview.prevWorkday))
const isViewingToday = computed(() => Boolean(props.overview?.today && props.selectedDate === props.overview.today))
const dailyDeadlines = computed(() => props.overview?.selectedDateDeadlines || (isViewingToday.value ? props.overview?.dailyDeadlines || null : null))

function formatStaffNames(staffObj) {
    if (!staffObj) return ''
    const names = [
        ...(staffObj.panitera || []).map(p => formatPersonName(resolveOfficialFullName(p.panitera_nama || p.name, 'panitera'))),
        ...(staffObj.jurusita || []).map(j => formatPersonName(resolveOfficialFullName(j.jurusita_nama || j.name, 'jurusita')))
    ].filter(Boolean)
    return Array.from(new Set(names)).join(' · ')
}

function extractStaffMembers(staffObj) {
    if (!staffObj) return []
    const out = []
    const seen = new Set()
    for (const p of staffObj.panitera || []) {
        const raw = p.panitera_nama || p.name
        if (!raw) continue
        const key = resolveOfficialFullName(raw, 'panitera').toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ name: raw, role: 'panitera' })
    }
    for (const j of staffObj.jurusita || []) {
        const raw = j.jurusita_nama || j.name
        if (!raw) continue
        const key = resolveOfficialFullName(raw, 'jurusita').toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ name: raw, role: 'jurusita' })
    }
    return out.slice(0, 3)
}

const dailyDeadlineItems = computed(() => {
    const dl = dailyDeadlines.value
    if (!dl) return []
    const items = []
    const refDateStr = props.selectedDate || props.overview?.today || ''
    for (const r of dl.detentionReminders || []) {
        items.push({
            key: `det-${r.perkara_id ?? r.nomor_perkara}`,
            kind: 'detention',
            badge: 'Tahanan',
            tone: 'danger',
            isUrgent: true,
            isCompleted: false,
            nomor_perkara: r.nomor_perkara,
            detail: r.dueLabel || 'Penahanan kritis / belum diisi',
            staffText: formatStaffNames(r.staff),
            staffMembers: extractStaffMembers(r.staff)
        })
    }
    for (const r of dl.bhtReminders || []) {
        const isPost = r.stage === 'post_bht_upload'
        const isOver = r.stage === 'bht_overdue'
        const isDueOnDate = Boolean(refDateStr && (r.arsipDueDate === refDateStr || r.bhtDueDate === refDateStr))
            || Number(r.daysUntilBht) === 0
            || /hari ini/i.test(String(r.dueLabel || r.tasks?.[0] || ''))
        const isArsipOverdue = isPost && Number(r.daysSinceBht) > 3
        const isUrgent = isOver || isDueOnDate || isArsipOverdue
        let badge = 'BHT'
        if (isPost) {
            badge = isArsipOverdue
                ? 'BHT Diinput · Arsip Lewat'
                : isDueOnDate
                    ? 'BHT Diinput · Batas Arsip'
                    : 'BHT Diinput · Sisa Tugas'
        } else if (isOver) {
            badge = isViewingToday.value ? 'TERLAMBAT' : 'Belum Diinput · Terlambat'
        } else if (isDueOnDate) {
            badge = isViewingToday.value ? 'DEADLINE HARI INI' : 'Belum Diinput'
        }
        const taskText = r.tasks?.[0] || r.ruleLabel || 'Tindak lanjut BHT'
        const detail = isPost && r.tanggal_bht
            ? `BHT ${formatIsoDay(r.tanggal_bht)} ✓ · ${taskText}`
            : taskText
        items.push({
            key: `bht-${r.perkara_id ?? r.nomor_perkara}`,
            kind: 'bht',
            badge,
            tone: isUrgent ? 'danger' : 'warn',
            isUrgent,
            isCompleted: false,
            nomor_perkara: r.nomor_perkara,
            detail,
            staffText: formatStaffNames(r.staff),
            staffMembers: extractStaffMembers(r.staff)
        })
    }
    for (const r of dl.inzageReminders || []) {
        const isOver = r.stage === 'inzage_overdue' || Number(r.remainingWorkdays) < 0
        items.push({
            key: `inz-${r.perkara_id ?? r.nomor_perkara}`,
            kind: 'inzage',
            badge: `Inzage ${r.appealLevel || ''}`.trim(),
            tone: isOver ? 'danger' : 'accent',
            isUrgent: isOver,
            isCompleted: false,
            nomor_perkara: r.nomor_perkara,
            detail: r.dueCountdownLabel || `Hari ke-${r.workdaysElapsed || 0}/7hk`,
            staffText: formatStaffNames(r.staff),
            staffMembers: extractStaffMembers(r.staff)
        })
    }
    for (const r of dl.minutasiReminders || []) {
        items.push({
            key: `min-${r.perkara_id ?? r.nomor_perkara}`,
            kind: 'minutasi',
            badge: 'Minutasi',
            tone: 'warn',
            isUrgent: false,
            isCompleted: false,
            nomor_perkara: r.nomor_perkara,
            detail: r.dueLabel || 'Tenggat minutasi',
            staffText: formatStaffNames(r.staff),
            staffMembers: extractStaffMembers(r.staff)
        })
    }
    for (const r of dl.appealReminders || []) {
        items.push({
            key: `app-${r.perkara_id ?? r.nomor_perkara}-${r.kind || ''}`,
            kind: 'appeal',
            badge: r.typeLabel || 'Upaya Hukum',
            tone: 'danger',
            isUrgent: true,
            isCompleted: false,
            nomor_perkara: r.nomor_perkara,
            detail: r.dueLabel || 'Tenggat upaya hukum',
            staffText: formatStaffNames(r.staff),
            staffMembers: extractStaffMembers(r.staff)
        })
    }
    for (const r of dl.bhtCompleted || []) {
        const parts = []
        if (r.tanggal_bht) parts.push(`BHT ${formatIsoDay(r.tanggal_bht)}`)
        if (r.tanggal_masuk_arsip) parts.push(`Arsip ${formatIsoDay(r.tanggal_masuk_arsip)}`)
        else if (r.hasArsip) parts.push('Sudah Arsip')
        else if (!r.tanggal_minutasi) parts.push('Belum minutasi')
        if (r.ruleLabel) parts.push(r.ruleLabel)
        items.push({
            key: `bht-done-${r.perkara_id ?? r.nomor_perkara}`,
            kind: 'bht_done',
            badge: r.fullyComplete === false ? 'BHT Diinput ✓' : 'BHT Lengkap ✓',
            tone: 'success',
            isUrgent: false,
            isCompleted: true,
            nomor_perkara: r.nomor_perkara,
            detail: parts.join(' · ') || 'Tanggal BHT sudah diinput di SIPP',
            staffText: formatStaffNames(r.staff),
            staffMembers: extractStaffMembers(r.staff)
        })
    }
    for (const r of dl.inzageCompleted || []) {
        const level = String(r.appealLevel || '').trim()
        items.push({
            key: `inz-done-${r.perkara_id ?? r.nomor_perkara}-${level}`,
            kind: 'inzage_done',
            badge: level ? `Inzage ${level} ✓` : 'Inzage ✓',
            tone: 'success',
            isUrgent: false,
            isCompleted: true,
            nomor_perkara: r.nomor_perkara,
            detail: r.statusText || (r.notifyDate ? `Pemberitahuan ${formatIsoDay(r.notifyDate)}` : 'Sudah Inzage'),
            staffText: formatStaffNames(r.staff),
            staffMembers: extractStaffMembers(r.staff)
        })
    }
    return items
})

const dailyDeadlinePendingCount = computed(() => dailyDeadlineItems.value.filter(i => !i.isCompleted).length)
const dailyDeadlineCompletedCount = computed(() => dailyDeadlineItems.value.filter(i => i.isCompleted).length)
const deadlineSectionTitle = computed(() => {
    if (isViewingToday.value) return 'BHT & Inzage Hari Ini'
    if (isShowingPrevWorkday.value) return `BHT & Inzage Kemarin (${prevWorkdayInfo.value.formattedDate})`
    return `BHT & Inzage · ${formatIsoDay(props.selectedDate)}`
})

const statusFilter = ref('all')
const ruleFilter = ref('all')
const staffFilter = ref('all')
const searchQuery = ref('')
const expandedRows = ref(new Set())
const showErrorDetail = ref(false)
const tableScrolled = ref(false)
const mobileFiltersOpen = ref(false)
const { copiedKey, copyText } = useCopyText()

const secondaryFilterCount = computed(() =>
    (ruleFilter.value !== 'all' ? 1 : 0) + (staffFilter.value !== 'all' ? 1 : 0)
)

const staffOptions = computed(() => {
    const counts = new Map()
    for (const row of props.snapshot?.hearings || []) {
        const rowNames = new Set()
        for (const p of [...(row.staffSummary?.panitera || []), ...(row.staffSummary?.jurusita || [])]) {
            const formatted = formatPersonName(p.name)
            if (formatted) rowNames.add(formatted)
        }
        for (const name of rowNames) {
            counts.set(name, (counts.get(name) || 0) + 1)
        }
    }
    return Array.from(counts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => a.name.localeCompare(b.name, 'id'))
})

const missingWaNames = computed(() => {
    const names = new Set()
    const collectStaff = staffSummary => {
        for (const p of staffSummary?.panitera || []) {
            if (p.tagReady === false && p.name) names.add(p.name)
        }
        for (const j of staffSummary?.jurusita || []) {
            if (j.tagReady === false && j.name) names.add(j.name)
        }
    }
    for (const row of filteredHearings.value) collectStaff(row.staffSummary)
    const dl = dailyDeadlines.value
    if (dl) {
        for (const list of [dl.bhtReminders, dl.inzageReminders, dl.detentionReminders, dl.minutasiReminders, dl.appealReminders]) {
            for (const item of list || []) collectStaff(item.staffSummary)
        }
    }
    return Array.from(names)
})

function onTableScroll(e) {
    tableScrolled.value = (e.target?.scrollTop || 0) > 4
}

const ruleLabels = computed(() =>
    Object.fromEntries((props.ruleMeta || []).map(r => [r.id, r.shortLabel || r.label]))
)

const statusRank = { findings: 0, upcoming: 1, clean: 2 }

const filteredHearings = computed(() => {
    const rows = props.snapshot?.hearings || []
    const needle = searchQuery.value.trim().toLowerCase()
    return rows
        .filter(row => {
            if (statusFilter.value === 'findings' && row.status !== 'findings') return false
            if (statusFilter.value === 'clean' && row.status !== 'clean') return false
            if (statusFilter.value === 'upcoming' && row.status !== 'upcoming') return false
            if (ruleFilter.value !== 'all' && !row.findings?.some(f => f.ruleId === ruleFilter.value)) return false
            if (staffFilter.value !== 'all') {
                const rowStaff = [...(row.staffSummary?.panitera || []), ...(row.staffSummary?.jurusita || [])]
                    .map(s => formatPersonName(s.name))
                if (!rowStaff.includes(staffFilter.value)) return false
            }
            if (!needle) return true
            const staffNames = [
                ...(row.staffSummary?.panitera || []),
                ...(row.staffSummary?.jurusita || []),
                ...(row.staffSummary?.hakim || [])
            ].map(s => s.name.toLowerCase()).join(' ')
            return (
                String(row.nomor_perkara || '').toLowerCase().includes(needle) ||
                String(row.agenda || '').toLowerCase().includes(needle) ||
                staffNames.includes(needle)
            )
        })
        .sort((a, b) => {
            const ra = statusRank[a.status] ?? 9
            const rb = statusRank[b.status] ?? 9
            if (ra !== rb) return ra - rb
            return String(a.jam_sidang_short || '').localeCompare(String(b.jam_sidang_short || ''))
        })
})

function toggleDetails(sidangId) {
    const next = new Set(expandedRows.value)
    if (next.has(sidangId)) next.delete(sidangId)
    else next.add(sidangId)
    expandedRows.value = next
}

function isExpanded(sidangId) {
    return expandedRows.value.has(sidangId)
}

const hasActiveFilters = computed(() =>
    statusFilter.value !== 'all' || ruleFilter.value !== 'all' || staffFilter.value !== 'all' || searchQuery.value.trim() !== ''
)

function resetFilters() {
    statusFilter.value = 'all'
    ruleFilter.value = 'all'
    staffFilter.value = 'all'
    searchQuery.value = ''
}

function toggleStaffFilter(rawName) {
    const formatted = formatPersonName(rawName)
    if (!formatted) return
    staffFilter.value = staffFilter.value === formatted ? 'all' : formatted
}

function isReqCompleted(row, req) {
    return (row.completed || []).some(c => c.ruleId === req.ruleId || c.label === req.label)
}

function applyKpiFilter(targetStatus) {
    if (targetStatus === 'all') {
        statusFilter.value = 'all'
    } else {
        statusFilter.value = statusFilter.value === targetStatus ? 'all' : targetStatus
    }
}

const tableAnimKey = computed(() => `${props.selectedDate}-${statusFilter.value}-${ruleFilter.value}-${staffFilter.value}`)
</script>

<template>
    <div class="sc-panel">
        <div class="sc-toolbar" :class="{ 'is-mobile-filters-collapsed': !mobileFiltersOpen }">
            <div class="sc-date-pills">
                <button
                    v-if="overview?.today"
                    type="button"
                    class="sc-pill"
                    :class="{ 'is-active': selectedDate === overview.today }"
                    :title="`Hari Ini (H+0): ${overview.datesSummary?.today?.caseWithFindings ?? 0} perkara ada temuan`"
                    @click="emit('switch-date', overview.today)"
                >
                    Hari Ini (H+0)
                    <span v-if="selectedDate !== overview.today" class="sc-pill-count">{{ overview.datesSummary?.today?.caseWithFindings ?? 0 }}</span>
                </button>
                <button
                    v-if="overview?.prevWorkday"
                    type="button"
                    class="sc-pill"
                    :class="{ 'is-active': selectedDate === overview.prevWorkday }"
                    :title="`Kemarin (${prevWorkdayInfo.formattedDate}): ${prevWorkdayInfo.caseWithFindings} sidang belum lengkap · ${prevWorkdayInfo.deadlinePendingCount} BHT/Inzage belum beres`"
                    @click="emit('switch-date', overview.prevWorkday)"
                >
                    Kemarin (H-1)
                    <span
                        v-if="selectedDate !== overview.prevWorkday && prevWorkdayInfo.totalPendingCount > 0"
                        class="sc-pill-count is-danger"
                    >
                        {{ prevWorkdayInfo.totalPendingCount }}
                    </span>
                    <span
                        v-else-if="selectedDate !== overview.prevWorkday && ((prevWorkdayInfo.hasSnapshot && prevWorkdayInfo.hearingCount > 0) || prevWorkdayInfo.deadlineCompletedCount > 0)"
                        class="sc-pill-count is-ok"
                    >
                        ✓
                    </span>
                </button>
                <input
                    :value="selectedDate"
                    type="date"
                    class="sc-input sc-date-input"
                    aria-label="Pilih tanggal sidang"
                    @change="emit('switch-date', $event.target.value)"
                />
            </div>
            <div class="sc-filters">
                <div class="sc-search-filter-row">
                    <div class="sc-search-wrap">
                        <input
                            v-model="searchQuery"
                            type="search"
                            class="sc-input sc-search"
                            placeholder="Cari perkara / PP…"
                            @keydown.escape="searchQuery = ''"
                        />
                        <button
                            v-if="searchQuery"
                            type="button"
                            class="sc-search-clear"
                            aria-label="Hapus pencarian"
                            title="Hapus pencarian"
                            @click="searchQuery = ''"
                        >×</button>
                    </div>
                    <button
                        type="button"
                        class="sc-mobile-filter-btn"
                        :class="{ 'is-open': mobileFiltersOpen || secondaryFilterCount > 0 }"
                        :aria-expanded="mobileFiltersOpen"
                        @click="mobileFiltersOpen = !mobileFiltersOpen"
                    >
                        <Icon name="filter" :size="14" />
                        <span>Filter</span>
                        <span v-if="secondaryFilterCount > 0" class="sc-mobile-filter-badge">{{ secondaryFilterCount }}</span>
                    </button>
                </div>
                <div class="sc-filter-collapse">
                    <div class="sc-filter-collapse-inner">
                        <select v-model="ruleFilter" class="sc-input sc-filter-select" aria-label="Filter jenis aturan">
                            <option value="all">Semua Aturan EIS</option>
                            <option v-for="rule in ruleMeta" :key="rule.id" :value="rule.id">
                                {{ rule.shortLabel }}
                            </option>
                        </select>
                        <select v-model="staffFilter" class="sc-input sc-filter-select" aria-label="Filter petugas">
                            <option value="all">Semua Petugas ({{ staffOptions.length }})</option>
                            <option v-for="st in staffOptions" :key="st.name" :value="st.name">
                                {{ splitPersonNameAndTitles(st.name).main }} ({{ st.count }})
                            </option>
                        </select>
                    </div>
                </div>
                <button
                    v-if="hasActiveFilters"
                    type="button"
                    class="sc-btn sc-btn-sm sc-btn-ghost"
                    @click="resetFilters"
                >
                    Reset filter ({{ filteredHearings.length }}/{{ snapshot?.hearings?.length || 0 }})
                </button>
            </div>
        </div>

        <div
            v-if="summary.hearingCount === 0 && statusFilter === 'all'"
            class="sc-telemetry-zero-note"
            role="status"
        >
            <span>Tidak ada jadwal sidang terjadwal</span>
            <span aria-hidden="true">·</span>
            <strong>0 temuan</strong>
        </div>

        <div v-else class="sc-telemetry-strip" role="group" aria-label="Ringkasan pemeriksaan sidang">
            <button
                type="button"
                class="sc-telemetry-item"
                :class="{ 'is-active': statusFilter === 'all' }"
                :aria-pressed="statusFilter === 'all'"
                title="Tampilkan semua jadwal sidang"
                @click="applyKpiFilter('all')"
            >
                <span class="sc-telemetry-label">Semua Sidang</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="summary.hearingCount" /></strong>
            </button>
            <button
                type="button"
                class="sc-telemetry-item is-tone-danger"
                :class="{ 'is-active': statusFilter === 'findings', 'has-findings': summary.caseWithFindings > 0 }"
                :aria-pressed="statusFilter === 'findings'"
                title="Filter hanya perkara yang ada temuan"
                @click="applyKpiFilter('findings')"
            >
                <span class="sc-telemetry-label">Ada Temuan</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="summary.caseWithFindings" /></strong>
                <span v-if="summary.findingCount > 0" class="sc-telemetry-sub">({{ summary.findingCount }} poin)</span>
            </button>
            <button
                type="button"
                class="sc-telemetry-item is-tone-success"
                :class="{ 'is-active': statusFilter === 'clean' }"
                :aria-pressed="statusFilter === 'clean'"
                title="Filter hanya sidang yang sudah lengkap"
                @click="applyKpiFilter('clean')"
            >
                <span class="sc-telemetry-label">Lengkap</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="summary.cleanCount" /></strong>
            </button>
            <button
                v-if="summary.upcomingCount > 0 || statusFilter === 'upcoming'"
                type="button"
                class="sc-telemetry-item is-tone-muted"
                :class="{ 'is-active': statusFilter === 'upcoming' }"
                :aria-pressed="statusFilter === 'upcoming'"
                title="Filter sidang yang menunggu jam mulai"
                @click="applyKpiFilter('upcoming')"
            >
                <span class="sc-telemetry-label">Menunggu Jam</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="summary.upcomingCount" /></strong>
            </button>
            <span class="sc-telemetry-meta">
                {{ formatIsoDay(selectedDate) }} · {{ summary.activeHearingCount }} selesai
            </span>
        </div>

        <div
            v-if="isViewingToday && overview?.prevWorkday"
            class="sc-yesterday-bar"
            :class="prevWorkdayInfo.totalPendingCount > 0 ? 'is-danger' : (((prevWorkdayInfo.hasSnapshot && prevWorkdayInfo.hearingCount > 0) || prevWorkdayInfo.deadlineCompletedCount > 0) ? 'is-ok' : 'is-muted')"
            role="status"
        >
            <div class="sc-yesterday-copy">
                <span class="sc-yesterday-label">Kemarin ({{ prevWorkdayInfo.formattedDate }})</span>
                <template v-if="prevWorkdayInfo.caseWithFindings > 0">
                    <strong>{{ prevWorkdayInfo.caseWithFindings }}/{{ prevWorkdayInfo.hearingCount }} sidang belum lengkap</strong>
                    <span class="sc-yesterday-sub">({{ prevWorkdayInfo.findingCount }} temuan)</span>
                </template>
                <template v-else-if="prevWorkdayInfo.hasSnapshot && prevWorkdayInfo.hearingCount > 0">
                    <strong>Lengkap ✓</strong>
                    <span class="sc-yesterday-sub">({{ prevWorkdayInfo.cleanCount }}/{{ prevWorkdayInfo.hearingCount }} sidang tertib)</span>
                </template>
                <template v-else>
                    <span>{{ prevWorkdayInfo.hasSnapshot ? 'Tidak ada jadwal sidang' : 'Belum ada data snapshot' }}</span>
                </template>
                <template v-if="prevWorkdayInfo.deadlinePendingCount > 0">
                    <span class="sc-yesterday-sub">·</span>
                    <strong>{{ prevWorkdayInfo.deadlinePendingCount }} BHT/Inzage belum beres</strong>
                </template>
                <template v-if="prevWorkdayInfo.deadlineCompletedCount > 0">
                    <span class="sc-yesterday-sub">· {{ prevWorkdayInfo.deadlineCompletedCount }} BHT/Inzage tuntas ✓</span>
                </template>
            </div>
            <button
                type="button"
                class="sc-btn sc-btn-sm"
                :class="prevWorkdayInfo.totalPendingCount > 0 ? 'sc-btn-primary' : 'sc-btn-ghost'"
                @click="emit('switch-date', overview.prevWorkday)"
            >
                {{ prevWorkdayInfo.totalPendingCount > 0 ? 'Lihat Temuan Kemarin →' : 'Lihat' }}
            </button>
        </div>

        <div v-else-if="isShowingPrevWorkday && overview?.today" class="sc-yesterday-bar is-viewing-prev" role="status">
            <div class="sc-yesterday-copy">
                <span class="sc-yesterday-label">Sidang Kemarin</span>
                <strong>{{ prevWorkdayInfo.formattedDate }}</strong>
                <span class="sc-yesterday-sub">
                    · {{ prevWorkdayInfo.caseWithFindings > 0 ? `${prevWorkdayInfo.caseWithFindings} sidang belum lengkap` : 'Semua sidang lengkap ✓' }}
                </span>
                <template v-if="prevWorkdayInfo.deadlinePendingCount > 0">
                    <span class="sc-yesterday-sub">·</span>
                    <strong>{{ prevWorkdayInfo.deadlinePendingCount }} BHT/Inzage belum beres</strong>
                </template>
                <template v-if="prevWorkdayInfo.deadlineCompletedCount > 0">
                    <span class="sc-yesterday-sub">· {{ prevWorkdayInfo.deadlineCompletedCount }} BHT/Inzage tuntas ✓</span>
                </template>
            </div>
            <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('switch-date', overview.today)">
                ← Kembali ke Hari Ini
            </button>
        </div>

        <div v-if="missingWaNames.length > 0 && (filteredHearings.length > 0 || dailyDeadlineItems.length > 0)" class="sc-wa-hint-bar">
            <span>{{ missingWaNames.length }} petugas di daftar ini belum terhubung nomor WA</span>
            <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('edit-contact', missingWaNames[0])">
                Lengkapi Kontak →
            </button>
        </div>

        <VictoryClearBanner
            v-if="snapshot?.hasSnapshot && summary.activeHearingCount > 0 && summary.findingCount === 0 && dailyDeadlinePendingCount === 0"
            compact
            :title="`NIHIL TEMUAN · ${summary.activeHearingCount} SIDANG TERTIB`"
            :subtitle="`Seluruh sidang selesai pada ${formatIsoDay(selectedDate)} telah lengkap di SIPP.`"
            stamp="TUNTAS · 0 TEMUAN"
        />

        <div v-if="snapshot?.error" class="sc-alert is-danger sc-alert-split" role="alert">
            <div class="sc-alert-copy">
                <span>{{ humanizeOperationalError(snapshot.error) }}</span>
                <code v-if="showErrorDetail" class="sc-error-raw">{{ snapshot.error }}</code>
            </div>
            <div class="sc-alert-actions">
                <button
                    type="button"
                    class="sc-btn sc-btn-sm sc-btn-ghost"
                    :disabled="checking"
                    @click="emit('check-now', false)"
                >
                    {{ checking ? 'Memeriksa…' : 'Coba lagi' }}
                </button>
                <button
                    type="button"
                    class="sc-btn sc-btn-sm sc-btn-ghost"
                    @click="showErrorDetail = !showErrorDetail"
                >
                    {{ showErrorDetail ? 'Tutup' : 'Detail' }}
                </button>
            </div>
        </div>

        <div v-if="loading && !snapshot?.hasSnapshot" class="sc-skeleton-wrap" aria-label="Memuat data sidang">
            <div v-for="i in 4" :key="i" class="sc-skeleton-row">
                <div class="sc-skel-stack">
                    <span class="ns-shimmer sc-skel-cell" style="width: 68%; height: 14px"></span>
                    <span class="ns-shimmer sc-skel-cell" style="width: 92%; height: 11px"></span>
                </div>
                <span class="ns-shimmer sc-skel-pill" style="width: 78%"></span>
                <span class="ns-shimmer sc-skel-pill" style="width: 64%"></span>
                <span class="ns-shimmer sc-skel-dot"></span>
            </div>
        </div>

        <div v-else-if="!snapshot?.hasSnapshot" class="sc-empty">
            <TacticalEmptyArt
                compact
                :title="`Belum ada jadwal sidang untuk ${formatIsoDay(selectedDate)}`"
                :subtitle="prevWorkdayFindings > 0 || auditCasesCount > 0 ? 'Temuan yang perlu ditindaklanjuti tersedia pada hari kerja sebelumnya atau Audit EIS & BHT.' : ''"
            >
                <div class="sc-empty-actions">
                    <button
                        v-if="overview?.prevWorkday && !isShowingPrevWorkday && prevWorkdayFindings > 0"
                        type="button"
                        class="sc-btn sc-btn-primary"
                        @click="emit('switch-date', overview.prevWorkday)"
                    >
                        Lihat Temuan H-1 Kerja ({{ prevWorkdayFindings }})
                    </button>
                    <button
                        v-if="auditCasesCount > 0"
                        type="button"
                        class="sc-btn sc-btn-ghost"
                        @click="emit('open-audit')"
                    >
                        Buka Audit EIS &amp; BHT ({{ auditCasesCount }})
                    </button>
                    <button type="button" class="sc-btn sc-btn-ghost" :disabled="checking" @click="emit('check-now', false)">
                        Ambil Data Sidang dari SIPP
                    </button>
                </div>
            </TacticalEmptyArt>
        </div>

        <div v-else-if="filteredHearings.length === 0" class="sc-empty">
            <TacticalEmptyArt
                compact
                :title="`Tidak ada jadwal sidang yang cocok pada ${formatIsoDay(selectedDate)}`"
                :subtitle="hasActiveFilters ? 'Coba sesuaikan filter atau reset pencarian.' : ''"
            >
                <div v-if="hasActiveFilters || prevWorkdayFindings > 0 || auditCasesCount > 0" class="sc-empty-actions">
                    <button
                        v-if="hasActiveFilters"
                        type="button"
                        class="sc-btn sc-btn-ghost"
                        @click="resetFilters"
                    >
                        Reset filter
                    </button>
                    <button
                        v-if="overview?.prevWorkday && !isShowingPrevWorkday && prevWorkdayFindings > 0"
                        type="button"
                        class="sc-btn sc-btn-primary"
                        @click="emit('switch-date', overview.prevWorkday)"
                    >
                        Lihat Temuan H-1 Kerja ({{ prevWorkdayFindings }})
                    </button>
                    <button
                        v-if="auditCasesCount > 0"
                        type="button"
                        class="sc-btn sc-btn-ghost"
                        @click="emit('open-audit')"
                    >
                        Buka Audit EIS &amp; BHT ({{ auditCasesCount }})
                    </button>
                </div>
            </TacticalEmptyArt>
        </div>

        <div
            v-else
            class="sc-table-wrap"
            :class="{ 'is-scrolled': tableScrolled }"
            @scroll.passive="onTableScroll"
        >
            <table class="sc-table">
                <colgroup>
                    <col class="sc-col-case" />
                    <col class="sc-col-agenda" />
                    <col class="sc-col-findings" />
                    <col class="sc-col-staff" />
                </colgroup>
                <thead>
                    <tr>
                        <th>Perkara &amp; Jadwal</th>
                        <th>Agenda &amp; Dokumen</th>
                        <th>Status &amp; Temuan EIS</th>
                        <th>Petugas</th>
                    </tr>
                </thead>
                <tbody :key="tableAnimKey">
                    <tr
                        v-for="(row, rowIdx) in filteredHearings"
                        :key="row.sidang_id"
                        class="sc-p3-row"
                        :class="{
                            'is-rail-danger': row.status === 'findings',
                            'is-rail-success': row.status === 'clean',
                            'is-rail-muted': row.status === 'upcoming'
                        }"
                        :style="{ '--row-idx': Math.min(rowIdx, 7) }"
                    >
                        <td data-label="Perkara & Jadwal">
                            <div class="sc-case-head">
                                <button
                                    v-if="row.local_case_id"
                                    type="button"
                                    class="sc-link-btn"
                                    @click="emit('open-case', row.local_case_id)"
                                >
                                    {{ row.nomor_perkara }}
                                </button>
                                <span v-else class="sc-mono">{{ row.nomor_perkara }}</span>
                                <button
                                    v-if="row.nomor_perkara"
                                    type="button"
                                    class="sc-copy-btn"
                                    :class="{ 'is-copied': copiedKey === `daily-${row.sidang_id}` }"
                                    :title="`Salin ${row.nomor_perkara}`"
                                    :aria-label="`Salin nomor perkara ${row.nomor_perkara}`"
                                    @click.stop="copyText(row.nomor_perkara, `daily-${row.sidang_id}`)"
                                >
                                    <Icon :name="copiedKey === `daily-${row.sidang_id}` ? 'check' : 'copy'" :size="12" />
                                </button>
                                <button
                                    v-if="row.nomor_perkara"
                                    type="button"
                                    class="sc-copy-btn is-wa-copy"
                                    :class="{ 'is-copied': copiedKey === `wa-daily-${row.sidang_id}` }"
                                    title="Salin teks pengingat WA perkara ini"
                                    :aria-label="`Salin teks pengingat WA ${row.nomor_perkara}`"
                                    @click.stop="copyText(buildSingleCaseWaSummary(row, { dateLabel: formatIsoDay(selectedDate), ruleLabels }), `wa-daily-${row.sidang_id}`)"
                                >
                                    <Icon :name="copiedKey === `wa-daily-${row.sidang_id}` ? 'check' : 'message'" :size="12" />
                                </button>
                                <button
                                    v-if="row.nomor_perkara"
                                    type="button"
                                    class="sc-copy-btn sc-png-btn"
                                    :disabled="pngBusyId === row.sidang_id"
                                    title="Unduh bukti gambar PNG perkara ini"
                                    :aria-label="`Unduh PNG ${row.nomor_perkara}`"
                                    @click.stop="downloadCasePng(row)"
                                >
                                    {{ pngBusyId === row.sidang_id ? '…' : 'PNG' }}
                                </button>
                                <span class="sc-case-head-meta">
                                    {{ row.jam_sidang_short ? `${row.jam_sidang_short} · ` : '' }}Ke-{{ row.urutan || '?' }}
                                </span>
                            </div>
                            <div class="sc-meta-line sc-daily-schedule-line">
                                Sidang ke-{{ row.urutan || '?' }}
                                <template v-if="row.jam_sidang_short"> · <strong class="sc-time-mono">{{ row.jam_sidang_short }} <span class="sc-unit-soft">WIB</span></strong></template>
                            </div>
                            <div v-if="row.ruangan" class="sc-room-line">
                                {{ formatRoomName(row.ruangan) }}
                            </div>
                        </td>
                        <td data-label="Agenda & Dokumen" :class="{ 'is-mobile-expanded': isExpanded(row.sidang_id) }">
                            <div class="sc-agenda">{{ row.agenda || '—' }}</div>
                            <div
                                v-if="extOf(row.edoc_bas) || !row.findings?.some(f => f.ruleId === 'bas_edoc_missing') || row.tuntutan_dok || row.putusan_amar_dok || row.putusan_anonim_dok"
                                class="sc-doc-bar"
                            >
                                <span
                                    v-if="extOf(row.edoc_bas) || !row.findings?.some(f => f.ruleId === 'bas_edoc_missing')"
                                    class="sc-doc-chip"
                                    :title="row.edoc_bas ? `BAS (${(extOf(row.edoc_bas) || 'FILE').toUpperCase()}) · ${fileBaseName(row.edoc_bas)}` : 'Berita Acara Sidang belum diunggah'"
                                >
                                    BAS:
                                    <span v-if="extOf(row.edoc_bas)" class="sc-doc-tag" :class="docTagClass(row.edoc_bas)">
                                        {{ extOf(row.edoc_bas).toUpperCase() }}
                                    </span>
                                    <span v-else class="sc-doc-tag is-doc-missing">✕ Belum</span>
                                </span>
                                <span
                                    v-if="row.tuntutan_dok"
                                    class="sc-doc-chip"
                                    :title="`Tuntutan (${(extOf(row.tuntutan_dok) || 'FILE').toUpperCase()}) · ${fileBaseName(row.tuntutan_dok)}`"
                                >
                                    Tuntutan:
                                    <span class="sc-doc-tag" :class="docTagClass(row.tuntutan_dok)">
                                        {{ (extOf(row.tuntutan_dok) || 'FILE').toUpperCase() }}
                                    </span>
                                </span>
                                <span
                                    v-if="row.putusan_amar_dok"
                                    class="sc-doc-chip"
                                    :title="`Putusan (${(extOf(row.putusan_amar_dok) || 'FILE').toUpperCase()}) · ${fileBaseName(row.putusan_amar_dok)}`"
                                >
                                    Putusan:
                                    <span class="sc-doc-tag" :class="docTagClass(row.putusan_amar_dok)">
                                        {{ (extOf(row.putusan_amar_dok) || 'FILE').toUpperCase() }}
                                    </span>
                                </span>
                                <span
                                    v-if="row.putusan_anonim_dok"
                                    class="sc-doc-chip"
                                    :title="`Anonimisasi (${(extOf(row.putusan_anonim_dok) || 'FILE').toUpperCase()}) · ${fileBaseName(row.putusan_anonim_dok)}`"
                                >
                                    Anonim:
                                    <span class="sc-doc-tag" :class="docTagClass(row.putusan_anonim_dok)">
                                        {{ (extOf(row.putusan_anonim_dok) || 'FILE').toUpperCase() }}
                                    </span>
                                </span>
                            </div>
                            <div
                                v-if="row.visibilityInfo?.actual === 'closed' || (row.visibilityInfo && !row.visibilityInfo.ok) || row.pihak_dipublikasikan === 'T' || row.has_active_mediation || row.ditunda === 'Y' || row.next_hearing_date"
                                class="sc-doc-tags-row"
                            >
                                <span
                                    v-if="row.visibilityInfo?.actual === 'closed' || (row.visibilityInfo && !row.visibilityInfo.ok)"
                                    class="sc-info-pill"
                                    :class="{ 'is-warn-pill': row.visibilityInfo && !row.visibilityInfo.ok }"
                                >
                                    {{ row.visibilityInfo.actual === 'open' ? 'Sidang Terbuka' : 'Sidang Tertutup' }}
                                </span>
                                <span v-if="row.pihak_dipublikasikan === 'T'" class="sc-info-pill">Disamarkan (T)</span>
                                <span v-if="row.has_active_mediation" class="sc-info-pill">Mediasi aktif</span>
                                <span v-if="row.ditunda === 'Y'" class="sc-info-pill">Ditunda</span>
                                <span v-if="row.next_hearing_date" class="sc-meta-line">Tunda ke {{ row.next_hearing_date }}</span>
                            </div>

                            <button
                                v-if="row.completed?.length || row.agendaAnalysis?.expectedRequirements?.length || extOf(row.edoc_bas) || row.tuntutan_dok || row.putusan_amar_dok || row.putusan_anonim_dok"
                                type="button"
                                class="sc-detail-toggle"
                                @click="toggleDetails(row.sidang_id)"
                            >
                                <span>
                                    {{ row.completed?.length || 0 }} selesai · {{ row.agendaAnalysis?.expectedRequirements?.length || 0 }} syarat EIS
                                </span>
                                <span>{{ isExpanded(row.sidang_id) ? '▴' : '▾' }}</span>
                            </button>

                            <Transition name="sc-p3-drawer">
                                <div v-if="isExpanded(row.sidang_id)" class="sc-detail-drawer">
                                    <div v-if="row.agendaAnalysis?.stageLabels?.length" class="sc-done-list">
                                        <span v-for="stage in row.agendaAnalysis.stageLabels" :key="stage" class="sc-stage-pill">
                                            {{ stage }}
                                        </span>
                                    </div>
                                    <div v-if="row.agendaAnalysis?.expectedRequirements?.length" class="sc-done-list">
                                        <span
                                            v-for="req in row.agendaAnalysis.expectedRequirements"
                                            :key="req.ruleId || req.label"
                                            :class="isReqCompleted(row, req) ? 'sc-done-pill' : 'sc-req-pill'"
                                        >
                                            {{ isReqCompleted(row, req) ? '✓' : '○' }} {{ req.label }}
                                        </span>
                                    </div>
                                    <div
                                        v-if="row.completed?.some(d => !(row.agendaAnalysis?.expectedRequirements || []).some(r => r.ruleId === d.ruleId || r.label === d.label))"
                                        class="sc-done-list"
                                    >
                                        <span
                                            v-for="done in row.completed.filter(d => !(row.agendaAnalysis?.expectedRequirements || []).some(r => r.ruleId === d.ruleId || r.label === d.label))"
                                            :key="`${done.ruleId}-${done.label}`"
                                            class="sc-done-pill"
                                            :title="done.detail"
                                        >
                                            ✓ {{ done.label }}
                                        </span>
                                    </div>
                                </div>
                            </Transition>
                        </td>
                        <td data-label="Status & Temuan">
                            <div v-if="row.status === 'upcoming'" class="sc-badge is-muted">
                                Menunggu jam sidang ({{ row.jam_sidang_short }} <span class="sc-unit-soft">WIB</span>)
                            </div>
                            <div v-else-if="row.status === 'clean'" class="sc-badge is-success">
                                Lengkap (0 temuan)
                            </div>
                            <div v-else class="sc-findings-list">
                                <div
                                    v-for="g in groupDailyFindings(row.findings, ruleLabels)"
                                    :key="g.key"
                                    class="sc-finding-item"
                                    :title="g.tooltip"
                                >
                                    <span class="sc-rule-tag" :class="{ 'is-warn': g.severity === 'warning' }">{{ g.ruleLabel }}</span>
                                    <div class="sc-finding-body">
                                        <span>{{ g.summaryText }}</span>
                                    </div>
                                </div>
                            </div>
                        </td>
                        <td data-label="Petugas">
                            <div class="sc-staff-col">
                                <div v-for="p in row.staffSummary?.panitera || []" :key="`pp-${p.name}`" class="sc-staff-row">
                                    <span class="sc-role-pill is-pp" title="Panitera Pengganti">PP</span>
                                    <SiCepuStaffAvatar :name="p.name" role="panitera" size="xs" />
                                    <button
                                        type="button"
                                        class="sc-staff-name sc-staff-name-btn"
                                        :class="{ 'is-filtered': staffFilter === formatPersonName(p.name) }"
                                        :title="`Filter perkara ${resolveOfficialFullName(p.name, 'panitera')}`"
                                        @click.stop="toggleStaffFilter(p.name)"
                                    >
                                        <span class="sc-staff-main">{{ splitPersonNameAndTitles(resolveOfficialFullName(p.name, 'panitera')).main }}</span><span v-if="splitPersonNameAndTitles(resolveOfficialFullName(p.name, 'panitera')).titles" class="sc-staff-titles">, {{ splitPersonNameAndTitles(resolveOfficialFullName(p.name, 'panitera')).titles }}</span>
                                    </button>
                                    <button
                                        v-if="p.tagReady === false"
                                        type="button"
                                        class="sc-missing-wa-btn"
                                        :title="`Nomor WA ${formatPersonName(p.name)} belum terdaftar — klik untuk isi`"
                                        @click.stop="emit('edit-contact', p.name)"
                                    >
                                        +WA
                                    </button>
                                </div>
                                <div v-for="j in row.staffSummary?.jurusita || []" :key="`js-${j.name}`" class="sc-staff-row">
                                    <span class="sc-role-pill is-js" title="Jurusita">JS</span>
                                    <SiCepuStaffAvatar :name="j.name" role="jurusita" size="xs" />
                                    <button
                                        type="button"
                                        class="sc-staff-name sc-staff-name-btn"
                                        :class="{ 'is-filtered': staffFilter === formatPersonName(j.name) }"
                                        :title="`Filter perkara ${resolveOfficialFullName(j.name, 'jurusita')}`"
                                        @click.stop="toggleStaffFilter(j.name)"
                                    >
                                        <span class="sc-staff-main">{{ splitPersonNameAndTitles(resolveOfficialFullName(j.name, 'jurusita')).main }}</span><span v-if="splitPersonNameAndTitles(resolveOfficialFullName(j.name, 'jurusita')).titles" class="sc-staff-titles">, {{ splitPersonNameAndTitles(resolveOfficialFullName(j.name, 'jurusita')).titles }}</span>
                                    </button>
                                    <button
                                        v-if="j.tagReady === false"
                                        type="button"
                                        class="sc-missing-wa-btn"
                                        :title="`Nomor WA ${formatPersonName(j.name)} belum terdaftar — klik untuk isi`"
                                        @click.stop="emit('edit-contact', j.name)"
                                    >
                                        +WA
                                    </button>
                                </div>
                                <div
                                    v-if="!(row.staffSummary?.panitera?.length) && !(row.staffSummary?.jurusita?.length)"
                                    class="sc-meta-line"
                                >
                                    Belum ada PP/JS aktif
                                </div>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>

        <section
            v-if="dailyDeadlineItems.length > 0"
            class="sc-card sc-daily-bht-card"
            :aria-label="deadlineSectionTitle"
        >
            <div class="sc-daily-bht-head">
                <div class="sc-daily-bht-title-wrap">
                    <h3 class="sc-card-title">{{ deadlineSectionTitle }}</h3>
                    <span v-if="dailyDeadlinePendingCount > 0" class="sc-badge is-danger">
                        {{ dailyDeadlinePendingCount }} belum beres
                    </span>
                    <span v-if="dailyDeadlineCompletedCount > 0" class="sc-badge is-success">
                        {{ dailyDeadlineCompletedCount }} sudah diinput ✓
                    </span>
                    <span v-if="isViewingToday && dailyDeadlines?.hiddenCount > 0" class="sc-meta-line">
                        +{{ dailyDeadlines.hiddenCount }} di luar hari ini di Audit
                    </span>
                </div>
                <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('open-audit')">
                    Buka Audit Lengkap →
                </button>
            </div>
            <ul class="sc-daily-bht-list">
                <li
                    v-for="item in dailyDeadlineItems"
                    :key="item.key"
                    class="sc-daily-bht-row"
                    :class="{ 'is-urgent-deadline': item.isUrgent, 'is-completed-deadline': item.isCompleted }"
                >
                    <span class="sc-badge sc-daily-bht-badge" :class="`is-${item.tone}`">{{ item.badge }}</span>
                    <div class="sc-daily-bht-main">
                        <button
                            type="button"
                            class="sc-daily-bht-case"
                            @click="emit('open-case', item.nomor_perkara)"
                        >
                            {{ item.nomor_perkara }}
                        </button>
                        <span class="sc-daily-bht-detail">{{ item.detail }}</span>
                    </div>
                    <div v-if="item.staffText || item.staffMembers?.length" class="sc-daily-bht-staff-wrap">
                        <span v-if="item.staffMembers?.length" class="sc-bht-avatar-stack">
                            <SiCepuStaffAvatar
                                v-for="m in item.staffMembers"
                                :key="`${item.key}-${m.role}-${m.name}`"
                                :name="m.name"
                                :role="m.role"
                                size="xs"
                            />
                        </span>
                        <span v-if="item.staffText" class="sc-daily-bht-staff">{{ item.staffText }}</span>
                    </div>
                </li>
            </ul>
        </section>
    </div>
</template>
