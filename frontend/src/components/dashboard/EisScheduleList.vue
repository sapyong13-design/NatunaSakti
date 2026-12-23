<script setup>
import { computed, ref } from 'vue'
import Icon from '../Icon.vue'
import { useCopyText } from '../../composables/useCopyText'

const props = defineProps({
    rows: { type: Array, required: true },
    kind: { type: String, required: true },
    checkedAt: { type: String, required: true },
    snapshotAt: { type: String, default: null },
    returnContext: { type: Object, default: () => ({}) }
})
const emit = defineEmits(['remindWa'])
const { copiedKey, copyText } = useCopyText()
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' })
const labelFormat = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const uploadDateFormat = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium' })
const uploadTimeFormat = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' })
const today = computed(() => dayFormat.format(new Date(props.checkedAt)))
const searchQuery = ref('')
const trackFilter = ref('all')
const ppFilter = ref('')
const ppOptions = computed(() => {
    const names = new Set()
    for (const r of props.rows || []) {
        if (r.pp) names.add(r.pp)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b))
})
const filteredSourceRows = computed(() => {
    const q = searchQuery.value.trim().toLowerCase()
    return (props.rows || []).filter(row => {
        if (trackFilter.value !== 'all' && row.track !== trackFilter.value) return false
        if (ppFilter.value && row.pp !== ppFilter.value) return false
        if (q) {
            const hay = `${row.nomorPerkara || ''} ${row.agenda || ''} ${row.pp || ''} ${row.hakim || ''}`.toLowerCase()
            if (!hay.includes(q)) return false
        }
        return true
    })
})
const groups = computed(() => {
    const past = [], current = [], future = []
    const src = filteredSourceRows.value
    // Partisi: baris yang perlu dicek keluar dari kelompok waktu, jadi keempat angka berjumlah total.
    for (const row of src) {
        if (needsReview(row)) continue
        if (row.tanggal < today.value) past.push(row)
        else if (row.tanggal === today.value) current.push(row)
        else future.push(row)
    }
    return [
        { id: 'review', label: 'Perlu dicek', rows: src.filter(needsReview) },
        { id: 'past', label: 'Sudah lewat', rows: past },
        { id: 'today', label: 'Hari ini', rows: current },
        { id: 'future', label: 'Mendatang', rows: future }
    ]
})
const selected = ref(null)
const group = computed(() => groups.value.find(item => item.id === selected.value)
    ?? groups.value.find(item => item.rows.length > 0) ?? groups.value[0])

function needsReview(row) {
    if (props.kind === 'witness') return (!row.recorded && row.tanggal < today.value) || (row.missingFields?.length > 0)
    // BAS untuk sidang belum terlaksana, diunggah sebelum hari sidang, atau bukan PDF dinilai Tidak.
    return row.futureSession || row.earlyUpload || Boolean(row.nonPdf) || (row.tanggal < today.value && row.uploadState !== 'registered')
}

const postSnapshotWitnessRows = computed(() =>
    props.kind === 'witness' ? (props.rows || []).filter(r => r.recordedAfterSnapshot) : []
)

function formatWibDateTime(value) {
    if (!value) return ''
    const raw = String(value).trim()
    const parsed = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)
        ? Date.parse(raw)
        : Date.parse(`${raw.includes('T') ? raw : raw.replace(' ', 'T')}+07:00`)
    if (!Number.isFinite(parsed)) return raw
    const d = new Date(parsed)
    return `${uploadDateFormat.format(d)} · ${uploadTimeFormat.format(d)} WIB`
}

function state(row) {
    if (props.kind === 'witness' && row.recordedAfterSnapshot) {
        return { label: `Diinput pasca-snapshot EIS`, tone: 'info' }
    }
    if (props.kind === 'bas' && row.futureSession) {
        return { label: 'Diunggah, sidang belum terlaksana · dihitung Tidak', tone: 'review' }
    }
    if (props.kind === 'bas' && row.earlyUpload) {
        const range = row.uploadDay ? ` (${labelDate(row.uploadDay)} < ${labelDate(row.tanggal)})` : ''
        return { label: `Diunggah sebelum sidang${range} · unggah ulang`, tone: 'review' }
    }
    if (props.kind === 'bas' && row.nonPdf) {
        return { label: `BAS bukan PDF (${row.nonPdf}) · dihitung Tidak`, tone: 'review' }
    }
    if (!needsReview(row)) {
        if (props.kind === 'bas') {
            return { label: row.docExt ? `BAS · ${row.docExt.slice(1).toUpperCase()}` : 'Rujukan BAS ada', tone: 'ok' }
        }
        return { label: `${row.witnessCount} entri`, tone: 'ok' }
    }
    if (props.kind === 'witness' && row.missingFields?.length) {
        return { label: `Kolom saksi kurang (${row.missingFields.slice(0, 2).join(', ')}) · Bisa Diperbaiki`, tone: 'review' }
    }
    if (row.tanggal > today.value) return { label: 'Belum waktunya', tone: 'neutral' }
    if (row.tanggal === today.value) return { label: 'Belum tercatat · hari ini', tone: 'neutral' }
    return { label: props.kind === 'bas' && row.uploadState === 'unknown' ? 'Rujukan tidak dikenali' : 'Belum tercatat · Bisa Diperbaiki', tone: 'review' }
}

function filledSections(row) {
    return [row.hasTemplateContent && 'Template BAS', row.hasHearingDetail && 'Detail sidang',
        row.hasTemplateQa && 'Tanya-jawab', row.hasTemplateClosing && 'Penutup'].filter(Boolean).join(', ')
}

function fileExtInfo(row) {
    const raw = String(row.docExt || row.docName || '').trim()
    const match = /\.([a-z0-9]{1,8})$/i.exec(raw)
    const ext = match ? match[1].toUpperCase() : ''
    if (!ext) return null
    const tone = ext === 'PDF' ? 'pdf' : (ext === 'DOCX' || ext === 'DOC') ? 'docx' : ext === 'RTF' ? 'rtf' : 'other'
    return { ext, tone }
}

function labelDate(date) {
    return labelFormat.format(new Date(`${date}T00:00:00Z`))
}

// Waktu unggah diambil dari epoch pada nama berkas SIPP: tidak ada kolom unggahan terpisah.
// Sekitar 5% berkas (33/617 pada 2026) membawa epoch tepat 12 jam lebih awal dari jam SIPP,
// jadi jam ini perkiraan; tanggal tetap menjadi dasar hitungan.
function uploadInfo(row) {
    if (!row.uploadedAt || !Number.isFinite(Date.parse(row.uploadedAt))) return null
    const at = new Date(row.uploadedAt)
    const dateText = uploadDateFormat.format(at)
    const timeText = uploadTimeFormat.format(at)
    const title = 'Jam diambil dari epoch pada nama berkas SIPP; sebagian berkas tercatat 12 jam lebih awal, jadi jam ini perkiraan.'
    const late = row.countedByEis === false
    return { dateText, timeText, late, title, suffix: late ? ' · setelah snapshot EIS' : '' }
}
</script>

<template>
    <div class="schedule-register">
        <p v-if="postSnapshotWitnessRows.length" class="schedule-post-snap" role="status">
            <strong>{{ postSnapshotWitnessRows.length }} perkara</strong>
            ({{ postSnapshotWitnessRows.map(r => `${r.nomorPerkara}${r.firstWitnessInputAt ? ` · ${formatWibDateTime(r.firstWitnessInputAt)}` : ''}`).join(', ') }})
            baru diinput saksi <strong>setelah snapshot EIS</strong> — saat EIS diambil, perkara tersebut masih kosong dan dihitung Tidak.
        </p>
        <div class="schedule-scopes" role="group" aria-label="Filter waktu jadwal lokal">
            <button v-for="item in groups" :key="item.id" type="button" :aria-pressed="group.id === item.id" @click="selected = item.id">
                {{ item.label }} <span>{{ item.rows.length }}</span>
            </button>
        </div>
        <div v-if="(rows || []).length > 0" class="schedule-tools">
            <input v-model="searchQuery" type="search" class="schedule-search" placeholder="Cari nomor perkara / agenda / PP…" aria-label="Cari jadwal atau petugas">
            <div class="schedule-track-pills" role="group" aria-label="Filter jenis perkara">
                <button type="button" :aria-pressed="trackFilter === 'all'" @click="trackFilter = 'all'">Semua</button>
                <button type="button" :aria-pressed="trackFilter === 'pidana'" @click="trackFilter = 'pidana'">Pidana</button>
                <button type="button" :aria-pressed="trackFilter === 'perdata'" @click="trackFilter = 'perdata'">Perdata</button>
            </div>
            <select v-if="ppOptions.length" v-model="ppFilter" class="schedule-pp-select" aria-label="Filter Panitera Pengganti">
                <option value="">Semua PP ({{ ppOptions.length }})</option>
                <option v-for="pp in ppOptions" :key="pp" :value="pp">{{ pp }}</option>
            </select>
        </div>
        <p v-if="!group.rows.length" class="schedule-empty">{{ group.id === 'review' ? 'Tidak ada jadwal lewat yang perlu dicek dari data lokal.' : 'Tidak ada jadwal dalam kelompok ini.' }}</p>
        <ul v-else class="schedule-list" :aria-label="group.label">
            <li v-for="row in group.rows" :key="row.sourceId" class="schedule-entry">
                <time :datetime="row.tanggal">{{ labelDate(row.tanggal) }}</time>
                <div class="schedule-case">
                    <div class="schedule-case-head">
                        <RouterLink v-if="row.id" :to="{ name: 'Data', query: { perkara: row.id, ...returnContext } }">{{ row.nomorPerkara }}</RouterLink>
                        <strong v-else>{{ row.nomorPerkara }}</strong>
                        <button
                            v-if="row.nomorPerkara"
                            type="button"
                            class="schedule-copy-btn"
                            :class="{ 'is-copied': copiedKey === `eis-${row.sourceId || row.nomorPerkara}` }"
                            :title="`Salin ${row.nomorPerkara}`"
                            :aria-label="`Salin nomor perkara ${row.nomorPerkara}`"
                            @click.stop="copyText(row.nomorPerkara, `eis-${row.sourceId || row.nomorPerkara}`)"
                        >
                            <Icon :name="copiedKey === `eis-${row.sourceId || row.nomorPerkara}` ? 'check' : 'copy'" :size="11" />
                        </button>
                    </div>
                    <p v-if="row.pp || row.hakim" class="schedule-staff">
                        <span v-if="row.pp">PP: <strong>{{ row.pp }}</strong></span>
                        <span v-if="row.hakim">Hakim: <strong>{{ row.hakim }}</strong></span>
                    </p>
                    <p v-if="kind === 'bas' && row.docName" class="schedule-file">
                        <span v-if="fileExtInfo(row)" class="schedule-ext-badge" :data-ext="fileExtInfo(row).tone">{{ fileExtInfo(row).ext }}</span>
                        <span>{{ row.docName }}</span>
                    </p>
                    <p v-if="kind === 'bas' && uploadInfo(row)" class="schedule-upload" :data-late="uploadInfo(row).late || row.earlyUpload" :title="uploadInfo(row).title">Diunggah <strong>{{ uploadInfo(row).dateText }}</strong> · {{ uploadInfo(row).timeText }} WIB{{ uploadInfo(row).suffix }}</p>
                    <p v-if="kind === 'witness' && row.firstWitnessInputAt" class="schedule-upload" :data-late="row.recordedAfterSnapshot">
                        Saksi pertama diinput <strong>{{ formatWibDateTime(row.firstWitnessInputAt) }}</strong><template v-if="row.recordedAfterSnapshot"> · setelah snapshot EIS</template>
                    </p>
                    <div v-if="needsReview(row)" class="schedule-actions">
                        <button type="button" class="schedule-wa-btn" @click="emit('remindWa', row)">
                            Ingatkan {{ row.pp ? 'PP ' : '' }}via WA
                        </button>
                    </div>
                    <details v-if="row.agenda || kind === 'bas'" class="schedule-extra">
                        <summary>{{ kind === 'bas' ? 'Agenda & isian BAS' : 'Agenda sidang' }}</summary>
                        <p v-if="row.agenda">{{ row.agenda }}</p>
                        <p v-if="kind === 'bas'">Isian terstruktur: {{ filledSections(row) || 'Tidak tercatat' }}</p>
                    </details>
                </div>
                <span class="schedule-state" :data-tone="state(row).tone">{{ state(row).label }}</span>
            </li>
        </ul>
    </div>
</template>

<style scoped>
.schedule-register { display: grid; gap: .65rem; }
.schedule-scopes { display: flex; flex-wrap: wrap; gap: .3rem; }
.schedule-scopes button { display: flex; align-items: center; gap: .35rem; border: 1px solid var(--border); background: var(--bg2); color: var(--text-2); border-radius: 7px; padding: .3rem .48rem; font: inherit; font-size: .76rem; }
.schedule-scopes button[aria-pressed='true'] { color: var(--accent); background: var(--accent-soft); border-color: var(--accent); font-weight: 700; }
.schedule-scopes span { padding-inline: .23rem; font-variant-numeric: tabular-nums; font-weight: 700; }
.schedule-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
.schedule-search { flex: 1 1 11rem; min-width: 0; height: 2rem; padding: 0 .6rem; border: 1px solid var(--border); border-radius: 7px; background: var(--bg2); color: var(--text); font: inherit; font-size: .8rem; }
.schedule-track-pills { display: inline-flex; gap: .25rem; }
.schedule-track-pills button { border: 1px solid var(--border); border-radius: 6px; background: var(--bg2); color: var(--text-2); padding: .22rem .5rem; font: inherit; font-size: .74rem; }
.schedule-track-pills button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 700; }
.schedule-pp-select { height: 2rem; max-width: 13rem; border: 1px solid var(--border); border-radius: 7px; background: var(--bg2); color: var(--text); font: inherit; font-size: .76rem; padding: 0 .45rem; }
.schedule-staff { display: flex; flex-wrap: wrap; gap: .25rem .8rem; margin: .18rem 0 0; font-size: .75rem; color: var(--text-2); }
.schedule-actions { margin-top: .24rem; }
.schedule-wa-btn { border: 1px solid color-mix(in srgb, var(--success) 45%, var(--border)); border-radius: 6px; background: var(--success-soft); color: var(--success); padding: .18rem .5rem; font: inherit; font-size: .73rem; font-weight: 700; cursor: pointer; }
.schedule-empty { padding: .75rem; border: 1px dashed var(--border); border-radius: 8px; color: var(--text-2); font-size: .84rem; }
.schedule-list { list-style: none; margin: 0; padding: 0; border-block: 1px solid var(--border); }
.schedule-entry { display: grid; grid-template-columns: 5rem minmax(0, 1fr) max-content; align-items: start; gap: .5rem .8rem; padding: .58rem .25rem; font-size: .84rem; }
.schedule-entry + .schedule-entry { border-top: 1px solid var(--border); }
.schedule-entry time { color: var(--text-2); font-variant-numeric: tabular-nums; }
.schedule-case { min-width: 0; overflow-wrap: anywhere; }
.schedule-case-head { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; max-width: 100%; }
.schedule-case a { color: var(--text); font-weight: 700; text-underline-offset: .16em; }
.schedule-copy-btn { display: inline-grid; place-items: center; width: 22px; height: 22px; min-height: 0; padding: 0; border-radius: 5px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text-2); cursor: pointer; flex-shrink: 0; opacity: 0.72; transition: opacity 140ms ease, border-color 140ms ease, color 140ms ease; }
.schedule-entry:hover .schedule-copy-btn, .schedule-copy-btn:focus-visible, .schedule-copy-btn.is-copied { opacity: 1; }
.schedule-copy-btn:hover { border-color: var(--p3-cyan, var(--accent)); color: var(--accent); background: var(--accent-soft); }
.schedule-copy-btn.is-copied { border-color: var(--success); color: var(--success); background: var(--success-soft); }
.schedule-state { width: fit-content; border-radius: 5px; padding: .12rem .4rem; background: var(--bg3); color: var(--text-2); font-size: .75rem; font-weight: 650; }
.schedule-post-snap { margin: 0; padding: .48rem .65rem; border: 1px solid color-mix(in srgb, var(--info) 45%, transparent); border-radius: 7px; background: var(--info-soft); color: var(--info); font-size: .8rem; }
.schedule-state[data-tone='info'] { color: var(--info); background: var(--info-soft); }
.schedule-state[data-tone='ok'] { color: var(--success); background: var(--success-soft); }
.schedule-state[data-tone='review'] { color: var(--danger); background: var(--danger-soft); }
.schedule-state[data-tone='warn'] { color: var(--warn); background: var(--warn-soft); }
.schedule-file { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin: .2rem 0 0; color: var(--text-2); font-size: .78rem; font-family: var(--font-mono); overflow-wrap: anywhere; }
.schedule-ext-badge { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 5px; font-family: var(--font-mono); font-size: .75rem; font-weight: 700; letter-spacing: .02em; background: var(--surface-2); color: var(--text-2); border: 0; }
.schedule-ext-badge[data-ext='pdf'] { background: var(--success-soft); color: var(--success); border-color: color-mix(in srgb, var(--success) 38%, transparent); }
.schedule-ext-badge[data-ext='docx'] { background: var(--info-soft); color: var(--info); border-color: color-mix(in srgb, var(--info) 38%, transparent); }
.schedule-ext-badge[data-ext='rtf'] { background: var(--warn-soft); color: var(--warn); border-color: color-mix(in srgb, var(--warn) 38%, transparent); }
.schedule-ext-badge[data-ext='other'] { background: var(--danger-soft); color: var(--danger); border-color: color-mix(in srgb, var(--danger) 38%, transparent); }
.schedule-upload { margin: .14rem 0 0; color: var(--text-2); font-size: .78rem; font-variant-numeric: tabular-nums; }
.schedule-upload[data-late='true'] { color: var(--warn); font-weight: 650; }
.schedule-extra { margin-top: .15rem; color: var(--text-2); font-size: .77rem; }
.schedule-extra summary { cursor: pointer; }
.schedule-extra p { margin: .2rem 0 0; }
@media (max-width: 560px) {
    .schedule-scopes { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
    .schedule-scopes::-webkit-scrollbar { display: none; }
    .schedule-scopes button { flex: 0 0 auto; min-height: 36px; white-space: nowrap; }
    .schedule-entry { grid-template-columns: minmax(0, 1fr); gap: .32rem; padding: .75rem .35rem; }
    .schedule-entry time { grid-column: 1; font-size: .76rem; }
    .schedule-entry .schedule-case { grid-column: 1; grid-row: auto; }
    .schedule-state { grid-column: 1; grid-row: auto; }
    .schedule-copy-btn { width: 32px; height: 32px; min-height: 32px; }
    .schedule-wa-btn { width: 100%; min-height: 40px; font-size: .82rem; }
}
</style>
