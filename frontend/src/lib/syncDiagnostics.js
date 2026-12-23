/**
 * Helpers for grouping SJA/MIS sync errors by root cause, summarizing row mutations,
 * and estimating live table completion progress & ETA in Monitoring Sinkron.
 */

const EIS_CORE_TABLES = new Set([
    'perkara',
    'perkara_proses',
    'perkara_jadwal_sidang',
    'perkara_putusan',
    'perkara_pihak1',
    'perkara_pihak2',
    'perkara_pihak3',
    'perkara_pihak4',
    'perkara_pihak5',
    'perkara_biaya',
    'perkara_mediasi',
    'perkara_banding',
    'perkara_kasasi',
    'perkara_pk',
    'perkara_penahanan',
    'perkara_pelaksanaan_relaas',
    'perkara_minutasi',
    'perkara_ikrar_talak',
    'perkara_saksi',
    'perkara_putusan_pemberitahuan_putusan',
    'dirput_antrian',
    'dirput_dokumen',
    'pihak'
]);

const UPSTREAM_SCHEMA_DRIFT_RE = /(?:Field count not equal|Definition mismatch|column count doesn't match|Column NAME mismatch|(?:primary|unique) key mismatch|Unknown column)/i;
const GATEWAY_ERR_RE = /(?:acting as a gateway|HTTP Error|Error\s+No\.\s*10\b|Could not connect to the tunneling URL|502|503|504)/i;

export function isEisCoreTable(tableName) {
    return EIS_CORE_TABLES.has(String(tableName || '').trim().toLowerCase());
}

export function isUpstreamSchemaDriftError(msg) {
    const text = String(msg || '');
    return UPSTREAM_SCHEMA_DRIFT_RE.test(text) && !GATEWAY_ERR_RE.test(text);
}

const DIAGNOSTIC_RULES = [
    {
        key: 'vendor_sql',
        title: 'Bug SQL Bawaan Vendor',
        tone: 'warn',
        advice: 'Query status pada before/after XML memakai nama DB angka tanpa kutip; sinkron tabel data tetap berjalan normal.',
        test: msg => /error in your SQL syntax[\s\S]*\b\d+\.sinkronisasi\b/i.test(msg)
    },
    {
        key: 'network_tunnel',
        title: 'Gangguan Tunnel HTTP / Koneksi / Timeout',
        tone: 'danger',
        advice: 'Periksa koneksi internet kantor, VPN/tunnel server tujuan, atau status layanan web tujuan menggunakan tombol Tes Koneksi. Tabel yang gagal bisa diulang terpisah via tombol Ulangi Tabel Gagal.',
        test: msg => /(?:Error\s+No\.\s*10\b|Could not connect to the tunneling URL|HTTP Error|Error in tunneling|Can't connect|Lost connection|502|503|504|gateway|BELUM TERKONFIRMASI|timeout|membeku)/i.test(msg)
    },
    {
        key: 'upstream_schema_drift',
        title: 'Beda Skema di Server Tujuan',
        tone: 'warn',
        advice: 'Perbedaan struktur kolom di database server tujuan (bukan kendala lokal); perlu penyesuaian admin TI tujuan atau paket SJA resmi terbaru dan tidak perlu di-retry.',
        test: msg => UPSTREAM_SCHEMA_DRIFT_RE.test(msg)
    },
    {
        key: 'schema_mismatch',
        title: 'Gagal Membaca Struktur Kolom / Key Tabel',
        tone: 'danger',
        advice: 'Periksa kesesuaian versi SIPP & skema tabel di server tujuan (tipe kolom, jumlah kolom, atau primary/unique key).',
        test: msg => /Could not get (?:FIELD|key) information/i.test(msg)
    },
    {
        key: 'data_length',
        title: 'Data Terlalu Panjang / Terpotong',
        tone: 'danger',
        advice: 'Panjang karakter data lokal melebihi kapasitas kolom server tujuan; cek kolom yang disebut di log.',
        test: msg => /(?:Data too long for|Data truncated for|Error\s+No\.\s*1406)/i.test(msg)
    },
    {
        key: 'mis_guardrail',
        title: 'Pengaman / Kredensial Reset MIS',
        tone: 'warn',
        advice: 'Aktifkan opsi izinkan reset paksa (jika selisih > 50 atau lokal = 0) dan pastikan akun Administrator SIPP valid.',
        test: msg => /(?:guardrail reset|reset dinonaktifkan|memerlukan HTTPS|Access denied|bukan Administrator)/i.test(msg)
    }
];

function formatEtaIndonesian(seconds) {
    if (!Number.isFinite(seconds) || seconds < 1) return '';
    const rounded = Math.round(seconds);
    if (rounded < 60) return `~${rounded} dtk lagi`;
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    return secs > 0 ? `~${mins} mnt ${secs} dtk lagi` : `~${mins} mnt lagi`;
}

export function classifyStageDiagnostics(entries = []) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const buckets = new Map();
    for (const entry of entries) {
        if (!entry || (!entry.failed && entry.kind !== 'error')) continue;
        const msg = String(entry.error || entry.detail || entry.message || '');
        const rule = DIAGNOSTIC_RULES.find(r => r.test(msg)) || {
            key: 'other',
            title: 'Kendala Teknis Lainnya',
            tone: 'danger',
            advice: 'Periksa detail log baris untuk mengetahui penyebab spesifik pada tabel terkait.'
        };
        let bucket = buckets.get(rule.key);
        if (!bucket) {
            bucket = {
                key: rule.key,
                title: rule.title,
                tone: rule.tone,
                advice: rule.advice,
                count: 0,
                tables: [],
                matchIds: []
            };
            buckets.set(rule.key, bucket);
        }
        bucket.count++;
        if (entry.table && !bucket.tables.includes(entry.table)) bucket.tables.push(entry.table);
        if (entry.id) bucket.matchIds.push(entry.id);
    }
    return Array.from(buckets.values());
}

export function summarizeStageMutations(stage) {
    if (!stage || !Array.isArray(stage.tables) || stage.tables.length === 0) {
        return { inserted: 0, updated: 0, deleted: 0, changedTables: 0, resetCount: 0, hasChanges: false };
    }
    if (stage.key === 'mis') {
        let inserted = 0;
        let resetCount = 0;
        let changedTables = 0;
        for (const row of stage.tables) {
            if (!row) continue;
            if (row.reset) resetCount++;
            if (row.before != null && row.after != null && row.after !== row.before) {
                changedTables++;
                if (row.after > row.before) inserted += row.after - row.before;
            } else if (row.reset) {
                changedTables++;
            }
        }
        return {
            inserted,
            updated: 0,
            deleted: 0,
            changedTables,
            resetCount,
            hasChanges: inserted > 0 || changedTables > 0 || resetCount > 0
        };
    }
    let inserted = 0;
    let updated = 0;
    let deleted = 0;
    let changedTables = 0;
    for (const row of stage.tables) {
        if (!row) continue;
        const ins = row.inserted || 0;
        const upd = row.updated || 0;
        const del = row.deleted || 0;
        inserted += ins;
        updated += upd;
        deleted += del;
        if (ins + upd + del > 0) changedTables++;
    }
    return {
        inserted,
        updated,
        deleted,
        changedTables,
        resetCount: 0,
        hasChanges: inserted + updated + deleted > 0
    };
}

export function computeStageProgress(stage, recordedTables = 0, avgDurationSec = null, nowMs = Date.now()) {
    const expected = Number.isSafeInteger(stage?.expectedTables) && stage.expectedTables > 0
        ? stage.expectedTables
        : null;
    const count = Math.max(0, Number(recordedTables) || 0);
    const percent = expected
        ? (stage?.finishedAt ? 100 : Math.min(99, Math.round((count / expected) * 100)))
        : null;
    let etaText = '';
    const startedMs = stage?.startedAt ? Date.parse(stage.startedAt) : NaN;
    if (!stage?.finishedAt && Number.isFinite(startedMs)) {
        const elapsedSec = Math.max(0, (nowMs - startedMs) / 1000);
        if (expected && count >= 5 && elapsedSec >= 3 && count < expected) {
            const remainingSec = (elapsedSec / count) * (expected - count);
            etaText = formatEtaIndonesian(remainingSec);
        } else if (Number.isFinite(avgDurationSec) && avgDurationSec > elapsedSec + 3) {
            etaText = formatEtaIndonesian(avgDurationSec - elapsedSec);
        }
    }
    return { expected, count, percent, etaText };
}
