<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Icon from '../Icon.vue'
import AnggaranRingGauge from './AnggaranRingGauge.vue'
import { useToast } from '../../composables/useToast'
import {
    JENIS_BELANJA_META,
    OMSPAN_COLUMNS,
    buildCompareMatrixSummary,
    buildItemCopyText,
    buildLeadershipBriefBullets,
    buildOmspanPlainExplanation,
    buildSingleItemWaBrief,
    classifyPriorityCategory,
    compareExecutiveTakeaway,
    computeItemTargetStatus,
    countHiddenWrappers,
    describePriorityReason,
    distinctAkunHint,
    filterNonZeroOmspanColumns,
    formatDeltaPersen,
    formatPersen,
    formatRupiah,
    formatRupiahCompact,
    formatShareOfDipa,
    highlightMatches,
    isLeadershipPriorityItem,
    itemStatusBadge,
    realizationTone,
    simplifyHierarchyRows,
    splitRupiahPrefix
} from '../../lib/anggaranFormat'

const props = defineProps({
    open: { type: Boolean, default: false },
    detailData: { type: Object, default: null },
    loading: { type: Boolean, default: false },
    initialDipa: { type: String, default: 'all' },
    initialSearch: { type: String, default: '' },
    initialJenis: { type: String, default: 'all' },
    initialStatus: { type: String, default: 'all' },
    initialViewMode: { type: String, default: '' },
    autoFocusSearch: { type: Boolean, default: false }
})

const emit = defineEmits(['close'])
const toast = useToast()

const activeDipa = ref('all')
const search = ref('')
const jenisFilter = ref('all')
const statusFilter = ref('all') // all | priority | active | zero | over
const prioritySubFilter = ref('all') // all | over | idle | slow | nearcap
const viewMode = ref('tree') // tree | items
const compactWrappers = ref(true)
const mobileFiltersOpen = ref(false)
const showGlossary = ref(false)
const showBriefPanel = ref(false)
const briefCopied = ref(false)
const expandedRowKey = ref('')
const sortBy = ref('code')
const sortDir = ref('asc')
const collapsedKeys = ref(new Set())
const copiedKey = ref('')
const justCopiedKey = ref('')
const hoveredParentKey = ref('')
const pinnedKeys = ref(new Set())
const activeParentCrumb = ref('')
const activeParentKey = ref('')
const jumpIdx = ref(0)
const searchInputEl = ref(null)
const drawerPanelEl = ref(null)
const desktopScrollEl = ref(null)
const showZeroOmspan = ref(false)
const DRAWER_PREFS_KEY = 'ns-anggaran-drawer-prefs'

const isScrolled = ref(false)
const scrollProgress = ref(0)

// Mobile swipe-down bottom sheet gesture (#31)
const sheetDragY = ref(0)
const isDraggingSheet = ref(false)
let touchStartY = 0

const dipaTabsRef = ref(null)
const dipaMobTabsRef = ref(null)
const statusTabsRef = ref(null)
const viewTabsRef = ref(null)

const dipaGlider = ref({ x: 0, w: 0, ready: false })
const dipaMobGlider = ref({ x: 0, w: 0, ready: false })
const statusGlider = ref({ x: 0, w: 0, ready: false })
const viewGlider = ref({ x: 0, w: 0, ready: false })

let prevBodyOverflow = null
let copyTimer = null
let flashTimer = null

const period = computed(() => props.detailData?.selectedPeriod || null)
const isCompareMode = computed(() => activeDipa.value === 'compare')
const currentSection = computed(() => {
    if (!props.detailData) return null
    if (activeDipa.value === '01') return props.detailData.dipa01
    if (activeDipa.value === '03') return props.detailData.dipa03
    return props.detailData.combined
})

const compareRows = computed(() => {
    const d01 = props.detailData?.dipa01
    const d03 = props.detailData?.dipa03
    if (!d01 && !d03) return []
    const rows = JENIS_BELANJA_META.slice(0, 3).map(meta => ({
        key: meta.key,
        label: meta.label,
        d01: d01?.byJenisBelanja?.[meta.key] || { pagu: 0, realisasiSd: 0, sisa: 0, persen: 0 },
        d03: d03?.byJenisBelanja?.[meta.key] || { pagu: 0, realisasiSd: 0, sisa: 0, persen: 0 }
    })).filter(r => r.d01.pagu > 0 || r.d03.pagu > 0)
    rows.push({
        key: 'total',
        label: 'TOTAL DIPA',
        isTotal: true,
        d01: d01?.summary || { pagu: 0, realisasiSd: 0, sisa: 0, persen: 0 },
        d03: d03?.summary || { pagu: 0, realisasiSd: 0, sisa: 0, persen: 0 }
    })
    return rows
})

const compareLeaderText = computed(() => {
    const d01 = props.detailData?.dipa01?.summary
    const d03 = props.detailData?.dipa03?.summary
    const totalPagu = Number(props.detailData?.combined?.summary?.pagu || 0)
    return compareExecutiveTakeaway(d01, d03, totalPagu)
})

const drawerTargetPct = computed(() => {
    if (!period.value || period.value.isAnnualSummary) return null
    const b = Math.max(1, Math.min(12, Number(period.value.bulan) || 1))
    return Number(((b / 12) * 100).toFixed(2))
})

const priorityItemsCount = computed(() => {
    const items = currentSection.value?.items || []
    const b = period.value?.bulan || 1
    let n = 0
    for (const r of items) {
        if (isLeadershipPriorityItem(r, b)) n++
    }
    return n
})

const prioritySubCounts = computed(() => {
    const items = currentSection.value?.items || []
    const b = period.value?.bulan || 1
    const counts = { all: 0, over: 0, idle: 0, slow: 0, nearcap: 0 }
    for (const r of items) {
        const cat = classifyPriorityCategory(r, b)
        if (!cat) continue
        counts.all++
        counts[cat]++
    }
    return counts
})

const compareMatrixRows = computed(() => buildCompareMatrixSummary(props.detailData?.dipa01, props.detailData?.dipa03))

const leadershipBrief = computed(() => {
    if (!props.detailData?.selectedPeriod || !props.detailData?.combined?.summary) return null
    return buildLeadershipBriefBullets({
        selectedPeriod: props.detailData.selectedPeriod,
        combined: props.detailData.combined,
        dipa01: props.detailData.dipa01,
        dipa03: props.detailData.dipa03
    })
})

const footerTargetStatus = computed(() => {
    if (!period.value) return null
    return computeItemTargetStatus({
        persen: footerTotals.value.persen,
        sisa: footerTotals.value.sisa
    }, period.value.bulan, Boolean(period.value.isAnnualSummary))
})

const activeFilterChips = computed(() => {
    const chips = []
    if (statusFilter.value !== 'all' && statusFilter.value !== 'priority') {
        const labelMap = { active: 'Aktif Bln Ini', zero: 'Belum Cair', high: '≥90%', over: 'Lewat Pagu' }
        chips.push({ key: 'status', label: labelMap[statusFilter.value] || statusFilter.value })
    }
    if (jenisFilter.value !== 'all') {
        const found = JENIS_BELANJA_META.find(j => j.key === jenisFilter.value)
        chips.push({ key: 'jenis', label: found ? found.label : jenisFilter.value })
    }
    if (search.value.trim()) {
        chips.push({ key: 'search', label: `"${search.value.trim()}"` })
    }
    return chips
})

function removeFilterChip(key) {
    if (key === 'status') {
        statusFilter.value = 'all'
        prioritySubFilter.value = 'all'
    } else if (key === 'jenis') {
        jenisFilter.value = 'all'
    } else if (key === 'search') {
        search.value = ''
    }
}

function toggleRowExpand(row) {
    if (!row || row.level !== 'item') return
    const k = nodeKey(row)
    expandedRowKey.value = expandedRowKey.value === k ? '' : k
}

function jumpFromCompare(dipaKode, clickStatus) {
    if (!clickStatus) return
    activeDipa.value = dipaKode
    statusFilter.value = clickStatus
    prioritySubFilter.value = 'all'
    viewMode.value = 'items'
}

async function copyWaText(text, successMsg) {
    if (!text) return false
    let ok = false
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text)
            ok = true
        } catch {
            ok = false
        }
    }
    if (!ok && typeof document !== 'undefined') {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        try { ok = document.execCommand('copy') } catch { ok = false }
        document.body.removeChild(area)
    }
    if (ok) toast.success(successMsg, 2200)
    else toast.error('Gagal menyalin teks')
    return ok
}

async function copyBriefSummary() {
    if (!leadershipBrief.value) return
    const pLabel = period.value?.label || ''
    const text = [
        `*Ringkasan Rapat Anggaran PN Natuna — ${pLabel}*`,
        `• Berjalan Baik: ${leadershipBrief.value.good}`,
        `• Perlu Perhatian: ${leadershipBrief.value.watch}`,
        `• Tindak Lanjut: ${leadershipBrief.value.action}`
    ].join('\n')
    const ok = await copyWaText(text, 'Bahan rapat disalin ke clipboard')
    if (ok) {
        briefCopied.value = true
        window.setTimeout(() => { briefCopied.value = false }, 1600)
    }
}

async function copyItemBrief(row) {
    const text = buildSingleItemWaBrief(row, period.value?.label || '', period.value?.bulan || 1)
    await copyWaText(text, `Arahan WA ${row.code || 'item'} disalin`)
}

const filteredSisaTotal = computed(() => {
    const list = viewMode.value === 'items'
        ? filteredFlatItems.value
        : filteredTreeRows.value.filter(r => r.level === 'item')
    return list.reduce((sum, r) => sum + Number(r.sisa || 0), 0)
})

const jenisCounts = computed(() => {
    const items = currentSection.value?.items || []
    const map = { pegawai: 0, barang: 0, modal: 0 }
    for (const r of items) {
        if (map[r.jenisBelanja] !== undefined) map[r.jenisBelanja]++
    }
    return map
})

const isSakti = computed(() => currentSection.value?.detailLevel === 'sakti_detail' && (currentSection.value?.rows?.length || 0) > 0)
const summary = computed(() => currentSection.value?.summary || { pagu: 0, lockPagu: 0, realisasiLalu: 0, realisasiBulanIni: 0, realisasiSd: 0, sisa: 0, persen: 0 })
const insights = computed(() => currentSection.value?.insights || { totalItems: 0, activeMonthItems: 0, zeroRealizationItems: 0, overPaguItems: 0 })
const effectivePagu = computed(() => Math.max(0, Number(summary.value.pagu || 0) - Number(summary.value.lockPagu || 0)))
const effectivePersen = computed(() => (effectivePagu.value > 0 ? Number(((Number(summary.value.realisasiSd || 0) / effectivePagu.value) * 100).toFixed(2)) : 0))

const hiddenWrapperCount = computed(() => countHiddenWrappers(currentSection.value?.rows || []))

const baseTreeRows = computed(() => {
    const rawRows = currentSection.value?.rows || []
    return compactWrappers.value ? simplifyHierarchyRows(rawRows) : rawRows
})

const allParentKeys = computed(() => {
    const keys = []
    for (const r of baseTreeRows.value) {
        if (isParentLevel(r.level)) keys.push(nodeKey(r))
    }
    return keys
})

const allParentsCollapsed = computed(() => allParentKeys.value.length > 0 && allParentKeys.value.every(k => collapsedKeys.value.has(k)))

function toggleAllParents() {
    if (allParentsCollapsed.value) {
        collapsedKeys.value = new Set()
    } else {
        collapsedKeys.value = new Set(allParentKeys.value)
    }
}

// Count descendant item rows for collapsed parent pill (+N) (#26)
const descendantCountMap = computed(() => {
    const rows = baseTreeRows.value
    const map = new Map()
    for (let i = 0; i < rows.length; i++) {
        const cur = rows[i]
        if (!isParentLevel(cur.level)) continue
        const curDepth = levelIndent(cur.level)
        let count = 0
        for (let j = i + 1; j < rows.length; j++) {
            if (levelIndent(rows[j].level) <= curDepth) break
            if (rows[j].level === 'item') count++
        }
        map.set(nodeKey(cur), count)
    }
    return map
})

const allocSegments = computed(() => {
    const jb = currentSection.value?.byJenisBelanja
    const totalPagu = Number(summary.value.pagu || 0)
    if (!jb || totalPagu <= 0) {
        return [{
            key: 'realisasi',
            label: 'Realisasi',
            tone: realizationTone(summary.value.persen, summary.value.sisa),
            amount: Number(summary.value.realisasiSd || 0),
            pct: Math.min(100, Math.max(0, Number(summary.value.persen || 0)))
        }]
    }
    return JENIS_BELANJA_META
        .map(m => {
            const val = Number(jb[m.key]?.realisasiSd || 0)
            const pct = Number(((val / totalPagu) * 100).toFixed(2))
            return { key: m.key, label: m.label, tone: m.tone, amount: val, pct }
        })
        .filter(s => s.amount > 0)
})

const activeFilterCount = computed(() => {
    let n = 0
    if (search.value.trim()) n++
    if (jenisFilter.value !== 'all') n++
    if (statusFilter.value !== 'all') n++
    return n
})

function updateTabGlider(containerEl, targetRef) {
    if (!containerEl) return
    const active = containerEl.querySelector('.ag-tab-line.is-active')
    if (!active) return
    targetRef.value = { x: active.offsetLeft, w: active.offsetWidth, ready: true }
}

function syncDrawerGliders() {
    updateTabGlider(dipaTabsRef.value, dipaGlider)
    updateTabGlider(dipaMobTabsRef.value, dipaMobGlider)
    updateTabGlider(statusTabsRef.value, statusGlider)
    updateTabGlider(viewTabsRef.value, viewGlider)
}

function nodeKey(row) {
    return `${row.dipaKode || activeDipa.value}:${row.level}:${row.code}:${row.parentCodes?.suboutput || ''}:${row.parentCodes?.subkomponen || ''}:${row.parentCodes?.akun || ''}`
}

function isParentLevel(level) {
    return ['program', 'kegiatan', 'output', 'suboutput', 'komponen', 'subkomponen', 'akun'].includes(level)
}

function levelIndent(level) {
    const map = { program: 0, kegiatan: 1, output: 2, suboutput: 3, komponen: 4, subkomponen: 5, akun: 6, item: 7 }
    return map[level] ?? 0
}

function compactIndent(level) {
    const map = { program: 0, kegiatan: 0, output: 1, suboutput: 1, komponen: 2, subkomponen: 2, akun: 2, item: 3 }
    return map[level] ?? 0
}

function levelLabel(level) {
    const map = {
        program: 'PROG',
        kegiatan: 'KEG',
        output: 'KRO',
        suboutput: 'RO',
        komponen: 'KOMP',
        subkomponen: 'SUB',
        akun: 'AKUN',
        item: 'ITEM'
    }
    return map[level] || ''
}

function toggleNode(row) {
    const key = nodeKey(row)
    const next = new Set(collapsedKeys.value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    collapsedKeys.value = next
}

function matchesItemStatus(r) {
    if (statusFilter.value === 'priority') {
        const cat = classifyPriorityCategory(r, period.value?.bulan || 1)
        if (!cat) return false
        if (prioritySubFilter.value !== 'all' && cat !== prioritySubFilter.value) return false
        return true
    }
    if (statusFilter.value === 'active') return Number(r.realisasiBulanIni || 0) > 0
    if (statusFilter.value === 'zero') return Number(r.pagu || 0) > 0 && Number(r.realisasiSd || 0) === 0
    if (statusFilter.value === 'high') return Number(r.pagu || 0) > 0 && Number(r.persen || 0) >= 90 && Number(r.persen || 0) <= 100
    if (statusFilter.value === 'over') return Number(r.sisa || 0) < 0 || Number(r.persen || 0) > 100
    return true
}

const hasActiveFilter = computed(() => activeFilterCount.value > 0)

const filteredTreeRows = computed(() => {
    const rawRows = currentSection.value?.rows || []
    if (rawRows.length === 0) return []
    const needle = search.value.trim().toLowerCase()

    if (hasActiveFilter.value) {
        return rawRows.filter(r => {
            if (jenisFilter.value !== 'all' && r.jenisBelanja !== jenisFilter.value) return false
            if (statusFilter.value !== 'all') {
                if (r.level !== 'item') return false
                if (!matchesItemStatus(r)) return false
            }
            if (needle) {
                const hay = `${r.code} ${r.uraian} ${r.akunCode || ''} ${r.akunLabel || ''} ${r.breadcrumb || ''} ${r.parentCodes?.suboutput || ''} ${r.parentCodes?.subkomponen || ''}`.toLowerCase()
                if (!hay.includes(needle)) return false
            }
            return true
        })
    }

    const baseRows = baseTreeRows.value
    const visible = []
    let collapsedDepth = null
    for (const r of baseRows) {
        const depth = levelIndent(r.level)
        if (collapsedDepth !== null && depth > collapsedDepth) continue
        collapsedDepth = null
        visible.push(r)
        if (isParentLevel(r.level) && collapsedKeys.value.has(nodeKey(r))) {
            collapsedDepth = depth
        }
    }
    return visible
})

const filteredFlatItems = computed(() => {
    const items = currentSection.value?.items || []
    const needle = search.value.trim().toLowerCase()
    const filtered = items.filter(r => {
        if (jenisFilter.value !== 'all' && r.jenisBelanja !== jenisFilter.value) return false
        if (!matchesItemStatus(r)) return false
        if (needle) {
            const hay = `${r.code} ${r.uraian} ${r.akunCode || ''} ${r.akunLabel || ''} ${r.breadcrumb || ''} ${r.parentCodes?.suboutput || ''}`.toLowerCase()
            if (!hay.includes(needle)) return false
        }
        return true
    })

    const dir = sortDir.value === 'desc' ? -1 : 1
    return [...filtered].sort((a, b) => {
        if (sortBy.value === 'code') return String(a.code).localeCompare(String(b.code)) * dir
        if (sortBy.value === 'uraian') return String(a.uraian).localeCompare(String(b.uraian), 'id') * dir
        return (Number(a[sortBy.value] || 0) - Number(b[sortBy.value] || 0)) * dir
    })
})

const displayRows = computed(() => (viewMode.value === 'items' ? filteredFlatItems.value : filteredTreeRows.value))

// Highlight descendant rows when hovering a parent row in tree mode (#39)
const litChildKeys = computed(() => {
    const set = new Set()
    if (!hoveredParentKey.value || viewMode.value !== 'tree' || hasActiveFilter.value) return set
    const rows = displayRows.value
    let parentDepth = null
    for (const r of rows) {
        const k = nodeKey(r)
        const d = levelIndent(r.level)
        if (parentDepth === null) {
            if (k === hoveredParentKey.value && isParentLevel(r.level)) {
                parentDepth = d
            }
        } else if (d > parentDepth) {
            set.add(k)
        } else {
            break
        }
    }
    return set
})

const footerTotals = computed(() => {
    if (pinnedKeys.value.size > 0) {
        const allItems = currentSection.value?.items || []
        const selected = allItems.filter(r => pinnedKeys.value.has(nodeKey(r)))
        let pagu = 0
        let realisasiBulanIni = 0
        let realisasiSd = 0
        let sisa = 0
        for (const r of selected) {
            pagu += Number(r.pagu || 0)
            realisasiBulanIni += Number(r.realisasiBulanIni || 0)
            realisasiSd += Number(r.realisasiSd || 0)
            sisa += Number(r.sisa || 0)
        }
        return {
            label: `TOTAL DIPILIH (${selected.length} ITEM)`,
            isPinned: true,
            pagu,
            realisasiBulanIni,
            realisasiSd,
            sisa,
            persen: pagu > 0 ? Number(((realisasiSd / pagu) * 100).toFixed(2)) : 0
        }
    }
    if (!hasActiveFilter.value) {
        return {
            label: 'TOTAL KESELURUHAN',
            isPinned: false,
            pagu: Number(summary.value.pagu || 0),
            realisasiBulanIni: Number(summary.value.realisasiBulanIni || 0),
            realisasiSd: Number(summary.value.realisasiSd || 0),
            sisa: Number(summary.value.sisa || 0),
            persen: Number(summary.value.persen || 0)
        }
    }
    const items = viewMode.value === 'items'
        ? filteredFlatItems.value
        : filteredTreeRows.value.filter(r => r.level === 'item')
    let pagu = 0
    let realisasiBulanIni = 0
    let realisasiSd = 0
    let sisa = 0
    for (const r of items) {
        pagu += Number(r.pagu || 0)
        realisasiBulanIni += Number(r.realisasiBulanIni || 0)
        realisasiSd += Number(r.realisasiSd || 0)
        sisa += Number(r.sisa || 0)
    }
    return {
        label: `TOTAL (${items.length} ITEM)`,
        isPinned: false,
        pagu,
        realisasiBulanIni,
        realisasiSd,
        sisa,
        persen: pagu > 0 ? Number(((realisasiSd / pagu) * 100).toFixed(2)) : 0
    }
})

function togglePin(row) {
    const k = nodeKey(row)
    const next = new Set(pinnedKeys.value)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    pinnedKeys.value = next
}

function clearPins() {
    pinnedKeys.value = new Set()
}

function applyQuickSort(col) {
    viewMode.value = 'items'
    if (sortBy.value === col && sortDir.value === 'desc') {
        sortBy.value = 'code'
        sortDir.value = 'asc'
    } else {
        sortBy.value = col
        sortDir.value = 'desc'
    }
}

function scrollToActiveParent() {
    if (!activeParentKey.value || !desktopScrollEl.value) return
    const target = desktopScrollEl.value.querySelector(`tr[data-parent-key="${activeParentKey.value.replace(/"/g, '\\"')}"]`)
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

function shareOfDipaText(row) {
    const total = Number(summary.value.pagu || 0)
    if (total <= 0) return ''
    const share = (Number(row?.pagu || 0) / total) * 100
    return `${share.toFixed(1).replace('.', ',')}% dari DIPA`
}

function rowDetailTooltip(row) {
    const prev = `Lalu: ${formatRupiahCompact(row?.realisasiLalu || 0)}`
    const cur = `Ini: +${formatRupiahCompact(row?.realisasiBulanIni || 0)}`
    const share = shareOfDipaText(row)
    return share ? `${prev} · ${cur} · ${share}` : `${prev} · ${cur}`
}

function jumpFlaggedRow(dir) {
    const rows = desktopScrollEl.value?.querySelectorAll('tbody tr.ag-row') || []
    if (!rows.length) return
    const next = ((jumpIdx.value + dir) % rows.length + rows.length) % rows.length
    jumpIdx.value = next
    rows[next]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

function toggleSort(col) {
    if (viewMode.value !== 'items') viewMode.value = 'items'
    if (sortBy.value === col) {
        sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
    } else {
        sortBy.value = col
        sortDir.value = col === 'code' || col === 'uraian' ? 'asc' : 'desc'
    }
}

function selectStatusTab(val) {
    statusFilter.value = val
    prioritySubFilter.value = 'all'
    expandedRowKey.value = ''
    jumpIdx.value = 0
    if (val !== 'all') {
        viewMode.value = 'items'
        if (val === 'active') {
            sortBy.value = 'realisasiBulanIni'
            sortDir.value = 'desc'
        } else if (val === 'priority') {
            sortBy.value = 'sisa'
            sortDir.value = 'desc'
        }
    }
}

function resetAllFilters() {
    search.value = ''
    jenisFilter.value = 'all'
    statusFilter.value = 'all'
    prioritySubFilter.value = 'all'
}

function onListScroll(e) {
    const el = e?.currentTarget
    if (!el) return
    const top = el.scrollTop || 0
    const max = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0))
    // Hysteresis prevents compact-strip jitter around threshold (#28)
    if (!isScrolled.value && top > 36) isScrolled.value = true
    else if (isScrolled.value && top < 12) isScrolled.value = false
    scrollProgress.value = max > 0 ? Math.min(1, Math.max(0, top / max)) : 0

    // Sticky active parent breadcrumb in tree mode (#21, #24)
    if (viewMode.value === 'tree' && !hasActiveFilter.value && top > 44 && el.classList?.contains('ag-desktop-table')) {
        const parents = el.querySelectorAll('tbody tr[data-parent-label]')
        let lastLabel = ''
        let lastKey = ''
        for (const tr of parents) {
            if (tr.offsetTop - 44 <= top) {
                lastLabel = tr.getAttribute('data-parent-label') || ''
                lastKey = tr.getAttribute('data-parent-key') || ''
            } else {
                break
            }
        }
        activeParentCrumb.value = lastLabel
        activeParentKey.value = lastKey
    } else if (top <= 44) {
        activeParentCrumb.value = ''
        activeParentKey.value = ''
    }
}

function onSheetTouchStart(e) {
    if (typeof window === 'undefined' || window.innerWidth > 720) return
    touchStartY = e.touches?.[0]?.clientY || 0
    isDraggingSheet.value = true
}

function onSheetTouchMove(e) {
    if (!isDraggingSheet.value) return
    const curY = e.touches?.[0]?.clientY || 0
    const delta = curY - touchStartY
    sheetDragY.value = delta > 0 ? Math.min(260, delta) : 0
}

function onSheetTouchEnd() {
    if (!isDraggingSheet.value) return
    isDraggingSheet.value = false
    if (sheetDragY.value > 72) {
        sheetDragY.value = 0
        emit('close')
    } else {
        sheetDragY.value = 0
    }
}

async function copyRow(row) {
    const text = buildItemCopyText(row, period.value?.label || '')
    if (!text) return
    let ok = false
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text)
            ok = true
        } catch {
            ok = false
        }
    }
    if (!ok && typeof document !== 'undefined') {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        try { ok = document.execCommand('copy') } catch { ok = false }
        document.body.removeChild(area)
    }
    if (ok) {
        const key = nodeKey(row)
        copiedKey.value = key
        justCopiedKey.value = key
        if (copyTimer) window.clearTimeout(copyTimer)
        if (flashTimer) window.clearTimeout(flashTimer)
        copyTimer = window.setTimeout(() => { copiedKey.value = '' }, 1400)
        flashTimer = window.setTimeout(() => { justCopiedKey.value = '' }, 620)
        toast.success(`Rincian ${row.code || 'item'} disalin`, 2000)
    } else {
        toast.error('Gagal menyalin rincian')
    }
}

function rowIndentPx(row) {
    if (viewMode.value !== 'tree' || hasActiveFilter.value) return 0
    return (compactWrappers.value ? compactIndent(row.level) : levelIndent(row.level)) * 16
}

const omspanSections = computed(() => {
    if (!props.detailData) return []
    const list = []
    if (activeDipa.value === 'all' || activeDipa.value === '01') {
        if (props.detailData.dipa01?.omspanBreakdown) list.push(props.detailData.dipa01)
    }
    if (activeDipa.value === 'all' || activeDipa.value === '03') {
        if (props.detailData.dipa03?.omspanBreakdown) list.push(props.detailData.dipa03)
    }
    return list
})

function visibleOmspanCols(breakdown) {
    return showZeroOmspan.value ? OMSPAN_COLUMNS : filterNonZeroOmspanColumns(breakdown, OMSPAN_COLUMNS)
}

function hiddenOmspanCount(breakdown) {
    return Math.max(0, OMSPAN_COLUMNS.length - filterNonZeroOmspanColumns(breakdown, OMSPAN_COLUMNS).length)
}

function closeGlossaryOnOutside(e) {
    if (showGlossary.value && !e.target?.closest?.('.ag-glossary-wrap')) {
        showGlossary.value = false
    }
}

function onKeydown(e) {
    if (!props.open) return
    if (e.key === 'Escape') {
        e.preventDefault()
        // Cascading Escape: glossary -> brief -> active search -> close drawer
        if (showGlossary.value) {
            showGlossary.value = false
        } else if (showBriefPanel.value) {
            showBriefPanel.value = false
        } else if (search.value.trim()) {
            search.value = ''
        } else {
            emit('close')
        }
        return
    }
    const tag = e.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (isSakti.value && searchInputEl.value) {
            e.preventDefault()
            searchInputEl.value.focus()
        }
        return
    }
    // Quick DIPA scope & Glossary shortcuts
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '0') activeDipa.value = 'all'
        else if (e.key === '1') activeDipa.value = '01'
        else if (e.key === '3') activeDipa.value = '03'
        else if (e.key === 'g' || e.key === 'G') {
            e.preventDefault()
            showGlossary.value = !showGlossary.value
        }
    }
}

function saveDrawerPrefs() {
    if (typeof sessionStorage === 'undefined') return
    try {
        sessionStorage.setItem(DRAWER_PREFS_KEY, JSON.stringify({
            viewMode: viewMode.value,
            compactWrappers: compactWrappers.value
        }))
    } catch { /* ignore storage restrictions */ }
}

function loadDrawerPrefs() {
    if (typeof sessionStorage === 'undefined') return null
    try {
        const raw = sessionStorage.getItem(DRAWER_PREFS_KEY)
        return raw ? JSON.parse(raw) : null
    } catch {
        return null
    }
}

watch([activeDipa, statusFilter, viewMode, mobileFiltersOpen], () => nextTick(() => syncDrawerGliders()))
watch([viewMode, compactWrappers], () => { if (props.open) saveDrawerPrefs() })
watch(() => [activeDipa.value, viewMode.value], () => {
    isScrolled.value = false
    scrollProgress.value = 0
    hoveredParentKey.value = ''
    activeParentCrumb.value = ''
})

watch(
    () => props.open,
    async isOpen => {
        if (isOpen) {
            activeDipa.value = ['01', '03', 'all'].includes(props.initialDipa) ? props.initialDipa : 'all'
            search.value = props.initialSearch || ''
            jenisFilter.value = props.initialJenis || 'all'
            statusFilter.value = ['all', 'priority', 'active', 'zero', 'high', 'over'].includes(props.initialStatus) ? props.initialStatus : 'all'
            prioritySubFilter.value = 'all'
            expandedRowKey.value = ''
            showGlossary.value = false
            showBriefPanel.value = false
            const saved = loadDrawerPrefs()
            if (props.initialViewMode === 'items' || props.initialViewMode === 'tree') {
                viewMode.value = props.initialViewMode
            } else if (props.initialJenis !== 'all' || (props.initialStatus && props.initialStatus !== 'all')) {
                viewMode.value = 'items'
            } else if (saved?.viewMode === 'items' || saved?.viewMode === 'tree') {
                viewMode.value = saved.viewMode
            } else {
                viewMode.value = 'tree'
            }
            compactWrappers.value = typeof saved?.compactWrappers === 'boolean' ? saved.compactWrappers : true
            mobileFiltersOpen.value = Boolean(props.autoFocusSearch || props.initialSearch)
            collapsedKeys.value = new Set()
            pinnedKeys.value = new Set()
            activeParentCrumb.value = ''
            isScrolled.value = false
            scrollProgress.value = 0
            if (typeof document !== 'undefined') {
                if (prevBodyOverflow === null) prevBodyOverflow = document.body.style.overflow || ''
                document.body.style.overflow = 'hidden'
                window.addEventListener('keydown', onKeydown)
                window.addEventListener('resize', syncDrawerGliders)
                window.addEventListener('click', closeGlossaryOnOutside)
            }
            await nextTick()
            syncDrawerGliders()
            if (props.autoFocusSearch) {
                window.setTimeout(() => { searchInputEl.value?.focus() }, 200)
            } else {
                window.setTimeout(() => { drawerPanelEl.value?.focus({ preventScroll: true }) }, 120)
            }
        } else if (typeof document !== 'undefined') {
            if (prevBodyOverflow !== null) {
                document.body.style.overflow = prevBodyOverflow
                prevBodyOverflow = null
            }
            window.removeEventListener('keydown', onKeydown)
            window.removeEventListener('resize', syncDrawerGliders)
            window.removeEventListener('click', closeGlossaryOnOutside)
        }
    },
    { immediate: true }
)

onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeydown)
        window.removeEventListener('resize', syncDrawerGliders)
        window.removeEventListener('click', closeGlossaryOnOutside)
    }
    if (copyTimer) window.clearTimeout(copyTimer)
    if (flashTimer) window.clearTimeout(flashTimer)
    if (typeof document !== 'undefined' && prevBodyOverflow !== null) {
        document.body.style.overflow = prevBodyOverflow
        prevBodyOverflow = null
    }
})
</script>

<template>
    <Teleport to="body">
        <Transition name="ag-drawer-fade">
            <div
                v-if="open"
                class="ag-drawer-backdrop"
                role="dialog"
                aria-modal="true"
                aria-labelledby="ag-drawer-title"
                @click.self="emit('close')"
            >
                <div
                    ref="drawerPanelEl"
                    tabindex="-1"
                    class="ag-drawer"
                    :class="{ 'is-scrolled': isScrolled, 'is-dragging': isDraggingSheet }"
                    :style="sheetDragY > 0 ? { transform: `translateY(${sheetDragY}px)` } : null"
                >
                    <!-- Mobile Bottom Sheet drag handle pill (#31, #51) -->
                    <div
                        class="ag-sheet-handle"
                        aria-hidden="true"
                        @touchstart.passive="onSheetTouchStart"
                        @touchmove.passive="onSheetTouchMove"
                        @touchend="onSheetTouchEnd"
                        @touchcancel="onSheetTouchEnd"
                    ><span /></div>

                    <!-- Clean Unified Header + dynamic DIPA accent stripe (#31) + 2px scroll progress hairline (#49) -->
                    <header
                        class="ag-drawer-head"
                        :class="`is-tone-${activeDipa}`"
                        @touchstart.passive="onSheetTouchStart"
                        @touchmove.passive="onSheetTouchMove"
                        @touchend="onSheetTouchEnd"
                        @touchcancel="onSheetTouchEnd"
                    >
                        <div class="ag-drawer-head-left">
                            <AnggaranRingGauge
                                v-if="currentSection"
                                :persen="summary.persen"
                                size="sm"
                                :tone="realizationTone(summary.persen, summary.sisa) === 'success' ? 'emerald' : realizationTone(summary.persen, summary.sisa)"
                                :interactive="false"
                            />
                            <div class="ag-drawer-title-wrap">
                                <h2 id="ag-drawer-title" class="ag-drawer-title">
                                    {{
                                        activeDipa === '01'
                                            ? 'DIPA 01 · Operasional & Gaji'
                                            : activeDipa === '03'
                                                ? 'DIPA 03 · Teknis Peradilan'
                                                : activeDipa === 'compare'
                                                    ? 'Perbandingan DIPA 01 vs 03'
                                                    : 'Total Gabungan DIPA 01 & 03'
                                    }}
                                </h2>
                                <p class="ag-drawer-meta">{{ period?.label || 'Realisasi Anggaran' }}</p>
                            </div>
                        </div>

                        <div class="ag-drawer-head-mid">
                            <div ref="dipaTabsRef" class="ag-tabs-line has-glider ag-drawer-dipa-tabs" role="tablist" aria-label="Pilih cakupan DIPA">
                                <span
                                    v-if="dipaGlider.ready"
                                    class="ag-tab-glider"
                                    :style="{ transform: `translateX(${dipaGlider.x}px)`, width: `${dipaGlider.w}px` }"
                                    aria-hidden="true"
                                />
                                <button type="button" role="tab" :aria-selected="activeDipa === 'all'" class="ag-tab-line" :class="{ 'is-active': activeDipa === 'all' }" title="Semua DIPA (Tekan 0)" @click="activeDipa = 'all'">Semua</button>
                                <button type="button" role="tab" :aria-selected="activeDipa === '01'" class="ag-tab-line" :class="{ 'is-active': activeDipa === '01' }" title="DIPA 01 (Tekan 1)" @click="activeDipa = '01'">DIPA 01</button>
                                <button type="button" role="tab" :aria-selected="activeDipa === '03'" class="ag-tab-line" :class="{ 'is-active': activeDipa === '03' }" title="DIPA 03 (Tekan 3)" @click="activeDipa = '03'">DIPA 03</button>
                                <button v-if="detailData?.dipa01 && detailData?.dipa03" type="button" role="tab" :aria-selected="activeDipa === 'compare'" class="ag-tab-line" :class="{ 'is-active': activeDipa === 'compare' }" @click="activeDipa = 'compare'">Bandingkan</button>
                            </div>
                        </div>

                        <div class="ag-drawer-head-actions">
                            <button
                                v-if="leadershipBrief"
                                type="button"
                                class="ag-brief-toggle-btn"
                                :class="{ 'is-active': showBriefPanel }"
                                :aria-expanded="showBriefPanel"
                                aria-controls="ag-brief-region"
                                title="Ringkasan Rapat Pimpinan"
                                aria-label="Buka Ringkasan Rapat Pimpinan"
                                @click="showBriefPanel = !showBriefPanel"
                            >
                                <Icon name="chartBar" :size="14" />
                                <span class="ag-hide-xs">Ringkasan Rapat</span>
                            </button>
                            <div class="ag-glossary-wrap">
                                <button
                                    type="button"
                                    class="ag-glossary-btn"
                                    aria-label="Glosarium istilah anggaran"
                                    :aria-expanded="showGlossary"
                                    title="Arti istilah anggaran (Tekan G)"
                                    @click.stop="showGlossary = !showGlossary"
                                >
                                    ?
                                </button>
                                <Transition name="ag-pop">
                                    <div v-if="showGlossary" class="ag-glossary-pop" role="dialog" aria-label="Glosarium istilah anggaran">
                                        <p class="ag-glossary-title">Arti Istilah Anggaran</p>
                                        <ul class="ag-glossary-list">
                                            <li><strong>Pagu</strong> — Batas maksimal dana yang dialokasikan dalam DIPA revisi terakhir.</li>
                                            <li><strong>SP2D SAKTI</strong> — Surat perintah pencairan dana resmi yang telah dibukukan.</li>
                                            <li><strong>Target Linier</strong> — Patokan ideal serapan merata tiap bulan (bulan ÷ 12 × 100%).</li>
                                            <li><strong>Blokir Pagu</strong> — Sebagian anggaran ditahan sementara sehingga belum bisa dicairkan.</li>
                                            <li><strong>DIPA 01 vs 03</strong> — DIPA 01 (Operasional &amp; Gaji) vs DIPA 03 (Teknis Peradilan &amp; Layanan Publik).</li>
                                        </ul>
                                        <p class="ag-glossary-legend">
                                            Garis vertikal kecil pada progress bar menandai target linier bulan berjalan.
                                        </p>
                                        <p class="ag-glossary-keys">
                                            Pintasan: <kbd>0</kbd>/<kbd>1</kbd>/<kbd>3</kbd> DIPA · <kbd>/</kbd> cari · <kbd>G</kbd> glosarium · <kbd>Esc</kbd> tutup
                                        </p>
                                    </div>
                                </Transition>
                            </div>
                            <a
                                v-if="period?.driveUrl"
                                :href="period.driveUrl"
                                target="_blank"
                                rel="noopener noreferrer"
                                class="ag-quiet-link ag-hide-xs"
                            >
                                PDF Asli ↗
                            </a>
                            <a
                                v-if="period?.driveUrl"
                                :href="period.driveUrl"
                                target="_blank"
                                rel="noopener noreferrer"
                                class="ag-btn ag-btn-soft ag-btn-icon ag-show-xs"
                                aria-label="Buka PDF Asli"
                                title="Buka PDF Asli"
                            >
                                <Icon name="document" :size="15" />
                            </a>
                            <button
                                type="button"
                                class="ag-btn ag-btn-soft ag-btn-icon"
                                aria-label="Tutup panel rincian"
                                @click="emit('close')"
                            >
                                <Icon name="close" :size="16" />
                            </button>
                        </div>
                        <span class="ag-scroll-progress" :style="{ transform: `scaleX(${scrollProgress.toFixed(4)})` }" aria-hidden="true" />
                    </header>

                    <!-- Mobile Switcher -->
                    <div class="ag-drawer-mob-switcher">
                        <div ref="dipaMobTabsRef" class="ag-tabs-line has-glider is-full" role="tablist" aria-label="Pilih cakupan DIPA">
                            <span
                                v-if="dipaMobGlider.ready"
                                class="ag-tab-glider"
                                :style="{ transform: `translateX(${dipaMobGlider.x}px)`, width: `${dipaMobGlider.w}px` }"
                                aria-hidden="true"
                            />
                            <button type="button" role="tab" :aria-selected="activeDipa === 'all'" class="ag-tab-line" :class="{ 'is-active': activeDipa === 'all' }" @click="activeDipa = 'all'">Semua</button>
                            <button type="button" role="tab" :aria-selected="activeDipa === '01'" class="ag-tab-line" :class="{ 'is-active': activeDipa === '01' }" @click="activeDipa = '01'">DIPA 01</button>
                            <button type="button" role="tab" :aria-selected="activeDipa === '03'" class="ag-tab-line" :class="{ 'is-active': activeDipa === '03' }" @click="activeDipa = '03'">DIPA 03</button>
                            <button v-if="detailData?.dipa01 && detailData?.dipa03" type="button" role="tab" :aria-selected="activeDipa === 'compare'" class="ag-tab-line" :class="{ 'is-active': activeDipa === 'compare' }" @click="activeDipa = 'compare'">Bandingkan</button>
                        </div>
                    </div>

                    <div class="ag-drawer-body">
                        <!-- Collapsible Ringkasan Rapat Executive Panel -->
                        <div v-if="leadershipBrief" id="ag-brief-region" class="ag-brief-collapse" :class="{ 'is-open': showBriefPanel }" role="region" aria-label="Ringkasan Rapat Pimpinan">
                            <div class="ag-brief-collapse-inner">
                                <div class="ag-brief-panel">
                                    <div class="ag-brief-grid">
                                        <div class="ag-brief-col is-good">
                                            <span class="ag-brief-lbl">Berjalan Baik</span>
                                            <p>{{ leadershipBrief.good }}</p>
                                        </div>
                                        <div class="ag-brief-col is-watch">
                                            <span class="ag-brief-lbl">Perlu Perhatian</span>
                                            <p>{{ leadershipBrief.watch }}</p>
                                        </div>
                                        <div class="ag-brief-col is-action">
                                            <span class="ag-brief-lbl">Tindak Lanjut</span>
                                            <p>{{ leadershipBrief.action }}</p>
                                        </div>
                                    </div>
                                    <div class="ag-brief-foot">
                                        <button type="button" class="ag-btn ag-btn-soft ag-btn-sm" :class="{ 'is-ok-text': briefCopied }" @click="copyBriefSummary">
                                            <Icon :name="briefCopied ? 'check' : 'copy'" :size="13" />
                                            <span>{{ briefCopied ? 'Bahan rapat tersalin!' : 'Salin Bahan Rapat' }}</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <!-- Contextual 5-row table skeleton (#46) -->
                        <div v-if="loading && !currentSection" class="ag-drawer-skel" aria-busy="true">
                            <div class="ag-skel ag-drawer-skel-strip" />
                            <div v-for="i in 5" :key="i" class="ag-drawer-skel-row">
                                <span class="ag-skel is-u" />
                                <span class="ag-skel is-n" />
                                <span class="ag-skel is-n" />
                                <span class="ag-skel is-p" />
                            </div>
                        </div>

                        <!-- Side-by-Side Comparison View DIPA 01 vs DIPA 03 (Executive Matrix) -->
                        <template v-else-if="isCompareMode">
                            <div class="ag-omspan-scroll">
                                <div class="ag-info-note">
                                    Perbandingan <strong>DIPA 01 (Operasional &amp; Gaji)</strong> vs <strong>DIPA 03 (Teknis Peradilan)</strong> · {{ period?.label }}.
                                    <span v-if="compareLeaderText" class="ag-cmp-leader">{{ compareLeaderText }}</span>
                                </div>

                                <!-- Executive Quick Comparison Summary Grid -->
                                <div class="ag-compare-summary">
                                    <div v-for="mr in compareMatrixRows" :key="mr.key" class="ag-cmp-stat">
                                        <span class="ag-cmp-stat-lbl">{{ mr.label }}</span>
                                        <div class="ag-cmp-stat-pair">
                                            <button
                                                v-if="mr.clickStatus"
                                                type="button"
                                                class="ag-cmp-val-btn"
                                                :class="mr.tone01 ? `is-${mr.tone01}` : ''"
                                                :title="`Lihat pos ${mr.label.toLowerCase()} pada DIPA 01`"
                                                @click="jumpFromCompare('01', mr.clickStatus)"
                                            >
                                                <small>01</small> <strong>{{ mr.d01 }}</strong>
                                                <span class="ag-cmp-jump-arrow" aria-hidden="true">→</span>
                                            </button>
                                            <span v-else class="ag-cmp-val"><small>01</small> <strong>{{ mr.d01 }}</strong></span>
                                            <button
                                                v-if="mr.clickStatus"
                                                type="button"
                                                class="ag-cmp-val-btn"
                                                :class="mr.tone03 ? `is-${mr.tone03}` : ''"
                                                :title="`Lihat pos ${mr.label.toLowerCase()} pada DIPA 03`"
                                                @click="jumpFromCompare('03', mr.clickStatus)"
                                            >
                                                <small>03</small> <strong>{{ mr.d03 }}</strong>
                                                <span class="ag-cmp-jump-arrow" aria-hidden="true">→</span>
                                            </button>
                                            <span v-else class="ag-cmp-val"><small>03</small> <strong>{{ mr.d03 }}</strong></span>
                                        </div>
                                    </div>
                                </div>

                                <div class="ag-table-wrap">
                                    <table class="ag-table ag-compare-table">
                                        <thead>
                                            <tr>
                                                <th>Jenis Belanja</th>
                                                <th class="ag-num">DIPA 01 · Realisasi</th>
                                                <th class="ag-pct-col">DIPA 01 %</th>
                                                <th class="ag-num">DIPA 03 · Realisasi</th>
                                                <th class="ag-pct-col">DIPA 03 %</th>
                                                <th class="ag-pct-col" title="Selisih persentase DIPA 03 dikurangi DIPA 01">Selisih (03−01)</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <tr v-for="cr in compareRows" :key="cr.key" class="ag-row" :class="{ 'is-lvl-program': cr.isTotal }">
                                                <td>
                                                    <strong>{{ cr.label }}</strong>
                                                    <div v-if="cr.d01.pagu > 0 || cr.d03.pagu > 0" class="ag-twin-bars" aria-hidden="true">
                                                        <span class="ag-twin-row">
                                                            <small>01</small>
                                                            <span class="ag-twin-track"><i class="ag-twin-fill is-d01" :style="{ width: `${Math.min(100, Math.max(0, cr.d01.persen || 0))}%` }" /></span>
                                                        </span>
                                                        <span class="ag-twin-row">
                                                            <small>03</small>
                                                            <span class="ag-twin-track"><i class="ag-twin-fill is-d03" :style="{ width: `${Math.min(100, Math.max(0, cr.d03.persen || 0))}%` }" /></span>
                                                        </span>
                                                    </div>
                                                </td>
                                                <td class="ag-num">
                                                    <template v-if="cr.d01.pagu > 0">
                                                        <strong>{{ formatRupiahCompact(cr.d01.realisasiSd) }}</strong>
                                                        <span class="ag-cmp-pagu"> / {{ formatRupiahCompact(cr.d01.pagu) }}</span>
                                                    </template>
                                                    <span v-else class="ag-zero-dash">—</span>
                                                </td>
                                                <td class="ag-pct-col">
                                                    <div v-if="cr.d01.pagu > 0" class="ag-pct-cell">
                                                        <span class="ag-pct-text" :class="`is-${realizationTone(cr.d01.persen, cr.d01.sisa)}`">{{ formatPersen(cr.d01.persen) }}</span>
                                                    </div>
                                                    <span v-else class="ag-zero-dash">—</span>
                                                </td>
                                                <td class="ag-num">
                                                    <template v-if="cr.d03.pagu > 0">
                                                        <strong>{{ formatRupiahCompact(cr.d03.realisasiSd) }}</strong>
                                                        <span class="ag-cmp-pagu"> / {{ formatRupiahCompact(cr.d03.pagu) }}</span>
                                                    </template>
                                                    <span v-else class="ag-zero-dash">—</span>
                                                </td>
                                                <td class="ag-pct-col">
                                                    <div v-if="cr.d03.pagu > 0" class="ag-pct-cell">
                                                        <span class="ag-pct-text" :class="`is-${realizationTone(cr.d03.persen, cr.d03.sisa)}`">{{ formatPersen(cr.d03.persen) }}</span>
                                                    </div>
                                                    <span v-else class="ag-zero-dash">—</span>
                                                </td>
                                                <td class="ag-pct-col">
                                                    <span
                                                        v-if="cr.d01.pagu > 0 && cr.d03.pagu > 0"
                                                        class="ag-cmp-delta"
                                                        :class="Number(cr.d03.persen) >= Number(cr.d01.persen) ? 'is-ok-text' : 'is-warn-text'"
                                                        title="DIPA 03 dikurangi DIPA 01"
                                                    >
                                                        {{ formatDeltaPersen(Number(cr.d03.persen || 0) - Number(cr.d01.persen || 0)) }}
                                                    </span>
                                                    <span v-else class="ag-zero-dash">—</span>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </template>

                        <template v-else-if="currentSection">
                            <div class="ag-drawer-top-band">
                                <!-- Unified 4-metric strip (compacts smoothly on scroll #36, dimmed Rp #6/#20) -->
                                <div class="ag-unified-strip" :class="{ 'is-compact': isScrolled }">
                                    <div class="ag-strip-cell">
                                        <span class="ag-strip-lbl">Pagu</span>
                                        <strong class="ag-strip-val"><span class="ag-rp-pre">{{ splitRupiahPrefix(summary.pagu).prefix }}</span> {{ splitRupiahPrefix(summary.pagu).digits }}</strong>
                                        <span v-if="summary.lockPagu > 0 && !isScrolled" class="ag-strip-note is-warn">
                                            Blokir {{ formatRupiah(summary.lockPagu) }} · Efektif {{ formatRupiah(effectivePagu) }}
                                        </span>
                                    </div>
                                    <div class="ag-strip-cell">
                                        <span class="ag-strip-lbl">Bulan Ini</span>
                                        <strong class="ag-strip-val"><span class="ag-rp-pre">{{ splitRupiahPrefix(summary.realisasiBulanIni).prefix }}</span> {{ splitRupiahPrefix(summary.realisasiBulanIni).digits }}</strong>
                                    </div>
                                    <div class="ag-strip-cell">
                                        <span class="ag-strip-lbl ag-strip-lbl-inline">
                                            <span>Terealisasi</span>
                                            <span v-if="!isScrolled" class="ag-strip-pct-pill" :class="`is-${realizationTone(summary.persen, summary.sisa)}`">{{ formatPersen(summary.persen) }}</span>
                                        </span>
                                        <strong class="ag-strip-val is-accent"><span class="ag-rp-pre">{{ splitRupiahPrefix(summary.realisasiSd).prefix }}</span> {{ splitRupiahPrefix(summary.realisasiSd).digits }}</strong>
                                        <span v-if="!isScrolled && summary.lockPagu > 0" class="ag-strip-note">
                                            {{ formatPersen(effectivePersen) }} efektif
                                        </span>
                                    </div>
                                    <div class="ag-strip-cell">
                                        <span class="ag-strip-lbl">Sisa</span>
                                        <strong class="ag-strip-val" :class="{ 'is-danger': summary.sisa < 0 }"><span class="ag-rp-pre">{{ splitRupiahPrefix(summary.sisa).prefix }}</span> {{ splitRupiahPrefix(summary.sisa).digits }}</strong>
                                    </div>
                                </div>

                                <!-- Fluid Interactive Multi-Segment Allocation Bar (#27, #28, #44) -->
                                <div class="ag-multi-alloc" :class="{ 'is-hidden-scroll': isScrolled }" aria-label="Filter proporsi realisasi per jenis belanja">
                                    <button
                                        v-for="seg in allocSegments"
                                        :key="seg.key"
                                        type="button"
                                        class="ag-multi-seg"
                                        :class="[
                                            `is-${seg.tone}`,
                                            {
                                                'is-seg-active': jenisFilter === seg.key,
                                                'is-seg-dim': jenisFilter !== 'all' && jenisFilter !== seg.key
                                            }
                                        ]"
                                        :style="{ width: `${Math.min(100, Math.max(1.2, seg.pct))}%` }"
                                        :title="`${seg.label}: ${formatRupiah(seg.amount)} (${String(seg.pct).replace('.', ',')}%) · Klik untuk filter`"
                                        :aria-label="`Filter ${seg.label}`"
                                        @click="isSakti && (jenisFilter = jenisFilter === seg.key ? 'all' : seg.key)"
                                    />
                                </div>

                                <!-- SAKTI Calm Filter Controls -->
                                <template v-if="isSakti">
                                    <div class="ag-mob-filter-bar">
                                        <button
                                            type="button"
                                            class="ag-btn ag-btn-soft ag-btn-sm"
                                            :class="{ 'is-filter-lit': mobileFiltersOpen || activeFilterCount > 0 }"
                                            :aria-expanded="mobileFiltersOpen"
                                            @click="mobileFiltersOpen = !mobileFiltersOpen"
                                        >
                                            <Icon name="filter" :size="14" />
                                            <span>Filter</span>
                                            <span v-if="activeFilterCount > 0" class="ag-count-dot">{{ activeFilterCount }}</span>
                                        </button>
                                        <div class="ag-mob-filter-right">
                                            <button v-if="activeFilterCount > 0" type="button" class="ag-link-btn" @click="resetAllFilters">Reset</button>
                                            <span class="ag-filter-summary-inline">
                                                <strong>{{ displayRows.length }}</strong> {{ viewMode === 'items' ? 'item' : 'baris' }}
                                            </span>
                                        </div>
                                    </div>

                                    <div class="ag-filter-collapse" :class="{ 'is-open': mobileFiltersOpen }">
                                        <div class="ag-filter-collapse-inner">
                                        <div class="ag-drawer-subbar">
                                            <div ref="statusTabsRef" class="ag-tabs-line has-glider" role="tablist" aria-label="Filter status item">
                                                <span
                                                    v-if="statusGlider.ready"
                                                    class="ag-tab-glider"
                                                    :class="{ 'is-danger': statusFilter === 'over' }"
                                                    :style="{ transform: `translateX(${statusGlider.x}px)`, width: `${statusGlider.w}px` }"
                                                    aria-hidden="true"
                                                />
                                                <button type="button" role="tab" :aria-selected="statusFilter === 'all'" class="ag-tab-line" :class="{ 'is-active': statusFilter === 'all' }" @click="selectStatusTab('all')">
                                                    Semua <span>{{ insights.totalItems }}</span>
                                                </button>
                                                <button
                                                    v-if="priorityItemsCount > 0"
                                                    type="button"
                                                    role="tab"
                                                    :aria-selected="statusFilter === 'priority'"
                                                    class="ag-tab-line"
                                                    :class="{ 'is-active': statusFilter === 'priority' }"
                                                    title="Pos lewat pagu, tertahan ≥Rp 10 Jt, hampir habis, atau serapan lambat"
                                                    @click="selectStatusTab('priority')"
                                                >
                                                    Prioritas <span>{{ priorityItemsCount }}</span>
                                                </button>
                                                <button type="button" role="tab" :aria-selected="statusFilter === 'active'" class="ag-tab-line" :class="{ 'is-active': statusFilter === 'active' }" @click="selectStatusTab('active')">
                                                    Aktif Bulan Ini <span>{{ insights.activeMonthItems }}</span>
                                                </button>
                                                <button type="button" role="tab" :aria-selected="statusFilter === 'zero'" class="ag-tab-line" :class="{ 'is-active': statusFilter === 'zero' }" @click="selectStatusTab('zero')">
                                                    Belum Cair <span>{{ insights.zeroRealizationItems }}</span>
                                                </button>
                                                <button
                                                    v-if="insights.overPaguItems > 0"
                                                    type="button"
                                                    role="tab"
                                                    :aria-selected="statusFilter === 'over'"
                                                    class="ag-tab-line is-danger-tab"
                                                    :class="{ 'is-active': statusFilter === 'over' }"
                                                    @click="selectStatusTab('over')"
                                                >
                                                    Melebihi Pagu <span>{{ insights.overPaguItems }}</span>
                                                </button>
                                            </div>

                                            <div class="ag-subbar-right">
                                                <!-- Quick-sort presets in Semua Item mode (#5, #6) -->
                                                <template v-if="viewMode === 'items'">
                                                    <button
                                                        type="button"
                                                        class="ag-preset-chip"
                                                        :class="{ 'is-active': sortBy === 'sisa' && sortDir === 'desc' }"
                                                        @click="applyQuickSort('sisa')"
                                                    >
                                                        Top Sisa
                                                    </button>
                                                    <button
                                                        type="button"
                                                        class="ag-preset-chip"
                                                        :class="{ 'is-active': sortBy === 'realisasiBulanIni' && sortDir === 'desc' }"
                                                        @click="applyQuickSort('realisasiBulanIni')"
                                                    >
                                                        Terbesar Bln Ini
                                                    </button>
                                                </template>
                                                <!-- Quick-jump arrows on flagged status tabs (#22) -->
                                                <div v-if="(statusFilter === 'over' || statusFilter === 'zero' || statusFilter === 'priority') && displayRows.length > 1" class="ag-jump-group">
                                                    <button type="button" class="ag-jump-btn" aria-label="Temuan sebelumnya" @click="jumpFlaggedRow(-1)">↑</button>
                                                    <button type="button" class="ag-jump-btn" aria-label="Temuan berikutnya" @click="jumpFlaggedRow(1)">↓</button>
                                                </div>
                                                <span v-if="hasActiveFilter" class="ag-live-count">
                                                    Menampilkan <strong>{{ displayRows.length }}</strong> pos · Sisa {{ formatRupiahCompact(filteredSisaTotal) }}
                                                </span>
                                                <button
                                                    v-if="viewMode === 'tree' && !hasActiveFilter && allParentKeys.length > 0"
                                                    type="button"
                                                    class="ag-subtle-toggle"
                                                    @click="toggleAllParents"
                                                >
                                                    {{ allParentsCollapsed ? 'Buka semua' : 'Tutup semua' }}
                                                </button>
                                                <button
                                                    v-if="viewMode === 'tree' && !hasActiveFilter && hiddenWrapperCount > 0"
                                                    type="button"
                                                    class="ag-subtle-toggle"
                                                    @click="compactWrappers = !compactWrappers"
                                                >
                                                    {{ compactWrappers ? `Semua level (+${hiddenWrapperCount})` : 'Ringkas' }}
                                                </button>
                                            </div>
                                        </div>

                                        <!-- Clean 3-Element Toolbar -->
                                        <div class="ag-drawer-toolbar">
                                            <div class="ag-search-box">
                                                <Icon name="search" :size="14" />
                                                <input
                                                    ref="searchInputEl"
                                                    v-model="search"
                                                    type="search"
                                                    class="ag-input ag-search-input"
                                                    placeholder="Cari kegiatan, akun, atau item belanja…"
                                                />
                                                <button
                                                    v-if="hasActiveFilter"
                                                    type="button"
                                                    class="ag-reset-chip"
                                                    aria-label="Reset semua filter"
                                                    @click="resetAllFilters"
                                                >
                                                    × Reset
                                                </button>
                                                <span v-else class="ag-esc-hint" aria-hidden="true">Esc</span>
                                            </div>

                                            <div class="ag-select-wrap ag-drawer-select">
                                                <select v-model="jenisFilter" class="ag-input ag-select" aria-label="Filter jenis belanja">
                                                    <option value="all">Semua Belanja</option>
                                                    <option v-for="j in JENIS_BELANJA_META.slice(0, 3)" :key="j.key" :value="j.key">
                                                        {{ j.label }} ({{ jenisCounts[j.key] || 0 }})
                                                    </option>
                                                </select>
                                                <Icon name="chevronDown" :size="14" class="ag-select-chev" />
                                            </div>

                                            <div ref="viewTabsRef" class="ag-tabs-line has-glider ag-view-tabs" role="tablist" aria-label="Mode tampilan rincian">
                                                <span
                                                    v-if="viewGlider.ready"
                                                    class="ag-tab-glider"
                                                    :style="{ transform: `translateX(${viewGlider.x}px)`, width: `${viewGlider.w}px` }"
                                                    aria-hidden="true"
                                                />
                                                <button type="button" role="tab" :aria-selected="viewMode === 'tree'" class="ag-tab-line" :class="{ 'is-active': viewMode === 'tree' }" @click="viewMode = 'tree'">Hierarki</button>
                                                <button type="button" role="tab" :aria-selected="viewMode === 'items'" class="ag-tab-line" :class="{ 'is-active': viewMode === 'items' }" @click="viewMode = 'items'">Semua Item</button>
                                            </div>
                                        </div>

                                        <!-- Priority Reason Sub-Filters -->
                                        <div v-if="statusFilter === 'priority' && prioritySubCounts.all > 0" class="ag-priority-subchips" role="group" aria-label="Filter kategori prioritas">
                                            <button type="button" class="ag-preset-chip" :class="{ 'is-active': prioritySubFilter === 'all' }" @click="prioritySubFilter = 'all'">
                                                Semua ({{ prioritySubCounts.all }})
                                            </button>
                                            <button v-if="prioritySubCounts.over > 0" type="button" class="ag-preset-chip is-tone-danger" :class="{ 'is-active': prioritySubFilter === 'over' }" @click="prioritySubFilter = 'over'">
                                                Lewat Pagu ({{ prioritySubCounts.over }})
                                            </button>
                                            <button v-if="prioritySubCounts.idle > 0" type="button" class="ag-preset-chip is-tone-warn" :class="{ 'is-active': prioritySubFilter === 'idle' }" @click="prioritySubFilter = 'idle'">
                                                Tertahan ({{ prioritySubCounts.idle }})
                                            </button>
                                            <button v-if="prioritySubCounts.slow > 0" type="button" class="ag-preset-chip is-tone-warn" :class="{ 'is-active': prioritySubFilter === 'slow' }" @click="prioritySubFilter = 'slow'">
                                                Lambat ({{ prioritySubCounts.slow }})
                                            </button>
                                            <button v-if="prioritySubCounts.nearcap > 0" type="button" class="ag-preset-chip" :class="{ 'is-active': prioritySubFilter === 'nearcap' }" @click="prioritySubFilter = 'nearcap'">
                                                Hampir Habis ({{ prioritySubCounts.nearcap }})
                                            </button>
                                        </div>

                                        <!-- Removable Active Filter & Pinned Chips -->
                                        <div v-if="activeFilterChips.length || pinnedKeys.size > 0" class="ag-active-chips-row">
                                            <button
                                                v-for="chip in activeFilterChips"
                                                :key="chip.key"
                                                type="button"
                                                class="ag-active-chip"
                                                @click="removeFilterChip(chip.key)"
                                            >
                                                {{ chip.label }} <span aria-hidden="true">×</span>
                                            </button>
                                            <button v-if="pinnedKeys.size > 0" type="button" class="ag-active-chip is-pin" @click="clearPins">
                                                {{ pinnedKeys.size }} item dipilih · Batal ×
                                            </button>
                                        </div>
                                        </div>
                                    </div>
                                </template>
                            </div>

                            <!-- Desktop Table (6 wide columns; floating hover copy inside Sisa cell #35) -->
                            <template v-if="isSakti">
                                <Transition name="ag-scope-fade" mode="out-in">
                                    <div :key="`${activeDipa}-${viewMode}`" ref="desktopScrollEl" class="ag-table-scroll ag-desktop-table" @scroll.passive="onListScroll">
                                        <!-- Clickable sticky parent context breadcrumb while scrolling tree (#21, #24) -->
                                        <Transition name="ag-fade-soft">
                                            <button
                                                v-if="activeParentCrumb && viewMode === 'tree' && !hasActiveFilter"
                                                type="button"
                                                class="ag-sticky-crumb"
                                                @click="scrollToActiveParent"
                                            >
                                                ↑ {{ activeParentCrumb }}
                                            </button>
                                        </Transition>
                                        <table class="ag-table">
                                            <thead>
                                                <tr>
                                                    <th class="ag-col-uraian" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'uraian' }">
                                                        <button type="button" class="ag-sort-th" :class="{ 'is-sorted': viewMode === 'items' && sortBy === 'uraian' }" @click="toggleSort('uraian')">
                                                            Uraian
                                                            <span class="ag-sort-arrow" :class="{ 'is-hint': !(viewMode === 'items' && sortBy === 'uraian') }">{{ viewMode === 'items' && sortBy === 'uraian' ? (sortDir === 'asc' ? '↑' : '↓') : '↕' }}</span>
                                                        </button>
                                                    </th>
                                                    <th class="ag-num" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'pagu' }" title="Total batas dana revisi terakhir untuk pos ini">
                                                        <button type="button" class="ag-sort-th is-right" :class="{ 'is-sorted': viewMode === 'items' && sortBy === 'pagu' }" @click="toggleSort('pagu')">
                                                            Pagu
                                                            <span class="ag-sort-arrow" :class="{ 'is-hint': !(viewMode === 'items' && sortBy === 'pagu') }">{{ viewMode === 'items' && sortBy === 'pagu' ? (sortDir === 'asc' ? '↑' : '↓') : '↕' }}</span>
                                                        </button>
                                                    </th>
                                                    <th class="ag-num" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'realisasiBulanIni' }" title="Nominal SP2D yang dicairkan khusus pada bulan ini">
                                                        <button type="button" class="ag-sort-th is-right" :class="{ 'is-sorted': viewMode === 'items' && sortBy === 'realisasiBulanIni' }" @click="toggleSort('realisasiBulanIni')">
                                                            Bulan Ini
                                                            <span class="ag-sort-arrow" :class="{ 'is-hint': !(viewMode === 'items' && sortBy === 'realisasiBulanIni') }">{{ viewMode === 'items' && sortBy === 'realisasiBulanIni' ? (sortDir === 'asc' ? '↑' : '↓') : '↕' }}</span>
                                                        </button>
                                                    </th>
                                                    <th class="ag-num" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'realisasiSd' }" title="Total kumulatif yang sudah dibayarkan sejak awal tahun">
                                                        <button type="button" class="ag-sort-th is-right" :class="{ 'is-sorted': viewMode === 'items' && sortBy === 'realisasiSd' }" @click="toggleSort('realisasiSd')">
                                                            Terealisasi
                                                            <span class="ag-sort-arrow" :class="{ 'is-hint': !(viewMode === 'items' && sortBy === 'realisasiSd') }">{{ viewMode === 'items' && sortBy === 'realisasiSd' ? (sortDir === 'asc' ? '↑' : '↓') : '↕' }}</span>
                                                        </button>
                                                    </th>
                                                    <th class="ag-pct-col" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'persen' }" title="Persentase serapan terhadap pagu tersedia">
                                                        <button type="button" class="ag-sort-th is-right" :class="{ 'is-sorted': viewMode === 'items' && sortBy === 'persen' }" @click="toggleSort('persen')">
                                                            %
                                                            <span class="ag-sort-arrow" :class="{ 'is-hint': !(viewMode === 'items' && sortBy === 'persen') }">{{ viewMode === 'items' && sortBy === 'persen' ? (sortDir === 'asc' ? '↑' : '↓') : '↕' }}</span>
                                                        </button>
                                                    </th>
                                                    <th class="ag-num ag-sisa-col" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'sisa' }" title="Pagu dikurangi realisasi kumulatif">
                                                        <button type="button" class="ag-sort-th is-right" :class="{ 'is-sorted': viewMode === 'items' && sortBy === 'sisa' }" @click="toggleSort('sisa')">
                                                            Sisa
                                                            <span class="ag-sort-arrow" :class="{ 'is-hint': !(viewMode === 'items' && sortBy === 'sisa') }">{{ viewMode === 'items' && sortBy === 'sisa' ? (sortDir === 'asc' ? '↑' : '↓') : '↕' }}</span>
                                                        </button>
                                                    </th>
                                                </tr>
                                            </thead>
                                            <TransitionGroup
                                                tag="tbody"
                                                :name="viewMode === 'items' && displayRows.length <= 40 ? 'ag-row-move' : ''"
                                                @mouseleave="hoveredParentKey = ''"
                                            >
                                                <tr v-if="displayRows.length === 0" key="empty-state-row">
                                                    <td colspan="6" class="ag-empty-cell">
                                                        <div class="ag-empty-rich">
                                                            <Icon name="search" :size="20" />
                                                            <span>
                                                                <template v-if="search.trim()">Tidak ditemukan pos untuk <strong>"{{ search.trim() }}"</strong>.</template>
                                                                <template v-else>Tidak ada pos anggaran yang cocok dengan filter.</template>
                                                            </span>
                                                            <button v-if="hasActiveFilter" type="button" class="ag-btn ag-btn-soft ag-btn-sm" @click="resetAllFilters">Reset semua filter</button>
                                                        </div>
                                                    </td>
                                                </tr>
                                                <template v-for="(row, rIdx) in displayRows" :key="nodeKey(row)">
                                                <tr
                                                    :data-parent-key="isParentLevel(row.level) && (row.level === 'program' || row.level === 'suboutput') ? nodeKey(row) : null"
                                                    :data-parent-label="isParentLevel(row.level) && (row.level === 'program' || row.level === 'suboutput') ? row.uraian : null"
                                                    class="ag-row"
                                                    :class="[
                                                        `is-lvl-${row.level}`,
                                                        {
                                                            'is-over': row.sisa < 0 || row.persen > 100,
                                                            'is-pinned': pinnedKeys.has(nodeKey(row)),
                                                            'is-group-lit': litChildKeys.has(nodeKey(row)),
                                                            'is-just-copied': justCopiedKey === nodeKey(row),
                                                            'is-expandable': row.level === 'item',
                                                            'is-expanded-row': row.level === 'item' && expandedRowKey === nodeKey(row),
                                                            'is-stagger': rIdx < 12
                                                        }
                                                    ]"
                                                    :style="rIdx < 12 ? { '--row-idx': rIdx } : null"
                                                    :tabindex="row.level === 'item' ? 0 : undefined"
                                                    :aria-expanded="row.level === 'item' ? (expandedRowKey === nodeKey(row)) : undefined"
                                                    @mouseenter="isParentLevel(row.level) ? (hoveredParentKey = nodeKey(row)) : null"
                                                    @click="row.level === 'item' && toggleRowExpand(row)"
                                                    @keydown.enter.self="row.level === 'item' && toggleRowExpand(row)"
                                                    @keydown.space.self.prevent="row.level === 'item' && toggleRowExpand(row)"
                                                    @dblclick="row.level === 'item' && copyRow(row)"
                                                >
                                                    <td
                                                        class="ag-col-uraian"
                                                        :class="{
                                                            'is-clickable-parent': viewMode === 'tree' && !hasActiveFilter && isParentLevel(row.level),
                                                            'is-sorted-col': viewMode === 'items' && sortBy === 'uraian'
                                                        }"
                                                        @click="viewMode === 'tree' && !hasActiveFilter && isParentLevel(row.level) && toggleNode(row)"
                                                    >
                                                        <div
                                                            class="ag-uraian-cell"
                                                            :class="{ 'has-tree-guide': viewMode === 'tree' && !hasActiveFilter && rowIndentPx(row) > 0 }"
                                                            :style="rowIndentPx(row) ? { paddingLeft: `${rowIndentPx(row)}px` } : null"
                                                        >
                                                            <input
                                                                v-if="row.level === 'item'"
                                                                type="checkbox"
                                                                class="ag-pin-chk"
                                                                :class="{ 'is-any-pinned': pinnedKeys.size > 0 }"
                                                                :checked="pinnedKeys.has(nodeKey(row))"
                                                                aria-label="Pilih item untuk subtotal sementara"
                                                                @click.stop="togglePin(row)"
                                                            />
                                                            <button
                                                                v-if="viewMode === 'tree' && !hasActiveFilter && isParentLevel(row.level)"
                                                                type="button"
                                                                class="ag-expand-btn"
                                                                :aria-label="collapsedKeys.has(nodeKey(row)) ? 'Buka cabang' : 'Tutup cabang'"
                                                                @click.stop="toggleNode(row)"
                                                            >
                                                                <Icon name="chevronRight" :size="13" class="ag-chev-rot" :class="{ 'is-expanded': !collapsedKeys.has(nodeKey(row)) }" />
                                                            </button>
                                                            <span v-else class="ag-expand-spacer" />

                                                            <div class="ag-uraian-text">
                                                                <div class="ag-uraian-inline">
                                                                    <span v-if="activeDipa === 'all' && row.dipaKode" class="ag-dipa-tag" :class="`is-d${row.dipaKode}`">{{ row.dipaKode }}</span>
                                                                    <span v-if="!compactWrappers && row.level !== 'item'" class="ag-lvl-pill" :class="`is-lvl-${row.level}`">{{ levelLabel(row.level) }}</span>
                                                                    <span class="ag-uraian-label">
                                                                        <template v-for="(tok, ti) in highlightMatches(row.uraian, search)" :key="ti">
                                                                            <mark v-if="tok.match" class="ag-mark">{{ tok.text }}</mark>
                                                                            <template v-else>{{ tok.text }}</template>
                                                                        </template>
                                                                    </span>
                                                                    <span v-if="viewMode === 'tree' && !hasActiveFilter && collapsedKeys.has(nodeKey(row)) && descendantCountMap.get(nodeKey(row))" class="ag-collapsed-count">
                                                                        +{{ descendantCountMap.get(nodeKey(row)) }}
                                                                    </span>
                                                                    <span
                                                                        v-if="row.level === 'item' && itemStatusBadge(row, period?.bulan)"
                                                                        class="ag-item-status-tag"
                                                                        :class="`is-${itemStatusBadge(row, period?.bulan).tone}`"
                                                                        :title="itemStatusBadge(row, period?.bulan).title"
                                                                    >
                                                                        {{ itemStatusBadge(row, period?.bulan).label }}
                                                                    </span>
                                                                </div>
                                                                <div class="ag-row-sub">
                                                                    <span v-if="row.code" class="ag-code-mono" :title="row.level === 'akun' ? distinctAkunHint(row.code, row.uraian) || undefined : undefined">
                                                                        {{ row.code }}<template v-if="row.level === 'akun' && distinctAkunHint(row.code, row.uraian)"> · {{ distinctAkunHint(row.code, row.uraian) }}</template>
                                                                    </span>
                                                                    <span v-if="(viewMode === 'items' || hasActiveFilter) && row.breadcrumb" class="ag-breadcrumb">
                                                                        <template v-for="(tok, ti) in highlightMatches(row.breadcrumb, search)" :key="ti">
                                                                            <mark v-if="tok.match" class="ag-mark">{{ tok.text }}</mark>
                                                                            <template v-else>{{ tok.text }}</template>
                                                                        </template>
                                                                    </span>
                                                                </div>
                                                                <p
                                                                    v-if="row.level === 'item' && (statusFilter === 'priority' || statusFilter === 'over') && describePriorityReason(row, period?.bulan)"
                                                                    class="ag-priority-reason"
                                                                    :class="`is-${classifyPriorityCategory(row, period?.bulan) || 'warn'}`"
                                                                >
                                                                    {{ describePriorityReason(row, period?.bulan) }}
                                                                </p>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td class="ag-num" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'pagu' }">
                                                        <span class="ag-rp-pre">{{ splitRupiahPrefix(row.pagu).prefix }}</span> {{ splitRupiahPrefix(row.pagu).digits }}
                                                    </td>
                                                    <td class="ag-num" :class="{ 'is-active-month': row.realisasiBulanIni > 0, 'is-sorted-col': viewMode === 'items' && sortBy === 'realisasiBulanIni' }">
                                                        <template v-if="Number(row.realisasiBulanIni || 0) !== 0">
                                                            <span class="ag-rp-pre">{{ splitRupiahPrefix(row.realisasiBulanIni).prefix }}</span> {{ splitRupiahPrefix(row.realisasiBulanIni).digits }}
                                                        </template>
                                                        <span v-else class="ag-zero-dash">—</span>
                                                    </td>
                                                    <td class="ag-num ag-has-exact" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'realisasiSd' }" :data-exact="row.level === 'item' ? rowDetailTooltip(row) : undefined">
                                                        <strong><span class="ag-rp-pre">{{ splitRupiahPrefix(row.realisasiSd).prefix }}</span> {{ splitRupiahPrefix(row.realisasiSd).digits }}</strong>
                                                    </td>
                                                    <td class="ag-pct-col" :class="{ 'is-sorted-col': viewMode === 'items' && sortBy === 'persen' }">
                                                        <div class="ag-pct-cell">
                                                            <span class="ag-pct-text" :class="`is-${realizationTone(row.persen, row.sisa)}`">
                                                                {{ formatPersen(row.persen) }}
                                                            </span>
                                                            <span class="ag-mini-bar" aria-hidden="true">
                                                                <span
                                                                    class="ag-mini-bar-fill"
                                                                    :class="`is-${realizationTone(row.persen, row.sisa)}`"
                                                                    :style="{ width: `${Math.min(100, Math.max(0, row.persen || 0))}%` }"
                                                                />
                                                                <span
                                                                    v-if="drawerTargetPct !== null"
                                                                    class="ag-mini-target"
                                                                    :style="{ left: `${Math.min(98, Math.max(2, drawerTargetPct))}%` }"
                                                                    aria-hidden="true"
                                                                />
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td class="ag-num ag-sisa-col" :class="{ 'is-danger-num': row.sisa < 0, 'is-sorted-col': viewMode === 'items' && sortBy === 'sisa' }">
                                                        <span v-if="Number(row.sisa || 0) === 0 && Number(row.pagu || 0) > 0 && Number(row.realisasiSd || 0) >= Number(row.pagu || 0)" class="ag-lunas-tag">Lunas</span>
                                                        <span v-else-if="Number(row.sisa || 0) === 0 && Number(row.pagu || 0) === 0" class="ag-zero-dash">—</span>
                                                        <template v-else>
                                                            <span class="ag-rp-pre">{{ splitRupiahPrefix(row.sisa).prefix }}</span> {{ splitRupiahPrefix(row.sisa).digits }}
                                                        </template>

                                                        <button
                                                            type="button"
                                                            class="ag-row-copy-btn ag-floating-copy"
                                                            :class="{ 'is-copied': copiedKey === nodeKey(row) }"
                                                            :title="copiedKey === nodeKey(row) ? 'Disalin!' : 'Salin baris ini'"
                                                            :aria-label="copiedKey === nodeKey(row) ? 'Baris disalin' : 'Salin baris ini'"
                                                            @click.stop="copyRow(row)"
                                                        >
                                                            <Icon :name="copiedKey === nodeKey(row) ? 'check' : 'copy'" :size="13" />
                                                        </button>
                                                    </td>
                                                </tr>
                                                <tr
                                                    v-if="row.level === 'item' && expandedRowKey === nodeKey(row)"
                                                    :key="`exp-${nodeKey(row)}`"
                                                    class="ag-row-detail-tr"
                                                >
                                                    <td colspan="6" class="ag-row-detail-td">
                                                        <div class="ag-row-detail-panel">
                                                            <div class="ag-rd-item">
                                                                <span class="ag-rd-lbl">s.d. Bulan Lalu</span>
                                                                <strong>{{ formatRupiah(row.realisasiLalu) }}</strong>
                                                            </div>
                                                            <div class="ag-rd-item">
                                                                <span class="ag-rd-lbl">Pencairan Bulan Ini</span>
                                                                <strong class="is-accent-text">{{ formatRupiah(row.realisasiBulanIni) }}</strong>
                                                            </div>
                                                            <div class="ag-rd-item">
                                                                <span class="ag-rd-lbl">Porsi &amp; Target</span>
                                                                <strong>
                                                                    {{ formatShareOfDipa(row.pagu, summary.pagu) }} dari DIPA
                                                                    <span class="ag-rd-status" :class="`is-${computeItemTargetStatus(row, period?.bulan, period?.isAnnualSummary).tone}`">
                                                                        · {{ computeItemTargetStatus(row, period?.bulan, period?.isAnnualSummary).label }}
                                                                    </span>
                                                                </strong>
                                                            </div>
                                                            <div class="ag-rd-actions">
                                                                <button type="button" class="ag-btn ag-btn-soft ag-btn-sm" @click.stop="copyItemBrief(row)">
                                                                    <Icon name="copy" :size="13" />
                                                                    <span>Salin Arahan WA</span>
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                                </template>
                                            </TransitionGroup>
                                            <tfoot>
                                                <tr class="ag-tfoot-row" :class="{ 'is-pinned-total': footerTotals.isPinned }">
                                                    <td class="ag-col-uraian">
                                                        <strong>{{ footerTotals.label }}</strong>
                                                        <span v-if="footerTargetStatus" class="ag-tfoot-target" :class="`is-${footerTargetStatus.tone}`">
                                                            · {{ footerTargetStatus.label }}
                                                        </span>
                                                        <button v-if="footerTotals.isPinned" type="button" class="ag-link-btn ag-unpin-btn" @click="clearPins">Batal pilih</button>
                                                    </td>
                                                    <td class="ag-num"><strong><span class="ag-rp-pre">{{ splitRupiahPrefix(footerTotals.pagu).prefix }}</span> {{ splitRupiahPrefix(footerTotals.pagu).digits }}</strong></td>
                                                    <td class="ag-num"><strong><span class="ag-rp-pre">{{ splitRupiahPrefix(footerTotals.realisasiBulanIni).prefix }}</span> {{ splitRupiahPrefix(footerTotals.realisasiBulanIni).digits }}</strong></td>
                                                    <td class="ag-num"><strong><span class="ag-rp-pre">{{ splitRupiahPrefix(footerTotals.realisasiSd).prefix }}</span> {{ splitRupiahPrefix(footerTotals.realisasiSd).digits }}</strong></td>
                                                    <td class="ag-pct-col">
                                                        <span class="ag-pct-text" :class="`is-${realizationTone(footerTotals.persen, footerTotals.sisa)}`">
                                                            {{ formatPersen(footerTotals.persen) }}
                                                        </span>
                                                    </td>
                                                    <td class="ag-num ag-sisa-col" :class="{ 'is-danger-num': footerTotals.sisa < 0 }"><strong><span class="ag-rp-pre">{{ splitRupiahPrefix(footerTotals.sisa).prefix }}</span> {{ splitRupiahPrefix(footerTotals.sisa).digits }}</strong></td>
                                                </tr>
                                            </tfoot>
                                        </table>
                                    </div>
                                </Transition>

                                <!-- Mobile Card List -->
                                <div class="ag-mobile-list" @scroll.passive="onListScroll">
                                    <div v-if="displayRows.length === 0" class="ag-empty">
                                        Tidak ada pos anggaran yang cocok dengan pencarian.
                                        <button v-if="hasActiveFilter" type="button" class="ag-link-btn ag-empty-reset" @click="resetAllFilters">Reset filter</button>
                                    </div>
                                    <div
                                        v-for="row in displayRows"
                                        :key="`mob-${nodeKey(row)}`"
                                        class="ag-mob-row"
                                        :class="[
                                            `is-lvl-${row.level}`,
                                            {
                                                'is-over': row.sisa < 0 || row.persen > 100,
                                                'is-child-card': viewMode === 'tree' && !hasActiveFilter && (row.level === 'item' || row.level === 'akun'),
                                                'is-just-copied': justCopiedKey === nodeKey(row),
                                                'is-mob-expanded': row.level === 'item' && expandedRowKey === nodeKey(row)
                                            }
                                        ]"
                                        @click="row.level === 'item' && toggleRowExpand(row)"
                                    >
                                        <div
                                            class="ag-mob-top"
                                            @click="viewMode === 'tree' && !hasActiveFilter && isParentLevel(row.level) && toggleNode(row)"
                                        >
                                            <div class="ag-mob-title-wrap">
                                                <button
                                                    v-if="viewMode === 'tree' && !hasActiveFilter && isParentLevel(row.level)"
                                                    type="button"
                                                    class="ag-expand-btn"
                                                    :aria-label="collapsedKeys.has(nodeKey(row)) ? 'Buka cabang' : 'Tutup cabang'"
                                                    @click.stop="toggleNode(row)"
                                                >
                                                    <Icon name="chevronRight" :size="14" class="ag-chev-rot" :class="{ 'is-expanded': !collapsedKeys.has(nodeKey(row)) }" />
                                                </button>
                                                <span v-if="activeDipa === 'all' && row.dipaKode" class="ag-dipa-tag" :class="`is-d${row.dipaKode}`">{{ row.dipaKode }}</span>
                                                <span v-if="!compactWrappers && row.level !== 'item'" class="ag-lvl-pill" :class="`is-lvl-${row.level}`">{{ levelLabel(row.level) }}</span>
                                                <span v-if="row.code" class="ag-code-mono">{{ row.code }}</span>
                                            </div>
                                            <div class="ag-mob-right-acts">
                                                <span class="ag-pct-text" :class="`is-${realizationTone(row.persen, row.sisa)}`">{{ formatPersen(row.persen) }}</span>
                                                <button type="button" class="ag-row-copy-btn is-visible" :class="{ 'is-copied': copiedKey === nodeKey(row) }" aria-label="Salin baris" @click.stop="copyRow(row)">
                                                    <Icon :name="copiedKey === nodeKey(row) ? 'check' : 'copy'" :size="13" />
                                                </button>
                                            </div>
                                        </div>
                                        <div class="ag-mob-label">
                                            <template v-for="(tok, ti) in highlightMatches(row.uraian, search)" :key="ti">
                                                <mark v-if="tok.match" class="ag-mark">{{ tok.text }}</mark>
                                                <template v-else>{{ tok.text }}</template>
                                            </template>
                                            <span
                                                v-if="row.level === 'item' && itemStatusBadge(row, period?.bulan)"
                                                class="ag-item-status-tag"
                                                :class="`is-${itemStatusBadge(row, period?.bulan).tone}`"
                                            >
                                                {{ itemStatusBadge(row, period?.bulan).label }}
                                            </span>
                                        </div>
                                        <div class="ag-mini-bar" aria-hidden="true">
                                            <span
                                                class="ag-mini-bar-fill"
                                                :class="`is-${realizationTone(row.persen, row.sisa)}`"
                                                :style="{ width: `${Math.min(100, Math.max(0, row.persen || 0))}%` }"
                                            />
                                            <span
                                                v-if="drawerTargetPct !== null"
                                                class="ag-mini-target"
                                                :style="{ left: `${Math.min(98, Math.max(2, drawerTargetPct))}%` }"
                                                aria-hidden="true"
                                            />
                                        </div>
                                        <div class="ag-mob-nums">
                                            <span class="ag-mob-num-main">Terserap <strong>{{ formatRupiah(row.realisasiSd) }}</strong></span>
                                            <span class="ag-mob-num-pagu">Pagu {{ formatRupiah(row.pagu) }}</span>
                                            <span v-if="Number(row.sisa || 0) === 0 && Number(row.pagu || 0) > 0 && Number(row.realisasiSd || 0) >= Number(row.pagu || 0)" class="ag-mob-num-sisa ag-lunas-tag">Lunas</span>
                                            <span v-else class="ag-mob-num-sisa" :class="{ 'is-danger-num': row.sisa < 0 }">Sisa {{ formatRupiah(row.sisa) }}</span>
                                        </div>
                                        <p
                                            v-if="row.level === 'item' && (statusFilter === 'priority' || statusFilter === 'over') && describePriorityReason(row, period?.bulan)"
                                            class="ag-priority-reason"
                                            :class="`is-${classifyPriorityCategory(row, period?.bulan) || 'warn'}`"
                                        >
                                            {{ describePriorityReason(row, period?.bulan) }}
                                        </p>
                                        <div v-if="row.level === 'item'" class="ag-mob-detail-collapse" :class="{ 'is-open': expandedRowKey === nodeKey(row) }">
                                            <div class="ag-mob-detail-inner">
                                                <div class="ag-mob-detail-grid">
                                                    <span>Lalu: <strong>{{ formatRupiahCompact(row.realisasiLalu) }}</strong></span>
                                                    <span>Bln ini: <strong>{{ formatRupiahCompact(row.realisasiBulanIni) }}</strong></span>
                                                    <span :class="`is-${computeItemTargetStatus(row, period?.bulan, period?.isAnnualSummary).tone}`">{{ computeItemTargetStatus(row, period?.bulan, period?.isAnnualSummary).label }}</span>
                                                </div>
                                                <button type="button" class="ag-btn ag-btn-soft ag-btn-sm" @click.stop="copyItemBrief(row)">
                                                    <Icon name="copy" :size="12" />
                                                    <span>Salin Arahan WA</span>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <!-- Mobile Sticky Bottom Total Bar (#53) -->
                                <div class="ag-mob-sticky-total">
                                    <span class="ag-mob-st-lbl">
                                        {{ footerTotals.label }}
                                        <small v-if="footerTargetStatus" class="ag-mob-st-target" :class="`is-${footerTargetStatus.tone}`">
                                            {{ footerTargetStatus.label }}
                                        </small>
                                    </span>
                                    <span class="ag-mob-st-val">
                                        <strong>{{ formatRupiah(footerTotals.realisasiSd) }}</strong>
                                        <span class="ag-pct-text" :class="`is-${realizationTone(footerTotals.persen, footerTotals.sisa)}`">{{ formatPersen(footerTotals.persen) }}</span>
                                    </span>
                                </div>
                            </template>

                            <!-- OMSPAN Summary -->
                            <template v-else>
                                <div class="ag-omspan-scroll" @scroll.passive="onListScroll">
                                    <div class="ag-info-note">
                                        {{ buildOmspanPlainExplanation(period?.label || '') }}
                                    </div>

                                                    <div v-for="sec in omspanSections" :key="sec.kode" class="ag-omspan-block">
                                        <div class="ag-omspan-head">
                                            <h3 class="ag-omspan-title">{{ sec.label }}</h3>
                                            <button
                                                v-if="hiddenOmspanCount(sec.omspanBreakdown) > 0"
                                                type="button"
                                                class="ag-subtle-toggle"
                                                @click="showZeroOmspan = !showZeroOmspan"
                                            >
                                                {{ showZeroOmspan ? 'Sembunyikan Rp 0' : `Tampilkan pos Rp 0 (+${hiddenOmspanCount(sec.omspanBreakdown)})` }}
                                            </button>
                                        </div>
                                        <div class="ag-table-wrap">
                                            <table class="ag-table">
                                                <thead>
                                                    <tr>
                                                        <th>Jenis Belanja</th>
                                                        <th class="ag-num">Pagu</th>
                                                        <th class="ag-num">Terealisasi</th>
                                                        <th class="ag-pct-col">%</th>
                                                        <th class="ag-num">Sisa</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    <tr
                                                        v-for="col in visibleOmspanCols(sec.omspanBreakdown)"
                                                        :key="col.key"
                                                        class="ag-row"
                                                        :class="{ 'is-lvl-program': col.key === 'total' }"
                                                    >
                                                        <td><strong>{{ col.label }}</strong></td>
                                                        <td class="ag-num">
                                                            <template v-if="Number(sec.omspanBreakdown[col.key]?.pagu || 0) !== 0">{{ formatRupiah(sec.omspanBreakdown[col.key]?.pagu) }}</template>
                                                            <span v-else class="ag-zero-dash">—</span>
                                                        </td>
                                                        <td class="ag-num">
                                                            <template v-if="Number(sec.omspanBreakdown[col.key]?.realisasi || 0) !== 0">{{ formatRupiah(sec.omspanBreakdown[col.key]?.realisasi) }}</template>
                                                            <span v-else class="ag-zero-dash">—</span>
                                                        </td>
                                                        <td class="ag-pct-col">
                                                            <div class="ag-pct-cell">
                                                                <span class="ag-pct-text" :class="`is-${realizationTone(sec.omspanBreakdown[col.key]?.persen, sec.omspanBreakdown[col.key]?.sisa)}`">
                                                                    {{ formatPersen(sec.omspanBreakdown[col.key]?.persen) }}
                                                                </span>
                                                                <span class="ag-mini-bar" aria-hidden="true">
                                                                    <span
                                                                        class="ag-mini-bar-fill"
                                                                        :class="`is-${realizationTone(sec.omspanBreakdown[col.key]?.persen, sec.omspanBreakdown[col.key]?.sisa)}`"
                                                                        :style="{ width: `${Math.min(100, Math.max(0, sec.omspanBreakdown[col.key]?.persen || 0))}%` }"
                                                                    />
                                                                </span>
                                                            </div>
                                                        </td>
                                                        <td class="ag-num">
                                                            <template v-if="Number(sec.omspanBreakdown[col.key]?.sisa || 0) !== 0">{{ formatRupiah(sec.omspanBreakdown[col.key]?.sisa) }}</template>
                                                            <span v-else class="ag-zero-dash">—</span>
                                                        </td>
                                                    </tr>
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                </div>
                            </template>
                        </template>
                    </div>
                </div>
            </div>
        </Transition>
    </Teleport>
</template>
