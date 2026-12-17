<script setup>
import { computed, ref } from 'vue'
import Icon from '../Icon.vue'
import { useCopyText } from '../../composables/useCopyText'

const props = defineProps({
    audit: { type: Object, required: true },
    returnContext: { type: Object, default: () => ({}) }
})
const emit = defineEmits(['remindWa'])
const { copiedKey, copyText } = useCopyText()

const filters = [
    { id: 'review', label: 'Perlu dicek' },
    { id: 'matched', label: 'Memenuhi cek lokal' },
    { id: 'unknown', label: 'Belum bisa dinilai' }
]
const filter = ref(filters.find(item => props.audit.counts[item.id])?.id ?? 'review')
const searchQuery = ref('')
const trackFilter = ref('all')
const ppFilter = ref('')
const onlyFixable = ref(false)

const ppOptions = computed(() => {
    const names = new Set()
    for (const r of props.audit.rows || []) {
        if (r.pp) names.add(r.pp)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b))
})

const rows = computed(() => {
    const q = searchQuery.value.trim().toLowerCase()
    return (props.audit.rows || []).filter(row => {
        if (row.state !== filter.value) return false
        if (trackFilter.value !== 'all' && row.track !== trackFilter.value) return false
        if (ppFilter.value && row.pp !== ppFilter.value) return false
        if (onlyFixable.value && !row.fixable) return false
        if (q) {
            const hay = `${row.nomorPerkara || ''} ${row.pp || ''} ${row.hakim || ''} ${row.note || ''}`.toLowerCase()
            if (!hay.includes(q)) return false
        }
        return true
    })
})
const dateFormat = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', dateStyle: 'medium' })

function civilDate(value) {
    if (!value || value.startsWith('0000-')) return 'Tidak tercatat'
    const [date, time] = value.split(/[T ]/)
    const day = new Date(`${date}T00:00:00Z`)
    if (!Number.isFinite(day.valueOf())) return 'Tanggal tidak valid'
    return `${dateFormat.format(day)}${time ? ` · ${time.slice(0, 5)} WIB` : ''}`
}
</script>

<template>
    <section class="compliance" aria-label="Pembanding Kepatuhan SIPP lokal">
        <p class="compliance-method">{{ audit.basis }}</p>
        <p v-if="audit.fixedAfterSnapshotCount" class="compliance-post-snap" role="status">
            <strong>{{ audit.fixedAfterSnapshotCount }} perkara</strong> sudah diinput/diperbaiki setelah snapshot EIS diambil — tinggal menunggu sinkron MIS &amp; pembaruan EIS.
        </p>
        <p v-if="audit.nonPdfCount" class="compliance-nonpdf" role="status">
            Format non-PDF: <strong>{{ audit.nonPdfCount }}</strong> berkas yang diunggah bukan PDF (EIS tetap menghitung sebagai unggahan).
        </p>
        <div class="compliance-filters" role="group" aria-label="Status pemeriksaan lokal">
            <button v-for="item in filters" :key="item.id" type="button" :aria-pressed="filter === item.id" @click="filter = item.id">
                {{ item.label }} <strong>{{ audit.counts[item.id] }}</strong>
            </button>
        </div>
        <div v-if="(audit.rows || []).length > 0" class="compliance-tools">
            <input v-model="searchQuery" type="search" class="compliance-search" placeholder="Cari nomor perkara / nama PP…" aria-label="Cari perkara atau petugas">
            <div class="compliance-track-pills" role="group" aria-label="Filter jenis perkara">
                <button type="button" :aria-pressed="trackFilter === 'all'" @click="trackFilter = 'all'">Semua</button>
                <button type="button" :aria-pressed="trackFilter === 'pidana'" @click="trackFilter = 'pidana'">Pidana</button>
                <button type="button" :aria-pressed="trackFilter === 'perdata'" @click="trackFilter = 'perdata'">Perdata</button>
            </div>
            <select v-if="ppOptions.length" v-model="ppFilter" class="compliance-pp-select" aria-label="Filter Panitera Pengganti">
                <option value="">Semua PP ({{ ppOptions.length }})</option>
                <option v-for="pp in ppOptions" :key="pp" :value="pp">{{ pp }}</option>
            </select>
            <label v-if="filter === 'review'" class="compliance-fix-check">
                <input v-model="onlyFixable" type="checkbox">
                <span>Bisa Diperbaiki Saja</span>
            </label>
        </div>
        <p v-if="!rows.length" class="compliance-empty" role="status">
            {{ audit.rows.length ? 'Tidak ada catatan yang cocok dengan filter ini.' : 'Tidak ada catatan lokal untuk dasar periode ini.' }}
        </p>
        <ul v-else class="compliance-list" :aria-label="filters.find(item => item.id === filter).label">
            <li v-for="(row, i) in rows" :key="i">
                <header>
                    <div class="compliance-case-id">
                        <RouterLink v-if="row.id" :to="{ name: 'Data', query: { perkara: row.id, ...returnContext } }">{{ row.nomorPerkara }}</RouterLink>
                        <strong v-else>{{ row.nomorPerkara || 'Nomor perkara tidak tercatat' }}</strong>
                        <button
                            v-if="row.nomorPerkara && row.nomorPerkara !== 'Tingkat satuan kerja'"
                            type="button"
                            class="compliance-copy-btn"
                            :class="{ 'is-copied': copiedKey === `cmp-${i}-${row.nomorPerkara}` }"
                            :title="`Salin ${row.nomorPerkara}`"
                            @click="copyText(row.nomorPerkara, `cmp-${i}-${row.nomorPerkara}`)"
                        >
                            <Icon :name="copiedKey === `cmp-${i}-${row.nomorPerkara}` ? 'check' : 'copy'" :size="11" />
                        </button>
                        <span v-if="row.state === 'review'" class="compliance-badge" :data-fixable="row.fixable">
                            {{ row.fixable ? 'Bisa Diperbaiki' : 'Terlambat Historis' }}
                        </span>
                        <span v-if="row.updatedAfterSnapshot && row.state === 'matched'" class="compliance-badge" data-post="true">
                            Diperbaiki Pasca-Snapshot
                        </span>
                    </div>
                    <span :data-state="row.state" :data-nonpdf="row.nonPdf ? 'true' : null">{{ row.note }}</span>
                </header>
                <div v-if="row.pp || row.hakim || row.js" class="compliance-staff">
                    <span v-if="row.pp">PP: <strong>{{ row.pp }}</strong></span>
                    <span v-if="row.hakim">Hakim: <strong>{{ row.hakim }}</strong></span>
                    <span v-if="row.js">JS: <strong>{{ row.js }}</strong></span>
                </div>
                <dl>
                    <div v-if="row.eventAt"><dt>{{ row.eventLabel }}</dt><dd>{{ civilDate(row.eventAt) }}</dd></div>
                    <div v-if="row.comparisonAt"><dt>{{ row.comparisonLabel }}</dt><dd>{{ civilDate(row.comparisonAt) }}</dd></div>
                    <div v-if="row.present !== null"><dt>Catatan pendukung</dt><dd>{{ row.present ? 'Tercatat' : 'Belum tercatat' }}</dd></div>
                    <div v-if="row.flagText"><dt>Flag publikasi lokal</dt><dd>{{ row.flagText === 'Y' ? 'Dipublikasikan' : row.flagText === 'T' ? 'Tidak dipublikasikan' : row.flagText }}</dd></div>
                    <div v-if="row.docExt || row.nonPdf"><dt>Format berkas</dt><dd :class="row.nonPdf ? 'compliance-nonpdf-ext' : 'compliance-pdf-ext'">{{ row.nonPdf ? `${row.nonPdf} (bukan PDF)` : 'PDF (.pdf)' }}<template v-if="row.docName"> · {{ row.docName }}</template></dd></div>
                </dl>
                <div v-if="row.state === 'review' && row.fixable" class="compliance-actions">
                    <button type="button" class="compliance-wa-btn" @click="emit('remindWa', row)">
                        Ingatkan {{ row.pp ? 'PP ' : '' }}via WA
                    </button>
                    <RouterLink :to="{ name: 'SiCepu', query: { tab: 'audit' } }" class="compliance-sicepu-link">
                        Buka di Si Cepu →
                    </RouterLink>
                </div>
            </li>
        </ul>
    </section>
</template>

<style scoped>
.compliance { display: grid; gap: .6rem; min-width: 0; }
.compliance-method, .compliance-empty { color: var(--text-2); font-size: .82rem; }
.compliance-filters { display: flex; flex-wrap: wrap; gap: .35rem; }
.compliance-filters button { border: 1px solid var(--border); border-radius: 7px; background: var(--bg2); color: var(--text-2); padding: .32rem .5rem; font: inherit; font-size: .77rem; }
.compliance-filters button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
.compliance-filters strong { margin-inline-start: .2rem; }
.compliance-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
.compliance-search { flex: 1 1 11rem; min-width: 0; height: 2rem; padding: 0 .6rem; border: 1px solid var(--border); border-radius: 7px; background: var(--bg2); color: var(--text); font: inherit; font-size: .8rem; }
.compliance-track-pills { display: inline-flex; gap: .25rem; }
.compliance-track-pills button { border: 1px solid var(--border); border-radius: 6px; background: var(--bg2); color: var(--text-2); padding: .22rem .5rem; font: inherit; font-size: .74rem; }
.compliance-track-pills button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 700; }
.compliance-pp-select { height: 2rem; max-width: 13rem; border: 1px solid var(--border); border-radius: 7px; background: var(--bg2); color: var(--text); font: inherit; font-size: .76rem; padding: 0 .45rem; }
.compliance-fix-check { display: inline-flex; align-items: center; gap: .3rem; font-size: .76rem; color: var(--text-2); font-weight: 600; cursor: pointer; }
.compliance-empty { border: 1px dashed var(--border); border-radius: 8px; padding: .75rem; }
.compliance-list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: 8px; }
.compliance-list li { display: grid; gap: .38rem; padding: .65rem .75rem; font-size: .83rem; }
.compliance-list li + li { border-top: 1px solid var(--border); }
.compliance-list header, .compliance-list dl { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .25rem .7rem; }
.compliance-case-id { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
.compliance-copy-btn { display: inline-grid; place-items: center; width: 20px; height: 20px; padding: 0; border-radius: 5px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text-2); cursor: pointer; }
.compliance-copy-btn.is-copied { border-color: var(--success); color: var(--success); background: var(--success-soft); }
.compliance-badge { display: inline-flex; align-items: center; padding: .1rem .42rem; border-radius: 5px; font-size: .71rem; font-weight: 700; background: var(--surface-2); color: var(--text-2); }
.compliance-badge[data-fixable='true'] { background: var(--success-soft); color: var(--success); }
.compliance-badge[data-fixable='false'] { background: var(--warn-soft); color: var(--warn); }
.compliance-badge[data-post='true'] { background: var(--info-soft); color: var(--info); }
.compliance-staff { display: flex; flex-wrap: wrap; gap: .3rem .9rem; font-size: .76rem; color: var(--text-2); }
.compliance-list dl { margin: 0; justify-content: start; gap: .3rem 1.5rem; }
.compliance-list dt { color: var(--text-2); font-size: .75rem; }
.compliance-list dd { margin: 0; font-weight: 600; }
.compliance-list a { color: var(--accent); font-weight: 700; }
.compliance-list header span { color: var(--text-2); font-size: .78rem; }
.compliance-list header [data-state='review'] { color: var(--danger); font-weight: 700; }
.compliance-post-snap { margin: 0; padding: .48rem .65rem; border: 1px solid color-mix(in srgb, var(--info) 45%, transparent); border-radius: 7px; background: var(--info-soft); color: var(--info); font-size: .8rem; }
.compliance-nonpdf { margin: 0; padding: .48rem .65rem; border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); border-radius: 7px; background: var(--warn-soft); color: var(--warn); font-size: .8rem; font-weight: 600; }
.compliance-pdf-ext { color: var(--success, #16a34a); font-weight: 700; }
.compliance-list header [data-nonpdf='true'], .compliance-nonpdf-ext { color: var(--warn); font-weight: 700; }
.compliance-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .55rem; margin-top: .12rem; }
.compliance-wa-btn { border: 1px solid color-mix(in srgb, var(--success) 45%, var(--border)); border-radius: 6px; background: var(--success-soft); color: var(--success); padding: .22rem .55rem; font: inherit; font-size: .75rem; font-weight: 700; cursor: pointer; }
.compliance-wa-btn:hover { filter: brightness(1.06); }
.compliance-sicepu-link { font-size: .75rem; font-weight: 600; color: var(--text-2); text-decoration: underline; text-underline-offset: .15em; }
</style>
