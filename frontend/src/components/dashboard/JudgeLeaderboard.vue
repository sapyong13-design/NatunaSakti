<script setup>
import { ref, watch, computed } from 'vue'
import { getJudgeLeaderboard } from '../../lib/api'
import AnimatedNumber from '../sicepu/AnimatedNumber.vue'

const props = defineProps({ refreshKey: { type: String, default: null } })
const now = new Date()
const period = ref('monthly')
const year = ref(now.getFullYear())
const month = ref(now.getMonth() + 1)
const result = ref(null)
const loading = ref(false)
const error = ref('')
const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const unknownCount = computed(() => result.value?.coverage.unknown_roles.reduce((n, r) => n + r.rows, 0) || 0)
let request = 0
async function load() {
    const current = ++request
    loading.value = true
    error.value = ''
    result.value = null
    try {
        const filters = { period: period.value, year: year.value }
        if (period.value === 'monthly') filters.month = month.value
        const response = await getJudgeLeaderboard(filters)
        if (current === request) result.value = response
    } catch (e) {
        if (current === request) error.value = e.message
    } finally {
        if (current === request) loading.value = false
    }
}
watch([period, year, month, () => props.refreshKey], load, { immediate: true })
</script>

<template>
    <section class="judge-card" aria-labelledby="judge-leaderboard-title" :aria-busy="loading">
        <header class="judge-header">
            <div class="judge-title-block">
                <h2 id="judge-leaderboard-title">Leaderboard Hakim</h2>
                <p>Tanggal penetapan hakim — bukan tanggal pendaftaran perkara.</p>
            </div>
            <div class="judge-controls">
                <label>Periode <select v-model="period"><option value="monthly">Bulanan</option><option value="yearly">Tahunan</option></select></label>
                <label v-if="period === 'monthly'">Bulan <select v-model.number="month"><option v-for="(name, i) in months" :key="name" :value="i + 1">{{ name }}</option></select></label>
                <label>Tahun <input v-model.number.lazy="year" type="number" min="1000" max="9998" step="1" /></label>
                <button type="button" class="judge-reload-btn" :disabled="loading" @click="load">Muat ulang</button>
            </div>
        </header>
        <p v-if="loading" role="status">Memuat leaderboard…</p>
        <p v-else-if="error" role="alert">Gagal memuat leaderboard: {{ error }}</p>
        <template v-else-if="result">
            <p v-if="!result.coverage.synced_at" role="status">Belum ada cache penugasan hakim. Jalankan sinkron SIPP penuh.</p>
            <p v-else-if="!result.data.length" role="status">Belum ada penugasan hakim yang dapat dihitung pada periode ini.</p>
            <div v-else class="judge-table-scroll">
                <table>
                    <caption class="judge-caption-sr">Urut total perkara unik terbanyak per hakim.</caption>
                    <thead><tr><th scope="col">Hakim</th><th scope="col">Ketua</th><th scope="col">Tunggal</th><th scope="col">Anggota 1</th><th scope="col">Anggota 2</th><th scope="col">Total unik</th></tr></thead>
                    <tbody>
                        <tr v-for="(judge, idx) in result.data" :key="judge.hakim_id" class="judge-row" :style="{ '--row-idx': Math.min(idx, 7) }">
                            <th scope="row">
                                <span class="judge-rank" :class="idx < 3 ? `is-top-${idx + 1}` : ''">{{ idx + 1 }}</span>
                                <span>{{ judge.hakim_nama }}</span>
                            </th>
                            <td>{{ judge.ketua }}</td><td>{{ judge.tunggal }}</td><td>{{ judge.anggota1 }}</td><td>{{ judge.anggota2 }}</td>
                            <td><strong class="judge-total"><AnimatedNumber :value="judge.total" /></strong></td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div class="judge-notes">
                <div class="judge-meta-bar">
                    <span v-if="result.coverage.synced_at">Cache: {{ new Date(result.coverage.synced_at).toLocaleString('id-ID') }} · {{ result.coverage.counted_rows }} / {{ result.coverage.period_rows }} baris penugasan</span>
                    <details class="judge-notes-details">
                        <summary>Catatan perhitungan</summary>
                        <div class="judge-notes-body">
                            <p>Semua tahapan PN (termasuk tahapan 17) disertakan<span v-if="result.coverage.includes_inactive">, termasuk riwayat penugasan tidak aktif/diganti</span>. Perkara yang sama dihitung sekali per peran dan sekali pada total tiap hakim; bukan penilaian kinerja.</p>
                            <p v-if="unknownCount || result.coverage.missing_judge_rows || result.coverage.missing_date_rows" role="status">Dikecualikan: {{ unknownCount }} baris peran/urutan belum dikenali, {{ result.coverage.missing_judge_rows }} baris tanpa identitas hakim, {{ result.coverage.missing_date_rows }} baris tanpa tanggal.</p>
                            <details v-if="unknownCount"><summary>Rincian peran belum dikenali</summary><ul><li v-for="(role, i) in result.coverage.unknown_roles" :key="i">ID {{ role.jabatan_hakim_id }} · {{ role.jabatan_hakim_nama || '(tanpa nama)' }} · urutan {{ role.urutan }}: {{ role.rows }} baris</li></ul></details>
                        </div>
                    </details>
                </div>
            </div>
        </template>
    </section>
</template>

<style scoped>
.judge-card {
    margin-bottom: 20px;
    padding: 20px;
    border: 1px solid var(--border);
    border-top: 2px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border));
    border-radius: 12px;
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
h2 {
    font-family: var(--font-display);
    font-size: 1.45rem;
    font-weight: 700;
    margin: 0 0 4px;
    color: var(--text);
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
    font-size: 0.78rem;
    letter-spacing: 0.045em;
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
</style>
