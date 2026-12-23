const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { currentEisDay } = require('../lib/eisPeriod');
const { localAudit, evaluateComplianceData } = require('./eisCompliance');
const { evaluateMonthlySippAuditData } = require('./eisSippAudit');
const { scoreSnapshot } = require('../lib/eisScore');
const { INDICATOR_MIS_TABLES, normalize: normalizeMisLabel } = require('./misSyncStatus');

const readerPath = path.join(__dirname, '../scripts/read-sipp-db.py');
const RECONCILE_CACHE_TTL_MS = 60_000;
const reconcileCache = new Map();

const EXTERNAL_SOURCE_LABELS = new Set([
    'tanda tangan elektronik salinan putusan perkara perdata',
    'tanda tangan elektronik salinan putusan perkara pidana',
    'verifikasi dokumen elektronik elitigasi',
    'verifikasi dokumen elektronik e-litigasi'
]);

function execBatchOnce(period) {
    const pyBin = process.env.NATUNASAKTI_PYTHON || 'python';
    return new Promise((resolve, reject) => {
        execFile(pyBin, [readerPath, '--eis-batch', period], {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 45000,
            maxBuffer: 12 * 1024 * 1024
        }, (error, stdout) => {
            if (error) {
                return reject(Object.assign(new Error('Pembacaan batch SIPP lokal gagal.'), { code: 'SIPP_AUDIT_READ' }));
            }
            try {
                const parsed = JSON.parse(stdout);
                if (!parsed || typeof parsed.compliance !== 'object' || typeof parsed.audits !== 'object') {
                    throw new TypeError('Invalid batch response');
                }
                resolve(parsed);
            } catch (err) {
                reject(err);
            }
        });
    });
}

async function readEisBatchFromSipp(period) {
    try {
        return await execBatchOnce(period);
    } catch (firstErr) {
        if (firstErr?.code !== 'SIPP_AUDIT_READ') throw firstErr;
        await new Promise(resolve => setTimeout(resolve, 600));
        return execBatchOnce(period);
    }
}

function parseEisCellNum(value) {
    if (value == null || value === '' || value === '—' || value === '-') return null;
    const raw = String(value).trim();
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(raw)) return null;
    const n = Number(raw.replaceAll('.', ''));
    return Number.isSafeInteger(n) ? n : null;
}

function extractOfficialExpectation(snapshot, tabId) {
    const rows = snapshot?.tabs?.find(item => item.id === tabId)?.rows ?? [];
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

function inspectSatkerSyncStatus(syncReportsDir, period = null) {
    const empty = key => ({
        key,
        configured: Boolean(syncReportsDir),
        lastRunAt: null,
        lastStatus: null,
        lastDataSuccessAt: null,
        runsInPeriod: 0,
        dataOkInPeriod: 0,
        lastTableCount: null
    });
    const out = { web: empty('web'), ma: empty('ma') };
    if (!syncReportsDir || !fs.existsSync(syncReportsDir)) return out;

    let files = [];
    try {
        files = fs.readdirSync(syncReportsDir)
            .filter(f => /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/.test(f))
            .sort()
            .reverse()
            .slice(0, 60);
    } catch {
        return out;
    }

    for (const file of files) {
        try {
            const report = JSON.parse(fs.readFileSync(path.join(syncReportsDir, file), 'utf8'));
            if (!report?.finishedAt) continue;
            const day = currentEisDay(new Date(report.finishedAt));
            const inPeriod = !period || day.slice(0, 7) === period;

            for (const key of ['web', 'ma']) {
                const st = (report.stages || []).find(s => s.key === key);
                if (!st || !['ok', 'partial', 'failed'].includes(st.status)) continue;
                const target = out[key];
                if (!target.lastRunAt) {
                    target.lastRunAt = st.finishedAt || report.finishedAt;
                    target.lastStatus = st.status;
                    target.lastTableCount = Array.isArray(st.tables) ? st.tables.length : 0;
                }
                const dataSteps = (st.steps || []).filter(p => (p.part === 'job' || p.part === 'delegasi') && p.status !== 'skipped');
                const dataSynced = st.status === 'ok' || (
                    st.status === 'partial' &&
                    dataSteps.length > 0 &&
                    dataSteps.every(p => p.status === 'ok') &&
                    !(st.tables || []).some(t => t && t.error)
                );
                if (dataSynced && !target.lastDataSuccessAt) {
                    target.lastDataSuccessAt = st.finishedAt || report.finishedAt;
                }
                if (inPeriod) {
                    target.runsInPeriod++;
                    if (dataSynced) target.dataOkInPeriod++;
                }
            }
        } catch {
            // Skip partial or unreadable sync reports.
        }
    }
    return out;
}

async function reconcileEisPeriod({
    db,
    snapshot,
    period,
    misReader = null,
    syncReportsDir = null,
    batchReader = readEisBatchFromSipp,
    force = false,
    now = new Date()
} = {}) {
    if (!snapshot) {
        return {
            status: 'unavailable',
            period,
            checkedAt: now.toISOString(),
            sippAvailable: false,
            error: 'Snapshot EIS periode ini belum tersedia.',
            indicators: [],
            allFindings: [],
            summary: { totalFindings: 0, uniqueCases: 0, fixableCount: 0, historicalCount: 0, fixedWaitingEisCount: 0, exactIndicators: 0, totalEvaluatedIndicators: 0 }
        };
    }

    const cacheKey = `${period}|${snapshot.fetchedAt || ''}`;
    if (!force && batchReader === readEisBatchFromSipp) {
        const cached = reconcileCache.get(cacheKey);
        if (cached && Date.now() - cached.cachedAt < RECONCILE_CACHE_TTL_MS) {
            return cached.payload;
        }
    }

    const [batchResult, misStatus] = await Promise.all([
        Promise.resolve().then(() => batchReader(period)).catch(err => ({ __error: err })),
        typeof misReader === 'function' ? Promise.resolve().then(() => misReader()).catch(() => null) : null
    ]);

    const sippAvailable = Boolean(batchResult && !batchResult.__error);
    const satkerSync = inspectSatkerSyncStatus(syncReportsDir, period);
    const score = scoreSnapshot(snapshot);
    const lostByLabel = new Map();
    for (const comp of score?.components || []) {
        const activeCount = score.components.filter(c => c.konversi !== null && c.maks > 0).length || 4;
        for (const el of comp.elements || []) {
            const lostPoints = el.denominator > el.points ? Math.round((el.denominator - el.points) * 100) / 100 : 0;
            const totalImpactPp = comp.maks > 0 ? Math.round(((100 * lostPoints / comp.maks) / activeCount) * 100) / 100 : 0;
            lostByLabel.set(`${comp.id}|${el.label}`, { lostPoints, totalImpactPp });
        }
    }

    const misByTable = new Map((misStatus?.tables || []).map(t => [t.tabel, t]));
    const indicators = [];
    const allFindings = [];
    let exactIndicators = 0;
    let totalEvaluatedIndicators = 0;

    for (const tab of snapshot.tabs || []) {
        if (!['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian'].includes(tab.id)) continue;
        const expectation = extractOfficialExpectation(snapshot, tab.id);

        for (const row of tab.rows || []) {
            const normLabel = normalizeMisLabel(row.label);
            const misNames = INDICATOR_MIS_TABLES.get(normLabel) || [];
            const relatedMis = misNames.map(n => misByTable.get(n)).filter(Boolean);
            const misBehind = relatedMis.filter(t => t.state === 'behind').map(t => t.tabel);
            const misExcess = relatedMis.filter(t => t.state === 'excess').map(t => t.tabel);
            const lossInfo = lostByLabel.get(`${tab.id}|${row.label}`) || { lostPoints: 0, totalImpactPp: 0 };

            const details = Array.isArray(row.details) ? row.details : [];
            for (let idx = 0; idx < details.length; idx++) {
                const detail = details[idx];
                const headers = (row.headers || []).map(h => String(h || '').trim().toLowerCase());
                const getEisVal = name => {
                    const i = headers.indexOf(name);
                    return i >= 0 ? parseEisCellNum(detail.values?.[i]) : null;
                };
                const eisCounts = {
                    jumlah: getEisVal('jumlah'),
                    sesuai: getEisVal('sesuai'),
                    tidak: getEisVal('tidak')
                };

                let localCounts = null;
                let fixedAfterSnapshot = 0;
                let partDiagnosis = null;
                const externalOnly = EXTERNAL_SOURCE_LABELS.has(normLabel);

                const pushCase = item => {
                    allFindings.push({
                        tabId: tab.id,
                        label: row.label,
                        detailLabel: detail.label || null,
                        detailIndex: idx,
                        lostPoints: lossInfo.lostPoints,
                        totalImpactPp: lossInfo.totalImpactPp,
                        ...item
                    });
                };

                if (normLabel === 'pencatatan saksi' && idx === 0 && sippAvailable && batchResult.audits?.witness) {
                    const audit = evaluateMonthlySippAuditData(db, 'witness', {
                        ...batchResult.audits.witness,
                        staff: batchResult.staff
                    }, { now, snapshotAt: snapshot.fetchedAt ?? null });
                    const cohort = audit.context.cohort;
                    localCounts = {
                        jumlah: cohort.total,
                        sesuai: cohort.sesuai,
                        tidak: cohort.tidak,
                        unknown: 0
                    };
                    fixedAfterSnapshot = cohort.recordedAfterSnapshotCount ?? 0;
                    for (const h of cohort.rows || []) {
                        const isIssue = (!h.recorded && !h.upcoming) || (h.missingFields?.length > 0);
                        if (!isIssue && !h.recordedAfterSnapshot) continue;
                        pushCase({
                            id: h.id,
                            nomorPerkara: h.nomorPerkara,
                            track: h.track,
                            hakim: h.hakim,
                            pp: h.pp,
                            js: h.js,
                            hasWaContact: h.hasWaContact,
                            eventAt: h.tanggal,
                            comparisonAt: h.firstWitnessInputAt ? String(h.firstWitnessInputAt).slice(0, 10) : null,
                            state: isIssue ? 'review' : 'matched',
                            fixable: isIssue,
                            updatedAfterSnapshot: Boolean(h.recordedAfterSnapshot),
                            deltaBadge: !isIssue && h.recordedAfterSnapshot
                                ? 'Pasca-snapshot'
                                : !h.recorded ? 'Saksi belum diinput' : 'Kolom saksi kurang',
                            note: !isIssue && h.recordedAfterSnapshot
                                ? `Saksi diinput setelah snapshot EIS (${String(h.firstWitnessInputAt || '').replace('T', ' ').slice(0, 16)} WIB); menunggu sinkron MIS & pembaruan EIS.`
                                : !h.recorded
                                    ? `Sidang ${h.tanggal} (${h.agenda || 'saksi'}) belum memiliki catatan saksi bernama.`
                                    : `Catatan saksi belum lengkap: ${h.missingFields.join(', ')}.`
                        });
                    }
                } else if (normLabel === 'dokumen elektronik berita acara sidang' && idx === 0 && sippAvailable && batchResult.audits?.bas) {
                    const audit = evaluateMonthlySippAuditData(db, 'bas', batchResult.audits.bas, {
                        now,
                        snapshotAt: snapshot.fetchedAt ?? null,
                        staffMap: batchResult.staff
                    });
                    const sum = audit.context.summary;
                    const invalid = sum.invalidCounted ?? sum.futureSessions ?? 0;
                    localCounts = {
                        jumlah: sum.counted ?? 0,
                        sesuai: Math.max(0, (sum.counted ?? 0) - invalid),
                        tidak: invalid,
                        unknown: sum.uploadUnknown ?? 0
                    };
                    fixedAfterSnapshot = sum.uploadedAfterSnapshot ?? 0;
                    for (const r of audit.context.rows || []) {
                        const isBad = r.futureSession || r.earlyUpload || Boolean(r.nonPdf);
                        if (!isBad && !r.uploadedAfterSnapshot) continue;
                        const reason = r.futureSession
                            ? 'BAS diunggah untuk sidang yang belum terlaksana.'
                            : r.earlyUpload
                                ? `BAS diunggah sebelum hari sidang (${r.uploadDay} < ${r.tanggal}); unggah ulang.`
                                : r.nonPdf
                                    ? `Berkas BAS berformat ${r.nonPdf} (wajib PDF).`
                                    : 'BAS diunggah setelah snapshot EIS; menunggu pembaruan EIS.';
                        pushCase({
                            id: r.id,
                            nomorPerkara: r.nomorPerkara,
                            track: r.track,
                            hakim: r.hakim,
                            pp: r.pp,
                            js: r.js,
                            hasWaContact: r.hasWaContact,
                            eventAt: r.tanggal,
                            comparisonAt: r.uploadDay,
                            state: isBad ? 'review' : 'matched',
                            fixable: isBad ? r.fixable : false,
                            updatedAfterSnapshot: Boolean(r.uploadedAfterSnapshot),
                            deltaBadge: r.nonPdf ? 'Bukan PDF' : r.earlyUpload ? 'Unggah awal' : r.futureSession ? 'Sidang belum' : 'Pasca-snapshot',
                            note: reason
                        });
                    }
                } else {
                    const audit = localAudit(tab.id, row.label, idx);
                    if (audit?.notCaseBased) {
                        const syncKey = /web/i.test(row.label) ? 'web' : 'ma';
                        const info = satkerSync[syncKey];
                        partDiagnosis = info.lastDataSuccessAt
                            ? { code: 'satker_synced', tone: 'info', label: `Sinkron ${syncKey.toUpperCase()} tercatat` }
                            : { code: 'diff', tone: 'warn', label: `Cek sinkron ${syncKey.toUpperCase()}` };
                    } else if (audit?.key && sippAvailable && batchResult.compliance?.[audit.key]) {
                        const evaluated = evaluateComplianceData(
                            db,
                            audit.key,
                            batchResult.compliance[audit.key],
                            { ...expectation, snapshotAt: snapshot.fetchedAt ?? null },
                            { staffMap: batchResult.staff }
                        );
                        const ctx = evaluated.context;
                        localCounts = {
                            jumlah: (ctx.counts.matched ?? 0) + (ctx.counts.review ?? 0),
                            sesuai: ctx.counts.matched ?? 0,
                            tidak: ctx.counts.review ?? 0,
                            unknown: ctx.counts.unknown ?? 0
                        };
                        fixedAfterSnapshot = ctx.fixedAfterSnapshotCount ?? 0;
                        for (const r of ctx.rows || []) {
                            const isUnassessedWithEis = r.state === 'unknown' && eisCounts.jumlah !== null && eisCounts.jumlah > 0 && localCounts.jumlah === 0;
                            if (r.state !== 'review' && !(r.updatedAfterSnapshot && r.state === 'matched') && !isUnassessedWithEis) continue;
                            pushCase({
                                id: r.id,
                                nomorPerkara: r.nomorPerkara,
                                track: r.track,
                                hakim: r.hakim,
                                pp: r.pp,
                                js: r.js,
                                hasWaContact: r.hasWaContact,
                                eventAt: r.eventAt,
                                comparisonAt: r.comparisonAt,
                                state: r.state,
                                fixable: r.fixable,
                                updatedAfterSnapshot: r.updatedAfterSnapshot,
                                deltaBadge: r.deltaBadge || (r.updatedAfterSnapshot ? 'Pasca-snapshot' : null),
                                note: r.note
                            });
                        }
                    }
                }

                const hasEisNumbers = eisCounts.jumlah !== null || eisCounts.sesuai !== null || eisCounts.tidak !== null;
                const differing = Boolean(localCounts && hasEisNumbers && (
                    (eisCounts.jumlah !== null && eisCounts.jumlah !== localCounts.jumlah) ||
                    (eisCounts.sesuai !== null && eisCounts.sesuai !== localCounts.sesuai) ||
                    (eisCounts.tidak !== null && eisCounts.tidak !== localCounts.tidak)
                ));

                if (!partDiagnosis) {
                    if (externalOnly) {
                        partDiagnosis = {
                            code: 'external_source',
                            tone: 'warn',
                            label: 'Sumber server pusat (e-Court / e-Berpadu / MIS)'
                        };
                    } else if (misBehind.length > 0 && differing) {
                        partDiagnosis = {
                            code: 'mis_behind',
                            tone: 'warn',
                            label: `Tabel MIS tertinggal (${misBehind.join(', ')})`,
                            misTables: misBehind
                        };
                    } else if (misExcess.length > 0 && differing) {
                        partDiagnosis = {
                            code: 'mis_excess',
                            tone: 'danger',
                            label: `MIS Badilum > Lokal (${misExcess.join(', ')})`,
                            misTables: misExcess
                        };
                    } else if (fixedAfterSnapshot > 0 && differing) {
                        const matchedAtSnap =
                            (eisCounts.jumlah === null || eisCounts.jumlah === localCounts.jumlah) &&
                            (eisCounts.tidak === null || localCounts.tidak + fixedAfterSnapshot === eisCounts.tidak);
                        partDiagnosis = {
                            code: 'fixed_waiting_eis',
                            tone: 'info',
                            label: matchedAtSnap
                                ? `Cocok di snapshot (${fixedAfterSnapshot} diisi pasca-snapshot · tunggu EIS)`
                                : `${fixedAfterSnapshot} diperbaiki lokal · menunggu EIS`
                        };
                    } else if (localCounts && hasEisNumbers && !differing) {
                        partDiagnosis = {
                            code: 'exact',
                            tone: 'success',
                            label: 'Cocok 100% dengan EIS'
                        };
                    } else if (differing) {
                        if (localCounts.jumlah === 0 && localCounts.unknown > 0 && eisCounts.jumlah > 0) {
                            partDiagnosis = {
                                code: 'missing_reference',
                                tone: 'warn',
                                label: `${localCounts.unknown} perkara tgl acuan kosong`
                            };
                        } else {
                            const diffs = [];
                            if (eisCounts.jumlah !== null && eisCounts.jumlah !== localCounts.jumlah) diffs.push(`Jml ${localCounts.jumlah - eisCounts.jumlah > 0 ? '+' : ''}${localCounts.jumlah - eisCounts.jumlah}`);
                            if (eisCounts.tidak !== null && eisCounts.tidak !== localCounts.tidak) diffs.push(`Tidak ${localCounts.tidak - eisCounts.tidak > 0 ? '+' : ''}${localCounts.tidak - eisCounts.tidak}`);
                            partDiagnosis = {
                                code: 'diff',
                                tone: 'warn',
                                label: `Selisih lokal vs EIS (${diffs.join(', ')})`
                            };
                        }
                    } else if (localCounts && !hasEisNumbers) {
                        partDiagnosis = {
                            code: 'unrated',
                            tone: 'muted',
                            label: 'EIS belum menilai periode ini'
                        };
                    } else {
                        partDiagnosis = {
                            code: sippAvailable ? 'unmapped' : 'ssh_unavailable',
                            tone: 'muted',
                            label: sippAvailable ? 'Pembanding otomatis belum tersedia' : 'Koneksi SIPP lokal sibuk'
                        };
                    }
                }

                if (localCounts && hasEisNumbers) {
                    totalEvaluatedIndicators++;
                    if (!differing) exactIndicators++;
                }

                indicators.push({
                    tabId: tab.id,
                    label: row.label,
                    detailIndex: idx,
                    detailLabel: detail.label || null,
                    eisCounts,
                    localCounts,
                    fixedAfterSnapshot,
                    differing,
                    lostPoints: lossInfo.lostPoints,
                    totalImpactPp: lossInfo.totalImpactPp,
                    misBehind,
                    misExcess,
                    diagnosis: partDiagnosis
                });
            }
        }
    }

    const reviewFindings = allFindings.filter(f => f.state === 'review');
    const fixedFindings = allFindings.filter(f => f.state === 'matched' && f.updatedAfterSnapshot);
    allFindings.sort((a, b) =>
        Number(b.state === 'review') - Number(a.state === 'review') ||
        Number(b.fixable) - Number(a.fixable) ||
        (b.totalImpactPp || 0) - (a.totalImpactPp || 0) ||
        String(a.nomorPerkara || '').localeCompare(String(b.nomorPerkara || ''))
    );

    const payload = {
        status: sippAvailable ? 'ready' : 'partial',
        period,
        checkedAt: now.toISOString(),
        snapshotAt: snapshot.fetchedAt || null,
        sippAvailable,
        satkerSync,
        summary: {
            totalFindings: reviewFindings.length,
            uniqueCases: new Set(reviewFindings.map(f => f.nomorPerkara).filter(Boolean)).size,
            fixableCount: reviewFindings.filter(f => f.fixable).length,
            historicalCount: reviewFindings.filter(f => !f.fixable).length,
            fixedWaitingEisCount: fixedFindings.length,
            exactIndicators,
            totalEvaluatedIndicators
        },
        indicators,
        allFindings
    };

    if (batchReader === readEisBatchFromSipp && sippAvailable) {
        reconcileCache.set(cacheKey, { cachedAt: Date.now(), payload });
    }
    return payload;
}

module.exports = {
    readEisBatchFromSipp,
    inspectSatkerSyncStatus,
    reconcileEisPeriod
};
