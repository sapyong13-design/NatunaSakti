const zlib = require('node:zlib');

const MONTH_NAMES_ID = [
    '',
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember'
];

const MONTH_ALIAS_MAP = new Map([
    ['januari', 1], ['jan', 1], ['january', 1],
    ['februari', 2], ['pebruari', 2], ['feb', 2], ['february', 2],
    ['maret', 3], ['mar', 3], ['march', 3],
    ['april', 4], ['apr', 4],
    ['mei', 5], ['may', 5],
    ['juni', 6], ['jun', 6], ['june', 6],
    ['juli', 7], ['jul', 7], ['july', 7],
    ['agustus', 8], ['agu', 8], ['ags', 8], ['aug', 8], ['august', 8],
    ['september', 9], ['sept', 9], ['sep', 9],
    ['oktober', 10], ['okt', 10], ['oct', 10], ['october', 10],
    ['november', 11], ['nop', 11], ['nov', 11], ['nopember', 11],
    ['desember', 12], ['des', 12], ['dec', 12], ['december', 12]
]);

const DIPA_META = {
    '01': {
        kode: '01',
        satker: '672948',
        nama: 'DIPA 01',
        unit: 'Badan Urusan Administrasi',
        label: 'DIPA 01 · BUA (672948)'
    },
    '03': {
        kode: '03',
        satker: '672949',
        nama: 'DIPA 03',
        unit: 'Ditjen Badan Peradilan Umum',
        label: 'DIPA 03 · Badilum (672949)'
    }
};

function decodePdfLiteralString(src, startIdx) {
    let i = startIdx + 1; // skip opening '('
    let out = '';
    let depth = 1;
    while (i < src.length && depth > 0) {
        const ch = src[i];
        if (ch === '\\' && i + 1 < src.length) {
            const nx = src[i + 1];
            if (nx === 'n') { out += '\n'; i += 2; }
            else if (nx === 'r') { out += '\r'; i += 2; }
            else if (nx === 't') { out += '\t'; i += 2; }
            else if (nx === 'b') { out += '\b'; i += 2; }
            else if (nx === 'f') { out += '\f'; i += 2; }
            else if (nx === '\r' || nx === '\n') {
                i += (nx === '\r' && src[i + 2] === '\n') ? 3 : 2;
            } else if (/[0-7]/.test(nx)) {
                const octMatch = src.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
                const oct = octMatch ? octMatch[0] : nx;
                out += String.fromCharCode(parseInt(oct, 8));
                i += 1 + oct.length;
            } else {
                out += nx;
                i += 2;
            }
        } else if (ch === '(') {
            depth += 1;
            out += '(';
            i += 1;
        } else if (ch === ')') {
            depth -= 1;
            if (depth > 0) out += ')';
            i += 1;
        } else {
            out += ch;
            i += 1;
        }
    }
    return { text: out, nextIdx: i };
}

function decodePdfHexString(hexRaw) {
    const clean = hexRaw.replace(/[^0-9a-fA-F]/g, '');
    const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
    if (!padded) return '';
    const buf = Buffer.from(padded, 'hex');
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
        let out = '';
        for (let i = 2; i + 1 < buf.length; i += 2) {
            out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
        }
        return out;
    }
    return buf.toString('latin1');
}

function extractTextOperators(content) {
    const items = [];
    const btBlocks = content.match(/\bBT\b[\s\S]*?\bET\b/g) || [];
    for (const blk of btBlocks) {
        let x = 0;
        let y = 0;
        const lines = blk.split(/\r?\n/);
        for (const ln of lines) {
            const tm = /([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm\b/.exec(ln);
            if (tm) {
                x = parseFloat(tm[5]);
                y = parseFloat(tm[6]);
            }
            const td = /([-\d.]+)\s+([-\d.]+)\s+T[dD]\b/.exec(ln);
            if (td) {
                x += parseFloat(td[1]);
                y += parseFloat(td[2]);
            }

            const hasTjArr = /\[([\s\S]*?)\]\s*TJ\b/.exec(ln);
            const isSingleTj = !hasTjArr && (/\)\s*Tj\b/.test(ln) || />\s*Tj\b/.test(ln));
            if (!hasTjArr && !isSingleTj) continue;

            const src = hasTjArr ? hasTjArr[1] : ln;
            const parts = [];
            let i = 0;
            while (i < src.length) {
                if (src[i] === '(') {
                    const decoded = decodePdfLiteralString(src, i);
                    parts.push(decoded.text);
                    i = decoded.nextIdx;
                } else if (src[i] === '<' && src[i + 1] !== '<') {
                    const closeIdx = src.indexOf('>', i + 1);
                    if (closeIdx === -1) break;
                    parts.push(decodePdfHexString(src.slice(i + 1, closeIdx)));
                    i = closeIdx + 1;
                } else {
                    i += 1;
                }
            }
            const joined = parts.join('').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
            if (joined) {
                items.push({ x, y, text: joined });
            }
        }
    }
    return items;
}

function groupItemsIntoRows(items, tolerance = 3.5) {
    const rows = [];
    for (const item of items) {
        let row = rows.find(r => Math.abs(r.y - item.y) <= tolerance);
        if (!row) {
            row = { y: item.y, cells: [] };
            rows.push(row);
        }
        row.cells.push(item);
    }
    rows.sort((a, b) => b.y - a.y);
    for (const row of rows) {
        row.cells.sort((a, b) => a.x - b.x);
    }
    return rows;
}

function extractPdfPageItems(pdfBuffer) {
    const buf = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer || '');
    const s = buf.toString('latin1');
    const pages = [];
    const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let m;
    while ((m = re.exec(s)) !== null) {
        const raw = Buffer.from(m[1], 'latin1');
        let text;
        try {
            text = zlib.inflateSync(raw).toString('latin1');
        } catch {
            text = m[1];
        }
        if (text.includes('BT') && (text.includes('Tj') || text.includes('TJ'))) {
            const items = extractTextOperators(text);
            if (items.length > 0) {
                pages.push(groupItemsIntoRows(items));
            }
        }
    }
    return pages;
}

function parseFilenamePeriod(filename = '', folderYear = null) {
    const clean = String(filename || '').replace(/\.[^.]+$/, '');
    const yearMatch = clean.match(/\b(20\d{2})\b/);
    const tahun = yearMatch ? Number(yearMatch[1]) : (Number.isInteger(Number(folderYear)) ? Number(folderYear) : null);

    // Strip "DIPA 01 dan 03" before numeric month detection so 01/03 aren't misread as month!
    const stripped = clean
        .replace(/dipa\s*0?1\s*(?:dan|&|-|,)\s*0?3/gi, ' ')
        .replace(/dipa\s*0?[13]/gi, ' ');

    const tokens = stripped.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    let bulan = null;
    for (const tok of tokens) {
        if (MONTH_ALIAS_MAP.has(tok)) {
            bulan = MONTH_ALIAS_MAP.get(tok);
            break;
        }
    }

    if (bulan === null) {
        const numMonth = stripped.match(/(?:^|[_\-\s])(0?[1-9]|1[0-2])[_\-\s]+(20\d{2})\b/);
        if (numMonth) {
            bulan = Number(numMonth[1]);
        }
    }

    const isAnnualSummary = bulan === null && tokens.includes('tahun');
    if (isAnnualSummary) {
        bulan = 12;
    }

    return {
        tahun,
        bulan,
        isAnnualSummary,
        periodStartMonth: isAnnualSummary ? 1 : bulan,
        periodEndMonth: bulan
    };
}

function parseBudgetNumber(raw, { allowPercent = false } = {}) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw).trim();
    if (!s) return null;
    if (allowPercent) {
        s = s.replace(/[()%]/g, '').trim();
        if (!/^-?\d+(?:[.,]\d+)?$/.test(s)) return null;
        if (s.includes(',') && !s.includes('.')) {
            const parts = s.split(',');
            if (parts.length === 2 && parts[1].length <= 2) {
                return Number(`${parts[0]}.${parts[1]}`);
            }
            return Number(s.replace(/,/g, ''));
        }
        return Number(s.replace(/,/g, ''));
    }

    s = s.replace(/[%\s]/g, '');
    if (!/^-?[\d.,]+$/.test(s)) return null;

    const neg = s.startsWith('-');
    const body = neg ? s.slice(1) : s;
    const hasComma = body.includes(',');
    const hasDot = body.includes('.');

    let normalized;
    if (hasComma && !hasDot) {
        normalized = body.replace(/,/g, '');
    } else if (hasDot && !hasComma) {
        const dotParts = body.split('.');
        if (dotParts.length > 2 || (dotParts.length === 2 && dotParts[1].length === 3)) {
            normalized = body.replace(/\./g, '');
        } else {
            normalized = body;
        }
    } else if (hasComma && hasDot) {
        const lastComma = body.lastIndexOf(',');
        const lastDot = body.lastIndexOf('.');
        if (lastComma > lastDot) {
            normalized = body.replace(/\./g, '').replace(',', '.');
        } else {
            normalized = body.replace(/,/g, '');
        }
    } else {
        normalized = body;
    }

    const num = Number(neg ? `-${normalized}` : normalized);
    return Number.isFinite(num) ? Math.round(num) : null;
}

function emptyMoneyBucket() {
    return { pagu: 0, lockPagu: 0, realisasiLalu: 0, realisasiBulanIni: 0, realisasiSd: 0, sisa: 0, persen: 0 };
}

function finalizeMoneyBucket(bucket) {
    const pagu = Number(bucket.pagu || 0);
    const lockPagu = Number(bucket.lockPagu || 0);
    const realisasiLalu = Number(bucket.realisasiLalu || 0);
    const realisasiBulanIni = Number(bucket.realisasiBulanIni || 0);
    const realisasiSd = Number(bucket.realisasiSd || 0);
    const sisa = bucket.sisa !== undefined && bucket.sisa !== null
        ? Number(bucket.sisa)
        : (pagu - lockPagu - realisasiSd);
    const persen = pagu > 0 ? Number(((realisasiSd / pagu) * 100).toFixed(2)) : 0;
    return { pagu, lockPagu, realisasiLalu, realisasiBulanIni, realisasiSd, sisa, persen };
}

function emptyByJenisBelanja() {
    return {
        pegawai: emptyMoneyBucket(),
        barang: emptyMoneyBucket(),
        modal: emptyMoneyBucket(),
        lainnya: emptyMoneyBucket()
    };
}

function jenisFromAkun(akunCode) {
    const prefix = String(akunCode || '').slice(0, 2);
    if (prefix === '51') return 'pegawai';
    if (prefix === '52') return 'barang';
    if (prefix === '53') return 'modal';
    return 'lainnya';
}

function classifySaktiRowText(rawText) {
    const text = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;

    if (/^JUMLAH\s+SELURUHNYA$/i.test(text)) {
        return { level: 'total', code: 'TOTAL', uraian: 'JUMLAH SELURUHNYA' };
    }

    // Item: 000001. Uraian
    let m = /^(\d{6})\.\s*(.*)$/.exec(text);
    if (m) return { level: 'item', code: m[1], uraian: m[2].trim() };

    // Akun: 511111 Uraian
    m = /^(\d{6})\s+(.+)$/.exec(text);
    if (m) return { level: 'akun', code: m[1], uraian: m[2].trim(), jenisBelanja: jenisFromAkun(m[1]) };

    // SubKomponen: 005.0A Uraian
    m = /^(\d{3}\.[0-9A-Z]{2})\s+(.+)$/.exec(text);
    if (m) return { level: 'subkomponen', code: m[1], uraian: m[2].trim() };

    // Komponen: 005 Uraian
    m = /^(\d{3})\s+(.+)$/.exec(text);
    if (m) return { level: 'komponen', code: m[1], uraian: m[2].trim() };

    // Kegiatan: WA.6986 Uraian
    m = /^([A-Z]{2}\.\d{4})\s+(.+)$/.exec(text);
    if (m) return { level: 'kegiatan', code: m[1], uraian: m[2].trim() };

    // SubOutput: EBA.994 Uraian
    m = /^([A-Z]{3}\.[A-Z0-9]{3})\s+(.+)$/.exec(text);
    if (m) return { level: 'suboutput', code: m[1], uraian: m[2].trim() };

    // Program (handles glued "WAProgram Dukungan Manajemen")
    m = /^([A-Z]{2})(Program\b.*)$/.exec(text);
    if (m) return { level: 'program', code: m[1], uraian: m[2].trim() };
    m = /^([A-Z]{2})\s+(Program\b.*)$/i.exec(text);
    if (m) return { level: 'program', code: m[1], uraian: m[2].trim() };

    // Output: EBA Uraian (3 uppercase letters)
    m = /^([A-Z]{3})\s+(.+)$/.exec(text);
    if (m) return { level: 'output', code: m[1], uraian: m[2].trim() };

    return { level: 'unknown', code: '', uraian: text };
}

function isSaktiBoilerplateRow(text) {
    return (
        /^LAPORAN\s+REALISASI/i.test(text) ||
        /^LAPORAN\s+KETERSEDIAAN\s+DANA/i.test(text) ||
        /^Per\s+Program;/i.test(text) ||
        /^Periode\s+[A-Za-z]+\s+\d{4}/i.test(text) ||
        /^Kementerian\s*:/i.test(text) ||
        /^Unit\s+Organisasi/i.test(text) ||
        /^Satuan\s+Kerja/i.test(text) ||
        /^\*Lock\s+Pagu/i.test(text) ||
        /^\*SPM\s+Koreksi/i.test(text) ||
        /^Uraian\b.*Pagu\s+Revisi/i.test(text) ||
        /^Realisasi\s+TA\s+\d{4}/i.test(text) ||
        /^Periode\s+Lalu\b/i.test(text) ||
        /^SISA$/i.test(text) ||
        /^ANGGARAN$/i.test(text)
    );
}

function detectSaktiHeaderBounds(rows) {
    let headerBottomY = 0;
    let uraianMaxX = 340;
    // Left-edge x cutoffs (dynamic if header differs)
    const cutoffs = {
        paguStart: 340,
        lockStart: 425,
        laluStart: 495,
        iniStart: 570,
        sdStart: 646,
        pctStart: 712,
        sisaStart: 755
    };

    for (const r of rows) {
        const line = r.cells.map(c => c.text).join(' ');
        if (/Pagu\s+Revisi/i.test(line) && /Lock\s+Pagu/i.test(line)) {
            const paguCell = r.cells.find(c => /Pagu\s+Revisi/i.test(c.text));
            const lockCell = r.cells.find(c => /Lock\s+Pagu/i.test(c.text));
            if (paguCell) {
                uraianMaxX = paguCell.x - 10;
                cutoffs.paguStart = paguCell.x - 10;
            }
            if (lockCell) {
                cutoffs.lockStart = lockCell.x - 4;
            }
            headerBottomY = r.y;
        }
        if (/Periode\s+Lalu/i.test(line) && /Periode\s+Ini/i.test(line)) {
            const lalu = r.cells.find(c => /Periode\s+Lalu/i.test(c.text));
            const ini = r.cells.find(c => /Periode\s+Ini/i.test(c.text));
            const sd = r.cells.find(c => /s\.d\.\s*Periode/i.test(c.text));
            const pct = r.cells.find(c => c.text.trim() === '%');
            if (lalu) cutoffs.laluStart = lalu.x - 4;
            if (ini) cutoffs.iniStart = ini.x - 8;
            if (sd) cutoffs.sdStart = sd.x - 5;
            if (pct) cutoffs.pctStart = pct.x - 15;
            headerBottomY = headerBottomY ? Math.min(headerBottomY, r.y) : r.y;
        }
        if (/^ANGGARAN$/i.test(line.trim()) && r.y > 380) {
            const ang = r.cells.find(c => /^ANGGARAN$/i.test(c.text.trim()));
            if (ang) cutoffs.sisaStart = ang.x - 4;
        }
    }

    return { headerBottomY, uraianMaxX, cutoffs };
}

function mapSaktiNumericCells(numCells, cutoffs) {
    const out = {};
    for (const c of numCells) {
        const val = c.text.trim();
        const isPctToken = val.includes('%');
        const x = c.x;

        let key;
        if (isPctToken) {
            key = 'pct';
        } else if (x >= cutoffs.sisaStart) {
            key = 'sisa';
        } else if (x >= cutoffs.pctStart) {
            key = 'pct';
        } else if (x >= cutoffs.sdStart) {
            key = 'realisasiSd';
        } else if (x >= cutoffs.iniStart) {
            key = 'realisasiBulanIni';
        } else if (x >= cutoffs.laluStart) {
            key = 'realisasiLalu';
        } else if (x >= cutoffs.lockStart) {
            key = 'lockPagu';
        } else {
            key = 'pagu';
        }

        const parsed = key === 'pct'
            ? parseBudgetNumber(val, { allowPercent: true })
            : parseBudgetNumber(val);
        if (parsed !== null) {
            out[key] = parsed;
        }
    }
    return out;
}

function parseSaktiDocument(pages, fileMeta) {
    const sections = {
        '01': { ...DIPA_META['01'], summary: null, byJenisBelanja: emptyByJenisBelanja(), rows: [], detailLevel: 'sakti_detail' },
        '03': { ...DIPA_META['03'], summary: null, byJenisBelanja: emptyByJenisBelanja(), rows: [], detailLevel: 'sakti_detail' }
    };

    let detectedTahun = fileMeta.tahun;
    let detectedBulan = fileMeta.bulan;

    const parentState = {
        '01': { program: null, kegiatan: null, output: null, suboutput: null, komponen: null, subkomponen: null, akun: null },
        '03': { program: null, kegiatan: null, output: null, suboutput: null, komponen: null, subkomponen: null, akun: null }
    };

    for (const pageRows of pages) {
        const headerText = pageRows.slice(0, 12).map(r => r.cells.map(c => c.text).join(' ')).join('\n');
        const taMatch = /LAPORAN\s+(?:REALISASI\s+SP2D|KETERSEDIAAN\s+DANA\s+DETAIL)\s+TA\s+(20\d{2})/i.exec(headerText);
        if (taMatch) detectedTahun = Number(taMatch[1]);
        const perMatch = /Periode\s+([A-Za-z]+)\s+(20\d{2})/i.exec(headerText);
        if (perMatch) {
            const bm = MONTH_ALIAS_MAP.get(perMatch[1].toLowerCase());
            if (bm) detectedBulan = bm;
            detectedTahun = Number(perMatch[2]);
        }

        let dipaKode = null;
        if (/\b672948\b/.test(headerText) || /Unit\s+Organisasi\s+01\b/i.test(headerText)) dipaKode = '01';
        else if (/\b672949\b/.test(headerText) || /Unit\s+Organisasi\s+03\b/i.test(headerText)) dipaKode = '03';
        if (!dipaKode) continue;

        const sec = sections[dipaKode];
        const parents = parentState[dipaKode];
        const { headerBottomY, uraianMaxX, cutoffs } = detectSaktiHeaderBounds(pageRows);

        // Filter body rows below table header & above footer notes
        const bodyRows = [];
        for (const r of pageRows) {
            if (headerBottomY && r.y >= headerBottomY - 6) continue;
            const joined = r.cells.map(c => c.text).join(' ').trim();
            if (!joined || isSaktiBoilerplateRow(joined)) continue;
            // Skip stray "%" floating right above JUMLAH SELURUHNYA
            if (/^[\d.,]+\s*%$/.test(joined) && r.cells.length === 1) continue;

            const textCells = [];
            const numCells = [];
            for (const c of r.cells) {
                const t = c.text.trim();
                const isRightNum = c.x >= uraianMaxX && /^-?[\d.,]+(?:\s*%)?$/.test(t);
                if (isRightNum) numCells.push(c);
                else textCells.push(c);
            }
            const labelText = textCells.map(c => c.text.trim()).join(' ').replace(/\s+/g, ' ').trim();
            // Rows with only a floating percentage cell (even "100.00" without "%") are wrapped label lines
            const dataNumCells = numCells.filter(c => !c.text.includes('%') && !(c.x >= cutoffs.pctStart && c.x < cutoffs.sisaStart));
            bodyRows.push({ y: r.y, labelText, numCells: dataNumCells.length > 0 ? numCells : [] });
        }

        // Merge wrapped text-only continuation lines into nearest data row
        const merged = [];
        let pendingPrefix = '';
        for (let idx = 0; idx < bodyRows.length; idx += 1) {
            const br = bodyRows[idx];
            if (br.numCells.length === 0) {
                if (!br.labelText) continue;
                const next = bodyRows[idx + 1];
                const prev = merged[merged.length - 1];
                const startsNewCode = /^(?:[A-Z]{2}\.\d{4}|[A-Z]{3}\.[A-Z0-9]{3}|\d{3}\.[0-9A-Z]{2}|\d{6}\.?|[A-Z]{2}Program|[A-Z]{3}\s|\d{3}\s)/i.test(br.labelText);
                const distNext = (next && next.numCells.length > 0) ? Math.abs(br.y - next.y) : Infinity;
                const distPrev = prev ? Math.abs(prev.y - br.y) : Infinity;

                if (startsNewCode && distNext <= 16) {
                    pendingPrefix = pendingPrefix ? `${pendingPrefix} ${br.labelText}` : br.labelText;
                } else if (distNext < distPrev && distNext <= 13) {
                    pendingPrefix = pendingPrefix ? `${pendingPrefix} ${br.labelText}` : br.labelText;
                } else if (distPrev <= 13 && prev) {
                    prev.labelText = `${prev.labelText} ${br.labelText}`.replace(/\s+/g, ' ').trim();
                } else if (distNext <= 16) {
                    pendingPrefix = pendingPrefix ? `${pendingPrefix} ${br.labelText}` : br.labelText;
                } else if (prev) {
                    prev.labelText = `${prev.labelText} ${br.labelText}`.replace(/\s+/g, ' ').trim();
                }
                continue;
            }
            const codePrefixRe = /^(?:[A-Z]{2}\.\d{4}|[A-Z]{3}\.[A-Z0-9]{3}|\d{3}\.[0-9A-Z]{2}|\d{6}\.?|[A-Z]{2}Program|[A-Z]{3}\s|\d{3}\s)/;
            const fullLabel = pendingPrefix
                ? (codePrefixRe.test(br.labelText) && !codePrefixRe.test(pendingPrefix)
                    ? `${br.labelText} ${pendingPrefix}`
                    : `${pendingPrefix} ${br.labelText}`
                ).replace(/\s+/g, ' ').trim()
                : br.labelText;
            pendingPrefix = '';
            merged.push({ y: br.y, labelText: fullLabel, numCells: br.numCells });
        }

        // Convert merged rows to structured hierarchy rows
        for (const mr of merged) {
            const nums = mapSaktiNumericCells(mr.numCells, cutoffs);
            if (nums.pagu === undefined && nums.realisasiSd === undefined) continue;

            const classified = classifySaktiRowText(mr.labelText);
            if (!classified) continue;

            const pagu = Number(nums.pagu || 0);
            const lockPagu = Number(nums.lockPagu || 0);
            const realisasiLalu = Number(nums.realisasiLalu || 0);
            const realisasiBulanIni = Number(nums.realisasiBulanIni || 0);
            const realisasiSd = Number(nums.realisasiSd || 0);
            const sisa = nums.sisa !== undefined ? Number(nums.sisa) : (pagu - lockPagu - realisasiSd);
            const persen = pagu > 0 ? Number(((realisasiSd / pagu) * 100).toFixed(2)) : 0;

            if (classified.level === 'total') {
                sec.summary = { pagu, lockPagu, realisasiLalu, realisasiBulanIni, realisasiSd, sisa, persen };
                continue;
            }

            // Update parent chain cleanly
            if (classified.level === 'program') {
                parents.program = { code: classified.code, uraian: classified.uraian };
                parents.kegiatan = parents.output = parents.suboutput = parents.komponen = parents.subkomponen = parents.akun = null;
            } else if (classified.level === 'kegiatan') {
                parents.kegiatan = { code: classified.code, uraian: classified.uraian };
                parents.output = parents.suboutput = parents.komponen = parents.subkomponen = parents.akun = null;
            } else if (classified.level === 'output') {
                parents.output = { code: classified.code, uraian: classified.uraian };
                parents.suboutput = parents.komponen = parents.subkomponen = parents.akun = null;
            } else if (classified.level === 'suboutput') {
                parents.suboutput = { code: classified.code, uraian: classified.uraian };
                parents.komponen = parents.subkomponen = parents.akun = null;
            } else if (classified.level === 'komponen') {
                parents.komponen = { code: classified.code, uraian: classified.uraian };
                parents.subkomponen = parents.akun = null;
            } else if (classified.level === 'subkomponen') {
                parents.subkomponen = { code: classified.code, uraian: classified.uraian };
                parents.akun = null;
            } else if (classified.level === 'akun') {
                parents.akun = { code: classified.code, uraian: classified.uraian, jenisBelanja: classified.jenisBelanja };
                const bucket = sec.byJenisBelanja[classified.jenisBelanja] || sec.byJenisBelanja.lainnya;
                bucket.pagu += pagu;
                bucket.lockPagu += lockPagu;
                bucket.realisasiLalu += realisasiLalu;
                bucket.realisasiBulanIni += realisasiBulanIni;
                bucket.realisasiSd += realisasiSd;
                bucket.sisa += sisa;
            }

            const rowJenis = classified.jenisBelanja || parents.akun?.jenisBelanja || 'lainnya';
            const parentCodes = {
                program: parents.program?.code || null,
                kegiatan: parents.kegiatan?.code || null,
                output: parents.output?.code || null,
                suboutput: parents.suboutput?.code || null,
                komponen: parents.komponen?.code || null,
                subkomponen: parents.subkomponen?.code || null,
                akun: parents.akun?.code || null
            };
            const breadcrumb = [
                parents.suboutput?.uraian,
                parents.subkomponen?.uraian && !/^TANPA SUB KOMPONEN$/i.test(parents.subkomponen.uraian)
                    ? parents.subkomponen.uraian
                    : null,
                classified.level === 'item' ? parents.akun?.uraian : null
            ].filter(Boolean).join(' › ');

            sec.rows.push({
                id: `${dipaKode}-${sec.rows.length + 1}`,
                level: classified.level,
                code: classified.code,
                uraian: classified.uraian,
                jenisBelanja: rowJenis,
                parentCodes,
                akunCode: parents.akun?.code || null,
                akunLabel: parents.akun?.uraian || null,
                breadcrumb,
                pagu,
                lockPagu,
                realisasiLalu,
                realisasiBulanIni,
                realisasiSd,
                sisa,
                persen
            });
        }
    }

    for (const kode of ['01', '03']) {
        const sec = sections[kode];
        for (const jk of Object.keys(sec.byJenisBelanja)) {
            sec.byJenisBelanja[jk] = finalizeMoneyBucket(sec.byJenisBelanja[jk]);
        }
        if (!sec.summary && sec.rows.length > 0) {
            const programs = sec.rows.filter(r => r.level === 'program');
            const source = programs.length > 0 ? programs : sec.rows.filter(r => r.level === 'akun');
            const sum = emptyMoneyBucket();
            for (const r of source) {
                sum.pagu += r.pagu;
                sum.lockPagu += r.lockPagu;
                sum.realisasiLalu += r.realisasiLalu;
                sum.realisasiBulanIni += r.realisasiBulanIni;
                sum.realisasiSd += r.realisasiSd;
                sum.sisa += r.sisa;
            }
            sec.summary = finalizeMoneyBucket(sum);
        } else if (!sec.summary) {
            sec.summary = emptyMoneyBucket();
        }
        sec.omspanBreakdown = null;
    }

    return {
        format: 'sakti_detail',
        tahun: detectedTahun,
        bulan: detectedBulan,
        periodStartMonth: 1,
        periodEndMonth: detectedBulan,
        isAnnualSummary: false,
        dipa01: sections['01'],
        dipa03: sections['03']
    };
}

function splitCellTokensByX(cells) {
    const out = [];
    for (const c of cells) {
        const tokens = c.text.trim().split(/\s+/).filter(Boolean);
        if (tokens.length <= 1) {
            out.push({ x: c.x, text: c.text.trim() });
            continue;
        }
        const step = 42;
        tokens.forEach((tok, idx) => {
            out.push({ x: c.x + idx * step, text: tok });
        });
    }
    return out;
}

function parseOmspanDocument(pages, fileMeta) {
    const sections = {
        '01': { ...DIPA_META['01'], summary: null, byJenisBelanja: emptyByJenisBelanja(), rows: [], detailLevel: 'summary', omspanBreakdown: null },
        '03': { ...DIPA_META['03'], summary: null, byJenisBelanja: emptyByJenisBelanja(), rows: [], detailLevel: 'summary', omspanBreakdown: null }
    };

    let periodStartMonth = fileMeta.periodStartMonth;
    let periodEndMonth = fileMeta.periodEndMonth;
    let isAnnualSummary = fileMeta.isAnnualSummary;
    let tahun = fileMeta.tahun;

    const colKeys = [
        { key: 'pegawai', re: /^Pegawai$/i },
        { key: 'barang', re: /^Barang$/i },
        { key: 'modal', re: /^Modal$/i },
        { key: 'bebanBunga', re: /^Beban\s*Bunga$/i },
        { key: 'subsidi', re: /^Subsidi$/i },
        { key: 'hibah', re: /^Hibah$/i },
        { key: 'bansos', re: /^Ban[-]?Sos$/i },
        { key: 'lainLain', re: /^Lain[-]?Lain$/i },
        { key: 'transfer', re: /^Transfer$/i },
        { key: 'total', re: /^Total$/i }
    ];

    for (const pageRows of pages) {
        const allText = pageRows.map(r => r.cells.map(c => c.text).join(' ')).join('\n');
        const bulanRange = /Bulan\s*:\s*(\d{1,2})\s*s\.d\.\s*(\d{1,2})/i.exec(allText);
        if (bulanRange) {
            periodStartMonth = Number(bulanRange[1]);
            periodEndMonth = Number(bulanRange[2]);
            isAnnualSummary = periodStartMonth === 1 && periodEndMonth === 12;
        }

        let dipaKode = null;
        if (/\b672948\b/.test(allText)) dipaKode = '01';
        else if (/\b672949\b/.test(allText)) dipaKode = '03';
        if (!dipaKode) continue;

        // Locate column header left/right boundaries
        const headerLefts = {};
        for (const r of pageRows) {
            for (const c of r.cells) {
                const t = c.text.trim();
                for (const def of colKeys) {
                    if (def.re.test(t) && headerLefts[def.key] === undefined) {
                        headerLefts[def.key] = c.x;
                    }
                }
            }
        }
        const orderedCols = colKeys
            .filter(d => headerLefts[d.key] !== undefined)
            .map(d => ({ key: d.key, leftX: headerLefts[d.key] }))
            .sort((a, b) => a.leftX - b.leftX);
        if (orderedCols.length < 4) continue;

        const firstColX = orderedCols[0].leftX;
        const numMinX = firstColX - 30;

        // Find column right-edges from header text (or midpoint to next column)
        const assignRowValues = (rowCells, field) => {
            const expanded = splitCellTokensByX(rowCells).filter(c => /^-?[\d.,]+%?$/.test(c.text));
            // Assign non-percentage value tokens to columns strictly by horizontal position
            const valTokens = expanded.filter(tok => {
                const isPct = tok.text.includes('%');
                return field === 'persen' ? isPct : !isPct;
            });
            for (const tok of valTokens) {
                const parsed = field === 'persen'
                    ? parseBudgetNumber(tok.text, { allowPercent: true })
                    : parseBudgetNumber(tok.text);
                if (parsed === null) continue;
                // Find the column whose interval contains tok.x (shifted slightly left for right-aligned digits)
                let chosen = orderedCols[0].key;
                for (let ci = 0; ci < orderedCols.length; ci += 1) {
                    const col = orderedCols[ci];
                    const next = orderedCols[ci + 1];
                    const minX = ci === 0 ? numMinX : col.leftX - 28;
                    const maxX = next ? next.leftX - 28 : Infinity;
                    if (tok.x >= minX && tok.x < maxX) {
                        chosen = col.key;
                        break;
                    }
                }
                breakdown[chosen][field] = parsed;
            }
        };

        // Find GRAND TOTAL block with generous vertical lookback (older OMSPAN puts PAGU 4 rows above GRAND TOTAL)
        const grandIdx = pageRows.findIndex(r => r.cells.some(c => /GRAND\s+TOTAL/i.test(c.text)));
        const searchStart = grandIdx >= 0 ? Math.max(0, grandIdx - 5) : 0;

        const breakdown = {};
        for (const d of colKeys) {
            breakdown[d.key] = { pagu: 0, realisasi: 0, sisa: 0, persen: 0 };
        }

        const isRowLabel = (row, regex) => {
            const txt = row.cells.filter(c => c.x < numMinX).map(c => c.text.trim()).join(' ').trim();
            return regex.test(txt);
        };

        let foundPagu = false;
        let foundReal = false;
        let foundSisa = false;
        for (let i = searchStart; i < pageRows.length; i += 1) {
            const r = pageRows[i];
            const ownNums = r.cells.filter(c => c.x >= numMinX && /^-?[\d.,]+%?$/.test(c.text.trim()));
            if (!foundPagu && isRowLabel(r, /^PAGU$/i)) {
                const targetNums = ownNums.length > 0
                    ? ownNums
                    : (i > 0 ? pageRows[i - 1].cells.filter(c => c.x >= numMinX && /^-?[\d.,]+%?$/.test(c.text.trim())) : []);
                if (targetNums.length > 0) {
                    assignRowValues(targetNums, 'pagu');
                    foundPagu = true;
                }
            } else if (!foundReal && isRowLabel(r, /^REALISASI$/i)) {
                const targetNums = ownNums.length > 0
                    ? ownNums
                    : (i > 0 ? pageRows[i - 1].cells.filter(c => c.x >= numMinX && /^-?[\d.,]+%?$/.test(c.text.trim())) : []);
                if (targetNums.length > 0) {
                    assignRowValues(targetNums, 'realisasi');
                    foundReal = true;
                }
            } else if (!foundSisa && isRowLabel(r, /^SISA$/i)) {
                const targetNums = ownNums.length > 0
                    ? ownNums
                    : (i > 0 ? pageRows[i - 1].cells.filter(c => c.x >= numMinX && /^-?[\d.,]+%?$/.test(c.text.trim())) : []);
                if (targetNums.length > 0) {
                    assignRowValues(targetNums, 'sisa');
                    foundSisa = true;
                }
            }
        }

        // Finalize percentages & sisa
        for (const d of colKeys) {
            const item = breakdown[d.key];
            if (item.sisa === 0 && item.pagu > 0 && item.realisasi > 0 && item.pagu !== item.realisasi) {
                item.sisa = item.pagu - item.realisasi;
            }
            item.persen = item.pagu > 0 ? Number(((item.realisasi / item.pagu) * 100).toFixed(2)) : 0;
        }

        const sec = sections[dipaKode];
        sec.omspanBreakdown = breakdown;
        const isCumulative = Boolean(periodStartMonth && periodEndMonth && periodStartMonth < periodEndMonth);
        const toBucket = src => finalizeMoneyBucket({
            pagu: src.pagu,
            lockPagu: 0,
            realisasiLalu: isCumulative ? 0 : 0,
            realisasiBulanIni: isCumulative ? 0 : src.realisasi,
            realisasiSd: src.realisasi,
            sisa: src.sisa
        });
        sec.byJenisBelanja = {
            pegawai: toBucket(breakdown.pegawai),
            barang: toBucket(breakdown.barang),
            modal: toBucket(breakdown.modal),
            lainnya: finalizeMoneyBucket({
                pagu: breakdown.bebanBunga.pagu + breakdown.subsidi.pagu + breakdown.hibah.pagu + breakdown.bansos.pagu + breakdown.lainLain.pagu + breakdown.transfer.pagu,
                lockPagu: 0,
                realisasiLalu: 0,
                realisasiBulanIni: isCumulative ? 0 : (breakdown.bebanBunga.realisasi + breakdown.subsidi.realisasi + breakdown.hibah.realisasi + breakdown.bansos.realisasi + breakdown.lainLain.realisasi + breakdown.transfer.realisasi),
                realisasiSd: breakdown.bebanBunga.realisasi + breakdown.subsidi.realisasi + breakdown.hibah.realisasi + breakdown.bansos.realisasi + breakdown.lainLain.realisasi + breakdown.transfer.realisasi,
                sisa: breakdown.bebanBunga.sisa + breakdown.subsidi.sisa + breakdown.hibah.sisa + breakdown.bansos.sisa + breakdown.lainLain.sisa + breakdown.transfer.sisa
            })
        };
        sec.summary = toBucket(breakdown.total);
    }

    for (const kode of ['01', '03']) {
        if (!sections[kode].summary) {
            sections[kode].summary = emptyMoneyBucket();
        }
    }

    return {
        format: 'omspan_summary',
        tahun,
        bulan: periodEndMonth || fileMeta.bulan,
        periodStartMonth: periodStartMonth || fileMeta.bulan,
        periodEndMonth: periodEndMonth || fileMeta.bulan,
        isAnnualSummary: Boolean(isAnnualSummary),
        dipa01: sections['01'],
        dipa03: sections['03']
    };
}

function combineDipaSections(dipa01, dipa03) {
    const sumField = (a, b) => finalizeMoneyBucket({
        pagu: Number(a?.pagu || 0) + Number(b?.pagu || 0),
        lockPagu: Number(a?.lockPagu || 0) + Number(b?.lockPagu || 0),
        realisasiLalu: Number(a?.realisasiLalu || 0) + Number(b?.realisasiLalu || 0),
        realisasiBulanIni: Number(a?.realisasiBulanIni || 0) + Number(b?.realisasiBulanIni || 0),
        realisasiSd: Number(a?.realisasiSd || 0) + Number(b?.realisasiSd || 0),
        sisa: Number(a?.sisa || 0) + Number(b?.sisa || 0)
    });

    const summary = sumField(dipa01?.summary, dipa03?.summary);
    const byJenisBelanja = {
        pegawai: sumField(dipa01?.byJenisBelanja?.pegawai, dipa03?.byJenisBelanja?.pegawai),
        barang: sumField(dipa01?.byJenisBelanja?.barang, dipa03?.byJenisBelanja?.barang),
        modal: sumField(dipa01?.byJenisBelanja?.modal, dipa03?.byJenisBelanja?.modal),
        lainnya: sumField(dipa01?.byJenisBelanja?.lainnya, dipa03?.byJenisBelanja?.lainnya)
    };
    return { summary, byJenisBelanja };
}

function formatPeriodeLabel({ tahun, bulan, isAnnualSummary }) {
    if (isAnnualSummary) return `Tahunan ${tahun}`;
    if (bulan >= 1 && bulan <= 12) return `${MONTH_NAMES_ID[bulan]} ${tahun}`;
    return String(tahun || '');
}

function parseLraPdf(pdfBuffer, { filename = '', folderYear = null } = {}) {
    const fileMeta = parseFilenamePeriod(filename, folderYear);
    const pages = extractPdfPageItems(pdfBuffer);
    if (pages.length === 0) {
        throw new Error(`PDF "${filename}" tidak berisi teks yang dapat dibaca.`);
    }
    const allHeaderText = pages
        .slice(0, 3)
        .map(r => r.slice(0, 10).map(x => x.cells.map(c => c.text).join(' ')).join(' '))
        .join('\n');

    let parsed;
    if (/LAPORAN\s+(?:REALISASI\s+SP2D|KETERSEDIAAN\s+DANA\s+DETAIL)/i.test(allHeaderText)) {
        parsed = parseSaktiDocument(pages, fileMeta);
    } else if (/REALISASI\s+BELANJA\s+SATKER/i.test(allHeaderText)) {
        parsed = parseOmspanDocument(pages, fileMeta);
    } else {
        throw new Error(`Format laporan PDF "${filename}" belum dikenali.`);
    }

    const tahun = parsed.tahun || fileMeta.tahun || new Date().getUTCFullYear();
    const bulan = parsed.bulan || fileMeta.bulan || 1;
    const isAnnualSummary = Boolean(parsed.isAnnualSummary);
    const combined = combineDipaSections(parsed.dipa01, parsed.dipa03);

    return {
        format: parsed.format,
        tahun,
        bulan,
        periodStartMonth: parsed.periodStartMonth || (isAnnualSummary ? 1 : bulan),
        periodEndMonth: parsed.periodEndMonth || bulan,
        isAnnualSummary,
        periodeLabel: formatPeriodeLabel({ tahun, bulan, isAnnualSummary }),
        dipa01: parsed.dipa01,
        dipa03: parsed.dipa03,
        combined
    };
}

module.exports = {
    MONTH_NAMES_ID,
    DIPA_META,
    extractPdfPageItems,
    parseFilenamePeriod,
    parseBudgetNumber,
    parseLraPdf,
    combineDipaSections
};
