<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'

const history = shallowRef([])
const run = shallowRef(null)
const selectedId = ref('')
const selectedStage = ref('ma')
const configured = ref(null)
const error = ref('')
const busy = ref(false)
const manual = shallowRef(null)
const confirming = ref(false)
const starting = ref(false)
const manualError = ref('')
const startButton = ref(null)
const cancelButton = ref(null)
let timer
let mounted = false
let loadVersion = 0
const jobs = { ma: 'MA', pt: 'PT-Kepri', web: 'Web SIPP', mis: 'MIS Badilum' }
const status = { pending: 'Menunggu', running: 'Berjalan', ok: 'Selesai', partial: 'Sebagian', failed: 'Gagal' }
const outcomes = { accepted: 'Diterima', rejected: 'Ditolak', uncertain: 'Belum terkonfirmasi', skipped: 'Dilewati', failed: 'Gagal' }
const parts = { before: 'Persiapan', delegasi: 'Delegasi', job: 'Sinkron data', after: 'Penutup' }
const locale = { timeZone: 'Asia/Jakarta' }
const date = new Intl.DateTimeFormat('id-ID', { ...locale, dateStyle: 'medium' })
const time = new Intl.DateTimeFormat('id-ID', { ...locale, dateStyle: 'medium', timeStyle: 'medium' })
const counts = new Intl.NumberFormat('id-ID')
const fmt = value => value == null ? '—' : counts.format(value)
const stamp = value => value ? `${time.format(new Date(value))} WIB` : '—'
const duration = (start, end) => {
    if (!start || !end) return '—'
    const seconds = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 1000))
    return `${Math.floor(seconds / 60)} mnt ${seconds % 60} dtk`
}
const stage = computed(() => run.value?.stages.find(item => item.key === selectedStage.value))
const consoleBox = ref(null)
const follow = ref(true)
const stageId = computed(() => `${run.value?.id}:${selectedStage.value}`)
const consoleText = computed(() => {
    const current = stage.value
    if (!current) return ''
    if (current.key !== 'mis') {
        const rows = current.tables.map(row => `${row.part ? `[${parts[row.part]}] ` : ''}${row.table}  |  sumber ${fmt(row.source)} · target ${fmt(row.target)}  |  +${fmt(row.inserted)} ~${fmt(row.updated)} −${fmt(row.deleted)}`)
        if (current.warning === 'sja') rows.push('SJA melaporkan kesalahan. Periksa log asli untuk rincian.')
        return rows.join('\n')
    }
    const rows = current.events.map(event => event.state === 'running'
        ? `${event.table}  |  Diproses · lokal ${fmt(event.local)} · Badilum ${fmt(event.before)}`
        : `${event.table}  |  ${outcomes[event.state]}`)
    for (const row of current.tables) rows.push(`${row.table}  |  Badilum ${fmt(row.before)} → ${fmt(row.after)}  |  ${outcomes[row.outcome] ?? '—'}`)
    return rows.join('\n')
})

function followOutput() {
    follow.value = true
    if (consoleBox.value) consoleBox.value.scrollTop = consoleBox.value.scrollHeight
}
function onConsoleScroll(event) {
    const el = event.currentTarget
    follow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 12
}
watch([stageId, consoleText], ([id], [previous]) => {
    if (id !== previous || follow.value) followOutput()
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
        const followingLatest = !state.enabled && selectedId.value === history.value[0]?.id
        const preferred = id || (state.activeId !== previous ? state.activeId : null) || (followingLatest ? data.runs[0]?.id : selectedId.value)
        const target = data.runs.some(item => item.id === preferred) ? preferred : data.runs[0]?.id
        if (!background || target === state.activeId || target === previous || target !== selectedId.value || (run.value && !run.value.finishedAt)) {
            const detail = target ? await get(`/${target}`) : null
            if (version !== loadVersion) return
            run.value = detail
        }
        configured.value = data.configured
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
        await load({ id })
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
                <p>Riwayat MA, PT-Kepri, Web SIPP, dan MIS Badilum. Semua waktu dalam WIB.</p>
            </div>
            <div class="sync-actions">
                <button type="button" class="ns-btn ns-btn-ghost" :disabled="busy" @click="load()">Muat ulang</button>
                <button v-if="manual?.enabled" ref="startButton" type="button" class="ns-btn ns-btn-primary" :disabled="busy || starting || confirming || !!manual.activeId || manual.blocked" @click="confirmStart">Jalankan sinkron</button>
            </div>
        </header>
        <section v-if="confirming" class="sync-notice sync-confirm" aria-labelledby="sync-confirm-heading" @keydown.esc="!starting && cancelStart()">
            <h2 id="sync-confirm-heading">Kirim data sekarang?</h2>
            <p>Urutan: MA → PT-Kepri → Web SIPP → MIS Badilum. Ini mengirim data ke tujuan asli. MIS tidak akan me-reset tabel dari PC ini.</p>
            <div class="sync-actions">
                <button ref="cancelButton" type="button" class="ns-btn ns-btn-ghost" :disabled="starting" @click="cancelStart">Batal</button>
                <button type="button" class="ns-btn ns-btn-primary" :disabled="busy || starting || !!manual?.activeId || manual?.blocked" @click="start">{{ starting ? 'Memulai…' : 'Ya, kirim sekarang' }}</button>
            </div>
        </section>
        <p v-if="manualError" role="alert" class="sync-notice">{{ manualError }}</p>
        <p v-if="manual?.activeId || run?.stages.some(stage => stage.status === 'running')" role="status" class="sync-notice">Sinkron sedang berjalan. Status diperbarui otomatis.</p>
        <p v-else-if="manual?.blocked" role="status" class="sync-notice">Runner masih terkunci. Periksa apakah job sebelumnya masih berjalan sebelum melepas kunci.</p>

        <p v-if="error" role="alert" class="sync-notice">{{ error }}</p>
        <p v-if="busy" role="status" class="sync-notice">Memuat riwayat…</p>
        <p v-else-if="!error && !configured" class="sync-notice">Sumber laporan belum dikonfigurasi.</p>
        <p v-else-if="!error && !run" class="sync-notice">Belum ada laporan sinkron. Riwayat muncul setelah runner mulai mencatat.</p>

        <template v-if="run">
            <div class="sync-summary">
                <label for="sync-run">Pilih pelaksanaan
                    <select id="sync-run" :value="selectedId" :disabled="busy" @change="load({ id: $event.target.value })">
                        <option v-for="item in history" :key="item.id" :value="item.id">{{ date.format(new Date(item.startedAt)) }} · {{ stamp(item.startedAt).split(', ').at(-1) }}</option>
                    </select>
                </label>
                <dl>
                    <div><dt>Mulai</dt><dd>{{ stamp(run.startedAt) }}</dd></div>
                    <div><dt>Selesai</dt><dd>{{ stamp(run.finishedAt) }}</dd></div>
                    <div><dt>Durasi</dt><dd>{{ duration(run.startedAt, run.finishedAt) }}</dd></div>
                </dl>
            </div>

            <div class="sync-stages" role="group" aria-label="Tahap sinkron">
                <button v-for="item in run.stages" :key="item.key" type="button" :aria-pressed="selectedStage === item.key" @click="selectedStage = item.key">
                    <strong>{{ jobs[item.key] }}</strong>
                    <span :data-status="item.status">{{ status[item.status] ?? 'Tidak tercatat' }}</span>
                </button>
            </div>

            <section v-if="stage" class="sync-detail" aria-labelledby="sync-stage-heading">
                <header>
                    <h2 id="sync-stage-heading">{{ jobs[stage.key] }}</h2>
                    <span>{{ duration(stage.startedAt, stage.finishedAt) }}</span>
                </header>
                <p>Mulai: {{ stamp(stage.startedAt) }} · Selesai: {{ stamp(stage.finishedAt) }}</p>
                <p v-if="stage.steps.length" class="sync-steps">
                    <span v-for="step in stage.steps" :key="step.part" :data-status="step.status">{{ parts[step.part] }}: {{ status[step.status] }}</span>
                </p>
                <div class="sync-console-heading">
                    <h3 :id="`sync-console-${stage.key}`">Console tabel</h3>
                    <button v-if="!follow" type="button" class="ns-btn ns-btn-ghost" @click="followOutput">Ke baris terakhir</button>
                </div>
                <pre ref="consoleBox" class="sync-console" tabindex="0" role="region" :aria-labelledby="`sync-console-${stage.key}`" @scroll="onConsoleScroll">{{ consoleText || (stage.status === 'running' ? 'Menunggu baris tabel pertama dari job…' : 'Belum ada baris tabel yang tercatat.') }}</pre>
                <details v-if="stage.tables.length && stage.status !== 'running'" :key="stageId" class="sync-report-details">
                    <summary>Rincian tabel ({{ stage.tables.length }})</summary>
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
                                        <td class="sync-text">{{ outcomes[row.outcome] ?? '—' }}<small v-if="row.outcome && !row.comparable && row.before !== null">Jumlah tidak sebanding</small></td>
                                        <td class="sync-text">{{ outcomes[row.reset] ?? '—' }}</td>
                                    </template>
                                    <template v-else>
                                        <td>{{ fmt(row.source) }}</td><td>{{ fmt(row.target) }}</td><td>{{ fmt(row.inserted) }}</td><td>{{ fmt(row.updated) }}</td><td>{{ fmt(row.deleted) }}</td>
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
.sync-monitor { width: 100%; max-width: 86rem; margin-inline: auto; padding-block: 4px 24px; min-width: 0; }
.sync-heading, .sync-detail > header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.sync-heading h1 { margin: 0; font-size: clamp(1.75rem, 4vw, 2.375rem); line-height: 1.15; letter-spacing: -.025em; }
.sync-heading p, .sync-detail > p { margin: 6px 0 0; color: var(--text-2); }
.sync-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.sync-actions .ns-btn-primary { color: var(--text-tooltip); }
.sync-confirm h2 { margin: 0; font-size: 1.125rem; }
.sync-confirm p { margin: 4px 0 12px; max-width: 62ch; }
.sync-notice { padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; margin: 18px 0; background: var(--surface); }
.sync-summary { display: flex; flex-wrap: wrap; gap: 18px 32px; align-items: end; padding: 18px 0; margin-top: 16px; border-block: 1px solid var(--border); }
.sync-summary label, .sync-summary dl > div { display: grid; gap: 4px; }
.sync-summary label, .sync-summary dt, .sync-stages span { font-size: .8125rem; color: var(--text-2); }
.sync-summary select { font: inherit; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px; max-width: 100%; }
.sync-summary dl { display: flex; gap: 12px 24px; flex-wrap: wrap; margin: 0; }
.sync-summary dd { font-variant-numeric: tabular-nums; margin: 0; }
.sync-stages { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 22px 0 18px; }
.sync-stages button { text-align: left; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; cursor: pointer; display: grid; gap: 2px; }
.sync-stages button:hover, .sync-stages button[aria-pressed='true'] { background: var(--accent-soft); border-color: var(--accent); }
.sync-monitor :is(button, select, [tabindex]):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.sync-monitor [data-status='failed'] { color: var(--error, #b64e40); }
.sync-monitor [data-status='running'], .sync-monitor [data-status='partial'] { color: var(--accent); }
.sync-detail { padding: 16px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; min-width: 0; }
.sync-detail h2 { font-size: 1.25rem; margin: 0; }
.sync-detail p { font-size: .875rem; }
.sync-steps { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.sync-detail .sync-hint { margin-top: 14px; }
.sync-console-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
.sync-console-heading h3 { margin: 0; font-size: .9rem; }
.sync-console { box-sizing: border-box; height: clamp(9rem, 30vh, 17rem); white-space: pre; overflow: auto; overscroll-behavior: contain; margin: 8px 0 0; padding: 12px; color: var(--text); background: var(--bg-2); border: 1px solid var(--border); border-radius: 8px; font: .8125rem/1.65 ui-monospace, Consolas, monospace; }
.sync-report-details { margin-top: 14px; }
.sync-report-details summary { cursor: pointer; font-size: .875rem; font-weight: 600; }
.sync-table { max-height: 20rem; overflow: auto; margin-top: 14px; }
.sync-table table { width: 100%; border-collapse: collapse; text-align: left; font-size: .875rem; font-variant-numeric: tabular-nums; }
.sync-table :is(th, td) { border-bottom: 1px solid var(--border); padding: 9px 10px; text-align: right; white-space: nowrap; }
.sync-table thead { position: sticky; top: 0; background: var(--bg-2); }
.sync-table th:first-child, .sync-table .sync-text { text-align: left; }
.sync-table tbody th { font-weight: 550; }
.sync-table small { display: block; margin-top: 2px; color: var(--text-2); font-weight: 400; }
@media (max-width: 580px) { .sync-stages { grid-template-columns: repeat(2, 1fr); } }
</style>
