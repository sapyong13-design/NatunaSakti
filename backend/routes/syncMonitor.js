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

function safeReport(report) {
    const stages = stageKeys.map(key => {
        const stage = report.stages?.find(stage => stage.key === key);
        const summary = { key, status: status(stage?.status), startedAt: timestamp(stage?.startedAt), finishedAt: timestamp(stage?.finishedAt) };
        return {
            ...summary,
            steps: (stage?.steps ?? []).filter(step => parts.has(step.part)).map(step => ({ part: step.part, status: status(step.status) })),
            warning: stage?.warning === 'sja' ? 'sja' : null,
            events: key === 'mis' ? (stage?.events ?? []).filter(row => validTable(row) && (row.state === 'running' || outcomes.has(row.state)))
                .map(row => ({ table: row.table, state: row.state, local: number(row.local), before: number(row.before) })) : [],
            tables: (stage?.tables ?? []).filter(validTable).map(row => key === 'mis' ? {
                table: row.table, local: number(row.local), before: number(row.before), after: number(row.after), comparable: row.comparable === true,
                outcome: outcomes.has(row.outcome) ? row.outcome : null, reset: outcomes.has(row.reset) ? row.reset : null
            } : {
                table: row.table, part: parts.has(row.part) ? row.part : null,
                source: number(row.source), target: number(row.target), inserted: number(row.inserted), updated: number(row.updated), deleted: number(row.deleted)
            })
        };
    });
    return { startedAt: timestamp(report.startedAt), finishedAt: timestamp(report.finishedAt), stages };
}

module.exports = function createSyncMonitorRouter(directory, manual) {
    const router = express.Router();
    const filename = id => path.join(directory, `${id}.json`);
    const load = async id => {
        const report = JSON.parse(await readFile(filename(id), 'utf8'));
        return { id, ...safeReport(report) };
    };
    const manualStatus = () => manual ? manual.status() : { enabled: false, activeId: null, blocked: false };

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
    router.get('/manual', (req, res) => res.json(manualStatus()));
    router.post('/manual', (req, res) => {
        const origin = req.get('origin');
        if (!['http://127.0.0.1:5173', 'http://localhost:5173'].includes(origin) || req.get('sec-fetch-site') !== 'same-origin') {
            return res.status(403).json({ error: 'Jalankan sinkron dari halaman NatunaSakti lokal.' });
        }
        if (!manual) return res.status(503).json({ error: 'Runner manual belum dikonfigurasi.' });
        try {
            const id = manual.start();
            if (!id) return res.status(409).json({ error: 'Sinkron sedang berjalan atau kuncinya perlu diperiksa.' });
            return res.status(202).json({ id });
        } catch (error) {
            console.error('[SINKRON MANUAL] Gagal mulai:', error.code ?? error.name);
            return res.status(503).json({ error: 'Sinkron tidak dapat dimulai. Periksa file job dan izin runner di PC ini.' });
        }
    });
    router.get('/', async (req, res, next) => {
        if (!directory) return res.json({ configured: false, runs: [] });
        try {
            const dir = await readdir(directory, { withFileTypes: true });
            const ids = dir.filter(entry => entry.isFile() && entry.name.endsWith('.json') && reportId.test(entry.name.slice(0, -5)))
                .map(entry => entry.name.slice(0, -5)).sort().reverse().slice(0, 30);
            const runs = ids.map(id => ({ id, startedAt: id.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z') }));
            return res.json({ configured: true, runs });
        } catch (error) {
            if (error.code === 'ENOENT') return res.json({ configured: true, runs: [] });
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
