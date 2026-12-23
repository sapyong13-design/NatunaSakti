const { execFile } = require('node:child_process');
const path = require('node:path');
const { currentEisDay } = require('../lib/eisPeriod');
const { buildLocalCaseLookup } = require('../lib/eisHelpers');

const readerPath = path.join(__dirname, '../scripts/read-sipp-db.py');
const witnessChecks = [
    ['Nama', row => !!row.nama?.trim()],
    ['Jenis saksi', row => !!String(row.jenis_saksi ?? '').trim() && String(row.jenis_saksi).trim() !== '0'],
    ['Urutan', row => !!row.has_order],
    ['Pihak yang mengajukan', row => !!row.has_side],
    ['Jenis pihak', row => !!row.has_party_type],
    ['Relasi data pihak', row => !!row.has_party],
    ['Alamat terisi', row => !!row.has_address]
];

function execMonthlyAuditOnce(kind, period) {
    const pyBin = process.env.NATUNASAKTI_PYTHON || 'python';
    return new Promise((resolve, reject) => {
        execFile(pyBin, [readerPath, '--eis-audit', kind, period], {
            encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024
        }, (error, stdout) => {
            if (error) return reject(Object.assign(new Error('Pembacaan audit SIPP lokal gagal.'), { code: 'SIPP_AUDIT_READ' }));
            try {
                const rows = JSON.parse(stdout);
                if (kind === 'witness' ? !Array.isArray(rows?.entries) || !Array.isArray(rows?.hearings) : !Array.isArray(rows)) {
                    throw new TypeError('Invalid audit response');
                }
                resolve(rows);
            } catch (parseError) {
                reject(parseError);
            }
        });
    });
}

async function readMonthlyAudit(kind, period) {
    try {
        return await execMonthlyAuditOnce(kind, period);
    } catch (firstErr) {
        if (firstErr?.code !== 'SIPP_AUDIT_READ') throw firstErr;
        await new Promise(resolve => setTimeout(resolve, 600));
        return execMonthlyAuditOnce(kind, period);
    }
}

// Nama berkas BAS SIPP berakhir dengan epoch unix waktu berkas dibuat, dan SIPP tidak
// menyimpan kolom unggahan terpisah. Dipakai sebagai waktu unggah: jumlah BAS per bulan
// dengan aturan ini cocok dengan Jumlah EIS pada 12 bulan 2026.
function basUploadedAt(docPath) {
    const match = /(\d{10,11})\.([a-z0-9]{2,5})$/i.exec(docPath);
    const seconds = match ? Number(match[1]) : NaN;
    return Number.isFinite(seconds) && seconds >= 1_000_000_000 ? new Date(seconds * 1000).toISOString() : null;
}

function parseSippWibTimestampMs(value) {
    if (typeof value !== 'string') return NaN;
    const raw = value.trim();
    if (!raw || raw.startsWith('0000')) return NaN;
    if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) return Date.parse(raw);
    const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
    return Date.parse(`${normalized}+07:00`);
}

function evaluateMonthlySippAuditData(db, kind, source, { now = new Date(), snapshotAt = null, staffMap = null } = {}) {
    const today = currentEisDay(now);
    const snapshotDay = snapshotAt ? currentEisDay(new Date(snapshotAt)) : null;
    const snapshotMs = snapshotAt ? Date.parse(snapshotAt) : NaN;
    const resolveCaseMeta = buildLocalCaseLookup(db);
    const sharedStaff = staffMap || source?.staff || {};
    const caseLink = row => {
        const meta = resolveCaseMeta(row.nomor_perkara, row.staff || sharedStaff[row.nomor_perkara] || null);
        return {
            sourceId: row.id,
            id: meta.id,
            nomorPerkara: row.nomor_perkara,
            track: meta.track,
            hakim: meta.hakim,
            pp: meta.pp,
            js: meta.js,
            hasWaContact: meta.hasWaContact
        };
    };
    const rows = (kind === 'witness' ? source.entries : source).map(row => {
        const common = caseLink(row);
        if (kind === 'witness') {
            const missing = witnessChecks.filter(([, check]) => !check(row)).map(([label]) => label);
            return {
                ...common,
                nama: row.nama,
                jenisSaksi: row.jenis_saksi,
                tanggalInput: row.diinput_tanggal,
                missing,
                qaCount: Number(row.qa_count),
                qaComplete: Number(row.qa_complete),
                fixable: missing.length > 0
            };
        }
        const tanggal = row.tanggal_sidang.slice(0, 10);
        const trimmedPath = typeof row.doc_path === 'string' ? row.doc_path.trim() : '';
        const extMatch = /\.([a-z0-9]{2,5})$/i.exec(trimmedPath);
        const docExt = extMatch ? `.${extMatch[1].toLowerCase()}` : null;
        const docName = trimmedPath ? path.posix.basename(trimmedPath.replaceAll('\\', '/')) : null;
        const nonPdf = row.upload_state === 'registered' && docExt && docExt !== '.pdf' ? docExt : null;
        const uploadedAt = basUploadedAt(trimmedPath);
        const uploadDay = uploadedAt ? currentEisDay(new Date(uploadedAt)) : null;
        // Badilum hanya menghitung BAS yang sudah ada saat snapshot diambil.
        const countedByEis = uploadedAt && snapshotAt ? uploadedAt <= snapshotAt : null;
        const futureSession = countedByEis === true && snapshotDay !== null && tanggal > snapshotDay;
        const earlyUpload = row.upload_state === 'registered' && !futureSession && uploadDay !== null && uploadDay < tanggal;
        const uploadedAfterSnapshot = row.upload_state === 'registered' && countedByEis === false && !nonPdf && !earlyUpload && !futureSession;
        const missingPast = tanggal < today && row.upload_state !== 'registered';
        const fixable = Boolean(earlyUpload || nonPdf || missingPast || (futureSession && tanggal <= today));
        return {
            ...common,
            tanggal,
            agenda: row.agenda,
            uploadState: row.upload_state,
            docExt,
            docName,
            nonPdf,
            uploadedAt,
            uploadDay,
            countedByEis,
            uploadedAfterSnapshot,
            // BAS untuk sidang yang belum terlaksana, diunggah sebelum hari sidang, atau bukan PDF dinilai Tidak.
            futureSession,
            earlyUpload,
            fixable,
            scheduleState: tanggal > today ? 'future' : tanggal === today ? 'today' : 'past',
            hasTemplateContent: !!row.has_template_content,
            hasHearingDetail: !!row.has_hearing_detail,
            hasTemplateQa: !!row.has_template_qa,
            hasTemplateClosing: !!row.has_template_closing
        };
    });

    const incompleteByCase = new Map();
    if (kind === 'witness') {
        for (const r of rows) {
            if (!r.missing?.length) continue;
            if (!incompleteByCase.has(r.nomorPerkara)) incompleteByCase.set(r.nomorPerkara, new Set());
            for (const f of r.missing) incompleteByCase.get(r.nomorPerkara).add(f);
        }
    }

    const summary = kind === 'witness' ? {
        total: rows.length,
        cases: new Set(rows.map(row => row.nomorPerkara)).size,
        incomplete: rows.filter(row => row.missing.length).length,
        noQa: rows.filter(row => row.qaCount === 0).length,
        incompleteQa: rows.filter(row => row.qaCount > row.qaComplete).length
    } : {
        total: rows.length,
        registered: rows.filter(row => row.uploadState === 'registered').length,
        nonPdf: rows.filter(row => row.nonPdf).length,
        empty: rows.filter(row => row.uploadState === 'empty').length,
        unknown: rows.filter(row => row.uploadState === 'unknown').length,
        content: rows.filter(row => row.hasTemplateContent || row.hasHearingDetail || row.hasTemplateQa || row.hasTemplateClosing).length,
        counted: rows.filter(row => row.countedByEis === true).length,
        uploadedAfterSnapshot: rows.filter(row => row.uploadedAfterSnapshot).length,
        futureSessions: rows.filter(row => row.futureSession).length,
        earlyUploads: rows.filter(row => row.earlyUpload).length,
        invalidCounted: rows.filter(row => row.countedByEis === true && (row.futureSession || row.earlyUpload || Boolean(row.nonPdf))).length,
        uploadUnknown: rows.filter(row => row.uploadState === 'registered' && row.countedByEis === null).length
    };
    const hearings = kind === 'witness' ? source.hearings.map(row => {
        const missingFields = Array.from(incompleteByCase.get(row.nomor_perkara) || []);
        const recorded = Number(row.named_count) > 0;
        const tanggal = row.tanggal_sidang.slice(0, 10);
        const upcoming = tanggal > today;
        const firstInputRaw = row.first_witness_input_at || null;
        const firstInputMs = parseSippWibTimestampMs(firstInputRaw);
        const recordedAfterSnapshot = Boolean(
            recorded && Number.isFinite(snapshotMs) && Number.isFinite(firstInputMs) && firstInputMs > snapshotMs
        );
        return {
            ...caseLink(row),
            tanggal,
            agenda: row.agenda,
            witnessCount: Number(row.witness_count),
            recorded,
            firstWitnessInputAt: firstInputRaw,
            recordedAfterSnapshot,
            missingFields,
            fixable: (!recorded && tanggal <= today) || missingFields.length > 0,
            upcoming
        };
    }) : null;
    const recordedAfterSnapshotCount = hearings ? hearings.filter(row => row.recordedAfterSnapshot).length : 0;
    const cohort = hearings && {
        rows: hearings.sort((a, b) =>
            Number(a.recorded) - Number(b.recorded) ||
            Number(b.recordedAfterSnapshot) - Number(a.recordedAfterSnapshot) ||
            b.missingFields.length - a.missingFields.length
        ),
        total: hearings.length,
        recorded: hearings.filter(row => row.recorded).length,
        sesuai: hearings.filter(row => row.recorded && row.missingFields.length === 0).length,
        tidak: hearings.filter(row => (!row.recorded && !row.upcoming) || row.missingFields.length > 0).length,
        recordedAfterSnapshotCount
    };
    return {
        status: 'partial',
        findings: [],
        reason: kind === 'witness'
            ? 'Pembanding lokal memakai jadwal dengan agenda yang menyebut saksi dan memeriksa apakah perkaranya punya catatan saksi bernama serta kelengkapan kolomnya.'
            : `Berdasarkan tanggal sidang. Unggahan tercatat jika SIPP lokal menyimpan rujukan berkas BAS; keberadaan fisik berkas dan penerimaan oleh MIS tidak diperiksa.${snapshotDay ? ` Jumlah lokal menghitung BAS yang diunggah sampai ${snapshotDay} (waktu snapshot EIS).` : ''}`,
        context: { kind, rows, summary, cohort, snapshotAt, checkedAt: now.toISOString() }
    };
}

async function getMonthlySippAudit(db, kind, period, { read = readMonthlyAudit, now = new Date(), snapshotAt = null } = {}) {
    const source = await read(kind, period);
    return evaluateMonthlySippAuditData(db, kind, source, { now, snapshotAt });
}

module.exports = { getMonthlySippAudit, evaluateMonthlySippAuditData };
