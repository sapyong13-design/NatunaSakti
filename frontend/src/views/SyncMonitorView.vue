<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import Icon from '../components/Icon.vue'
import SyncLogDetail from '../components/SyncLogDetail.vue'
import { getStoredAdminPin, setStoredAdminPin } from '../lib/sicepuApi'
import { classifyStageDiagnostics, computeStageProgress, isEisCoreTable, isUpstreamSchemaDriftError, summarizeStageMutations } from '../lib/syncDiagnostics'
import CourtFacadeArt from '../components/art/CourtFacadeArt.vue'

const history = shallowRef([])
const run = shallowRef(null)
const lastRun = shallowRef(null)
const lastSuccess = shallowRef({})
const schedule = shallowRef(null)
const selectedId = ref('')
const selectedStage = ref('ma')
const filterMode = ref('all')
const search = ref('')
const configured = ref(null)
const error = ref('')
const busy = ref(false)
const syncViewTab = ref('status')
const filterSwitchRef = ref(null)
const filterSwitchSlider = ref({ left: 0, width: 0, visible: false })
let filterResizeObserver = null
const manual = shallowRef(null)
const confirmTarget = ref(null)
const confirmMode = ref('normal')
const starting = ref(false)
const manualError = ref('')
const misStatus = shallowRef(null)
const misBusy = ref(false)
const misJustRefreshed = ref(false)
let misRefreshedTimer = null
const misResetInfo = shallowRef(null)
const syncStats = shallowRef(null)
const pingResult = shallowRef(null)
const pingBusy = ref(false)
const selectedExcessTables = ref([])
const selectedSubParts = ref([])
const retryFailedStagesList = ref([])
const retryTablesList = ref([])
const resumeTablesList = ref([])
const diagnosticFilterKey = ref('')
const resetForm = ref({ pin: getStoredAdminPin() || '', username: '', password: '', force: false })
const misResetFormError = ref('')
const cancelConfirmOpen = ref(false)
const cancelPin = ref('')
const cancelBusy = ref(false)
const cancelError = ref('')
const copiedErrorReport = ref(false)
let copyTimer = null
let confirmOpener
const cancelButton = ref(null)
const consoleBox = ref(null)
const consoleCanScroll = ref(false)
const follow = ref(true)
const newRows = ref(0)
const pinnedId = ref('')
const stagePinnedByUser = ref(false)
const connection = ref('connecting')
const now = ref(Date.now())
let lastStreamSignal = 0
let refreshTimer
let clockTimer
let stream = null
let mounted = false
let loadVersion = 0

const jobs = { ma: 'MA', pt: 'PT-Kepri', web: 'Web SIPP', mis: 'MIS Badilum' }
const statusLabels = { pending: 'Menunggu', running: 'Berjalan', ok: 'Selesai', partial: 'Sebagian', failed: 'Gagal', skipped: 'Dilewati', cancelled: 'Dibatalkan', unconfirmed: 'Belum terkonfirmasi' }
const outcomes = { accepted: 'Diterima', rejected: 'Ditolak', uncertain: 'Belum terkonfirmasi', skipped: 'Dilewati', failed: 'Gagal' }
const parts = { before: 'Persiapan', delegasi: 'Delegasi', job: 'Sinkron data', after: 'Penutup' }
const triggerLabels = { cron: 'Jadwal otomatis', manual: 'Manual' }
const locale = { timeZone: 'Asia/Jakarta' }
const dateFmt = new Intl.DateTimeFormat('id-ID', { ...locale, dateStyle: 'medium' })
const timeFmt = new Intl.DateTimeFormat('id-ID', { ...locale, dateStyle: 'medium', timeStyle: 'medium' })
const counts = new Intl.NumberFormat('id-ID')
const fmt = value => value == null ? '—' : counts.format(value)
const stamp = value => value ? `${timeFmt.format(new Date(value))} WIB` : '—'
const shortTime = value => value ? `${dateFmt.format(new Date(value))} · ${stamp(value).split(', ').at(-1)}` : '—'
const duration = (start, end) => {
    if (start == null || end == null) return '—'
    const seconds = Math.max(0, Math.floor((new Date(end).getTime() - new Date(start).getTime()) / 1000))
    return `${Math.floor(seconds / 60)} mnt ${seconds % 60} dtk`
}
const formatAvgDuration = seconds => {
    if (seconds == null || !Number.isFinite(Number(seconds))) return '—'
    const s = Math.max(0, Math.round(Number(seconds)))
    if (s >= 60) {
        const m = Math.floor(s / 60)
        const rem = s % 60
        return rem > 0 ? `${m} mnt ${rem} dtk` : `${m} mnt`
    }
    return `${s} dtk`
}
const timeSince = value => duration(value, now.value)
const tones = { ok: 'success', failed: 'danger', partial: 'warn', running: 'accent', cancelled: 'warn', unconfirmed: 'warn' }
const toneFor = status => tones[status] ?? 'muted'
const displayedStatus = (value, interrupted) => interrupted && (value === 'running' || value === 'pending') ? 'unconfirmed' : value

const stage = computed(() => run.value?.stages.find(item => item.key === selectedStage.value))
const runningStage = computed(() => run.value?.id === manual.value?.activeId && run.value?.stages.find(item => item.status === 'running'))
const runningStep = computed(() => runningStage.value?.steps.find(step => step.status === 'running'))
const unconfirmedRun = computed(() => run.value && !run.value.finishedAt && run.value.id !== manual.value?.activeId)
const lastRunStatus = computed(() => displayedStatus(lastRun.value?.overallStatus, lastRun.value?.id !== manual.value?.activeId))
const selectedRunStatus = computed(() => displayedStatus(run.value?.overallStatus, run.value?.id !== manual.value?.activeId))
const monitorFresh = computed(() => connection.value === 'live' || connection.value === 'polling')
const canStart = computed(() => monitorFresh.value && manual.value?.enabled && !busy.value && !starting.value && !manual.value.activeId && !manual.value.blocked)
const connectionText = computed(() => ({
    live: 'Monitor terhubung', polling: 'Monitor memperbarui berkala', connecting: 'Monitor menyambung…', reconnecting: 'Monitor menyambung ulang…'
})[connection.value])
const noNewOutput = computed(() => {
    const active = runningStage.value
    if (!active) return false
    return now.value - Date.parse(active.lastOutputAt || active.startedAt) >= 30000
})
const stageId = computed(() => `${run.value?.id}:${selectedStage.value}`)
const isScheduleStale = computed(() => Boolean(
    schedule.value?.enabled &&
    lastRun.value?.finishedAt &&
    now.value - Date.parse(lastRun.value.finishedAt) > 12 * 3600000
))
const misDiffTables = computed(() =>
    (misStatus.value?.tables || []).filter(t => t.state === 'behind' || t.state === 'excess')
)
const misBehindTables = computed(() =>
    (misStatus.value?.tables || []).filter(t => t.state === 'behind').map(t => t.tabel)
)
const misExcessTables = computed(() =>
    (misStatus.value?.tables || []).filter(t => t.state === 'excess')
)
const selectedRequiresForce = computed(() =>
    misExcessTables.value.some(
        t => selectedExcessTables.value.includes(t.tabel) && (t.lokal === 0 || Math.abs(t.diff) > 50)
    )
)


function stageEntries(item) {
    if (!item) return []
    const entries = []
    const tableErrors = new Set(
        (item.tables ?? [])
            .filter(row => row.error)
            .map(row => `${row.table}:${row.part || ''}:${row.error}`)
    )
    const unattachedErrors = (item.errors ?? []).filter(
        err => !err.table || !tableErrors.has(`${err.table}:${err.part || ''}:${err.message}`)
    )
    if (unattachedErrors.length) {
        for (const err of unattachedErrors) {
            entries.push({
                kind: 'error',
                tone: 'danger',
                badge: 'ERROR',
                table: err.table || (err.part ? parts[err.part] : jobs[item.key]),
                tableScoped: Boolean(err.table),
                fromLog: true,
                part: err.part,
                message: err.message,
                changed: false
            })
        }
    } else if (item.warning === 'sja' && !(item.tables ?? []).some(row => row.error)) {
        entries.push({
            kind: 'error',
            tone: 'danger',
            badge: 'ERROR',
            table: jobs[item.key],
            part: null,
            message: 'SJA melaporkan kesalahan. Periksa log privat untuk rincian.',
            changed: false
        })
    } else if (!(item.errors ?? []).length && !(item.tables ?? []).some(row => row.error)) {
        for (const step of item.steps ?? []) {
            if (step.status !== 'failed') continue
            entries.push({
                kind: 'error',
                tone: 'danger',
                badge: 'GAGAL',
                table: parts[step.part] || step.part,
                part: null,
                message: 'Tahap berakhir dengan status gagal. Periksa log job untuk detail baris.',
                changed: false
            })
        }
        if (!entries.length && item.status === 'failed') {
            entries.push({ kind: 'error', tone: 'danger', badge: 'GAGAL', table: jobs[item.key], message: 'Tujuan gagal tanpa rincian tercatat. Periksa log privat.' })
        }
    }

    if (item.key !== 'mis') {
        for (const row of item.tables ?? []) {
            const hasError = !!row.error
            const afterTarget = row.target != null ? row.target + (row.inserted || 0) - (row.deleted || 0) : null
            const diff = !hasError && row.source != null && afterTarget != null && row.source !== afterTarget
            const delegasiExtra = diff && row.part === 'delegasi' && row.source < afterTarget
            const mismatch = diff && !delegasiExtra
            const changed = !hasError && ((row.inserted || 0) + (row.updated || 0) + (row.deleted || 0) > 0)
            const tone = (hasError || mismatch) ? 'danger' : changed ? 'warn' : delegasiExtra ? 'muted' : 'success'
            const badge = hasError ? 'GAGAL' : mismatch ? 'SELISIH' : changed ? 'UBAH' : delegasiExtra ? 'TARGET +' : 'SAMA'
            entries.push({
                kind: 'sja',
                tone,
                badge,
                table: row.table,
                part: row.part,
                source: row.source,
                target: row.target,
                afterTarget,
                inserted: row.inserted,
                updated: row.updated,
                deleted: row.deleted,
                error: row.error || null,
                eisCore: isEisCoreTable(row.table),
                failed: hasError,
                mismatch,
                diff,
                changed
            })
        }
        return entries
    }

    if (item.tables?.length) {
        for (const row of item.tables) {
            const failed = ['rejected', 'failed', 'uncertain'].includes(row.outcome) || ['rejected', 'failed', 'uncertain'].includes(row.reset)
            const mismatch = !failed && row.comparable && row.local != null && row.after != null && row.local !== row.after
            const changed = !!row.reset || (row.before != null && row.after != null && row.before !== row.after)
            const notComparable = !failed && !mismatch && row.outcome === 'accepted' && !row.comparable
            const tone = (failed || mismatch) ? 'danger' : (row.reset || notComparable || changed) ? 'warn' : row.outcome === 'skipped' ? 'muted' : 'success'
            const badge = failed ? 'GAGAL' : mismatch ? 'SELISIH' : row.reset ? 'RESET' : notComparable ? 'PARSIAL' : changed ? 'TERKIRIM' : row.outcome === 'skipped' ? 'LEWAT' : 'SAMA'
            entries.push({
                kind: 'mis',
                tone,
                badge,
                table: row.table,
                local: row.local,
                before: row.before,
                after: row.after,
                comparable: row.comparable,
                outcome: row.outcome,
                reset: row.reset,
                detail: row.detail || null,
                failed,
                mismatch,
                changed: changed || !!row.reset
            })
        }
        return entries
    }

    for (const ev of item.events ?? []) {
        const failed = ['rejected', 'failed', 'uncertain'].includes(ev.state)
        const running = ev.state === 'running'
        const tone = failed ? 'danger' : running ? 'accent' : ev.state === 'skipped' ? 'muted' : 'success'
        const badge = failed ? 'GAGAL' : running ? 'PROSES' : ev.state === 'skipped' ? 'LEWAT' : 'DIKIRIM'
        entries.push({
            kind: 'mis-event',
            tone,
            badge,
            table: ev.table,
            local: ev.local,
            before: ev.before,
            state: ev.state,
            detail: ev.detail || null,
            failed,
            changed: !running && !failed && ev.state !== 'skipped'
        })
    }
    return entries
}

const stageViews = computed(() => {
    const views = {}
    for (const item of run.value?.stages ?? []) {
        const entries = stageEntries(item)
        const tableCount = item.tables.length || new Set(item.events.map(event => event.table)).size
        const failures = new Set()
        const filters = { all: entries.length, failed: 0, mismatch: 0, changed: 0 }
        const occurrences = new Map()
        for (const entry of entries) {
            const key = `${entry.kind}:${entry.part ?? ''}:${entry.table}`
            const ordinal = occurrences.get(key) ?? 0
            entry.id = `${key}:${ordinal}`
            occurrences.set(key, ordinal + 1)
            if (entry.kind === 'error' || entry.failed) {
                entry.failed = true
                filters.failed++
                if (entry.kind !== 'error' || entry.tableScoped) failures.add(entry.table)
            }
            if (entry.mismatch) filters.mismatch++
            if (entry.changed) filters.changed++
        }
        views[item.key] = { entries, tableCount, filters, failedTables: failures.size }
    }
    return views
})
const failures = computed(() => (run.value?.stages ?? []).filter(item => {
    return item.status === 'failed' || stageViews.value[item.key].filters.failed
}))
const retryableFailedStages = computed(() =>
    (run.value?.stages ?? [])
        .filter(s => s.status === 'failed' || (s.key === 'mis' && s.status === 'partial'))
        .map(s => s.key)
)
const stageMutations = computed(() => {
    const map = {}
    for (const item of run.value?.stages ?? []) {
        map[item.key] = summarizeStageMutations(item)
    }
    return map
})
const liveStageProgress = computed(() => {
    const active = runningStage.value
    if (!active) return null
    const recorded = stageViews.value[active.key]?.tableCount ?? 0
    const avgSec = syncStats.value?.stages?.[active.key]?.avgDurationSec ?? null
    return computeStageProgress(active, recorded, avgSec, now.value)
})
const retryableStageTables = computed(() => {
    const active = stage.value
    if (!active || active.key === 'mis') return []
    const seen = new Set()
    const out = []
    for (const row of active.tables ?? []) {
        if (!row?.table || !row.error) continue
        if (isUpstreamSchemaDriftError(row.error)) continue
        if (!seen.has(row.table)) {
            seen.add(row.table)
            out.push(row.table)
        }
    }
    return out
})
const stageView = computed(() => stageViews.value[selectedStage.value])
const selectedDiagnostics = computed(() => classifyStageDiagnostics(stageView.value?.entries ?? []))
const selectedNewFailureSet = computed(() => new Set(stage.value?.diff?.newFailures ?? []))
const filters = { all: 'Semua', failed: 'Gagal', mismatch: 'Selisih jumlah', changed: 'Berubah' }
const visibleConsoleRows = computed(() => {
    const rows = stageView.value?.entries ?? []
    const query = search.value.trim().toLowerCase()
    const diagKey = diagnosticFilterKey.value
    const diagBucket = diagKey ? selectedDiagnostics.value.find(d => d.key === diagKey) : null
    const diagIds = diagBucket ? new Set(diagBucket.matchIds) : null
    if (!query && filterMode.value === 'all' && !diagIds) return rows
    return rows.filter(entry =>
        (filterMode.value === 'all' || entry[filterMode.value]) &&
        (!diagIds || diagIds.has(entry.id)) &&
        (!query || entry.table.toLowerCase().includes(query))
    )
})

function updateConsoleOverflow() {
    const el = consoleBox.value
    consoleCanScroll.value = Boolean(el && el.scrollHeight - el.clientHeight > 12)
}
function followOutput() {
    follow.value = true
    newRows.value = 0
    if (consoleBox.value) consoleBox.value.scrollTop = consoleBox.value.scrollHeight
    updateConsoleOverflow()
}
function onConsoleScroll(event) {
    const el = event.currentTarget
    updateConsoleOverflow()
    follow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 12
    if (follow.value) newRows.value = 0
}
watch([stageId, filterMode, search, visibleConsoleRows], ([id, filter, query, rows], [previous, oldFilter, oldQuery, oldRows]) => {
    if (id !== previous || filter !== oldFilter || query !== oldQuery) {
        newRows.value = 0
        if (runningStage.value?.key === selectedStage.value && filter === 'all' && !query) followOutput()
        else {
            follow.value = false
            if (consoleBox.value) consoleBox.value.scrollTop = 0
        }
    } else if (rows !== oldRows) {
        if (follow.value) followOutput()
        else {
            const seen = new Set(oldRows.map(entry => entry.id))
            for (const entry of rows) if (!seen.has(entry.id)) newRows.value++
        }
    }
    updateConsoleOverflow()
}, { flush: 'post' })

async function showFailures(key) {
    selectStageTab(key)
    search.value = ''
    filterMode.value = 'failed'
    await nextTick()
    follow.value = false
    if (consoleBox.value) {
        consoleBox.value.scrollTop = 0
        consoleBox.value.focus()
    }
}

async function get(suffix = '', method = 'GET') {
    const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor${suffix}`, { method, signal: AbortSignal.timeout(10000) })
    if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || `HTTP ${response.status}`)
    }
    return response.json()
}

const STAGE_ORDER = ['ma', 'pt', 'web', 'mis']
const stageSlideDir = ref('forward')

function selectStageTab(key) {
    const prevIdx = STAGE_ORDER.indexOf(selectedStage.value)
    const nextIdx = STAGE_ORDER.indexOf(key)
    if (prevIdx !== -1 && nextIdx !== -1 && prevIdx !== nextIdx) {
        stageSlideDir.value = nextIdx < prevIdx ? 'back' : 'forward'
    }
    selectedStage.value = key
    diagnosticFilterKey.value = ''
    stagePinnedByUser.value = runningStage.value ? runningStage.value.key !== key : false
}

function toggleDiagnosticFilter(key) {
    if (diagnosticFilterKey.value === key) {
        diagnosticFilterKey.value = ''
        return
    }
    diagnosticFilterKey.value = key
    filterMode.value = 'failed'
}

function followActiveStage() {
    stagePinnedByUser.value = false
    if (runningStage.value) selectedStage.value = runningStage.value.key
}

function applyFrame(frame) {
    const previousRunId = run.value?.id
    configured.value = frame.configured
    schedule.value = frame.schedule ?? null
    lastRun.value = frame.lastRun ?? null
    lastSuccess.value = frame.lastSuccess ?? {}
    history.value = frame.runs ?? []
    manual.value = frame.manual ?? null
    if (frame.run !== undefined) run.value = frame.run
    selectedId.value = frame.selectedId ?? frame.run?.id ?? ''
    error.value = ''
    const active = frame.run?.id === frame.manual?.activeId && frame.run?.stages.find(s => s.status === 'running')
    if (frame.run?.id !== previousRunId) {
        stagePinnedByUser.value = false
    }
    if (active && !stagePinnedByUser.value && selectedStage.value !== active.key) {
        selectedStage.value = active.key
    } else if (!active && frame.run?.id !== previousRunId && frame.run?.stages?.length) {
        const firstNonSkipped = frame.run.stages.find(s => s.status !== 'skipped')
        if (firstNonSkipped) selectedStage.value = firstNonSkipped.key
    }
}

async function load({ id, background = false } = {}) {
    if (busy.value || (background && starting.value)) return
    const version = ++loadVersion
    if (!background) busy.value = true
    try {
        const [data, state] = await Promise.all([get(), get('/manual')])
        if (version !== loadVersion) return
        const preferred = id || pinnedId.value || state.activeId
        const target = data.runs.some(item => item.id === preferred) ? preferred : data.lastRun?.id
        let detail = run.value
        if (!background || target === state.activeId || target !== selectedId.value || (run.value && !run.value.finishedAt)) {
            detail = target ? await get(`/${target}`) : null
            if (version !== loadVersion) return
        }
        applyFrame({
            configured: data.configured,
            schedule: data.schedule ?? null,
            lastRun: data.lastRun,
            lastSuccess: data.lastSuccess,
            runs: data.runs,
            manual: state,
            selectedId: target ?? '',
            run: detail
        })
        if (connection.value !== 'live') connection.value = 'polling'
    } catch {
        if (version === loadVersion) {
            connection.value = 'reconnecting'
            error.value = 'Pembaruan belum diterima. Laporan yang sudah dimuat tetap ditampilkan.'
        }
    } finally {
        if (!background) busy.value = false
    }
}

function connectStream() {
    stream?.close()
    connection.value = run.value ? 'reconnecting' : 'connecting'
    lastStreamSignal = 0
    if (typeof EventSource === 'undefined') return
    const query = pinnedId.value ? `?id=${encodeURIComponent(pinnedId.value)}` : ''
    const source = new EventSource(`${import.meta.env.BASE_URL}api/sync-monitor/stream${query}`)
    stream = source
    source.onmessage = event => {
        if (stream !== source || starting.value) return
        const frame = JSON.parse(event.data)
        loadVersion++
        lastStreamSignal = Date.now()
        connection.value = 'live'
        applyFrame(frame)
    }
    source.addEventListener('heartbeat', () => {
        if (stream !== source || starting.value) return
        lastStreamSignal = Date.now()
        connection.value = 'live'
        error.value = ''
    })
    function streamUnavailable() {
        if (stream !== source) return
        lastStreamSignal = 0
        connection.value = 'reconnecting'
    }
    source.addEventListener('unavailable', streamUnavailable)
    source.onerror = streamUnavailable
}

function onRunSelected(id, resume = false) {
    pinnedId.value = resume || id === history.value[0]?.id ? '' : id
    stagePinnedByUser.value = false
    void load({ id })
    connectStream()
}

async function loadSyncStats() {
    try {
        const res = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/stats`, { signal: AbortSignal.timeout(8000) })
        if (res.ok) syncStats.value = await res.json()
    } catch {
        // Ignore transient stats load errors.
    }
}

async function runPingCheck() {
    if (pingBusy.value) return
    pingBusy.value = true
    try {
        const res = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/ping`, { signal: AbortSignal.timeout(10000) })
        if (res.ok) pingResult.value = await res.json()
    } catch {
        pingResult.value = { checkedAt: new Date().toISOString(), error: 'Gagal menghubungi endpoint pengecekan koneksi.', targets: [] }
    } finally {
        pingBusy.value = false
    }
}

async function triggerEisCoreSync() {
    if (!canStart.value) return
    loadVersion++
    starting.value = true
    manualError.value = ''
    try {
        const { id } = await get('/manual?stage=mis&eisCore=1', 'POST')
        pinnedId.value = ''
        stagePinnedByUser.value = false
        selectedStage.value = 'mis'
        search.value = ''
        filterMode.value = 'all'
        follow.value = true
        await load({ id: id || undefined })
    } catch (failure) {
        manualError.value = failure.message || 'Gagal memulai sinkron Inti EIS.'
    } finally {
        starting.value = false
        if (mounted) connectStream()
    }
}

function openCancelConfirm() {
    cancelConfirmOpen.value = true
    cancelPin.value = getStoredAdminPin() || cancelPin.value || ''
    cancelError.value = ''
}

async function submitCancelSync() {
    if (!cancelPin.value.trim()) {
        cancelError.value = 'Masukkan PIN Admin terlebih dahulu.'
        return
    }
    cancelBusy.value = true
    cancelError.value = ''
    try {
        const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/manual/cancel`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-SiCepu-Pin': cancelPin.value.trim()
            },
            signal: AbortSignal.timeout(8000)
        })
        const data = await response.json().catch(() => null)
        if (!response.ok) {
            cancelError.value = data?.error || `HTTP ${response.status}`
            return
        }
        setStoredAdminPin(cancelPin.value.trim())
        cancelConfirmOpen.value = false
        await load({ background: true })
    } catch (err) {
        cancelError.value = err.message || 'Gagal menghentikan proses sinkron.'
    } finally {
        cancelBusy.value = false
    }
}

async function copySanitizedErrorReport() {
    if (!run.value) return
    const lines = [
        `LAPORAN ERROR SINKRONISASI SIPP — PN NATUNA`,
        `Waktu: ${stamp(run.value.startedAt)}`,
        `Status Keseluruhan: ${statusLabels[selectedRunStatus.value] || selectedRunStatus.value}`
    ]
    for (const item of failures.value) {
        const view = stageViews.value[item.key]
        lines.push('')
        lines.push(`[${jobs[item.key]}] (${statusLabels[item.status] || item.status})`)
        const errRows = (view?.entries || []).filter(e => e.failed).slice(0, 15)
        if (errRows.length === 0) {
            lines.push('  • Tahap berakhir gagal tanpa rincian tabel.')
        } else {
            for (const row of errRows) {
                lines.push(`  • ${row.table || '-'}: ${row.error || row.detail || row.message || 'Gagal'}`)
            }
        }
    }
    try {
        await navigator.clipboard.writeText(lines.join('\n'))
        copiedErrorReport.value = true
        clearTimeout(copyTimer)
    clearTimeout(misRefreshedTimer)
        copyTimer = setTimeout(() => { copiedErrorReport.value = false }, 2500)
    } catch {
        manualError.value = 'Tidak dapat mengakses clipboard browser untuk menyalin laporan.'
    }
}

watch(() => manual.value?.activeId, (cur, prev) => {
    if (prev && !cur) {
        void loadMisLiveStatus()
        void loadSyncStats()
    }
})

watch(
    () => [run.value?.id, run.value?.finishedAt],
    ([id, fin], [prevId, prevFin]) => {
        if (id && prevId === id && !prevFin && fin) {
            void loadMisLiveStatus()
            void loadSyncStats()
        }
    }
)

async function loadMisLiveStatus(force = false) {
    misBusy.value = true
    try {
        const misUrl = `${import.meta.env.BASE_URL}api/eis/mis-status${force ? '?force=1' : ''}`
        const [misRes, infoRes] = await Promise.all([
            fetch(misUrl, { signal: AbortSignal.timeout(10000) }).then(r => r.json()),
            fetch(`${import.meta.env.BASE_URL}api/sync-monitor/mis-reset-info`, { signal: AbortSignal.timeout(6000) }).then(r => r.json()).catch(() => null)
        ])
        misStatus.value = misRes
        if (infoRes) misResetInfo.value = infoRes
        const nextExcess = (misRes?.tables || []).filter(t => t.state === 'excess').map(t => t.tabel)
        selectedExcessTables.value = nextExcess
        if (force && misRes?.status === 'ready') {
            misJustRefreshed.value = true
            clearTimeout(misRefreshedTimer)
            misRefreshedTimer = setTimeout(() => { misJustRefreshed.value = false }, 1200)
        }
    } catch {
        // Keep last loaded MIS status if transient timeout occurs.
    } finally {
        misBusy.value = false
    }
}

async function confirmMisResume(event) {
    const items = misResetInfo.value?.pendingResetResume || []
    if (!items.length) return
    resumeTablesList.value = items.map(item => item.tabel).filter(Boolean)
    if (!resumeTablesList.value.length) return
    confirmOpener = event.currentTarget
    confirmMode.value = 'mis_resume'
    confirmTarget.value = 'mis'
    misResetFormError.value = ''
    await nextTick()
    cancelButton.value?.focus()
}

async function confirmStart(target, event) {
    confirmOpener = event.currentTarget
    confirmMode.value = 'normal'
    confirmTarget.value = target
    selectedSubParts.value = []
    misResetFormError.value = ''
    await nextTick()
    cancelButton.value?.focus()
}

async function confirmEisFast(event) {
    confirmOpener = event.currentTarget
    confirmMode.value = 'eis_fast'
    confirmTarget.value = 'all'
    selectedSubParts.value = []
    misResetFormError.value = ''
    await nextTick()
    cancelButton.value?.focus()
}

async function confirmRetryFailed(event) {
    if (!retryableFailedStages.value.length) return
    confirmOpener = event.currentTarget
    confirmMode.value = 'retry_failed'
    confirmTarget.value = 'all'
    retryFailedStagesList.value = [...retryableFailedStages.value]
    misResetFormError.value = ''
    await nextTick()
    cancelButton.value?.focus()
}

async function confirmRetryTables(event) {
    const active = stage.value
    if (!active || active.key === 'mis' || !retryableStageTables.value.length) return
    confirmOpener = event.currentTarget
    confirmMode.value = 'retry_tables'
    confirmTarget.value = active.key
    retryTablesList.value = [...retryableStageTables.value]
    misResetFormError.value = ''
    await nextTick()
    cancelButton.value?.focus()
}

function jumpToMisResetForTable(tableName) {
    if (tableName && !selectedExcessTables.value.includes(tableName)) {
        selectedExcessTables.value = [...selectedExcessTables.value, tableName]
    }
    syncViewTab.value = 'tools'
    if (misStatus.value?.status !== 'ready') void loadMisLiveStatus()
}

async function confirmMisBehind(event) {
    if (!misBehindTables.value.length) return
    confirmOpener = event.currentTarget
    confirmMode.value = 'mis_behind'
    confirmTarget.value = 'mis'
    misResetFormError.value = ''
    await nextTick()
    cancelButton.value?.focus()
}

async function confirmMisReset(event) {
    confirmOpener = event.currentTarget
    confirmMode.value = 'mis_reset'
    confirmTarget.value = 'mis'
    misResetFormError.value = ''
    resetForm.value.pin = getStoredAdminPin() || resetForm.value.pin || ''
    await nextTick()
    cancelButton.value?.focus()
}

function toggleExcessTable(tableName) {
    const cur = new Set(selectedExcessTables.value)
    if (cur.has(tableName)) cur.delete(tableName)
    else cur.add(tableName)
    selectedExcessTables.value = Array.from(cur)
}

async function cancelStart() {
    confirmTarget.value = null
    confirmMode.value = 'normal'
    misResetFormError.value = ''
    resetForm.value.password = ''
    await nextTick()
    confirmOpener?.focus()
}

async function start() {
    const target = confirmTarget.value || 'all'
    if (!canStart.value) return
    if (confirmMode.value === 'mis_reset') {
        if (selectedExcessTables.value.length === 0) {
            misResetFormError.value = 'Pilih minimal 1 tabel Badilum > Lokal untuk di-reset.'
            return
        }
        if (!resetForm.value.pin.trim()) {
            misResetFormError.value = 'Masukkan PIN Admin terlebih dahulu.'
            return
        }
        if (misResetInfo.value?.needsMisCreds && (!resetForm.value.username.trim() || !resetForm.value.password)) {
            misResetFormError.value = 'Masukkan Username dan Password Administrator SIPP untuk Reset MIS.'
            return
        }
    }
    loadVersion++
    starting.value = true
    manualError.value = ''
    misResetFormError.value = ''
    try {
        let data
        if (confirmMode.value === 'mis_reset') {
            const headers = {
                'Content-Type': 'application/json',
                'X-SiCepu-Pin': resetForm.value.pin.trim()
            }
            const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/manual?stage=mis&reset=1`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    stage: 'mis',
                    reset: true,
                    tables: selectedExcessTables.value,
                    force: Boolean(resetForm.value.force),
                    username: resetForm.value.username.trim(),
                    password: resetForm.value.password
                }),
                signal: AbortSignal.timeout(12000)
            })
            data = await response.json().catch(() => null)
            if (!response.ok) {
                misResetFormError.value = data?.error || `HTTP ${response.status}`
                return
            }
            setStoredAdminPin(resetForm.value.pin.trim())
            resetForm.value.password = ''
            resetForm.value.username = ''
            resetForm.value.force = false
        } else if (confirmMode.value === 'mis_behind') {
            const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/manual?stage=mis`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stage: 'mis', tables: misBehindTables.value }),
                signal: AbortSignal.timeout(10000)
            })
            data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
        } else if (confirmMode.value === 'mis_resume') {
            const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/manual?stage=mis`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stage: 'mis', tables: resumeTablesList.value }),
                signal: AbortSignal.timeout(10000)
            })
            data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
        } else if (confirmMode.value === 'retry_failed') {
            const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/manual?stage=all`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stage: 'all', stages: retryFailedStagesList.value }),
                signal: AbortSignal.timeout(10000)
            })
            data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
        } else if (confirmMode.value === 'retry_tables') {
            const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/manual?stage=${encodeURIComponent(target)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stage: target, tables: retryTablesList.value }),
                signal: AbortSignal.timeout(10000)
            })
            data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
        } else if (confirmMode.value === 'eis_fast') {
            const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor/manual?stage=all&eisCore=1`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stage: 'all', eisCore: true }),
                signal: AbortSignal.timeout(10000)
            })
            data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
        } else {
            const partQuery = selectedSubParts.value.length > 0 && ['ma', 'pt', 'web'].includes(target)
                ? `&parts=${encodeURIComponent(selectedSubParts.value.join(','))}`
                : ''
            const suffix = target !== 'all' ? `/manual?stage=${encodeURIComponent(target)}${partQuery}` : '/manual'
            data = await get(suffix, 'POST')
        }
        const id = data?.id
        const prevMode = confirmMode.value
        const prevRetryStages = [...retryFailedStagesList.value]
        confirmTarget.value = null
        confirmMode.value = 'normal'
        selectedSubParts.value = []
        retryTablesList.value = []
        pinnedId.value = ''
        stagePinnedByUser.value = false
        selectedStage.value = prevMode === 'retry_failed'
            ? (prevRetryStages[0] || 'ma')
            : (target === 'all' ? 'ma' : target)
        retryFailedStagesList.value = []
        search.value = ''
        filterMode.value = 'all'
        follow.value = true
        await load({ id: id || undefined })
        void loadMisLiveStatus()
    } catch (failure) {
        const msg = failure.name === 'TimeoutError' || failure instanceof TypeError
            ? 'Respons mulai tidak diterima. Periksa status sebelum mencoba lagi.' : failure.message
        if (confirmMode.value === 'mis_reset') {
            misResetFormError.value = msg
        } else {
            manualError.value = msg
            confirmTarget.value = null
            await load()
        }
    } finally {
        starting.value = false
        if (mounted) connectStream()
    }
}

async function refreshFallback() {
    if (lastStreamSignal && Date.now() - lastStreamSignal > 12000) {
        lastStreamSignal = 0
        connection.value = 'reconnecting'
    }
    if (connection.value !== 'live') await load({ background: true })
    if (mounted) refreshTimer = setTimeout(refreshFallback, manual.value?.activeId ? 1000 : 3000)
}
const toolsBadgeCount = computed(() => misDiffTables.value.length)
function onCmdAction(event) {
    if (event?.detail === 'sync-ping') {
        syncViewTab.value = 'tools'
        void runPingCheck()
    }
}
const relayFlowState = computed(() => {
    if (Boolean(manual.value?.activeId && monitorFresh.value) || busy.value || pingBusy.value) return 'active'
    if (connection.value === 'live' && monitorFresh.value) return 'live'
    return 'idle'
})

watch(syncViewTab, tab => {
    if (tab === 'status') {
        void syncFilterSlider()
    }
})
async function syncFilterSlider() {
    await nextTick()
    const el = filterSwitchRef.value
    if (!el) {
        filterSwitchSlider.value = { left: 0, width: 0, visible: false }
        return
    }
    const activeBtn = el.querySelector('button[aria-pressed="true"]')
    if (!activeBtn) {
        filterSwitchSlider.value = { left: 0, width: 0, visible: false }
        return
    }
    filterSwitchSlider.value = {
        left: activeBtn.offsetLeft,
        width: activeBtn.offsetWidth,
        visible: true
    }
}
watch(filterSwitchRef, el => {
    if (el) {
        filterResizeObserver?.observe(el)
        void syncFilterSlider()
    }
})
watch([filterMode, selectedStage, diagnosticFilterKey, () => run.value?.id], () => {
    void syncFilterSlider()
})
onMounted(() => {
    mounted = true
    void load()
    void loadMisLiveStatus()
    void loadSyncStats()
    connectStream()
    refreshTimer = setTimeout(refreshFallback, 1500)
    clockTimer = setInterval(() => { now.value = Date.now() }, 1000)
    window.addEventListener('ns-cmd-action', onCmdAction)
    void syncFilterSlider()
    if (typeof ResizeObserver !== 'undefined') {
        filterResizeObserver = new ResizeObserver(() => { void syncFilterSlider() })
        if (filterSwitchRef.value) filterResizeObserver.observe(filterSwitchRef.value)
    }
})
onBeforeUnmount(() => {
    mounted = false
    clearTimeout(refreshTimer)
    clearInterval(clockTimer)
    clearTimeout(copyTimer)
    clearTimeout(misRefreshedTimer)
    window.removeEventListener('ns-cmd-action', onCmdAction)
    filterResizeObserver?.disconnect()
    loadVersion++
    if (stream) stream.close()
})
</script>

<template>
    <section class="sync-monitor" aria-labelledby="sync-heading">
        <header class="sync-heading" :class="{ 'ns-radar-scan-active': !run && (Boolean(manual?.activeId && monitorFresh) || busy || pingBusy) }">
            <div class="sync-heading-copy">
                <h1 id="sync-heading">Monitoring Sinkron</h1>
                <p class="sync-subline">
                    <span>MA → PT-Kepri → Web SIPP → MIS Badilum<template v-if="schedule?.enabled"> · Jadwal {{ schedule.times.join(' & ') }} WIB</template></span>
                    <span class="sync-live-pill" role="status" :data-state="connection" :data-stale="!monitorFresh">
                        <span class="sync-live-dot" aria-hidden="true" />
                        <span>{{ connection === 'live' ? 'Live' : connectionText }}</span>
                    </span>
                    <span v-if="misResetInfo?.runnerKind" class="sync-chip sync-runner-chip">
                        Runner: {{ misResetInfo.runnerKind === 'centos' ? 'CentOS Server' : 'Windows Lokal' }}
                        <template v-if="misResetInfo.resetCapable"> · Reset Siap</template>
                    </span>
                </p>
            </div>
            <div class="sync-heading-art" aria-hidden="true">
                <CourtFacadeArt class="sync-hero-art" :active="Boolean(manual?.activeId && monitorFresh) || busy || pingBusy" />
                <svg class="sync-relay-svg" :data-flow="relayFlowState" viewBox="0 0 240 96" fill="none">
                    <path
                        class="sync-relay-arc ns-svg-ambient ns-svg-ambient-loop"
                        d="M18 76 C68 18, 152 18, 224 44"
                        stroke="currentColor"
                        stroke-width="1.2"
                        stroke-dasharray="5 5"
                        opacity="0.6"
                    />
                    <path d="M36 84 C92 38, 162 42, 230 68" stroke="currentColor" stroke-width="1" opacity="0.28" />
                    <circle class="sync-relay-halo ns-svg-ambient ns-svg-ambient-loop" cx="88" cy="39" r="7" stroke="currentColor" stroke-width="1" opacity="0.4" />
                    <circle class="sync-relay-node ns-svg-ambient ns-svg-ambient-loop" cx="88" cy="39" r="3.5" fill="currentColor" opacity="0.72" />
                    <circle class="sync-relay-halo is-delay ns-svg-ambient ns-svg-ambient-loop" cx="158" cy="33" r="8" stroke="currentColor" stroke-width="1" opacity="0.44" />
                    <circle class="sync-relay-node is-delay ns-svg-ambient ns-svg-ambient-loop" cx="158" cy="33" r="4" fill="currentColor" opacity="0.9" />
                    <polygon class="sync-relay-node ns-svg-ambient ns-svg-ambient-loop" points="196,42 204,50 196,58 188,50" stroke="currentColor" stroke-width="1.3" opacity="0.78" />
                </svg>
            </div>
            <div class="sync-actions">
                <button
                    type="button"
                    class="ns-btn ns-btn-ghost ns-btn-icon"
                    :disabled="busy"
                    aria-label="Muat ulang"
                    title="Muat ulang laporan sinkron"
                    @click="load()"
                >
                    <Icon name="refresh" :size="15" :class="{ 'ns-spin': busy }" />
                </button>
                <button
                    v-if="manual?.enabled"
                    type="button"
                    class="ns-btn ns-btn-ghost sync-eis-fast-btn"
                    :disabled="!canStart || !!confirmTarget"
                    title="Sinkron cepat ~33 tabel inti perkara/EIS tanpa delegasi.xml"
                    @click="confirmEisFast($event)"
                >
                    Sinkron Kilat EIS
                </button>
                <button v-if="manual?.enabled" type="button" class="ns-btn ns-btn-primary" :disabled="!canStart || !!confirmTarget" @click="confirmStart('all', $event)">Jalankan semua</button>
            </div>
        </header>

        <nav class="sync-view-tabs" role="tablist" aria-label="Tampilan Monitoring Sinkron">
            <button
                type="button"
                role="tab"
                class="sync-view-tab"
                :class="{ 'is-active': syncViewTab === 'status' }"
                :aria-selected="syncViewTab === 'status'"
                @click="syncViewTab = 'status'"
            >
                <span>Status &amp; Log</span>
                <span v-if="manual?.activeId && monitorFresh" class="sync-tab-dot" aria-label="Proses aktif" />
                <span v-else-if="failures.length" class="sync-badge sync-badge-mini" data-tone="danger">{{ failures.length }}</span>
            </button>
            <button
                type="button"
                role="tab"
                class="sync-view-tab"
                :class="{ 'is-active': syncViewTab === 'tools' }"
                :aria-selected="syncViewTab === 'tools'"
                @click="syncViewTab = 'tools'"
            >
                <span>Alat &amp; MIS</span>
                <span v-if="toolsBadgeCount > 0" class="sync-badge sync-badge-mini" data-tone="warn">{{ toolsBadgeCount }}</span>
            </button>
        </nav>

        <section v-if="confirmTarget" class="sync-notice sync-confirm" aria-labelledby="sync-confirm-heading" @keydown.esc="!starting && cancelStart()">
            <h2 id="sync-confirm-heading">
                <template v-if="confirmMode === 'mis_reset'">Reset &amp; Sinkron Ulang Tabel MIS Badilum (Dengan PIN)</template>
                <template v-else-if="confirmMode === 'eis_fast'">Jalankan Sinkron Kilat (Inti EIS) sekarang?</template>
                <template v-else-if="confirmMode === 'mis_behind'">Kirim Tabel MIS Tertinggal ({{ misBehindTables.length }} Tabel)</template>
                <template v-else-if="confirmMode === 'mis_resume'">Lanjutkan Reset MIS Tertunda ({{ resumeTablesList.length }} Tabel)</template>
                <template v-else-if="confirmMode === 'retry_failed'">Ulangi Tahap Bermasalah ({{ retryFailedStagesList.map(k => jobs[k]).join(' → ') }})?</template>
                <template v-else-if="confirmMode === 'retry_tables'">Ulangi {{ retryTablesList.length }} Tabel Gagal ({{ jobs[confirmTarget] }})?</template>
                <template v-else>{{ confirmTarget === 'all' ? 'Kirim semua data sinkron sekarang?' : `Jalankan sinkron tahap ${jobs[confirmTarget]} sekarang?` }}</template>
            </h2>
            <p v-if="confirmMode === 'eis_fast'">
                Menjalankan <strong>~33 tabel inti perkara/EIS</strong> secara paralel 2 jalur:
                <strong>(MA + Web SIPP) → (PT-Kepri + MIS Badilum)</strong> tanpa <code>delegasi.xml</code> dan tanpa reset MIS (~1–1,5 menit).
                File XML vendor asli tidak diubah.
            </p>
            <div v-else-if="confirmMode === 'normal'" class="sync-confirm-body">
                <p>
                    <template v-if="confirmTarget === 'all'">Jalur paralel 2 gelombang: <strong>(MA + Web SIPP) → (PT-Kepri + MIS Badilum)</strong>.</template>
                    <template v-else>Hanya menjalankan tahap <strong>{{ jobs[confirmTarget] }}</strong>; tahap lain dilewati.</template>
                    Pengiriman berjalan ke tujuan asli dengan mode tanpa reset tabel MIS.
                </p>
                <div v-if="['ma', 'pt', 'web'].includes(confirmTarget)" class="sync-substep-picker" role="group" aria-label="Pilih sub-langkah SJA">
                    <span class="sync-meta-label">Sub-langkah:</span>
                    <button type="button" class="sync-filter-btn" :aria-pressed="selectedSubParts.length === 0" @click="selectedSubParts = []">Semua langkah</button>
                    <button type="button" class="sync-filter-btn" :aria-pressed="selectedSubParts.length === 1 && selectedSubParts[0] === 'job'" @click="selectedSubParts = ['job']">Hanya Sinkron Data (job.xml)</button>
                    <button v-if="confirmTarget !== 'web'" type="button" class="sync-filter-btn" :aria-pressed="selectedSubParts.length === 1 && selectedSubParts[0] === 'delegasi'" @click="selectedSubParts = ['delegasi']">Hanya Delegasi (delegasi.xml)</button>
                </div>
            </div>
            <p v-else-if="confirmMode === 'mis_behind'">
                Mengirim <strong>{{ misBehindTables.length }} tabel</strong> berstatus tertinggal (Lokal &gt; Badilum) tanpa reset:
                <strong>{{ misBehindTables.join(', ') }}</strong>.
            </p>
            <p v-else-if="confirmMode === 'mis_resume'">
                Melanjutkan pengiriman pasca-reset dari checkpoint <code>reset-resume.json</code> untuk:
                <strong>{{ resumeTablesList.join(', ') }}</strong> (tanpa reset ulang).
            </p>
            <p v-else-if="confirmMode === 'retry_failed'">
                Hanya mengulang tahap yang gagal/bermasalah: <strong>{{ retryFailedStagesList.map(k => jobs[k]).join(', ') }}</strong>.
                Tahap yang sudah selesai tidak diulang.
            </p>
            <p v-else-if="confirmMode === 'retry_tables'">
                Hanya mengulang <strong>{{ retryTablesList.length }} tabel gagal</strong> pada tahap <strong>{{ jobs[confirmTarget] }}</strong> menggunakan XML temporer (file asli vendor tidak diubah):
                <strong>{{ retryTablesList.join(', ') }}</strong>.
            </p>
            <div v-else class="sync-reset-box">
                <p>
                    Tabel terpilih akan di-reset di MIS Badilum lalu dikirim ulang secara bertahap per tahun/kuartal ({{ selectedExcessTables.length }} tabel:
                    <strong>{{ selectedExcessTables.join(', ') || 'belum dipilih' }}</strong>).
                </p>
                <div v-if="misResetInfo && !misResetInfo.pinConfigured" class="sync-notice sync-notice-danger">
                    PIN Admin belum dipasang. Pasang PIN Admin terlebih dahulu di menu <strong>Si Cepu → Pengaturan WA</strong>.
                </div>
                <div v-else class="sync-reset-fields">
                    <label class="sync-field">
                        <span>PIN Admin Bot/Sinkron</span>
                        <input v-model="resetForm.pin" type="password" autocomplete="off" placeholder="Masukkan PIN Admin" />
                    </label>
                    <template v-if="misResetInfo?.needsMisCreds">
                        <label class="sync-field">
                            <span>Username Admin SIPP</span>
                            <input v-model="resetForm.username" type="text" autocomplete="off" placeholder="Admin SIPP" />
                        </label>
                        <label class="sync-field">
                            <span>Password Admin SIPP</span>
                            <input v-model="resetForm.password" type="password" autocomplete="new-password" placeholder="Password Admin SIPP" />
                        </label>
                    </template>
                    <label v-if="selectedRequiresForce" class="sync-check-force">
                        <input v-model="resetForm.force" type="checkbox" />
                        <span>Izinkan reset paksa untuk selisih &gt; 50 atau lokal = 0</span>
                    </label>
                </div>
                <p v-if="misResetFormError" role="alert" class="sync-notice sync-notice-danger">{{ misResetFormError }}</p>
            </div>
            <div class="sync-actions">
                <button ref="cancelButton" type="button" class="ns-btn ns-btn-ghost" :disabled="starting" @click="cancelStart">Batal</button>
                <button
                    type="button"
                    class="ns-btn ns-btn-primary"
                    :disabled="!canStart || (confirmMode === 'mis_reset' && misResetInfo && !misResetInfo.pinConfigured)"
                    @click="start"
                >
                    {{ starting ? 'Memulai…' : confirmMode === 'mis_reset' ? 'Konfirmasi Reset & Kirim' : 'Ya, kirim sekarang' }}
                </button>
            </div>
        </section>

        <p v-if="manualError" role="alert" class="sync-notice sync-notice-danger">{{ manualError }}</p>
        <div v-if="manual?.activeId" class="sync-notice sync-notice-active sync-live-banner">
            <div>
                <strong>{{ monitorFresh ? 'Runner aktif' : 'Runner terakhir terlihat aktif' }}</strong>
                <template v-if="runningStage">
                    — {{ jobs[runningStage.key] }}<template v-if="runningStep"> · {{ parts[runningStep.part] }}</template>
                    <div class="sync-live-metrics">
                        <span v-if="liveStageProgress?.expected">
                            {{ fmt(liveStageProgress.count) }} / {{ fmt(liveStageProgress.expected) }} tabel ({{ liveStageProgress.percent }}%)
                        </span>
                        <span v-else>{{ stageViews[runningStage.key].tableCount }} tabel tercatat</span>
                        <span v-if="liveStageProgress?.etaText">{{ liveStageProgress.etaText }}</span>
                        <span v-if="monitorFresh">Berjalan {{ timeSince(runningStage.startedAt) }}</span>
                        <span v-if="runningStage.lastOutputAt && monitorFresh">Output terakhir {{ timeSince(runningStage.lastOutputAt) }} lalu</span>
                        <span v-else-if="runningStage.lastOutputAt">Output terakhir {{ stamp(runningStage.lastOutputAt) }}</span>
                        <span v-if="monitorFresh && !runningStage.lastOutputAt">Menunggu output log</span>
                        <span v-else-if="monitorFresh && noNewOutput">Belum ada output baru</span>
                    </div>
                    <div v-if="liveStageProgress?.expected" class="sync-live-progress" role="progressbar" :aria-valuenow="liveStageProgress.percent" aria-valuemin="0" aria-valuemax="100">
                        <div class="sync-live-progress-fill" :style="{ width: `${liveStageProgress.percent}%` }" />
                    </div>
                </template>
                <p v-else class="sync-stage-times">{{ selectedId === manual.activeId ? 'Menunggu tahap tercatat.' : 'Anda sedang melihat pelaksanaan lain.' }}</p>
            </div>
            <div class="sync-actions">
                <button v-if="selectedId !== manual.activeId || stagePinnedByUser" type="button" class="ns-btn ns-btn-ghost" @click="selectedId !== manual.activeId ? onRunSelected(manual.activeId, true) : followActiveStage()">Lihat proses aktif</button>
                <button v-if="misResetInfo?.canCancel !== false && !cancelConfirmOpen" type="button" class="ns-btn ns-btn-ghost" @click="openCancelConfirm">Hentikan Proses (PIN)</button>
            </div>
            <div v-if="cancelConfirmOpen" class="sync-cancel-bar">
                <input v-model="cancelPin" type="password" autocomplete="off" placeholder="PIN Admin untuk hentikan" aria-label="PIN Admin hentikan sinkron" @keyup.enter="submitCancelSync" />
                <button type="button" class="ns-btn ns-btn-primary sync-stage-run-btn" :disabled="cancelBusy" @click="submitCancelSync">
                    {{ cancelBusy ? 'Menghentikan…' : 'Hentikan Sekarang' }}
                </button>
                <button type="button" class="ns-btn ns-btn-ghost sync-stage-run-btn" :disabled="cancelBusy" @click="cancelConfirmOpen = false">Batal</button>
                <span v-if="cancelError" class="sync-stage-issue">{{ cancelError }}</span>
            </div>
        </div>
        <p v-if="unconfirmedRun && monitorFresh" role="status" class="sync-notice sync-notice-danger">Laporan ini belum selesai dan prosesnya tidak terkonfirmasi aktif. Periksa log sebelum menjalankan ulang.</p>
        <p v-if="isScheduleStale && !manual?.activeId" role="status" class="sync-notice">Jadwal otomatis belum mencatat pelaksanaan selesai baru dalam 12 jam terakhir.</p>
        <p v-if="manual?.blocked && monitorFresh" role="status" class="sync-notice">Runner masih terkunci. Periksa proses sebelumnya sebelum melepas kunci.</p>

        <template v-if="syncViewTab === 'status'">
            <section
                v-if="run"
                class="sync-overview-card"
                :class="{ 'ns-radar-scan-active': Boolean(manual?.activeId && monitorFresh) || busy || pingBusy }"
                aria-label="Ringkasan pelaksanaan sinkron"
            >
                <div v-if="lastRun" class="sync-last-top">
                    <div class="sync-last-main">
                        <label class="sync-run-select-wrap" for="sync-run">
                            <span class="sync-meta-label">Pelaksanaan</span>
                            <select id="sync-run" :value="selectedId" :disabled="busy" @change="onRunSelected($event.target.value)">
                                <option v-for="item in history" :key="item.id" :value="item.id">{{ shortTime(item.startedAt) }}</option>
                            </select>
                        </label>
                        <span v-if="selectedId === lastRun.id" class="sync-latest-pill">Terbaru</span>
                        <span v-if="statusLabels[selectedRunStatus]" class="sync-badge" :data-tone="toneFor(selectedRunStatus)">{{ statusLabels[selectedRunStatus] }}</span>
                        <span v-if="run.mode === 'eis_core'" class="sync-badge" data-tone="accent">Kilat EIS</span>
                        <span v-if="run.trigger" class="sync-chip">{{ triggerLabels[run.trigger] ?? run.trigger }}</span>
                    </div>
                    <div class="sync-overview-right">
                        <dl class="sync-run-timing">
                            <div><dt>Selesai</dt><dd>{{ stamp(run.finishedAt) }}</dd></div>
                            <div><dt>Durasi</dt><dd>{{ duration(run.startedAt, run.finishedAt) }}</dd></div>
                        </dl>
                    </div>
                </div>
            </section>

            <p v-if="error" role="alert" class="sync-notice sync-notice-danger">{{ error }}</p>
            <div v-if="busy && !run" class="sync-skeleton-wrap" aria-label="Memuat riwayat sinkron">
                <div v-for="i in 4" :key="i" class="sync-skeleton-card">
                    <div class="sync-skel-head">
                        <span class="ns-shimmer sync-skel-line" style="width: 52%; height: 14px"></span>
                        <span class="ns-shimmer sync-skel-pill"></span>
                    </div>
                    <span class="ns-shimmer sync-skel-line" style="width: 82%; height: 11px"></span>
                    <span class="ns-shimmer sync-skel-line" style="width: 60%; height: 11px"></span>
                </div>
            </div>
            <div v-else-if="!error && !configured" class="sync-empty-block">
                <p>Sumber laporan belum dikonfigurasi.</p>
            </div>
            <div v-else-if="!error && !run" class="sync-empty-block">
                <p>Belum ada laporan sinkron. Riwayat muncul setelah jadwal atau sinkron manual pertama berjalan.</p>
            </div>

            <template v-if="run">

            <section
                v-if="misStatus?.status === 'ready' || misStatus?.status === 'unavailable' || misResetInfo?.pendingResetResume?.length"
                class="sync-mis-strip"
                :class="{
                    'is-error': misStatus?.status === 'unavailable',
                    'is-warn': misStatus?.status === 'ready' && ((misStatus.summary?.behind || 0) > 0 || (misStatus.summary?.excess || 0) > 0 || (misResetInfo?.pendingResetResume?.length || 0) > 0)
                }"
                aria-label="Ringkasan langsung MIS Badilum"
            >
                <div class="sync-mis-strip-info">
                    <span
                        class="sync-mis-strip-dot"
                        :data-state="misStatus?.status === 'unavailable' ? 'danger' : (((misStatus?.summary?.behind || 0) > 0 || (misStatus?.summary?.excess || 0) > 0 || (misResetInfo?.pendingResetResume?.length || 0) > 0) ? 'warn' : 'ok')"
                        aria-hidden="true"
                    />
                    <template v-if="misStatus?.status === 'ready'">
                        <strong>MIS Live: {{ misStatus.summary?.ok || 0 }}/{{ misStatus.summary?.total || 0 }} sama</strong>
                        <span v-if="misStatus.summary?.behind > 0" class="sync-mis-strip-meta">· {{ misStatus.summary.behind }} tertinggal</span>
                        <span v-if="misStatus.summary?.excess > 0" class="sync-mis-strip-meta">· {{ misStatus.summary.excess }} butuh reset</span>
                        <span v-if="!misStatus.summary?.behind && !misStatus.summary?.excess" class="sync-mis-strip-meta">· Sinkron penuh</span>
                        <span v-if="misStatus.activeYear" class="sync-mis-strip-meta">· Thn {{ misStatus.activeYear }}</span>
                    </template>
                    <template v-else-if="misStatus?.status === 'unavailable'">
                        <strong>MIS Live gagal dihubungi:</strong>
                        <span class="sync-mis-strip-meta">{{ misStatus.error || 'Tidak merespons' }}</span>
                    </template>
                    <template v-if="misResetInfo?.pendingResetResume?.length">
                        <span class="sync-mis-strip-resume">
                            · Lanjutan reset tertunda: {{ misResetInfo.pendingResetResume.map(i => `${i.tabel}${i.lastCompletedYear ? ` (s.d. ${i.lastCompletedYear})` : ''}`).join(', ') }}
                        </span>
                    </template>
                </div>
                <div class="sync-actions">
                    <button
                        v-if="manual?.enabled && misResetInfo?.pendingResetResume?.length"
                        type="button"
                        class="ns-btn ns-btn-sm ns-btn-primary"
                        :disabled="!canStart || !!confirmTarget"
                        @click="confirmMisResume($event)"
                    >
                        Lanjutkan Reset ({{ misResetInfo.pendingResetResume.length }})
                    </button>
                    <button
                        v-if="manual?.enabled && misBehindTables.length > 0"
                        type="button"
                        class="ns-btn ns-btn-sm ns-btn-primary"
                        :disabled="!canStart || !!confirmTarget"
                        @click="confirmMisBehind($event)"
                    >
                        Kirim MIS ({{ misBehindTables.length }})
                    </button>
                    <button
                        type="button"
                        class="ns-btn ns-btn-sm ns-btn-ghost"
                        :disabled="misBusy"
                        @click="loadMisLiveStatus(true)"
                    >
                        {{ misBusy ? 'Mengecek…' : misJustRefreshed ? '✓ Diperbarui' : misStatus?.status === 'unavailable' ? 'Cek Ulang' : 'Segarkan' }}
                    </button>
                    <button
                        type="button"
                        class="ns-btn ns-btn-sm ns-btn-ghost"
                        @click="syncViewTab = 'tools'"
                    >
                        Detail MIS
                    </button>
                </div>
            </section>

            <section v-if="failures.length" class="sync-failures" aria-labelledby="sync-failures-heading">
                <span id="sync-failures-heading" class="sync-failures-label">Perlu diperiksa:</span>
                <div class="sync-actions">
                    <button v-for="item in failures" :key="item.key" type="button" class="ns-btn ns-btn-ghost sync-failure-btn sync-failure-link" @click="showFailures(item.key)">
                        {{ jobs[item.key] }} · {{ stageViews[item.key].failedTables ? `${stageViews[item.key].failedTables} tabel` : 'Error tahap' }}
                    </button>
                    <button
                        v-if="manual?.enabled && retryableFailedStages.length > 0 && retryableFailedStages.length < 4"
                        type="button"
                        class="ns-btn ns-btn-primary sync-failure-retry-btn"
                        :disabled="!canStart || !!confirmTarget"
                        @click="confirmRetryFailed($event)"
                    >
                        Ulangi Tahap Bermasalah ({{ retryableFailedStages.length }})
                    </button>
                    <button type="button" class="ns-btn ns-btn-ghost sync-failure-btn" @click="copySanitizedErrorReport">
                        {{ copiedErrorReport ? 'Laporan Tersalin!' : 'Salin Laporan Error' }}
                    </button>
                </div>
            </section>

            <div class="sync-workbench">
                <div class="sync-conduit-wrap" aria-hidden="true">
                    <svg class="sync-conduit-svg" viewBox="0 0 800 20" preserveAspectRatio="none" fill="none">
                        <line x1="100" y1="10" x2="700" y2="10" class="sync-conduit-track" />
                        <line
                            x1="100"
                            y1="10"
                            x2="700"
                            y2="10"
                            class="sync-conduit-flow"
                            :class="{ 'is-active': Boolean(runningStage && monitorFresh) }"
                        />
                        <circle
                            v-for="(item, idx) in run.stages"
                            :key="`node-${item.key}`"
                            :cx="100 + idx * 200"
                            cy="10"
                            :r="selectedStage === item.key ? 5.5 : 4"
                            class="sync-conduit-node"
                            :data-tone="toneFor(displayedStatus(item.status, unconfirmedRun))"
                            :data-selected="selectedStage === item.key"
                        />
                    </svg>
                    <span v-if="runningStage && monitorFresh" class="sync-conduit-pulse" />
                </div>

                <div class="sync-stages" role="group" aria-label="Tahap sinkron">
                    <button
                        v-for="item in run.stages"
                        :key="item.key"
                        type="button"
                        :aria-pressed="selectedStage === item.key"
                        :data-running="displayedStatus(item.status, unconfirmedRun) === 'running' && monitorFresh"
                        @click="selectStageTab(item.key)"
                    >
                        <span class="sync-stage-top">
                            <strong>{{ jobs[item.key] }}</strong>
                            <span class="sync-badge" :data-tone="toneFor(displayedStatus(item.status, unconfirmedRun))">
                                {{ statusLabels[displayedStatus(item.status, unconfirmedRun)] ?? 'Tidak tercatat' }}
                            </span>
                        </span>
                        <span class="sync-stage-meta">
                            <span>{{ stageViews[item.key].tableCount }} tabel</span>
                            <span v-if="stageMutations[item.key]?.hasChanges" class="sync-stage-delta">
                                <template v-if="stageMutations[item.key].inserted">+{{ fmt(stageMutations[item.key].inserted) }}</template>
                                <template v-if="stageMutations[item.key].updated"> ~{{ fmt(stageMutations[item.key].updated) }}</template>
                                <template v-if="stageMutations[item.key].deleted"> −{{ fmt(stageMutations[item.key].deleted) }}</template>
                            </span>
                            <span v-if="item.vendorWarningOnly" class="sync-vendor-ok">Data 100% · Catatan vendor</span>
                            <span v-else-if="stageViews[item.key].filters.failed" class="sync-stage-issue">{{ stageViews[item.key].filters.failed }} error</span>
                            <span v-if="stageViews[item.key].filters.mismatch" class="sync-stage-change">{{ stageViews[item.key].filters.mismatch }} selisih</span>
                        </span>
                        <span class="sync-stage-health">
                            <span class="sync-stage-last-ok">
                                Sukses: {{ (lastSuccess[item.key] || syncStats?.lastDataSuccess?.[item.key]) ? shortTime(lastSuccess[item.key] || syncStats.lastDataSuccess[item.key]) : 'Belum tercatat' }}
                            </span>
                        </span>
                    </button>
                </div>

                <Transition :name="stageSlideDir === 'back' ? 'sync-detail-wipe-back' : 'sync-detail-wipe'" mode="out-in">
                <section v-if="stage" :key="stage.key" class="sync-detail" aria-labelledby="sync-stage-heading">
                    <header>
                        <div>
                            <h2 id="sync-stage-heading" class="sync-sr-only">{{ jobs[stage.key] }}</h2>
                            <p class="sync-stage-times">
                                <strong>{{ jobs[stage.key] }}</strong> · Mulai: {{ stamp(stage.startedAt) }} · Selesai: {{ stamp(stage.finishedAt) }} · <span class="sync-duration-pill">{{ duration(stage.startedAt, stage.finishedAt) }}</span>
                            </p>
                        </div>
                        <div class="sync-stage-actions">
                            <span
                                v-if="syncStats?.totalRuns > 0 && (syncStats.stages?.[stage.key]?.dataSuccessRate ?? syncStats.stages?.[stage.key]?.successRate) != null"
                                class="sync-health-pct"
                                :data-tone="(syncStats.stages[stage.key].dataSuccessRate ?? syncStats.stages[stage.key].successRate) >= 90 ? 'success' : (syncStats.stages[stage.key].dataSuccessRate ?? syncStats.stages[stage.key].successRate) >= 70 ? 'warn' : 'danger'"
                            >
                                14h: {{ syncStats.stages[stage.key].dataSuccessRate ?? syncStats.stages[stage.key].successRate }}%<small v-if="syncStats.stages?.[stage.key]?.avgDurationSec != null"> · {{ formatAvgDuration(syncStats.stages[stage.key].avgDurationSec) }}</small>
                            </span>
                            <button
                                v-if="manual?.enabled && stage.key !== 'mis' && retryableStageTables.length > 0"
                                type="button"
                                class="ns-btn ns-btn-primary sync-stage-run-btn"
                                :disabled="!canStart || !!confirmTarget"
                                @click="confirmRetryTables($event)"
                            >
                                Ulangi Tabel Gagal ({{ retryableStageTables.length }})
                            </button>
                            <button v-if="manual?.enabled" type="button" class="ns-btn ns-btn-ghost sync-stage-run-btn" :disabled="!canStart || !!confirmTarget" @click="confirmStart(stage.key, $event)">
                                Jalankan {{ jobs[stage.key] }}
                            </button>
                        </div>
                    </header>

                <ul v-if="stage.steps.length" class="sync-steps" aria-label="Durasi langkah sinkron">
                    <li v-for="step in stage.steps" :key="step.part">
                        <span>{{ parts[step.part] }}</span>
                        <span class="sync-step-chip" :data-tone="toneFor(displayedStatus(step.status, unconfirmedRun))">{{ statusLabels[displayedStatus(step.status, unconfirmedRun)] }}</span>
                        <span class="sync-duration-pill">{{ step.finishedAt ? duration(step.startedAt, step.finishedAt) : step.status === 'running' && !unconfirmedRun && monitorFresh && step.startedAt ? timeSince(step.startedAt) : '—' }}</span>
                    </li>
                </ul>

                <div v-if="stage.diff && (stage.diff.newFailures.length || stage.diff.resolvedFailures.length)" class="sync-diff-bar">
                    <span v-if="stage.diff.newFailures.length" class="sync-badge" data-tone="danger">
                        +{{ stage.diff.newFailures.length }} error baru: {{ stage.diff.newFailures.slice(0, 4).join(', ') }}
                    </span>
                    <span v-if="stage.diff.resolvedFailures.length" class="sync-badge" data-tone="success">
                        ✓ {{ stage.diff.resolvedFailures.length }} teratasi dibanding run sebelumnya
                    </span>
                </div>

                <div v-if="selectedDiagnostics.length" class="sync-diag-cards" aria-label="Kelompok penyebab kendala">
                    <button
                        v-for="diag in selectedDiagnostics"
                        :key="diag.key"
                        type="button"
                        class="sync-diag-card"
                        :data-tone="diag.tone"
                        :aria-pressed="diagnosticFilterKey === diag.key"
                        @click="toggleDiagnosticFilter(diag.key)"
                    >
                        <div class="sync-diag-top">
                            <strong>{{ diag.title }}</strong>
                            <span class="sync-badge" :data-tone="diag.tone">{{ diag.count }}</span>
                        </div>
                        <small>{{ diag.advice }}</small>
                    </button>
                </div>

                <div class="sync-console-heading">
                    <h3 :id="`sync-console-${stage.key}`">Log Tabel Sinkron</h3>
                    <button v-if="(!follow && consoleCanScroll && visibleConsoleRows.length) || newRows > 0" type="button" class="ns-btn ns-btn-sm ns-btn-ghost sync-jump" @click="followOutput">
                        {{ newRows ? `${fmt(newRows)} baris baru · Lihat` : 'Ke baris terakhir' }}
                    </button>
                </div>
                <div class="sync-console-tools">
                    <div class="sync-search">
                        <label class="sr-only" for="sync-table-search">Cari tabel</label>
                        <input id="sync-table-search" v-model="search" type="search" placeholder="Cari tabel (contoh: perkara_pk)…" @keydown.escape="search = ''" />
                        <button
                            v-if="search"
                            type="button"
                            class="sync-search-clear"
                            aria-label="Hapus pencarian tabel"
                            title="Hapus pencarian"
                            @click="search = ''"
                        >×</button>
                    </div>
                    <div ref="filterSwitchRef" class="sync-filter-group" role="group" aria-label="Filter baris console">
                        <span
                            class="sync-filter-glider"
                            :style="{
                                transform: `translateX(${filterSwitchSlider.left}px)`,
                                width: `${filterSwitchSlider.width}px`,
                                opacity: filterSwitchSlider.visible && !diagnosticFilterKey ? 1 : 0
                            }"
                            aria-hidden="true"
                        />
                        <button v-for="(label, key) in filters" :key="key" type="button" class="sync-filter-btn" :class="{ 'has-issues': key === 'failed' && stageView.filters.failed }" :aria-pressed="filterMode === key && !diagnosticFilterKey" @click="filterMode = key; diagnosticFilterKey = ''">
                            {{ label }} ({{ stageView.filters[key] }})
                        </button>
                    </div>
                    <small v-if="search.trim()" class="sync-stage-times">{{ fmt(visibleConsoleRows.length) }} hasil</small>
                </div>

                <div ref="consoleBox" class="sync-console" tabindex="0" role="region" :aria-labelledby="`sync-console-${stage.key}`" @scroll="onConsoleScroll">
                    <template v-if="visibleConsoleRows.length">
                        <div v-for="(entry, rowIdx) in visibleConsoleRows" :key="entry.id" class="sync-row" :data-tone="entry.tone" :style="{ '--row-idx': Math.min(rowIdx, 7) }">
                            <span class="sync-row-badge" :data-tone="entry.tone">{{ entry.badge }}</span>
                            <div class="sync-row-name">
                                <strong :title="entry.table">{{ entry.table }}</strong>
                                <span v-if="entry.failed && entry.eisCore" class="sync-badge sync-badge-mini" data-tone="warn">PRIORITAS EIS</span>
                                <span v-if="entry.failed && selectedNewFailureSet.has(entry.table)" class="sync-badge sync-badge-mini" data-tone="danger">BARU</span>
                                <span v-if="entry.part && entry.part !== 'job' && String(entry.table || '').trim().toLowerCase() !== String(parts[entry.part] || '').trim().toLowerCase()" class="sync-chip">{{ parts[entry.part] }}</span>
                            </div>
                            <div v-if="entry.kind === 'error'" class="sync-row-msg">
                                <SyncLogDetail v-if="entry.fromLog" :message="entry.message" />
                                <span v-else>{{ entry.message }}</span>
                            </div>
                            <div v-else-if="entry.kind === 'sja'" class="sync-row-metrics">
                                <template v-if="entry.error">
                                    <span v-if="entry.source != null" class="sync-metric">Sumber <b>{{ fmt(entry.source) }}</b></span>
                                    <span v-if="entry.target != null" class="sync-metric" :data-alert="entry.diff">Target <b>{{ fmt(entry.target) }}</b></span>
                                    <SyncLogDetail :message="entry.error" />
                                </template>
                                <template v-else>
                                    <span class="sync-metric">Sumber <b>{{ fmt(entry.source) }}</b></span>
                                    <span class="sync-metric" :data-alert="entry.diff">
                                        Target <b>{{ fmt(entry.target) }}<template v-if="entry.afterTarget != null && entry.afterTarget !== entry.target"> → {{ fmt(entry.afterTarget) }}</template></b>
                                    </span>
                                    <span class="sync-deltas">
                                        <span :data-active="(entry.inserted || 0) > 0" data-delta="add">+{{ fmt(entry.inserted) }}</span>
                                        <span :data-active="(entry.updated || 0) > 0" data-delta="upd">~{{ fmt(entry.updated) }}</span>
                                        <span :data-active="(entry.deleted || 0) > 0" data-delta="del">−{{ fmt(entry.deleted) }}</span>
                                    </span>
                                </template>
                            </div>
                            <div v-else-if="entry.kind === 'mis'" class="sync-row-metrics">
                                <span class="sync-metric">Lokal <b>{{ fmt(entry.local) }}</b></span>
                                <span class="sync-metric">Badilum <b>{{ fmt(entry.before) }} → {{ fmt(entry.after) }}</b></span>
                                <span class="sync-outcome-text">{{ outcomes[entry.outcome] ?? '—' }}<template v-if="entry.reset"> · Reset: {{ outcomes[entry.reset] ?? entry.reset }}</template></span>
                                <span v-if="entry.outcome === 'accepted' && !entry.comparable" class="sync-stage-times">Jumlah tidak sebanding</span>
                                <SyncLogDetail v-if="entry.detail" :message="entry.detail" />
                                <button
                                    v-if="entry.outcome === 'skipped' && /reset dinonaktifkan/i.test(entry.detail || '')"
                                    type="button"
                                    class="ns-btn ns-btn-sm ns-btn-ghost"
                                    @click="jumpToMisResetForTable(entry.table)"
                                >
                                    Reset di Alat &amp; MIS →
                                </button>
                            </div>
                            <div v-else class="sync-row-metrics">
                                <span class="sync-metric">Lokal <b>{{ fmt(entry.local) }}</b></span>
                                <span class="sync-metric">Badilum <b>{{ fmt(entry.before) }}</b></span>
                                <span class="sync-outcome-text">{{ entry.state === 'running' ? 'Sedang dikirim…' : (outcomes[entry.state] ?? entry.state) }}</span>
                                <SyncLogDetail v-if="entry.detail" :message="entry.detail" />
                            </div>
                        </div>
                    </template>
                    <div v-else class="sync-console-empty">
                        <p>
                            <template v-if="search.trim()">Tidak ada tabel yang cocok dengan pencarian dan filter ini.</template>
                            <template v-else-if="filterMode !== 'all'">Tidak ada baris dengan status {{ filters[filterMode].toLowerCase() }} pada tahap ini.</template>
                            <template v-else>{{ runningStage?.key === stage.key ? 'Menunggu baris tabel pertama dari log…' : 'Belum ada baris tabel yang tercatat.' }}</template>
                        </p>
                        <button v-if="search.trim() || filterMode !== 'all' || diagnosticFilterKey" type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="search = ''; filterMode = 'all'; diagnosticFilterKey = ''">
                            Reset filter log
                        </button>
                    </div>
                </div>

                <details v-if="stage.tables.length" :key="stageId" class="sync-report-details">
                    <summary>Tabel lengkap ({{ stage.tables.length }})</summary>
                    <p class="sync-hint">{{ stage.key === 'mis' ? 'Jumlah Badilum tidak selalu mewakili periode pengiriman yang sama. Jumlah sama bukan verifikasi isi baris.' : 'Jumlah sumber dan target sesuai log SJA; jumlah target akhir tidak disimpulkan dari operasi tulis.' }}</p>
                    <div class="sync-table" tabindex="0" role="region" :aria-label="`Rincian tabel ${jobs[stage.key]}`">
                        <table>
                            <thead v-if="stage.key === 'mis'"><tr><th scope="col">Tabel</th><th scope="col">Lokal</th><th scope="col">Badilum sebelum</th><th scope="col">Badilum sesudah</th><th scope="col">Pengiriman</th><th scope="col">Reset</th></tr></thead>
                            <thead v-else><tr><th scope="col">Tabel</th><th scope="col">Sumber</th><th scope="col">Target tercatat</th><th scope="col">Tambah</th><th scope="col">Ubah</th><th scope="col">Hapus</th><th scope="col">Keterangan / Error</th></tr></thead>
                            <tbody>
                                <tr v-for="(row, index) in stage.tables" :key="index" :class="{ 'sync-table-row-err': !!row.error }">
                                    <th scope="row">{{ row.table }}<small v-if="row.part === 'delegasi'">Delegasi</small></th>
                                    <template v-if="stage.key === 'mis'">
                                        <td>{{ fmt(row.local) }}</td><td>{{ fmt(row.before) }}</td><td>{{ fmt(row.after) }}</td>
                                        <td class="sync-text">{{ outcomes[row.outcome] ?? '—' }}<small v-if="row.outcome && !row.comparable && row.before !== null">Jumlah tidak sebanding</small><small v-if="row.detail">{{ row.detail }}</small></td>
                                        <td class="sync-text">{{ outcomes[row.reset] ?? '—' }}</td>
                                    </template>
                                    <template v-else>
                                        <td>{{ fmt(row.source) }}</td><td>{{ fmt(row.target) }}</td>
                                        <template v-if="row.error">
                                            <td>—</td><td>—</td><td>—</td>
                                            <td class="sync-text sync-table-err"><SyncLogDetail :message="row.error" /></td>
                                        </template>
                                        <template v-else>
                                            <td>{{ fmt(row.inserted) }}</td><td>{{ fmt(row.updated) }}</td><td>{{ fmt(row.deleted) }}</td>
                                            <td class="sync-text">
                                                <template v-if="row.source != null && row.target != null && row.source !== (row.target + (row.inserted || 0) - (row.deleted || 0))">
                                                    <span :class="row.part === 'delegasi' && row.source < (row.target + (row.inserted || 0) - (row.deleted || 0)) ? 'sync-table-muted' : 'sync-table-err'">
                                                        {{ row.part === 'delegasi' && row.source < (row.target + (row.inserted || 0) - (row.deleted || 0)) ? 'Target lebih (Delegasi)' : 'Selisih jumlah baris' }}
                                                    </span>
                                                </template>
                                                <template v-else-if="(row.inserted || 0) + (row.updated || 0) + (row.deleted || 0) > 0">Berubah</template>
                                                <template v-else>Sama</template>
                                            </td>
                                        </template>
                                    </template>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </details>
            </section>
            </Transition>
            </div>
        </template>
        </template>

        <section v-else class="sync-tools-stack" aria-label="Alat diagnostik, MIS Live, dan ekspor sinkron">
            <article class="sync-tool-card" aria-label="Status Live MIS Badilum">
                <div class="sync-mis-live-head">
                    <div>
                        <strong class="sync-mis-live-title sync-tool-title-row">
                            <span class="sync-tool-icon" aria-hidden="true"><Icon name="sync" :size="16" /></span>
                            <span>MIS Badilum (192.168.1.2/mis)</span>
                        </strong>
                        <p class="sync-stage-times" v-if="misStatus?.status === 'ready'">
                            {{ misStatus.summary?.ok || 0 }}/{{ misStatus.summary?.total || 0 }} sama ·
                            Tertinggal: {{ misStatus.summary?.behind || 0 }} ·
                            Badilum &gt; Lokal: {{ misStatus.summary?.excess || 0 }}
                            <template v-if="misStatus.summary?.knownBug"> · Bug Tilang: {{ misStatus.summary.knownBug }}</template>
                            · Dicek {{ stamp(misStatus.checkedAt) }}
                        </p>
                        <p class="sync-stage-times" v-else-if="misStatus?.error">
                            MIS lokal belum dapat dihubungi: {{ misStatus.error }}
                        </p>
                        <p class="sync-stage-times" v-else>Memeriksa jumlah tabel MIS lokal vs Badilum…</p>
                    </div>
                    <div class="sync-actions">
                        <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" :disabled="misBusy" @click="loadMisLiveStatus(true)">
                            <span v-if="misBusy" class="sync-micro-spinner" aria-hidden="true" />
                            <span>{{ misBusy ? 'Mengecek…' : 'Cek MIS Live' }}</span>
                        </button>
                        <button
                            v-if="manual?.enabled"
                            type="button"
                            class="ns-btn ns-btn-sm ns-btn-ghost"
                            :disabled="!canStart || !!confirmTarget"
                            title="Sinkron cepat ~33 tabel inti penentu skor EIS tanpa reset"
                            @click="triggerEisCoreSync()"
                        >
                            Sinkron Inti EIS
                        </button>
                        <button
                            v-if="manual?.enabled && misBehindTables.length > 0"
                            type="button"
                            class="ns-btn ns-btn-sm ns-btn-ghost"
                            :disabled="!canStart || !!confirmTarget"
                            title="Kirim cepat hanya tabel yang tertinggal di MIS tanpa reset"
                            @click="confirmMisBehind($event)"
                        >
                            Kirim Tertinggal ({{ misBehindTables.length }})
                        </button>
                        <button
                            v-if="manual?.enabled && misExcessTables.length > 0 && misResetInfo?.resetCapable !== false"
                            type="button"
                            class="ns-btn ns-btn-sm ns-btn-primary"
                            :disabled="!canStart || !!confirmTarget || selectedExcessTables.length === 0"
                            @click="confirmMisReset($event)"
                        >
                            Reset &amp; Sinkron MIS ({{ selectedExcessTables.length }})
                        </button>
                    </div>
                </div>
                <div v-if="misDiffTables.length > 0" class="sync-mis-diff-list">
                    <label
                        v-for="tbl in misDiffTables"
                        :key="tbl.tabel"
                        class="sync-mis-diff-chip"
                        :data-state="tbl.state"
                    >
                        <input
                            v-if="tbl.state === 'excess'"
                            type="checkbox"
                            :checked="selectedExcessTables.includes(tbl.tabel)"
                            @change="toggleExcessTable(tbl.tabel)"
                        />
                        <strong>{{ tbl.tabel }}</strong>
                        <span>Lokal {{ fmt(tbl.lokal) }} / Badilum {{ fmt(tbl.badilum) }} ({{ tbl.diff > 0 ? `+${tbl.diff}` : tbl.diff }})</span>
                    </label>
                </div>
                <p v-else-if="misStatus?.status === 'ready'" class="sync-stage-times">Tidak ada selisih tabel antara Lokal dan Badilum.</p>
            </article>

            <article class="sync-tool-card" aria-label="Tes koneksi tujuan sinkron">
                <div class="sync-tool-card-head">
                    <div>
                        <strong class="sync-mis-live-title sync-tool-title-row">
                            <span class="sync-tool-icon" aria-hidden="true"><Icon name="activity" :size="16" /></span>
                            <span>Tes Koneksi Tujuan</span>
                        </strong>
                        <p class="sync-stage-times">
                            <template v-if="pingResult">Terakhir dicek {{ shortTime(pingResult.checkedAt) }}</template>
                            <template v-else>Periksa keterjangkauan server MA, PT-Kepri, Web SIPP, dan MIS Badilum.</template>
                        </p>
                    </div>
                    <div class="sync-actions">
                        <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" :disabled="pingBusy" @click="runPingCheck()">
                            <span v-if="pingBusy" class="sync-micro-spinner" aria-hidden="true" />
                            <span>{{ pingBusy ? 'Mengecek Koneksi…' : 'Tes Koneksi' }}</span>
                        </button>
                        <button v-if="pingResult" type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="pingResult = null">Bersihkan</button>
                    </div>
                </div>
                <p v-if="pingResult?.error" class="sync-stage-issue">{{ pingResult.error }}</p>
                <div v-else-if="pingResult?.targets?.length" class="sync-ping-grid">
                    <div v-for="t in pingResult.targets" :key="t.key" class="sync-ping-item" :data-ok="t.reachable">
                        <span class="sync-badge" :data-tone="t.reachable ? 'success' : 'danger'">
                            {{ jobs[t.key] || t.key }}: {{ t.reachable ? `${t.latencyMs ?? '—'} ms` : 'Terputus' }}
                        </span>
                        <small>{{ t.detail }}</small>
                    </div>
                </div>
            </article>
        </section>
    </section>
</template>

<style scoped>
.sync-monitor {
    --sync-ok-fg: var(--success);
    --sync-ok-bg: var(--success-soft);
    --sync-warn-fg: color-mix(in srgb, var(--warn) 72%, var(--text));
    --sync-warn-bg: var(--warn-soft);
    --sync-err-fg: var(--danger);
    --sync-err-bg: var(--danger-soft);
    --sync-info-fg: var(--info);
    --sync-info-bg: var(--accent-soft);
    width: 100%; max-width: 1480px; margin-inline: auto; padding-block: 4px 24px; min-width: 0;
}

.sync-heading, .sync-detail > header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.sync-heading { position: relative; overflow: hidden; padding: 6px 0 14px 14px; border-bottom: 1px solid var(--border); }
.sync-heading::before { content: ''; position: absolute; left: 0; top: 8px; bottom: 16px; width: 3px; border-radius: 2px; background: var(--p3-cyan, var(--accent)); transform-origin: top center; animation: ns-p3-card-in 260ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.sync-heading::after { content: ''; position: absolute; top: -14px; right: 200px; width: 120px; height: 150%; background: linear-gradient(160deg, color-mix(in srgb, var(--p3-cyan, var(--accent)) 8%, transparent), transparent 72%); clip-path: polygon(36% 0, 100% 0, 64% 100%, 0% 100%); pointer-events: none; animation: sync-caustic-drift 12s ease-in-out infinite alternate; }
@keyframes sync-caustic-drift {
    from { transform: translate3d(-6px, 0, 0); }
    to { transform: translate3d(8px, 4px, 0); }
}
.sync-heading-copy, .sync-actions { position: relative; z-index: 1; }
.sync-heading-art { position: absolute; inset: 0 22% 0 26%; width: 52%; height: 100%; pointer-events: none; z-index: 0; overflow: hidden; }
.sync-hero-art { width: 100%; height: 100%; }
.sync-relay-svg { position: absolute; right: 180px; top: 0; bottom: 0; width: 260px; height: 100%; color: var(--p3-cyan, var(--accent)); opacity: 0.48; }
.sync-relay-svg[data-flow='active'] .sync-relay-arc { animation: sync-relay-dash 1.8s linear infinite; }
.sync-relay-svg[data-flow='live'] .sync-relay-arc { animation: sync-relay-dash 6.5s linear infinite; }
.sync-relay-svg[data-flow='idle'] .sync-relay-arc { animation: none; }
.sync-relay-node,
.sync-relay-halo { transform-box: fill-box; transform-origin: center; }
.sync-relay-svg[data-flow='active'] .sync-relay-halo { animation: sync-relay-halo-pulse 1.8s cubic-bezier(0.16, 1, 0.3, 1) infinite; }
.sync-relay-svg[data-flow='live'] .sync-relay-halo { animation: sync-relay-halo-pulse 4.4s cubic-bezier(0.16, 1, 0.3, 1) infinite; }
.sync-relay-svg[data-flow='active'] .sync-relay-node { animation: sync-relay-node-pulse 1.8s ease-in-out infinite alternate; }
.sync-relay-halo.is-delay,
.sync-relay-node.is-delay { animation-delay: 0.45s !important; }
@keyframes sync-relay-dash {
    from { stroke-dashoffset: 40; }
    to { stroke-dashoffset: 0; }
}
@keyframes sync-relay-halo-pulse {
    0% { transform: scale(0.7); opacity: 0.65; }
    100% { transform: scale(1.75); opacity: 0; }
}
@keyframes sync-relay-node-pulse {
    from { opacity: 0.6; transform: scale(0.92); }
    to { opacity: 1; transform: scale(1.1); }
}
.sync-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.sync-heading h1 { font-family: var(--font-display); margin: 0; font-size: var(--text-page-title, 1.85rem); font-weight: 700; line-height: 1.15; letter-spacing: var(--tracking-page-title, -0.025em); }
.sync-heading p, .sync-stage-times, .sync-detail .sync-hint { margin: 5px 0 0; color: var(--text-2); font-size: .875rem; }
.sync-subline { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.sync-live-pill { display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px; border-radius: 999px; font-size: .76rem; font-weight: 700; background: var(--info-soft); color: var(--p3-text-accent, var(--accent)); border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 35%, transparent); }
.sync-live-pill[data-stale='true'] { background: var(--warn-soft); color: var(--sync-warn-fg); border-color: color-mix(in srgb, var(--warn) 38%, transparent); }
.sync-live-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.sync-live-pill[data-state='live'] .sync-live-dot { background: var(--success); box-shadow: 0 0 6px var(--success); }
.sync-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.ns-btn-icon { width: 36px; min-width: 36px; padding: 0; }
.sync-actions .ns-btn-primary { color: #fff; }
.sync-eis-fast-btn {
    white-space: nowrap;
    background: var(--control-bg, var(--surface));
    border-color: var(--control-border, var(--border));
}
.sync-confirm h2 { margin: 0; font-size: 1.125rem; }
.sync-confirm p { margin: 4px 0 12px; max-width: 62ch; }
.sync-notice { padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; margin: 16px 0; background: var(--surface); }
.sync-notice-danger { border-color: var(--sync-err-fg); background: var(--sync-err-bg); color: var(--sync-err-fg); }
.sync-notice-active { border-color: var(--accent); background: var(--accent-soft); }
.sync-live-banner { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
.sync-live-metrics { display: flex; flex-wrap: wrap; gap: 3px 14px; margin-top: 4px; color: var(--text-2); font-size: .875rem; font-variant-numeric: tabular-nums; }
.sync-heading .sync-connection[data-stale='true'] { color: var(--sync-warn-fg); }
.sync-stage-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sync-stage-run-btn { font-size: .8rem; padding: 5px 10px; }

.sync-overview-card { display: flex; flex-direction: column; gap: 10px; margin-top: 12px; padding: 10px 2px 13px; border: 0; border-bottom: 1px solid var(--border-soft, var(--border)); border-radius: 0; background: transparent; box-shadow: none; animation: ns-p3-card-in 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.sync-last-top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px 20px; width: 100%; }
.sync-last-main { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.sync-overview-right { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; }
.sync-view-tabs {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 14px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0;
}
.sync-view-tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 38px;
    padding: 8px 14px;
    border: 0;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    background: transparent;
    color: var(--text-2);
    font: inherit;
    font-size: 0.88rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: color 150ms ease, border-color 150ms ease;
}
.sync-view-tab:hover { color: var(--text); }
.sync-view-tab.is-active {
    color: var(--p3-text-accent, var(--accent));
    border-bottom-color: var(--p3-cyan, var(--accent));
}
.sync-tab-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--success);
    box-shadow: 0 0 6px var(--success);
}
.sync-tools-stack {
    display: grid;
    gap: 14px;
    margin-top: 16px;
}
.sync-tool-card {
    display: grid;
    gap: 12px;
    padding: 16px 18px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 12px);
    background: var(--surface);
    box-shadow: var(--card-shadow, none);
}
.sync-tool-card-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 10px 16px;
}
.sync-tool-title-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}
.sync-tool-icon {
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    background: var(--accent-soft);
    color: var(--accent);
    flex-shrink: 0;
}
.sync-micro-spinner {
    display: inline-block;
    width: 12px;
    height: 12px;
    border: 1.8px solid color-mix(in srgb, var(--accent) 28%, transparent);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: sync-spin 700ms linear infinite;
    flex-shrink: 0;
}
@keyframes sync-spin { to { transform: rotate(360deg); } }
.sync-run-select-wrap { display: inline-flex; align-items: center; gap: 8px; }
.sync-latest-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 0.74rem; font-weight: 700; background: var(--p3-cobalt-soft, var(--accent-soft)); color: var(--p3-text-accent, var(--accent)); border: 0; }
.sync-run-select-wrap select { font: inherit; font-size: .85rem; background: var(--control-bg, var(--surface)); color: var(--text); border: 1px solid var(--control-border, var(--border)); box-shadow: var(--control-shadow, none); border-radius: var(--radius-md, 8px); padding: 0 10px; min-height: 0; height: 36px; max-width: 100%; }
.sync-run-timing { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 0; }
.sync-run-timing > div { display: grid; gap: 2px; }
.sync-run-timing dt { font-size: 0.75rem; color: var(--text-2); }
.sync-run-timing dd { margin: 0; font-family: var(--font-mono); font-size: .82rem; font-variant-numeric: tabular-nums; color: var(--text); }
.sync-success-wrap { width: 100%; border-top: 1px solid var(--border-soft, var(--border)); padding-top: 10px; }
.sync-success-toggle { display: none; }
.sync-success-collapse { display: block; }
.sync-health-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); width: 100%; gap: 10px 16px; }
.sync-health-cell { display: grid; gap: 3px; min-width: 0; }
.sync-health-cell + .sync-health-cell { border-inline-start: 1px solid var(--border-soft, var(--border)); padding-inline-start: 14px; }
.sync-health-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.sync-health-name { font-size: .8rem; font-weight: 700; color: var(--text); }
.sync-health-pct { font-family: var(--font-mono); font-size: .82rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.sync-health-pct small { font-family: var(--font-sans); font-weight: 500; color: var(--text-3); }
.sync-health-pct[data-tone='success'] { color: var(--sync-ok-fg); }
.sync-health-pct[data-tone='warn'] { color: var(--sync-warn-fg); }
.sync-health-pct[data-tone='danger'] { color: var(--sync-err-fg); }
.sync-health-time { font-family: var(--font-mono); font-size: .76rem; color: var(--text-2); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.sync-drawer-section { border-top: 1px solid var(--border-soft, var(--border)); padding-top: 12px; display: grid; gap: 10px; }
.sync-empty-block { padding: 32px 16px; text-align: center; color: var(--text-2); font-size: .9rem; }
.sync-empty-block p { margin: 0; }
.sync-failures { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; margin-top: 12px; padding: 8px 12px; border-radius: 0 8px 8px 0; border: 0; border-inline-start: 3px solid var(--danger); background: color-mix(in srgb, var(--sync-err-bg) 72%, transparent); }
.sync-failures-label { font-size: .84rem; font-weight: 700; color: var(--sync-err-fg); }
.sync-failure-btn { min-height: 0; height: 30px; padding: 0 10px; font-size: .8rem; font-weight: 650; color: var(--sync-err-fg); border-color: color-mix(in srgb, var(--danger) 30%, transparent); background: transparent; transition: background-color 140ms cubic-bezier(0.16, 1, 0.3, 1), border-color 140ms cubic-bezier(0.16, 1, 0.3, 1); }
.sync-failure-btn:hover { background: color-mix(in srgb, var(--danger) 10%, transparent); }
.sync-failure-link { border-color: transparent; background: color-mix(in srgb, var(--danger) 10%, transparent); text-decoration: underline; text-underline-offset: 2px; }
.sync-failure-link:hover { background: color-mix(in srgb, var(--danger) 16%, transparent); }
.sync-meta-label { font-size: .8125rem; color: var(--text-2); }
.sync-last-time { font-variant-numeric: tabular-nums; font-size: .95rem; }

.sync-workbench {
    margin: 14px 0 16px;
    border: 1px solid color-mix(in srgb, var(--border) 78%, transparent);
    border-radius: 14px;
    background: var(--surface);
    box-shadow: none;
    overflow: hidden;
}
.sync-conduit-wrap {
    position: relative;
    height: 18px;
    padding: 3px 0 0;
    background: var(--surface-2);
    border-bottom: 0;
}
.sync-conduit-svg { width: 100%; height: 14px; display: block; }
.sync-conduit-track { stroke: color-mix(in srgb, var(--border) 95%, transparent); stroke-width: 1.5; }
.sync-conduit-flow { stroke: var(--p3-cyan, var(--accent)); stroke-width: 2; stroke-dasharray: 8 6; opacity: 0.48; }
.sync-conduit-flow.is-active { opacity: 0.92; animation: sync-conduit-dash 1.2s linear infinite; }
@keyframes sync-conduit-dash {
    from { stroke-dashoffset: 28; }
    to { stroke-dashoffset: 0; }
}
.sync-conduit-node { fill: var(--surface); stroke: var(--border); stroke-width: 2; transition: fill 180ms ease, stroke 180ms ease; }
.sync-conduit-node[data-tone='success'] { stroke: var(--sync-ok-fg); }
.sync-conduit-node[data-tone='warn'] { stroke: var(--sync-warn-fg); }
.sync-conduit-node[data-tone='danger'] { stroke: var(--sync-err-fg); }
.sync-conduit-node[data-tone='accent'] { stroke: var(--p3-cyan, var(--accent)); }
.sync-conduit-node[data-selected='true'] { fill: var(--p3-cyan, var(--accent)); stroke: var(--p3-cyan, var(--accent)); }
.sync-conduit-pulse {
    position: absolute;
    top: 8px;
    left: 12.5%;
    width: 12px;
    height: 3px;
    border-radius: 999px;
    background: var(--p3-cyan, var(--accent));
    box-shadow: 0 0 8px var(--p3-cyan, var(--accent));
    animation: sync-packet-glide 2.2s linear infinite;
}
@keyframes sync-packet-glide {
    0% { transform: translateX(0); opacity: 0.25; }
    15% { opacity: 1; }
    85% { opacity: 1; }
    100% { transform: translateX(520px); opacity: 0.25; }
}

.sync-stages { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); background: var(--surface-2); border-bottom: 1px solid var(--border); }
.sync-stages button { position: relative; overflow: hidden; text-align: left; font: inherit; color: var(--text); background: transparent; border: 0; padding: 11px 15px 12px; cursor: pointer; display: grid; gap: 5px; animation: ns-p3-card-in 210ms cubic-bezier(0.16, 1, 0.3, 1) both; transition: background 160ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 160ms cubic-bezier(0.16, 1, 0.3, 1); }
.sync-stages button + button { border-inline-start: 1px solid var(--border-soft, var(--border)); }
.sync-stages button:nth-child(2) { animation-delay: 25ms; }
.sync-stages button:nth-child(3) { animation-delay: 50ms; }
.sync-stages button:nth-child(4) { animation-delay: 75ms; }
.sync-stages button:hover { background: color-mix(in srgb, var(--p3-cobalt-soft, var(--accent-soft)) 65%, transparent); }
.sync-stages button[aria-pressed='true'] { background: var(--surface); box-shadow: inset 0 -3px 0 var(--p3-cyan, var(--accent)); }
.sync-stages button[data-running='true'] { border-color: color-mix(in srgb, var(--p3-cyan, var(--accent)) 60%, var(--border)); }
.sync-stages button[data-running='true']::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 -45%;
    width: 44%;
    background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--p3-cyan, #38bdf8) 22%, transparent), transparent);
    clip-path: polygon(30% 0, 62% 0, 38% 100%, 6% 100%);
    animation: sync-stage-scan 2.1s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    pointer-events: none;
}
@keyframes sync-stage-scan {
    from { transform: translateX(-110%); }
    to { transform: translateX(360%); }
}
.sync-detail-wipe-enter-active,
.sync-detail-wipe-back-enter-active {
    transition: opacity 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), clip-path 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.sync-detail-wipe-leave-active,
.sync-detail-wipe-back-leave-active {
    transition: opacity 90ms ease-in, transform 90ms ease-in;
}
.sync-detail-wipe-enter-from { opacity: 0; transform: translateX(10px); clip-path: polygon(2.5% 0, 100% 0, 100% 100%, 0 100%); }
.sync-detail-wipe-back-enter-from { opacity: 0; transform: translateX(-10px); clip-path: polygon(0 0, 97.5% 0, 100% 100%, 0 100%); }
.sync-detail-wipe-enter-to,
.sync-detail-wipe-back-enter-to { opacity: 1; transform: translateX(0); clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%); }
.sync-detail-wipe-leave-to { opacity: 0; transform: translateX(-6px); }
.sync-detail-wipe-back-leave-to { opacity: 0; transform: translateX(6px); }
.sync-stage-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.sync-stage-meta { display: flex; flex-wrap: wrap; gap: 6px 10px; font-size: .84rem; color: var(--text-2); font-variant-numeric: tabular-nums; }
.sync-stage-health { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 10px; margin-top: 2px; padding-top: 6px; border-top: 1px solid var(--border-soft, var(--border)); font-size: 0.75rem; color: var(--text-2); font-variant-numeric: tabular-nums; }
.sync-stage-health .sync-health-pct { font-size: .75rem; }
.sync-stage-last-ok { font-family: var(--font-mono); font-size: 0.71rem; letter-spacing: -0.02em; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sync-stage-issue { color: var(--sync-err-fg); font-weight: 600; }
.sync-stage-change { color: var(--sync-warn-fg); font-weight: 600; }

.sync-badge, .sync-chip, .sync-step-chip { display: inline-flex; align-items: center; border-radius: 6px; font-size: .76rem; font-weight: 700; padding: 2px 9px; line-height: 1.4; }
.sync-chip { background: color-mix(in srgb, var(--surface-2) 88%, var(--border)); color: var(--text-2); border: 0; }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='success'] { background: var(--sync-ok-bg); color: var(--sync-ok-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='warn'] { background: var(--sync-warn-bg); color: var(--sync-warn-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='danger'] { background: var(--sync-err-bg); color: var(--sync-err-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='accent'] { background: var(--sync-info-bg); color: var(--sync-info-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='muted'] { background: var(--surface-2); color: var(--text-2); }

.sync-monitor :is(button, select, input, [tabindex]):focus-visible { outline: 2px solid var(--p3-cyan, var(--accent)); outline-offset: 2px; }
.sync-detail { padding: 16px 18px 18px; background: var(--surface); min-width: 0; }
.sync-detail h2 { font-family: var(--font-display); font-size: 1.4rem; margin: 0; }
.sync-duration-pill { font-size: .85rem; font-variant-numeric: tabular-nums; color: var(--text-2); }
.sync-steps { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: 8px 14px; margin: 12px 0 0; }
.sync-steps li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding-block: 6px; border-bottom: 1px solid var(--border-soft, var(--border)); font-size: .875rem; }

.sync-console-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
.sync-console-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 8px; }
.sync-search { position: relative; display: flex; align-items: center; min-width: 220px; flex: 0 1 260px; }
.sync-search input { width: 100%; min-width: 0; max-width: 100%; min-height: 0; height: 36px; border: 1px solid var(--control-border, var(--border)); border-radius: 8px; padding: 0 28px 0 10px; background: var(--control-bg, var(--bg-2)); box-shadow: var(--control-shadow, none); color: var(--text); font: inherit; font-size: .86rem; transition: border-color 150ms ease, box-shadow 150ms ease; }
.sync-search input:focus { border-color: var(--p3-cyan, var(--accent)); box-shadow: 0 0 0 3px var(--accent-soft); outline: none; }
.sync-search-clear { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); width: 22px; height: 22px; min-height: 0; display: grid; place-items: center; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--text-3); font-size: 1rem; line-height: 1; cursor: pointer; transition: color 140ms ease, background-color 140ms ease; }
.sync-search-clear:hover { color: var(--text); background: var(--surface-2); }
.sync-jump { max-width: 100%; }
.sync-console-heading h3 { margin: 0; font-size: .95rem; }
.sync-filter-group { position: relative; display: flex; flex-wrap: nowrap; overflow-x: auto; gap: 2px; padding: 3px; min-height: 36px; align-items: center; background: var(--surface-2); border: 0; border-radius: 8px; }
.sync-filter-glider { position: absolute; top: 3px; bottom: 3px; left: 0; border-radius: 6px; background: var(--bg-2, var(--surface)); border: 0; box-shadow: 0 1px 3px rgba(12, 27, 51, 0.14); pointer-events: none; z-index: 0; transition: transform 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), width 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), opacity 140ms ease; }
.sync-filter-btn { position: relative; z-index: 1; font: inherit; font-size: .8rem; font-weight: 550; color: var(--text-2); background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 4px 10px; min-height: 0; height: 28px; white-space: nowrap; cursor: pointer; font-variant-numeric: tabular-nums; transition: color 140ms ease; }
.sync-filter-btn[aria-pressed='true'] { color: var(--text); font-weight: 700; }
.sync-filter-btn.has-issues:not([aria-pressed='true']) { color: var(--sync-err-fg); }

.sync-console {
    box-sizing: border-box;
    height: auto;
    min-height: 4rem;
    max-height: clamp(14rem, 44vh, 25rem);
    overflow: auto;
    overscroll-behavior: contain;
    margin-top: 10px;
    background: var(--bg-2);
    border: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
    border-radius: 12px;
    font-variant-numeric: tabular-nums;
}
.sync-console-empty { display: grid; justify-items: center; gap: 10px; margin: 0; padding: 28px 16px; text-align: center; font-size: .875rem; color: var(--text-2); }
.sync-console-empty p { margin: 0; }

.sync-skeleton-wrap {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin: 14px 0;
}
.sync-skeleton-card {
    padding: 14px 16px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg-2);
    display: grid;
    gap: 9px;
}
.sync-skel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
}
.sync-skel-pill {
    display: block;
    width: 54px;
    height: 20px;
    border-radius: 999px;
    flex-shrink: 0;
}
.sync-skel-line {
    display: block;
    height: 12px;
    border-radius: 4px;
}

.sync-row {
    position: relative;
    display: grid;
    grid-template-columns: 6.2rem minmax(11rem, 24%) minmax(0, 1fr);
    align-items: center;
    gap: 10px 14px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border-soft, var(--border));
    font-size: .88rem;
    line-height: 1.48;
    animation: sync-row-stream-in 360ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    animation-delay: calc(var(--row-idx, 0) * 16ms);
    transition: background-color 140ms ease;
}
.sync-row::before {
    content: '';
    position: absolute;
    left: 0;
    top: 3px;
    bottom: 3px;
    width: 3px;
    border-radius: 0 2px 2px 0;
    background: var(--p3-cyan, var(--accent));
    transform: scaleY(0.22);
    opacity: 0;
    transform-origin: center;
    transition: transform 140ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), opacity 120ms ease;
    pointer-events: none;
}
@keyframes sync-row-stream-in {
    0% { opacity: 0; transform: translateX(8px); background-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 14%, transparent); }
    45% { opacity: 1; transform: translateX(0); background-color: color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent); }
    100% { opacity: 1; transform: translateX(0); background-color: transparent; }
}
.sync-row:hover { background-color: var(--row-hover, var(--p3-cobalt-soft)); background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent) 0%, transparent 60%); }
.sync-row:hover::before { transform: scaleY(1); opacity: 1; }
.sync-row:last-child { border-bottom: 0; }
.sync-row[data-tone='danger'] { background: var(--sync-err-bg); color: var(--text); }
.sync-row[data-tone='warn'] { background: var(--sync-warn-bg); color: var(--text); }
.sync-row[data-tone='accent'] { background: var(--sync-info-bg); color: var(--text); }
.sync-row-badge {
    display: inline-flex; justify-content: center; align-items: center;
    padding: 2px 8px; border-radius: 5px;
    font-family: var(--font-mono); font-size: .78rem; font-weight: 700; letter-spacing: .03em;
}
.sync-row-name { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.sync-row-name strong { font-family: var(--font-sans); font-size: 0.9rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
@media (max-width: 820px) {
    .sync-row-name strong { white-space: normal; overflow-wrap: anywhere; }
}
.sync-row-msg { color: var(--sync-err-fg); font-weight: 500; }
.sync-row-metrics { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px 16px; }
.sync-metric { color: var(--text-2); white-space: nowrap; }
.sync-metric b { color: var(--text); font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
.sync-metric[data-alert='true'] b { color: var(--sync-err-fg); }
.sync-deltas { display: inline-flex; gap: 10px; font-family: var(--font-mono); font-weight: 600; color: var(--text-3); }
.sync-deltas [data-active='true'][data-delta='add'] { color: var(--sync-ok-fg); }
.sync-deltas [data-active='true'][data-delta='upd'] { color: var(--sync-warn-fg); }
.sync-deltas [data-active='true'][data-delta='del'] { color: var(--sync-err-fg); }
.sync-outcome-text { color: var(--text); font-weight: 500; }

.sync-report-details { margin-top: 14px; }
.sync-report-details summary { cursor: pointer; font-size: .875rem; font-weight: 600; }
.sync-table { max-height: 20rem; overflow: auto; margin-top: 14px; border-radius: 12px; border: 1px solid var(--border-soft, var(--border)); }
.sync-table table { width: 100%; border-collapse: collapse; text-align: left; font-size: .9rem; font-variant-numeric: tabular-nums; }
.sync-table :is(th, td) { border-bottom: 1px solid var(--border-soft, var(--border)); padding: 9px 12px; text-align: right; white-space: nowrap; }
.sync-table tbody td { font-family: var(--font-mono); font-variant-numeric: tabular-nums; transition: background-color 140ms ease; }
.sync-table tbody tr:hover { background-color: var(--row-hover, var(--p3-cobalt-soft)); background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent) 0%, transparent 60%); box-shadow: inset 3px 0 0 var(--p3-cyan, var(--accent)); }
.sync-table .sync-text { font-family: var(--font-sans); }
.sync-table thead { position: sticky; top: 0; background: var(--surface-2); }
.sync-table thead th { font-size: 0.75rem; letter-spacing: .05em; text-transform: uppercase; font-weight: 700; color: var(--text-2); border-bottom: 1.5px solid var(--border); }
.sync-table th:first-child, .sync-table .sync-text { text-align: left; }
.sync-table tbody th { font-weight: 550; }
.sync-table small { display: block; margin-top: 2px; color: var(--text-2); font-weight: 400; }
.sync-table-row-err { background: var(--sync-err-bg); }
.sync-table td.sync-table-err { color: var(--sync-err-fg); font-weight: 600; white-space: normal; min-width: 16rem; overflow-wrap: anywhere; }
.sync-table span.sync-table-err { color: var(--sync-err-fg); }
.sync-table-muted { color: var(--text-2); }

.sync-mis-live { margin: 14px 0; padding: 14px 16px; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); background: var(--surface); display: grid; gap: 10px; }
.sync-mis-live-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.sync-mis-live-title { margin: 0; font-size: 1rem; font-family: var(--font-display); }
.sync-mis-kpi-row { display: flex; flex-wrap: wrap; gap: 8px; }
.sync-mis-diff-list { display: flex; flex-wrap: wrap; gap: 8px; }
.sync-mis-diff-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-2); font-size: .8rem; font-variant-numeric: tabular-nums; cursor: pointer; }
.sync-mis-diff-chip[data-state='excess'] { border-color: color-mix(in srgb, var(--danger) 40%, var(--border)); background: var(--sync-err-bg); }
.sync-mis-diff-chip[data-state='behind'] { border-color: color-mix(in srgb, var(--warn) 40%, var(--border)); background: var(--sync-warn-bg); cursor: default; }
.sync-reset-box { display: grid; gap: 10px; margin-bottom: 10px; }
.sync-reset-fields { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: end; }
.sync-field { display: grid; gap: 4px; font-size: .82rem; font-weight: 600; min-width: 180px; }
.sync-field input { height: 34px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--control-border, var(--border)); background: var(--control-bg, var(--bg-2)); color: var(--text); font: inherit; }
.sync-check-force { display: inline-flex; align-items: center; gap: 6px; font-size: .82rem; color: var(--sync-warn-fg); font-weight: 600; }
.sync-runner-chip { font-size: .76rem; }
.sync-cancel-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; width: 100%; padding-top: 8px; border-top: 1px solid color-mix(in srgb, var(--accent) 25%, transparent); }
.sync-cancel-bar input { height: 32px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--control-border, var(--border)); background: var(--control-bg, var(--surface)); color: var(--text); font: inherit; font-size: .84rem; }
.sync-trend-strip { width: 100%; border-top: 1px solid var(--border); padding-top: 10px; display: grid; gap: 6px; }
.sync-trend-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.sync-trend-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 14px; }
.sync-trend-item { display: flex; align-items: baseline; gap: 8px; font-size: .82rem; font-variant-numeric: tabular-nums; }
.sync-trend-item strong[data-tone='success'] { color: var(--sync-ok-fg); }
.sync-trend-item strong[data-tone='warn'] { color: var(--sync-warn-fg); }
.sync-trend-item strong[data-tone='danger'] { color: var(--sync-err-fg); }
.sync-trend-item small { color: var(--text-3); }
.sync-ping-strip { display: grid; gap: 8px; }
.sync-ping-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.sync-ping-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 8px; }
.sync-ping-item { display: grid; gap: 3px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-2); }
.sync-ping-item small { color: var(--text-2); font-size: .78rem; }
.sync-mis-strip { display: flex; justify-content: space-between; align-items: center; gap: 10px 14px; flex-wrap: wrap; margin: 12px 0; padding: 9px 14px; border-radius: var(--radius-subcard, 10px); border: 1px solid var(--border); background: var(--surface); font-size: .84rem; }
@media (max-width: 560px) {
    .sync-mis-strip .sync-actions { width: 100%; display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); gap: 8px; }
}
.sync-mis-strip.is-warn { border-color: color-mix(in srgb, var(--warn) 42%, var(--border)); background: color-mix(in srgb, var(--warn-soft) 55%, var(--surface)); }
.sync-mis-strip.is-error { border-color: color-mix(in srgb, var(--danger) 42%, var(--border)); background: var(--sync-err-bg); color: var(--sync-err-fg); }
.sync-mis-strip-info { display: flex; align-items: center; flex-wrap: wrap; gap: 5px 7px; min-width: 0; }
.sync-mis-strip-dot { width: 8px; height: 8px; border-radius: 999px; flex: none; background: var(--success); }
.sync-mis-strip-dot[data-state='warn'] { background: var(--warn); }
.sync-mis-strip-dot[data-state='danger'] { background: var(--danger); }
.sync-mis-strip-meta { color: var(--text-2); }
.sync-mis-strip.is-error .sync-mis-strip-meta { color: inherit; opacity: .9; }
.sync-mis-strip-resume { color: var(--sync-warn-fg); font-weight: 600; }
.sync-vendor-ok { color: var(--sync-ok-fg); font-size: .76rem; font-weight: 600; }
.sync-confirm-body { display: grid; gap: 10px; margin-bottom: 10px; }
.sync-substep-picker { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.sync-live-progress { width: 100%; height: 6px; margin-top: 8px; border-radius: 999px; background: color-mix(in srgb, var(--accent) 18%, var(--surface)); overflow: hidden; }
.sync-live-progress-fill { height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--p3-cobalt, var(--accent)), var(--p3-cyan, #38bdf8)); transition: width 260ms ease; }
.sync-pkg-panel { margin: 12px 0; padding: 10px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.sync-pkg-panel summary { cursor: pointer; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: .86rem; font-weight: 600; }
.sync-pkg-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 10px 18px; }
.sync-pkg-card { padding: 4px 0; display: grid; gap: 4px; }
.sync-pkg-card + .sync-pkg-card { border-inline-start: 1px solid var(--border-soft, var(--border)); padding-inline-start: 16px; }
.sync-pkg-notes { margin: 4px 0 0; padding-left: 16px; font-size: .78rem; display: grid; gap: 3px; }
.sync-pkg-warn { color: var(--sync-warn-fg); }
.sync-pkg-update { color: var(--p3-text-accent, var(--accent)); }
.sync-badge-mini { padding: 1px 6px; font-size: 0.75rem; margin-inline-start: 4px; }
.sync-failure-retry-btn { min-height: 0; height: 30px; padding: 0 11px; font-size: .8rem; color: #fff; }
.sync-stage-delta { font-family: var(--font-mono); font-size: .78rem; color: var(--p3-text-accent, var(--accent)); font-weight: 600; }
.sync-diff-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.sync-diag-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 8px; margin-top: 12px; }
.sync-diag-card { text-align: left; font: inherit; cursor: pointer; padding: 8px 12px; border-radius: 0 8px 8px 0; border: 0; border-inline-start: 3px solid var(--border); background: var(--surface-2); color: var(--text); display: grid; gap: 3px; transition: background 140ms ease; }
.sync-diag-card[data-tone='warn'] { border-inline-start-color: var(--warn); background: var(--sync-warn-bg); }
.sync-diag-card[data-tone='danger'] { border-inline-start-color: var(--danger); background: var(--sync-err-bg); }
.sync-diag-card[aria-pressed='true'] { outline: 2px solid var(--p3-cyan, var(--accent)); }
.sync-diag-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: .84rem; }
.sync-diag-card small { color: var(--text-2); font-size: .76rem; line-height: 1.38; }
@media (max-width: 580px) { .sync-trend-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

@media (max-width: 820px) {
    .sync-row { grid-template-columns: auto minmax(0, 1fr); gap: 6px 10px; padding: 9px 12px; }
    .sync-row-metrics, .sync-row-msg { grid-column: 1 / -1; justify-content: flex-start; gap: 6px 12px; }
    .sync-console { height: auto; min-height: 7rem; max-height: 52vh; }
    .sync-filter-btn { min-height: 0; height: 38px; }
}
@media (max-width: 580px) {
    .sync-heading-art, .sync-conduit-wrap { display: none !important; }
    .sync-stages { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .sync-stages button { padding: 11px 12px; gap: 6px; align-content: start; border-bottom: 1px solid var(--border-soft, var(--border)); }
    .sync-stages button:nth-child(n+3) { border-bottom: 0; }
    .sync-stages button:nth-child(odd) { border-inline-start: 0; }
    .sync-run-select-wrap { width: 100%; justify-content: space-between; }
    .sync-run-select-wrap select { flex: 1 1 auto; min-width: 0; }
    .sync-last-main { width: 100%; }
    .sync-stage-health, .sync-stage-delta { display: none; }
    .sync-stage-actions { width: 100%; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid var(--border-soft, var(--border)); }
    .sync-stage-run-btn { min-height: 36px; padding: 6px 12px; }
    .sync-cancel-bar { display: grid; grid-template-columns: 1fr; width: 100%; gap: 8px; }
    .sync-cancel-bar input, .sync-cancel-bar .ns-btn { width: 100%; min-height: 40px; }
    .sync-reset-fields { grid-template-columns: 1fr; }
    .sync-steps { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
    .sync-filter-group { width: 100%; padding-right: 18px; scrollbar-width: none; -webkit-mask-image: linear-gradient(to right, #000 88%, transparent 100%); mask-image: linear-gradient(to right, #000 88%, transparent 100%); }
    .sync-filter-group::-webkit-scrollbar { display: none; }
    .sync-stage-top { flex-direction: column; align-items: flex-start; gap: 5px; }
    .sync-badge { font-size: .72rem; padding: 2px 8px; }
    .sync-overview-card { padding: 11px 12px; gap: 8px; }
    .sync-last-top { gap: 8px; }
    .sync-success-wrap { padding-top: 8px; }
    .sync-success-toggle {
        display: flex;
        align-items: center;
        justify-content: space-between;
        width: 100%;
        min-height: 0;
        padding: 4px 2px;
        border: 0;
        background: transparent;
        color: var(--p3-text-accent, var(--accent));
        font: inherit;
        font-size: .8rem;
        font-weight: 600;
        cursor: pointer;
    }
    .sync-success-collapse {
        display: grid;
        grid-template-rows: 1fr;
        opacity: 1;
        transition: grid-template-rows 190ms var(--p3-ease, ease), opacity 160ms ease;
    }
    .sync-success-wrap.is-collapsed-mobile .sync-success-collapse {
        grid-template-rows: 0fr;
        opacity: 0;
    }
    .sync-health-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px 12px;
        overflow: hidden;
        padding-top: 6px;
    }
    .sync-health-cell + .sync-health-cell { border-inline-start: 0; padding-inline-start: 0; }
    .sync-pkg-card + .sync-pkg-card { border-inline-start: 0; padding-inline-start: 0; border-top: 1px solid var(--border-soft, var(--border)); padding-top: 10px; }
    .sync-success-wrap.is-collapsed-mobile .sync-health-grid {
        padding-top: 0;
    }
    .sync-search { width: 100%; flex: 1 1 100%; }
    .sync-tool-card-head,
    .sync-mis-live-head {
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
    }
    .sync-tool-card .sync-actions {
        width: 100%;
    }
}
@media (orientation: landscape) and (max-height: 500px) {
    .sync-heading { padding: 4px 0 8px 12px; }
    .sync-heading h1 { font-size: 1.25rem; }
    .sync-stages { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 10px 0 12px; }
    .sync-stages button { padding: 8px 10px; }
    .sync-success-toggle { display: none; }
    .sync-success-collapse { display: block !important; opacity: 1 !important; }
    .sync-health-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 12px; }
    .sync-console { height: auto; max-height: none; }
}
html.ns-reduced-motion .sync-heading::after,
html.ns-reduced-motion .sync-heading::before,
html.ns-reduced-motion .sync-overview-card,
html.ns-reduced-motion .sync-stages button,
html.ns-reduced-motion .sync-stages button[data-running='true']::after,
html.ns-reduced-motion .sync-conduit-flow.is-active,
html.ns-reduced-motion .sync-conduit-pulse,
html.ns-reduced-motion .sync-micro-spinner,
html.ns-reduced-motion .sync-row,
html.ns-reduced-motion .sync-relay-arc,
html.ns-reduced-motion .sync-relay-halo,
html.ns-reduced-motion .sync-relay-node {
    animation: none !important;
}
html.ns-reduced-motion .sync-filter-glider,
html.ns-reduced-motion .sync-success-collapse {
    transition-duration: 1ms !important;
}
@media (prefers-reduced-motion: reduce) {
    .sync-heading::after,
    .sync-heading::before,
    .sync-overview-card,
    .sync-stages button,
    .sync-stages button[data-running='true']::after,
    .sync-conduit-flow.is-active,
    .sync-conduit-pulse,
    .sync-micro-spinner,
    .sync-row,
    .sync-relay-arc,
    .sync-relay-halo,
    .sync-relay-node {
        animation: none !important;
    }
}
</style>
