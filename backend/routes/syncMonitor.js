const { readdir, readFile } = require('node:fs/promises');
const path = require('node:path');
const express = require('express');

const reportId = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/;
const statuses = new Set(['pending', 'running', 'ok', 'partial', 'failed']);
const parts = new Set(['before', 'delegasi', 'job', 'after']);
const outcomes = new Set(['accepted', 'rejected', 'uncertain', 'skipped', 'failed']);
const stageKeys = ['ma', 'pt', 'web', 'mis'];
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ? value : null;
const status = value => statuses.has(value) ? value : null;
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const validTable = row => typeof row.table === 'string' && /^[\w]{1,128}$/.test(row.table);

const cleanMsg = value => typeof value === 'string'
    ? value.replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').trim().slice(0, 200)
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
        return {
            ...summary,
            steps: (stage?.steps ?? []).filter(step => parts.has(step.part)).map(step => ({ part: step.part, status: status(step.status) })),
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
    });
    const trigger = report.trigger === 'manual' || report.trigger === 'cron' ? report.trigger : null;
    return { trigger, startedAt: timestamp(report.startedAt), finishedAt: timestamp(report.finishedAt), stages };
}

function summarizeRun(id, report) {
    const stages = stageKeys.map(key => ({ key, status: status(report.stages?.find(stage => stage.key === key)?.status) }));
    const anyRunning = stages.some(stage => stage.status === 'running');
    const anyFailed = stages.some(stage => stage.status === 'failed');
    const anyPartial = stages.some(stage => stage.status === 'partial');
    const trigger = report.trigger === 'manual' || report.trigger === 'cron' ? report.trigger : null;
    return {
        id,
        trigger,
        startedAt: timestamp(report.startedAt),
        finishedAt: timestamp(report.finishedAt),
        overallStatus: anyRunning ? 'running' : anyFailed ? 'failed' : anyPartial ? 'partial' : 'ok',
        stages
    };
}

function parseSchedule(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const times = raw.split(',').map(part => part.trim()).filter(part => /^\d{2}:\d{2}$/.test(part));
    if (!times.length) return null;
    return { enabled: true, times, timeZone: 'Asia/Jakarta', resetMode: 'no-reset' };
}

module.exports = function createSyncMonitorRouter(directory, manual, { allowedOrigins, schedule } = {}) {
    const router = express.Router();
    const manualOrigins = allowedOrigins instanceof Set ? allowedOrigins : new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
    const scheduleConfig = schedule ?? parseSchedule(process.env.SIPP_SYNC_SCHEDULE);
    const filename = id => path.join(directory, `${id}.json`);
    const load = async id => {
        const report = JSON.parse(await readFile(filename(id), 'utf8'));
        return { id, ...safeReport(report) };
    };
    const manualStatus = async () => manual ? await manual.status() : { enabled: false, activeId: null, blocked: false };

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
    router.post('/manual', async (req, res) => {
        const origin = req.get('origin');
        if (!manualOrigins.has(origin) || req.get('sec-fetch-site') !== 'same-origin') {
            return res.status(403).json({ error: 'Jalankan sinkron dari halaman NatunaSakti.' });
        }
        if (!manual) return res.status(503).json({ error: 'Runner manual belum dikonfigurasi.' });
        try {
            const started = await manual.start();
            if (!started) return res.status(409).json({ error: 'Sinkron sedang berjalan atau kuncinya perlu diperiksa.' });
            const id = typeof started === 'object' ? started.id : started;
            return res.status(202).json({ id });
        } catch (error) {
            console.error('[SINKRON MANUAL] Gagal mulai:', error.code ?? error.name);
            return res.status(503).json({ error: 'Sinkron tidak dapat dimulai. Periksa layanan runner sinkron di server.' });
        }
    });
    router.get('/', async (req, res, next) => {
        if (!directory) return res.json({ configured: false, schedule: scheduleConfig, lastSync: null, runs: [] });
        try {
            const dir = await readdir(directory, { withFileTypes: true });
            const ids = dir.filter(entry => entry.isFile() && entry.name.endsWith('.json') && reportId.test(entry.name.slice(0, -5)))
                .map(entry => entry.name.slice(0, -5)).sort().reverse().slice(0, 30);
            const runs = ids.map(id => ({ id, startedAt: id.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z') }));
            let lastSync = null;
            for (const id of ids.slice(0, 3)) {
                try {
                    const parsed = JSON.parse(await readFile(filename(id), 'utf8'));
                    const summary = summarizeRun(id, parsed);
                    if (!lastSync) lastSync = summary;
                    if (summary.finishedAt) {
                        lastSync = summary;
                        break;
                    }
                } catch {
                    // Skip transient/invalid file while reading newest summary.
                }
            }
            return res.json({ configured: true, schedule: scheduleConfig, lastSync, runs });
        } catch (error) {
            if (error.code === 'ENOENT') return res.json({ configured: true, schedule: scheduleConfig, lastSync: null, runs: [] });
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
