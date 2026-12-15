<script setup>
import { computed, ref } from 'vue'
import Icon from '../Icon.vue'
import AnimatedNumber from './AnimatedNumber.vue'
import { useCopyText } from '../../composables/useCopyText'
import { docTagClass, formatFindingForTag, formatIsoDay, formatPersonName, shortenFindingMessage } from '../../lib/sicepuFormat'

const props = defineProps({
    audit: { type: Object, default: null },
    auditSummary: { type: Object, required: true },
    auditCategories: { type: Array, default: () => [] },
    loading: { type: Boolean, default: false },
    checking: { type: Boolean, default: false }
})

const emit = defineEmits(['check-now', 'open-preview', 'open-case', 'edit-contact'])

const auditViewMode = ref('byCase')
const auditCategoryFilter = ref('all')
const auditSeverityFilter = ref('all')
const auditActionFilter = ref('all')
const auditSearch = ref('')
const mobileAuditFiltersOpen = ref(false)
const expandedDoneCases = ref(new Set())
const bhtScrolled = ref(false)
const auditScrolled = ref(false)
const { copiedKey, copyText } = useCopyText()

const auditSecondaryFilterCount = computed(() =>
    (auditSeverityFilter.value !== 'all' ? 1 : 0)
)

function onBhtScroll(e) {
    bhtScrolled.value = (e.target?.scrollTop || 0) > 4
}

function onAuditScroll(e) {
    auditScrolled.value = (e.target?.scrollTop || 0) > 4
}

const auditCategoryMap = computed(() =>
    Object.fromEntries((props.auditCategories || []).map(c => [c.id, c]))
)

function matchesAuditNeedle(entry, needle) {
    if (!needle) return true
    const staffNames = [
        ...(entry.staffSummary?.panitera || []),
        ...(entry.staffSummary?.jurusita || []),
        ...(entry.staffSummary?.hakim || [])
    ].map(s => s.name.toLowerCase()).join(' ')
    const findingsText = (entry.findings || []).map(f => `${f.ruleLabel} ${f.detail}`).join(' ').toLowerCase()
    return (
        String(entry.nomor_perkara || '').toLowerCase().includes(needle) ||
        staffNames.includes(needle) ||
        findingsText.includes(needle) ||
        String(entry.detail || '').toLowerCase().includes(needle)
    )
}

const filteredAuditCases = computed(() => {
    const cases = props.audit?.byCase || []
    const needle = auditSearch.value.trim().toLowerCase()
    return cases
        .map(c => {
            const matchingFindings = (c.findings || []).filter(f => {
                if (auditCategoryFilter.value !== 'all' && f.categoryId !== auditCategoryFilter.value) return false
                if (auditSeverityFilter.value !== 'all' && f.severity !== auditSeverityFilter.value) return false
                if (auditActionFilter.value === 'actionable' && f.actionable === false) return false
                if (auditActionFilter.value === 'retrospective' && f.actionable !== false) return false
                return true
            })
            if (matchingFindings.length === 0) return null
            const entry = {
                ...c,
                findings: matchingFindings,
                highestSeverity: matchingFindings.some(f => f.severity === 'critical') ? 'critical' : 'warning'
            }
            return matchesAuditNeedle(entry, needle) ? entry : null
        })
        .filter(Boolean)
})

const filteredAuditRules = computed(() => {
    const groups = props.audit?.byRule || []
    const needle = auditSearch.value.trim().toLowerCase()
    return groups
        .map(g => {
            if (auditCategoryFilter.value !== 'all' && g.categoryId !== auditCategoryFilter.value) return null
            const matchingItems = (g.items || []).filter(item => {
                if (auditSeverityFilter.value !== 'all' && item.severity !== auditSeverityFilter.value) return false
                if (auditActionFilter.value === 'actionable' && item.actionable === false) return false
                if (auditActionFilter.value === 'retrospective' && item.actionable !== false) return false
                return matchesAuditNeedle(item, needle)
            })
            if (matchingItems.length === 0) return null
            return {
                ...g,
                items: matchingItems,
                count: matchingItems.length,
                criticalCount: matchingItems.filter(i => i.severity === 'critical').length
            }
        })
        .filter(Boolean)
})

function toggleCaseDone(key) {
    const next = new Set(expandedDoneCases.value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    expandedDoneCases.value = next
}

const hasActiveAuditFilters = computed(() =>
    auditCategoryFilter.value !== 'all' ||
    auditSeverityFilter.value !== 'all' ||
    auditActionFilter.value !== 'all' ||
    auditSearch.value.trim() !== ''
)

function resetAuditFilters() {
    auditCategoryFilter.value = 'all'
    auditSeverityFilter.value = 'all'
    auditActionFilter.value = 'all'
    auditSearch.value = ''
}

const auditTableAnimKey = computed(
    () => `${auditCategoryFilter.value}-${auditActionFilter.value}-${auditSeverityFilter.value}`
)

/**
 * Gabungkan temuan per aturan pada 1 perkara (sama seperti tabel Status & Temuan EIS harian)
 * agar badge aturan tidak bertumpuk ganda; rincian asli tetap tersimpan di tooltip.
 */
function groupCaseFindings(findings = []) {
    const groups = []
    const byKey = new Map()
    for (const f of findings) {
        const ruleLabel = f.ruleLabel || f.ruleId || 'Temuan'
        const displayText = formatFindingForTag(f.detail, ruleLabel)
        const groupKey = String(ruleLabel).toLowerCase()
        const existing = byKey.get(groupKey)
        if (!existing) {
            const item = {
                id: f.id || groupKey,
                ruleId: f.ruleId,
                ruleLabel,
                severity: f.severity === 'warning' ? 'warning' : 'critical',
                docExt: f.docExt || null,
                docName: f.docName || null,
                details: displayText ? [displayText] : [],
                detailCounts: new Map(displayText ? [[displayText, 1]] : []),
                dueLabels: f.dueLabel ? [f.dueLabel] : [],
                hasRetro: f.actionable === false,
                allDetails: f.detail ? [f.detail] : []
            }
            byKey.set(groupKey, item)
            groups.push(item)
        } else {
            if (f.severity !== 'warning') existing.severity = 'critical'
            if (!existing.docExt && f.docExt) {
                existing.docExt = f.docExt
                existing.docName = f.docName || null
            }
            if (displayText) {
                if (!existing.details.includes(displayText)) existing.details.push(displayText)
                existing.detailCounts.set(displayText, (existing.detailCounts.get(displayText) || 0) + 1)
            }
            if (f.dueLabel && !existing.dueLabels.includes(f.dueLabel)) {
                existing.dueLabels.push(f.dueLabel)
            }
            if (f.actionable === false) existing.hasRetro = true
            if (f.detail && !existing.allDetails.includes(f.detail)) {
                existing.allDetails.push(f.detail)
            }
        }
    }
    return groups.map(g => {
        let summaryText = g.details.join(' · ')
        if (g.details.length === 2 && g.details[0] === 'Amar belum diinput' && g.details[1] === 'E-Doc belum diunggah') {
            summaryText = 'Amar & E-Doc belum diunggah'
        } else if (g.details.length === 2 && g.details[0] === 'Tanggal belum diinput' && g.details[1] === 'E-Doc belum diunggah') {
            summaryText = 'Tanggal & E-Doc belum diunggah'
        }
        let maxRepeat = 1
        for (const count of g.detailCounts.values()) {
            if (count > maxRepeat) maxRepeat = count
        }
        return {
            ...g,
            summaryText,
            repeatCount: maxRepeat
        }
    })
}
</script>

<template>
    <div class="sc-panel">
        <!-- 6-Tile Category Strip (hover shows description) -->
        <div class="sc-cat-grid">
            <button
                v-for="cat in auditCategories"
                :key="cat.id"
                type="button"
                class="sc-cat-card"
                :class="{
                    'is-active': auditCategoryFilter === cat.id,
                    'is-empty-cat': (auditSummary.byCategory?.[cat.id]?.cases || 0) === 0,
                    'is-cat-critical': (auditSummary.byCategory?.[cat.id]?.critical || 0) > 0,
                    'is-cat-active-count': (auditSummary.byCategory?.[cat.id]?.cases || 0) > 0 && !(auditSummary.byCategory?.[cat.id]?.critical > 0)
                }"
                :title="cat.description"
                @click="auditCategoryFilter = auditCategoryFilter === cat.id ? 'all' : cat.id"
            >
                <div class="sc-cat-head">
                    <span class="sc-cat-title">{{ cat.shortLabel }}</span>
                    <span v-if="(auditSummary.byCategory?.[cat.id]?.critical || 0) > 0" class="sc-badge is-danger">
                        {{ auditSummary.byCategory[cat.id].critical }} kritis
                    </span>
                </div>
                <div class="sc-cat-num">
                    <strong><AnimatedNumber :value="auditSummary.byCategory?.[cat.id]?.cases || 0" /></strong>
                    <span>perkara ({{ auditSummary.byCategory?.[cat.id]?.findings || 0 }})</span>
                </div>
            </button>
        </div>

        <!-- Priority Detention Strip -->
        <div v-if="audit?.detentionReminders?.length" class="sc-bht-strip is-danger-strip">
            <div class="sc-bht-strip-main">
                <span class="sc-badge is-danger">Penahanan Kritis ({{ audit.detentionReminders.length }})</span>
                <span
                    v-for="det in audit.detentionReminders"
                    :key="`det-strip-${det.perkara_id ?? det.nomor_perkara}`"
                    class="sc-bht-pill is-danger-pill"
                    :title="det.detail"
                >
                    <button
                        v-if="det.local_case_id"
                        type="button"
                        class="sc-link-btn"
                        @click="emit('open-case', det.local_case_id)"
                    >
                        {{ det.nomor_perkara }}
                    </button>
                    <strong v-else>{{ det.nomor_perkara }}</strong>
                    <span>· {{ det.dueLabel }}</span>
                </span>
            </div>
            <button
                type="button"
                class="sc-btn sc-btn-sm sc-btn-ghost"
                :disabled="loading"
                @click="emit('open-preview', 'bht_morning')"
            >
                <Icon name="bell" :size="13" />
                <span>Pratinjau WA</span>
            </button>
        </div>

        <!-- Adaptive BHT Card: slim 1-line strip when 0 due today, full table when due/overdue -->
        <div
            v-if="!(audit?.bhtReminders?.length) && audit?.bhtUpcoming?.length"
            class="sc-bht-strip"
        >
            <div class="sc-bht-strip-main">
                <span class="sc-badge is-success">BHT Hari Ini: Aman</span>
                <span class="sc-meta-line">Belum Waktunya BHT:</span>
                <span
                    v-for="up in audit.bhtUpcoming"
                    :key="`bht-strip-${up.perkara_id ?? up.nomor_perkara}`"
                    class="sc-bht-pill"
                    :title="up.waitingReason || `${up.ruleLabel} · Putus ${up.tanggal_putusan}`"
                >
                    <button
                        v-if="up.local_case_id"
                        type="button"
                        class="sc-link-btn"
                        @click="emit('open-case', up.local_case_id)"
                    >
                        {{ up.nomor_perkara }}
                    </button>
                    <strong v-else>{{ up.nomor_perkara }}</strong>
                    <span>· {{ formatIsoDay(up.bhtDueDate) }} ({{ up.daysUntilBht }}h lagi)</span>
                </span>
            </div>
            <button
                type="button"
                class="sc-btn sc-btn-sm sc-btn-ghost"
                :disabled="loading"
                @click="emit('open-preview', 'bht_morning')"
            >
                <Icon name="bell" :size="13" />
                <span>Pratinjau WA BHT</span>
            </button>
        </div>

        <section v-else-if="audit?.bhtReminders?.length" class="sc-card">
            <div class="sc-rule-group-head">
                <div>
                    <h3 class="sc-card-title">Pengingat BHT &amp; Pasca-Minutasi (08:00 &amp; 15:00 WIB)</h3>
                    <div class="sc-meta-line">
                        Jatuh tempo BHT serta kelengkapan upload Putusan, Anonimisasi, &amp; Arsip pasca-BHT.
                    </div>
                </div>
                <button
                    type="button"
                    class="sc-btn sc-btn-sm sc-btn-ghost"
                    :disabled="loading"
                    @click="emit('open-preview', 'bht_morning')"
                >
                    <Icon name="bell" :size="13" />
                    <span>Pratinjau WA BHT</span>
                </button>
            </div>

            <div
                class="sc-table-wrap"
                :class="{ 'is-scrolled': bhtScrolled }"
                @scroll.passive="onBhtScroll"
            >
                <table class="sc-table">
                    <colgroup>
                        <col class="sc-bht-col-case" />
                        <col class="sc-bht-col-status" />
                        <col class="sc-bht-col-tasks" />
                        <col class="sc-bht-col-staff" />
                    </colgroup>
                    <thead>
                        <tr>
                            <th>Perkara</th>
                            <th>Status <abbr title="Berkekuatan Hukum Tetap">BHT</abbr></th>
                            <th>Kewajiban Upload / Arsip</th>
                            <th>Petugas</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="(item, rowIdx) in audit.bhtReminders"
                            :key="`bht-rem-${item.perkara_id ?? item.nomor_perkara}`"
                            class="sc-p3-row"
                            :class="item.stage === 'bht_overdue' ? 'is-rail-danger' : 'is-rail-warn'"
                            :style="{ '--row-idx': Math.min(rowIdx, 7) }"
                        >
                            <td data-label="Perkara">
                                <div class="sc-case-head">
                                    <button
                                        v-if="item.local_case_id"
                                        type="button"
                                        class="sc-link-btn"
                                        @click="emit('open-case', item.local_case_id)"
                                    >
                                        {{ item.nomor_perkara }}
                                    </button>
                                    <span v-else class="sc-mono">{{ item.nomor_perkara }}</span>
                                    <button
                                        v-if="item.nomor_perkara"
                                        type="button"
                                        class="sc-copy-btn"
                                        :class="{ 'is-copied': copiedKey === `bht-${item.perkara_id ?? item.nomor_perkara}` }"
                                        :title="`Salin ${item.nomor_perkara}`"
                                        :aria-label="`Salin nomor perkara ${item.nomor_perkara}`"
                                        @click.stop="copyText(item.nomor_perkara, `bht-${item.perkara_id ?? item.nomor_perkara}`)"
                                    >
                                        <Icon :name="copiedKey === `bht-${item.perkara_id ?? item.nomor_perkara}` ? 'check' : 'copy'" :size="12" />
                                    </button>
                                </div>
                                <div class="sc-meta-line">Putus {{ item.tanggal_putusan }}</div>
                            </td>
                            <td data-label="Status BHT">
                                <span class="sc-badge" :class="item.stage === 'bht_overdue' ? 'is-danger' : 'is-warn-badge'">
                                    {{
                                        item.stage === 'bht_due_today'
                                            ? 'BHT Hari Ini'
                                            : item.stage === 'bht_overdue'
                                                ? `Lewat BHT ${Math.abs(item.daysUntilBht || 0)}h`
                                                : 'Pasca-BHT'
                                    }}
                                </span>
                                <div class="sc-meta-line">{{ item.ruleLabel }} · Batas {{ item.bhtDueDate }}</div>
                            </td>
                            <td data-label="Kewajiban Upload / Arsip">
                                <div class="sc-staff-col">
                                    <div v-for="(task, idx) in item.tasks" :key="idx" class="sc-meta-line">
                                        • {{ task }}
                                    </div>
                                </div>
                            </td>
                            <td data-label="Petugas">
                                <div class="sc-staff-col">
                                    <div v-for="p in item.staffSummary?.panitera || []" :key="`bht-pp-${p.name}`" class="sc-staff-row">
                                        <span class="sc-role-pill is-pp" title="Panitera Pengganti">PP</span>
                                        <span class="sc-staff-name" :title="formatPersonName(p.name)">{{ formatPersonName(p.name) }}</span>
                                    </div>
                                    <div v-for="j in item.staffSummary?.jurusita || []" :key="`bht-js-${j.name}`" class="sc-staff-row">
                                        <span class="sc-role-pill is-js" title="Jurusita">JS</span>
                                        <span class="sc-staff-name" :title="formatPersonName(j.name)">{{ formatPersonName(j.name) }}</span>
                                    </div>
                                    <div
                                        v-if="!(item.staffSummary?.panitera?.length) && !(item.staffSummary?.jurusita?.length)"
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

            <div v-if="audit?.bhtUpcoming?.length" class="sc-bht-upcoming">
                <span class="sc-done-title">Belum Waktunya <abbr title="Berkekuatan Hukum Tetap">BHT</abbr> ({{ audit.bhtUpcoming.length }} perkara):</span>
                <div class="sc-done-list">
                    <span
                        v-for="up in audit.bhtUpcoming"
                        :key="`bht-up-${up.perkara_id ?? up.nomor_perkara}`"
                        class="sc-bht-pill"
                        :title="up.waitingReason || `${up.ruleLabel} · Putus ${up.tanggal_putusan}`"
                    >
                        <span class="sc-info-pill">Belum Waktunya BHT</span>
                        <button
                            v-if="up.local_case_id"
                            type="button"
                            class="sc-link-btn"
                            @click="emit('open-case', up.local_case_id)"
                        >
                            {{ up.nomor_perkara }}
                        </button>
                        <strong v-else>{{ up.nomor_perkara }}</strong>
                        · {{ up.tanggal_minutasi ? 'Minutasi ✓' : 'Belum minutasi' }}
                        · BHT {{ formatIsoDay(up.bhtDueDate) }} ({{ up.daysUntilBht }}h lagi)
                    </span>
                </div>
            </div>
        </section>

        <!-- Minutasi H-2 / H-1 / Lewat Strip -->
        <div v-if="audit?.minutasiReminders?.length" class="sc-bht-strip">
            <div class="sc-bht-strip-main">
                <span class="sc-badge is-warn">Minutasi Tenggat ({{ audit.minutasiReminders.length }})</span>
                <span
                    v-for="min in audit.minutasiReminders"
                    :key="`min-strip-${min.perkara_id ?? min.nomor_perkara}`"
                    class="sc-bht-pill"
                    :title="min.detail"
                >
                    <button
                        v-if="min.local_case_id"
                        type="button"
                        class="sc-link-btn"
                        @click="emit('open-case', min.local_case_id)"
                    >
                        {{ min.nomor_perkara }}
                    </button>
                    <strong v-else>{{ min.nomor_perkara }}</strong>
                    <span>· {{ min.dueLabel }}</span>
                </span>
            </div>
        </div>

        <!-- Inzage Banding Card (7 Workdays SLA) -->
        <section v-if="audit?.inzageReminders?.length" class="sc-card">
            <div class="sc-rule-group-head">
                <div>
                    <h3 class="sc-card-title">Pengingat Inzage Banding (Batas 7 Hari Kerja · 08:00, 15:00 &amp; 16:00 WIB)</h3>
                    <div class="sc-meta-line">
                        Perkara permohonan banding yang tanggal pemberitahuan inzage di SIPP masih kosong.
                    </div>
                </div>
                <button
                    type="button"
                    class="sc-btn sc-btn-sm sc-btn-ghost"
                    :disabled="loading"
                    @click="emit('open-preview', 'bht_morning')"
                >
                    <Icon name="bell" :size="13" />
                    <span>Pratinjau WA Inzage</span>
                </button>
            </div>

            <div class="sc-table-wrap">
                <table class="sc-table">
                    <colgroup>
                        <col class="sc-bht-col-case" />
                        <col class="sc-bht-col-status" />
                        <col class="sc-bht-col-tasks" />
                        <col class="sc-bht-col-staff" />
                    </colgroup>
                    <thead>
                        <tr>
                            <th>Perkara &amp; Banding</th>
                            <th>Status Inzage</th>
                            <th>Tindak Lanjut</th>
                            <th>Petugas</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="(item, rowIdx) in audit.inzageReminders"
                            :key="`inzage-${item.perkara_id ?? item.nomor_perkara}`"
                            class="sc-p3-row"
                            :class="item.severity === 'critical' ? 'is-rail-danger' : 'is-rail-warn'"
                            :style="{ '--row-idx': Math.min(rowIdx, 7) }"
                        >
                            <td data-label="Perkara">
                                <div class="sc-case-head">
                                    <button
                                        v-if="item.local_case_id"
                                        type="button"
                                        class="sc-link-btn"
                                        @click="emit('open-case', item.local_case_id)"
                                    >
                                        {{ item.nomor_perkara }}
                                    </button>
                                    <span v-else class="sc-mono">{{ item.nomor_perkara }}</span>
                                    <button
                                        v-if="item.nomor_perkara"
                                        type="button"
                                        class="sc-copy-btn"
                                        :class="{ 'is-copied': copiedKey === `inz-${item.perkara_id ?? item.nomor_perkara}` }"
                                        :title="`Salin ${item.nomor_perkara}`"
                                        :aria-label="`Salin nomor perkara ${item.nomor_perkara}`"
                                        @click.stop="copyText(item.nomor_perkara, `inz-${item.perkara_id ?? item.nomor_perkara}`)"
                                    >
                                        <Icon :name="copiedKey === `inz-${item.perkara_id ?? item.nomor_perkara}` ? 'check' : 'copy'" :size="12" />
                                    </button>
                                </div>
                                <div class="sc-meta-line">Banding {{ formatIsoDay(item.permohonan_banding) }}</div>
                            </td>
                            <td data-label="Status Inzage">
                                <span class="sc-badge" :class="item.severity === 'critical' ? 'is-danger' : 'is-warn-badge'">
                                    {{
                                        item.stage === 'inzage_overdue'
                                            ? `Lewat Inzage (${item.workdaysElapsed}/7hk)`
                                            : `Hari ke-${item.workdaysElapsed}/7 hk`
                                    }}
                                </span>
                            </td>
                            <td data-label="Tindak Lanjut">
                                <div class="sc-staff-col">
                                    <div v-for="(task, idx) in item.tasks" :key="idx" class="sc-meta-line">
                                        • {{ task }}
                                    </div>
                                </div>
                            </td>
                            <td data-label="Petugas">
                                <div class="sc-staff-col">
                                    <div v-for="p in item.staffSummary?.panitera || []" :key="`inz-pp-${p.name}`" class="sc-staff-row">
                                        <span class="sc-role-pill is-pp" title="Panitera Pengganti">PP</span>
                                        <span class="sc-staff-name" :title="formatPersonName(p.name)">{{ formatPersonName(p.name) }}</span>
                                    </div>
                                    <div v-for="j in item.staffSummary?.jurusita || []" :key="`inz-js-${j.name}`" class="sc-staff-row">
                                        <span class="sc-role-pill is-js" title="Jurusita">JS</span>
                                        <span class="sc-staff-name" :title="formatPersonName(j.name)">{{ formatPersonName(j.name) }}</span>
                                    </div>
                                    <div
                                        v-if="!(item.staffSummary?.panitera?.length) && !(item.staffSummary?.jurusita?.length)"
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
        </section>

        <!-- Audit Toolbar: View toggle, Quick Type Pills, Filters -->
        <div class="sc-toolbar sc-audit-toolbar" :class="{ 'is-mobile-filters-collapsed': !mobileAuditFiltersOpen }">
            <div class="sc-date-pills sc-audit-pills">
                <div class="sc-seg-group" role="group" aria-label="Mode tampilan temuan">
                    <button
                        type="button"
                        class="sc-seg-btn"
                        :class="{ 'is-active': auditViewMode === 'byCase' }"
                        @click="auditViewMode = 'byCase'"
                    >
                        Perkara ({{ filteredAuditCases.length }})
                    </button>
                    <button
                        type="button"
                        class="sc-seg-btn"
                        :class="{ 'is-active': auditViewMode === 'byRule' }"
                        @click="auditViewMode = 'byRule'"
                    >
                        Indikator ({{ filteredAuditRules.length }})
                    </button>
                </div>

                <button
                    type="button"
                    class="sc-pill"
                    :class="{ 'is-active': auditActionFilter === 'all' }"
                    @click="auditActionFilter = 'all'"
                >
                    Semua ({{ auditSummary.totalFindings ?? 0 }})
                </button>
                <button
                    type="button"
                    class="sc-pill"
                    :class="{ 'is-active': auditActionFilter === 'actionable' }"
                    @click="auditActionFilter = 'actionable'"
                >
                    Tindakan ({{ auditSummary.actionableFindings ?? 0 }})
                </button>
                <button
                    type="button"
                    class="sc-pill"
                    :class="{ 'is-active': auditActionFilter === 'retrospective' }"
                    @click="auditActionFilter = 'retrospective'"
                >
                    1×24j ({{ auditSummary.retrospectiveFindings ?? 0 }})
                </button>
                <button
                    v-if="hasActiveAuditFilters"
                    type="button"
                    class="sc-btn sc-btn-sm sc-btn-ghost"
                    @click="resetAuditFilters"
                >
                    Reset
                </button>
            </div>
            <div class="sc-filters">
                <div class="sc-search-filter-row">
                    <div class="sc-search-wrap">
                        <input
                            v-model="auditSearch"
                            type="search"
                            class="sc-input sc-search"
                            placeholder="Cari perkara / PP…"
                            @keydown.escape="auditSearch = ''"
                        />
                        <button
                            v-if="auditSearch"
                            type="button"
                            class="sc-search-clear"
                            aria-label="Hapus pencarian"
                            title="Hapus pencarian"
                            @click="auditSearch = ''"
                        >×</button>
                    </div>
                    <button
                        type="button"
                        class="sc-mobile-filter-btn"
                        :class="{ 'is-open': mobileAuditFiltersOpen || auditSecondaryFilterCount > 0 }"
                        :aria-expanded="mobileAuditFiltersOpen"
                        @click="mobileAuditFiltersOpen = !mobileAuditFiltersOpen"
                    >
                        <Icon name="filter" :size="14" />
                        <span>Filter</span>
                        <span v-if="auditSecondaryFilterCount > 0" class="sc-mobile-filter-badge">{{ auditSecondaryFilterCount }}</span>
                    </button>
                </div>
                <div class="sc-filter-collapse">
                    <div class="sc-filter-collapse-inner">
                        <select v-model="auditSeverityFilter" class="sc-input sc-filter-select" aria-label="Filter urgensi">
                            <option value="all">Semua Urgensi</option>
                            <option value="critical">Kritis</option>
                            <option value="warning">Peringatan</option>
                        </select>
                    </div>
                </div>
            </div>
        </div>

        <Transition name="sc-p3-wipe" mode="out-in">
        <div v-if="loading && !audit?.hasSnapshot" key="loading" class="sc-skeleton-wrap" aria-label="Memuat audit EIS">
            <div v-for="i in 4" :key="i" class="sc-skeleton-row">
                <span class="ns-shimmer sc-skel-cell" style="width: 72%"></span>
                <span class="ns-shimmer sc-skel-cell" style="width: 92%"></span>
                <span class="ns-shimmer sc-skel-cell" style="width: 65%"></span>
                <span class="ns-shimmer sc-skel-cell" style="width: 70%"></span>
            </div>
        </div>

        <div v-else-if="!audit?.hasSnapshot" key="empty-snap" class="sc-empty">
            <p>Belum ada snapshot Audit Keseluruhan EIS.</p>
            <button type="button" class="sc-btn sc-btn-primary" :disabled="checking" @click="emit('check-now', false)">
                Sinkron &amp; Cek SIPP Sekarang
            </button>
        </div>

        <div v-else-if="auditViewMode === 'byCase' && filteredAuditCases.length === 0" key="empty-case" class="sc-empty">
            <p>Tidak ada temuan EIS yang cocok dengan filter saat ini.</p>
            <div v-if="hasActiveAuditFilters" class="sc-empty-actions">
                <button type="button" class="sc-btn sc-btn-ghost" @click="resetAuditFilters">
                    Reset filter
                </button>
            </div>
        </div>

        <div
            v-else-if="auditViewMode === 'byCase'"
            key="byCase"
            class="sc-table-wrap sc-audit-table"
            :class="{ 'is-scrolled': auditScrolled }"
            @scroll.passive="onAuditScroll"
        >
            <table class="sc-table">
                <colgroup>
                    <col class="sc-audit-col-case" />
                    <col class="sc-audit-col-findings" />
                    <col class="sc-audit-col-staff" />
                </colgroup>
                <thead>
                    <tr>
                        <th>Perkara &amp; Dokumen</th>
                        <th>Temuan EIS</th>
                        <th>Petugas</th>
                    </tr>
                </thead>
                <tbody :key="auditTableAnimKey">
                    <tr
                        v-for="(entry, rowIdx) in filteredAuditCases"
                        :key="entry.key"
                        class="sc-p3-row"
                        :class="entry.highestSeverity === 'critical' ? 'is-rail-danger' : 'is-rail-warn'"
                        :style="{ '--row-idx': Math.min(rowIdx, 7) }"
                    >
                        <td data-label="Perkara & Dokumen">
                            <div class="sc-case-head">
                                <button
                                    v-if="entry.local_case_id"
                                    type="button"
                                    class="sc-link-btn"
                                    @click="emit('open-case', entry.local_case_id)"
                                >
                                    {{ entry.nomor_perkara }}
                                </button>
                                <span v-else class="sc-mono">{{ entry.nomor_perkara }}</span>
                                <button
                                    v-if="entry.nomor_perkara"
                                    type="button"
                                    class="sc-copy-btn"
                                    :class="{ 'is-copied': copiedKey === `audit-${entry.key}` }"
                                    :title="`Salin ${entry.nomor_perkara}`"
                                    :aria-label="`Salin nomor perkara ${entry.nomor_perkara}`"
                                    @click.stop="copyText(entry.nomor_perkara, `audit-${entry.key}`)"
                                >
                                    <Icon :name="copiedKey === `audit-${entry.key}` ? 'check' : 'copy'" :size="12" />
                                </button>
                            </div>
                            <div class="sc-meta-line sc-mt">
                                <span
                                    v-if="entry.highestSeverity === 'critical'"
                                    class="sc-p3-stamp is-critical is-sm"
                                >
                                    KRITIS · {{ entry.findings.length }} POIN
                                </span>
                                <span v-else class="sc-badge is-warn-badge">
                                    PERINGATAN · {{ entry.findings.length }} poin
                                </span>
                            </div>
                            <div v-if="entry.docs?.length" class="sc-doc-bar sc-mt">
                                <span
                                    v-for="doc in entry.docs"
                                    :key="`${doc.label}-${doc.name}`"
                                    class="sc-doc-chip"
                                    :title="`${doc.label} (${doc.ext.toUpperCase()}) · ${doc.name}`"
                                >
                                    {{ doc.label }}:
                                    <span class="sc-doc-tag" :class="docTagClass(doc.ext)">{{ doc.ext.toUpperCase() }}</span>
                                </span>
                            </div>
                        </td>
                        <td data-label="Temuan EIS">
                            <div class="sc-findings-list">
                                <div
                                    v-for="f in groupCaseFindings(entry.findings)"
                                    :key="f.id"
                                    class="sc-finding-item"
                                    :title="f.allDetails.join('\n')"
                                >
                                    <span class="sc-rule-tag" :class="f.severity === 'warning' ? 'is-warn' : ''">
                                        {{ f.ruleLabel }}
                                    </span>
                                    <div class="sc-finding-body">
                                        <span
                                            v-if="f.docExt"
                                            class="sc-doc-tag"
                                            :class="docTagClass(f.docExt)"
                                            :title="f.docName ? `${f.docExt.toUpperCase()} · ${f.docName}` : f.docExt.toUpperCase()"
                                        >
                                            {{ f.docExt.toUpperCase() }}
                                        </span>
                                        <span>{{ f.summaryText }}</span>
                                        <span v-if="f.repeatCount > 1" class="sc-repeat-pill">×{{ f.repeatCount }} sidang</span>
                                        <span v-if="f.hasRetro" class="sc-retro-pill">1×24 Jam</span>
                                        <span v-for="due in f.dueLabels" :key="due" class="sc-due-pill">{{ due }}</span>
                                    </div>
                                </div>
                            </div>

                            <button
                                v-if="entry.completed?.length"
                                type="button"
                                class="sc-detail-toggle"
                                @click="toggleCaseDone(entry.key)"
                            >
                                <span>✓ {{ entry.completed.length }} sudah dilakukan</span>
                                <span>{{ expandedDoneCases.has(entry.key) ? '▴' : '▾' }}</span>
                            </button>
                            <Transition name="sc-p3-drawer">
                                <div v-if="expandedDoneCases.has(entry.key) && entry.completed?.length" class="sc-detail-drawer">
                                    <div class="sc-done-list">
                                        <span v-for="done in entry.completed" :key="done.key" class="sc-done-pill">
                                            ✓ {{ done.label }}
                                        </span>
                                    </div>
                                </div>
                            </Transition>
                        </td>
                        <td data-label="Petugas">
                            <div class="sc-staff-col">
                                <div v-for="p in entry.staffSummary?.panitera || []" :key="`pp-${p.name}`" class="sc-staff-row">
                                    <span class="sc-role-pill is-pp" title="Panitera Pengganti">PP</span>
                                    <span class="sc-staff-name" :title="formatPersonName(p.name)">{{ formatPersonName(p.name) }}</span>
                                </div>
                                <div v-for="j in entry.staffSummary?.jurusita || []" :key="`js-${j.name}`" class="sc-staff-row">
                                    <span class="sc-role-pill is-js" title="Jurusita">JS</span>
                                    <span class="sc-staff-name" :title="formatPersonName(j.name)">{{ formatPersonName(j.name) }}</span>
                                </div>
                                <div
                                    v-if="!(entry.staffSummary?.panitera?.length) && !(entry.staffSummary?.jurusita?.length)"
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

        <div v-else-if="filteredAuditRules.length === 0" key="empty-rule" class="sc-empty">
            <p>Tidak ada indikator EIS yang bermasalah untuk filter saat ini.</p>
            <div v-if="hasActiveAuditFilters" class="sc-empty-actions">
                <button type="button" class="sc-btn sc-btn-ghost" @click="resetAuditFilters">
                    Reset filter
                </button>
            </div>
        </div>

        <div v-else key="byRule" class="sc-rule-groups">
            <section v-for="group in filteredAuditRules" :key="group.ruleId" class="sc-card">
                <div class="sc-rule-group-head">
                    <div>
                        <div class="sc-meta-line">{{ auditCategoryMap[group.categoryId]?.label || group.categoryId }}</div>
                        <h3 class="sc-card-title">{{ group.ruleLabel }}</h3>
                    </div>
                    <span class="sc-badge" :class="group.criticalCount > 0 ? 'is-danger' : 'is-muted'">
                        {{ group.count }} temuan ({{ group.criticalCount }} kritis)
                    </span>
                </div>
                <div
                class="sc-table-wrap"
                :class="{ 'is-scrolled': bhtScrolled }"
                @scroll.passive="onBhtScroll"
            >
                    <table class="sc-table">
                        <colgroup>
                            <col class="sc-rule-col-case" />
                            <col class="sc-rule-col-detail" />
                            <col class="sc-rule-col-due" />
                            <col class="sc-rule-col-staff" />
                        </colgroup>
                        <thead>
                            <tr>
                                <th>Perkara</th>
                                <th>Rincian Temuan</th>
                                <th>Batas / Status</th>
                                <th>Petugas</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="item in group.items" :key="item.id">
                                <td data-label="Perkara">
                                    <div class="sc-case-head">
                                        <button
                                            v-if="item.local_case_id"
                                            type="button"
                                            class="sc-link-btn"
                                            @click="emit('open-case', item.local_case_id)"
                                        >
                                            {{ item.nomor_perkara }}
                                        </button>
                                        <span v-else class="sc-mono">{{ item.nomor_perkara }}</span>
                                        <button
                                            v-if="item.nomor_perkara"
                                            type="button"
                                            class="sc-copy-btn"
                                            :class="{ 'is-copied': copiedKey === `rule-${item.id}` }"
                                            :title="`Salin ${item.nomor_perkara}`"
                                            :aria-label="`Salin nomor perkara ${item.nomor_perkara}`"
                                            @click.stop="copyText(item.nomor_perkara, `rule-${item.id}`)"
                                        >
                                            <Icon :name="copiedKey === `rule-${item.id}` ? 'check' : 'copy'" :size="12" />
                                        </button>
                                    </div>
                                </td>
                                <td data-label="Rincian Temuan" :title="item.detail">
                                    <span
                                        v-if="item.docExt"
                                        class="sc-doc-tag sc-mr-tag"
                                        :class="docTagClass(item.docExt)"
                                        :title="item.docName ? `${item.docExt.toUpperCase()} · ${item.docName}` : item.docExt.toUpperCase()"
                                    >
                                        {{ item.docExt.toUpperCase() }}
                                    </span>
                                    <span>{{ shortenFindingMessage(item.detail) }}</span>
                                    <span v-if="item.actionable === false" class="sc-retro-pill sc-mr-tag">1×24 Jam</span>
                                </td>
                                <td data-label="Batas / Status">
                                    <span class="sc-badge" :class="item.severity === 'critical' ? 'is-danger' : 'is-warn-badge'">
                                        {{ item.dueLabel || (item.severity === 'critical' ? 'Kritis' : 'Peringatan') }}
                                    </span>
                                </td>
                                <td data-label="Petugas">
                                    <div class="sc-staff-col">
                                        <div v-for="p in item.staffSummary?.panitera || []" :key="`rule-pp-${p.name}`" class="sc-staff-row">
                                            <span class="sc-role-pill is-pp" title="Panitera Pengganti">PP</span>
                                            <span class="sc-staff-name" :title="formatPersonName(p.name)">{{ formatPersonName(p.name) }}</span>
                                        </div>
                                        <div v-for="j in item.staffSummary?.jurusita || []" :key="`rule-js-${j.name}`" class="sc-staff-row">
                                            <span class="sc-role-pill is-js" title="Jurusita">JS</span>
                                            <span class="sc-staff-name" :title="formatPersonName(j.name)">{{ formatPersonName(j.name) }}</span>
                                        </div>
                                        <div
                                            v-if="!(item.staffSummary?.panitera?.length) && !(item.staffSummary?.jurusita?.length)"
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
            </section>
        </div>
        </Transition>
    </div>
</template>
