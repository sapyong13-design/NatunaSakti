<script setup>
import { computed, ref } from 'vue'
import AnimatedNumber from './AnimatedNumber.vue'
import SiCepuStaffAvatar from './SiCepuStaffAvatar.vue'
import { resolveOfficialFullName } from '../../lib/judgePhotos'
import { formatIsoDay, formatPersonName, roleLabel, splitPersonNameAndTitles } from '../../lib/sicepuFormat'

const props = defineProps({
    statsData: { type: Object, default: null },
    fallbackStaffCompliance: { type: Array, default: () => [] }
})

const emit = defineEmits(['inspect-staff'])

const staffStatsSearch = ref('')
const showTrendTable = ref(false)
const hoveredTrendIdx = ref(-1)

function selectTrendBar(idx) {
    hoveredTrendIdx.value = idx
}

function toggleTrendBar(idx) {
    hoveredTrendIdx.value = hoveredTrendIdx.value === idx ? -1 : idx
}

function clearTrendBar() {
    hoveredTrendIdx.value = -1
}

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
        const colX = leftPad + idx * step
        const xBase = colX + (step - (barW * 2 + 3)) / 2
        const hearings = Number(d.active_hearing_count || 0)
        const findings = Number(d.finding_count || 0)
        const hH = Math.round((hearings / maxVal) * (chartH - 12))
        const fH = Math.round((findings / maxVal) * (chartH - 12))
        const centerX = xBase + barW + 1.5
        return {
            key: d.stat_date,
            shortDate: String(d.stat_date || '').slice(5),
            allClear: Boolean(d.all_clear),
            hearings,
            findings,
            colX,
            step,
            leftPct: Math.min(84, Math.max(16, Math.round((centerX / chartW) * 1000) / 10)),
            xH: xBase,
            yH: chartH - hH,
            hH,
            xF: xBase + barW + 3,
            yF: chartH - fH,
            fH,
            barW,
            centerX,
            chartH
        }
    })
})

const activeTrendBar = computed(() =>
    hoveredTrendIdx.value >= 0 ? trendChartBars.value[hoveredTrendIdx.value] || null : null
)
</script>

<template>
    <div class="sc-panel">
        <div class="sc-telemetry-strip sc-stats-telemetry" aria-label="Ringkasan statistik notifikasi & kelengkapan">
            <div class="sc-telemetry-item">
                <span class="sc-telemetry-label">Alarm Terkirim (Bulan Ini)</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="statsData?.deliverySummary?.sentAlarms ?? 0" /></strong>
                <span class="sc-telemetry-sub">{{ statsData?.deliverySummary?.failedCount ?? 0 }} gagal kirim</span>
            </div>
            <div class="sc-telemetry-item is-tone-success">
                <span class="sc-telemetry-label">Notifikasi All-Clear</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="statsData?.deliverySummary?.allClearCount ?? 0" /></strong>
                <span class="sc-telemetry-sub">Hari tuntas setelah alarm</span>
            </div>
            <div class="sc-telemetry-item">
                <span class="sc-telemetry-label">Balasan Bot !cepu</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="statsData?.deliverySummary?.commandReplies ?? 0" /></strong>
                <span class="sc-telemetry-sub">Permintaan interaktif dari grup</span>
            </div>
            <div class="sc-telemetry-item is-tone-success">
                <span class="sc-telemetry-label">Rata-Rata Kelengkapan</span>
                <strong class="sc-telemetry-val"><AnimatedNumber :value="avgComplianceRate" suffix="%" /></strong>
                <span class="sc-telemetry-sub">{{ filteredStaffCompliance.length }} petugas aktif</span>
            </div>
        </div>

        <section class="sc-card">
            <div class="sc-rule-group-head">
                <div>
                    <h2 class="sc-card-title">Rekap Kelengkapan Entri Bulanan per Petugas</h2>
                    <p class="sc-card-desc">Bulan berjalan &amp; perkara aktif</p>
                </div>
                <div class="sc-search-wrap">
                    <input
                        v-model="staffStatsSearch"
                        type="search"
                        class="sc-input sc-search"
                        placeholder="Cari nama petugas…"
                        @keydown.escape="staffStatsSearch = ''"
                    />
                    <button
                        v-if="staffStatsSearch"
                        type="button"
                        class="sc-search-clear"
                        aria-label="Hapus pencarian petugas"
                        title="Hapus pencarian"
                        @click="staffStatsSearch = ''"
                    >×</button>
                </div>
            </div>

            <div v-if="filteredStaffCompliance.length === 0" class="sc-empty-sm">
                Belum ada data kepatuhan petugas. Klik <strong>Cek SIPP Sekarang</strong> untuk menyegarkan data.
            </div>
            <div v-else class="sc-table-wrap">
                <table class="sc-table sc-stats-table">
                    <thead>
                        <tr>
                            <th>Petugas</th>
                            <th>Peran</th>
                            <th class="sc-num-col">Total Perkara</th>
                            <th class="sc-num-col">Sudah Tuntas</th>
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
                            <td data-label="Petugas">
                                <span class="sc-staff-with-avatar">
                                    <SiCepuStaffAvatar :name="st.name" :role="st.role" size="md" />
                                    <span class="sc-staff-full">
                                        <strong class="sc-staff-main">{{ splitPersonNameAndTitles(resolveOfficialFullName(st.name, st.role)).main }}</strong><span v-if="splitPersonNameAndTitles(resolveOfficialFullName(st.name, st.role)).titles" class="sc-staff-titles">, {{ splitPersonNameAndTitles(resolveOfficialFullName(st.name, st.role)).titles }}</span>
                                    </span>
                                </span>
                            </td>
                            <td data-label="Peran"><span class="sc-role-pill">{{ roleLabel(st.role) }}</span></td>
                            <td data-label="Total Perkara" class="sc-mono sc-num-col">{{ st.totalCases }}</td>
                            <td data-label="Sudah Tuntas" class="sc-mono sc-num-col">{{ st.cleanCases }}</td>
                            <td data-label="Perlu Dilengkapi" class="sc-mono">
                                <button
                                    v-if="st.casesWithFindings > 0"
                                    type="button"
                                    class="sc-badge is-warn-badge is-clickable-badge"
                                    :title="`Lihat rincian temuan ${formatPersonName(st.name)} di tab Audit`"
                                    @click="emit('inspect-staff', st.name)"
                                >
                                    {{ st.casesWithFindings }} perkara ({{ st.activeFindings }} poin) →
                                </button>
                                <span v-else class="sc-badge is-success">Tuntas 100%</span>
                            </td>
                            <td data-label="Tingkat Kelengkapan">
                                <div class="sc-progress-cell">
                                    <div class="sc-progress-track">
                                        <div
                                            class="sc-progress-fill ns-telemetry-fill"
                                            :class="complianceBarTone(st.complianceRate)"
                                            :style="{ width: `${st.complianceRate}%` }"
                                        />
                                    </div>
                                    <span class="sc-mono">{{ st.complianceRate }}<span class="sc-unit-soft">%</span></span>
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
                <div v-if="trendChartBars.length" class="sc-trend-svg-wrap" @mouseleave="clearTrendBar">
                    <Transition name="sc-trend-tip">
                        <div
                            v-if="activeTrendBar"
                            class="sc-trend-popover"
                            :style="{ left: `${activeTrendBar.leftPct}%` }"
                            role="status"
                            aria-live="polite"
                        >
                            <div class="sc-trend-pop-date">{{ formatIsoDay(activeTrendBar.key) }}</div>
                            <div class="sc-trend-pop-metrics">
                                <span class="is-hearings">Sidang: <strong>{{ activeTrendBar.hearings }}</strong></span>
                                <span class="is-findings">Temuan: <strong>{{ activeTrendBar.findings }}</strong></span>
                            </div>
                            <div v-if="activeTrendBar.allClear" class="sc-trend-pop-clear">All-Clear ✓</div>
                        </div>
                    </Transition>
                    <svg viewBox="0 0 680 140" class="sc-trend-svg" role="img" aria-label="Grafik tren harian pemeriksaan 14 hari terakhir">
                        <line x1="24" x2="668" y1="110" y2="110" stroke="var(--border)" stroke-width="1" />
                        <line x1="24" x2="668" y1="58" y2="58" stroke="var(--border)" stroke-opacity="0.6" stroke-dasharray="3 3" />
                        <g
                            v-for="(b, idx) in trendChartBars"
                            :key="b.key"
                            class="sc-trend-col-group"
                            :class="{ 'is-active': hoveredTrendIdx === idx }"
                            :style="{ '--bar-idx': Math.min(idx, 13) }"
                            tabindex="0"
                            role="button"
                            :aria-label="`${formatIsoDay(b.key)}: ${b.hearings} sidang selesai, ${b.findings} temuan`"
                            @mouseenter="selectTrendBar(idx)"
                            @focus="selectTrendBar(idx)"
                            @click="toggleTrendBar(idx)"
                            @keydown.enter.prevent="toggleTrendBar(idx)"
                            @keydown.space.prevent="toggleTrendBar(idx)"
                            @keydown.escape="clearTrendBar"
                        >
                            <title>{{ formatIsoDay(b.key) }} · Sidang selesai: {{ b.hearings }} · Temuan: {{ b.findings }}</title>
                            <rect
                                v-if="hoveredTrendIdx === idx"
                                class="sc-trend-focus-col"
                                :x="b.colX + 1"
                                y="4"
                                :width="Math.max(12, b.step - 2)"
                                height="128"
                                rx="6"
                            />
                            <rect
                                class="sc-chart-bar"
                                :x="b.xH"
                                :y="b.yH"
                                :width="b.barW"
                                :height="b.hH"
                                rx="2"
                                fill="var(--p3-cyan, #0284c7)"
                                :fill-opacity="hoveredTrendIdx === idx ? '1' : '0.85'"
                            />
                            <rect
                                class="sc-chart-bar is-finding-bar"
                                :x="b.xF"
                                :y="b.yF"
                                :width="b.barW"
                                :height="b.fH"
                                rx="2"
                                fill="var(--danger, #dc2626)"
                                :fill-opacity="hoveredTrendIdx === idx ? '1' : '0.88'"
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
                                :font-weight="hoveredTrendIdx === idx ? '700' : '500'"
                                :fill="hoveredTrendIdx === idx ? 'var(--p3-text-accent, var(--accent))' : 'var(--text-2)'"
                            >{{ b.shortDate }}</text>
                            <rect
                                class="sc-trend-hit"
                                :x="b.colX"
                                y="0"
                                :width="b.step"
                                height="136"
                                fill="transparent"
                            />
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
                <table class="sc-table sc-stats-table">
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
                            <td data-label="Tanggal" class="sc-mono">{{ formatIsoDay(day.stat_date) }}</td>
                            <td data-label="Sidang (Selesai / Total)" class="sc-mono">{{ day.active_hearing_count }} / {{ day.hearing_count }}</td>
                            <td data-label="Temuan Sidang" class="sc-mono">{{ day.finding_count }} temuan ({{ day.case_with_findings }} perkara)</td>
                            <td data-label="Audit EIS" class="sc-mono">{{ day.audit_cases }} perkara ({{ day.audit_critical }} kritis)</td>
                            <td data-label="Status Akhir Hari">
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

.sc-trend-svg-wrap {
    position: relative;
}

.sc-trend-col-group {
    cursor: pointer;
    outline: none;
}

.sc-trend-col-group:focus-visible .sc-trend-focus-col {
    stroke: var(--p3-cyan, var(--accent));
    stroke-width: 1.5;
}

.sc-trend-focus-col {
    fill: var(--p3-cobalt-soft, rgba(56, 189, 248, 0.12));
    transition: opacity 120ms ease;
}

.sc-trend-popover {
    position: absolute;
    top: 6px;
    transform: translateX(-50%);
    z-index: 6;
    min-width: 152px;
    padding: 8px 11px;
    border-radius: 9px;
    border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border));
    background: var(--bg-2, #0e192d);
    box-shadow: 0 10px 24px -8px rgba(2, 12, 32, 0.35);
    pointer-events: none;
    font-size: 0.76rem;
    line-height: 1.35;
}

.sc-trend-pop-date {
    font-weight: 700;
    color: var(--text);
    margin-bottom: 3px;
}

.sc-trend-pop-metrics {
    display: flex;
    gap: 10px;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
}

.sc-trend-pop-metrics .is-hearings strong {
    color: var(--p3-text-accent, var(--accent));
}

.sc-trend-pop-metrics .is-findings strong {
    color: var(--danger, #dc2626);
}

.sc-trend-pop-clear {
    margin-top: 3px;
    font-size: 0.7rem;
    font-weight: 700;
    color: var(--success, #10b981);
}

.sc-trend-tip-enter-active,
.sc-trend-tip-leave-active {
    transition: opacity 130ms ease, transform 130ms ease;
}

.sc-trend-tip-enter-from,
.sc-trend-tip-leave-to {
    opacity: 0;
    transform: translateX(-50%) translateY(4px);
}

@media (prefers-reduced-motion: reduce) {
    .sc-chart-bar {
        animation: none;
    }
}
</style>
