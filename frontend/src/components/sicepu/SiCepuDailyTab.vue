<script setup>
import { computed, ref } from 'vue'
import Icon from '../Icon.vue'
import AnimatedNumber from './AnimatedNumber.vue'
import { useCopyText } from '../../composables/useCopyText'
import {
    docTagClass,
    extOf,
    fileBaseName,
    formatIsoDay,
    formatPersonName,
    formatRoomName,
    groupDailyFindings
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

const prevWorkdayFindings = computed(() => Number(props.overview?.datesSummary?.prevWorkday?.caseWithFindings ?? 0))
const auditCasesCount = computed(() => Number(props.auditSummary?.totalCases ?? 0))
const isShowingPrevWorkday = computed(() => Boolean(props.overview?.prevWorkday && props.selectedDate === props.overview.prevWorkday))

const statusFilter = ref('all')
const ruleFilter = ref('all')
const searchQuery = ref('')
const expandedRows = ref(new Set())
const showErrorDetail = ref(false)
const tableScrolled = ref(false)
const mobileFiltersOpen = ref(false)
const { copiedKey, copyText } = useCopyText()

const secondaryFilterCount = computed(() =>
    (statusFilter.value !== 'all' ? 1 : 0) + (ruleFilter.value !== 'all' ? 1 : 0)
)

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
    statusFilter.value !== 'all' || ruleFilter.value !== 'all' || searchQuery.value.trim() !== ''
)

function resetFilters() {
    statusFilter.value = 'all'
    ruleFilter.value = 'all'
    searchQuery.value = ''
}

function isReqCompleted(row, req) {
    return (row.completed || []).some(c => c.ruleId === req.ruleId || c.label === req.label)
}

const tableAnimKey = computed(() => `${props.selectedDate}-${statusFilter.value}-${ruleFilter.value}`)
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
                    @click="emit('switch-date', overview.today)"
                >
                    Hari Ini (H+0)
                    <span class="sc-pill-count">{{ overview.datesSummary?.today?.caseWithFindings ?? 0 }}</span>
                </button>
                <button
                    v-if="overview?.prevWorkday"
                    type="button"
                    class="sc-pill"
                    :class="{ 'is-active': selectedDate === overview.prevWorkday }"
                    @click="emit('switch-date', overview.prevWorkday)"
                >
                    H-1 Kerja
                    <span class="sc-pill-count">{{ overview.datesSummary?.prevWorkday?.caseWithFindings ?? 0 }}</span>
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
                        <select v-model="statusFilter" class="sc-input sc-filter-select" aria-label="Filter status">
                            <option value="all">Semua Status</option>
                            <option value="findings">Ada Temuan</option>
                            <option value="clean">Sudah Lengkap</option>
                            <option value="upcoming">Menunggu Jam Sidang</option>
                        </select>
                        <select v-model="ruleFilter" class="sc-input sc-filter-select" aria-label="Filter jenis aturan">
                            <option value="all">Semua Aturan EIS</option>
                            <option v-for="rule in ruleMeta" :key="rule.id" :value="rule.id">
                                {{ rule.shortLabel }}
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

        <div class="sc-kpi-strip" aria-label="Ringkasan pemeriksaan sidang">
            <div class="sc-kpi-cell is-tone-accent">
                <span class="sc-kpi-label">Sidang {{ formatIsoDay(selectedDate) }}</span>
                <strong class="sc-kpi-value"><AnimatedNumber :value="summary.hearingCount" /></strong>
                <span class="sc-kpi-sub">
                    {{ summary.upcomingCount > 0 ? `${summary.upcomingCount} menunggu jam sidang` : `${summary.activeHearingCount} sidang telah selesai` }}
                </span>
            </div>
            <div class="sc-kpi-cell is-tone-success">
                <span class="sc-kpi-label">Entri Lengkap</span>
                <strong class="sc-kpi-value is-success"><AnimatedNumber :value="summary.cleanCount" /></strong>
                <span class="sc-kpi-sub">Dari {{ summary.activeHearingCount }} sidang selesai</span>
            </div>
            <div class="sc-kpi-cell" :class="{ 'is-tone-danger': summary.caseWithFindings > 0 }">
                <span class="sc-kpi-label">Perkara Ada Temuan</span>
                <strong class="sc-kpi-value" :class="{ 'is-danger': summary.caseWithFindings > 0 }">
                    <AnimatedNumber :value="summary.caseWithFindings" />
                </strong>
                <span class="sc-kpi-sub">Target pengingat WA</span>
            </div>
            <div class="sc-kpi-cell" :class="{ 'is-tone-warn': summary.findingCount > 0 }">
                <span class="sc-kpi-label">Total Poin Temuan</span>
                <strong class="sc-kpi-value" :class="{ 'is-warn': summary.findingCount > 0 }">
                    <AnimatedNumber :value="summary.findingCount" />
                </strong>
                <span class="sc-kpi-sub">
                    {{ summary.caseWithFindings > 0 ? `Dari ${summary.caseWithFindings} perkara bermasalah` : 'Semua sidang telah lengkap' }}
                </span>
            </div>
        </div>

        <div
            v-if="snapshot?.hasSnapshot && summary.activeHearingCount > 0 && summary.findingCount === 0"
            class="sc-p3-clear-banner"
        >
            <span>Seluruh <strong>{{ summary.activeHearingCount }}</strong> sidang selesai pada {{ formatIsoDay(selectedDate) }} telah lengkap di SIPP.</span>
            <span class="sc-p3-stamp is-clear is-sm">TUNTAS · 0 TEMUAN</span>
        </div>

        <div v-if="snapshot?.error" class="sc-alert is-danger sc-alert-split" role="alert">
            <div class="sc-alert-copy">
                <span>Koneksi ke server SIPP sedang tidak terjangkau — menampilkan data terakhir.</span>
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
                <span class="ns-shimmer sc-skel-cell" style="width: 76%"></span>
                <span class="ns-shimmer sc-skel-cell" style="width: 90%"></span>
                <span class="ns-shimmer sc-skel-cell" style="width: 68%"></span>
                <span class="ns-shimmer sc-skel-cell" style="width: 72%"></span>
            </div>
        </div>

        <div v-else-if="!snapshot?.hasSnapshot" class="sc-empty">
            <p class="sc-empty-title">Belum ada jadwal sidang untuk {{ formatIsoDay(selectedDate) }}.</p>
            <p v-if="prevWorkdayFindings > 0 || auditCasesCount > 0" class="sc-empty-sub">
                Temuan yang perlu ditindaklanjuti tersedia pada hari kerja sebelumnya atau Audit EIS &amp; BHT.
            </p>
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
        </div>

        <div v-else-if="filteredHearings.length === 0" class="sc-empty">
            <p class="sc-empty-title">Tidak ada jadwal sidang yang cocok pada {{ formatIsoDay(selectedDate) }}.</p>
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
                            </div>
                            <div class="sc-meta-line">
                                Sidang ke-{{ row.urutan || '?' }}
                                <template v-if="row.jam_sidang_short"> · <strong class="sc-time-mono">{{ row.jam_sidang_short }} <span class="sc-unit-soft">WIB</span></strong></template>
                            </div>
                            <div v-if="row.ruangan" class="sc-room-line">
                                {{ formatRoomName(row.ruangan) }}
                            </div>
                        </td>
                        <td data-label="Agenda & Dokumen">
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
                                    <span v-else class="sc-doc-empty">Belum ada</span>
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
                                v-if="row.visibilityInfo?.actual === 'open' || row.visibilityInfo?.actual === 'closed' || row.pihak_dipublikasikan === 'T' || row.has_active_mediation || row.ditunda === 'Y' || row.next_hearing_date"
                                class="sc-doc-tags-row"
                            >
                                <span
                                    v-if="row.visibilityInfo?.actual === 'open' || row.visibilityInfo?.actual === 'closed'"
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
                                v-if="row.completed?.length || row.agendaAnalysis?.expectedRequirements?.length"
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
                                    <span class="sc-staff-name" :title="formatPersonName(p.name)">{{ formatPersonName(p.name) }}</span>
                                </div>
                                <div v-for="j in row.staffSummary?.jurusita || []" :key="`js-${j.name}`" class="sc-staff-row">
                                    <span class="sc-role-pill is-js" title="Jurusita">JS</span>
                                    <span class="sc-staff-name" :title="formatPersonName(j.name)">{{ formatPersonName(j.name) }}</span>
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
    </div>
</template>
