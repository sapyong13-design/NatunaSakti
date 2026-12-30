const { watch } = require('node:fs');
const { readdir, readFile, stat } = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const { scanSjaPackagesReadOnly, pingSyncTargetsReadOnly } = require('../../deploy/sync-nightly/preflight.cjs');

const reportId = /^\d{4}-\d{2}-\d{2}T\d\d-\d\d-\d\d-\d{3}Z$/;
const statuses = new Set(['pending', 'running', 'ok', 'partial', 'failed', 'skipped', 'cancelled']);
const parts = new Set(['before', 'delegasi', 'job', 'after']);
const outcomes = new Set(['accepted', 'rejected', 'uncertain', 'skipped', 'failed']);
const stageKeys = ['ma', 'pt', 'web', 'mis'];
const validManualStages = new Set(['all', ...stageKeys]);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ? value : null;
const status = value => statuses.has(value) ? value : null;
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const validTable = row => typeof row.table === 'string' && /^[\w]{1,128}$/.test(row.table);

const cleanMsg = value => typeof value === 'string'
    ? value.replace(/https?:\/\/\S+/gi, '[URL]')
        .replace(/\b(?:password|passwd|pwd|token|secret)\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s&,;]+)/gi, '[KREDENSIAL]')
        .replace(/\s+/g, ' ').trim().slice(0, 300)
    : '';

function safeErrors(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 50).map(item => ({
        table: item && typeof item.table === 'string' && /^[\w]{1,128}$/.test(item.table) ? item.table : null,
        part: item && parts.has(item.part) ? item.part : null,
        message: cleanMsg(item?.message)
    })).filter(item => item.message);
}

function safeReport(report) {
    const stages = stageKeys.map(key => {
        const stage = report.stages?.find(stage => stage.key === key);
        const summary = { key, status: status(stage?.status), startedAt: timestamp(stage?.startedAt), finishedAt: timestamp(stage?.finishedAt) };
        const normalizedStage = {
            ...summary,
            expectedTables: number(stage?.expectedTables),
            lastOutputAt: timestamp(stage?.lastOutputAt),
            steps: (stage?.steps ?? []).filter(step => parts.has(step.part)).map(step => ({
                part: step.part, status: status(step.status), startedAt: timestamp(step.startedAt), finishedAt: timestamp(step.finishedAt)
            })),
            warning: stage?.warning === 'sja' ? 'sja' : null,
            errors: safeErrors(stage?.errors),
            events: key === 'mis' ? (stage?.events ?? []).filter(row => validTable(row) && (row.state === 'running' || outcomes.has(row.state)))
                .map(row => ({
                    table: row.table, state: row.state, local: number(row.local), before: number(row.before),
                    ...(row.detail ? { detail: cleanMsg(row.detail) } : {})
                })) : [],
            tables: (stage?.tables ?? []).filter(validTable).map(row => key === 'mis' ? {
                table: row.table, local: number(row.local), before: number(row.before), after: number(row.after), comparable: row.comparable === true,
                outcome: outcomes.has(row.outcome) ? row.outcome : null, reset: outcomes.has(row.reset) ? row.reset : null,
                ...(row.detail ? { detail: cleanMsg(row.detail) } : {})
            } : {
                table: row.table, part: parts.has(row.part) ? row.part : null,
                source: number(row.source), target: number(row.target), inserted: number(row.inserted), updated: number(row.updated), deleted: number(row.deleted),
                ...(row.error ? { error: cleanMsg(row.error) } : {})
            })
        };
        const vendorWarningOnly = normalizedStage.status === 'partial' && isStageDataSynced(normalizedStage);
        return vendorWarningOnly ? { ...normalizedStage, vendorWarningOnly: true } : normalizedStage;
    });
    const trigger = report.trigger === 'manual' || report.trigger === 'cron' ? report.trigger : null;
    const mode = report.mode === 'eis_core' ? 'eis_core' : 'full';
    return { trigger, mode, startedAt: timestamp(report.startedAt), finishedAt: timestamp(report.finishedAt), stages };
}

function summarizeRun(id, report) {
    const stages = stageKeys.map(key => {
        const stage = report.stages?.find(item => item.key === key);
        return { key, status: status(stage?.status), finishedAt: timestamp(stage?.finishedAt) };
    });
    const anyFailed = stages.some(stage => stage.status === 'failed');
    const anyCancelled = stages.some(stage => stage.status === 'cancelled');
    const anyPartial = stages.some(stage => stage.status === 'partial');
    const trigger = report.trigger === 'manual' || report.trigger === 'cron' ? report.trigger : null;
    const mode = report.mode === 'eis_core' ? 'eis_core' : 'full';
    return {
        id,
        trigger,
        mode,
        startedAt: timestamp(report.startedAt),
        finishedAt: timestamp(report.finishedAt),
        overallStatus: !report.finishedAt ? 'running' : anyFailed ? 'failed' : anyCancelled ? 'cancelled' : anyPartial ? 'partial' : 'ok',
        stages
    };
}

function parseSchedule(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const times = raw.split(',').map(part => part.trim()).filter(part => /^\d{2}:\d{2}$/.test(part));
    if (!times.length) return null;
    return { enabled: true, times, timeZone: 'Asia/Jakarta', resetMode: 'no-reset' };
}

function isStageDataSynced(stage) {
    if (!stage) return false;
    if (stage.status === 'ok') return true;
    if (stage.key === 'mis' || stage.status !== 'partial') return false;
    const executedDataSteps = (stage.steps ?? []).filter(s => (s.part === 'job' || s.part === 'delegasi') && s.status !== 'skipped');
    if (!executedDataSteps.length) return false;
    const tables = (stage.tables ?? []).filter(Boolean);
    const dataStepsOk = executedDataSteps.every(s => s.status === 'ok');
    const errTables = tables.filter(t => t.error);
    if (dataStepsOk && errTables.length === 0) return true;
    const okTables = tables.filter(t => !t.error);
    const upstreamSchemaDriftRe = /(?:Field count not equal|Definition mismatch|column count doesn't match|Column NAME mismatch|(?:primary|unique) key mismatch|Unknown column)/i;
    const onlySchemaDrift = errTables.length > 0 && errTables.every(t => upstreamSchemaDriftRe.test(String(t.error || '')));
    return okTables.length > 0 && onlySchemaDrift && (okTables.length / (okTables.length + errTables.length)) >= 0.9;
}

function extractStageFailures(stage) {
    if (!stage) return [];
    const seen = new Set();
    const out = [];
    for (const row of stage.tables ?? []) {
        if (!row || !validTable(row)) continue;
        const isMisErr = stage.key === 'mis' && ['rejected', 'failed', 'uncertain'].includes(row.outcome);
        if (row.error || isMisErr) {
            if (!seen.has(row.table)) {
                seen.add(row.table);
                out.push(row.table);
            }
        }
    }
    for (const err of stage.errors ?? []) {
        if (!err?.table && err?.part) {
            const label = `step:${err.part}`;
            if (!seen.has(label)) {
                seen.add(label);
                out.push(label);
            }
        }
    }
    return out;
}

const wibDateTimeFmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
});

function formatWibCsv(iso) {
    if (!iso) return '';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    return `${wibDateTimeFmt.format(new Date(ms))} WIB`;
}

function csvCell(value) {
    let str = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
    if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
}

module.exports = function createSyncMonitorRouter(directory, manual, {
    allowedOrigins,
    schedule,
    verifyAdminPin = null,
    getAdminPinStatus = null,
    onMisResetComplete = null,
    onRunComplete = null,
    fetchMisStatus = null,
    jobsDir = process.env.SIPP_SYNC_WINDOWS_JOBS || null,
    misDir = process.env.SIPP_SYNC_WINDOWS_MIS || null
} = {}) {
    const router = express.Router();
    const manualOrigins = allowedOrigins instanceof Set ? allowedOrigins : new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
    const scheduleConfig = schedule ?? parseSchedule(process.env.SIPP_SYNC_SCHEDULE);
    const filename = id => path.join(directory, `${id}.json`);
    const readReport = async id => JSON.parse(await readFile(filename(id), 'utf8'));
    async function computeStageDiffs(currentId, currentReport) {
        const empty = {};
        if (!directory || !currentReport?.finishedAt) return empty;
        let entries;
        try {
            entries = await readdir(directory, { withFileTypes: true });
        } catch {
            return empty;
        }
        const olderIds = entries
            .filter(e => e.isFile() && e.name.endsWith('.json') && reportId.test(e.name.slice(0, -5)))
            .map(e => e.name.slice(0, -5))
            .filter(otherId => otherId < currentId)
            .sort()
            .reverse()
            .slice(0, 10);
        if (!olderIds.length) return empty;
        const olderReports = [];
        for (const oid of olderIds) {
            try {
                const raw = await readReport(oid);
                if (raw?.finishedAt) olderReports.push({ id: oid, report: raw });
            } catch {
                // Skip unreadable older files.
            }
        }
        for (const stage of currentReport.stages ?? []) {
            if (!stage?.key || !['ok', 'partial', 'failed'].includes(stage.status)) continue;
            const prevMatch = olderReports.find(item => {
                const ps = item.report?.stages?.find(s => s.key === stage.key);
                return ps && ['ok', 'partial', 'failed'].includes(ps.status);
            });
            if (!prevMatch) continue;
            const prevStage = prevMatch.report.stages.find(s => s.key === stage.key);
            const curFail = extractStageFailures(stage);
            const prevFail = extractStageFailures(prevStage);
            const prevSet = new Set(prevFail);
            const curSet = new Set(curFail);
            empty[stage.key] = {
                previousRunId: prevMatch.id,
                newFailures: curFail.filter(x => !prevSet.has(x)),
                persistentFailures: curFail.filter(x => prevSet.has(x)),
                resolvedFailures: prevFail.filter(x => !curSet.has(x))
            };
        }
        return empty;
    }
    const load = async id => {
        const raw = await readReport(id);
        const safe = safeReport(raw);
        const diffs = await computeStageDiffs(id, safe);
        return {
            id,
            ...safe,
            stages: safe.stages.map(st => diffs[st.key] ? { ...st, diff: diffs[st.key] } : st)
        };
    };
    const completedSummaries = new Map();
    const manualStatus = async () => manual ? await manual.status() : { enabled: false, activeId: null, blocked: false };
    const getMisResetInfo = async () => {
        const base = manual && typeof manual.resetInfo === 'function'
            ? await manual.resetInfo()
            : { enabled: Boolean((await manualStatus()).enabled), resetCapable: false, needsMisCreds: false };
        return {
            ...base,
            pinConfigured: typeof getAdminPinStatus === 'function' ? Boolean(getAdminPinStatus()?.configured) : false
        };
    };
    async function buildList() {
        const lastSuccess = {};
        if (!directory) return { configured: false, schedule: scheduleConfig, lastRun: null, lastSuccess, runs: [] };
        try {
            const dir = await readdir(directory, { withFileTypes: true });
            const ids = dir.filter(entry => entry.isFile() && entry.name.endsWith('.json') && reportId.test(entry.name.slice(0, -5)))
                .map(entry => entry.name.slice(0, -5)).sort().reverse().slice(0, 30);
            const runs = ids.map(id => ({ id, startedAt: id.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z') }));
            const retained = new Set(ids);
            for (const id of completedSummaries.keys()) if (!retained.has(id)) completedSummaries.delete(id);
            let lastRun = null;
            for (const id of ids) {
                let summary = completedSummaries.get(id);
                if (!summary) {
                    try {
                        summary = summarizeRun(id, await readReport(id));
                    } catch (error) {
                        if (error.code === 'ENOENT' || error instanceof SyntaxError) continue;
                        throw error;
                    }
                    if (summary.finishedAt) completedSummaries.set(id, summary);
                }
                lastRun ??= summary;
                for (const stage of summary.stages) {
                    if (stage.status !== 'ok' || !stage.finishedAt) continue;
                    if (!lastSuccess[stage.key] || stage.finishedAt > lastSuccess[stage.key]) lastSuccess[stage.key] = stage.finishedAt;
                }
            }
            return { configured: true, schedule: scheduleConfig, lastRun, lastSuccess, runs };
        } catch (error) {
            if (error.code === 'ENOENT') return { configured: true, schedule: scheduleConfig, lastRun: null, lastSuccess, runs: [] };
            throw error;
        }
    }
    const statsCache = new Map();
    async function buildStats(days = 14) {
        const empty = () => Object.fromEntries(stageKeys.map(k => [k, { total: 0, ok: 0, partial: 0, failed: 0, cancelled: 0, dataOk: 0, successRate: null, dataSuccessRate: null, avgDurationSec: null }]));
        if (!directory) return { days, totalRuns: 0, lastDataSuccess: {}, lastDataPartial: {}, stages: empty() };
        let entries;
        try {
            entries = await readdir(directory, { withFileTypes: true });
        } catch (error) {
            if (error.code === 'ENOENT') return { days, totalRuns: 0, lastDataSuccess: {}, lastDataPartial: {}, stages: empty() };
            throw error;
        }
        const cutoffMs = Date.now() - days * 86400000;
        const ids = entries
            .filter(entry => entry.isFile() && entry.name.endsWith('.json') && reportId.test(entry.name.slice(0, -5)))
            .map(entry => entry.name.slice(0, -5))
            .sort()
            .reverse()
            .slice(0, 120);
        let newestSig = 'empty';
        if (ids.length > 0) {
            try {
                const st = await stat(filename(ids[0]));
                newestSig = `${ids.length}:${ids[0]}:${Math.round(st.mtimeMs)}:${st.size}`;
            } catch {
                newestSig = `${ids.length}:${ids[0]}`;
            }
        }
        const cacheKey = `${days}:${newestSig}`;
        const cached = statsCache.get(days);
        if (cached && cached.key === cacheKey && (Date.now() - cached.computedAt) < 5 * 60 * 1000) {
            return cached.value;
        }
        const acc = Object.fromEntries(stageKeys.map(k => [k, { total: 0, ok: 0, partial: 0, failed: 0, cancelled: 0, dataOk: 0, durSumMs: 0, durCount: 0 }]));
        const lastDataSuccess = {};
        const lastDataPartial = {};
        let totalRuns = 0;
        for (const id of ids) {
            try {
                const raw = await readReport(id);
                if (!raw?.finishedAt) continue;
                for (const key of stageKeys) {
                    const st = raw.stages?.find(s => s.key === key);
                    if (st?.finishedAt && isStageDataSynced(st)) {
                        if (!lastDataSuccess[key] || st.finishedAt > lastDataSuccess[key]) {
                            lastDataSuccess[key] = st.finishedAt;
                            lastDataPartial[key] = st.status === 'partial';
                        }
                    }
                }
                const finishedMs = Date.parse(raw.finishedAt);
                if (!Number.isFinite(finishedMs) || finishedMs < cutoffMs) continue;
                totalRuns++;
                for (const key of stageKeys) {
                    const st = raw.stages?.find(s => s.key === key);
                    const sStatus = status(st?.status);
                    if (!sStatus || sStatus === 'skipped' || sStatus === 'pending' || sStatus === 'running') continue;
                    const row = acc[key];
                    row.total++;
                    if (sStatus === 'ok') row.ok++;
                    else if (sStatus === 'partial') row.partial++;
                    else if (sStatus === 'failed') row.failed++;
                    else if (sStatus === 'cancelled') row.cancelled++;
                    if (isStageDataSynced(st)) row.dataOk++;
                    if (st.startedAt && st.finishedAt) {
                        const ms = Date.parse(st.finishedAt) - Date.parse(st.startedAt);
                        if (Number.isFinite(ms) && ms >= 0) {
                            row.durSumMs += ms;
                            row.durCount++;
                        }
                    }
                }
            } catch {
                // Skip unreadable/partial files in stats aggregation.
            }
        }
        const stages = Object.fromEntries(stageKeys.map(k => {
            const r = acc[k];
            return [k, {
                total: r.total,
                ok: r.ok,
                partial: r.partial,
                failed: r.failed,
                cancelled: r.cancelled,
                dataOk: r.dataOk,
                successRate: r.total > 0 ? Math.round((r.ok / r.total) * 100) : null,
                dataSuccessRate: r.total > 0 ? Math.round((r.dataOk / r.total) * 100) : null,
                avgDurationSec: r.durCount > 0 ? Math.round(r.durSumMs / r.durCount / 1000) : null
            }];
        }));
        const value = { days, totalRuns, lastDataSuccess, lastDataPartial, stages };
        statsCache.set(days, { key: cacheKey, computedAt: Date.now(), value });
        return value;
    }
    const notifiedCompletions = new Set();
    const MAX_NOTIFIED_COMPLETIONS = 200;
    let completionWatchInitialized = false;
    function rememberNotified(id) {
        if (!id) return;
        notifiedCompletions.add(id);
        while (notifiedCompletions.size > MAX_NOTIFIED_COMPLETIONS) {
            const oldest = notifiedCompletions.values().next().value;
            if (!oldest) break;
            notifiedCompletions.delete(oldest);
        }
    }
    async function notifyRunCompletion(id, safe, { isReset = false } = {}) {
        if (!id || notifiedCompletions.has(id)) return;
        rememberNotified(id);
        if (isReset && typeof onMisResetComplete === 'function') {
            try { await onMisResetComplete(id, safe); } catch {}
        }
        if (typeof onRunComplete === 'function') {
            try { await onRunComplete(id, safe, { isReset }); } catch {}
        }
    }
    if (directory && (typeof onRunComplete === 'function' || typeof onMisResetComplete === 'function')) {
        void readdir(directory, { withFileTypes: true }).then(async entries => {
            const existingIds = entries
                .filter(e => e.isFile() && e.name.endsWith('.json') && reportId.test(e.name.slice(0, -5)))
                .map(e => e.name.slice(0, -5));
            for (const eid of existingIds.sort().slice(-MAX_NOTIFIED_COMPLETIONS)) {
                try {
                    const raw = await readReport(eid);
                    if (raw?.finishedAt) rememberNotified(eid);
                } catch {}
            }
            completionWatchInitialized = true;
        }).catch(() => { completionWatchInitialized = true; });
        try {
            let scanTimer = null;
            const completionWatcher = watch(directory, () => {
                if (scanTimer || !completionWatchInitialized) return;
                scanTimer = setTimeout(async () => {
                    scanTimer = null;
                    try {
                        const entries = await readdir(directory, { withFileTypes: true });
                        const latestIds = entries
                            .filter(e => e.isFile() && e.name.endsWith('.json') && reportId.test(e.name.slice(0, -5)))
                            .map(e => e.name.slice(0, -5))
                            .sort()
                            .reverse()
                            .slice(0, 5);
                        for (const lid of latestIds) {
                            if (notifiedCompletions.has(lid)) continue;
                            try {
                                const raw = await readReport(lid);
                                if (raw?.finishedAt) {
                                    await notifyRunCompletion(lid, safeReport(raw), { isReset: false });
                                }
                            } catch {}
                        }
                    } catch {}
                }, 400);
                if (typeof scanTimer.unref === 'function') scanTimer.unref();
            });
            completionWatcher.on('error', () => {});
            if (typeof completionWatcher.unref === 'function') completionWatcher.unref();
        } catch {}
    }
    function scheduleResetCompletionWatch(id, { isReset = false } = {}) {
        if (!directory || !id || (typeof onMisResetComplete !== 'function' && typeof onRunComplete !== 'function')) return;
        const started = Date.now();
        const timer = setInterval(async () => {
            try {
                const raw = await readReport(id);
                if (raw?.finishedAt) {
                    clearInterval(timer);
                    await notifyRunCompletion(id, safeReport(raw), { isReset });
                } else if (Date.now() - started > 46 * 60 * 1000) {
                    clearInterval(timer);
                }
            } catch {
                if (Date.now() - started > 46 * 60 * 1000) clearInterval(timer);
            }
        }, 5000);
        if (typeof timer.unref === 'function') timer.unref();
    }
    async function buildFrame(requestedId) {
        const [manualState, list] = await Promise.all([manualStatus(), buildList()]);
        const preferred = requestedId || manualState.activeId;
        const target = list.runs.some(item => item.id === preferred) ? preferred : list.lastRun?.id;
        return { manual: manualState, ...list, selectedId: target ?? '', run: target ? await load(target) : null };
    }

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
    router.get('/manual', async (req, res, next) => {
        try {
            return res.json(await manualStatus());
        } catch (error) {
            return next(error);
        }
    });
    router.get('/mis-reset-info', async (req, res, next) => {
        try {
            return res.json(await getMisResetInfo());
        } catch (error) {
            return next(error);
        }
    });
    router.get('/stats', async (req, res, next) => {
        try {
            return res.json(await buildStats(14));
        } catch (error) {
            return next(error);
        }
    });
    router.get('/package-info', async (req, res, next) => {
        try {
            const info = manual && typeof manual.packageInfo === 'function'
                ? await manual.packageInfo()
                : scanSjaPackagesReadOnly(jobsDir);
            return res.json(info);
        } catch (error) {
            return next(error);
        }
    });
    router.get('/ping', async (req, res, next) => {
        try {
            const result = manual && typeof manual.pingTargets === 'function'
                ? await manual.pingTargets()
                : await pingSyncTargetsReadOnly({ jobsDir, misDir });
            if (typeof fetchMisStatus === 'function' && Array.isArray(result?.targets)) {
                const misTarget = result.targets.find(t => t.key === 'mis');
                if (misTarget) {
                    try {
                        const misLive = await fetchMisStatus({ force: true, timeoutMs: 6000 });
                        if (misLive?.status === 'ready' && misLive.summary) {
                            misTarget.reachable = true;
                            misTarget.handshakeOk = true;
                            const sameTxt = `${misLive.summary.ok}/${misLive.summary.total} tabel sama`;
                            const diffParts = [];
                            if (misLive.summary.behind > 0) diffParts.push(`${misLive.summary.behind} tertinggal`);
                            if (misLive.summary.excess > 0) diffParts.push(`${misLive.summary.excess} butuh reset`);
                            misTarget.detail = diffParts.length > 0
                                ? `Sesi OK · ${sameTxt} · ${diffParts.join(', ')}`
                                : `Sesi OK · ${sameTxt}`;
                        } else if (misLive?.status === 'unavailable') {
                            misTarget.reachable = false;
                            misTarget.handshakeOk = false;
                            misTarget.detail = `Gagal sesi MIS: ${misLive.error || 'tidak terjangkau'}`;
                        }
                    } catch {
                        // Keep base HTTP handshake probe result if full status check fails.
                    }
                }
            }
            return res.json(result);
        } catch (error) {
            return next(error);
        }
    });
    router.get('/export', async (req, res, next) => {
        try {
            const rawDays = Number(req.query.days);
            const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.round(rawDays))) : 30;
            const stats = await buildStats(days);
            const lines = [];
            lines.push(['RINGKASAN KESEHATAN SINKRONISASI', `${days} Hari Terakhir`, `Total Pelaksanaan: ${stats.totalRuns}`].map(csvCell).join(','));
            lines.push(['Tahap', 'Total', 'Selesai Penuh', 'Sebagian', 'Data Tersinkron', 'Gagal', 'Sukses Penuh (%)', 'Sukses Data (%)', 'Rata-rata Durasi (dtk)'].map(csvCell).join(','));
            const labels = { ma: 'MA', pt: 'PT-Kepri', web: 'Web SIPP', mis: 'MIS Badilum' };
            for (const key of stageKeys) {
                const st = stats.stages[key] || {};
                lines.push([
                    labels[key] || key,
                    st.total ?? 0,
                    st.ok ?? 0,
                    st.partial ?? 0,
                    st.dataOk ?? 0,
                    st.failed ?? 0,
                    st.successRate ?? '',
                    st.dataSuccessRate ?? '',
                    st.avgDurationSec ?? ''
                ].map(csvCell).join(','));
            }
            lines.push('');
            lines.push(['ID Pelaksanaan', 'Mulai (WIB)', 'Selesai (WIB)', 'Pemicu', 'Durasi (dtk)', 'Status Keseluruhan', 'MA', 'PT-Kepri', 'Web SIPP', 'MIS Badilum', 'Tambah (SJA)', 'Ubah (SJA)', 'Hapus (SJA)', 'Catatan Error Tersanitasi'].map(csvCell).join(','));

            if (directory) {
                let entries = [];
                try {
                    entries = await readdir(directory, { withFileTypes: true });
                } catch {}
                const cutoffMs = Date.now() - days * 86400000;
                const ids = entries
                    .filter(e => e.isFile() && e.name.endsWith('.json') && reportId.test(e.name.slice(0, -5)))
                    .map(e => e.name.slice(0, -5))
                    .sort()
                    .reverse()
                    .slice(0, 200);
                for (const id of ids) {
                    try {
                        const raw = await readReport(id);
                        if (!raw?.finishedAt) continue;
                        const finishedMs = Date.parse(raw.finishedAt);
                        if (!Number.isFinite(finishedMs) || finishedMs < cutoffMs) continue;
                        const safe = safeReport(raw);
                        const sum = summarizeRun(id, safe);
                        const durSec = safe.startedAt && safe.finishedAt
                            ? Math.max(0, Math.round((Date.parse(safe.finishedAt) - Date.parse(safe.startedAt)) / 1000))
                            : '';
                        const stageMap = Object.fromEntries(safe.stages.map(s => [s.key, s.status || '']));
                        let ins = 0; let upd = 0; let del = 0;
                        const errNotes = [];
                        for (const st of safe.stages) {
                            if (st.key !== 'mis') {
                                for (const t of st.tables) {
                                    ins += t.inserted || 0;
                                    upd += t.updated || 0;
                                    del += t.deleted || 0;
                                }
                            }
                            for (const err of st.errors.slice(0, 2)) {
                                errNotes.push(`[${labels[st.key] || st.key}] ${err.table ? `${err.table}: ` : ''}${err.message}`);
                            }
                        }
                        lines.push([
                            id,
                            formatWibCsv(safe.startedAt),
                            formatWibCsv(safe.finishedAt),
                            safe.trigger === 'cron' ? 'Jadwal otomatis' : safe.trigger === 'manual' ? 'Manual' : '',
                            durSec,
                            sum.overallStatus,
                            stageMap.ma || '',
                            stageMap.pt || '',
                            stageMap.web || '',
                            stageMap.mis || '',
                            ins,
                            upd,
                            del,
                            errNotes.slice(0, 5).join(' | ')
                        ].map(csvCell).join(','));
                    } catch {
                        // Skip invalid files during export.
                    }
                }
            }

            const dateTag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
            res.set('Content-Type', 'text/csv; charset=utf-8');
            res.set('Content-Disposition', `attachment; filename="rekap-sinkron-sipp-${dateTag}.csv"`);
            return res.send(`\uFEFF${lines.join('\r\n')}`);
        } catch (error) {
            return next(error);
        }
    });
    router.post('/manual/cancel', async (req, res) => {
        const origin = req.get('origin');
        if (!manualOrigins.has(origin) || req.get('sec-fetch-site') !== 'same-origin') {
            return res.status(403).json({ error: 'Jalankan aksi dari halaman NatunaSakti.' });
        }
        if (!manual || typeof manual.cancel !== 'function') {
            return res.status(400).json({ error: 'Runner saat ini tidak mendukung pembatalan proses.' });
        }
        if (typeof getAdminPinStatus === 'function' && !getAdminPinStatus()?.configured) {
            return res.status(403).json({
                error: 'Pasang PIN Admin di menu Si Cepu terlebih dahulu untuk menghentikan proses sinkron.',
                pinRequired: true
            });
        }
        const pin = req.get('x-sicepu-pin') || '';
        if (typeof verifyAdminPin === 'function' && (!pin || !verifyAdminPin(pin))) {
            return res.status(401).json({
                error: 'PIN Admin diperlukan atau salah untuk menghentikan proses sinkron.',
                pinRequired: true
            });
        }
        try {
            const result = await manual.cancel();
            if (!result) return res.status(409).json({ error: 'Tidak ada proses sinkron manual yang sedang berjalan.' });
            return res.json(result);
        } catch (error) {
            const statusCode = error.status === 409 ? 409 : 500;
            return res.status(statusCode).json({ error: error.message || 'Gagal membatalkan proses sinkron.' });
        }
    });
    router.post('/manual', async (req, res) => {
        const origin = req.get('origin');
        if (!manualOrigins.has(origin) || req.get('sec-fetch-site') !== 'same-origin') {
            return res.status(403).json({ error: 'Jalankan sinkron dari halaman NatunaSakti.' });
        }
        if (!manual) return res.status(503).json({ error: 'Runner manual belum dikonfigurasi.' });
        const rawStage = req.query.stage ?? req.body?.stage ?? 'all';
        if (!validManualStages.has(rawStage)) {
            return res.status(400).json({ error: 'Tahap sinkron tidak dikenal.' });
        }
        const reset = req.query.reset === '1' || req.body?.reset === true;
        if (reset) {
            if (rawStage !== 'mis') {
                return res.status(400).json({ error: 'Reset MIS hanya dapat dijalankan pada tahap MIS Badilum.' });
            }
            if (typeof getAdminPinStatus === 'function' && !getAdminPinStatus()?.configured) {
                return res.status(403).json({
                    error: 'Pasang PIN Admin Bot WA di menu Si Cepu terlebih dahulu untuk mengaktifkan Reset MIS.',
                    pinRequired: true
                });
            }
            const pin = req.get('x-sicepu-pin') || '';
            if (typeof verifyAdminPin === 'function' && (!pin || !verifyAdminPin(pin))) {
                return res.status(401).json({
                    error: 'PIN Admin diperlukan atau salah untuk menjalankan Reset MIS.',
                    pinRequired: true
                });
            }
            const rawTables = Array.isArray(req.body?.tables)
                ? req.body.tables
                : typeof req.query.tables === 'string' && req.query.tables.trim()
                    ? req.query.tables.split(',')
                    : [];
            const tables = [];
            for (const rawName of rawTables) {
                const name = String(rawName || '').trim();
                if (!name) continue;
                if (!/^[\w]{1,128}$/.test(name)) {
                    return res.status(400).json({ error: `Nama tabel MIS tidak valid: ${name}` });
                }
                if (name === 'perkara_putusan_pemberitahuan_putusan') {
                    return res.status(400).json({ error: 'Tabel perkara_putusan_pemberitahuan_putusan dilarang di-reset (bug selisih tilang bawaan).' });
                }
                if (!tables.includes(name)) tables.push(name);
            }
            const force = req.query.force === '1' || req.body?.force === true;
            const info = await getMisResetInfo();
            if (!info.resetCapable) {
                return res.status(400).json({ error: 'Server belum memiliki konfigurasi reset MIS (mis-admin.json tidak ditemukan).' });
            }
            const sippUser = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
            const sippPass = typeof req.body?.password === 'string' ? req.body.password : '';
            if (info.needsMisCreds && (!sippUser || !sippPass)) {
                return res.status(400).json({ error: 'Username dan Password Administrator SIPP diperlukan untuk Reset MIS.' });
            }
            try {
                const started = await manual.start('mis', { reset: true, tables, force, sippUser, sippPass });
                if (!started) return res.status(409).json({ error: 'Sinkron sedang berjalan atau kuncinya perlu diperiksa.' });
                const id = typeof started === 'object' ? started.id : started;
                scheduleResetCompletionWatch(id, { isReset: true });
                return res.status(202).json({ id, stage: 'mis', reset: true });
            } catch (error) {
                console.error('[SINKRON MANUAL] Gagal mulai reset MIS:', error.code ?? error.name);
                return res.status(503).json({ error: error.message || 'Reset MIS tidak dapat dimulai. Periksa layanan runner sinkron.' });
            }
        }
        const eisCore = req.query.eisCore === '1' || req.body?.eisCore === true;
        const rawParts = Array.isArray(req.body?.parts)
            ? req.body.parts
            : typeof req.query.parts === 'string' && req.query.parts.trim()
                ? req.query.parts.split(',')
                : [];
        const selectedParts = [];
        for (const p of rawParts) {
            const cleanPart = String(p || '').trim();
            if (!cleanPart) continue;
            if (!parts.has(cleanPart)) return res.status(400).json({ error: `Sub-langkah SJA tidak dikenal: ${cleanPart}` });
            if (!selectedParts.includes(cleanPart)) selectedParts.push(cleanPart);
        }
        if (selectedParts.length > 0 && (rawStage === 'mis' || rawStage === 'all')) {
            return res.status(400).json({ error: 'Filter sub-langkah hanya berlaku untuk tahap MA, PT-Kepri, atau Web SIPP.' });
        }

        const rawStages = Array.isArray(req.body?.stages)
            ? req.body.stages
            : typeof req.query.stages === 'string' && req.query.stages.trim()
                ? req.query.stages.split(',')
                : [];
        const selectedStages = [];
        for (const s of rawStages) {
            const cleanStage = String(s || '').trim();
            if (!cleanStage) continue;
            if (!stageKeys.includes(cleanStage)) return res.status(400).json({ error: `Tahap sinkron tidak dikenal: ${cleanStage}` });
            if (!selectedStages.includes(cleanStage)) selectedStages.push(cleanStage);
        }
        if (selectedStages.length > 0 && rawStage !== 'all') {
            return res.status(400).json({ error: 'Filter daftar tahap hanya berlaku jika parameter stage=all.' });
        }

        const rawTablesNonReset = Array.isArray(req.body?.tables)
            ? req.body.tables
            : typeof req.query.tables === 'string' && req.query.tables.trim()
                ? req.query.tables.split(',')
                : [];
        const selectedTables = [];
        for (const rawName of rawTablesNonReset) {
            const name = String(rawName || '').trim();
            if (!name) continue;
            if (!/^[\w]{1,128}$/.test(name)) {
                return res.status(400).json({ error: `Nama tabel MIS tidak valid: ${name}` });
            }
            if (!selectedTables.includes(name)) selectedTables.push(name);
        }
        if (selectedTables.length > 0 && rawStage === 'all') {
            return res.status(400).json({ error: 'Filter tabel khusus hanya berlaku untuk satu tahap (MA, PT-Kepri, Web SIPP, atau MIS).' });
        }

        const startOptions = {};
        if (eisCore) startOptions.eisCore = true;
        if (selectedParts.length > 0) startOptions.parts = selectedParts;
        if (selectedStages.length > 0) startOptions.stages = selectedStages;
        if (selectedTables.length > 0) startOptions.tables = selectedTables;

        try {
            const started = Object.keys(startOptions).length > 0
                ? await manual.start(rawStage, startOptions)
                : await manual.start(rawStage);
            if (!started) return res.status(409).json({ error: 'Sinkron sedang berjalan atau kuncinya perlu diperiksa.' });
            const id = typeof started === 'object' ? started.id : started;
            scheduleResetCompletionWatch(id, { isReset: false });
            return res.status(202).json({
                id,
                stage: rawStage,
                ...(eisCore ? { eisCore: true } : {}),
                ...(selectedParts.length > 0 ? { parts: selectedParts } : {}),
                ...(selectedStages.length > 0 ? { stages: selectedStages } : {}),
                ...(selectedTables.length > 0 ? { tables: selectedTables } : {})
            });
        } catch (error) {
            console.error('[SINKRON MANUAL] Gagal mulai:', error.code ?? error.name);
            return res.status(503).json({ error: 'Sinkron tidak dapat dimulai. Periksa layanan runner sinkron di server.' });
        }
    });
    router.get('/stream', async (req, res) => {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-store',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no'
        });
        res.flushHeaders?.();
        const requestedId = typeof req.query.id === 'string' && reportId.test(req.query.id) ? req.query.id : null;
        let closed = false;
        let lastPayload = '';
        let lastActive = false;
        let inFlight = false;
        let queued = false;
        let debounceTimer = null;
        let pollTimer = null;
        let watcher = null;
        let lastSignalAt = 0;
        let unavailable = false;

        const scheduleNextPoll = () => {
            if (closed) return;
            clearTimeout(pollTimer);
            pollTimer = setTimeout(pushFrame, lastActive ? 250 : 2000);
        };
        async function pushFrame() {
            if (closed) return;
            if (inFlight) {
                queued = true;
                return;
            }
            inFlight = true;
            if (res.writableNeedDrain) {
                inFlight = false;
                scheduleNextPoll();
                return;
            }
            try {
                const frame = await buildFrame(requestedId);
                if (closed) return;
                lastActive = Boolean(frame.manual.activeId);
                const raw = JSON.stringify(frame);
                const now = Date.now();
                if (unavailable || raw !== lastPayload) {
                    lastPayload = raw;
                    lastSignalAt = now;
                    unavailable = false;
                    res.write(`data: ${raw}\n\n`);
                } else if (now - lastSignalAt >= 5000) {
                    lastSignalAt = now;
                    res.write('event: heartbeat\ndata: {}\n\n');
                }
            } catch {
                if (!closed && !unavailable) {
                    unavailable = true;
                    res.write('event: unavailable\ndata: {}\n\n');
                }
            } finally {
                inFlight = false;
                if (queued) {
                    queued = false;
                    void pushFrame();
                } else {
                    scheduleNextPoll();
                }
            }
        }
        if (directory) {
            try {
                watcher = watch(directory, () => {
                    if (closed || debounceTimer) return;
                    debounceTimer = setTimeout(() => {
                        debounceTimer = null;
                        void pushFrame();
                    }, 40);
                });
                watcher.on('error', () => {});
            } catch {}
        }
        res.once('close', () => {
            closed = true;
            clearTimeout(debounceTimer);
            clearTimeout(pollTimer);
            if (watcher) watcher.close();
        });
        void pushFrame();
    });
    router.get('/', async (req, res, next) => {
        try {
            return res.json(await buildList());
        } catch (error) {
            return next(error);
        }
    });
    router.get('/:id', async (req, res, next) => {
        if (!directory || !reportId.test(req.params.id)) return res.status(404).json({ error: 'Riwayat sinkron tidak ditemukan.' });
        try {
            return res.json(await load(req.params.id));
        } catch (error) {
            if (error.code === 'ENOENT') return res.status(404).json({ error: 'Riwayat sinkron tidak ditemukan.' });
            return next(error);
        }
    });
    router.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        console.error('[MONITOR SINKRON]', error.code ?? error.name);
        return res.status(500).json({ error: 'Riwayat sinkron tidak dapat dibaca.' });
    });
    return router;
};
