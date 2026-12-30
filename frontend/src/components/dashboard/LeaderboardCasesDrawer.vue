<script setup>
import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue'
import { getJudgeLeaderboardCases, getPaniteraLeaderboardCases } from '../../lib/api'
import { formatPersonName, formatPartyText, splitPersonNameAndTitles, formatIsoDay } from '../../lib/sicepuFormat'
import {
    getPersonInitials,
    resolveJudgePhotoUrl,
    resolveOfficialFullName,
    resolvePaniteraPhotoUrl
} from '../../lib/judgePhotos'
import { useCopyText } from '../../composables/useCopyText'
import Icon from '../Icon.vue'
import TacticalEmptyArt from '../art/TacticalEmptyArt.vue'
import SiCepuStaffAvatar from '../sicepu/SiCepuStaffAvatar.vue'

const props = defineProps({
    open: { type: Boolean, default: false },
    mode: { type: String, default: 'hakim' },
    person: { type: Object, default: null },
    initialFilter: { type: String, default: 'all' },
    initialStatus: { type: String, default: 'all' },
    period: { type: Object, required: true },
    periodLabel: { type: String, default: '' },
    jenisFilter: { type: String, default: 'Semua' },
    activeOnly: { type: Boolean, default: false }
})

const emit = defineEmits(['close', 'open-case', 'jump-person'])

const { copiedKey, copyText } = useCopyText()
const bodyRef = ref(null)
const activeFilter = ref('all')
const statusFilter = ref('all')
const searchQuery = ref('')
const loading = ref(false)
const error = ref('')
const payload = ref(null)
const photoFailed = ref(false)
const photoLoaded = ref(false)
const bodyScrolled = ref(false)
const scrollProgress = ref(0)
const showScrollTop = ref(false)
const focusedIdx = ref(-1)
let reqSeq = 0

// #29 Mobile drag-to-dismiss state
const dragY = ref(0)
const isDragging = ref(false)
let touchStartY = 0
function onSheetTouchStart(e) {
    if (window.innerWidth > 768) return
    touchStartY = e.touches?.[0]?.clientY ?? 0
    isDragging.value = true
}
function onSheetTouchMove(e) {
    if (!isDragging.value) return
    const dy = (e.touches?.[0]?.clientY ?? touchStartY) - touchStartY
    dragY.value = dy > 0 ? dy : 0
}
function onSheetTouchEnd() {
    if (!isDragging.value) return
    isDragging.value = false
    if (dragY.value > 80) {
        dragY.value = 0
        emit('close')
    } else {
        dragY.value = 0
    }
}

const JUDGE_ROLE_TABS = [
    { key: 'all', label: 'Semua' },
    { key: 'ketua', label: 'Ketua' },
    { key: 'tunggal', label: 'Tunggal' },
    { key: 'anggota1', label: 'Anggota 1' },
    { key: 'anggota2', label: 'Anggota 2' }
]

const PP_CAT_TABS = [
    { key: 'all', label: 'Semua' },
    { key: 'pidana', label: 'Pidana' },
    { key: 'perdata', label: 'Perdata' },
    { key: 'perikanan', label: 'Perikanan' },
    { key: 'aktif', label: 'Aktif' }
]

const STATUS_OPTIONS = ['all', 'active', 'finalized']

const ROLE_LABELS = {
    ketua: 'Ketua',
    tunggal: 'Tunggal',
    anggota1: 'Anggota 1',
    anggota2: 'Anggota 2',
    panitera: 'PP'
}

const tabs = computed(() => {
    const counts = payload.value?.counts || {}
    const base = props.mode === 'panitera'
        ? (props.activeOnly
            ? [
                { key: 'all', label: 'Semua' },
                { key: 'pidana', label: 'Pidana' },
                { key: 'perdata', label: 'Perdata' },
                { key: 'perikanan', label: 'Perikanan' }
            ]
            : PP_CAT_TABS)
        : JUDGE_ROLE_TABS
    const mapped = base
        .map(tab => ({ ...tab, count: counts[tab.key] ?? 0 }))
        .filter(tab => !(props.mode === 'panitera' && tab.key === 'perikanan' && tab.count === 0 && activeFilter.value !== 'perikanan'))
    if ((counts.replaced || 0) > 0 || activeFilter.value === 'replaced') {
        mapped.push({ key: 'replaced', label: 'Pengganti', count: counts.replaced ?? 0 })
    }
    return mapped
})

const statusIdx = computed(() => Math.max(0, STATUS_OPTIONS.indexOf(statusFilter.value)))

const personOfficialName = computed(() => {
    const raw = props.person?.nama || payload.value?.hakim?.hakim_nama || payload.value?.panitera?.panitera_nama || ''
    return resolveOfficialFullName(raw, props.mode === 'panitera' ? 'panitera' : 'hakim')
})

const personNameParts = computed(() => splitPersonNameAndTitles(personOfficialName.value))
const personInitials = computed(() => getPersonInitials(props.person?.nama || personOfficialName.value))

function normalizeCompareName(raw) {
    return String(raw || '').split(',')[0].replace(/\./g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
}
const activePersonKey = computed(() => normalizeCompareName(personOfficialName.value))
function isSelfMember(memberName) {
    const key = normalizeCompareName(memberName)
    return Boolean(key && activePersonKey.value && key === activePersonKey.value)
}

const personPhotoUrl = computed(() => {
    if (photoFailed.value || !props.person?.nama) return null
    return props.mode === 'panitera'
        ? resolvePaniteraPhotoUrl(props.person.nama, import.meta.env.BASE_URL)
        : resolveJudgePhotoUrl(props.person.nama, import.meta.env.BASE_URL)
})

const hasLinkedCases = computed(() => (payload.value?.linked_count || 0) > 0)
const totalInTab = computed(() => (payload.value?.cases || []).length)

const headerRatio = computed(() => {
    const active = payload.value?.counts?.active ?? 0
    const finalized = payload.value?.counts?.finalized ?? 0
    const total = active + finalized
    if (!total) return null
    return {
        active,
        finalized,
        activePct: Math.round((active / total) * 100),
        finalizedPct: Math.round((finalized / total) * 100)
    }
})

const filteredCases = computed(() => {
    const list = payload.value?.cases || []
    const q = searchQuery.value.trim().toLowerCase()
    if (!q) return list
    return list.filter(item => {
        const haystack = [
            item.nomor_perkara,
            item.klasifikasi,
            item.para_pihak,
            item.jenis_perkara,
            item.sipp_status,
            item.majelis?.ketua,
            item.majelis?.tunggal,
            item.majelis?.anggota1,
            item.majelis?.anggota2,
            item.majelis?.panitera
        ].filter(Boolean).join(' ').toLowerCase()
        return haystack.includes(q)
    })
})

// #2 Accurate appeal vs running vs finalized badge styling (no green pulse on appeals!)
function statusTone(item) {
    if (item.case_stage === 'appeal') return 'is-appeal'
    const text = String(item.sipp_status || '').toLowerCase()
    if (/banding|kasasi|\bpk\b|peninjauan kembali/.test(text)) return 'is-appeal'
    if (item.case_stage === 'running' || item.is_active === true) return 'is-active'
    if (text.includes('minutasi') || text.includes('putusan')) return 'is-done'
    return 'is-neutral'
}
function isCaseRunning(item) {
    if (item.case_stage) return item.case_stage === 'running'
    return item.is_active === true && !/banding|kasasi/i.test(String(item.sipp_status || ''))
}

function jenisTone(jenis) {
    const lower = String(jenis || '').toLowerCase()
    if (lower === 'pidana') return 'is-pidana'
    if (lower === 'perdata') return 'is-perdata'
    if (lower === 'perikanan') return 'is-perikanan'
    return 'is-lainnya'
}

function cardAccentClass(item) {
    if (item.replaced) return 'is-accent-replaced'
    const lower = String(item.jenis_perkara || '').toLowerCase()
    if (lower === 'pidana') return 'is-accent-pidana'
    if (lower === 'perdata') return 'is-accent-perdata'
    if (lower === 'perikanan') return 'is-accent-perikanan'
    return ''
}

// #1 Never show redundant 'PP' badge inside PP drawer; hide matching role badge inside role tab
function visibleRoles(item) {
    if (props.mode === 'panitera') return []
    return (item.roles || []).filter(r => activeFilter.value !== r)
}
function shouldShowJenisBadge(item) {
    if (props.mode === 'panitera' && activeFilter.value === item.category_key) return false
    if (props.mode === 'hakim' && props.jenisFilter === item.jenis_perkara) return false
    return Boolean(item.jenis_perkara)
}

// #6 Enhanced Title Case formatting for residual ALL-CAPS alias/bin blocks
const KEEP_ACRONYMS = new Set(['SH', 'S.H.', 'MH', 'M.H.', 'PT', 'CV', 'UD', 'Tbk', 'RI', 'PN', 'KPK', 'TNI', 'POLRI', 'Alm', 'A.Md.', 'A.B.', 'S.E.', 'S.Sos.'])
const LOWER_CONNECTORS = new Set(['alias', 'als', 'bin', 'binti', 'dan', 'atau', 'cs', 'dkk'])
function smartTitleWord(word) {
    if (KEEP_ACRONYMS.has(word) || KEEP_ACRONYMS.has(word.toUpperCase())) return word
    const clean = word.replace(/[^A-Za-z]/g, '')
    if (clean.length >= 2 && clean === clean.toUpperCase()) {
        const lower = word.toLowerCase()
        if (LOWER_CONNECTORS.has(lower)) return lower
        return lower.replace(/[a-z]/, ch => ch.toUpperCase())
    }
    if (LOWER_CONNECTORS.has(word.toLowerCase())) return word.toLowerCase()
    return word
}
function partyFormatted(raw) {
    const base = formatPartyText(String(raw || ''))
        .replace(/\s*\n+\s*/g, ' · ')
        .replace(/\s{2,}/g, ' ')
        .trim()
    if (!base) return ''
    return base.split(' ').map(smartTitleWord).join(' ')
}

// #7 Explicit replacement attribution ("Digantikan oleh: ...")
function replacedByName(item) {
    if (!item?.replaced || !item.majelis) return null
    if (props.mode === 'panitera') {
        const candidate = item.majelis.panitera
        return candidate && !isSelfMember(candidate) ? compactMemberName(candidate, 'panitera') : null
    }
    const roleKey = item.roles?.[0]
    if (roleKey && item.majelis[roleKey] && !isSelfMember(item.majelis[roleKey])) {
        return compactMemberName(item.majelis[roleKey], 'hakim')
    }
    return null
}

function majelisEntries(item) {
    const majelis = item?.majelis
    const ids = item?.majelis_ids || {}
    if (!majelis) return []
    const list = []
    if (majelis.ketua) list.push({ key: 'ketua', label: 'K', roleTitle: 'Hakim Ketua', name: majelis.ketua, id: ids.ketua ?? null, avatarRole: 'hakim' })
    if (majelis.tunggal) list.push({ key: 'tunggal', label: 'T', roleTitle: 'Hakim Tunggal', name: majelis.tunggal, id: ids.tunggal ?? null, avatarRole: 'hakim' })
    if (majelis.anggota1) list.push({ key: 'a1', label: 'A1', roleTitle: 'Hakim Anggota 1', name: majelis.anggota1, id: ids.anggota1 ?? null, avatarRole: 'hakim' })
    if (majelis.anggota2) list.push({ key: 'a2', label: 'A2', roleTitle: 'Hakim Anggota 2', name: majelis.anggota2, id: ids.anggota2 ?? null, avatarRole: 'hakim' })
    if (majelis.panitera) list.push({ key: 'pp', label: 'PP', roleTitle: 'Panitera Pengganti', name: majelis.panitera, id: ids.panitera ?? null, avatarRole: 'panitera' })
    return list
}

function compactMemberName(raw, role) {
    const official = resolveOfficialFullName(raw, role)
    const { main } = splitPersonNameAndTitles(official)
    const base = main || formatPersonName(raw)
    const words = base.split(/\s+/).filter(Boolean)
    return words.length > 2 ? words.slice(0, 2).join(' ') : base
}

function onJumpMember(member) {
    if (!member?.id || isSelfMember(member.name)) return
    emit('jump-person', { mode: member.avatarRole, id: member.id, nama: member.name })
}

function onBodyScroll(event) {
    const el = event.target
    if (!el) return
    const top = el.scrollTop || 0
    const max = Math.max(1, el.scrollHeight - el.clientHeight)
    bodyScrolled.value = top > 6
    showScrollTop.value = top > 240
    scrollProgress.value = el.scrollHeight > el.clientHeight ? Math.min(1, top / max) : 0
}

function scrollBodyTop() {
    bodyRef.value?.scrollTo({ top: 0, behavior: 'smooth' })
}

async function fetchCases() {
    if (!props.open || !props.person?.id) return
    const current = ++reqSeq
    loading.value = true
    error.value = ''
    focusedIdx.value = -1
    try {
        const params = {
            period: props.period.period,
            year: props.period.year
        }
        if (props.period.period === 'monthly') params.month = props.period.month
        if (props.activeOnly) params.active_only = '1'
        if (statusFilter.value !== 'all') params.status = statusFilter.value

        let response
        if (props.mode === 'panitera') {
            params.panitera_id = props.person.id
            params.category = activeFilter.value
            response = await getPaniteraLeaderboardCases(params)
        } else {
            params.hakim_id = props.person.id
            params.role = activeFilter.value
            if (props.jenisFilter && props.jenisFilter !== 'Semua') params.jenis = props.jenisFilter
            response = await getJudgeLeaderboardCases(params)
        }
        if (current === reqSeq) payload.value = response
    } catch (err) {
        if (current === reqSeq) error.value = err?.message || 'Gagal memuat daftar perkara'
    } finally {
        if (current === reqSeq) loading.value = false
    }
}

function copyCaseList() {
    const items = filteredCases.value
    if (!items.length) return
    const filterLabel = tabs.value.find(t => t.key === activeFilter.value)?.label || 'Semua'
    const header = `${personOfficialName.value} · ${props.periodLabel} (${filterLabel} — ${items.length} perkara)`
    const lines = items.map((item, i) => {
        const num = item.nomor_perkara || `ID #${item.perkara_id}`
        const roles = (item.roles || []).map(r => ROLE_LABELS[r] || r).join('/')
        const status = item.sipp_status || (item.replaced ? 'Diganti' : 'Tercatat')
        return `${i + 1}. ${num} [${roles}] · ${item.jenis_perkara || '-'} · ${status}`
    })
    copyText('lbd-cases', `${header}\n${lines.join('\n')}`)
}

function onOpenCase(item) {
    if (!item?.nomor_perkara) return
    emit('open-case', {
        nomor_perkara: item.nomor_perkara,
        local_id: item.local_id,
        perkara_id: item.perkara_id
    })
}

function onKeydown(event) {
    if (!props.open) return
    if (event.key === 'Escape') {
        event.stopPropagation()
        emit('close')
        return
    }
    const tag = event.target?.tagName
    if (tag && ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return
    const list = filteredCases.value
    if (!list.length) return

    if (event.key === 'ArrowDown') {
        event.preventDefault()
        focusedIdx.value = Math.min(list.length - 1, focusedIdx.value + 1)
        nextTick(() => {
            bodyRef.value?.querySelector(`[data-case-idx="${focusedIdx.value}"]`)?.scrollIntoView({ block: 'nearest' })
        })
    } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        focusedIdx.value = Math.max(0, focusedIdx.value <= 0 ? 0 : focusedIdx.value - 1)
        nextTick(() => {
            bodyRef.value?.querySelector(`[data-case-idx="${focusedIdx.value}"]`)?.scrollIntoView({ block: 'nearest' })
        })
    } else if (event.key === 'Enter' && focusedIdx.value >= 0 && list[focusedIdx.value]) {
        if (tag === 'BUTTON') return
        event.preventDefault()
        onOpenCase(list[focusedIdx.value])
    }
}

function setBodyLock(locked) {
    if (typeof document === 'undefined') return
    document.body.classList.toggle('ns-drawer-open', locked)
}

watch(
    () => [props.open, props.person?.id, props.initialFilter, props.initialStatus, props.mode],
    ([isOpen]) => {
        if (isOpen) {
            activeFilter.value = props.initialFilter || 'all'
            statusFilter.value = props.initialStatus || 'all'
            searchQuery.value = ''
            bodyScrolled.value = false
            scrollProgress.value = 0
            showScrollTop.value = false
            focusedIdx.value = -1
            dragY.value = 0
            photoFailed.value = false
            photoLoaded.value = false
            payload.value = null
            setBodyLock(true)
            fetchCases()
        } else {
            setBodyLock(false)
        }
    },
    { immediate: true }
)

watch([activeFilter, statusFilter], () => {
    if (props.open) {
        bodyScrolled.value = false
        scrollProgress.value = 0
        showScrollTop.value = false
        focusedIdx.value = -1
        if (bodyRef.value) bodyRef.value.scrollTop = 0
        fetchCases()
    }
})

watch(searchQuery, () => {
    focusedIdx.value = -1
})

if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeydown)
}

onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeydown)
    }
    setBodyLock(false)
})
</script>

<template>
    <Teleport to="body">
        <Transition name="lbd-fade">
            <div v-if="open" class="lbd-backdrop" aria-hidden="true" @click="emit('close')" />
        </Transition>
        <Transition name="lbd-slide">
            <aside
                v-if="open"
                class="lbd-drawer"
                :class="{ 'is-dragging': isDragging }"
                :style="dragY ? { transform: `translateY(${dragY}px)` } : null"
                role="dialog"
                aria-modal="true"
                :aria-label="`Rincian perkara ${personOfficialName}`"
            >
                <!-- #29 Swipe-to-dismiss handle & header touch listeners -->
                <div
                    class="lbd-sheet-handle-zone"
                    aria-hidden="true"
                    @touchstart.passive="onSheetTouchStart"
                    @touchmove.passive="onSheetTouchMove"
                    @touchend="onSheetTouchEnd"
                >
                    <div class="lbd-sheet-handle" />
                </div>

                <header
                    class="lbd-header lbd-seq-1"
                    @touchstart.passive="onSheetTouchStart"
                    @touchmove.passive="onSheetTouchMove"
                    @touchend="onSheetTouchEnd"
                >
                    <div class="lbd-identity">
                        <span class="lbd-avatar">
                            <span class="lbd-avatar-initials" aria-hidden="true">{{ personInitials }}</span>
                            <img
                                v-if="personPhotoUrl"
                                :src="personPhotoUrl"
                                :alt="`Foto ${personOfficialName}`"
                                :class="{ 'is-loaded': photoLoaded }"
                                decoding="async"
                                @load="photoLoaded = true"
                                @error="photoFailed = true"
                            />
                        </span>
                        <div class="lbd-identity-text">
                            <p class="lbd-eyebrow">
                                {{ mode === 'panitera' ? 'Panitera Pengganti' : 'Majelis Hakim' }} · {{ periodLabel }}
                            </p>
                            <h3 class="lbd-name">
                                <span class="lbd-name-main">{{ personNameParts.main }}</span><span v-if="personNameParts.titles" class="lbd-name-titles">, {{ personNameParts.titles }}</span>
                            </h3>
                            <div class="lbd-meta-pills">
                                <div v-if="headerRatio" class="lbd-ratio-wrap" :title="`Berjalan ${headerRatio.active} (${headerRatio.activePct}%) · Minutasi ${headerRatio.finalized} (${headerRatio.finalizedPct}%)`">
                                    <span class="lbd-ratio-bar" aria-hidden="true">
                                        <span class="lbd-ratio-active" :style="{ width: `${headerRatio.activePct}%` }" />
                                    </span>
                                    <span class="lbd-ratio-text">{{ headerRatio.active }} berjalan · {{ headerRatio.finalized }} minutasi</span>
                                </div>
                                <span v-if="jenisFilter && jenisFilter !== 'Semua' && mode === 'hakim'" class="lbd-pill">{{ jenisFilter }}</span>
                                <span v-if="!activeOnly" class="lbd-pill is-warn">Termasuk Pengganti</span>
                                <button
                                    type="button"
                                    class="lbd-action-btn is-mobile-inline"
                                    :class="{ 'is-copied': copiedKey === 'lbd-cases' }"
                                    :disabled="!filteredCases.length"
                                    @click="copyCaseList"
                                >
                                    <Icon :name="copiedKey === 'lbd-cases' ? 'check' : 'copy'" :size="12" />
                                    <span>{{ copiedKey === 'lbd-cases' ? 'Tersalin' : 'Salin' }}</span>
                                </button>
                            </div>
                        </div>
                    </div>
                    <div class="lbd-header-actions">
                        <button
                            type="button"
                            class="lbd-action-btn is-desktop-only"
                            :class="{ 'is-copied': copiedKey === 'lbd-cases' }"
                            :disabled="!filteredCases.length"
                            :title="copiedKey === 'lbd-cases' ? 'Daftar tersalin' : 'Salin daftar nomor perkara'"
                            @click="copyCaseList"
                        >
                            <Icon :name="copiedKey === 'lbd-cases' ? 'check' : 'copy'" :size="14" />
                            <span>{{ copiedKey === 'lbd-cases' ? 'Tersalin' : 'Salin Daftar' }}</span>
                        </button>
                        <button type="button" class="lbd-close-btn" aria-label="Tutup rincian perkara" @click="emit('close')">
                            <Icon name="close" :size="16" />
                        </button>
                    </div>
                </header>

                <div class="lbd-controls lbd-seq-2" :class="{ 'is-scrolled': bodyScrolled }">
                    <div class="lbd-tabs" role="tablist" aria-label="Filter peran atau kategori perkara">
                        <button
                            v-for="tab in tabs"
                            :key="tab.key"
                            type="button"
                            role="tab"
                            class="lbd-tab"
                            :class="{ 'is-active': activeFilter === tab.key }"
                            :aria-selected="activeFilter === tab.key"
                            @click="activeFilter = tab.key"
                        >
                            <span>{{ tab.label }}</span>
                            <span class="lbd-tab-count">{{ tab.count }}</span>
                        </button>
                    </div>

                    <div class="lbd-filter-row">
                        <div class="lbd-search-wrap">
                            <Icon name="search" :size="14" class="lbd-search-icon" />
                            <input
                                v-model="searchQuery"
                                type="search"
                                class="lbd-search-input"
                                placeholder="Cari nomor, klasifikasi, atau anggota majelis..."
                            />
                            <span v-if="searchQuery.trim()" class="lbd-match-chip">{{ filteredCases.length }}/{{ totalInTab }}</span>
                        </div>
                        <div v-if="hasLinkedCases" class="lbd-status-pills" role="group" aria-label="Filter status perkara" :style="{ '--status-idx': statusIdx }">
                            <span class="lbd-status-glider" aria-hidden="true" />
                            <button type="button" class="lbd-status-btn" :class="{ 'is-active': statusFilter === 'all' }" @click="statusFilter = 'all'">
                                Semua
                            </button>
                            <button type="button" class="lbd-status-btn" :class="{ 'is-active': statusFilter === 'active' }" @click="statusFilter = 'active'">
                                Berjalan {{ payload?.counts?.active ?? 0 }}
                            </button>
                            <button type="button" class="lbd-status-btn" :class="{ 'is-active': statusFilter === 'finalized' }" @click="statusFilter = 'finalized'">
                                Minutasi {{ payload?.counts?.finalized ?? 0 }}
                            </button>
                        </div>
                    </div>

                    <div class="lbd-scroll-track" aria-hidden="true">
                        <span class="lbd-scroll-fill" :style="{ transform: `scaleX(${scrollProgress})` }" />
                    </div>
                </div>

                <div ref="bodyRef" class="lbd-body lbd-seq-3" @scroll.passive="onBodyScroll">
                    <!-- #16 Quick context bar when viewing Pengganti history -->
                    <div v-if="!loading && activeFilter === 'replaced'" class="lbd-context-bar">
                        <span>Menampilkan riwayat penugasan pengganti / diganti.</span>
                        <button type="button" class="lbd-context-link" @click="activeFilter = 'all'">
                            Lihat penugasan utama →
                        </button>
                    </div>

                    <div v-if="loading" class="lbd-skel-list" role="status" aria-label="Memuat daftar perkara">
                        <div v-for="n in 4" :key="n" class="lbd-skel-card">
                            <span class="ns-shimmer lbd-skel-line is-wide" />
                            <span class="ns-shimmer lbd-skel-line is-mid" />
                            <span class="ns-shimmer lbd-skel-line is-short" />
                        </div>
                    </div>

                    <div v-else-if="error" class="lbd-error" role="alert">
                        <span>{{ error }}</span>
                        <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="fetchCases">Coba lagi</button>
                    </div>

                    <TacticalEmptyArt
                        v-else-if="!filteredCases.length"
                        compact
                        title="Tidak ada perkara cocok"
                        :subtitle="searchQuery ? 'Ubah kata kunci pencarian atau pilih tab peran lain.' : 'Belum ada penugasan pada filter peran & periode ini.'"
                    >
                        <button v-if="searchQuery.trim()" type="button" class="lbd-empty-reset" @click="searchQuery = ''">
                            <Icon name="close" :size="12" />
                            <span>Hapus pencarian</span>
                        </button>
                    </TacticalEmptyArt>

                    <Transition v-else name="lbd-list-fade" mode="out-in">
                        <ul :key="`${activeFilter}-${statusFilter}`" class="lbd-case-list">
                            <li
                                v-for="(item, idx) in filteredCases"
                                :key="`${item.perkara_id}-${idx}`"
                                :data-case-idx="idx"
                                class="lbd-case-card"
                                :class="[{ 'is-replaced': item.replaced, 'is-kb-focus': focusedIdx === idx }, cardAccentClass(item)]"
                                :style="{ '--card-idx': Math.min(idx, 6) }"
                            >
                                <div class="lbd-case-top">
                                    <button
                                        v-if="item.nomor_perkara"
                                        type="button"
                                        class="lbd-case-number"
                                        :title="`Buka detail ${item.nomor_perkara}`"
                                        @click="onOpenCase(item)"
                                    >
                                        <span>{{ item.nomor_perkara }}</span>
                                        <Icon name="arrowRight" :size="12" class="lbd-case-arrow" />
                                    </button>
                                    <span v-else class="lbd-case-number is-unlinked" title="Jalankan sinkron SIPP penuh untuk memuat nomor perkara">
                                        ID #{{ item.perkara_id }}
                                    </span>

                                    <div class="lbd-case-badges">
                                        <span
                                            v-for="roleKey in visibleRoles(item)"
                                            :key="roleKey"
                                            class="lbd-badge is-role"
                                            :class="`is-role-${roleKey}`"
                                        >
                                            {{ ROLE_LABELS[roleKey] || roleKey }}
                                        </span>
                                        <span v-if="shouldShowJenisBadge(item)" class="lbd-badge" :class="jenisTone(item.jenis_perkara)">
                                            {{ item.jenis_perkara }}
                                        </span>
                                        <span v-if="item.sipp_status" class="lbd-badge" :class="statusTone(item)">
                                            <span v-if="isCaseRunning(item)" class="lbd-live-dot" aria-hidden="true" />
                                            <span>{{ item.sipp_status }}</span>
                                        </span>
                                        <!-- #26 Overdue >150 days badge for running cases -->
                                        <span v-if="isCaseRunning(item) && Number(item.age_days) > 150" class="lbd-badge is-overdue-badge" :title="`Usia perkara berjalan: ${item.age_days} hari`">
                                            &gt;150 Hari
                                        </span>
                                        <span v-if="item.replaced" class="lbd-badge is-replaced-badge" title="Penugasan sudah tidak aktif / diganti">
                                            Diganti
                                        </span>
                                    </div>
                                </div>

                                <p v-if="item.klasifikasi" class="lbd-case-klasifikasi">{{ item.klasifikasi }}</p>
                                <p v-if="partyFormatted(item.para_pihak)" class="lbd-case-parties" :title="partyFormatted(item.para_pihak)">
                                    {{ partyFormatted(item.para_pihak) }}
                                </p>

                                <div class="lbd-case-meta">
                                    <span v-if="item.tanggal_penetapan">Penetapan <strong>{{ formatIsoDay(item.tanggal_penetapan) }}</strong></span>
                                    <span v-if="item.tanggal_penetapan && (item.tanggal_putus || item.sipp_lama_proses)" class="lbd-meta-dot" aria-hidden="true">·</span>
                                    <span v-if="item.tanggal_putus">Putus <strong>{{ formatIsoDay(item.tanggal_putus) }}</strong></span>
                                    <span v-if="item.tanggal_putus && item.sipp_lama_proses" class="lbd-meta-dot" aria-hidden="true">·</span>
                                    <span v-if="item.sipp_lama_proses">Lama <strong class="lbd-meta-mono">{{ item.sipp_lama_proses }}</strong></span>
                                    <!-- #7 Explicit replacement attribution -->
                                    <template v-if="replacedByName(item)">
                                        <span class="lbd-meta-dot" aria-hidden="true">·</span>
                                        <span class="lbd-replaced-by">Digantikan oleh: <strong>{{ replacedByName(item) }}</strong></span>
                                    </template>
                                </div>

                                <!-- #12 Cross-jump clickable colleague chips -->
                                <div v-if="majelisEntries(item).length" class="lbd-majelis-strip" aria-label="Susunan majelis">
                                    <component
                                        v-for="member in majelisEntries(item)"
                                        :key="member.key"
                                        :is="(!isSelfMember(member.name) && member.id) ? 'button' : 'span'"
                                        :type="(!isSelfMember(member.name) && member.id) ? 'button' : undefined"
                                        class="lbd-majelis-chip"
                                        :class="{ 'is-self': isSelfMember(member.name), 'is-jumpable': !isSelfMember(member.name) && member.id }"
                                        :title="(!isSelfMember(member.name) && member.id) ? `Buka daftar perkara ${resolveOfficialFullName(member.name, member.avatarRole)}` : `${member.roleTitle}: ${resolveOfficialFullName(member.name, member.avatarRole)}`"
                                        @click="(!isSelfMember(member.name) && member.id) ? onJumpMember(member) : undefined"
                                    >
                                        <SiCepuStaffAvatar :name="member.name" :role="member.avatarRole" size="xs" />
                                        <span class="lbd-majelis-role">{{ member.label }}</span>
                                        <span class="lbd-majelis-name">{{ compactMemberName(member.name, member.avatarRole) }}</span>
                                    </component>
                                </div>
                            </li>
                        </ul>
                    </Transition>
                </div>

                <Transition name="lbd-fab">
                    <button
                        v-if="showScrollTop"
                        type="button"
                        class="lbd-scroll-top"
                        aria-label="Kembali ke atas"
                        title="Kembali ke atas"
                        @click="scrollBodyTop"
                    >
                        <Icon name="arrowUp" :size="15" />
                    </button>
                </Transition>

                <footer v-if="!loading && payload && !hasLinkedCases && (payload.cases?.length || 0) > 0" class="lbd-footer-note">
                    <Icon name="alert" :size="13" />
                    <span>Nomor perkara lengkap akan terisi otomatis setelah sinkron SIPP penuh berikutnya.</span>
                </footer>
            </aside>
        </Transition>
    </Teleport>
</template>

<style scoped>
.lbd-backdrop {
    position: fixed; inset: 0; z-index: 1200;
    background: rgba(2, 10, 26, 0.52);
    backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
}
.lbd-drawer {
    position: fixed; top: 0; right: 0; bottom: 0; z-index: 1210;
    width: min(660px, 95vw); display: flex; flex-direction: column;
    background: var(--bg-2, var(--surface)); color: var(--text);
    border-left: 1px solid var(--border-soft, var(--border));
    box-shadow: -18px 0 48px rgba(2, 10, 26, 0.28);
}
.lbd-drawer.is-dragging { transition: none !important; }
.lbd-sheet-handle-zone { display: none; padding: 8px 0 4px; flex: none; cursor: grab; }
.lbd-sheet-handle {
    width: 36px; height: 4px; border-radius: 999px; margin: 0 auto;
    background: color-mix(in srgb, var(--text-3) 50%, transparent);
}

.lbd-seq-1 { animation: lbd-seq-in 200ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.lbd-seq-2 { animation: lbd-seq-in 210ms 35ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.lbd-seq-3 { animation: lbd-seq-in 220ms 70ms cubic-bezier(0.16, 1, 0.3, 1) both; }
@keyframes lbd-seq-in {
    from { opacity: 0; transform: translateY(4px); }
    to { opacity: 1; transform: translateY(0); }
}

.lbd-fade-enter-active, .lbd-fade-leave-active { transition: opacity var(--motion-modal-in, 200ms) cubic-bezier(0.16, 1, 0.3, 1); }
.lbd-fade-enter-from, .lbd-fade-leave-to { opacity: 0; }
.lbd-slide-enter-active { transition: transform var(--motion-modal-in, 240ms) cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease; }
.lbd-slide-leave-active { transition: transform var(--motion-modal-out, 180ms) cubic-bezier(0.4, 0, 1, 1), opacity 150ms ease; }
.lbd-slide-enter-from, .lbd-slide-leave-to { transform: translateX(36px); opacity: 0; }
.lbd-list-fade-enter-active { transition: opacity 150ms cubic-bezier(0.16, 1, 0.3, 1); }
.lbd-list-fade-leave-active { transition: opacity 85ms ease-in; }
.lbd-list-fade-enter-from, .lbd-list-fade-leave-to { opacity: 0; }
.lbd-fab-enter-active, .lbd-fab-leave-active { transition: opacity 160ms ease, transform 160ms cubic-bezier(0.16, 1, 0.3, 1); }
.lbd-fab-enter-from, .lbd-fab-leave-to { opacity: 0; transform: translateY(10px) scale(0.92); }

.lbd-header {
    display: flex; align-items: flex-start; justify-content: space-between;
    gap: 12px; padding: 16px 20px 13px;
    border-bottom: 1px solid var(--border-soft, var(--border));
    background: linear-gradient(180deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 6%, transparent) 0%, transparent 100%);
}
.lbd-identity { display: flex; align-items: flex-start; gap: 12px; min-width: 0; flex: 1; }
.lbd-avatar {
    position: relative; flex: none; width: 46px; height: 46px; border-radius: 999px;
    overflow: hidden; display: inline-flex; align-items: center; justify-content: center;
    background: var(--surface-2);
    border: 2px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 45%, var(--border));
}
.lbd-avatar-initials { font-family: var(--font-display); font-weight: 700; font-size: 0.9rem; color: var(--p3-text-accent, var(--accent)); }
.lbd-avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 18%; opacity: 0; transition: opacity 180ms ease; }
.lbd-avatar img.is-loaded { opacity: 1; }
.lbd-identity-text { min-width: 0; }
.lbd-eyebrow { margin: 0 0 2px; font-size: 0.7rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--p3-text-accent, var(--accent)); }
.lbd-name { margin: 0; font-family: var(--font-display); font-size: 1.04rem; line-height: 1.28; color: var(--text); overflow-wrap: anywhere; }
.lbd-name-main { font-weight: 650; }
.lbd-name-titles { font-weight: 500; font-size: 0.85em; color: var(--text-2); opacity: 0.84; }
.lbd-meta-pills { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 6px; }

.lbd-ratio-wrap { display: inline-flex; align-items: center; gap: 7px; }
.lbd-ratio-bar { width: 66px; height: 5px; border-radius: 999px; overflow: hidden; background: color-mix(in srgb, var(--text-3) 26%, transparent); display: flex; }
.lbd-ratio-active { display: block; height: 100%; background: #16a34a; border-radius: 999px; }
[data-mode="dark"] .lbd-ratio-active { background: #4ade80; }
.lbd-ratio-text { font-size: 0.72rem; font-weight: 600; color: var(--text-2); }

.lbd-pill {
    display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
    font-size: 0.71rem; font-weight: 600; background: var(--surface-2);
    border: 1px solid var(--border-soft, var(--border)); color: var(--text-2);
}
.lbd-pill.is-warn { color: #b45309; border-color: color-mix(in srgb, #f59e0b 40%, var(--border)); background: color-mix(in srgb, #f59e0b 12%, transparent); }
[data-mode="dark"] .lbd-pill.is-warn { color: #fcd34d; }

.lbd-header-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.lbd-action-btn, .lbd-close-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    height: 34px; border-radius: 8px; border: 1px solid var(--border-soft, var(--border));
    background: var(--control-bg, var(--surface-2)); color: var(--text);
    font-size: 0.78rem; font-weight: 600; cursor: pointer;
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease, transform 110ms ease;
}
.lbd-action-btn { padding: 0 11px; white-space: nowrap; }
.lbd-action-btn.is-mobile-inline { display: none; height: 24px; padding: 0 8px; font-size: 0.7rem; border-radius: 999px; }
.lbd-action-btn:active:not(:disabled), .lbd-close-btn:active { transform: scale(0.95); }
.lbd-close-btn { width: 34px; padding: 0; }
.lbd-action-btn:hover:not(:disabled), .lbd-close-btn:hover { border-color: var(--p3-cyan, var(--accent)); color: var(--p3-text-accent, var(--accent)); }
.lbd-action-btn.is-copied { border-color: color-mix(in srgb, #16a34a 55%, var(--border)); background: color-mix(in srgb, #16a34a 10%, transparent); color: #16a34a; }
[data-mode="dark"] .lbd-action-btn.is-copied { color: #4ade80; }
.lbd-action-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.lbd-drawer button:focus-visible, .lbd-drawer input:focus-visible { outline: 2px solid var(--p3-cyan, #38bdf8); outline-offset: 2px; }

.lbd-controls {
    position: relative; z-index: 2; display: flex; flex-direction: column; gap: 9px;
    padding: 11px 20px 13px; border-bottom: 1px solid var(--border-soft, var(--border));
    background: var(--bg-2, var(--surface)); transition: box-shadow 180ms ease;
}
.lbd-controls.is-scrolled { box-shadow: 0 8px 18px -12px rgba(2, 10, 26, 0.32); }
[data-mode="dark"] .lbd-controls.is-scrolled { box-shadow: 0 10px 22px -10px rgba(0, 0, 0, 0.65); }

.lbd-scroll-track { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; overflow: hidden; pointer-events: none; }
.lbd-scroll-fill { display: block; width: 100%; height: 100%; background: linear-gradient(90deg, var(--p3-cyan, #38bdf8), #2563eb); transform-origin: left center; transition: transform 80ms linear; }

.lbd-tabs { display: flex; flex-wrap: nowrap; overflow-x: auto; gap: 5px; padding-bottom: 2px; scrollbar-width: none; }
.lbd-tabs::-webkit-scrollbar { display: none; }
.lbd-tab {
    display: inline-flex; align-items: center; gap: 4px; flex: none;
    height: 30px; padding: 0 6px 0 9px; border-radius: 999px;
    border: 1px solid var(--border-soft, var(--border)); background: var(--surface-2);
    color: var(--text-2); font-size: 0.74rem; font-weight: 600; cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.lbd-tab:hover:not(.is-active) { color: var(--text); border-color: var(--p3-cyan, var(--accent)); }
.lbd-tab.is-active { background: var(--p3-slash-grad, var(--accent)); border-color: transparent; color: #fff; }
.lbd-tab-count {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
    background: color-mix(in srgb, var(--text) 8%, transparent);
    font-family: var(--font-mono); font-size: 0.67rem; font-weight: 700;
}
.lbd-tab.is-active .lbd-tab-count { background: rgba(255, 255, 255, 0.22); color: #fff; }

.lbd-filter-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.lbd-search-wrap { position: relative; flex: 1 1 200px; min-width: 0; }
.lbd-search-icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-3); pointer-events: none; }
.lbd-search-input {
    width: 100%; height: 34px; padding: 0 54px 0 32px; border-radius: 8px;
    border: 1px solid var(--border-soft, var(--border));
    background: color-mix(in srgb, var(--surface-2) 72%, transparent);
    color: var(--text); font-size: 0.82rem;
}
.lbd-search-input:focus { outline: none; border-color: var(--p3-cyan, var(--accent)); }
.lbd-match-chip {
    position: absolute; right: 8px; top: 50%; transform: translateY(-50%);
    padding: 1px 6px; border-radius: 999px;
    background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 14%, transparent);
    color: var(--p3-text-accent, var(--accent));
    font-family: var(--font-mono); font-size: 0.66rem; font-weight: 700; pointer-events: none;
}

.lbd-status-pills {
    position: relative; display: inline-grid; grid-template-columns: repeat(3, minmax(66px, auto));
    padding: 2px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--border-soft, var(--border));
}
.lbd-status-glider {
    position: absolute; top: 2px; bottom: 2px; left: 2px; width: calc((100% - 4px) / 3);
    border-radius: 6px; background: var(--bg-2, var(--surface));
    box-shadow: 0 1px 3px rgba(2, 10, 26, 0.14);
    transform: translateX(calc(var(--status-idx, 0) * 100%));
    transition: transform 200ms cubic-bezier(0.16, 1, 0.3, 1); pointer-events: none; z-index: 0;
}
[data-mode="dark"] .lbd-status-glider {
    background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 16%, var(--bg-2, var(--surface)));
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.lbd-status-btn {
    position: relative; z-index: 1; height: 28px; padding: 0 9px; border: 0; border-radius: 6px;
    background: transparent; color: var(--text-2); font-size: 0.74rem; font-weight: 600;
    cursor: pointer; white-space: nowrap; transition: color 140ms ease;
}
.lbd-status-btn.is-active { color: var(--p3-text-accent, var(--accent)); }

.lbd-body { flex: 1; overflow-y: auto; padding: 12px 20px 24px; }

/* #16 Context bar for Pengganti tab */
.lbd-context-bar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px;
    margin-bottom: 10px; padding: 8px 12px; border-radius: 8px;
    background: color-mix(in srgb, #f59e0b 9%, var(--surface-2));
    border: 1px solid color-mix(in srgb, #f59e0b 32%, transparent);
    font-size: 0.74rem; color: var(--text-2);
}
.lbd-context-link {
    border: 0; background: transparent; padding: 0; cursor: pointer;
    font-size: 0.74rem; font-weight: 700; color: var(--p3-text-accent, var(--accent));
}
.lbd-context-link:hover { text-decoration: underline; }

.lbd-skel-list { display: grid; gap: 9px; }
.lbd-skel-card { display: grid; gap: 7px; padding: 13px; border-radius: 12px; border: 1px solid var(--border-soft, var(--border)); background: var(--surface-2); }
.lbd-skel-line { height: 12px; border-radius: 6px; }
.lbd-skel-line.is-wide { width: 58%; height: 16px; }
.lbd-skel-line.is-mid { width: 84%; }
.lbd-skel-line.is-short { width: 42%; }

.lbd-error {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 12px 14px; border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--danger, #ef4444) 40%, var(--border));
    background: color-mix(in srgb, var(--danger, #ef4444) 10%, transparent);
    color: var(--danger, #ef4444); font-size: 0.85rem;
}
.lbd-empty-reset {
    display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 11px;
    border-radius: 8px; border: 1px solid var(--border-soft, var(--border));
    background: var(--surface-2); color: var(--text); font-size: 0.76rem; font-weight: 600; cursor: pointer;
}
.lbd-empty-reset:hover { border-color: var(--p3-cyan, var(--accent)); color: var(--p3-text-accent, var(--accent)); }

.lbd-case-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 9px; }
.lbd-case-card {
    position: relative; overflow: hidden; display: grid; gap: 5px;
    padding: 11px 13px 11px 15px; border-radius: var(--radius-subcard, 12px);
    border: 1px solid var(--border-soft, var(--border)); border-left: 3px solid var(--border);
    background: var(--bg-2, var(--surface));
    box-shadow: 0 2px 10px -8px rgba(2, 12, 32, 0.14);
    animation: lbd-card-in 210ms cubic-bezier(0.16, 1, 0.3, 1) both;
    animation-delay: calc(var(--card-idx, 0) * 18ms);
    transition: border-color 140ms ease, background-color 140ms ease, box-shadow 140ms ease;
}
/* #19 Softer Pidana border in light mode */
.lbd-case-card.is-accent-pidana { border-left-color: color-mix(in srgb, #ef4444 72%, transparent); }
.lbd-case-card.is-accent-perdata { border-left-color: #2563eb; }
.lbd-case-card.is-accent-perikanan { border-left-color: #0891b2; }
.lbd-case-card.is-accent-replaced { border-left-color: #f59e0b; }
[data-mode="dark"] .lbd-case-card { border-color: color-mix(in srgb, var(--border) 62%, transparent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); }
[data-mode="dark"] .lbd-case-card.is-accent-pidana { border-left-color: #ef4444; }
[data-mode="dark"] .lbd-case-card.is-accent-perdata { border-left-color: #3b82f6; }
[data-mode="dark"] .lbd-case-card.is-accent-perikanan { border-left-color: #22d3ee; }
@keyframes lbd-card-in {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
}
.lbd-case-card:hover { border-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 52%, var(--border)); background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 4%, var(--bg-2, var(--surface))); }
.lbd-case-card.is-kb-focus { outline: 2px solid var(--p3-cyan, #38bdf8); outline-offset: -2px; background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 7%, var(--bg-2, var(--surface))); }
.lbd-case-card.is-replaced { border-style: dashed; border-left-style: solid; opacity: 0.92; }
.lbd-case-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 8px; }
.lbd-case-number {
    display: inline-flex; align-items: center; gap: 6px; padding: 0; border: 0;
    background: transparent; font-family: var(--font-mono); font-size: 0.89rem; font-weight: 700;
    color: var(--p3-text-accent, var(--accent)); cursor: pointer; text-align: left;
}
.lbd-case-arrow { transition: transform 150ms cubic-bezier(0.16, 1, 0.3, 1); }
.lbd-case-number:hover { text-decoration: underline; }
.lbd-case-number:hover .lbd-case-arrow { transform: translateX(3px); }
.lbd-case-number.is-unlinked { color: var(--text-2); cursor: default; }
.lbd-case-number.is-unlinked:hover { text-decoration: none; }

.lbd-case-badges { display: flex; flex-wrap: wrap; gap: 5px; }
.lbd-badge {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 7px; border-radius: 999px; font-size: 0.67rem; font-weight: 700;
    letter-spacing: 0.02em; border: 1px solid var(--border-soft, var(--border));
    background: var(--surface-2); color: var(--text-2);
}
.lbd-live-dot { width: 6px; height: 6px; border-radius: 999px; background: #16a34a; flex: none; animation: lbd-pulse 2.4s ease-in-out infinite; }
[data-mode="dark"] .lbd-live-dot { background: #4ade80; }
@keyframes lbd-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.8); }
}
.lbd-badge.is-role-ketua { color: #0284c7; border-color: color-mix(in srgb, #0284c7 35%, transparent); background: color-mix(in srgb, #0284c7 12%, transparent); }
.lbd-badge.is-role-tunggal { color: #7c3aed; border-color: color-mix(in srgb, #7c3aed 35%, transparent); background: color-mix(in srgb, #7c3aed 12%, transparent); }
.lbd-badge.is-role-anggota1 { color: #0d9488; border-color: color-mix(in srgb, #0d9488 35%, transparent); background: color-mix(in srgb, #0d9488 12%, transparent); }
.lbd-badge.is-role-anggota2 { color: #475569; border-color: color-mix(in srgb, #64748b 35%, transparent); background: color-mix(in srgb, #64748b 12%, transparent); }
.lbd-badge.is-pidana { color: #dc2626; border-color: color-mix(in srgb, #dc2626 28%, transparent); background: color-mix(in srgb, #dc2626 10%, transparent); }
.lbd-badge.is-perdata { color: #2563eb; border-color: color-mix(in srgb, #2563eb 28%, transparent); background: color-mix(in srgb, #2563eb 10%, transparent); }
.lbd-badge.is-perikanan { color: #0891b2; border-color: color-mix(in srgb, #0891b2 28%, transparent); background: color-mix(in srgb, #0891b2 10%, transparent); }
.lbd-badge.is-active { color: #15803d; border-color: color-mix(in srgb, #16a34a 30%, transparent); background: color-mix(in srgb, #16a34a 11%, transparent); }
.lbd-badge.is-done { color: var(--text-2); }
/* #2 Distinct appeal badge (purple-indigo, no green pulse) */
.lbd-badge.is-appeal { color: #6d28d9; border-color: color-mix(in srgb, #7c3aed 35%, transparent); background: color-mix(in srgb, #7c3aed 10%, transparent); }
.lbd-badge.is-overdue-badge { color: #b91c1c; border-color: color-mix(in srgb, #ef4444 45%, transparent); background: color-mix(in srgb, #ef4444 12%, transparent); }
.lbd-badge.is-replaced-badge { color: #b45309; border-color: color-mix(in srgb, #f59e0b 45%, transparent); background: color-mix(in srgb, #f59e0b 14%, transparent); }

[data-mode="dark"] .lbd-badge.is-role-ketua { color: #38bdf8; }
[data-mode="dark"] .lbd-badge.is-role-tunggal { color: #c4b5fd; }
[data-mode="dark"] .lbd-badge.is-role-anggota1 { color: #2dd4bf; }
[data-mode="dark"] .lbd-badge.is-role-anggota2 { color: #cbd5e1; }
[data-mode="dark"] .lbd-badge.is-pidana { color: #fca5a5; }
[data-mode="dark"] .lbd-badge.is-perdata { color: #93c5fd; }
[data-mode="dark"] .lbd-badge.is-perikanan { color: #67e8f9; }
[data-mode="dark"] .lbd-badge.is-active { color: #4ade80; }
[data-mode="dark"] .lbd-badge.is-appeal { color: #c4b5fd; }
[data-mode="dark"] .lbd-badge.is-overdue-badge { color: #fca5a5; }
[data-mode="dark"] .lbd-badge.is-replaced-badge { color: #fcd34d; }

.lbd-case-klasifikasi { margin: 0; font-size: 0.83rem; font-weight: 600; color: var(--text); line-height: 1.3; }
.lbd-case-parties {
    margin: 0; font-size: 0.76rem; color: var(--text-2); line-height: 1.35;
    display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden;
}
/* #30 Boosted WCAG AA contrast for secondary meta text */
.lbd-case-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 7px; font-size: 0.72rem; color: var(--text-2); opacity: 0.9; }
.lbd-case-meta strong { color: var(--text); font-weight: 600; }
.lbd-meta-dot { opacity: 0.65; }
.lbd-meta-mono { font-family: var(--font-mono); font-size: 0.71rem; }
.lbd-replaced-by strong { color: #b45309; }
[data-mode="dark"] .lbd-replaced-by strong { color: #fcd34d; }

.lbd-majelis-strip {
    display: flex; flex-wrap: nowrap; overflow-x: auto; gap: 5px;
    padding-top: 6px; border-top: 1px solid var(--border-soft, var(--border)); scrollbar-width: none;
}
.lbd-majelis-strip::-webkit-scrollbar { display: none; }
.lbd-majelis-chip {
    display: inline-flex; align-items: center; gap: 4px; flex: none;
    padding: 2px 7px 2px 2px; border-radius: 999px;
    background: var(--surface-2); border: 1px solid var(--border-soft, var(--border));
    font-size: 0.69rem; color: var(--text-2); font-family: inherit;
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
}
.lbd-majelis-chip.is-jumpable { cursor: pointer; }
.lbd-majelis-chip.is-jumpable:hover {
    border-color: var(--p3-cyan, #38bdf8);
    background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, var(--surface-2));
    color: var(--p3-text-accent, var(--accent));
}
.lbd-majelis-chip.is-self {
    border-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 58%, var(--border));
    background: color-mix(in srgb, var(--p3-cyan, #38bdf8) 12%, var(--surface-2));
    color: var(--text); font-weight: 700;
}
.lbd-majelis-role { font-family: var(--font-mono); font-weight: 700; font-size: 0.63rem; color: var(--p3-text-accent, var(--accent)); }
.lbd-majelis-name { white-space: nowrap; }

.lbd-scroll-top {
    position: absolute; right: 20px; bottom: 20px; z-index: 5;
    width: 36px; height: 36px; border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--p3-cyan, #38bdf8) 45%, var(--border));
    background: var(--bg-2, var(--surface)); color: var(--p3-text-accent, var(--accent));
    display: inline-flex; align-items: center; justify-content: center;
    box-shadow: 0 8px 22px -6px rgba(2, 10, 26, 0.35); cursor: pointer;
}
.lbd-scroll-top:hover { background: var(--p3-slash-grad, var(--accent)); color: #fff; border-color: transparent; }

.lbd-footer-note {
    display: flex; align-items: center; gap: 7px; padding: 10px 20px;
    border-top: 1px solid var(--border-soft, var(--border));
    background: var(--surface-2); font-size: 0.75rem; color: var(--text-2);
}

@media (max-width: 768px) {
    .lbd-backdrop { backdrop-filter: none; -webkit-backdrop-filter: none; }
    .lbd-drawer {
        top: auto; left: 0; right: 0; bottom: 0; width: 100%; max-height: 88vh;
        border-left: 0; border-top: 1px solid var(--border-soft, var(--border));
        border-radius: 16px 16px 0 0; box-shadow: 0 -14px 40px rgba(2, 10, 26, 0.34);
    }
    .lbd-sheet-handle-zone { display: block; }
    .lbd-slide-enter-from, .lbd-slide-leave-to { transform: translateY(36px); }
    .lbd-header { padding: 6px 14px 12px; gap: 8px; }
    .lbd-action-btn.is-desktop-only { display: none; }
    .lbd-action-btn.is-mobile-inline { display: inline-flex; }
    .lbd-controls { padding: 10px 14px 12px; }
    .lbd-status-pills { width: 100%; }
    .lbd-body { padding: 10px 14px 18px; }
    .lbd-majelis-strip { flex-wrap: wrap; overflow-x: visible; }
    .lbd-scroll-top { right: 14px; bottom: 14px; }
    .lbd-footer-note { padding: 10px 14px; }
}

html.ns-tab-hidden .lbd-live-dot,
html.ns-vt-theme .lbd-live-dot { animation-play-state: paused !important; }
@media (prefers-reduced-motion: reduce) {
    .lbd-fade-enter-active, .lbd-fade-leave-active, .lbd-slide-enter-active, .lbd-slide-leave-active,
    .lbd-list-fade-enter-active, .lbd-list-fade-leave-active, .lbd-fab-enter-active, .lbd-fab-leave-active,
    .lbd-seq-1, .lbd-seq-2, .lbd-seq-3,
    .lbd-avatar img, .lbd-case-card, .lbd-live-dot, .lbd-case-arrow, .lbd-status-glider, .lbd-scroll-fill {
        animation: none !important; transition: none !important;
    }
}
html.ns-reduced-motion .lbd-fade-enter-active,
html.ns-reduced-motion .lbd-fade-leave-active,
html.ns-reduced-motion .lbd-slide-enter-active,
html.ns-reduced-motion .lbd-slide-leave-active,
html.ns-reduced-motion .lbd-list-fade-enter-active,
html.ns-reduced-motion .lbd-list-fade-leave-active,
html.ns-reduced-motion .lbd-fab-enter-active,
html.ns-reduced-motion .lbd-fab-leave-active,
html.ns-reduced-motion .lbd-seq-1,
html.ns-reduced-motion .lbd-seq-2,
html.ns-reduced-motion .lbd-seq-3,
html.ns-reduced-motion .lbd-avatar img,
html.ns-reduced-motion .lbd-case-card,
html.ns-reduced-motion .lbd-live-dot,
html.ns-reduced-motion .lbd-case-arrow,
html.ns-reduced-motion .lbd-status-glider,
html.ns-reduced-motion .lbd-scroll-fill {
    animation: none !important; transition: none !important;
}
</style>
