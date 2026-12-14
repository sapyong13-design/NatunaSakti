<script setup>
import { computed, ref } from 'vue'
import AnimatedNumber from './AnimatedNumber.vue'
import { formatIsoDay, roleLabel } from '../../lib/sicepuFormat'

const props = defineProps({
    statsData: { type: Object, default: null },
    fallbackStaffCompliance: { type: Array, default: () => [] }
})

const staffStatsSearch = ref('')
const showTrendTable = ref(false)

const filteredStaffCompliance = computed(() => {
    const rows = props.statsData?.staffCompliance || props.fallbackStaffCompliance || []
    const needle = staffStatsSearch.value.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter(
        r =>
            String(r.name || '').toLowerCase().includes(needle) ||
            String(r.role || '').toLowerCase().includes(needle)
    )
})

const avgComplianceRate = computed(() => {
    const rows = filteredStaffCompliance.value
    if (rows.length === 0) return 100
    const sum = rows.reduce((acc, r) => acc + Number(r.complianceRate || 0), 0)
    return Math.round(sum / rows.length)
})

function complianceBarTone(rate) {
    const val = Number(rate || 0)
    if (val >= 95) return 'is-good'
    if (val >= 75) return 'is-mid'
    return 'is-low'
}

const trendChartBars = computed(() => {
    const list = [...(props.statsData?.dailyTrend || [])].slice(0, 14).reverse()
    if (!list.length) return []
    const maxVal = Math.max(
        ...list.map(d => Math.max(Number(d.active_hearing_count || 0), Number(d.finding_count || 0))),
        1
    )
    const leftPad = 24
    const chartW = 680
    const usableW = chartW - leftPad - 12
    const step = usableW / list.length
    const groupW = Math.min(34, Math.max(18, step * 0.68))
    const barW = Math.max(6, Math.floor((groupW - 3) / 2))
    const chartH = 110

    return list.map((d, idx) => {
        const xBase = leftPad + idx * step + (step - (barW * 2 + 3)) / 2
        const hearings = Number(d.active_hearing_count || 0)
        const findings = Number(d.finding_count || 0)
        const hH = Math.round((hearings / maxVal) * (chartH - 12))
        const fH = Math.round((findings / maxVal) * (chartH - 12))
        return {
            key: d.stat_date,
            shortDate: String(d.stat_date || '').slice(5),
            allClear: Boolean(d.all_clear),
            hearings,
            findings,
            xH: xBase,
            yH: chartH - hH,
            hH,
            xF: xBase + barW + 3,
            yF: chartH - fH,
            fH,
            barW,
            centerX: xBase + barW + 1.5,
            chartH
        }
    })
})
</script>

<template>
    <div class="sc-panel">
        <div class="sc-kpi-grid">
            <div class="sc-kpi">
                <span class="sc-kpi-label">Alarm Terkirim (Bulan Ini)</span>
                <strong class="sc-kpi-value"><AnimatedNumber :value="statsData?.deliverySummary?.sentAlarms ?? 0" /></strong>
                <span class="sc-kpi-sub">{{ statsData?.deliverySummary?.failedCount ?? 0 }} gagal kirim</span>
            </div>
            <div class="sc-kpi">
                <span class="sc-kpi-label">Notifikasi All-Clear</span>
                <strong class="sc-kpi-value is-success"><AnimatedNumber :value="statsData?.deliverySummary?.allClearCount ?? 0" /></strong>
                <span class="sc-kpi-sub">Hari tuntas setelah alarm</span>
            </div>
            <div class="sc-kpi">
                <span class="sc-kpi-label">Balasan Bot !cepu</span>
                <strong class="sc-kpi-value"><AnimatedNumber :value="statsData?.deliverySummary?.commandReplies ?? 0" /></strong>
                <span class="sc-kpi-sub">Permintaan interaktif dari grup</span>
            </div>
            <div class="sc-kpi">
                <span class="sc-kpi-label">Rata-Rata Kelengkapan</span>
                <strong class="sc-kpi-value is-success"><AnimatedNumber :value="avgComplianceRate" suffix="%" /></strong>
                <span class="sc-kpi-sub">Dari {{ filteredStaffCompliance.length }} petugas aktif bulan ini</span>
            </div>
        </div>

        <section class="sc-card">
            <div class="sc-rule-group-head">
                <div>
                    <h2 class="sc-card-title">Rekap Kelengkapan Entri Bulanan per Petugas</h2>
                    <p class="sc-card-desc">Bulan berjalan &amp; perkara aktif</p>
                </div>
                <input
                    v-model="staffStatsSearch"
                    type="search"
                    class="sc-input sc-search"
                    placeholder="Cari nama petugas…"
                />
            </div>

            <div v-if="filteredStaffCompliance.length === 0" class="sc-empty-sm">
                Belum ada data kepatuhan petugas. Klik <strong>Cek SIPP Sekarang</strong> untuk menyegarkan data.
            </div>
            <div v-else class="sc-table-wrap">
                <table class="sc-table">
                    <thead>
                        <tr>
                            <th>Petugas</th>
                            <th>Peran</th>
                            <th>Total Perkara</th>
                            <th>Sudah Tuntas</th>
                            <th>Perlu Dilengkapi</th>
                            <th>Tingkat Kelengkapan</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="(st, rowIdx) in filteredStaffCompliance"
                            :key="st.key"
                            class="sc-p3-row"
                            :style="{ '--row-idx': Math.min(rowIdx, 7) }"
                        >
                            <td>
                                <strong>{{ st.name }}</strong>
                                <span v-if="st.tagReady" class="sc-meta-line"> · WA siap</span>
                            </td>
                            <td><span class="sc-role-pill">{{ roleLabel(st.role) }}</span></td>
                            <td class="sc-mono">{{ st.totalCases }}</td>
                            <td class="sc-mono">{{ st.cleanCases }}</td>
                            <td class="sc-mono">
                                <span v-if="st.casesWithFindings > 0" class="sc-badge is-warn-badge">
                                    {{ st.casesWithFindings }} perkara ({{ st.activeFindings }} poin)
                                </span>
                                <span v-else class="sc-badge is-success">Tuntas 100%</span>
                            </td>
                            <td>
                                <div class="sc-progress-cell">
                                    <div class="sc-progress-track">
                                        <div
                                            class="sc-progress-fill"
                                            :class="complianceBarTone(st.complianceRate)"
                                            :style="{ width: `${st.complianceRate}%` }"
                                        />
                                    </div>
                                    <span class="sc-mono">{{ st.complianceRate }}%</span>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>

        <section class="sc-card">
            <div class="sc-rule-group-head">
                <div>
                    <h2 class="sc-card-title">Tren Harian Pemeriksaan (14 Hari Terakhir)</h2>
                    <p class="sc-card-desc">Titik hijau = All-Clear</p>
                </div>
                <div v-if="trendChartBars.length" class="sc-meta-inline">
                    <span class="sc-chip"><span class="sc-dot" style="color: var(--p3-cyan)"></span>Sidang selesai</span>
                    <span class="sc-chip"><span class="sc-dot" style="color: var(--danger)"></span>Temuan</span>
                </div>
            </div>
            <div v-if="!(statsData?.dailyTrend?.length)" class="sc-empty-sm">
                Data tren harian akan terakumulasi otomatis setiap siklus sinkronisasi 10 menit.
            </div>
            <template v-else>
                <div v-if="trendChartBars.length" class="sc-trend-svg-wrap">
                    <svg viewBox="0 0 680 140" class="sc-trend-svg" role="img" aria-label="Grafik tren harian pemeriksaan 14 hari terakhir">
                        <line x1="24" x2="668" y1="110" y2="110" stroke="var(--border)" stroke-width="1" />
                        <line x1="24" x2="668" y1="58" y2="58" stroke="var(--border)" stroke-opacity="0.6" stroke-dasharray="3 3" />
                        <g v-for="(b, idx) in trendChartBars" :key="b.key" :style="{ '--bar-idx': Math.min(idx, 13) }">
                            <title>{{ b.key }} · Sidang selesai: {{ b.hearings }} · Temuan: {{ b.findings }}</title>
                            <rect
                                class="sc-chart-bar"
                                :x="b.xH"
                                :y="b.yH"
                                :width="b.barW"
                                :height="b.hH"
                                rx="2"
                                fill="var(--p3-cyan, #0284c7)"
                                fill-opacity="0.85"
                            />
                            <rect
                                class="sc-chart-bar"
                                :x="b.xF"
                                :y="b.yF"
                                :width="b.barW"
                                :height="b.fH"
                                rx="2"
                                fill="var(--danger, #dc2626)"
                                fill-opacity="0.88"
                            />
                            <circle
                                v-if="b.allClear"
                                :cx="b.centerX"
                                cy="10"
                                r="3.5"
                                fill="var(--success, #059669)"
                            />
                            <text
                                :x="b.centerX"
                                y="128"
                                text-anchor="middle"
                                font-size="11"
                                fill="var(--text-2)"
                            >{{ b.shortDate }}</text>
                        </g>
                    </svg>
                </div>
                <div class="sc-trend-table-toggle-row">
                    <button
                        type="button"
                        class="sc-btn sc-btn-sm sc-btn-ghost sc-trend-table-toggle"
                        :aria-expanded="showTrendTable"
                        @click="showTrendTable = !showTrendTable"
                    >
                        <span>{{ showTrendTable ? 'Sembunyikan rincian tabel' : `Lihat rincian tabel (${statsData.dailyTrend.length} hari)` }}</span>
                        <span aria-hidden="true">{{ showTrendTable ? '▴' : '▾' }}</span>
                    </button>
                </div>
                <Transition name="sc-p3-drawer">
                <div v-if="showTrendTable" class="sc-table-wrap">
                <table class="sc-table">
                    <thead>
                        <tr>
                            <th>Tanggal</th>
                            <th>Sidang (Selesai / Total)</th>
                            <th>Temuan Sidang</th>
                            <th>Audit EIS (Perkara / Kritis)</th>
                            <th>Status Akhir Hari</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="day in statsData.dailyTrend" :key="day.stat_date">
                            <td class="sc-mono">{{ formatIsoDay(day.stat_date) }}</td>
                            <td class="sc-mono">{{ day.active_hearing_count }} / {{ day.hearing_count }}</td>
                            <td class="sc-mono">{{ day.finding_count }} temuan ({{ day.case_with_findings }} perkara)</td>
                            <td class="sc-mono">{{ day.audit_cases }} perkara ({{ day.audit_critical }} kritis)</td>
                            <td>
                                <span v-if="day.all_clear" class="sc-badge is-success">Tuntas (All-Clear)</span>
                                <span v-else-if="day.finding_count === 0 && day.active_hearing_count === 0" class="sc-badge is-muted">
                                    Nihil sidang selesai
                                </span>
                                <span v-else class="sc-badge is-warn-badge">Ada temuan</span>
                            </td>
                        </tr>
                    </tbody>
                </table>
                </div>
                </Transition>
            </template>
        </section>
    </div>
</template>

<style scoped>
.sc-chart-bar {
    transform-box: fill-box;
    transform-origin: center bottom;
    animation: sc-chart-bar-rise 380ms cubic-bezier(0.22, 1, 0.36, 1) both;
    animation-delay: calc(var(--bar-idx, 0) * 26ms);
}

@keyframes sc-chart-bar-rise {
    from {
        transform: scaleY(0);
        opacity: 0.4;
    }
    to {
        transform: scaleY(1);
        opacity: 1;
    }
}

.sc-trend-table-toggle-row {
    display: flex;
    justify-content: flex-end;
}

.sc-trend-table-toggle {
    min-height: 0;
    height: 32px;
}

@media (prefers-reduced-motion: reduce) {
    .sc-chart-bar {
        animation: none;
    }
}
</style>
