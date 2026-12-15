<script setup>
import { ref, watch, computed } from 'vue'
import { getJudgeLeaderboard, getPaniteraLeaderboard } from '../../lib/api'
import { formatPersonName } from '../../lib/sicepuFormat'
import AnimatedNumber from '../sicepu/AnimatedNumber.vue'

const props = defineProps({ refreshKey: { type: String, default: null } })
const now = new Date()
const roleTab = ref('hakim')
const period = ref('monthly')
const year = ref(now.getFullYear())
const month = ref(now.getMonth() + 1)
const result = ref(null)
const loading = ref(false)
const error = ref('')
const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const unknownCount = computed(() => result.value?.coverage?.unknown_roles?.reduce((n, r) => n + r.rows, 0) || 0)
const subtitleText = computed(() => roleTab.value === 'hakim'
    ? 'Tanggal penetapan hakim — bukan tanggal pendaftaran perkara.'
    : 'Tanggal penetapan panitera pengganti — bukan tanggal pendaftaran perkara.'
)
let request = 0
async function load() {
    const current = ++request
    loading.value = true
    error.value = ''
    result.value = null
    try {
        const filters = { period: period.value, year: year.value }
        if (period.value === 'monthly') filters.month = month.value
        const fetcher = roleTab.value === 'panitera' ? getPaniteraLeaderboard : getJudgeLeaderboard
        const response = await fetcher(filters)
        if (current === request) result.value = response
    } catch (e) {
        if (current === request) error.value = e.message
    } finally {
        if (current === request) loading.value = false
    }
}
watch([roleTab, period, year, month, () => props.refreshKey], load, { immediate: true })
</script>

<template>
    <section class="judge-card" aria-labelledby="judge-leaderboard-title" :aria-busy="loading">
        <header class="judge-header">
            <div class="judge-title-block">
                <div class="judge-title-row">
                    <h2 id="judge-leaderboard-title">Leaderboard</h2>
                    <div class="judge-role-tabs" role="tablist" aria-label="Pilih kategori leaderboard">
                        <button
                            type="button"
                            role="tab"
                            class="judge-role-tab"
                            :class="{ 'is-active': roleTab === 'hakim' }"
                            :aria-selected="roleTab === 'hakim'"
                            @click="roleTab = 'hakim'"
                        >
                            Hakim
                        </button>
                        <button
                            type="button"
                            role="tab"
                            class="judge-role-tab"
                            :class="{ 'is-active': roleTab === 'panitera' }"
                            :aria-selected="roleTab === 'panitera'"
                            @click="roleTab = 'panitera'"
                        >
                            Panitera Pengganti
                        </button>
                    </div>
                </div>
                <p>{{ subtitleText }}</p>
            </div>
            <div class="judge-controls">
                <label>Periode <select v-model="period"><option value="monthly">Bulanan</option><option value="yearly">Tahunan</option></select></label>
                <label v-if="period === 'monthly'">Bulan <select v-model.number="month"><option v-for="(name, i) in months" :key="name" :value="i + 1">{{ name }}</option></select></label>
                <label>Tahun <input v-model.number.lazy="year" type="number" min="1000" max="9998" step="1" /></label>
                <button type="button" class="judge-reload-btn" :disabled="loading" @click="load">Muat ulang</button>
            </div>
        </header>
        <Transition name="ns-pop" mode="out-in">
            <div v-if="loading" key="lb-loading" role="status" class="judge-state-msg">Memuat leaderboard…</div>
            <div v-else-if="error" key="lb-error" role="alert" class="judge-state-msg">Gagal memuat leaderboard: {{ error }}</div>
            <div v-else-if="result" :key="`lb-${roleTab}`" class="judge-body">
                <p v-if="!result.coverage?.synced_at" role="status">
                    Belum ada cache penugasan {{ roleTab === 'hakim' ? 'hakim' : 'panitera pengganti' }}. Jalankan sinkron SIPP penuh.
                </p>
                <p v-else-if="!result.data.length" role="status">
                    Belum ada penugasan {{ roleTab === 'hakim' ? 'hakim' : 'panitera pengganti' }} yang dapat dihitung pada periode ini.
                </p>
                <div v-else class="judge-table-scroll">
                    <table v-if="roleTab === 'hakim'">
                        <caption class="judge-caption-sr">Urut total perkara unik terbanyak per hakim.</caption>
                        <thead><tr><th scope="col">Hakim</th><th scope="col">Ketua</th><th scope="col">Tunggal</th><th scope="col">Anggota 1</th><th scope="col">Anggota 2</th><th scope="col">Total unik</th></tr></thead>
                        <tbody>
                            <tr v-for="(judge, idx) in result.data" :key="judge.hakim_id" class="judge-row" :style="{ '--row-idx': Math.min(idx, 7) }">
                                <th scope="row">
                                    <span class="judge-rank" :class="idx < 3 ? `is-top-${idx + 1}` : ''">{{ idx + 1 }}</span>
                                    <span class="judge-person-name">{{ formatPersonName(judge.hakim_nama) }}</span>
                                </th>
                                <td data-label="Ketua">{{ judge.ketua }}</td>
                                <td data-label="Tunggal">{{ judge.tunggal }}</td>
                                <td data-label="Anggota 1">{{ judge.anggota1 }}</td>
                                <td data-label="Anggota 2">{{ judge.anggota2 }}</td>
                                <td data-label="Total"><strong class="judge-total"><AnimatedNumber :value="judge.total" /></strong></td>
                            </tr>
                        </tbody>
                    </table>
                    <table v-else>
                        <caption class="judge-caption-sr">Urut total perkara unik terbanyak per panitera pengganti.</caption>
                        <thead><tr><th scope="col">Panitera Pengganti</th><th scope="col">Pidana</th><th scope="col">Perdata</th><th scope="col">Perikanan</th><th scope="col">Aktif</th><th scope="col">Total unik</th></tr></thead>
                        <tbody>
                            <tr v-for="(clerk, idx) in result.data" :key="clerk.panitera_id" class="judge-row" :style="{ '--row-idx': Math.min(idx, 7) }">
                                <th scope="row">
                                    <span class="judge-rank" :class="idx < 3 ? `is-top-${idx + 1}` : ''">{{ idx + 1 }}</span>
                                    <span class="judge-person-name">{{ formatPersonName(clerk.panitera_nama) }}</span>
                                </th>
                                <td data-label="Pidana">{{ clerk.pidana }}</td>
                                <td data-label="Perdata">{{ clerk.perdata }}</td>
                                <td data-label="Perikanan">{{ clerk.perikanan }}</td>
                                <td data-label="Aktif">{{ clerk.aktif }}</td>
                                <td data-label="Total"><strong class="judge-total"><AnimatedNumber :value="clerk.total" /></strong></td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <div class="judge-notes">
                    <div class="judge-meta-bar">
                        <span v-if="result.coverage?.synced_at">
                            Cache: {{ new Date(result.coverage.synced_at).toLocaleString('id-ID') }} · {{ result.coverage.counted_rows }} / {{ result.coverage.period_rows }} baris {{ roleTab === 'hakim' ? 'penugasan' : 'penunjukan' }}
                        </span>
                        <details class="judge-notes-details">
                            <summary>Catatan perhitungan</summary>
                            <div class="judge-notes-body">
                                <p v-if="roleTab === 'hakim'">Semua tahapan PN (termasuk tahapan 17) disertakan<span v-if="result.coverage?.includes_inactive">, termasuk riwayat penugasan tidak aktif/diganti</span>. Perkara yang sama dihitung sekali per peran dan sekali pada total tiap hakim; bukan penilaian kinerja.</p>
                                <p v-else>Semua tahapan PN disertakan<span v-if="result.coverage?.includes_inactive">, termasuk riwayat penunjukan tidak aktif/diganti</span>. Perkara yang sama dihitung sekali pada masing-masing kategori serta sekali pada total tiap panitera pengganti; bukan penilaian kinerja.</p>
                                <p v-if="roleTab === 'hakim' && (unknownCount || result.coverage?.missing_judge_rows || result.coverage?.missing_date_rows)" role="status">Dikecualikan: {{ unknownCount }} baris peran/urutan belum dikenali, {{ result.coverage.missing_judge_rows }} baris tanpa identitas hakim, {{ result.coverage.missing_date_rows }} baris tanpa tanggal.</p>
                                <p v-else-if="roleTab === 'panitera' && (result.coverage?.missing_clerk_rows || result.coverage?.missing_date_rows)" role="status">Dikecualikan: {{ result.coverage.missing_clerk_rows }} baris tanpa identitas panitera pengganti, {{ result.coverage.missing_date_rows }} baris tanpa tanggal.</p>
                                <details v-if="roleTab === 'hakim' && unknownCount"><summary>Rincian peran belum dikenali</summary><ul><li v-for="(role, i) in result.coverage.unknown_roles" :key="i">ID {{ role.jabatan_hakim_id }} · {{ role.jabatan_hakim_nama || '(tanpa nama)' }} · urutan {{ role.urutan }}: {{ role.rows }} baris</li></ul></details>
                            </div>
                        </details>
                    </div>
                </div>
            </div>
        </Transition>
    </section>
</template>

<style scoped>
.judge-card {
    margin-bottom: 20px;
    padding: 20px;
    border: 1px solid var(--border);
    border-top: 2px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border));
    border-radius: var(--radius-lg, 12px);
    background: var(--bg-2, var(--surface));
    box-shadow: var(--card-shadow, none);
    color: var(--text);
    animation: ns-p3-card-in 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
.judge-header {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    justify-content: space-between;
    align-items: center;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--border-soft, var(--border));
}
.judge-title-block {
    padding-left: 12px;
    border-left: 4px solid var(--p3-cyan, var(--accent));
}
.judge-title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-bottom: 4px;
}
h2 {
    font-family: var(--font-display);
    font-size: 1.45rem;
    font-weight: 700;
    margin: 0;
    color: var(--text);
}
.judge-role-tabs {
    display: inline-flex;
    align-items: center;
    padding: 3px;
    border-radius: var(--radius-md, 8px);
    background: var(--surface-2);
    border: 1px solid var(--border);
    gap: 3px;
}
.judge-role-tab {
    min-height: 0;
    height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-sm, 6px);
    background: transparent;
    color: var(--text-2);
    font-family: var(--font-display);
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 150ms var(--p3-ease, ease), color 150ms var(--p3-ease, ease);
}
.judge-role-tab:hover:not(.is-active) {
    color: var(--text);
    background: var(--p3-cobalt-soft, var(--accent-soft));
}
.judge-role-tab.is-active {
    background: var(--p3-slash-grad, var(--accent));
    color: #fff;
    box-shadow: 0 2px 8px -2px var(--accent-glow);
}
p { margin: 6px 0; line-height: 1.5; }
.judge-header p, .judge-notes, caption { font-size: 0.82rem; color: var(--text-2); }
.judge-controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; }
label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--text-2);
}
select, input, .judge-reload-btn {
    height: 36px;
    font: inherit;
    font-size: 0.85rem;
    color: var(--text);
    background: var(--control-bg, var(--surface-2));
    border: 1px solid var(--control-border, var(--border));
    box-shadow: var(--control-shadow, none);
    padding: 0 10px;
    border-radius: 8px;
    transition: border-color 150ms ease, background 150ms ease;
}
select:hover, input:hover, .judge-reload-btn:hover:not(:disabled) {
    border-color: var(--p3-cyan, var(--accent));
}
input { width: 92px; }
.judge-reload-btn {
    cursor: pointer;
    font-weight: 600;
    background: var(--p3-slash-grad, var(--accent));
    border-color: transparent;
    color: #FFFFFF;
    padding: 0 14px;
}
.judge-reload-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.judge-table-scroll {
    overflow-x: auto;
    margin-top: 16px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg-2);
}
table { width: 100%; border-collapse: collapse; white-space: nowrap; font-size: 0.9rem; }
caption { text-align: left; padding: 10px 14px; white-space: normal; border-bottom: 1px solid var(--border-soft, var(--border)); background: var(--surface-2); }
th, td { text-align: right; padding: 11px 14px; border-bottom: 1px solid var(--border-soft, var(--border)); font-variant-numeric: tabular-nums; }
thead th {
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 0.74rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    font-weight: 700;
    border-bottom: 1.5px solid var(--border);
}
th:first-child { text-align: left; }
tbody th { font-weight: 600; display: flex; align-items: center; gap: 10px; }
tbody tr {
    animation: ns-p3-row-in 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    animation-delay: calc(var(--row-idx, 0) * 18ms);
    transition: background-color 150ms ease, box-shadow 150ms ease;
}
tbody tr:hover {
    background: var(--row-hover, var(--p3-cobalt-soft, var(--surface-2)));
    box-shadow: inset 4px 0 0 var(--p3-cyan, var(--accent));
}
tbody tr:last-child > * { border-bottom: 0; }
.judge-rank {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 22px;
    padding: 0 5px;
    border-radius: 6px;
    font-family: var(--font-mono);
    font-size: 0.74rem;
    font-weight: 700;
    background: var(--surface-2);
    color: var(--text-3);
}
.judge-rank.is-top-1 { background: var(--p3-slash-grad, var(--accent)); color: #FFFFFF; }
.judge-rank.is-top-2 { background: var(--accent-soft); color: var(--p3-text-accent, var(--accent)); }
.judge-rank.is-top-3 { background: var(--info-soft); color: var(--info); }
.judge-total { color: var(--p3-text-accent, var(--accent)); font-family: var(--font-mono); }
.judge-caption-sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.judge-notes {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border-soft, var(--border));
}
.judge-meta-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px 16px;
}
.judge-notes-details {
    font-size: 0.8rem;
}
.judge-notes-details summary {
    cursor: pointer;
    font-weight: 600;
    color: var(--p3-text-accent, var(--accent));
    user-select: none;
}
.judge-notes-body {
    margin-top: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--surface-2);
    border: 1px solid var(--border-soft, var(--border));
    border-left: 3px solid var(--p3-cyan, var(--accent));
}
.judge-state-msg {
    margin: 14px 0 4px;
    font-size: 0.88rem;
    color: var(--text-2);
}
@media (max-width: 768px) {
    .judge-card {
        padding: 14px;
    }
    .judge-controls {
        width: 100%;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
    }
    .judge-controls label,
    .judge-controls select,
    .judge-controls input {
        width: 100%;
    }
    .judge-reload-btn {
        grid-column: 1 / -1;
        width: 100%;
    }
}
@media (max-width: 640px) {
    .judge-table-scroll {
        border: 0;
        background: transparent;
        overflow: visible;
    }
    .judge-table-scroll table,
    .judge-table-scroll tbody {
        display: block;
    }
    .judge-table-scroll thead {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }
    .judge-table-scroll tbody {
        display: grid;
        gap: 10px;
    }
    .judge-table-scroll tr {
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 8px 4px;
        padding: 12px;
        border-radius: 10px;
        border: 1px solid var(--border);
        background: var(--bg-2);
        white-space: normal;
    }
    .judge-table-scroll tbody th {
        grid-column: 1 / -1;
        padding: 0 0 8px;
        border-bottom: 1px solid var(--border-soft, var(--border));
        text-align: left;
    }
    .judge-person-name {
        overflow-wrap: anywhere;
    }
    .judge-table-scroll tbody td {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        padding: 2px 0;
        border: 0;
        text-align: center;
        font-size: 0.88rem;
    }
    .judge-table-scroll tbody td::before {
        content: attr(data-label);
        font-size: 0.61rem;
        font-weight: 700;
        color: var(--text-3);
        text-transform: uppercase;
        letter-spacing: 0.015em;
        white-space: nowrap;
    }
}
</style>
