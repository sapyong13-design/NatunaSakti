<script setup>
import { ref, watch, computed, inject } from 'vue'
import { getJudgeLeaderboard, getPaniteraLeaderboard } from '../../lib/api'
import { formatPersonName, splitPersonNameAndTitles } from '../../lib/sicepuFormat'
import { getPersonInitials, resolveJudgePhotoUrl, resolveOfficialFullName, resolvePaniteraPhotoUrl } from '../../lib/judgePhotos'
import AnimatedNumber from '../sicepu/AnimatedNumber.vue'

const heroArtUrl = `${import.meta.env.BASE_URL}art/hero-judicial-cutout.png`
const failedPhotoIds = ref(new Set())

function displayPersonParts(rawName, role) {
    const official = resolveOfficialFullName(rawName, role)
    return splitPersonNameAndTitles(official)
}

function judgePhotoUrl(judge) {
    const key = `hakim:${judge?.hakim_id ?? judge?.hakim_nama}`
    if (failedPhotoIds.value.has(key)) return null
    return resolveJudgePhotoUrl(judge?.hakim_nama, import.meta.env.BASE_URL)
}

function paniteraPhotoUrl(clerk) {
    const key = `pp:${clerk?.panitera_id ?? clerk?.panitera_nama}`
    if (failedPhotoIds.value.has(key)) return null
    return resolvePaniteraPhotoUrl(clerk?.panitera_nama, import.meta.env.BASE_URL)
}

function markPhotoFailed(key) {
    if (failedPhotoIds.value.has(key)) return
    const next = new Set(failedPhotoIds.value)
    next.add(key)
    failedPhotoIds.value = next
}

const props = defineProps({ refreshKey: { type: String, default: null } })
const now = new Date()
const roleTab = inject('nsLeaderboardRole', null) || ref('hakim')
const lbDir = ref('forward')
const period = ref('monthly')
const year = ref(now.getFullYear())
const month = ref(now.getMonth() + 1)
const result = ref(null)
const loading = ref(false)
const error = ref('')
const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const unknownCount = computed(() => result.value?.coverage?.unknown_roles?.reduce((n, r) => n + r.rows, 0) || 0)
const maxRoleTotal = computed(() => Math.max(1, ...(result.value?.data || []).map(r => Number(r.total || 0))))
function totalCellStyle(total) {
    const pct = Math.min(100, Math.max(6, Math.round((Number(total || 0) / maxRoleTotal.value) * 100)))
    return { '--share-pct': `${pct}%` }
}
const subtitleText = computed(() => roleTab.value === 'hakim'
    ? 'Basis: Tanggal penetapan hakim (bukan tgl daftar)'
    : 'Basis: Tanggal penetapan panitera pengganti (bukan tgl daftar)'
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
function selectRoleTab(nextRole) {
    if (nextRole === roleTab.value) return
    lbDir.value = nextRole === 'hakim' ? 'back' : 'forward'
    roleTab.value = nextRole
}

watch([roleTab, period, year, month, () => props.refreshKey], load, { immediate: true })
</script>

<template>
    <section class="judge-card" aria-labelledby="judge-leaderboard-title" :aria-busy="loading">
        <header class="judge-header">
            <img :src="heroArtUrl" alt="" class="judge-hero-art" aria-hidden="true" decoding="async" />
            <div class="judge-title-block">
                <div class="judge-title-row">
                    <h2 id="judge-leaderboard-title">Leaderboard</h2>
                    <div class="judge-role-tabs" role="tablist" aria-label="Pilih kategori leaderboard">
                        <span
                            class="judge-role-pill"
                            :class="{ 'is-right': roleTab === 'panitera' }"
                            aria-hidden="true"
                        />
                        <button
                            type="button"
                            role="tab"
                            class="judge-role-tab"
                            :class="{ 'is-active': roleTab === 'hakim' }"
                            :aria-selected="roleTab === 'hakim'"
                            @click="selectRoleTab('hakim')"
                        >
                            Hakim
                        </button>
                        <button
                            type="button"
                            role="tab"
                            class="judge-role-tab"
                            :class="{ 'is-active': roleTab === 'panitera' }"
                            :aria-selected="roleTab === 'panitera'"
                            @click="selectRoleTab('panitera')"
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
        <Transition :name="lbDir === 'back' ? 'judge-wipe-back' : 'judge-wipe'" mode="out-in">
            <div v-if="loading" key="lb-loading" role="status" class="judge-state-msg">Memuat leaderboard…</div>
            <div v-else-if="error" key="lb-error" role="alert" class="judge-state-msg is-error">
                <span>Gagal memuat leaderboard: {{ error }}</span>
                <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="load">Coba lagi</button>
            </div>
            <div v-else-if="result" :key="`lb-${roleTab}`" class="judge-body">
                <div v-if="!result.coverage?.synced_at" role="status" class="judge-state-msg">
                    Belum ada cache penugasan {{ roleTab === 'hakim' ? 'hakim' : 'panitera pengganti' }}. Jalankan sinkron SIPP penuh.
                </div>
                <div v-else-if="!result.data.length" role="status" class="judge-state-msg">
                    Belum ada penugasan {{ roleTab === 'hakim' ? 'hakim' : 'panitera pengganti' }} yang dapat dihitung pada periode ini.
                </div>
                <div v-else class="judge-table-scroll">
                    <table v-if="roleTab === 'hakim'">
                        <caption class="judge-caption-sr">Urut total perkara unik terbanyak per hakim.</caption>
                        <thead><tr><th scope="col">Hakim</th><th scope="col">Ketua</th><th scope="col">Tunggal</th><th scope="col">Anggota 1</th><th scope="col">Anggota 2</th><th scope="col">Total unik</th></tr></thead>
                        <tbody>
                            <tr v-for="(judge, idx) in result.data" :key="judge.hakim_id" class="judge-row" :style="{ '--row-idx': Math.min(idx, 7) }">
                                <th scope="row">
                                    <span class="judge-rank" :class="idx < 3 ? `is-top-${idx + 1}` : ''">
                                        <svg v-if="idx < 3" viewBox="0 0 16 16" width="11" height="11" class="judge-rank-crest" aria-hidden="true">
                                            <polygon points="8,1 14,6 8,15 2,6" fill="currentColor" opacity="0.92" />
                                        </svg>
                                        <span>{{ idx + 1 }}</span>
                                    </span>
                                    <span class="judge-avatar" :class="idx < 3 ? `is-top-${idx + 1}` : ''">
                                        <img
                                            v-if="judgePhotoUrl(judge)"
                                            :src="judgePhotoUrl(judge)"
                                            :alt="`Foto ${formatPersonName(judge.hakim_nama)}`"
                                            loading="lazy"
                                            decoding="async"
                                            @error="markPhotoFailed(`hakim:${judge.hakim_id ?? judge.hakim_nama}`)"
                                        />
                                        <span v-else class="judge-avatar-initials" aria-hidden="true">{{ getPersonInitials(judge.hakim_nama) }}</span>
                                    </span>
                                    <span class="judge-person-name" :title="resolveOfficialFullName(judge.hakim_nama, 'hakim')">
                                        <span class="judge-person-main">{{ displayPersonParts(judge.hakim_nama, 'hakim').main }}</span><span v-if="displayPersonParts(judge.hakim_nama, 'hakim').titles" class="judge-person-titles">, {{ displayPersonParts(judge.hakim_nama, 'hakim').titles }}</span>
                                    </span>
                                </th>
                                <td data-label="Ketua">{{ judge.ketua }}</td>
                                <td data-label="Tunggal">{{ judge.tunggal }}</td>
                                <td data-label="Anggota 1">{{ judge.anggota1 }}</td>
                                <td data-label="Anggota 2">{{ judge.anggota2 }}</td>
                                <td data-label="Total" class="judge-total-cell" :style="totalCellStyle(judge.total)"><strong class="judge-total"><AnimatedNumber :value="judge.total" /></strong></td>
                            </tr>
                        </tbody>
                    </table>
                    <table v-else>
                        <caption class="judge-caption-sr">Urut total perkara unik terbanyak per panitera pengganti.</caption>
                        <thead><tr><th scope="col">Panitera Pengganti</th><th scope="col">Pidana</th><th scope="col">Perdata</th><th scope="col">Perikanan</th><th scope="col">Aktif</th><th scope="col">Total unik</th></tr></thead>
                        <tbody>
                            <tr v-for="(clerk, idx) in result.data" :key="clerk.panitera_id" class="judge-row" :style="{ '--row-idx': Math.min(idx, 7) }">
                                <th scope="row">
                                    <span class="judge-rank" :class="idx < 3 ? `is-top-${idx + 1}` : ''">
                                        <svg v-if="idx < 3" viewBox="0 0 16 16" width="11" height="11" class="judge-rank-crest" aria-hidden="true">
                                            <polygon points="8,1 14,6 8,15 2,6" fill="currentColor" opacity="0.92" />
                                        </svg>
                                        <span>{{ idx + 1 }}</span>
                                    </span>
                                    <span class="judge-avatar" :class="idx < 3 ? `is-top-${idx + 1}` : ''">
                                        <img
                                            v-if="paniteraPhotoUrl(clerk)"
                                            :src="paniteraPhotoUrl(clerk)"
                                            :alt="`Foto ${formatPersonName(clerk.panitera_nama)}`"
                                            loading="lazy"
                                            decoding="async"
                                            @error="markPhotoFailed(`pp:${clerk.panitera_id ?? clerk.panitera_nama}`)"
                                        />
                                        <span v-else class="judge-avatar-initials" aria-hidden="true">{{ getPersonInitials(clerk.panitera_nama) }}</span>
                                    </span>
                                    <span class="judge-person-name" :title="resolveOfficialFullName(clerk.panitera_nama, 'panitera')">
                                        <span class="judge-person-main">{{ displayPersonParts(clerk.panitera_nama, 'panitera').main }}</span><span v-if="displayPersonParts(clerk.panitera_nama, 'panitera').titles" class="judge-person-titles">, {{ displayPersonParts(clerk.panitera_nama, 'panitera').titles }}</span>
                                    </span>
                                </th>
                                <td data-label="Pidana">{{ clerk.pidana }}</td>
                                <td data-label="Perdata">{{ clerk.perdata }}</td>
                                <td data-label="Perikanan">{{ clerk.perikanan }}</td>
                                <td data-label="Aktif">{{ clerk.aktif }}</td>
                                <td data-label="Total" class="judge-total-cell" :style="totalCellStyle(clerk.total)"><strong class="judge-total"><AnimatedNumber :value="clerk.total" /></strong></td>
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
    position: relative;
    overflow: hidden;
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    justify-content: space-between;
    align-items: center;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--border-soft, var(--border));
}
.judge-hero-art {
    position: absolute;
    right: 220px;
    top: 50%;
    transform: translateY(-50%);
    height: 185%;
    width: auto;
    max-width: 260px;
    object-fit: cover;
    opacity: 0.1;
    pointer-events: none;
    z-index: 0;
    -webkit-mask-image: linear-gradient(95deg, transparent 0%, rgba(0, 0, 0, 0.8) 40%, transparent 100%);
    mask-image: linear-gradient(95deg, transparent 0%, rgba(0, 0, 0, 0.8) 40%, transparent 100%);
}
.judge-title-block,
.judge-controls {
    position: relative;
    z-index: 1;
}
.judge-title-block {
    position: relative;
    padding-left: 14px;
}
.judge-title-block::before {
    content: '';
    position: absolute;
    left: 0;
    top: 2px;
    bottom: 2px;
    width: 4px;
    border-radius: 2px;
    background: var(--p3-cyan, var(--accent));
    transform-origin: top center;
    animation: ns-p3-card-in 260ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
.judge-title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-bottom: 4px;
}
.judge-person-name {
    min-width: 0;
    line-height: 1.32;
}
.judge-person-main {
    font-weight: 700;
    color: var(--text);
}
.judge-person-titles {
    font-weight: 600;
    font-size: 0.84em;
    color: var(--text-2);
}
h2 {
    font-family: var(--font-display);
    font-size: 1.45rem;
    font-weight: 700;
    margin: 0;
    color: var(--text);
}
.judge-role-tabs {
    position: relative;
    display: inline-grid;
    grid-template-columns: 1fr 1fr;
    align-items: center;
    padding: 3px;
    border-radius: var(--radius-md, 8px);
    background: var(--surface-2);
    border: 1px solid var(--border);
    gap: 3px;
}
.judge-role-pill {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 3px;
    width: calc(50% - 4.5px);
    border-radius: var(--radius-sm, 6px);
    background: var(--p3-slash-grad, var(--accent));
    box-shadow: 0 2px 8px -2px var(--accent-glow), 0 0 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 28%, transparent);
    pointer-events: none;
    z-index: 0;
    transition: transform 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.judge-role-pill.is-right {
    transform: translateX(calc(100% + 3px));
}
.judge-role-tab {
    position: relative;
    z-index: 1;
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
    white-space: nowrap;
    cursor: pointer;
    transition: color 150ms var(--p3-ease, ease), background 150ms var(--p3-ease, ease);
}
.judge-role-tab:hover:not(.is-active) {
    color: var(--text);
}
.judge-role-tab.is-active {
    color: #fff;
}

.judge-wipe-enter-active,
.judge-wipe-back-enter-active {
    transition: opacity 175ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 175ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.judge-wipe-leave-active,
.judge-wipe-back-leave-active {
    transition: opacity 90ms ease-in, transform 90ms ease-in;
}
.judge-wipe-enter-from { opacity: 0; transform: translateX(10px); }
.judge-wipe-back-enter-from { opacity: 0; transform: translateX(-10px); }
.judge-wipe-leave-to { opacity: 0; transform: translateX(-6px); }
.judge-wipe-back-leave-to { opacity: 0; transform: translateX(6px); }
p { margin: 6px 0; line-height: 1.5; }
.judge-header p, .judge-notes, caption { font-size: 0.82rem; color: var(--text-2); }
.judge-controls { display: flex; flex-wrap: wrap; gap: 10px 12px; align-items: end; }
label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 0.74rem;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: var(--text-3);
}
select, input, .judge-reload-btn {
    height: 36px;
    line-height: 1.25;
    font: inherit;
    font-size: 0.85rem;
    color: var(--text);
    background: var(--control-bg, var(--surface-2));
    border: 1px solid var(--control-border, var(--border));
    box-shadow: var(--control-shadow, none);
    padding: 0 12px;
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
    font-size: 0.75rem;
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
    background-color: var(--row-hover, var(--p3-cobalt-soft, var(--surface-2)));
    background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent) 0%, transparent 60%);
    box-shadow: inset 4px 0 0 var(--p3-cyan, var(--accent));
}
tbody tr:last-child > * { border-bottom: 0; }
.judge-rank {
    position: relative;
    overflow: hidden;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-width: 24px;
    height: 22px;
    padding: 0 7px;
    border-radius: 5px;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    background: var(--surface-2);
    color: var(--text-3);
}
.judge-rank-crest {
    flex: none;
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.28));
}
.judge-avatar {
    position: relative;
    flex: none;
    width: 38px;
    height: 38px;
    border-radius: 999px;
    overflow: hidden;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--surface-2);
    border: 2px solid var(--border);
    box-shadow: 0 2px 6px rgba(2, 12, 32, 0.14);
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), border-color 180ms ease;
}
.judge-avatar.is-top-1 { border-color: #f59e0b; box-shadow: 0 0 0 2px color-mix(in srgb, #f59e0b 28%, transparent); }
.judge-avatar.is-top-2 { border-color: #94a3b8; }
.judge-avatar.is-top-3 { border-color: #d97706; }
tbody tr:hover .judge-avatar {
    transform: scale(1.06);
}
.judge-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 50% 18%;
    display: block;
}
.judge-avatar-initials {
    font-family: var(--font-display);
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--p3-text-accent, var(--accent));
    letter-spacing: 0.02em;
}
@media (max-width: 640px) {
    .judge-avatar {
        width: 34px;
        height: 34px;
    }
}
@media (prefers-reduced-motion: reduce) {
    .judge-avatar {
        transition: none !important;
        transform: none !important;
    }
}
html.ns-reduced-motion .judge-avatar {
    transition: none !important;
    transform: none !important;
}
.judge-rank.is-top-1 {
    border-radius: 0;
    clip-path: polygon(4px 0, 100% 0, calc(100% - 4px) 100%, 0 100%);
    background: linear-gradient(125deg, #f59e0b 0%, #0ea5e9 100%);
    color: #FFFFFF;
}
.judge-rank.is-top-2 {
    border-radius: 0;
    clip-path: polygon(4px 0, 100% 0, calc(100% - 4px) 100%, 0 100%);
    background: linear-gradient(125deg, #64748b 0%, #0284c7 100%);
    color: #FFFFFF;
}
.judge-rank.is-top-3 {
    border-radius: 0;
    clip-path: polygon(4px 0, 100% 0, calc(100% - 4px) 100%, 0 100%);
    background: linear-gradient(125deg, #b45309 0%, #1d4ed8 100%);
    color: #FFFFFF;
}
.judge-total-cell {
    background-image: linear-gradient(90deg, transparent, color-mix(in srgb, var(--p3-cyan, #38bdf8) 12%, transparent));
    background-size: var(--share-pct, 0%) 100%;
    background-position: right center;
    background-repeat: no-repeat;
}
.judge-rank:is(.is-top-1, .is-top-2, .is-top-3)::after {
    content: "";
    position: absolute;
    inset: 0 auto 0 -45%;
    width: 42%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.36), transparent);
    transform: translateX(-140%) skewX(-24deg);
    animation: ns-p3-sheen 540ms 180ms cubic-bezier(0.16, 1, 0.3, 1) both;
    pointer-events: none;
}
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
}
.judge-state-msg {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin: 18px 0 6px;
    font-size: 0.9rem;
    color: var(--text-2);
}
.judge-state-msg.is-error {
    color: var(--danger);
}
@media (max-width: 768px) {
    .judge-card {
        padding: 14px;
    }
    .judge-role-tabs {
        width: 100%;
    }
    .judge-role-tab {
        min-height: 38px;
        height: 38px;
    }
    .judge-controls {
        width: 100%;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
    }
    .judge-controls label:first-child {
        grid-column: 1 / -1;
    }
    .judge-controls label,
    .judge-controls select,
    .judge-controls input {
        width: 100%;
    }
    .judge-reload-btn {
        grid-column: 1 / -1;
        width: 100%;
        min-height: 40px;
    }
}
@media (max-width: 640px) {
    .judge-hero-art {
        display: none;
    }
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
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px 10px;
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
        align-items: flex-start;
        gap: 2px;
        padding: 6px 8px;
        border-radius: 8px;
        background: var(--surface-2);
        border: 0;
        text-align: left;
        font-size: 0.88rem;
    }
    .judge-table-scroll tbody td:last-child {
        grid-column: 1 / -1;
        flex-direction: row;
        justify-content: space-between;
        align-items: center;
        background: var(--p3-cobalt-soft, var(--accent-soft));
        font-weight: 700;
    }
    .judge-table-scroll tbody td::before {
        content: attr(data-label);
        font-size: 0.75rem;
        font-weight: 700;
        color: var(--text-3);
        text-transform: uppercase;
        letter-spacing: 0.015em;
        white-space: nowrap;
    }
}
</style>
