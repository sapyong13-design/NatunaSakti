const crypto = require('node:crypto');
const { MONTH_NAMES_ID, combineDipaSections, parseLraPdf } = require('../lib/anggaranPdfParser');

const DEFAULT_FOLDER_ID = '1loTSN-hPkaIbE5XIOHDFcldUwbDjOn-X';
const MONTH_SHORT_ID = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function parseEmbeddedFolderEntries(html) {
    const entries = [];
    const re = /id="entry-([^"]+)"[\s\S]*?href="([^"]+)"[\s\S]*?flip-entry-title">([^<]+)<(?:[\s\S]*?flip-entry-last-modified">([^<]*)<)?/g;
    let m;
    while ((m = re.exec(String(html || ''))) !== null) {
        const href = decodeHtmlEntities(m[2]);
        entries.push({
            id: m[1].trim(),
            href,
            title: decodeHtmlEntities(m[3]).trim(),
            modified: decodeHtmlEntities(m[4] || '').trim(),
            isFolder: href.includes('/folders/')
        });
    }
    return entries;
}

function buildTopGroups(dipaSection) {
    const rows = Array.isArray(dipaSection?.rows) ? dipaSection.rows : [];
    if (rows.length === 0) return [];
    const totalPagu = Number(dipaSection?.summary?.pagu || 0);
    const suboutputs = rows.filter(r => r.level === 'suboutput');
    const source = suboutputs.length >= 2 ? suboutputs : rows.filter(r => r.level === 'komponen');
    return [...source]
        .sort((a, b) => Number(b.pagu || 0) - Number(a.pagu || 0))
        .slice(0, 8)
        .map(r => ({
            code: r.code,
            dipaKode: dipaSection?.kode || '',
            level: r.level,
            uraian: r.uraian,
            pagu: r.pagu,
            shareOfDipaPct: totalPagu > 0 ? Number(((Number(r.pagu || 0) / totalPagu) * 100).toFixed(2)) : 0,
            realisasiBulanIni: r.realisasiBulanIni,
            realisasiSd: r.realisasiSd,
            sisa: r.sisa,
            persen: r.persen
        }));
}

function buildInsights(dipaSection) {
    const rows = Array.isArray(dipaSection?.rows) ? dipaSection.rows : [];
    const items = rows.filter(r => r.level === 'item');
    const activeMonthItems = items.filter(r => r.realisasiBulanIni > 0).length;
    const zeroRealizationItems = items.filter(r => r.pagu > 0 && r.realisasiSd === 0).length;
    const highRealizationItems = items.filter(r => r.pagu > 0 && r.persen >= 90 && r.persen <= 100).length;
    const overPaguItems = items.filter(r => r.sisa < 0 || r.persen > 100).length;
    const topSpenders = [...items]
        .filter(r => r.realisasiSd > 0)
        .sort((a, b) => b.realisasiSd - a.realisasiSd)
        .slice(0, 5)
        .map(r => ({ code: r.code, uraian: r.uraian, realisasiSd: r.realisasiSd, pagu: r.pagu, persen: r.persen }));
    const topMonthlySpenders = [...items]
        .filter(r => r.realisasiBulanIni > 0)
        .sort((a, b) => b.realisasiBulanIni - a.realisasiBulanIni)
        .slice(0, 5)
        .map(r => ({ code: r.code, uraian: r.uraian, realisasiBulanIni: r.realisasiBulanIni, persen: r.persen }));
    return {
        totalItems: items.length,
        activeMonthItems,
        zeroRealizationItems,
        highRealizationItems,
        overPaguItems,
        topSpenders,
        topMonthlySpenders
    };
}

class AnggaranService {
    constructor({
        db,
        folderId = process.env.ANGGARAN_DRIVE_FOLDER_ID || DEFAULT_FOLDER_ID,
        fetchFn = null,
        logger = console
    } = {}) {
        if (!db) throw new Error('db wajib diisi untuk AnggaranService');
        this.db = db;
        this.folderId = folderId;
        this.fetchFn = typeof fetchFn === 'function' ? fetchFn : (...args) => globalThis.fetch(...args);
        this.logger = logger;
        this.syncInFlight = null;
        this._ensureSchema();
    }

    _ensureSchema() {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS anggaran_files (
                file_id TEXT PRIMARY KEY,
                folder_id TEXT,
                folder_year INTEGER,
                filename TEXT NOT NULL,
                drive_url TEXT,
                tahun INTEGER NOT NULL,
                bulan INTEGER NOT NULL,
                is_annual_summary INTEGER NOT NULL DEFAULT 0,
                period_start_month INTEGER,
                period_end_month INTEGER,
                format TEXT,
                content_sha1 TEXT,
                parsed_json TEXT NOT NULL,
                synced_at TEXT NOT NULL,
                error TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_anggaran_period
                ON anggaran_files(tahun, bulan, is_annual_summary);

            CREATE TABLE IF NOT EXISTS anggaran_sync_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        `);
    }

    _setMeta(key, value) {
        this.db.prepare(
            `INSERT INTO anggaran_sync_meta (key, value, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).run(key, String(value ?? ''), new Date().toISOString());
    }

    getSyncMeta() {
        const rows = this.db.prepare('SELECT key, value, updated_at FROM anggaran_sync_meta').all();
        const map = {};
        for (const r of rows) map[r.key] = r.value;
        const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM anggaran_files').get();
        return {
            folderId: this.folderId,
            folderUrl: `https://drive.google.com/drive/folders/${this.folderId}`,
            lastSyncAt: map.last_sync_at || null,
            lastSyncStatus: map.last_sync_status || 'idle',
            lastSyncError: map.last_sync_error || null,
            lastFilesScanned: Number(map.last_files_scanned || 0),
            lastFilesParsed: Number(map.last_files_parsed || 0),
            totalFilesCached: Number(countRow?.cnt || 0),
            syncInProgress: Boolean(this.syncInFlight)
        };
    }

    hasAnyData() {
        const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM anggaran_files').get();
        return Number(row?.cnt || 0) > 0;
    }

    async listDriveFolder(folderId) {
        const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
        const res = await this.fetchFn(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 NatunaSakti/1.0' },
            signal: AbortSignal.timeout(20000)
        });
        if (!res.ok) {
            throw new Error(`Gagal membaca folder Google Drive (HTTP ${res.status}).`);
        }
        const html = await res.text();
        return parseEmbeddedFolderEntries(html);
    }

    async downloadDriveFile(fileId) {
        const url = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
        const res = await this.fetchFn(url, {
            redirect: 'follow',
            headers: { 'User-Agent': 'Mozilla/5.0 NatunaSakti/1.0' },
            signal: AbortSignal.timeout(30000)
        });
        if (!res.ok) {
            throw new Error(`Gagal mengunduh file Drive ${fileId} (HTTP ${res.status}).`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.subarray(0, 5).toString('latin1').startsWith('%PDF-')) {
            throw new Error(`File ${fileId} bukan PDF valid atau dibatasi akses Google Drive.`);
        }
        return buf;
    }

    async syncFromDrive({ force = false, allYears = false } = {}) {
        if (this.syncInFlight) return this.syncInFlight;

        this.syncInFlight = (async () => {
            const startedAt = new Date().toISOString();
            const errors = [];
            let filesFound = 0;
            let filesDownloaded = 0;
            let filesSkipped = 0;
            const yearsScanned = [];

            try {
                const rootEntries = await this.listDriveFolder(this.folderId);
                const yearFolders = rootEntries
                    .filter(e => e.isFolder && /^20\d{2}$/.test(e.title))
                    .map(e => ({ ...e, year: Number(e.title) }))
                    .sort((a, b) => b.year - a.year);

                const hasCache = this.hasAnyData();
                const foldersToScan = (allYears || !hasCache)
                    ? yearFolders
                    : yearFolders.slice(0, 2);
                const latestYear = yearFolders[0]?.year || null;

                const pdfTargets = [];
                const scannedFolderIds = new Map();
                // Also support PDFs placed directly inside root folder
                const rootLiveIds = new Set();
                for (const entry of rootEntries) {
                    if (!entry.isFolder && /\.pdf$/i.test(entry.title)) {
                        pdfTargets.push({ entry, folderId: this.folderId, folderYear: null });
                        rootLiveIds.add(entry.id);
                    }
                }
                if (rootLiveIds.size > 0) {
                    scannedFolderIds.set(this.folderId, rootLiveIds);
                }
                for (const folder of foldersToScan) {
                    yearsScanned.push(folder.year);
                    try {
                        const children = await this.listDriveFolder(folder.id);
                        const liveIds = new Set();
                        for (const ch of children) {
                            if (!ch.isFolder && /\.pdf$/i.test(ch.title)) {
                                pdfTargets.push({ entry: ch, folderId: folder.id, folderYear: folder.year });
                                liveIds.add(ch.id);
                            }
                        }
                        scannedFolderIds.set(folder.id, liveIds);
                    } catch (err) {
                        errors.push({ scope: `folder:${folder.year}`, message: err.message });
                    }
                }

                filesFound = pdfTargets.length;
                const existingStmt = this.db.prepare('SELECT file_id, content_sha1, format FROM anggaran_files WHERE file_id = ?');
                const upsertStmt = this.db.prepare(
                    `INSERT INTO anggaran_files
                     (file_id, folder_id, folder_year, filename, drive_url, tahun, bulan, is_annual_summary, period_start_month, period_end_month, format, content_sha1, parsed_json, synced_at, error)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                     ON CONFLICT(file_id) DO UPDATE SET
                        folder_id = excluded.folder_id,
                        folder_year = excluded.folder_year,
                        filename = excluded.filename,
                        drive_url = excluded.drive_url,
                        tahun = excluded.tahun,
                        bulan = excluded.bulan,
                        is_annual_summary = excluded.is_annual_summary,
                        period_start_month = excluded.period_start_month,
                        period_end_month = excluded.period_end_month,
                        format = excluded.format,
                        content_sha1 = excluded.content_sha1,
                        parsed_json = excluded.parsed_json,
                        synced_at = excluded.synced_at,
                        error = NULL`
                );

                for (const target of pdfTargets) {
                    const { entry, folderId, folderYear } = target;
                    const existing = existingStmt.get(entry.id);
                    const shouldReFetch =
                        !existing ||
                        (force && (allYears || folderYear === latestYear || folderYear === null));
                    if (!shouldReFetch) {
                        filesSkipped += 1;
                        continue;
                    }
                    try {
                        const pdfBuf = await this.downloadDriveFile(entry.id);
                        filesDownloaded += 1;
                        const sha1 = crypto.createHash('sha1').update(pdfBuf).digest('hex');
                        if (existing && existing.content_sha1 === sha1 && !allYears) {
                            filesSkipped += 1;
                            continue;
                        }
                        const parsed = parseLraPdf(pdfBuf, { filename: entry.title, folderYear });
                        const driveUrl = entry.href || `https://drive.google.com/file/d/${entry.id}/view`;
                        upsertStmt.run(
                            entry.id,
                            folderId,
                            folderYear,
                            entry.title,
                            driveUrl,
                            parsed.tahun,
                            parsed.bulan,
                            parsed.isAnnualSummary ? 1 : 0,
                            parsed.periodStartMonth || parsed.bulan,
                            parsed.periodEndMonth || parsed.bulan,
                            parsed.format,
                            sha1,
                            JSON.stringify(parsed),
                            new Date().toISOString()
                        );
                    } catch (err) {
                        errors.push({ fileId: entry.id, filename: entry.title, message: err.message });
                        this.logger.warn(`[Anggaran] Gagal parse ${entry.title}:`, err.message);
                    }
                }

                let filesRemoved = 0;
                const listFolderRowsStmt = this.db.prepare('SELECT file_id FROM anggaran_files WHERE folder_id = ?');
                const deleteRowStmt = this.db.prepare('DELETE FROM anggaran_files WHERE file_id = ?');
                for (const [folderId, liveIds] of scannedFolderIds.entries()) {
                    if (liveIds.size === 0) continue;
                    const cachedRows = listFolderRowsStmt.all(folderId);
                    for (const row of cachedRows) {
                        if (!liveIds.has(row.file_id)) {
                            deleteRowStmt.run(row.file_id);
                            filesRemoved += 1;
                        }
                    }
                }

                const syncedAt = new Date().toISOString();
                this._setMeta('last_sync_at', syncedAt);
                this._setMeta('last_sync_status', errors.length === 0 ? 'ok' : (filesDownloaded > 0 ? 'partial' : 'error'));
                this._setMeta('last_sync_error', errors.length > 0 ? errors.slice(0, 3).map(e => `${e.filename || e.scope}: ${e.message}`).join(' | ') : '');
                this._setMeta('last_files_scanned', filesFound);
                this._setMeta('last_files_parsed', filesDownloaded);

                return {
                    ok: errors.length === 0,
                    startedAt,
                    syncedAt,
                    yearsScanned,
                    filesFound,
                    filesDownloaded,
                    filesSkipped,
                    filesRemoved,
                    errors
                };
            } catch (err) {
                this._setMeta('last_sync_at', new Date().toISOString());
                this._setMeta('last_sync_status', 'error');
                this._setMeta('last_sync_error', err.message);
                this.logger.error('[Anggaran] Gagal sinkron Drive:', err.message);
                throw err;
            } finally {
                this.syncInFlight = null;
            }
        })();

        return this.syncInFlight;
    }

    _listDedupedMetaRows() {
        const rows = this.db.prepare(
            `SELECT file_id, filename, drive_url, tahun, bulan, is_annual_summary, period_start_month, period_end_month, format, synced_at
             FROM anggaran_files
             ORDER BY tahun DESC, is_annual_summary DESC, bulan DESC, CASE WHEN format = 'sakti_detail' THEN 0 ELSE 1 END ASC, synced_at DESC`
        ).all();

        const byKey = new Map();
        for (const r of rows) {
            const key = `${r.tahun}:${r.is_annual_summary ? 'annual' : r.bulan}`;
            if (!byKey.has(key)) byKey.set(key, r);
        }
        return Array.from(byKey.values());
    }

    _resolvePeriodRow({ tahun = null, bulan = null, annual = false } = {}) {
        const metaRows = this._listDedupedMetaRows();
        if (metaRows.length === 0) return { metaRows, selected: null };

        const reqYear = tahun !== null && tahun !== '' ? Number(tahun) : null;
        const availableYears = Array.from(new Set(metaRows.map(r => r.tahun))).sort((a, b) => b - a);
        const selectedYear = (reqYear && availableYears.includes(reqYear)) ? reqYear : availableYears[0];
        const yearRows = metaRows.filter(r => r.tahun === selectedYear);

        let selected = null;
        if (annual) {
            selected = yearRows.find(r => r.is_annual_summary === 1) || null;
        }
        if (!selected && bulan !== null && bulan !== '') {
            const reqMonth = Number(bulan);
            selected = yearRows.find(r => r.is_annual_summary === 0 && r.bulan === reqMonth) || null;
        }
        if (!selected) {
            // Prefer latest monthly SAKTI detail; if year only has OMSPAN, prefer annual summary if available else latest month
            const latestSakti = yearRows.find(r => r.is_annual_summary === 0 && r.format === 'sakti_detail');
            const annualRow = yearRows.find(r => r.is_annual_summary === 1);
            const latestMonth = yearRows.find(r => r.is_annual_summary === 0);
            selected = latestSakti || annualRow || latestMonth || yearRows[0];
        }
        return { metaRows, availableYears, selectedYear, yearRows, selected };
    }

    getOverview({ tahun = null, bulan = null, annual = false } = {}) {
        const { metaRows, availableYears = [], selectedYear = null, yearRows = [], selected } = this._resolvePeriodRow({ tahun, bulan, annual });
        const syncMeta = this.getSyncMeta();

        if (!selected) {
            return {
                hasData: false,
                selectedYear: null,
                selectedPeriod: null,
                availableYears: [],
                availablePeriods: [],
                combined: null,
                dipa01: null,
                dipa03: null,
                monthlyTrend: [],
                syncMeta
            };
        }

        const fullRow = this.db.prepare('SELECT parsed_json, filename, drive_url, synced_at FROM anggaran_files WHERE file_id = ?').get(selected.file_id);
        const parsed = JSON.parse(fullRow.parsed_json);

        const availablePeriods = [...yearRows]
            .sort((a, b) => {
                if (a.is_annual_summary !== b.is_annual_summary) return b.is_annual_summary - a.is_annual_summary;
                return a.bulan - b.bulan;
            })
            .map(r => ({
                fileId: r.file_id,
                tahun: r.tahun,
                bulan: r.bulan,
                isAnnualSummary: Boolean(r.is_annual_summary),
                label: r.is_annual_summary ? `Tahunan ${r.tahun}` : `${MONTH_NAMES_ID[r.bulan] || r.bulan} ${r.tahun}`,
                shortLabel: r.is_annual_summary ? 'Tahunan' : (MONTH_SHORT_ID[r.bulan] || String(r.bulan)),
                format: r.format,
                driveUrl: r.drive_url,
                filename: r.filename
            }));

        // Build monthly trend for selected year (ordered Jan..Des)
        const monthlyTrend = this._buildMonthlyTrend(yearRows);

        const shapeDipaCard = sec => ({
            kode: sec.kode,
            satker: sec.satker,
            nama: sec.nama,
            unit: sec.unit,
            label: sec.label,
            detailLevel: sec.detailLevel,
            summary: sec.summary,
            byJenisBelanja: sec.byJenisBelanja,
            omspanBreakdown: sec.omspanBreakdown || null,
            itemCount: Array.isArray(sec.rows) ? sec.rows.filter(r => r.level === 'item').length : 0,
            insights: buildInsights(sec),
            topGroups: buildTopGroups(sec)
        });

        const baseCombined = parsed.combined || combineDipaSections(parsed.dipa01, parsed.dipa03);
        const combinedRows = [
            ...(Array.isArray(parsed.dipa01?.rows) ? parsed.dipa01.rows : []),
            ...(Array.isArray(parsed.dipa03?.rows) ? parsed.dipa03.rows : [])
        ];
        const combinedWithInsights = {
            ...baseCombined,
            insights: buildInsights({ rows: combinedRows })
        };

        let prevMonthDelta = null;
        if (!parsed.isAnnualSummary) {
            const curIdx = monthlyTrend.findIndex(m => m.bulan === parsed.bulan);
            if (curIdx > 0) {
                const prev = monthlyTrend[curIdx - 1];
                const cur = monthlyTrend[curIdx];
                const prevBulanIni = Number(prev.realisasiBulanIni || 0);
                const curBulanIni = Number(cur.realisasiBulanIni || 0);
                prevMonthDelta = {
                    prevBulan: prev.bulan,
                    prevLabel: prev.label,
                    prevShortLabel: prev.shortLabel,
                    prevPersen: prev.persen,
                    deltaPersen: Number((cur.persen - prev.persen).toFixed(2)),
                    prevDipa01Persen: prev.dipa01Persen,
                    deltaDipa01Persen: Number((cur.dipa01Persen - prev.dipa01Persen).toFixed(2)),
                    prevDipa03Persen: prev.dipa03Persen,
                    deltaDipa03Persen: Number((cur.dipa03Persen - prev.dipa03Persen).toFixed(2)),
                    prevRealisasiBulanIni: prevBulanIni,
                    deltaBulanIniPct: prevBulanIni > 0 ? Number((((curBulanIni - prevBulanIni) / prevBulanIni) * 100).toFixed(1)) : null
                };
            }
        }

        let yoyComparison = null;
        const prevYear = selectedYear - 1;
        const prevYearRows = metaRows.filter(r => r.tahun === prevYear);
        const curPersen = Number(combinedWithInsights?.summary?.persen || 0);
        if (parsed.isAnnualSummary) {
            const prevAnnualRow = prevYearRows.find(r => r.is_annual_summary === 1);
            if (prevAnnualRow) {
                const pyFull = this.db.prepare('SELECT parsed_json FROM anggaran_files WHERE file_id = ?').get(prevAnnualRow.file_id);
                if (pyFull) {
                    const pyParsed = JSON.parse(pyFull.parsed_json);
                    const pySummary = pyParsed.combined?.summary || combineDipaSections(pyParsed.dipa01, pyParsed.dipa03).summary;
                    const pyPersen = Number(pySummary?.persen || 0);
                    yoyComparison = {
                        prevYear,
                        prevLabel: pyParsed.periodeLabel || `Tahunan ${prevYear}`,
                        prevPersen: pyPersen,
                        prevRealisasiSd: Number(pySummary?.realisasiSd || 0),
                        prevPagu: Number(pySummary?.pagu || 0),
                        diffPersen: Number((curPersen - pyPersen).toFixed(2))
                    };
                }
            }
        } else if (prevYearRows.length > 0) {
            const prevTrend = this._buildMonthlyTrend(prevYearRows);
            const match = prevTrend.find(m => m.bulan === parsed.bulan);
            if (match) {
                const priorCount = prevTrend.filter(m => m.bulan <= parsed.bulan).length;
                const isSafeCumulative = !match.isSingleMonthOmspan || priorCount >= parsed.bulan;
                if (isSafeCumulative) {
                    yoyComparison = {
                        prevYear,
                        prevLabel: match.label,
                        prevPersen: Number(match.persen || 0),
                        prevRealisasiSd: Number(match.realisasiSd || 0),
                        prevPagu: Number(match.totalPagu || 0),
                        diffPersen: Number((curPersen - Number(match.persen || 0)).toFixed(2))
                    };
                }
            }
        }

        return {
            hasData: true,
            selectedYear,
            selectedPeriod: {
                fileId: selected.file_id,
                tahun: parsed.tahun,
                bulan: parsed.bulan,
                isAnnualSummary: Boolean(parsed.isAnnualSummary),
                periodStartMonth: parsed.periodStartMonth,
                periodEndMonth: parsed.periodEndMonth,
                label: parsed.periodeLabel,
                format: parsed.format,
                filename: fullRow.filename,
                driveUrl: fullRow.drive_url,
                syncedAt: fullRow.synced_at
            },
            availableYears,
            availablePeriods,
            combined: combinedWithInsights,
            dipa01: shapeDipaCard(parsed.dipa01),
            dipa03: shapeDipaCard(parsed.dipa03),
            monthlyTrend,
            prevMonthDelta,
            yoyComparison,
            syncMeta,
            totalPeriodsAllYears: metaRows.length
        };
    }

    _buildMonthlyTrend(yearRows) {
        const monthlyRows = (Array.isArray(yearRows) ? yearRows : [])
            .filter(r => r.is_annual_summary === 0)
            .sort((a, b) => a.bulan - b.bulan);
        const monthlyTrend = [];
        let runningRealisasi = 0;
        let runningDipa01 = 0;
        let runningDipa03 = 0;

        for (const mr of monthlyRows) {
            const mFull = this.db.prepare('SELECT parsed_json FROM anggaran_files WHERE file_id = ?').get(mr.file_id);
            if (!mFull) continue;
            const mp = JSON.parse(mFull.parsed_json);
            const isSingleMonthOmspan = mp.format === 'omspan_summary' && mp.periodStartMonth === mp.periodEndMonth;
            const totalPagu = Number(mp.combined?.summary?.pagu || 0);
            const d01Pagu = Number(mp.dipa01?.summary?.pagu || 0);
            const d03Pagu = Number(mp.dipa03?.summary?.pagu || 0);

            let realisasiSd = Number(mp.combined?.summary?.realisasiSd || 0);
            let realisasiBulanIni = Number(mp.combined?.summary?.realisasiBulanIni || 0);
            let d01Sd = Number(mp.dipa01?.summary?.realisasiSd || 0);
            let d03Sd = Number(mp.dipa03?.summary?.realisasiSd || 0);

            if (isSingleMonthOmspan) {
                runningRealisasi += realisasiSd;
                runningDipa01 += d01Sd;
                runningDipa03 += d03Sd;
                realisasiBulanIni = realisasiSd;
                realisasiSd = runningRealisasi;
                d01Sd = runningDipa01;
                d03Sd = runningDipa03;
            } else {
                runningRealisasi = realisasiSd;
                runningDipa01 = d01Sd;
                runningDipa03 = d03Sd;
            }

            const d01BulanIni = isSingleMonthOmspan ? d01Sd : Number(mp.dipa01?.summary?.realisasiBulanIni || 0);
            const d03BulanIni = isSingleMonthOmspan ? d03Sd : Number(mp.dipa03?.summary?.realisasiBulanIni || 0);

            monthlyTrend.push({
                bulan: mr.bulan,
                label: `${MONTH_NAMES_ID[mr.bulan] || mr.bulan} ${mr.tahun}`,
                shortLabel: MONTH_SHORT_ID[mr.bulan] || String(mr.bulan),
                format: mp.format,
                isSingleMonthOmspan,
                totalPagu,
                realisasiSd,
                realisasiBulanIni,
                dipa01RealisasiSd: d01Sd,
                dipa03RealisasiSd: d03Sd,
                dipa01BulanIni: d01BulanIni,
                dipa03BulanIni: d03BulanIni,
                persen: totalPagu > 0 ? Number(((realisasiSd / totalPagu) * 100).toFixed(2)) : 0,
                dipa01Persen: d01Pagu > 0 ? Number(((d01Sd / d01Pagu) * 100).toFixed(2)) : 0,
                dipa03Persen: d03Pagu > 0 ? Number(((d03Sd / d03Pagu) * 100).toFixed(2)) : 0
            });
        }
        return monthlyTrend;
    }

    getDetail({ tahun = null, bulan = null, annual = false, dipa = 'all' } = {}) {
        const { selected } = this._resolvePeriodRow({ tahun, bulan, annual });
        if (!selected) {
            return { hasData: false, selectedPeriod: null, dipa01: null, dipa03: null, combined: null };
        }
        const fullRow = this.db.prepare('SELECT parsed_json, filename, drive_url, synced_at FROM anggaran_files WHERE file_id = ?').get(selected.file_id);
        const parsed = JSON.parse(fullRow.parsed_json);

        const shapeDetail = sec => {
            const rows = Array.isArray(sec.rows) ? sec.rows : [];
            const items = rows.filter(r => r.level === 'item');
            return {
                kode: sec.kode,
                satker: sec.satker,
                nama: sec.nama,
                unit: sec.unit,
                label: sec.label,
                detailLevel: sec.detailLevel,
                summary: sec.summary,
                byJenisBelanja: sec.byJenisBelanja,
                omspanBreakdown: sec.omspanBreakdown || null,
                rows,
                items,
                insights: buildInsights(sec)
            };
        };

        const d01 = shapeDetail(parsed.dipa01);
        const d03 = shapeDetail(parsed.dipa03);
        const combined = parsed.combined || combineDipaSections(parsed.dipa01, parsed.dipa03);
        const allRows = [
            ...d01.rows.map(r => ({ ...r, dipaKode: '01' })),
            ...d03.rows.map(r => ({ ...r, dipaKode: '03' }))
        ];
        const allItems = allRows.filter(r => r.level === 'item');

        return {
            hasData: true,
            requestedDipa: dipa,
            selectedPeriod: {
                fileId: selected.file_id,
                tahun: parsed.tahun,
                bulan: parsed.bulan,
                isAnnualSummary: Boolean(parsed.isAnnualSummary),
                label: parsed.periodeLabel,
                format: parsed.format,
                filename: fullRow.filename,
                driveUrl: fullRow.drive_url,
                syncedAt: fullRow.synced_at
            },
            dipa01: d01,
            dipa03: d03,
            combined: {
                kode: 'all',
                nama: 'Gabungan DIPA 01 & 03',
                unit: 'Pengadilan Negeri Natuna',
                detailLevel: parsed.format === 'sakti_detail' ? 'sakti_detail' : 'summary',
                summary: combined.summary,
                byJenisBelanja: combined.byJenisBelanja,
                rows: allRows,
                items: allItems,
                insights: buildInsights({ rows: allRows })
            }
        };
    }
}

module.exports = AnggaranService;
