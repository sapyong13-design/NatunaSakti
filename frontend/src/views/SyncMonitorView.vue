<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import SyncLogDetail from '../components/SyncLogDetail.vue'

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
const showSuccessTimes = ref(false)
const manual = shallowRef(null)
const confirmTarget = ref(null)
const starting = ref(false)
const manualError = ref('')
let confirmOpener
const cancelButton = ref(null)
const consoleBox = ref(null)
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
const statusLabels = { pending: 'Menunggu', running: 'Berjalan', ok: 'Selesai', partial: 'Sebagian', failed: 'Gagal', skipped: 'Dilewati', unconfirmed: 'Belum terkonfirmasi' }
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
const timeSince = value => duration(value, now.value)
const tones = { ok: 'success', failed: 'danger', partial: 'warn', running: 'accent', unconfirmed: 'warn' }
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
            const diff = !hasError && row.source != null && row.target != null && row.source !== row.target
            const delegasiExtra = diff && row.part === 'delegasi' && row.source < row.target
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
                inserted: row.inserted,
                updated: row.updated,
                deleted: row.deleted,
                error: row.error || null,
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
const stageView = computed(() => stageViews.value[selectedStage.value])
const filters = { all: 'Semua', failed: 'Gagal', mismatch: 'Selisih jumlah', changed: 'Berubah' }
const visibleConsoleRows = computed(() => {
    const rows = stageView.value?.entries ?? []
    const query = search.value.trim().toLowerCase()
    if (!query && filterMode.value === 'all') return rows
    return rows.filter(entry => (filterMode.value === 'all' || entry[filterMode.value]) && (!query || entry.table.toLowerCase().includes(query)))
})

function followOutput() {
    follow.value = true
    newRows.value = 0
    if (consoleBox.value) consoleBox.value.scrollTop = consoleBox.value.scrollHeight
}
function onConsoleScroll(event) {
    const el = event.currentTarget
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

function selectStageTab(key) {
    selectedStage.value = key
    stagePinnedByUser.value = runningStage.value ? runningStage.value.key !== key : false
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

async function confirmStart(target, event) {
    confirmOpener = event.currentTarget
    confirmTarget.value = target
    await nextTick()
    cancelButton.value?.focus()
}

async function cancelStart() {
    confirmTarget.value = null
    await nextTick()
    confirmOpener?.focus()
}

async function start() {
    const target = confirmTarget.value || 'all'
    if (!canStart.value) return
    loadVersion++
    starting.value = true
    manualError.value = ''
    try {
        const suffix = target !== 'all' ? `/manual?stage=${encodeURIComponent(target)}` : '/manual'
        const { id } = await get(suffix, 'POST')
        confirmTarget.value = null
        pinnedId.value = ''
        stagePinnedByUser.value = false
        selectedStage.value = target === 'all' ? 'ma' : target
        search.value = ''
        filterMode.value = 'all'
        follow.value = true
        await load({ id: id || undefined })
    } catch (failure) {
        manualError.value = failure.name === 'TimeoutError' || failure instanceof TypeError
            ? 'Respons mulai tidak diterima. Periksa status sebelum mencoba lagi.' : failure.message
        confirmTarget.value = null
        await load()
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
onMounted(() => {
    mounted = true
    void load()
    connectStream()
    refreshTimer = setTimeout(refreshFallback, 1500)
    clockTimer = setInterval(() => { now.value = Date.now() }, 1000)
})
onBeforeUnmount(() => {
    mounted = false
    clearTimeout(refreshTimer)
    clearInterval(clockTimer)
    loadVersion++
    if (stream) stream.close()
})
</script>

<template>
    <section class="sync-monitor" aria-labelledby="sync-heading">
        <header class="sync-heading">
            <div>
                <h1 id="sync-heading">Monitoring Sinkron</h1>
                <p class="sync-subline">
                    <span>MA → PT-Kepri → Web SIPP → MIS Badilum<template v-if="schedule?.enabled"> · Jadwal {{ schedule.times.join(' & ') }} WIB</template></span>
                    <span class="sync-live-pill" role="status" :data-state="connection" :data-stale="!monitorFresh">
                        <span class="sync-live-dot" aria-hidden="true" />
                        <span>{{ connection === 'live' ? 'Live' : connectionText }}</span>
                    </span>
                </p>
            </div>
            <div class="sync-actions">
                <button type="button" class="ns-btn ns-btn-ghost" :disabled="busy" @click="load()">Muat ulang</button>
                <button v-if="manual?.enabled" type="button" class="ns-btn ns-btn-primary" :disabled="!canStart || !!confirmTarget" @click="confirmStart('all', $event)">Jalankan semua</button>
            </div>
        </header>

        <section v-if="confirmTarget" class="sync-notice sync-confirm" aria-labelledby="sync-confirm-heading" @keydown.esc="!starting && cancelStart()">
            <h2 id="sync-confirm-heading">{{ confirmTarget === 'all' ? 'Kirim semua data sinkron sekarang?' : `Jalankan sinkron tahap ${jobs[confirmTarget]} sekarang?` }}</h2>
            <p>
                <template v-if="confirmTarget === 'all'">Urutan: MA → PT-Kepri → Web SIPP → MIS Badilum.</template>
                <template v-else>Hanya menjalankan tahap <strong>{{ jobs[confirmTarget] }}</strong>; tahap lain dilewati.</template>
                Pengiriman berjalan ke tujuan asli dengan mode tanpa reset tabel MIS.
            </p>
            <div class="sync-actions">
                <button ref="cancelButton" type="button" class="ns-btn ns-btn-ghost" :disabled="starting" @click="cancelStart">Batal</button>
                <button type="button" class="ns-btn ns-btn-primary" :disabled="!canStart" @click="start">{{ starting ? 'Memulai…' : 'Ya, kirim sekarang' }}</button>
            </div>
        </section>

        <p v-if="manualError" role="alert" class="sync-notice sync-notice-danger">{{ manualError }}</p>
        <div v-if="manual?.activeId" class="sync-notice sync-notice-active sync-live-banner">
            <div>
                <strong>{{ monitorFresh ? 'Runner aktif' : 'Runner terakhir terlihat aktif' }}</strong>
                <template v-if="runningStage">
                    — {{ jobs[runningStage.key] }}<template v-if="runningStep"> · {{ parts[runningStep.part] }}</template>
                    <div class="sync-live-metrics">
                        <span>{{ stageViews[runningStage.key].tableCount }} tabel tercatat</span>
                        <span v-if="monitorFresh">Berjalan {{ timeSince(runningStage.startedAt) }}</span>
                        <span v-if="runningStage.lastOutputAt && monitorFresh">Output terakhir {{ timeSince(runningStage.lastOutputAt) }} lalu</span>
                        <span v-else-if="runningStage.lastOutputAt">Output terakhir {{ stamp(runningStage.lastOutputAt) }}</span>
                        <span v-if="monitorFresh && !runningStage.lastOutputAt">Menunggu output log</span>
                        <span v-else-if="monitorFresh && noNewOutput">Belum ada output baru</span>
                    </div>
                </template>
                <p v-else class="sync-stage-times">{{ selectedId === manual.activeId ? 'Menunggu tahap tercatat.' : 'Anda sedang melihat pelaksanaan lain.' }}</p>
            </div>
            <button v-if="selectedId !== manual.activeId || stagePinnedByUser" type="button" class="ns-btn ns-btn-ghost" @click="selectedId !== manual.activeId ? onRunSelected(manual.activeId, true) : followActiveStage()">Lihat proses aktif</button>
        </div>
        <p v-if="unconfirmedRun && monitorFresh" role="status" class="sync-notice sync-notice-danger">Laporan ini belum selesai dan prosesnya tidak terkonfirmasi aktif. Periksa log sebelum menjalankan ulang.</p>
        <p v-if="manual?.blocked && monitorFresh" role="status" class="sync-notice">Runner masih terkunci. Periksa proses sebelumnya sebelum melepas kunci.</p>

        <p v-if="error" role="alert" class="sync-notice sync-notice-danger">{{ error }}</p>
        <div v-if="busy && !run" class="sync-skeleton-wrap" aria-label="Memuat riwayat sinkron">
            <div v-for="i in 4" :key="i" class="sync-skeleton-card">
                <span class="ns-shimmer sync-skel-line" style="width: 48%"></span>
                <span class="ns-shimmer sync-skel-line" style="width: 72%"></span>
            </div>
        </div>
        <p v-else-if="!error && !configured" class="sync-notice">Sumber laporan belum dikonfigurasi.</p>
        <p v-else-if="!error && !run" class="sync-notice">Belum ada laporan sinkron. Riwayat muncul setelah jadwal atau sinkron manual pertama berjalan.</p>

        <template v-if="run">
            <section v-if="lastRun" class="sync-last-bar" aria-label="Riwayat pelaksanaan dan sukses per tujuan">
                <div class="sync-last-top">
                    <div class="sync-last-main">
                        <label class="sync-run-select-wrap" for="sync-run">
                            <span class="sync-meta-label">Pelaksanaan</span>
                            <select id="sync-run" :value="selectedId" :disabled="busy" @change="onRunSelected($event.target.value)">
                                <option v-for="item in history" :key="item.id" :value="item.id">{{ shortTime(item.startedAt) }}</option>
                            </select>
                        </label>
                        <span v-if="selectedId === lastRun.id" class="sync-latest-pill">Terbaru</span>
                        <span v-if="statusLabels[selectedRunStatus]" class="sync-badge" :data-tone="toneFor(selectedRunStatus)">{{ statusLabels[selectedRunStatus] }}</span>
                        <span v-if="run.trigger" class="sync-chip">{{ triggerLabels[run.trigger] ?? run.trigger }}</span>
                    </div>
                    <dl class="sync-run-timing">
                        <div><dt>Selesai</dt><dd>{{ stamp(run.finishedAt) }}</dd></div>
                        <div><dt>Durasi</dt><dd>{{ duration(run.startedAt, run.finishedAt) }}</dd></div>
                    </dl>
                </div>
                <div class="sync-success-wrap" :class="{ 'is-collapsed-mobile': !showSuccessTimes }">
                    <button
                        type="button"
                        class="sync-success-toggle"
                        :aria-expanded="showSuccessTimes"
                        @click="showSuccessTimes = !showSuccessTimes"
                    >
                        <span>Terakhir sukses per tujuan</span>
                        <span class="sync-success-caret" aria-hidden="true">{{ showSuccessTimes ? '▴' : '▾' }}</span>
                    </button>
                    <div class="sync-success-collapse">
                        <dl class="sync-success-times" aria-label="Terakhir sukses per tujuan">
                            <div v-for="(label, key) in jobs" :key="key">
                                <dt>{{ label }} · terakhir sukses</dt>
                                <dd>{{ lastSuccess[key] ? stamp(lastSuccess[key]) : 'Belum tercatat di riwayat' }}</dd>
                            </div>
                        </dl>
                    </div>
                </div>
            </section>

            <section v-if="failures.length" class="sync-failures" aria-labelledby="sync-failures-heading">
                <span id="sync-failures-heading" class="sync-failures-label">Perlu diperiksa:</span>
                <div class="sync-actions">
                    <button v-for="item in failures" :key="item.key" type="button" class="ns-btn ns-btn-ghost sync-failure-btn" @click="showFailures(item.key)">
                        {{ jobs[item.key] }} · {{ stageViews[item.key].failedTables ? `${stageViews[item.key].failedTables} tabel` : 'Error tahap' }}
                    </button>
                </div>
            </section>

            <div class="sync-stages" role="group" aria-label="Tahap sinkron">
                <button v-for="item in run.stages" :key="item.key" type="button" :aria-pressed="selectedStage === item.key" @click="selectStageTab(item.key)">
                    <span class="sync-stage-top">
                        <strong>{{ jobs[item.key] }}</strong>
                        <span class="sync-badge" :data-tone="toneFor(displayedStatus(item.status, unconfirmedRun))">
                            {{ statusLabels[displayedStatus(item.status, unconfirmedRun)] ?? 'Tidak tercatat' }}
                        </span>
                    </span>
                    <span class="sync-stage-meta">
                        <span>{{ stageViews[item.key].tableCount }} tabel</span>
                        <span v-if="stageViews[item.key].filters.failed" class="sync-stage-issue">{{ stageViews[item.key].filters.failed }} error</span>
                        <span v-if="stageViews[item.key].filters.mismatch" class="sync-stage-change">{{ stageViews[item.key].filters.mismatch }} selisih</span>
                    </span>
                </button>
            </div>

            <section v-if="stage" class="sync-detail" aria-labelledby="sync-stage-heading">
                <header>
                    <div>
                        <h2 id="sync-stage-heading">{{ jobs[stage.key] }}</h2>
                        <p class="sync-stage-times">Mulai: {{ stamp(stage.startedAt) }} · Selesai: {{ stamp(stage.finishedAt) }}</p>
                    </div>
                    <div class="sync-stage-actions">
                        <button v-if="manual?.enabled" type="button" class="ns-btn ns-btn-ghost sync-stage-run-btn" :disabled="!canStart || !!confirmTarget" @click="confirmStart(stage.key, $event)">
                            Jalankan {{ jobs[stage.key] }}
                        </button>
                        <span class="sync-duration-pill">{{ duration(stage.startedAt, stage.finishedAt) }}</span>
                    </div>
                </header>

                <ul v-if="stage.steps.length" class="sync-steps" aria-label="Durasi langkah sinkron">
                    <li v-for="step in stage.steps" :key="step.part">
                        <span>{{ parts[step.part] }}</span>
                        <span class="sync-step-chip" :data-tone="toneFor(displayedStatus(step.status, unconfirmedRun))">{{ statusLabels[displayedStatus(step.status, unconfirmedRun)] }}</span>
                        <span class="sync-duration-pill">{{ step.finishedAt ? duration(step.startedAt, step.finishedAt) : step.status === 'running' && !unconfirmedRun && monitorFresh && step.startedAt ? timeSince(step.startedAt) : '—' }}</span>
                    </li>
                </ul>

                <div class="sync-console-heading">
                    <h3 :id="`sync-console-${stage.key}`">Log Tabel Sinkron</h3>
                    <button v-if="!follow && visibleConsoleRows.length" type="button" class="ns-btn ns-btn-ghost sync-jump" @click="followOutput">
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
                    <div class="sync-filter-group" role="group" aria-label="Filter baris console">
                        <button v-for="(label, key) in filters" :key="key" type="button" class="sync-filter-btn" :class="{ 'has-issues': key === 'failed' && stageView.filters.failed }" :aria-pressed="filterMode === key" @click="filterMode = key">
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
                                <strong>{{ entry.table }}</strong>
                                <span v-if="entry.part && entry.part !== 'job'" class="sync-chip">{{ parts[entry.part] }}</span>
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
                                    <span class="sync-metric" :data-alert="entry.diff">Target <b>{{ fmt(entry.target) }}</b></span>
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
                            </div>
                            <div v-else class="sync-row-metrics">
                                <span class="sync-metric">Lokal <b>{{ fmt(entry.local) }}</b></span>
                                <span class="sync-metric">Badilum <b>{{ fmt(entry.before) }}</b></span>
                                <span class="sync-outcome-text">{{ entry.state === 'running' ? 'Sedang dikirim…' : (outcomes[entry.state] ?? entry.state) }}</span>
                                <SyncLogDetail v-if="entry.detail" :message="entry.detail" />
                            </div>
                        </div>
                    </template>
                    <p v-else class="sync-console-empty">
                        <template v-if="search.trim()">Tidak ada tabel yang cocok dengan pencarian dan filter ini.</template>
                        <template v-else-if="filterMode !== 'all'">Tidak ada baris dengan status {{ filters[filterMode].toLowerCase() }} pada tahap ini.</template>
                        <template v-else>{{ runningStage?.key === stage.key ? 'Menunggu baris tabel pertama dari log…' : 'Belum ada baris tabel yang tercatat.' }}</template>
                    </p>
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
                                                <template v-if="row.source != null && row.target != null && row.source !== row.target">
                                                    <span :class="row.part === 'delegasi' && row.source < row.target ? 'sync-table-muted' : 'sync-table-err'">
                                                        {{ row.part === 'delegasi' && row.source < row.target ? 'Target lebih (Delegasi)' : 'Selisih jumlah baris' }}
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
        </template>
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
.sync-heading { position: relative; overflow: hidden; padding: 6px 0 14px 14px; border-left: 4px solid var(--p3-cyan, var(--accent)); border-bottom: 1px solid var(--border); }
.sync-heading::after { content: ''; position: absolute; top: -14px; right: 200px; width: 120px; height: 150%; background: linear-gradient(160deg, color-mix(in srgb, var(--p3-cyan, var(--accent)) 8%, transparent), transparent 72%); clip-path: polygon(36% 0, 100% 0, 64% 100%, 0% 100%); pointer-events: none; }
.sync-heading h1 { font-family: var(--font-display); margin: 0; font-size: var(--text-page-title, 1.85rem); font-weight: 700; line-height: 1.15; letter-spacing: var(--tracking-page-title, -0.025em); }
.sync-heading p, .sync-stage-times, .sync-detail .sync-hint { margin: 5px 0 0; color: var(--text-2); font-size: .875rem; }
.sync-subline { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.sync-live-pill { display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px; border-radius: 999px; font-size: .76rem; font-weight: 700; background: var(--info-soft); color: var(--p3-text-accent, var(--accent)); border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 35%, transparent); }
.sync-live-pill[data-stale='true'] { background: var(--warn-soft); color: var(--sync-warn-fg); border-color: color-mix(in srgb, var(--warn) 38%, transparent); }
.sync-live-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.sync-live-pill[data-state='live'] .sync-live-dot { background: var(--success); box-shadow: 0 0 6px var(--success); }
.sync-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.sync-actions .ns-btn-primary { color: #fff; }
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

.sync-last-bar { display: flex; flex-direction: column; gap: 12px; margin-top: 16px; padding: 14px 18px; border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); background: var(--surface); box-shadow: var(--card-shadow, none); animation: ns-p3-card-in 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; }
.sync-last-top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px 24px; width: 100%; }
.sync-last-main { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.sync-last-label { display: grid; gap: 2px; }
.sync-run-picker { display: flex; flex-wrap: wrap; align-items: end; gap: 10px 18px; }
.sync-run-select-wrap { display: inline-flex; align-items: center; gap: 8px; }
.sync-latest-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: .72rem; font-weight: 700; background: var(--p3-cobalt-soft, var(--accent-soft)); color: var(--p3-text-accent, var(--accent)); border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 35%, transparent); }
.sync-run-select-wrap select { font: inherit; font-size: .85rem; background: var(--control-bg, var(--surface)); color: var(--text); border: 1px solid var(--control-border, var(--border)); box-shadow: var(--control-shadow, none); border-radius: var(--radius-md, 8px); padding: 6px 10px; min-height: 0; height: 34px; max-width: 100%; }
.sync-run-timing { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 0; }
.sync-run-timing > div { display: grid; gap: 2px; }
.sync-run-timing dt { font-size: .76rem; color: var(--text-2); }
.sync-run-timing dd { margin: 0; font-family: var(--font-mono); font-size: .82rem; font-variant-numeric: tabular-nums; color: var(--text); }
.sync-success-wrap { width: 100%; border-top: 1px solid var(--border); padding-top: 10px; }
.sync-success-toggle { display: none; }
.sync-success-collapse { display: block; }
.sync-success-times { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); width: 100%; margin: 0; gap: 10px 16px; }
.sync-success-times dt { font-size: .8125rem; color: var(--text-2); }
.sync-success-times dd { margin: 2px 0 0; font-size: .875rem; font-variant-numeric: tabular-nums; }
.sync-failures { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 14px; margin-top: 14px; padding: 8px 12px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--border)); border-left: 3px solid var(--danger); background: var(--sync-err-bg); }
.sync-failures-label { font-size: .84rem; font-weight: 700; color: var(--sync-err-fg); }
.sync-failure-btn { min-height: 0; height: 30px; padding: 0 10px; font-size: .8rem; color: var(--sync-err-fg); border-color: color-mix(in srgb, var(--danger) 35%, var(--border)); }
.sync-meta-label { font-size: .8125rem; color: var(--text-2); }
.sync-last-time { font-variant-numeric: tabular-nums; font-size: .95rem; }

.sync-stages { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 14px 0 16px; }
.sync-stages button { position: relative; text-align: left; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg, 12px); padding: 13px 15px; cursor: pointer; box-shadow: var(--card-shadow, none); display: grid; gap: 6px; animation: ns-p3-card-in 210ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both; transition: border-color 160ms var(--p3-ease, ease), background 160ms var(--p3-ease, ease), box-shadow 160ms var(--p3-ease, ease); }
.sync-stages button:nth-child(2) { animation-delay: 25ms; }
.sync-stages button:nth-child(3) { animation-delay: 50ms; }
.sync-stages button:nth-child(4) { animation-delay: 75ms; }
.sync-stages button:hover, .sync-stages button[aria-pressed='true'] { background: var(--p3-cobalt-soft, var(--accent-soft)); border-color: var(--p3-cyan, var(--accent)); box-shadow: inset 3px 0 0 var(--p3-cyan, var(--accent)), var(--card-shadow, none); }
.sync-stage-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.sync-stage-meta { display: flex; flex-wrap: wrap; gap: 6px 10px; font-size: .84rem; color: var(--text-2); font-variant-numeric: tabular-nums; }
.sync-stage-issue { color: var(--sync-err-fg); font-weight: 600; }
.sync-stage-change { color: var(--sync-warn-fg); font-weight: 600; }

.sync-badge, .sync-chip, .sync-step-chip { display: inline-flex; align-items: center; border-radius: 6px; font-size: .76rem; font-weight: 700; padding: 2px 9px; line-height: 1.4; }
.sync-chip { background: var(--surface-2); color: var(--text-2); border: 1px solid var(--border); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='success'] { background: var(--sync-ok-bg); color: var(--sync-ok-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='warn'] { background: var(--sync-warn-bg); color: var(--sync-warn-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='danger'] { background: var(--sync-err-bg); color: var(--sync-err-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='accent'] { background: var(--sync-info-bg); color: var(--sync-info-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='muted'] { background: var(--surface-2); color: var(--text-2); }

.sync-monitor :is(button, select, input, [tabindex]):focus-visible { outline: 2px solid var(--p3-cyan, var(--accent)); outline-offset: 2px; }
.sync-detail { padding: 18px; background: var(--surface); border: 1px solid var(--border); border-top: 2px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border)); border-radius: 12px; box-shadow: var(--card-shadow, none); min-width: 0; }
.sync-detail h2 { font-family: var(--font-display); font-size: 1.4rem; margin: 0; }
.sync-duration-pill { font-size: .85rem; font-variant-numeric: tabular-nums; color: var(--text-2); }
.sync-steps { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: 8px 14px; margin: 12px 0 0; }
.sync-steps li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding-block: 6px; border-bottom: 1px solid var(--border); font-size: .875rem; }

.sync-console-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
.sync-console-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 8px; }
.sync-search { position: relative; display: flex; align-items: center; min-width: 220px; flex: 0 1 260px; }
.sync-search input { width: 100%; min-width: 0; max-width: 100%; min-height: 0; height: 34px; border: 1px solid var(--control-border, var(--border)); border-radius: 8px; padding: 0 28px 0 10px; background: var(--control-bg, var(--bg-2)); box-shadow: var(--control-shadow, none); color: var(--text); font: inherit; font-size: .86rem; }
.sync-search-clear { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); width: 22px; height: 22px; min-height: 0; display: grid; place-items: center; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--text-3); font-size: 1rem; line-height: 1; cursor: pointer; transition: color 140ms ease, background-color 140ms ease; }
.sync-search-clear:hover { color: var(--text); background: var(--surface-2); }
.sync-jump { max-width: 100%; }
.sync-console-heading h3 { margin: 0; font-size: .95rem; }
.sync-filter-group { display: flex; flex-wrap: wrap; gap: 6px; }
.sync-filter-btn { font: inherit; font-size: .8rem; font-weight: 550; color: var(--text-2); background: var(--control-bg, var(--bg-2)); border: 1px solid var(--control-border, var(--border)); box-shadow: var(--control-shadow, none); border-radius: 8px; padding: 4px 10px; cursor: pointer; font-variant-numeric: tabular-nums; }
.sync-filter-btn[aria-pressed='true'] { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
.sync-filter-btn.has-issues:not([aria-pressed='true']) { border-color: var(--sync-err-fg); color: var(--sync-err-fg); }

.sync-console {
    box-sizing: border-box;
    height: clamp(13rem, 42vh, 24rem);
    overflow: auto;
    overscroll-behavior: contain;
    margin-top: 10px;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-radius: 12px;
    font-variant-numeric: tabular-nums;
}
.sync-console-empty { margin: 0; padding: 16px; font-size: .875rem; color: var(--text-2); }

.sync-skeleton-wrap {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin: 14px 0;
}
.sync-skeleton-card {
    padding: 16px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg-2);
    display: grid;
    gap: 10px;
}
.sync-skel-line {
    display: block;
    height: 14px;
    border-radius: 4px;
}

.sync-row {
    display: grid;
    grid-template-columns: 7.5rem minmax(12rem, 1.15fr) minmax(18rem, 1.5fr);
    align-items: center;
    gap: 10px 14px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border-soft, var(--border));
    font-size: .88rem;
    line-height: 1.48;
    animation: ns-p3-row-in 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    animation-delay: calc(var(--row-idx, 0) * 16ms);
    transition: background-color 140ms ease, box-shadow 140ms ease;
}
.sync-row:hover { background: var(--row-hover, var(--p3-cobalt-soft)); box-shadow: inset 4px 0 0 var(--p3-cyan, var(--accent)); }
.sync-row:last-child { border-bottom: 0; }
.sync-row[data-tone='danger'] { background: var(--sync-err-bg); color: var(--text); box-shadow: inset 3px 0 0 var(--danger); }
.sync-row[data-tone='warn'] { background: var(--sync-warn-bg); color: var(--text); box-shadow: inset 3px 0 0 var(--warn); }
.sync-row[data-tone='accent'] { background: var(--sync-info-bg); color: var(--text); box-shadow: inset 3px 0 0 var(--p3-cyan, var(--accent)); }
.sync-row-badge {
    display: inline-flex; justify-content: center; align-items: center;
    padding: 2px 8px; border-radius: 5px;
    font-family: var(--font-mono); font-size: .78rem; font-weight: 700; letter-spacing: .03em;
}
.sync-row-name { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.sync-row-name strong { font-family: var(--font-sans); font-size: 0.9rem; font-weight: 600; word-break: break-word; }
.sync-row-msg { color: var(--sync-err-fg); font-weight: 600; }
.sync-row-metrics { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px 16px; }
.sync-metric { color: var(--text-2); white-space: nowrap; }
.sync-metric b { color: var(--text); font-weight: 600; }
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
.sync-table thead { position: sticky; top: 0; background: var(--surface-2); }
.sync-table thead th { font-size: .74rem; letter-spacing: .05em; text-transform: uppercase; font-weight: 700; color: var(--text-2); border-bottom: 1.5px solid var(--border); }
.sync-table th:first-child, .sync-table .sync-text { text-align: left; }
.sync-table tbody th { font-weight: 550; }
.sync-table small { display: block; margin-top: 2px; color: var(--text-2); font-weight: 400; }
.sync-table-row-err { background: var(--sync-err-bg); }
.sync-table td.sync-table-err { color: var(--sync-err-fg); font-weight: 600; white-space: normal; min-width: 16rem; overflow-wrap: anywhere; }
.sync-table span.sync-table-err { color: var(--sync-err-fg); }
.sync-table-muted { color: var(--text-2); }

@media (max-width: 820px) {
    .sync-row { grid-template-columns: auto minmax(0, 1fr); gap: 6px 10px; padding: 9px 12px; }
    .sync-row-metrics, .sync-row-msg { grid-column: 1 / -1; justify-content: flex-start; gap: 6px 12px; }
    .sync-console { height: auto; min-height: 7rem; max-height: 52vh; }
    .sync-filter-btn { min-height: 0; height: 32px; }
}
@media (max-width: 580px) {
    .sync-stages { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .sync-stages button { padding: 10px 11px; }
    .sync-stage-top { flex-wrap: wrap; }
    .sync-last-bar { padding: 11px 12px; gap: 8px; }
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
    .sync-success-times {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px 12px;
        overflow: hidden;
        padding-top: 6px;
    }
    .sync-success-wrap.is-collapsed-mobile .sync-success-times {
        padding-top: 0;
    }
    .sync-search { width: 100%; flex: 1 1 100%; }
}
@media (orientation: landscape) and (max-height: 500px) {
    .sync-heading { padding: 4px 0 8px 12px; }
    .sync-heading h1 { font-size: 1.25rem; }
    .sync-stages { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 10px 0 12px; }
    .sync-stages button { padding: 8px 10px; }
    .sync-success-toggle { display: none; }
    .sync-success-collapse { display: block !important; opacity: 1 !important; }
    .sync-success-times { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 12px; }
    .sync-console { height: auto; max-height: none; }
}
</style>
