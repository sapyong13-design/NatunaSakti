const express = require('express');
const { currentEisPeriod, parseEisPeriod } = require('../lib/eisPeriod');
const { getEisFindings } = require('../lib/eisFindings');
const { diffEisSnapshots } = require('../lib/eisSnapshotDiff');
const { getMonthlySippAudit } = require('../services/eisSippAudit');
const { localAudit, getLocalCompliance } = require('../services/eisCompliance');
const { reconcileEisPeriod, inspectSatkerSyncStatus } = require('../services/eisReconcile');
const { scoreSnapshot } = require('../lib/eisScore');
const { fetchMisSyncStatus } = require('../services/misSyncStatus');

const monthlyAudits = new Map([
    ['Pencatatan Saksi', 'witness'],
    ['Dokumen Elektronik Berita Acara Sidang', 'bas']
]);

// Nilai pembanding diambil dari snapshot EIS periode ini: kode satker yang
// ditampilkan, versi SIPP yang dinilai, dan versi terbaru menurut Badilum.
function officialExpectation(snapshot, tab) {
    const rows = snapshot?.tabs.find(item => item.id === tab)?.rows ?? [];
    const values = label => rows.find(row => row.label === label)?.details?.[0]?.values ?? [];
    const expectation = {};
    const code = values('Kesesuaian Kode Satker Nomor Perkara')[0];
    if (code) expectation.code_expected = String(code).trim();
    const versions = values('Rilis Versi SIPP');
    if (versions.length >= 2) {
        expectation.version_latest = String(versions[0]).trim();
        expectation.version_expected = String(versions[1]).trim();
    }
    return expectation;
}

function csvCell(value) {
    let str = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
    if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
}

module.exports = function createEisRouter(db, official, { misReader = fetchMisSyncStatus, syncReportsDir = process.env.SIPP_SYNC_REPORTS || null, batchReader = undefined } = {}) {
    const router = express.Router();
    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        const current = currentEisPeriod();
        const period = req.query.period ?? current;
        try {
            parseEisPeriod(period);
            if (period > current) throw new RangeError('future');
        } catch {
            return res.status(400).json({ error: 'Periode harus berupa satu bulan yang sudah dimulai (YYYY-MM).' });
        }
        req.eisPeriod = period;
        next();
    });

    router.get('/', (req, res) => res.json(official.get(req.eisPeriod)));

    router.get('/trend', (req, res) => {
        const rows = typeof official.list === 'function' ? official.list() : [];
        const items = rows.slice(-12).map(({ period, snapshot }) => {
            const score = scoreSnapshot(snapshot);
            const components = Object.fromEntries(
                score.components.map(c => [c.id, c.official?.konversi ?? c.konversi ?? null])
            );
            return {
                period,
                fetchedAt: snapshot?.fetchedAt ?? null,
                total: score.officialTotal ?? score.total ?? null,
                components
            };
        });
        res.json({ items });
    });

    router.get('/mis-status', async (req, res) => {
        const force = req.query.force === '1' || req.query.force === 'true';
        res.json(force ? await misReader({ force: true }) : await misReader());
    });

    router.get('/score', (req, res) => {
        const { snapshot } = official.get(req.eisPeriod);
        if (!snapshot) return res.status(404).json({ error: 'Snapshot EIS periode ini belum tersedia.' });
        const prevSnapshot = typeof official.getPreviousSnapshot === 'function'
            ? official.getPreviousSnapshot(req.eisPeriod)
            : null;
        const snapshotDiff = diffEisSnapshots(prevSnapshot, snapshot);
        res.json({ period: req.eisPeriod, ...scoreSnapshot(snapshot), ...(snapshotDiff ? { snapshotDiff } : {}) });
    });

    router.get('/reconcile', async (req, res, next) => {
        const { snapshot } = official.get(req.eisPeriod);
        if (!snapshot) return res.status(404).json({ error: 'Snapshot EIS periode ini belum tersedia.' });
        try {
            const payload = await reconcileEisPeriod({
                db,
                snapshot,
                period: req.eisPeriod,
                misReader,
                syncReportsDir,
                ...(batchReader ? { batchReader } : {}),
                force: req.query.refresh === '1'
            });
            res.json(payload);
        } catch (error) {
            next(error);
        }
    });

    router.get('/export-findings', async (req, res, next) => {
        const { snapshot } = official.get(req.eisPeriod);
        if (!snapshot) return res.status(404).json({ error: 'Snapshot EIS periode ini belum tersedia.' });
        try {
            const payload = await reconcileEisPeriod({
                db,
                snapshot,
                period: req.eisPeriod,
                misReader,
                syncReportsDir,
                ...(batchReader ? { batchReader } : {})
            });
            const aspectLabels = { kinerja: 'Kinerja', kepatuhan: 'Kepatuhan', kelengkapan: 'Kelengkapan', kesesuaian: 'Kesesuaian' };
            const lines = [];
            lines.push(['LAPORAN REKONSILIASI & TEMUAN EIS PN NATUNA', `Periode: ${req.eisPeriod}`, `Total Temuan: ${payload.summary.totalFindings}`, `Bisa Diperbaiki: ${payload.summary.fixableCount}`, `Diperbaiki Pasca-Snapshot: ${payload.summary.fixedWaitingEisCount}`].map(csvCell).join(','));
            lines.push(['Aspek', 'Indikator', 'Nomor Perkara', 'Jenis', 'Status', 'Kategori Tindak Lanjut', 'Tanggal Acuan', 'Tanggal Pembanding', 'Catatan / Selisih', 'Hakim', 'Panitera Pengganti', 'Jurusita', 'Dampak Skor Total (pp)'].map(csvCell).join(','));
            for (const f of payload.allFindings || []) {
                const statusLabel = f.state === 'review' ? 'Tidak Sesuai / Perlu Dicek' : 'Diperbaiki Pasca-Snapshot';
                const actionLabel = f.state === 'review'
                    ? (f.fixable ? 'Bisa Diperbaiki' : 'Terlambat Historis')
                    : 'Menunggu Sinkron EIS';
                lines.push([
                    aspectLabels[f.tabId] || f.tabId,
                    f.detailLabel ? `${f.label} — ${f.detailLabel}` : f.label,
                    f.nomorPerkara || '',
                    f.track || '',
                    statusLabel,
                    actionLabel,
                    f.eventAt || '',
                    f.comparisonAt || '',
                    f.note || '',
                    f.hakim || '',
                    f.pp || '',
                    f.js || '',
                    f.totalImpactPp ?? ''
                ].map(csvCell).join(','));
            }
            res.set('Content-Type', 'text/csv; charset=utf-8');
            res.set('Content-Disposition', `attachment; filename="temuan-eis-pn-natuna-${req.eisPeriod}.csv"`);
            res.send(`\uFEFF${lines.join('\r\n')}`);
        } catch (error) {
            next(error);
        }
    });

    router.post('/refresh', async (req, res, next) => {
        try {
            res.json(await official.refresh(req.eisPeriod, { force: true }));
        } catch (error) {
            next(error);
        }
    });

    router.get('/findings', async (req, res, next) => {
        const { label, index = '0' } = req.query;
        if (typeof label !== 'string' || !label.trim() || label.length > 240 ||
            typeof index !== 'string' || !/^[0-9]$/.test(index)) {
            return res.status(400).json({ error: 'Indikator atau rincian EIS tidak valid.' });
        }
        const snapshot = official.get(req.eisPeriod).snapshot;
        const tab = snapshot?.tabs.find(item => item.id !== 'konversi' && item.rows.some(row => row.label === label));
        const row = tab?.rows.find(item => item.label === label);
        const item = row?.details[Number(index)];
        const mismatch = row?.headers.findIndex(header => header.trim().toLowerCase() === 'tidak');
        const hasLocalRule = ['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian'].includes(tab?.id)
            && Boolean(localAudit(tab.id, label, Number(index)));
        if (!item || (!(mismatch >= 0) && !hasLocalRule)) {
            return res.status(404).json({ error: 'Indikator ketidaksesuaian tidak ditemukan pada snapshot EIS periode ini.' });
        }
        const kind = monthlyAudits.get(label);
        if (kind && index === '0') {
            try {
                return res.json(await getMonthlySippAudit(db, kind, req.eisPeriod, { snapshotAt: snapshot?.fetchedAt ?? null }));
            } catch (error) {
                if (error.code === 'SIPP_AUDIT_READ') {
                    const fallback = getEisFindings(db, req.eisPeriod, label);
                    return res.json({ ...fallback, sshUnavailable: true, reason: 'SIPP lokal tidak dapat dibaca saat ini (SSH/DB sibuk). Daftar pembanding dari cache bukan bukti pencatatan saksi atau unggahan BAS.' });
                }
                return next(error);
            }
        }
        if (['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian'].includes(tab.id)) {
            const audit = localAudit(tab.id, label, Number(index));
            if (!audit) return res.json(getEisFindings(db, req.eisPeriod, label));
            if (audit.notCaseBased) {
                const syncTarget = /sinkronisasi\s+sipp\s+web/i.test(label) ? 'web' : /data\s+center\s+mari/i.test(label) ? 'ma' : null;
                if (syncTarget) {
                    const satkerSync = inspectSatkerSyncStatus(syncReportsDir, req.eisPeriod);
                    return res.json({
                        status: 'not_case_based',
                        reason: audit.notCaseBased,
                        findings: [],
                        context: { kind: 'satker_sync', targetKey: syncTarget, syncInfo: satkerSync[syncTarget], checkedAt: new Date().toISOString() }
                    });
                }
                return res.json({ status: 'not_case_based', reason: audit.notCaseBased, findings: [] });
            }
            const asOf = typeof req.query.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.asOf) ? req.query.asOf : undefined;
            if (req.query.asOf !== undefined && !asOf) return res.status(400).json({ error: 'Tanggal batas tidak valid.' });
            try {
                return res.json(await getLocalCompliance(db, audit.key, req.eisPeriod, asOf, { ...officialExpectation(snapshot, tab.id), snapshotAt: snapshot.fetchedAt ?? null }));
            } catch (error) {
                if (error.code === 'SIPP_AUDIT_READ') return res.json({ status: 'unavailable', sshUnavailable: true, reason: error.message, findings: [] });
                return next(error);
            }
        }
        res.json(getEisFindings(db, req.eisPeriod, label));
    });

    router.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        console.error('[EIS] Local API error:', error.name);
        res.status(500).json({ error: 'Monitoring EIS tidak dapat diproses.' });
    });
    return router;
};
