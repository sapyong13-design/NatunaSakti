<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'

const history = shallowRef([])
const run = shallowRef(null)
const lastSync = shallowRef(null)
const schedule = shallowRef(null)
const selectedId = ref('')
const selectedStage = ref('ma')
const filterMode = ref('all')
const configured = ref(null)
const error = ref('')
const busy = ref(false)
const manual = shallowRef(null)
const confirming = ref(false)
const starting = ref(false)
const manualError = ref('')
const startButton = ref(null)
const cancelButton = ref(null)
const consoleBox = ref(null)
const follow = ref(true)
let timer
let mounted = false
let loadVersion = 0

const jobs = { ma: 'MA', pt: 'PT-Kepri', web: 'Web SIPP', mis: 'MIS Badilum' }
const statusLabels = { pending: 'Menunggu', running: 'Berjalan', ok: 'Selesai', partial: 'Sebagian', failed: 'Gagal' }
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
    if (!start || !end) return '—'
    const seconds = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 1000))
    return `${Math.floor(seconds / 60)} mnt ${seconds % 60} dtk`
}

const stage = computed(() => run.value?.stages.find(item => item.key === selectedStage.value))
const stageId = computed(() => `${run.value?.id}:${selectedStage.value}`)

function overallRunStatus(targetRun) {
    if (!targetRun?.stages?.length) return null
    if (targetRun.stages.some(s => s.status === 'running')) return 'running'
    if (targetRun.stages.some(s => s.status === 'failed')) return 'failed'
    if (targetRun.stages.some(s => s.status === 'partial')) return 'partial'
    if (targetRun.stages.every(s => s.status === 'ok')) return 'ok'
    return targetRun.finishedAt ? 'partial' : 'running'
}

const displayedLastSync = computed(() => {
    if (lastSync.value) return lastSync.value
    if (!run.value) return null
    return {
        id: run.value.id,
        trigger: run.value.trigger,
        startedAt: run.value.startedAt,
        finishedAt: run.value.finishedAt,
        overallStatus: overallRunStatus(run.value)
    }
})

function stageEntries(item) {
    if (!item) return []
    const entries = []
    if (item.errors?.length) {
        for (const err of item.errors) {
            entries.push({
                kind: 'error',
                tone: 'danger',
                badge: 'ERROR',
                table: err.table || (err.part ? parts[err.part] : jobs[item.key]),
                part: err.part,
                message: err.message,
                issue: true,
                changed: false
            })
        }
    } else if (item.warning === 'sja') {
        entries.push({
            kind: 'error',
            tone: 'danger',
            badge: 'ERROR',
            table: jobs[item.key],
            part: null,
            message: 'SJA melaporkan kesalahan. Periksa log privat di server untuk rincian.',
            issue: true,
            changed: false
        })
    } else {
        for (const step of item.steps ?? []) {
            if (step.status !== 'failed') continue
            entries.push({
                kind: 'error',
                tone: 'danger',
                badge: 'GAGAL',
                table: parts[step.part] || step.part,
                part: null,
                message: 'Tahap berakhir dengan status gagal. Periksa log job untuk detail baris.',
                issue: true,
                changed: false
            })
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
                issue: hasError || mismatch,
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
                issue: failed || mismatch,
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
            issue: failed,
            changed: !running && !failed && ev.state !== 'skipped'
        })
    }
    return entries
}

function stageMetrics(item) {
    const entries = stageEntries(item)
    const tableCount = item?.tables?.length || item?.events?.length || 0
    const issueCount = entries.filter(entry => entry.issue).length
    const changeCount = entries.filter(entry => entry.changed).length
    return { total: entries.length, tableCount, issueCount, changeCount }
}

const stageStats = computed(() => stageMetrics(stage.value))
const allConsoleRows = computed(() => stageEntries(stage.value))
const visibleConsoleRows = computed(() => {
    if (filterMode.value === 'issues') return allConsoleRows.value.filter(entry => entry.issue)
    if (filterMode.value === 'changes') return allConsoleRows.value.filter(entry => entry.changed)
    return allConsoleRows.value
})

const consoleFingerprint = computed(() => `${stageId.value}:${filterMode.value}:${allConsoleRows.value.length}:${stage.value?.status}`)

function followOutput() {
    follow.value = true
    if (consoleBox.value) consoleBox.value.scrollTop = consoleBox.value.scrollHeight
}
function onConsoleScroll(event) {
    const el = event.currentTarget
    follow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 12
}
watch([stageId, filterMode, consoleFingerprint], ([id, filter], [previous, prevFilter]) => {
    if (stage.value?.status === 'running') {
        if (id !== previous || follow.value) followOutput()
        return
    }
    if (id !== previous || filter !== prevFilter) {
        follow.value = false
        if (consoleBox.value) consoleBox.value.scrollTop = 0
    }
}, { flush: 'post' })

async function get(suffix = '', method = 'GET') {
    const response = await fetch(`${import.meta.env.BASE_URL}api/sync-monitor${suffix}`, { method, signal: AbortSignal.timeout(10000) })
    if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || `HTTP ${response.status}`)
    }
    return response.json()
}

async function load({ id, background = false } = {}) {
    if (busy.value || (background && starting.value)) return
    const version = ++loadVersion
    if (!background) busy.value = true
    try {
        const previous = manual.value?.activeId
        const [data, state] = await Promise.all([get(), get('/manual')])
        if (version !== loadVersion) return
        const followingLatest = selectedId.value === history.value[0]?.id
        const preferred = id || (state.activeId && state.activeId !== previous ? state.activeId : null) || (followingLatest ? data.runs[0]?.id : selectedId.value)
        const target = data.runs.some(item => item.id === preferred) ? preferred : data.runs[0]?.id
        if (!background || target === state.activeId || target === previous || target !== selectedId.value || (run.value && !run.value.finishedAt)) {
            const detail = target ? await get(`/${target}`) : null
            if (version !== loadVersion) return
            run.value = detail
        }
        configured.value = data.configured
        schedule.value = data.schedule ?? null
        lastSync.value = data.lastSync ?? null
        history.value = data.runs
        selectedId.value = target ?? ''
        manual.value = state
        error.value = ''
    } catch {
        if (version === loadVersion) error.value = 'Riwayat tidak dapat dimuat. Coba muat ulang.'
    } finally {
        if (!background) busy.value = false
    }
}

async function confirmStart() {
    confirming.value = true
    await nextTick()
    cancelButton.value?.focus()
}

async function cancelStart() {
    confirming.value = false
    await nextTick()
    startButton.value?.focus()
}

async function start() {
    if (starting.value || busy.value || manual.value?.activeId || manual.value?.blocked) return
    loadVersion++
    starting.value = true
    manualError.value = ''
    try {
        const { id } = await get('/manual', 'POST')
        confirming.value = false
        selectedStage.value = 'ma'
        filterMode.value = 'all'
        await load({ id: id || undefined })
    } catch (failure) {
        manualError.value = failure.name === 'TimeoutError' || failure instanceof TypeError
            ? 'Respons mulai tidak diterima. Periksa status sebelum mencoba lagi.' : failure.message
        confirming.value = false
        await load()
    } finally {
        starting.value = false
    }
}

async function refresh() {
    await load({ background: true })
    if (mounted) timer = setTimeout(refresh, manual.value?.activeId || (run.value && !run.value.finishedAt) ? 1500 : 3000)
}
onMounted(() => { mounted = true; void refresh() })
onBeforeUnmount(() => { mounted = false; clearTimeout(timer) })
</script>

<template>
    <section class="sync-monitor" aria-labelledby="sync-heading">
        <header class="sync-heading">
            <div>
                <h1 id="sync-heading">Monitor Sinkron</h1>
                <p>
                    Sinkronisasi MA → PT-Kepri → Web SIPP → MIS Badilum (WIB).
                    <template v-if="schedule?.enabled">
                        Jadwal otomatis {{ schedule.times.join(' & ') }} WIB (tanpa reset MIS).
                    </template>
                </p>
            </div>
            <div class="sync-actions">
                <button type="button" class="ns-btn ns-btn-ghost" :disabled="busy" @click="load()">Muat ulang</button>
                <button v-if="manual?.enabled" ref="startButton" type="button" class="ns-btn ns-btn-primary" :disabled="busy || starting || confirming || !!manual.activeId || manual.blocked" @click="confirmStart">Jalankan sinkron</button>
            </div>
        </header>

        <section v-if="confirming" class="sync-notice sync-confirm" aria-labelledby="sync-confirm-heading" @keydown.esc="!starting && cancelStart()">
            <h2 id="sync-confirm-heading">Kirim data sinkron sekarang?</h2>
            <p>Urutan: MA → PT-Kepri → Web SIPP → MIS Badilum. Pengiriman berjalan ke tujuan asli dengan mode tanpa reset tabel MIS.</p>
            <div class="sync-actions">
                <button ref="cancelButton" type="button" class="ns-btn ns-btn-ghost" :disabled="starting" @click="cancelStart">Batal</button>
                <button type="button" class="ns-btn ns-btn-primary" :disabled="busy || starting || !!manual?.activeId || manual?.blocked" @click="start">{{ starting ? 'Memulai…' : 'Ya, kirim sekarang' }}</button>
            </div>
        </section>

        <p v-if="manualError" role="alert" class="sync-notice sync-notice-danger">{{ manualError }}</p>
        <p v-if="manual?.activeId || run?.stages.some(stage => stage.status === 'running')" role="status" class="sync-notice sync-notice-active">Sinkron sedang berjalan. Status dan console diperbarui otomatis setiap 1,5 detik.</p>
        <p v-else-if="manual?.blocked" role="status" class="sync-notice">Runner masih terkunci. Periksa apakah job sebelumnya masih berjalan sebelum melepas kunci.</p>

        <p v-if="error" role="alert" class="sync-notice sync-notice-danger">{{ error }}</p>
        <p v-if="busy" role="status" class="sync-notice">Memuat riwayat…</p>
        <p v-else-if="!error && !configured" class="sync-notice">Sumber laporan belum dikonfigurasi.</p>
        <p v-else-if="!error && !run" class="sync-notice">Belum ada laporan sinkron. Riwayat muncul setelah jadwal atau sinkron manual pertama berjalan.</p>

        <template v-if="run">
            <div v-if="displayedLastSync" class="sync-last-bar" role="region" aria-label="Ringkasan sinkronisasi terakhir">
                <div class="sync-last-main">
                    <span class="sync-meta-label">Terakhir disinkronkan</span>
                    <strong class="sync-last-time">{{ stamp(displayedLastSync.finishedAt || displayedLastSync.startedAt) }}</strong>
                    <span class="sync-badge" :data-tone="displayedLastSync.overallStatus === 'ok' ? 'success' : displayedLastSync.overallStatus === 'failed' ? 'danger' : displayedLastSync.overallStatus === 'running' ? 'accent' : 'warn'">
                        {{ statusLabels[displayedLastSync.overallStatus] ?? 'Tercatat' }}
                    </span>
                    <span v-if="displayedLastSync.trigger" class="sync-chip">{{ triggerLabels[displayedLastSync.trigger] }}</span>
                </div>
                <div v-if="schedule?.enabled" class="sync-last-schedule">
                    <span class="sync-meta-label">Jadwal otomatis</span>
                    <span>Setiap hari {{ schedule.times.join(' & ') }} WIB</span>
                </div>
            </div>

            <div class="sync-summary">
                <label for="sync-run">Pilih pelaksanaan
                    <select id="sync-run" :value="selectedId" :disabled="busy" @change="load({ id: $event.target.value })">
                        <option v-for="item in history" :key="item.id" :value="item.id">{{ shortTime(item.startedAt) }}</option>
                    </select>
                </label>
                <dl>
                    <div><dt>Pemicu</dt><dd>{{ triggerLabels[run.trigger] ?? 'Tidak tercatat' }}</dd></div>
                    <div><dt>Mulai</dt><dd>{{ stamp(run.startedAt) }}</dd></div>
                    <div><dt>Selesai</dt><dd>{{ stamp(run.finishedAt) }}</dd></div>
                    <div><dt>Durasi</dt><dd>{{ duration(run.startedAt, run.finishedAt) }}</dd></div>
                </dl>
            </div>

            <div class="sync-stages" role="group" aria-label="Tahap sinkron">
                <button v-for="item in run.stages" :key="item.key" type="button" :aria-pressed="selectedStage === item.key" @click="selectedStage = item.key">
                    <span class="sync-stage-top">
                        <strong>{{ jobs[item.key] }}</strong>
                        <span class="sync-badge" :data-tone="item.status === 'ok' ? 'success' : item.status === 'failed' ? 'danger' : item.status === 'running' ? 'accent' : item.status === 'partial' ? 'warn' : 'muted'">
                            {{ statusLabels[item.status] ?? 'Tidak tercatat' }}
                        </span>
                    </span>
                    <span class="sync-stage-meta">
                        <span>{{ stageMetrics(item).tableCount }} tabel</span>
                        <span v-if="stageMetrics(item).issueCount" class="sync-stage-issue">{{ stageMetrics(item).issueCount }} bermasalah</span>
                        <span v-else-if="stageMetrics(item).changeCount" class="sync-stage-change">{{ stageMetrics(item).changeCount }} berubah</span>
                    </span>
                </button>
            </div>

            <section v-if="stage" class="sync-detail" aria-labelledby="sync-stage-heading">
                <header>
                    <div>
                        <h2 id="sync-stage-heading">{{ jobs[stage.key] }}</h2>
                        <p class="sync-stage-times">Mulai: {{ stamp(stage.startedAt) }} · Selesai: {{ stamp(stage.finishedAt) }}</p>
                    </div>
                    <span class="sync-duration-pill">{{ duration(stage.startedAt, stage.finishedAt) }}</span>
                </header>

                <p v-if="stage.steps.length" class="sync-steps">
                    <span v-for="step in stage.steps" :key="step.part" class="sync-step-chip" :data-tone="step.status === 'ok' ? 'success' : step.status === 'failed' ? 'danger' : 'muted'">
                        {{ parts[step.part] }}: {{ statusLabels[step.status] }}
                    </span>
                </p>

                <div class="sync-console-heading">
                    <div class="sync-console-title">
                        <h3 :id="`sync-console-${stage.key}`">Console tabel</h3>
                        <div class="sync-filter-group" role="group" aria-label="Filter baris console">
                            <button type="button" class="sync-filter-btn" :aria-pressed="filterMode === 'all'" @click="filterMode = 'all'">
                                Semua ({{ stageStats.total }})
                            </button>
                            <button type="button" class="sync-filter-btn" :class="{ 'has-issues': stageStats.issueCount > 0 }" :aria-pressed="filterMode === 'issues'" @click="filterMode = 'issues'">
                                Bermasalah ({{ stageStats.issueCount }})
                            </button>
                            <button type="button" class="sync-filter-btn" :aria-pressed="filterMode === 'changes'" @click="filterMode = 'changes'">
                                Berubah ({{ stageStats.changeCount }})
                            </button>
                        </div>
                    </div>
                    <button v-if="!follow" type="button" class="ns-btn ns-btn-ghost" @click="followOutput">Ke baris terakhir</button>
                </div>

                <div ref="consoleBox" class="sync-console" tabindex="0" role="log" aria-live="polite" :aria-labelledby="`sync-console-${stage.key}`" @scroll="onConsoleScroll">
                    <template v-if="visibleConsoleRows.length">
                        <div v-for="(entry, index) in visibleConsoleRows" :key="index" class="sync-row" :data-tone="entry.tone">
                            <span class="sync-row-badge" :data-tone="entry.tone">{{ entry.badge }}</span>
                            <div class="sync-row-name">
                                <strong>{{ entry.table }}</strong>
                                <span v-if="entry.part && entry.part !== 'job'" class="sync-chip">{{ parts[entry.part] }}</span>
                            </div>
                            <div v-if="entry.kind === 'error'" class="sync-row-msg">{{ entry.message }}</div>
                            <div v-else-if="entry.kind === 'sja'" class="sync-row-metrics">
                                <span v-if="entry.error" class="sync-row-err">{{ entry.error }}</span>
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
                                <span class="sync-outcome-text">{{ outcomes[entry.outcome] ?? '—' }}<template v-if="entry.reset"> · Reset: {{ outcomes[entry.reset] ?? entry.reset }}</template><template v-if="entry.detail"> · {{ entry.detail }}</template></span>
                            </div>
                            <div v-else class="sync-row-metrics">
                                <span class="sync-metric">Lokal <b>{{ fmt(entry.local) }}</b></span>
                                <span class="sync-metric">Badilum <b>{{ fmt(entry.before) }}</b></span>
                                <span class="sync-outcome-text">{{ entry.state === 'running' ? 'Sedang dikirim…' : (outcomes[entry.state] ?? entry.state) }}<template v-if="entry.detail"> · {{ entry.detail }}</template></span>
                            </div>
                        </div>
                    </template>
                    <p v-else class="sync-console-empty">
                        <template v-if="filterMode === 'issues' && stageStats.total > 0">Tidak ada tabel atau log bermasalah pada tahap ini.</template>
                        <template v-else-if="filterMode === 'changes' && stageStats.total > 0">Tidak ada baris yang berubah pada tahap ini.</template>
                        <template v-else>{{ stage.status === 'running' ? 'Menunggu baris tabel pertama dari job…' : 'Belum ada baris tabel yang tercatat.' }}</template>
                    </p>
                </div>

                <details v-if="stage.tables.length && stage.status !== 'running'" :key="stageId" class="sync-report-details">
                    <summary>Tabel lengkap ({{ stage.tables.length }})</summary>
                    <p class="sync-hint">{{ stage.key === 'mis' ? 'Jumlah Badilum tidak selalu mewakili periode pengiriman yang sama. Jumlah sama bukan verifikasi isi baris.' : 'Jumlah sumber dan target sesuai log SJA; jumlah target akhir tidak disimpulkan dari operasi tulis.' }}</p>
                    <div class="sync-table" tabindex="0" role="region" :aria-label="`Rincian tabel ${jobs[stage.key]}`">
                        <table>
                            <thead v-if="stage.key === 'mis'"><tr><th scope="col">Tabel</th><th scope="col">Lokal</th><th scope="col">Badilum sebelum</th><th scope="col">Badilum sesudah</th><th scope="col">Pengiriman</th><th scope="col">Reset</th></tr></thead>
                            <thead v-else><tr><th scope="col">Tabel</th><th scope="col">Sumber</th><th scope="col">Target tercatat</th><th scope="col">Tambah</th><th scope="col">Ubah</th><th scope="col">Hapus</th></tr></thead>
                            <tbody>
                                <tr v-for="(row, index) in stage.tables" :key="index">
                                    <th scope="row">{{ row.table }}<small v-if="row.part === 'delegasi'">Delegasi</small></th>
                                    <template v-if="stage.key === 'mis'">
                                        <td>{{ fmt(row.local) }}</td><td>{{ fmt(row.before) }}</td><td>{{ fmt(row.after) }}</td>
                                        <td class="sync-text">{{ outcomes[row.outcome] ?? '—' }}<small v-if="row.outcome && !row.comparable && row.before !== null">Jumlah tidak sebanding</small><small v-if="row.detail">{{ row.detail }}</small></td>
                                        <td class="sync-text">{{ outcomes[row.reset] ?? '—' }}</td>
                                    </template>
                                    <template v-else>
                                        <td>{{ fmt(row.source) }}</td><td>{{ fmt(row.target) }}</td>
                                        <template v-if="row.error"><td colspan="3" class="sync-text sync-row-err">{{ row.error }}</td></template>
                                        <template v-else><td>{{ fmt(row.inserted) }}</td><td>{{ fmt(row.updated) }}</td><td>{{ fmt(row.deleted) }}</td></template>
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
    width: 100%; max-width: 86rem; margin-inline: auto; padding-block: 4px 24px; min-width: 0;
}

.sync-heading, .sync-detail > header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.sync-heading h1 { margin: 0; font-size: clamp(1.75rem, 4vw, 2.375rem); line-height: 1.15; letter-spacing: -.025em; }
.sync-heading p, .sync-stage-times, .sync-detail .sync-hint { margin: 6px 0 0; color: var(--text-2); font-size: .875rem; }
.sync-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.sync-actions .ns-btn-primary { color: var(--text-tooltip); }
.sync-confirm h2 { margin: 0; font-size: 1.125rem; }
.sync-confirm p { margin: 4px 0 12px; max-width: 62ch; }
.sync-notice { padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; margin: 16px 0; background: var(--surface); }
.sync-notice-danger { border-color: var(--sync-err-fg); background: var(--sync-err-bg); color: var(--sync-err-fg); }
.sync-notice-active { border-color: var(--accent); background: var(--accent-soft); }

.sync-last-bar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px 24px; margin-top: 16px; padding: 12px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.sync-last-main, .sync-last-schedule { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.sync-meta-label { font-size: .8125rem; color: var(--text-2); }
.sync-last-time { font-variant-numeric: tabular-nums; font-size: .95rem; }

.sync-summary { display: flex; flex-wrap: wrap; gap: 16px 28px; align-items: end; padding: 16px 0; margin-top: 14px; border-block: 1px solid var(--border); }
.sync-summary label, .sync-summary dl > div { display: grid; gap: 4px; }
.sync-summary label, .sync-summary dt { font-size: .8125rem; color: var(--text-2); }
.sync-summary select { font: inherit; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px; max-width: 100%; }
.sync-summary dl { display: flex; gap: 12px 24px; flex-wrap: wrap; margin: 0; }
.sync-summary dd { font-variant-numeric: tabular-nums; margin: 0; }

.sync-stages { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 18px 0 16px; }
.sync-stages button { text-align: left; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; cursor: pointer; display: grid; gap: 6px; transition: border-color 150ms, background 150ms; }
.sync-stages button:hover, .sync-stages button[aria-pressed='true'] { background: var(--accent-soft); border-color: var(--accent); }
.sync-stage-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.sync-stage-meta { display: flex; flex-wrap: wrap; gap: 6px 10px; font-size: .8rem; color: var(--text-2); font-variant-numeric: tabular-nums; }
.sync-stage-issue { color: var(--sync-err-fg); font-weight: 600; }
.sync-stage-change { color: var(--sync-warn-fg); font-weight: 600; }

.sync-badge, .sync-chip, .sync-step-chip { display: inline-flex; align-items: center; border-radius: 999px; font-size: .75rem; font-weight: 600; padding: 2px 8px; line-height: 1.4; }
.sync-chip { background: var(--surface-2); color: var(--text-2); border: 1px solid var(--border); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='success'] { background: var(--sync-ok-bg); color: var(--sync-ok-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='warn'] { background: var(--sync-warn-bg); color: var(--sync-warn-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='danger'] { background: var(--sync-err-bg); color: var(--sync-err-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='accent'] { background: var(--sync-info-bg); color: var(--sync-info-fg); }
:is(.sync-badge, .sync-step-chip, .sync-row-badge)[data-tone='muted'] { background: var(--surface-2); color: var(--text-2); }

.sync-monitor :is(button, select, [tabindex]):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sync-detail { padding: 16px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; min-width: 0; }
.sync-detail h2 { font-size: 1.25rem; margin: 0; }
.sync-duration-pill { font-size: .85rem; font-variant-numeric: tabular-nums; color: var(--text-2); }
.sync-steps { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 0; }

.sync-console-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
.sync-console-title { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; }
.sync-console-heading h3 { margin: 0; font-size: .95rem; }
.sync-filter-group { display: flex; flex-wrap: wrap; gap: 6px; }
.sync-filter-btn { font: inherit; font-size: .8rem; font-weight: 550; color: var(--text-2); background: var(--bg-2); border: 1px solid var(--border); border-radius: 8px; padding: 4px 10px; cursor: pointer; font-variant-numeric: tabular-nums; }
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
    border-radius: 10px;
    font-variant-numeric: tabular-nums;
}
.sync-console-empty { margin: 0; padding: 16px; font-size: .875rem; color: var(--text-2); }

.sync-row {
    display: grid;
    grid-template-columns: 7.25rem minmax(12rem, 1.15fr) minmax(18rem, 1.5fr);
    align-items: center;
    gap: 10px 14px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    font-size: .8125rem;
    line-height: 1.45;
}
.sync-row:last-child { border-bottom: 0; }
.sync-row[data-tone='danger'] { background: var(--sync-err-bg); color: var(--text); }
.sync-row[data-tone='warn'] { background: var(--sync-warn-bg); color: var(--text); }
.sync-row[data-tone='accent'] { background: var(--sync-info-bg); color: var(--text); }
.sync-row-badge {
    display: inline-flex; justify-content: center; align-items: center;
    padding: 2px 8px; border-radius: 6px;
    font-family: ui-monospace, Consolas, monospace; font-size: .72rem; font-weight: 700; letter-spacing: .03em;
}
.sync-row-name { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.sync-row-name strong { font-family: ui-monospace, Consolas, monospace; font-size: .8125rem; word-break: break-word; }
.sync-row-msg { color: var(--sync-err-fg); font-weight: 550; }
.sync-row-err { color: var(--sync-err-fg); font-weight: 600; }
.sync-row-metrics { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px 16px; }
.sync-metric { color: var(--text-2); white-space: nowrap; }
.sync-metric b { color: var(--text); font-weight: 600; }
.sync-metric[data-alert='true'] b { color: var(--sync-err-fg); }
.sync-deltas { display: inline-flex; gap: 10px; font-family: ui-monospace, Consolas, monospace; font-weight: 600; color: var(--text-3); }
.sync-deltas [data-active='true'][data-delta='add'] { color: var(--sync-ok-fg); }
.sync-deltas [data-active='true'][data-delta='upd'] { color: var(--sync-warn-fg); }
.sync-deltas [data-active='true'][data-delta='del'] { color: var(--sync-err-fg); }
.sync-outcome-text { color: var(--text); font-weight: 500; }

.sync-report-details { margin-top: 14px; }
.sync-report-details summary { cursor: pointer; font-size: .875rem; font-weight: 600; }
.sync-table { max-height: 20rem; overflow: auto; margin-top: 14px; }
.sync-table table { width: 100%; border-collapse: collapse; text-align: left; font-size: .875rem; font-variant-numeric: tabular-nums; }
.sync-table :is(th, td) { border-bottom: 1px solid var(--border); padding: 9px 10px; text-align: right; white-space: nowrap; }
.sync-table thead { position: sticky; top: 0; background: var(--bg-2); }
.sync-table th:first-child, .sync-table .sync-text { text-align: left; }
.sync-table tbody th { font-weight: 550; }
.sync-table small { display: block; margin-top: 2px; color: var(--text-2); font-weight: 400; }

@media (max-width: 820px) {
    .sync-row { grid-template-columns: auto 1fr; }
    .sync-row-metrics, .sync-row-msg { grid-column: 1 / -1; justify-content: flex-start; }
}
@media (max-width: 580px) { .sync-stages { grid-template-columns: repeat(2, 1fr); } }
</style>
