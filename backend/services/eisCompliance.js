const { execFile } = require('node:child_process');
const path = require('node:path');
const { isHoliday } = require('../lib/holidays');
const { isRuleFixable, buildLocalCaseLookup } = require('../lib/eisHelpers');

const reader = path.join(__dirname, '../scripts/read-sipp-db.py');
const day = 86_400_000;
const labels = new Map([
    ['Pendaftaran Perkara', ['registration']],
    ['Pencatatan Barang Bukti', ['evidence']],
    ['Penetapan Hakim', ['judge-appoint']],
    ['Penetapan Panitera Pengganti', ['clerk-appoint']],
    ['Penetapan Jurusita/Jurusita Pengganti', ['bailiff-appoint']],
    ['Penetapan Hari Sidang Pertama', ['hearing-appoint']],
    ['Penginputan Tuntutan', ['charge-input']],
    ['Penginputan Putusan Akhir', ['decision-input']],
    ['Penginputan Minutasi', ['minutasi-input']],
    ['Pelaksanaan Minutasi', ['minutasi-run']],
    ['Penginputan Permohonan Banding', ['banding-input']],
    ['Penginputan Permohonan Kasasi', ['kasasi-input']],
    ['Penginputan Permohonan Peninjauan Kembali', ['pk-input']],
    ['Pengiriman Berkas Banding', ['banding-notice', 'banding-inzage', 'banding-send']],
    ['Pengiriman Berkas Kasasi', ['kasasi-notice', 'kasasi-memory', 'kasasi-deliver', 'kasasi-send']],
    ['Pengiriman Berkas Peninjauan Kembali', ['pk-notice', 'pk-memory', 'pk-counter', 'pk-send']],
    ['Pemberitahuan Putusan/Penentapan', ['decision-notice']],
    ['Penginputan Penetapan Majelis/Hakim', ['judge-input']],
    ['Penginputan Penunjukan Panitera Pengganti', ['clerk-input']],
    ['Penginputan Penetapan Hari Sidang', ['hearing-input']],
    ['Penginputan Penetapan Jurusita/Jurusita Pengganti', ['bailiff-input']],
    ['Penginputan Data Pelaksanaan Delegasi', ['delegation-input']],
    ['Kepatuhan Penundaan Jadwal Sidang', ['adjournment-input']],
    ['Penginputan Penetapan Perpanjangan Penahanan', ['detention-input']],
    ['Unggah Putusan Akhir', ['decision-upload']],
    ['Tanda Tangan Elektronik Salinan Putusan Perkara Perdata', ['tte-civil']],
    ['Tanda Tangan Elektronik Salinan Putusan Perkara Pidana', ['tte-criminal']]
].map(([label, keys]) => [normalize(label), keys]));

function normalize(text) {
    return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ').replace(/\s*\/\s*/g, '/');
}

const fitLabels = new Map([
    ['E-Document Dakwaan/Petitum', 'dakwaan'],
    ['E-Document Tuntutan', 'tuntutan-doc'],
    ['E-Document Putusan Akhir/Penetapan', 'putusan-doc'],
    ['Data Lapor Mediasi', 'lapor-mediasi'],
    ['Data Diversi', 'lapor-diversi'],
    ['Data Nilai Sengketa', 'nilai-sengketa'],
    ['Dokumen Elektronik Relaas Panggilan Sidang Pertama', 'relaas-pertama'],
    ['Dokumen Elektronik Rencana Persidangan (Court Callendar)', 'court-calendar'],
    ['Dokumen Elektronik Rencana Persidangan (Court Calendar)', 'court-calendar'],
    ['Dokumen Elektronik Putusan Anonimisasi', 'putusan-anonim'],
    ['Agenda Sidang Terakhir', 'agenda-terakhir'],
    ['Tanggal Putusan dan Tanggal Sidang Terakhir', 'putusan-sidang-terakhir'],
    ['Publikasi Pihak', 'publikasi-pihak'],
    ['Pelaksanaan BHT', 'bht'],
    ['Penahanan', 'penahanan'],
    ['Sisa Biaya Perkara Tk Pertama', 'sisa-biaya'],
    ['Sisa Biaya Perkara Tingkat Pertama', 'sisa-biaya'],
    ['Pengarsipan Perkara', 'arsip']
].map(([label, key]) => [normalize(label), key]));

const kinerjaLabels = new Map([
    ['Penyelesaian Perkara Tepat Waktu', 'timely-decision'],
    ['Rilis Versi SIPP', 'sipp-version'],
    ['Kesesuaian Kode Satker Nomor Perkara', 'satker-code'],
    ['Jangka Waktu Pelaksanaan Delegasi Masuk', 'delegation-arrival'],
    ['Pelaksanaan Mediasi', 'mediation-result']
].map(([label, key]) => [normalize(label), key]));

const siteLevel = new Set([
    'pelaksanaan sinkronisasi sipp web', 'sinkronisasi sipp web',
    'pelaksanaan sinkronisasi sipp ke data center mari', 'sinkronisasi sipp ke data center mari'
].map(normalize));

function complianceKey(label, index) {
    return labels.get(normalize(label))?.[index];
}

function localAudit(tab, label, index = 0) {
    if (tab === 'kinerja') {
        const key = kinerjaLabels.get(normalize(label));
        return key ? { key } : null;
    }
    if (tab === 'kepatuhan') {
        const key = complianceKey(label, index);
        return key ? { key } : null;
    }
    if (tab !== 'kelengkapan' && tab !== 'kesesuaian') return null;
    if (siteLevel.has(normalize(label))) {
        return { notCaseBased: 'Penilaian tingkat satuan kerja terhadap sinkronisasi, bukan perkara. Angka resmi tidak dihitung ulang dari data perkara.' };
    }
    const key = fitLabels.get(normalize(label));
    return key ? { key } : null;
}

function parseLocalTimestamp(value) {
    const match = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?))?$/.exec(value);
    if (!match || match[1].startsWith('0000')) return null;
    const date = Date.parse(`${match[1]}T00:00:00Z`);
    if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== match[1]) return null;
    const time = match[2] ? Date.parse(`${match[1]}T${match[2]}Z`) : date;
    return Number.isFinite(time) ? { date, time, precise: !!match[2] } : null;
}
function docExt(docPath) {
    const text = typeof docPath === 'string' ? docPath.trim() : '';
    const match = /\.([a-z0-9]{2,5})$/i.exec(text);
    return match ? `.${match[1].toLowerCase()}` : null;
}


const MISSING_PRESENCE_NOTES = {
    bht: row => ({
        note: `Tanggal BHT belum diisi di SIPP${row.event_at ? ` (Putus ${String(row.event_at).slice(0, 10)})` : ''}.`,
        deltaBadge: 'BHT belum diisi'
    }),
    'kasasi-memory': row => ({
        note: row.delivered_at
            ? `Tanggal penerimaan memori kasasi masih kosong di SIPP, padahal tanggal penyerahan sudah terisi (${String(row.delivered_at).slice(0, 10)}).`
            : `Tanggal penerimaan memori kasasi belum diisi di SIPP${row.event_at ? ` (Permohonan ${String(row.event_at).slice(0, 10)})` : ''}.`,
        deltaBadge: row.delivered_at ? 'Tgl terima kosong' : 'Memori belum diterima'
    }),
    'pk-memory': row => ({
        note: `Tanggal penerimaan memori PK belum diisi di SIPP${row.event_at ? ` (Permohonan ${String(row.event_at).slice(0, 10)})` : ''}.`,
        deltaBadge: 'Memori PK kosong'
    }),
    'pk-counter': row => ({
        note: `Tanggal penerimaan kontra memori PK belum diisi di SIPP${row.event_at ? ` (Permohonan ${String(row.event_at).slice(0, 10)})` : ''}.`,
        deltaBadge: 'Kontra PK kosong'
    }),
    dakwaan: () => ({
        note: 'Dokumen elektronik Dakwaan/Petitum belum diunggah di SIPP.',
        deltaBadge: 'E-Doc kosong'
    }),
    'tuntutan-doc': () => ({
        note: 'Dokumen elektronik Tuntutan belum diunggah di SIPP.',
        deltaBadge: 'Tuntutan kosong'
    }),
    'putusan-doc': () => ({
        note: 'Dokumen elektronik Putusan Akhir/Penetapan belum diunggah di SIPP.',
        deltaBadge: 'Putusan kosong'
    }),
    'putusan-anonim': () => ({
        note: 'Dokumen atau teks Anonimisasi Putusan belum diisi di SIPP.',
        deltaBadge: 'Anonim kosong'
    }),
    'court-calendar': () => ({
        note: 'Dokumen elektronik Rencana Persidangan (Court Calendar) belum diunggah di SIPP.',
        deltaBadge: 'Court Calendar kosong'
    }),
    'lapor-mediasi': () => ({
        note: 'Tanggal laporan mediator belum diisi di SIPP.',
        deltaBadge: 'Laporan mediasi kosong'
    }),
    'lapor-diversi': () => ({
        note: 'Tanggal laporan hakim diversi belum diisi di SIPP.',
        deltaBadge: 'Laporan diversi kosong'
    }),
    'nilai-sengketa': () => ({
        note: 'Nilai sengketa gugatan sederhana belum diisi (> 0) di SIPP.',
        deltaBadge: 'Nilai sengketa kosong'
    }),
    'agenda-terakhir': () => ({
        note: 'Agenda pada jadwal sidang terakhir bukan Putusan/Penetapan.',
        deltaBadge: 'Agenda tidak sesuai'
    }),
    'publikasi-pihak': row => ({
        note: `Flag publikasi pihak lokal masih "${row.flag_text || 'Y'}" — perkara wajib anonimisasi harus "T" (Tidak dipublikasikan).`,
        deltaBadge: 'Flag bukan T'
    }),
    penahanan: () => ({
        note: 'Ada baris penahanan yang belum bertanggal selesai atau berakhir sebelum tanggal putusan.',
        deltaBadge: 'Penahanan perlu dicek'
    }),
    'sisa-biaya': () => ({
        note: 'Sisa panjar biaya perkara tingkat pertama masih lebih dari Rp 0.',
        deltaBadge: 'Sisa panjar > 0'
    }),
    arsip: () => ({
        note: 'Tanggal masuk arsip lebih dari 3 hari kalender setelah tanggal BHT.',
        deltaBadge: 'Arsip > 3 hari'
    }),
    evidence: () => ({
        note: 'Isian jenis barang bukti belum tercatat di SIPP.',
        deltaBadge: 'Barang bukti kosong'
    })
};

function assessCompliance(mode, row, ruleKey = null) {
    // Mode tanpa acuan tanggal: diputuskan sebelum pemeriksaan tanggal.
    if (mode === 'evidence') return ['unknown', 'Bukti lokal tersedia untuk ditinjau; status tidak dapat dipastikan dari kolom ini.', null];
    if (mode === 'presence') {
        if (row.present === 1) return ['matched', 'Memenuhi syarat yang diperiksa dari data lokal.', null];
        if (row.present === 0) {
            if (typeof row.event_label === 'string' && row.event_label.includes('belum input relaas')) {
                return ['review', 'Belum ada entri & unggahan E-Doc Relaas Panggilan Sidang Pertama di SIPP.', { deltaBadge: 'Relaas belum diinput' }];
            }
            const formatter = ruleKey ? MISSING_PRESENCE_NOTES[ruleKey] : null;
            if (formatter) {
                const { note, deltaBadge } = formatter(row);
                return ['review', note, { deltaBadge }];
            }
            return ['review', 'Belum lengkap di SIPP: dokumen/isian wajib pada indikator ini masih kosong.', { deltaBadge: 'Belum diisi' }];
        }
        return ['unknown', 'Ketersediaan catatan tidak dapat diperiksa.', null];
    }
    if (mode === 'code') {
        const expected = row.code_expected;
        const actual = typeof row.code_actual === 'string' ? row.code_actual.trim() : '';
        if (!expected) return ['unknown', 'Kode satker resmi tidak tersedia dari EIS untuk periode ini.', null];
        if (!actual) return ['unknown', 'Nomor perkara tidak memuat kode satker.', null];
        const ok = actual === expected;
        return [ok ? 'matched' : 'review', `Kode pada nomor: ${actual} · kode EIS: ${expected}.`, ok ? null : { deltaBadge: `${actual} ≠ ${expected}` }];
    }
    if (mode === 'mediation') {
        const hasil = typeof row.hasil_mediasi === 'string' ? row.hasil_mediasi.trim().toUpperCase() : '';
        const agreed = typeof row.mediasi_berhasil === 'string' && !row.mediasi_berhasil.startsWith('0000');
        if (['Y', 'Y1', 'Y2'].includes(hasil) || agreed) return ['matched', `Hasil mediasi ${hasil || 'berhasil'}.`, null];
        if (hasil === 'T') return ['review', 'Mediasi selesai tanpa kesepakatan (kode T).', { deltaBadge: 'Kode T' }];
        if (!hasil) return ['unknown', 'Hasil mediasi belum diisi di SIPP.', null];
        return ['unknown', `Kode hasil mediasi ${hasil} belum dipetakan.`, null];
    }
    if (mode === 'version') {
        const installed = row.value == null ? '' : String(row.value).trim();
        const expected = row.version_expected;
        const latest = row.version_latest;
        if (!installed) return ['unknown', 'Versi SIPP terpasang tidak tercatat di basis data satker.', null];
        if (!expected) return ['unknown', `Versi terpasang ${installed}; versi yang dinilai EIS tidak tersedia.`, null];
        const note = `Versi terpasang ${installed} · EIS ${expected}${latest ? ` · terbaru ${latest}` : ''}.`;
        const ok = installed === expected;
        return [ok ? 'matched' : 'review', note, ok ? null : { deltaBadge: `v${installed} < v${expected}` }];
    }

    if (mode === 'date24_or_present') {
        const start = parseLocalTimestamp(row.event_at);
        const end = parseLocalTimestamp(row.comparison_at);
        if (!start) return ['unknown', 'Tanggal acuan tidak tercatat.', null];
        if (!end) return ['matched', 'Tanggal penetapan tercatat; waktu input tidak tersimpan di SIPP dan tidak dinilai EIS.', null];
        const elapsed = (end.date - start.date) / day;
        if (elapsed < 0) return ['unknown', 'Waktu input lebih awal dari tanggal acuan.', null];
        if (elapsed <= 1) return ['matched', `Tercatat ${elapsed} hari setelah tanggal acuan.`, null];
        const over = elapsed - 1;
        return ['review', `Terlambat +${over} hari (${elapsed} hari setelah tanggal acuan · batas 1×24 jam).`, { elapsedDays: elapsed, limitDays: 1, overByDays: over, deltaBadge: `Terlambat +${over} hari` }];
    }

    // Mode berbasis tanggal.
    const start = parseLocalTimestamp(row.event_at), end = parseLocalTimestamp(row.comparison_at);
    if (!start || !end) {
        if (!start && end) {
            const evLabel = row.event_label || 'Tanggal acuan';
            const cmpLabel = row.comparison_label || 'Tanggal pembanding';
            const cmpDate = String(row.comparison_at).slice(0, 10);
            return ['unknown', `${evLabel} masih kosong di SIPP, sehingga ketepatan waktu ${cmpLabel} (${cmpDate}) belum bisa dihitung.`, { deltaBadge: 'Tgl acuan kosong' }];
        }
        if (start && !end) {
            const evLabel = row.event_label || 'Tanggal acuan';
            const cmpLabel = row.comparison_label || 'Tanggal pembanding';
            const evDate = String(row.event_at).slice(0, 10);
            return ['unknown', `${cmpLabel} masih kosong di SIPP (${evLabel}: ${evDate}).`, { deltaBadge: 'Tgl pembanding kosong' }];
        }
        return ['unknown', 'Tanggal atau waktu pembanding belum lengkap.', null];
    }
    if (end.date < start.date) {
        if (mode === 'date24_early') return ['matched', 'Diinput atau diunggah sebelum tanggal acuan (dihitung sesuai di EIS).', null];
        return ['unknown', 'Urutan tanggal tidak konsisten.', null];
    }
    if (start.precise && end.precise && end.time < start.time) {
        if (mode === 'date24_early') return ['matched', 'Tercatat sebelum waktu acuan (dihitung sesuai di EIS).', null];
        return ['unknown', 'Urutan tanggal tidak konsisten.', null];
    }
    if (mode === 'months') {
        const limit = Number(row.limit_months);
        if (!Number.isInteger(limit) || limit < 0) return ['unknown', 'Batas bulan tidak diketahui untuk indikator ini.', null];
        const from = new Date(start.date);
        const deadline = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + limit, from.getUTCDate());
        const elapsedDays = (end.date - start.date) / day;
        if (end.date > deadline) {
            const over = Math.max(1, Math.round((end.date - deadline) / day));
            return ['review', `Melewati batas ${limit} bulan (+${over} hari; total ${elapsedDays} hari kalender).`, { elapsedDays, overByDays: over, deltaBadge: `Lewat +${over} hari` }];
        }
        return ['matched', `${elapsedDays} hari · batas ${limit} bulan kalender.`, { elapsedDays, overByDays: 0 }];
    }
    if (mode === 'businessdays') {
        const limit = Number(row.limit_days);
        if (!Number.isInteger(limit) || limit < 0) return ['unknown', 'Batas hari kerja tidak diketahui.', null];
        let count = 0;
        for (let cursor = start.date + day; cursor <= end.date; cursor += day) {
            const d = new Date(cursor);
            const weekday = d.getUTCDay();
            if (weekday === 0 || weekday === 6) continue;
            if (isHoliday(d.toISOString().slice(0, 10))) continue;
            count++;
        }
        if (count > limit) {
            const over = count - limit;
            return ['review', `Terlambat +${over} hari kerja (${count} hari kerja · batas ${limit} hari kerja, libur nasional dikecualikan).`, { elapsedDays: count, limitDays: limit, overByDays: over, deltaBadge: `Terlambat +${over} hk` }];
        }
        return ['matched', `${count} hari kerja · batas ${limit} hari kerja (libur nasional dikecualikan).`, { elapsedDays: count, limitDays: limit, overByDays: 0 }];
    }
    if (mode === 'days') {
        const limit = Number(row.limit_days);
        if (row.limit_days == null || !Number.isInteger(Number(row.limit_days)) || Number(row.limit_days) < 0) return ['unknown', 'Batas hari tidak diketahui untuk peristiwa ini.', null];
        const elapsed = (end.date - start.date) / day;
        if (elapsed > limit) {
            const over = elapsed - limit;
            return ['review', `Terlambat +${over} hari (${elapsed} hari kalender · batas ${limit} hari).`, { elapsedDays: elapsed, limitDays: limit, overByDays: over, deltaBadge: `Terlambat +${over} hari` }];
        }
        return ['matched', `${elapsed} hari kalender · batas ${limit} hari.`, { elapsedDays: elapsed, limitDays: limit, overByDays: 0 }];
    }
    // Batas 1x24 jam diukur pada tanggal: selisih hari kalender <= 1 dianggap tepat waktu.
    // Jam pada SIPP sering tidak tersimpan, sehingga rentang jam tidak dipakai sebagai penentu.
    const elapsedDays = (end.date - start.date) / day;
    if (elapsedDays <= 1) return ['matched', `Tercatat ${elapsedDays} hari setelah tanggal acuan (batas 1×24 jam).`, { elapsedDays, limitDays: 1, overByDays: 0 }];
    const over = elapsedDays - 1;
    return ['review', `Terlambat +${over} hari (${elapsedDays} hari setelah tanggal acuan · batas 1×24 jam).`, { elapsedDays, limitDays: 1, overByDays: over, deltaBadge: `Terlambat +${over} hari` }];
}

function execComplianceOnce(key, period, cutoff) {
    const pyBin = process.env.NATUNASAKTI_PYTHON || 'python';
    const args = [reader, '--eis-compliance', key, period];
    if (cutoff) args.push(cutoff);
    return new Promise((resolve, reject) => {
        execFile(pyBin, args, {
            encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024
        }, (error, stdout) => {
            if (error) return reject(Object.assign(new Error('Pemeriksaan Kepatuhan di SIPP lokal gagal.'), { code: 'SIPP_AUDIT_READ' }));
            try {
                const data = JSON.parse(stdout);
                if (!Array.isArray(data.rows) || typeof data.basis !== 'string' || !['days', 'date24', 'date24_early', 'presence', 'evidence', 'months', 'businessdays', 'code', 'mediation', 'version', 'date24_or_present'].includes(data.mode)) {
                    throw new TypeError('Invalid compliance response');
                }
                resolve(data);
            } catch (e) { reject(e); }
        });
    });
}

async function readCompliance(key, period, cutoff) {
    try {
        return await execComplianceOnce(key, period, cutoff);
    } catch (firstErr) {
        if (firstErr?.code !== 'SIPP_AUDIT_READ') throw firstErr;
        await new Promise(resolve => setTimeout(resolve, 600));
        return execComplianceOnce(key, period, cutoff);
    }
}

function evaluateComplianceData(db, key, data, expect, { cutoff = null, staffMap = null } = {}) {
    const resolveCaseMeta = buildLocalCaseLookup(db);
    const mergedStaff = staffMap || data?.staff || {};
    const counts = { matched: 0, review: 0, unknown: 0 };
    const snapshotCounts = { matched: 0, review: 0, unknown: 0, afterSnapshot: 0 };
    let nonPdfCount = 0;
    let fixedAfterSnapshotCount = 0;
    const snapshotDay = expect?.snapshotAt ? String(expect.snapshotAt).slice(0, 10) : null;
    const fixableRule = isRuleFixable(key, data.mode);

    const rows = (data.rows || []).map(row => {
        const merged = expect && typeof expect === 'object' ? { ...row, ...expect } : row;
        const [state, baseNote, meta] = assessCompliance(data.mode, merged, key);
        const updatedAfterSnapshot = Boolean(
            !cutoff && snapshotDay && typeof row.comparison_at === 'string' &&
            row.comparison_at.slice(0, 10) >= snapshotDay
        );
        const trimmedPath = typeof row.doc_path === 'string' ? row.doc_path.trim() : '';
        const ext = docExt(trimmedPath);
        const docName = trimmedPath ? path.posix.basename(trimmedPath.replaceAll('\\', '/')) : null;
        const nonPdf = state === 'matched' && ext && ext !== '.pdf' ? ext : null;
        if (nonPdf) nonPdfCount++;
        let note = nonPdf ? `Unggahan tercatat di SIPP, tetapi format bukan PDF (${nonPdf}).` : baseNote;
        if (updatedAfterSnapshot) {
            snapshotCounts.afterSnapshot++;
            if (state === 'matched') {
                fixedAfterSnapshotCount++;
                note += ` · Diperbaiki/diinput setelah snapshot EIS (${snapshotDay}); menunggu sinkron MIS & pembaruan EIS.`;
            }
        } else {
            snapshotCounts[state]++;
        }
        counts[state]++;

        const nomorPerkara = row.nomor_perkara ?? (data.mode === 'version' ? 'Tingkat satuan kerja' : null);
        const caseMeta = resolveCaseMeta(row.nomor_perkara || null, mergedStaff[row.nomor_perkara] || null);
        return {
            id: caseMeta.id,
            nomorPerkara,
            track: caseMeta.track,
            hakim: caseMeta.hakim,
            pp: caseMeta.pp,
            js: caseMeta.js,
            hasWaContact: caseMeta.hasWaContact,
            eventAt: row.event_at || null,
            comparisonAt: row.comparison_at || null,
            eventLabel: row.event_label ?? 'Tanggal acuan',
            comparisonLabel: row.comparison_label ?? 'Tanggal pembanding',
            present: row.present ?? null,
            flagText: row.flag_text ?? null,
            docExt: ext,
            docName,
            nonPdf,
            docPath: nonPdf ? trimmedPath : null,
            fixable: state === 'review' ? fixableRule : false,
            updatedAfterSnapshot,
            overByDays: meta?.overByDays ?? null,
            deltaBadge: meta?.deltaBadge ?? null,
            state,
            note
        };
    });

    return {
        status: 'partial',
        findings: [],
        reason: cutoff ? `${data.basis} Data dibaca dari SIPP sampai ${cutoff} (batas manual).` : data.basis,
        context: {
            kind: 'compliance',
            ruleKey: key,
            mode: data.mode,
            basis: data.basis,
            cutoff,
            snapshotDay,
            rows,
            counts,
            snapshotCounts,
            fixedAfterSnapshotCount,
            nonPdfCount,
            checkedAt: new Date().toISOString()
        }
    };
}

async function getLocalCompliance(db, key, period, asOf, expect) {
    // Baris dibaca langsung dari SIPP lewat SSH, bukan dari cache perkara lokal, sehingga
    // MAX(sipp_last_sync) tidak boleh dipakai sebagai batas: cache yang tertinggal membuat
    // periode berjalan tampak kosong.
    const cutoff = asOf ?? null;
    const data = await readCompliance(key, period, cutoff);
    return evaluateComplianceData(db, key, data, expect, { cutoff });
}

module.exports = { complianceKey, localAudit, assessCompliance, docExt, evaluateComplianceData, getLocalCompliance };
