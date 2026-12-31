// ============================================
// BACKEND SERVER - Akurasi Kepaniteraan
// Minimal working version
// ============================================

console.log('[SERVER-FILE-LOAD] Timestamp:', Date.now(), 'File:', __filename);

const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const SIPPSyncService = require('./services/sippSyncService');
const AnggaranService = require('./services/anggaranService');
const sippRoutes = require('./routes/sipp');
const {
    generateLaporanBulanan,
    generateLaporanMingguanGabungan,
    convertDocxToPdf
} = require('./services/laporanService');
const { generatePenutupanKasRtf } = require('./services/kasirRtfService');
const { generateRekapExcelXlsx } = require('./services/kasirExcelService');
const {
    createInitialSyncProgress,
    applyFetchProgress,
    startSaveProgress,
    completeSyncProgress,
    failSyncProgress
} = require('./lib/sippProgress');
const {
    ensureReportHistorySchema,
    createReportHistory,
    listReportHistory,
    deleteReportHistory
} = require('./lib/reportHistory');
const {
    ensurePutusanSchema,
    getPutusanCache
} = require('./lib/putusanCache');
const {
    resolveMonthlyReportPeriod,
    isDatePartsWithinPeriod
} = require('./lib/monthlyReportPeriod');
const { sortRowsByRegisterDate } = require('./lib/reportSort');
const {
    buildMonthlyReportFilename,
    buildWeeklyReportFilename
} = require('./lib/reportFilename');
const WhatsAppService = require('./services/whatsappService');
const SiCepuService = require('./services/sicepuService');
const createSiCepuRouter = require('./routes/sicepu');
const { isHoliday } = require('./lib/holidays');
const { todayJakarta, currentTimeJakarta } = require('./lib/sicepuRules');
const { warmUpCardRenderer } = require('./lib/sicepuCardRenderer');
const { fetchMisSyncStatus, clearMisSessionCache } = require('./services/misSyncStatus');

const app = express();
const PORT = Number(process.env.NATUNASAKTI_PORT || 3000);
const frontendDir = process.env.NATUNASAKTI_SERVE_UI === '1' ? path.resolve(__dirname, '../frontend/dist') : null;
const basePath = frontendDir ? (process.env.NATUNASAKTI_BASE_PATH || '') : '';
const backgroundEnabled = process.env.NATUNASAKTI_BACKGROUND !== '0';
const eisBackgroundEnabled = (process.env.NATUNASAKTI_EIS_BACKGROUND ?? process.env.NATUNASAKTI_BACKGROUND) !== '0';
const sicepuEnabled = process.env.NATUNASAKTI_SICEPU_ENABLED !== '0';

// Only the local Vite app and local CLI clients may access this API.
const allowedOrigins = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
if (frontendDir) {
    for (const host of allowedHosts) allowedOrigins.add(`http://${host}`);
    if (process.env.NATUNASAKTI_PUBLIC_ORIGIN) allowedOrigins.add(process.env.NATUNASAKTI_PUBLIC_ORIGIN);
}
app.use((req, res, next) => {
    if (!allowedHosts.has((req.get('host') || '').toLowerCase())) {
        return res.status(403).json({ error: 'Host not allowed' });
    }
    const origin = req.get('origin');
    if (origin && !allowedOrigins.has(origin)) {
        return res.status(403).json({ error: 'Origin not allowed' });
    }
    const fetchSite = req.get('sec-fetch-site');
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (unsafe && !origin && fetchSite && !['same-origin', 'none'].includes(fetchSite)) {
        return res.status(403).json({ error: 'Cross-origin request not allowed' });
    }
    next();
});
if (basePath) {
    app.use((req, res, next) => {
        if (req.path === '/' || req.path === basePath) return res.redirect(`${basePath}/`);
        if (req.url.startsWith(`${basePath}/`)) req.url = req.url.slice(basePath.length);
        return next();
    });
}
app.use(cors({
    origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
    exposedHeaders: ['Content-Disposition']
}));
app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
    console.log(`[REQUEST] ${req.method} ${req.url}`);
    next();
});

// Setup SQLite Database
const dataDir = process.env.NATUNASAKTI_DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}
const dbPath = path.join(dataDir, 'akurasi.db');
const seedDbPath = path.join(dataDir, 'akurasi-seed.db');

// If database doesn't exist but seed exists, copy from seed
if (!fs.existsSync(dbPath) && fs.existsSync(seedDbPath)) {
    console.log('[Database] No database found, copying from seed...');
    fs.copyFileSync(seedDbPath, dbPath);
    console.log('[Database] Seed database copied. Ready for full SIPP database sync.');
}
const db = new Database(dbPath);

// Setup Database Schema
function setupDatabase() {
    const tableExists = db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type='table' AND name='perkara'
    `).get();

    if (!tableExists) {
        db.exec(`
            CREATE TABLE perkara (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nama_perkara TEXT NOT NULL,
                nomor_perkara TEXT UNIQUE NOT NULL,
                para_pihak TEXT NOT NULL,
                tahun_masuk INTEGER NOT NULL,
                tanggal_putus TEXT,
                keterangan TEXT,
                jenis_perkara TEXT NOT NULL,
                sipp_synced INTEGER DEFAULT 0,
                sipp_status TEXT,
                sipp_lama_proses TEXT,
                sipp_tanggal_register TEXT,
                sipp_klasifikasi TEXT,
                sipp_last_sync TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX idx_tahun_masuk ON perkara(tahun_masuk);
            CREATE INDEX idx_jenis_perkara ON perkara(jenis_perkara);
            CREATE INDEX idx_tanggal_putus ON perkara(tanggal_putus);
            CREATE INDEX idx_sipp_synced ON perkara(sipp_synced);
        `);
        console.log('[Database] Created new table with SIPP columns');
    } else {
        const existingColumns = db.prepare("PRAGMA table_info(perkara)").all();
        const existingColumnNames = existingColumns.map(col => col.name);

        const sippColumns = {
            sipp_synced: 'INTEGER DEFAULT 0',
            sipp_status: 'TEXT',
            sipp_lama_proses: 'TEXT',
            sipp_tanggal_register: 'TEXT',
            sipp_klasifikasi: 'TEXT',
            sipp_last_sync: 'TEXT'
        };

        for (const [col, colDef] of Object.entries(sippColumns)) {
            if (!existingColumnNames.includes(col)) {
                try {
                    db.exec(`ALTER TABLE perkara ADD COLUMN ${col} ${colDef}`);
                    console.log(`[Migration] Added column: ${col}`);
                } catch (error) {
                    if (!error.message.includes('duplicate column')) {
                        console.log(`[Migration] Warning for ${col}:`, error.message);
                    }
                }
            }
        }

        try {
            db.exec('CREATE INDEX IF NOT EXISTS idx_sipp_synced ON perkara(sipp_synced)');
        } catch (error) {
            // Index might already exist
        }
    }

    // jadwal_sidang cache (per design: 2026-05-07-jadwal-sidang-cache-design.md)
    db.exec(`
        CREATE TABLE IF NOT EXISTS jadwal_sidang (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nomor_perkara TEXT NOT NULL,
            nomor INTEGER,
            tanggal TEXT,
            jam TEXT,
            agenda TEXT,
            ruangan TEXT,
            alasan_ditunda TEXT,
            fetched_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_jadwal_nomor ON jadwal_sidang(nomor_perkara);
    `);

    ensureReportHistorySchema(db);
    ensurePutusanSchema(db);
}

setupDatabase();

// Initialize SIPP Sync Service
const sippService = new SIPPSyncService(db);
app.use('/api/dashboard', require('./routes/judgeLeaderboard')(db));
const eisOfficial = require('./services/eisOfficial').createOfficialEis(db);
const anggaranService = new AnggaranService({ db });
const { currentEisPeriod } = require('./lib/eisPeriod');
const syncReports = process.env.SIPP_SYNC_REPORTS;
app.use('/api/eis', require('./routes/eis')(db, eisOfficial, { syncReportsDir: syncReports }));
app.use('/api/anggaran', require('./routes/anggaran')(anggaranService));
const manualSync = process.platform === 'win32' && syncReports && process.env.SIPP_SYNC_WINDOWS_JOBS && process.env.SIPP_SYNC_WINDOWS_MIS
    ? require('../deploy/sync-nightly/windows.cjs')({ directory: syncReports, jobsDir: process.env.SIPP_SYNC_WINDOWS_JOBS, misDir: process.env.SIPP_SYNC_WINDOWS_MIS })
    : (process.platform !== 'win32' && syncReports && process.env.SIPP_SYNC_TRIGGER_SOCKET
        ? require('../deploy/sync-nightly/centosClient.cjs')(process.env.SIPP_SYNC_TRIGGER_SOCKET)
        : null);
const whatsappService = new WhatsAppService({
    authDir: path.join(dataDir, 'wa-auth')
});
const sicepuService = new SiCepuService({
    db,
    whatsappService,
    syncReportsDir: syncReports,
    fetchMisStatus: fetchMisSyncStatus,
    triggerQuickSync: manualSync ? () => manualSync.trigger({ stage: 'all', mode: 'eis_core' }) : null,
    allClearDebounceMs: 30000,
    getLastSyncAt: () => db.prepare('SELECT MAX(sipp_last_sync) AS last_sync FROM perkara').get()?.last_sync || null
});
app.use('/api/sync-monitor', require('./routes/syncMonitor')(syncReports, manualSync, {
    allowedOrigins,
    verifyAdminPin: pin => sicepuService.verifyAdminPin(pin),
    getAdminPinStatus: () => sicepuService.getAdminPinStatus(),
    jobsDir: process.env.SIPP_SYNC_WINDOWS_JOBS || null,
    misDir: process.env.SIPP_SYNC_WINDOWS_MIS || null,
    fetchMisStatus: fetchMisSyncStatus,
    onMisResetComplete: (id, report) => sicepuService.notifyMisResetResult({ report, fetchMisStatus: fetchMisSyncStatus }),
    onRunComplete: async (id, report) => {
        if (report?.trigger === 'cron' && sicepuEnabled) {
            await sicepuService.notifyScheduledSyncResult({ id, report }).catch(() => {});
        }
        const refreshedWeb = (report?.stages || []).some(
            s => s.key === 'web' && (s.status === 'ok' || s.status === 'partial')
        );
        const refreshedMis = (report?.stages || []).some(
            s => s.key === 'mis' && (s.status === 'ok' || s.status === 'partial')
        );
        if (refreshedMis) {
            clearMisSessionCache();
            void fetchMisSyncStatus({ force: true }).catch(() => {});
        }
        const refreshedTarget = refreshedWeb || refreshedMis;
        if (refreshedWeb && backgroundEnabled) void runFullSync().catch(() => {});
        if (refreshedTarget) {
            if (eisBackgroundEnabled) void refreshMonthlyEis({ force: true });
            if (sicepuEnabled) void sicepuService.runCheck({ trigger: 'sync_complete' }).catch(() => {});
        }
    }
}));
whatsappService.setIncomingMessageHandler(payload => sicepuService.handleIncomingCommand(payload));
whatsappService.setConnectionEventHandler(event => sicepuService.handleWhatsAppConnectionEvent(event));
console.log('[SIPP] Service initialized');

// Make db and sippService available to routes
app.set('db', db);
app.set('sippService', sippService);

// Sync progress state (in-memory for SSE clients)
let syncProgress = {
    inProgress: false,
    phase: 'idle',
    current: 0,
    total: 0,
    fetchedCount: 0,
    unit: 'perkara',
    message: '',
    error: null
};

async function runFullSync() {
    if (syncProgress.inProgress) return null;
    syncProgress = createInitialSyncProgress();

    try {
        const oldCount = db.prepare('SELECT COUNT(*) as c FROM perkara').get().c;
        console.log('[SIPP-SYNC] Starting full SIPP database snapshot over SSH...');
        const snapshot = await sippService.fetchSIPPData((progress) => {
            syncProgress = applyFetchProgress(syncProgress, progress);
        });
        const fetchedCount = snapshot.perkara.length;
        syncProgress = applyFetchProgress(syncProgress, {
            current: fetchedCount,
            total: fetchedCount,
            fetchedCount,
            status: 'db-read'
        });
        syncProgress = startSaveProgress(syncProgress);
        const savedCount = await sippService.saveToDatabase(snapshot);
        const dbCount = db.prepare('SELECT COUNT(*) as c FROM perkara').get().c;
        syncProgress = completeSyncProgress(syncProgress, { savedCount, dbCount });
        console.log(`[SIPP-SYNC] Full database sync complete: ${savedCount} perkara and all detail caches saved, ${dbCount} total`);

        return {
            success: true,
            fetched: fetchedCount,
            total: dbCount,
            total_in_db: dbCount,
            new_items: dbCount - oldCount,
            ...(snapshot.detail_cache ? { detail_cache: snapshot.detail_cache } : {}),
            mode: 'full',
            source: 'sipp-db-ssh',
            timestamp: new Date().toISOString(),
            message: `Sinkronisasi penuh database SIPP selesai: ${savedCount} perkara beserta jadwal dan putusan disimpan (${dbCount} total)`
        };
    } catch (error) {
        syncProgress = failSyncProgress(syncProgress, error);
        throw error;
    }
}

console.log('Database connected:', dbPath);

// ========================
// ROUTES
// ========================

app.get('/', (req, res) => {
    if (frontendDir) return res.sendFile(path.join(frontendDir, 'index.html'));
    res.json({
        message: 'API Akurasi Kepaniteraan - PN Natuna',
        version: '1.0.0',
        database: 'SQLite (local)'
    });
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Test route
app.get('/api/test', (req, res) => {
    console.log('[TEST] Called!');
    res.json({ ok: true, message: 'Test route works!' });
});

// Test route for laporan data
app.get('/api/laporan-test', (req, res) => {
    console.log('[LAPORAN-TEST] Called!');
    res.json({ ok: true, message: 'Laporan test route works!' });
});

app.get('/api/laporan/history', (req, res) => {
    try {
        const items = listReportHistory(db, {
            tipe: req.query.tipe,
            jenis: req.query.jenis
        });
        res.json({ data: items });
    } catch (error) {
        console.error('[LAPORAN-HISTORY] Error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/laporan/history', (req, res) => {
    try {
        const item = createReportHistory(db, req.body || {});
        res.status(201).json(item);
    } catch (error) {
        console.error('[LAPORAN-HISTORY] Create error:', error.message);
        res.status(400).json({ error: error.message });
    }
});

app.delete('/api/laporan/history/:id', (req, res) => {
    try {
        const deleted = deleteReportHistory(db, req.params.id);
        if (!deleted) return res.status(404).json({ error: 'Riwayat laporan tidak ditemukan' });
        res.json({ message: 'Riwayat laporan dihapus' });
    } catch (error) {
        console.error('[LAPORAN-HISTORY] Delete error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/kasir/templates/:type', (req, res) => {
    const templates = {
        'pemeriksaan-mendadak': {
            file: 'berita-acara-pemeriksaan-mendadak.docx',
            filename: 'BERITA_ACARA_PEMERIKSAAN_MENDADAK.docx',
            contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        },
        'penutupan-kas': {
            file: 'penutupan-kas.rtf',
            filename: 'PENUTUPAN_KAS_TEMPLATE.rtf',
            contentType: 'application/rtf'
        },
        'penutupan-rekap': {
            file: 'penutupan-rekap.xlsx',
            filename: 'PENUTUPAN_REKAP.xlsx',
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        }
    };

    const tpl = templates[req.params.type];
    if (!tpl) return res.status(404).json({ error: 'Template tidak ditemukan' });

    if (tpl.generate) {
        res.setHeader('Content-Type', tpl.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${tpl.filename}"`);
        return res.send(tpl.generate());
    }

    const templatePath = path.join(__dirname, 'templates', 'kasir', tpl.file);
    if (!fs.existsSync(templatePath)) return res.status(404).json({ error: 'File template tidak ditemukan' });

    res.setHeader('Content-Type', tpl.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${tpl.filename}"`);
    res.sendFile(templatePath);
});

app.post('/api/kasir/generate/penutupan-kas', (req, res) => {
    try {
        const rtf = generatePenutupanKasRtf(req.body || {});
        const bulan = (req.body?.bulanNama || 'PENUTUPAN_KAS').toString().replace(/[^\w-]+/g, '_');
        const tahun = req.body?.tahun || new Date().getFullYear();
        res.setHeader('Content-Type', 'application/rtf');
        res.setHeader('Content-Disposition', `attachment; filename="PENUTUPAN_KAS_${bulan}_${tahun}.rtf"`);
        res.send(rtf);
    } catch (error) {
        console.error('[KASIR-PENUTUPAN] Error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/kasir/generate/penutupan-rekap', (req, res) => {
    try {
        const workbook = generateRekapExcelXlsx(req.body || {});
        const bulan = (req.body?.bulanNama || 'REKAP').toString().replace(/[^\w-]+/g, '_');
        const tahun = req.body?.tahun || new Date().getFullYear();
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="REKAP_KASIR_${bulan}_${tahun}.xlsx"`);
        res.send(workbook);
    } catch (error) {
        console.error('[KASIR-REKAP] Error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ========================
// LAPORAN DATA ROUTES (must come before general routes)
// ========================

// Get perkara data for monthly report (JSON, not file export)
// Returns perkara that registered OR had sidang in the specified month/year
app.get('/api/laporan/bulanan/:jenis/data', (req, res) => {
    console.log('[LAPORAN-DATA] Called!', req.params, req.query);
    try {
        const { jenis } = req.params;
        const bulan = parseInt(req.query.bulan);
        const tahun = parseInt(req.query.tahun);
        const end = req.query.end || '';

        if (!bulan || bulan < 1 || bulan > 12)
            return res.status(400).json({ error: 'bulan harus 1-12' });
        if (!tahun || tahun < 2020 || tahun > 2100)
            return res.status(400).json({ error: 'tahun tidak valid' });
        let period;
        try {
            period = resolveMonthlyReportPeriod(bulan, tahun, end);
        } catch (err) {
            return res.status(400).json({ error: err.message });
        }

        const jenisCapital = jenis.charAt(0).toUpperCase() + jenis.slice(1).toLowerCase();

        const monthMap = {
            jan: 0, januari: 0,
            feb: 1, februari: 1,
            mar: 2, maret: 2,
            apr: 3, april: 3,
            mei: 4, may: 4,
            jun: 5, juni: 5,
            jul: 6, juli: 6,
            agu: 7, agustus: 7, aug: 7, august: 7,
            sep: 8, september: 8,
            okt: 9, oktober: 9, oct: 9, october: 9,
            nov: 10, november: 10,
            des: 11, desember: 11, dec: 11, december: 11
        };

        function parseAnySippDate(s) {
            if (!s || typeof s !== 'string') return null;

            const isoMatch = s.match(/(\d{4})-(\d{2})-(\d{2})/);
            if (isoMatch) {
                return {
                    day: parseInt(isoMatch[3]),
                    month: parseInt(isoMatch[2]),
                    year: parseInt(isoMatch[1])
                };
            }

            const cleaned = s
                .replace(/^[^,]+,\s*/, '')
                .replace(/\./g, '')
                .trim();
            const parts = cleaned.split(/\s+/);
            if (parts.length < 3) return null;

            const day = parseInt(parts[0]);
            const monKey = parts[1].toLowerCase();
            const mon = monthMap[monKey] ?? monthMap[monKey.slice(0, 3)];
            const year = parseInt(parts[2]);
            if (isNaN(day) || mon === undefined || isNaN(year)) return null;
            return { day, month: mon + 1, year };
        }

        // 1. Perkara yang terdaftar di bulan ini (via sipp_tanggal_register)
        const registeredRows = db.prepare(`
            SELECT * FROM perkara
            WHERE jenis_perkara = ?
            AND sipp_tanggal_register IS NOT NULL
            AND sipp_tanggal_register != ''
        `).all(jenisCapital);

        const registeredInMonth = new Set();
        for (const row of registeredRows) {
            const parsed = parseAnySippDate(row.sipp_tanggal_register);
            if (isDatePartsWithinPeriod(parsed, period)) {
                registeredInMonth.add(row.id);
            }
        }

        // 2. Perkara yang punya jadwal sidang di bulan ini
        const sidangRows = db.prepare(`
            SELECT p.id, j.tanggal
            FROM perkara p
            INNER JOIN jadwal_sidang j ON j.nomor_perkara = p.nomor_perkara
            WHERE p.jenis_perkara = ?
            AND j.nomor IS NOT NULL
            AND j.tanggal IS NOT NULL
            AND j.tanggal != ''
            ORDER BY j.id
        `).all(jenisCapital);

        const sidangById = new Map();
        for (const row of sidangRows) {
            const parsed = parseAnySippDate(row.tanggal);
            if (isDatePartsWithinPeriod(parsed, period)) {
                if (!sidangById.has(row.id)) sidangById.set(row.id, []);
                sidangById.get(row.id).push(row.tanggal);
            }
        }

        // 3. Merge: perkara yang daftar di bulan itu ATAU sidang di bulan itu
        const allIds = new Set([...registeredInMonth, ...sidangById.keys()]);
        const result = [];
        for (const id of allIds) {
            const row = db.prepare('SELECT * FROM perkara WHERE id = ?').get(id);
            if (row) {
                const registered = registeredInMonth.has(id);
                const sidangDates = sidangById.get(id) || [];
                const sidang = sidangDates.length > 0;
                result.push({
                    ...row,
                    laporan_terdaftar_bulan_ini: registered,
                    laporan_sidang_bulan_ini: sidang,
                    laporan_tanggal_sidang: sidangDates,
                    laporan_kategori: registered && sidang
                        ? 'Terdaftar & Sidang'
                        : registered
                            ? 'Terdaftar'
                            : 'Sidang'
                });
            }
        }

        const sortedResult = sortRowsByRegisterDate(result);

        console.log('[LAPORAN-DATA] Returning', sortedResult.length, 'perkara');
        res.json({ data: sortedResult });
    } catch (err) {
        console.error('[LAPORAN-DATA] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Get perkara data for weekly report (JSON, not file export)
// Returns perkara that registered OR had sidang in the selected date range.
app.get('/api/laporan/mingguan/:jenis/data', (req, res) => {
    console.log('[LAPORAN-MINGGUAN-DATA] Called!', req.params, req.query);
    try {
        const { jenis } = req.params;
        const { start, end } = req.query;

        if (!start || !end) return res.status(400).json({ error: 'start dan end wajib diisi' });

        const startDate = new Date(start);
        const endDate = new Date(end);
        if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
            return res.status(400).json({ error: 'rentang tanggal tidak valid' });
        }
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);

        const jenisCapital = jenis.charAt(0).toUpperCase() + jenis.slice(1).toLowerCase();

        const monthMap = {
            jan: 0, januari: 0,
            feb: 1, februari: 1,
            mar: 2, maret: 2,
            apr: 3, april: 3,
            mei: 4, may: 4,
            jun: 5, juni: 5,
            jul: 6, juli: 6,
            agu: 7, agustus: 7, aug: 7, august: 7,
            sep: 8, september: 8,
            okt: 9, oktober: 9, oct: 9, october: 9,
            nov: 10, november: 10,
            des: 11, desember: 11, dec: 11, december: 11
        };

        function parseAnySippDate(s) {
            if (!s || typeof s !== 'string') return null;

            const isoMatch = s.match(/(\d{4})-(\d{2})-(\d{2})/);
            if (isoMatch) return new Date(parseInt(isoMatch[1]), parseInt(isoMatch[2]) - 1, parseInt(isoMatch[3]));

            const cleaned = s
                .replace(/^[^,]+,\s*/, '')
                .replace(/\./g, '')
                .trim();
            const parts = cleaned.split(/\s+/);
            if (parts.length < 3) return null;

            const day = parseInt(parts[0]);
            const monKey = parts[1].toLowerCase();
            const mon = monthMap[monKey] ?? monthMap[monKey.slice(0, 3)];
            const year = parseInt(parts[2]);
            if (isNaN(day) || mon === undefined || isNaN(year)) return null;
            return new Date(year, mon, day);
        }

        function isInRange(date) {
            return date && date >= startDate && date <= endDate;
        }

        const perkaraRows = db.prepare(`
            SELECT * FROM perkara
            WHERE jenis_perkara = ?
        `).all(jenisCapital);

        const registeredInRange = new Set();
        const perkaraById = new Map();
        const perkaraByNomor = new Map();
        for (const row of perkaraRows) {
            perkaraById.set(row.id, row);
            perkaraByNomor.set(row.nomor_perkara, row);
            if (isInRange(parseAnySippDate(row.sipp_tanggal_register))) {
                registeredInRange.add(row.id);
            }
        }

        const sidangById = new Map();
        const sidangRows = db.prepare(`
            SELECT p.id, j.tanggal
            FROM perkara p
            INNER JOIN jadwal_sidang j ON j.nomor_perkara = p.nomor_perkara
            WHERE p.jenis_perkara = ?
            AND j.nomor IS NOT NULL
            AND j.tanggal IS NOT NULL
            AND j.tanggal != ''
            ORDER BY j.id
        `).all(jenisCapital);

        for (const row of sidangRows) {
            if (!isInRange(parseAnySippDate(row.tanggal))) continue;
            if (!sidangById.has(row.id)) sidangById.set(row.id, []);
            sidangById.get(row.id).push(row.tanggal);
        }

        const allIds = new Set([...registeredInRange, ...sidangById.keys()]);
        const result = [];
        for (const id of allIds) {
            const row = perkaraById.get(id);
            if (!row) continue;

            const registered = registeredInRange.has(id);
            const sidangDates = sidangById.get(id) || [];
            const sidang = sidangDates.length > 0;
            result.push({
                ...row,
                laporan_terdaftar_periode_ini: registered,
                laporan_sidang_periode_ini: sidang,
                laporan_tanggal_sidang: sidangDates,
                laporan_kategori: registered && sidang
                    ? 'Terdaftar & Sidang'
                    : registered
                        ? 'Terdaftar'
                        : 'Sidang'
            });
        }

        const sortedResult = sortRowsByRegisterDate(result);

        console.log('[LAPORAN-MINGGUAN-DATA] Returning', sortedResult.length, 'perkara');
        res.json({ data: sortedResult });
    } catch (err) {
        console.error('[LAPORAN-MINGGUAN-DATA] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ========================
// END LAPORAN DATA ROUTES
// ========================

// Get all perkara
app.get('/api/perkara', (req, res) => {
    try {
        const { jenis_perkara, tahun_masuk, q, page = 1, limit = 50 } = req.query;

        const offset = (parseInt(page) - 1) * parseInt(limit);

        let query = 'SELECT * FROM perkara';
        let countQuery = 'SELECT COUNT(*) as total FROM perkara';
        const params = [];
        const countParams = [];

        const conditions = [];
        if (jenis_perkara) {
            conditions.push('jenis_perkara = ?');
            params.push(jenis_perkara);
            countParams.push(jenis_perkara);
        }
        if (tahun_masuk) {
            conditions.push('tahun_masuk = ?');
            params.push(tahun_masuk);
            countParams.push(tahun_masuk);
        }
        // Pencarian teks untuk command palette: nomor, nama perkara, dan pihak.
        if (typeof q === 'string' && q.trim()) {
            const needle = `%${q.trim().replace(/[%_\\]/g, '')}%`;
            conditions.push('(nomor_perkara LIKE ? OR nama_perkara LIKE ? OR para_pihak LIKE ?)');
            params.push(needle, needle, needle);
            countParams.push(needle, needle, needle);
        }
        if (conditions.length) {
            query += ' WHERE ' + conditions.join(' AND ');
            countQuery += ' WHERE ' + conditions.join(' AND ');
        }

        query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
        params.push(parseInt(limit), offset);

        const stmt = db.prepare(query);
        let data = stmt.all(...params);

        // Batch-load jadwal summary in one query (eliminates N+1 per-row queries)
        const todayWib = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Jakarta',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date());
        const jadwalMeta = new Map();
        const allJadwal = db.prepare(`
            SELECT nomor_perkara, nomor, tanggal, agenda
            FROM jadwal_sidang
            WHERE nomor IS NOT NULL
            ORDER BY nomor ASC
        `).all();

        for (const j of allJadwal) {
            let meta = jadwalMeta.get(j.nomor_perkara);
            if (!meta) {
                meta = { count: 0, firstNomor: j.nomor, nextTanggal: null, nextAgenda: null };
                jadwalMeta.set(j.nomor_perkara, meta);
            }
            meta.count++;
            if (j.tanggal && /^\d{4}-\d{2}-\d{2}/.test(j.tanggal)) {
                const iso = j.tanggal.slice(0, 10);
                if (iso >= todayWib && (!meta.nextTanggal || iso < meta.nextTanggal)) {
                    meta.nextTanggal = iso;
                    meta.nextAgenda = j.agenda || null;
                }
            }
        }

        data = data.map(perkara => {
            const meta = jadwalMeta.get(perkara.nomor_perkara);
            const isFirstSidang = Boolean(meta && meta.count > 0 && meta.firstNomor === 1);
            return {
                ...perkara,
                first_sidang_soon: isFirstSidang,
                sidang_count: meta?.count || 0,
                next_sidang_tanggal: meta?.nextTanggal || null,
                next_sidang_agenda: meta?.nextAgenda || null
            };
        });

        const countStmt = db.prepare(countQuery);
        const countResult = countStmt.get(...countParams);
        const total = countResult.total;

        res.json({
            data,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / parseInt(limit))
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get perkara by date range
app.get('/api/perkara/range', (req, res) => {
    console.log('[RANGE] Called!');
    try {
        const { start_date, end_date, jenis_perkara } = req.query;

        let query = 'SELECT * FROM perkara WHERE tanggal_putus IS NOT NULL';
        const params = [];

        if (start_date && end_date) {
            query += ' AND date(tanggal_putus) BETWEEN date(?) AND date(?)';
            params.push(start_date, end_date);
        }

        if (jenis_perkara) {
            query += ' AND jenis_perkara = ?';
            params.push(jenis_perkara);
        }

        query += ' ORDER BY tanggal_putus ASC';

        const stmt = db.prepare(query);
        const data = stmt.all(...params);
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Test route for debugging
app.get('/api/immediate-test', (req, res) => {
    console.log('[IMMEDIATE-TEST] Called!');
    res.json({ message: 'Immediate test works!', timestamp: Date.now() });
});

// SIPP Router - MUST come before /api/perkara/:id
app.use('/api/perkara/sipp', sippRoutes);
app.use('/api/sicepu', createSiCepuRouter(sicepuService, whatsappService, runFullSync));

// Inline SIPP status endpoint
app.get('/api/perkara/sipp/status', (req, res) => {
    console.log('[SIPP-STATUS] Called!');
    try {
        const stmt = db.prepare(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN sipp_synced = 1 THEN 1 ELSE 0 END) as sipp_synced,
                MAX(sipp_last_sync) as last_sync
            FROM perkara
        `);
        const stats = stmt.get();
        res.json(stats);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// SSE endpoint for sync progress
app.get('/api/perkara/sipp/progress', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    // Send current progress immediately
    res.write(`data: ${JSON.stringify(syncProgress)}\n\n`);

    // Keep connection open and send updates
    const interval = setInterval(() => {
        res.write(`data: ${JSON.stringify(syncProgress)}\n\n`);
    }, 500);

    req.on('close', () => {
        clearInterval(interval);
    });
});

// Manual sync endpoint
app.post('/api/perkara/sipp/sync', async (req, res) => {
    try {
        const result = await runFullSync();
        if (!result) {
            return res.status(429).json({
                success: false,
                error: 'Sync already in progress',
                current: syncProgress.current,
                message: syncProgress.message
            });
        }
        res.json(result);
    } catch (error) {
        console.error('[SIPP] Full database sync error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Get jadwal sidang for a perkara
app.get('/api/perkara/sipp/jadwal/:nomor', async (req, res) => {
    console.log('[SIPP-JADWAL] Called for:', req.params.nomor);
    try {
        const nomorPerkara = decodeURIComponent(req.params.nomor);
        // Real rows and empty-result sentinels both mark a cached snapshot.
        const hasCacheEntry = db.prepare(
            'SELECT 1 FROM jadwal_sidang WHERE nomor_perkara = ? LIMIT 1'
        ).get(nomorPerkara);

        if (hasCacheEntry) {
            const cached = db.prepare(`
                SELECT nomor, tanggal, jam, agenda, ruangan,
                       alasan_ditunda AS alasanDitunda
                FROM jadwal_sidang
                WHERE nomor_perkara = ? AND nomor IS NOT NULL
                ORDER BY id
            `).all(nomorPerkara);

            return res.json({
                nomor_perkara: nomorPerkara,
                jadwal: cached,
                cached: true
            });
        }

        const jadwal = await sippService.fetchJadwalSidang(nomorPerkara);
        res.json({
            nomor_perkara: nomorPerkara,
            jadwal,
            cached: false
        });
    } catch (error) {
        console.error('[SIPP] Jadwal error:', error.message);
        res.status(500).json({
            error: error.message
        });
    }
});

// Force refresh jadwal sidang from the live SIPP database.
app.post('/api/perkara/sipp/jadwal/:nomor/refresh', async (req, res) => {
    const nomorPerkara = decodeURIComponent(req.params.nomor);
    console.log('[SIPP-JADWAL-REFRESH] Called for:', nomorPerkara);
    try {
        await sippService.fetchAndCacheJadwal(nomorPerkara);

        const cached = db.prepare(`
            SELECT nomor, tanggal, jam, agenda, ruangan,
                   alasan_ditunda AS alasanDitunda
            FROM jadwal_sidang
            WHERE nomor_perkara = ? AND nomor IS NOT NULL
            ORDER BY id
        `).all(nomorPerkara);

        res.json({
            nomor_perkara: nomorPerkara,
            jadwal: cached,
            cached: true,
            refreshed: true
        });
    } catch (error) {
        console.error('[SIPP-JADWAL-REFRESH] error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Get putusan for a perkara
app.get('/api/perkara/sipp/putusan/:nomor', async (req, res) => {
    console.log('[SIPP-PUTUSAN] Called for:', req.params.nomor);
    const nomorPerkara = decodeURIComponent(req.params.nomor);
    const cached = getPutusanCache(db, nomorPerkara);

    if (cached) {
        return res.json({
            nomor_perkara: nomorPerkara,
            putusan: cached,
            cached: true
        });
    }

    try {
        await sippService.fetchAndCachePutusan(nomorPerkara);

        res.json({
            nomor_perkara: nomorPerkara,
            putusan: getPutusanCache(db, nomorPerkara),
            cached: false
        });
    } catch (error) {
        console.error('[SIPP-PUTUSAN] error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Force refresh putusan from the live SIPP database.
app.post('/api/perkara/sipp/putusan/:nomor/refresh', async (req, res) => {
    const nomorPerkara = decodeURIComponent(req.params.nomor);
    console.log('[SIPP-PUTUSAN-REFRESH] Called for:', nomorPerkara);
    try {
        await sippService.fetchAndCachePutusan(nomorPerkara);

        res.json({
            nomor_perkara: nomorPerkara,
            putusan: getPutusanCache(db, nomorPerkara),
            cached: true,
            refreshed: true
        });
    } catch (error) {
        console.error('[SIPP-PUTUSAN-REFRESH] error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

function parseSippRegisterDate(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    // ISO YYYY-MM-DD (optionally followed by time) — parse as local calendar date to avoid UTC offset shift
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(s);
    if (iso) {
        const yr = Number(iso[1]);
        const mo = Number(iso[2]) - 1;
        const dy = Number(iso[3]);
        const d = new Date(yr, mo, dy);
        return (d.getFullYear() === yr && d.getMonth() === mo && d.getDate() === dy) ? d : null;
    }
    // DD-MM-YYYY or DD/MM/YYYY
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
    if (dmy) {
        const dy = Number(dmy[1]);
        const mo = Number(dmy[2]) - 1;
        const yr = Number(dmy[3]);
        const d = new Date(yr, mo, dy);
        return (d.getFullYear() === yr && d.getMonth() === mo && d.getDate() === dy) ? d : null;
    }
    const monthMap = {
        jan: 0, feb: 1, peb: 1, mar: 2, apr: 3, mei: 4, may: 4, jun: 5,
        jul: 6, agu: 7, ags: 7, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, nop: 10, des: 11, dec: 11
    };
    const normalized = s.replace(/\./g, '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
    const textMatch = /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(normalized);
    if (!textMatch) return null;
    const dy = parseInt(textMatch[1], 10);
    const mon = monthMap[textMatch[2].toLowerCase().slice(0, 3)];
    const yr = parseInt(textMatch[3], 10);
    if (mon === undefined || Number.isNaN(dy) || Number.isNaN(yr)) return null;
    const d = new Date(yr, mon, dy);
    return (d.getFullYear() === yr && d.getMonth() === mon && d.getDate() === dy) ? d : null;
}

// Trend pendaftaran per minggu (last N weeks, max 52)
app.get('/api/perkara/trend', (req, res) => {
    try {
        const weeks = Math.max(1, Math.min(52, parseInt(req.query.weeks) || 8));
        const rows = db.prepare(`
            SELECT jenis_perkara, sipp_tanggal_register
            FROM perkara
            WHERE sipp_tanggal_register IS NOT NULL AND sipp_tanggal_register != ''
        `).all();

        const now = new Date();
        const weekMs = 7 * 24 * 60 * 60 * 1000;
        const buckets = Array.from({ length: weeks }, () => ({ pidana: 0, perdata: 0 }));

        for (const r of rows) {
            const d = parseSippRegisterDate(r.sipp_tanggal_register);
            if (!d) continue;
            const diff = now - d;
            if (diff < 0) continue;
            const weekIdx = Math.floor(diff / weekMs);
            if (weekIdx >= weeks) continue;
            const bucketIdx = weeks - 1 - weekIdx;
            if (r.jenis_perkara === 'Pidana') buckets[bucketIdx].pidana++;
            else if (r.jenis_perkara === 'Perdata') buckets[bucketIdx].perdata++;
        }

        const result = buckets.map((b, i) => ({
            week: `W${i + 1}`,
            pidana: b.pidana,
            perdata: b.perdata
        }));
        res.json(result);
    } catch (error) {
        console.error('[TREND] error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Trend pendaftaran per bulan (monthly trend for a specific year)
app.get('/api/perkara/trend/monthly', (req, res) => {
    try {
        const year = parseInt(req.query.year) || new Date().getFullYear();
        const rows = db.prepare(`
            SELECT jenis_perkara, sipp_tanggal_register
            FROM perkara
            WHERE sipp_tanggal_register IS NOT NULL AND sipp_tanggal_register != ''
        `).all();

        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        const buckets = Array.from({ length: 12 }, () => ({ pidana: 0, perdata: 0, perikanan: 0 }));

        for (const r of rows) {
            const d = parseSippRegisterDate(r.sipp_tanggal_register);
            if (!d) continue;
            if (d.getFullYear() !== year) continue;
            const monthIdx = d.getMonth();
            if (monthIdx < 0 || monthIdx > 11) continue;
            if (r.jenis_perkara === 'Pidana') buckets[monthIdx].pidana++;
            else if (r.jenis_perkara === 'Perdata') buckets[monthIdx].perdata++;
            else if (r.jenis_perkara === 'Perikanan') buckets[monthIdx].perikanan++;
        }

        const result = buckets.map((b, i) => ({
            month: monthNames[i],
            monthIndex: i + 1,
            pidana: b.pidana,
            perdata: b.perdata,
            perikanan: b.perikanan,
            total: b.pidana + b.perdata + b.perikanan
        }));
        res.json(result);
    } catch (error) {
        console.error('[TREND-MONTHLY] error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Trend pendaftaran per tahun (yearly trend for all years)
app.get('/api/perkara/trend/yearly', (req, res) => {
    try {
        const rows = db.prepare(`
            SELECT jenis_perkara, tahun_masuk
            FROM perkara
            WHERE tahun_masuk IS NOT NULL
        `).all();

        // Get all unique years, sorted
        const yearSet = new Set();
        for (const r of rows) {
            if (r.tahun_masuk) yearSet.add(r.tahun_masuk);
        }
        const years = Array.from(yearSet).sort((a, b) => a - b);

        // Initialize buckets for each year
        const buckets = {};
        for (const yr of years) {
            buckets[yr] = { pidana: 0, perdata: 0, perikanan: 0 };
        }

        // Fill buckets
        for (const r of rows) {
            const yr = r.tahun_masuk;
            if (!buckets[yr]) continue;
            if (r.jenis_perkara === 'Pidana') buckets[yr].pidana++;
            else if (r.jenis_perkara === 'Perdata') buckets[yr].perdata++;
            else if (r.jenis_perkara === 'Perikanan') buckets[yr].perikanan++;
        }

        const result = years.map(yr => ({
            year: String(yr),
            pidana: buckets[yr].pidana,
            perdata: buckets[yr].perdata,
            perikanan: buckets[yr].perikanan
        }));
        res.json(result);
    } catch (error) {
        console.error('[TREND-YEARLY] error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Get perkara by ID - MUST be last
app.get('/api/perkara/:id', (req, res) => {
    console.log('[PERKARA-ID] Called with id:', req.params.id);
    try {
        const stmt = db.prepare('SELECT * FROM perkara WHERE id = ?');
        const data = stmt.get(req.params.id);
        if (!data) {
            return res.status(404).json({ error: 'Perkara not found' });
        }
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Create perkara
app.post('/api/perkara', (req, res) => {
    try {
        const { nama_perkara, nomor_perkara, para_pihak, tahun_masuk, tanggal_putus, keterangan, jenis_perkara } = req.body ?? {};

        const stmt = db.prepare(`
            INSERT INTO perkara (nama_perkara, nomor_perkara, para_pihak, tahun_masuk, tanggal_putus, keterangan, jenis_perkara)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `);

        const result = stmt.run(nama_perkara, nomor_perkara, para_pihak, tahun_masuk, tanggal_putus || null, keterangan || null, jenis_perkara);

        const newPerkara = db.prepare('SELECT * FROM perkara WHERE id = ?').get(result.lastInsertRowid);
        res.status(201).json(newPerkara);
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT') {
            return res.status(400).json({ error: 'Nomor perkara sudah ada' });
        }
        res.status(500).json({ error: error.message });
    }
});

// Update perkara
app.put('/api/perkara/:id', (req, res) => {
    try {
        const { nama_perkara, nomor_perkara, para_pihak, tahun_masuk, tanggal_putus, keterangan, jenis_perkara } = req.body ?? {};

        const stmt = db.prepare(`
            UPDATE perkara
            SET nama_perkara = ?, nomor_perkara = ?, para_pihak = ?, tahun_masuk = ?,
                tanggal_putus = ?, keterangan = ?, jenis_perkara = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `);

        const result = stmt.run(nama_perkara, nomor_perkara, para_pihak, tahun_masuk, tanggal_putus || null, keterangan || null, jenis_perkara, req.params.id);

        if (result.changes === 0) {
            return res.status(404).json({ error: 'Perkara not found' });
        }

        const updatedPerkara = db.prepare('SELECT * FROM perkara WHERE id = ?').get(req.params.id);
        res.json(updatedPerkara);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Delete perkara
app.delete('/api/perkara/:id', (req, res) => {
    try {
        const stmt = db.prepare('DELETE FROM perkara WHERE id = ?');
        const result = stmt.run(req.params.id);

        if (result.changes === 0) {
            return res.status(404).json({ error: 'Perkara not found' });
        }

        res.json({ message: 'Perkara deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ========================
// LAPORAN EXPORT ROUTES
// ========================

app.get('/api/laporan/bulanan/:jenis', (req, res) => {
    try {
        const { jenis } = req.params;
        const bulan  = parseInt(req.query.bulan);
        const tahun  = parseInt(req.query.tahun);
        const format = (req.query.format || 'docx').toLowerCase();
        const end = req.query.end || '';

        if (!bulan || bulan < 1 || bulan > 12)
            return res.status(400).json({ error: 'bulan harus 1-12' });
        if (!tahun || tahun < 2020 || tahun > 2100)
            return res.status(400).json({ error: 'tahun tidak valid' });
        let period;
        try {
            period = resolveMonthlyReportPeriod(bulan, tahun, end);
        } catch (err) {
            return res.status(400).json({ error: err.message });
        }

        const BULAN_NAMES = ['Januari','Februari','Maret','April','Mei','Juni',
                             'Juli','Agustus','September','Oktober','November','Desember'];
        const bulanNama    = BULAN_NAMES[bulan - 1];
        const jenisCapital = jenis.charAt(0).toUpperCase() + jenis.slice(1).toLowerCase();

        const docxBuf = generateLaporanBulanan(db, jenisCapital, bulan, tahun, { end });

        if (format === 'pdf') {
            const pdfBuf  = convertDocxToPdf(docxBuf);
            const filename = buildMonthlyReportFilename({ jenis: jenisCapital, bulan, tahun, extension: 'pdf' });
            createReportHistory(db, {
                tipe: 'bulanan',
                jenis: jenisCapital,
                periode_label: end ? `${bulanNama} ${tahun} s.d. ${period.endIso}` : `${bulanNama} ${tahun}`,
                bulan,
                tahun,
                format: 'pdf',
                filename
            });
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            return res.send(pdfBuf);
        }

        const filename = buildMonthlyReportFilename({ jenis: jenisCapital, bulan, tahun, extension: 'docx' });
        createReportHistory(db, {
            tipe: 'bulanan',
            jenis: jenisCapital,
            periode_label: end ? `${bulanNama} ${tahun} s.d. ${period.endIso}` : `${bulanNama} ${tahun}`,
            bulan,
            tahun,
            format: 'docx',
            filename
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(docxBuf);
    } catch (err) {
        console.error('[LAPORAN] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/laporan/mingguan/:jenis', (req, res) => {
    try {
        const { jenis }  = req.params
        const { start, end, format = 'docx' } = req.query

        if (!start || !end) return res.status(400).json({ error: 'start dan end wajib diisi' })

        const BULAN_NAMES = ['Januari','Februari','Maret','April','Mei','Juni',
                             'Juli','Agustus','September','Oktober','November','Desember']
        const jenisCapital = jenis.charAt(0).toUpperCase() + jenis.slice(1).toLowerCase()
        const startDate    = new Date(start)
        const bulanNama    = BULAN_NAMES[startDate.getMonth()]
        const tahun        = startDate.getFullYear()

        const docxBuf  = generateLaporanMingguanGabungan(db, jenisCapital, start, end)
        const periodeLabel = `${start} s.d. ${end}`

        if (format === 'pdf') {
            const pdfBuf = convertDocxToPdf(docxBuf)
            const filename = buildWeeklyReportFilename({ jenis: jenisCapital, start, end, tahun, extension: 'pdf' })
            createReportHistory(db, {
                tipe: 'mingguan',
                jenis: jenisCapital,
                periode_label: periodeLabel,
                start_date: start,
                end_date: end,
                format: 'pdf',
                filename
            })
            res.setHeader('Content-Type', 'application/pdf')
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
            return res.send(pdfBuf)
        }

        const filename = buildWeeklyReportFilename({ jenis: jenisCapital, start, end, tahun, extension: 'docx' })
        createReportHistory(db, {
            tipe: 'mingguan',
            jenis: jenisCapital,
            periode_label: periodeLabel,
            start_date: start,
            end_date: end,
            format: 'docx',
            filename
        })
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
        res.send(docxBuf)
    } catch (err) {
        console.error('[LAPORAN-MINGGUAN] Error:', err.message)
        res.status(500).json({ error: err.message })
    }
})

if (frontendDir) {
    app.use(express.static(frontendDir));
    app.get(/^\/(?:data|realisasi-anggaran|monitor-sinkron|monitoring-eis|si-cepu|bulanan(?:\/[^/]+)?|mingguan(?:\/[^/]+)?|kasir(?:\/[^/]+)?)\/?$/, (req, res) => {
        res.sendFile(path.join(frontendDir, 'index.html'));
    });
}

// Error handler (should be last)
app.use((err, req, res, next) => {
    console.error('[ERROR] Unhandled error:', err);
    res.status(500).json({ error: err.message });
});

// 404 handler
app.use((req, res) => {
    console.log('[404] Route not found:', req.method, req.url);
    res.status(404).json({ error: 'Not found', path: req.url });
});

// ========================
// AUTO-SYNC CRON JOB (Tiap 10 Menit)
// ========================
function refreshMonthlyEis({ force = false } = {}) {
    return eisOfficial.refresh(currentEisPeriod(), { force }).catch(error => {
        console.error('[EIS] Refresh error:', error.name || error.message);
    });
}

let sicepuSyncRunning = false;
let dashboardSyncRunning = false;
let anggaranSyncRunning = false;
let lastEisAutoRefreshMs = 0;

async function runAdaptiveAutoSync() {
    const now = new Date();
    const today = todayJakarta(now);
    const hhmm = currentTimeJakarta(now);
    const minute = Number(hhmm.slice(3, 5));
    const isEffWorkday = sicepuService.isEffectiveWorkday(today);
    const isWorkWindow = isEffWorkday && hhmm >= '07:00' && hhmm <= '17:30';
    const isPeakWindow = isEffWorkday && hhmm >= '14:30' && hhmm <= '16:30';

    const shouldRunSiCepu = sicepuEnabled && isEffWorkday && (isPeakWindow ? minute % 5 === 0 : (isWorkWindow && minute % 10 === 0));
    const shouldRunDashboard = (backgroundEnabled || eisBackgroundEnabled) && (isWorkWindow ? minute % 10 === 0 : minute % 30 === 0);
    const shouldRunAnggaran = backgroundEnabled && (isWorkWindow ? minute % 10 === 0 : minute % 30 === 0);

    if (shouldRunAnggaran && !anggaranSyncRunning) {
        anggaranSyncRunning = true;
        void anggaranService.syncFromDrive({ force: false })
            .catch(error => console.error('[ANGGARAN-CRON] Gagal sinkron Drive:', error.message))
            .finally(() => { anggaranSyncRunning = false; });
    }

    // #13 Separate mutexes so Si Cepu check never waits behind a slow full Dashboard sync
    if (shouldRunSiCepu && !sicepuSyncRunning) {
        sicepuSyncRunning = true;
        void (async () => {
            try {
                const config = sicepuService.getConfig();
                if (config.enabled) {
                    await sicepuService.runCheck({ trigger: 'cron', now });
                }
            } catch (error) {
                console.error('[SiCepu-Cron] Gagal sinkron adaptif:', error.message);
            } finally {
                sicepuSyncRunning = false;
            }
        })();
    }

    if (shouldRunDashboard && !dashboardSyncRunning) {
        dashboardSyncRunning = true;
        try {
            let eisPromise = null;
            if (eisBackgroundEnabled && (now.getTime() - lastEisAutoRefreshMs >= 9 * 60 * 1000)) {
                lastEisAutoRefreshMs = now.getTime();
                eisPromise = refreshMonthlyEis({ force: true });
            }
            if (backgroundEnabled) {
                try {
                    const syncResult = await runFullSync();
                    if (!syncResult) console.log('[AUTO-SYNC] Melewati sinkron SIPP penuh: sedang berjalan');
                } catch (error) {
                    console.error('[AUTO-SYNC] Full database sync error:', error.message);
                }
            }
            if (eisPromise) {
                await eisPromise;
            }
        } finally {
            dashboardSyncRunning = false;
        }
    }
}

if (backgroundEnabled || eisBackgroundEnabled || sicepuEnabled) {
    cron.schedule('*/5 * * * *', runAdaptiveAutoSync, { timezone: 'Asia/Jakarta' });
    console.log('[AUTO-SYNC] Adaptif WIB aktif (5m puncak 14:30-16:30, 10m jam kerja, 30m luar jam/libur; Si Cepu libur otomatis saat tanggal merah/cuti bersama)');
}

if (sicepuEnabled) {
    let sicepuAlarmTickRunning = false;
    cron.schedule('* * * * *', async () => {
        if (sicepuAlarmTickRunning) return;
        sicepuAlarmTickRunning = true;
        try {
            const now = new Date();
            const today = todayJakarta(now);
            // Hard holiday / cuti bersama / weekend gate — nothing automatic fires on off-days
            if (isHoliday(today) || !sicepuService.isEffectiveWorkday(today)) return;
            await sicepuService.checkWaOfflineFallbackAlert(now);
            await sicepuService.prewarmUpcomingSlots(now);
            await sicepuService.checkScheduledSlots(now);
            await sicepuService.maybeSendMondayHealthDigest(now);
            // #15 Throttle heavier disk/network health checks to every 10 minutes
            if (now.getMinutes() % 10 === 0) {
                await sicepuService.checkSyncMonitorHealth({ syncReportsDir: syncReports, fetchMisStatus: fetchMisSyncStatus, now });
                await sicepuService.suggestUntaggedStaffMatches(now);
            }
        } catch (error) {
            console.error('[SiCepu-Alarm] Gagal evaluasi jadwal alarm:', error.message);
        } finally {
            sicepuAlarmTickRunning = false;
        }
    }, { timezone: 'Asia/Jakarta' });

    cron.schedule('0 3 * * 0', () => {
        try {
            const res = sicepuService.runWeeklyHousekeeping(new Date());
            console.log('[SiCepu-Housekeeping] Mingguan selesai:', JSON.stringify(res));
        } catch (error) {
            console.error('[SiCepu-Housekeeping] Gagal:', error.message);
        }
    }, { timezone: 'Asia/Jakarta' });

    console.log('[SiCepu] Evaluator alarm WA aktif (libur/cuti bersama/akhir pekan otomatis senyap) + housekeeping Minggu 03:00 WIB');
}

// Start server
const httpServer = app.listen(PORT, '127.0.0.1', () => {
    console.log(`Server running on http://127.0.0.1:${PORT}`);
    console.log(`Database: ${dbPath}`);
    if (eisBackgroundEnabled) refreshMonthlyEis();
    if (!anggaranService.hasAnyData() || backgroundEnabled) {
        anggaranService.syncFromDrive({ allYears: !anggaranService.hasAnyData() })
            .then(res => console.log(`[ANGGARAN] Sinkron awal selesai: ${res.filesDownloaded} file diproses, ${res.filesSkipped} dilewati`))
            .catch(err => console.warn('[ANGGARAN] Sinkron awal gagal:', err.message));
    }
    if (sicepuEnabled) {
        warmUpCardRenderer()
            .then(info => console.log(`[SiCepu-PNG] WASM & ${info.fontsLoaded} font TTF siap di memori`))
            .catch(err => console.warn('[SiCepu-PNG] Warm-up gagal:', err.message));
        whatsappService.autoResumeIfAuthenticated().catch(error => {
            console.error('[SiCepu-WA] Auto-resume gagal:', error.message);
        });
    }
});

let shuttingDown = false;
async function shutdownGracefully(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SERVER] Menerima ${signal}, menutup koneksi dengan aman (sesi WA tetap tersimpan)...`);
    const forceExit = setTimeout(() => process.exit(0), 3000);
    if (typeof forceExit.unref === 'function') forceExit.unref();
    try {
        if (sicepuEnabled) {
            await whatsappService.disconnect();
        }
    } catch (err) {
        console.error('[SiCepu-WA] Gagal menutup socket WA saat shutdown:', err.message);
    }
    httpServer.close(() => process.exit(0));
}
process.once('SIGTERM', () => { void shutdownGracefully('SIGTERM'); });
process.once('SIGINT', () => { void shutdownGracefully('SIGINT'); });
