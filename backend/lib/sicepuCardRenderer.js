/**
 * Renders crisp, portrait-friendly high-DPI PNG evidence cards (auto-paginated)
 * and concise opening WhatsApp captions with PP @mentions for Si Cepu alerts
 * & bot command replies.
 *
 * Uses Pure SVG + @resvg/resvg-wasm (WebAssembly) with bundled Geist TTF fonts —
 * zero Chromium/Puppeteer dependency, identical output on Windows & CentOS 7.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { formatShortIndoDate } = require('./sicepuRules');

const MAX_ROWS_PER_PAGE = 7;
const COMPACT_MAX_ROWS_PER_PAGE = 10;
const MAX_PAGES = 5;
const MAX_ROWS_PER_SECTION = 28;
const DEFAULT_MAX_PAGE_HEIGHT_PX = 1480;
const PNG_CACHE_MAX = 20;

const FONT_DIR = path.join(__dirname, '../assets/fonts');
const FONT_FILENAMES = ['Geist-Regular.ttf', 'Geist-SemiBold.ttf', 'Geist-Bold.ttf', 'GeistMono-Bold.ttf'];

let resvgModule = null;
let cachedFontBuffers = null;
let resvgInitPromise = null;
let lastRendererError = null;
const pngRenderCache = new Map();
const pngPagesCache = new Map();

function _lruGet(map, key) {
    if (!map.has(key)) return null;
    const val = map.get(key);
    map.delete(key);
    map.set(key, val);
    return val;
}

function _lruSet(map, key, val, max = PNG_CACHE_MAX) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > max) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
    }
}

function _makeRenderKey(kind, payload, opts = {}) {
    const hash = crypto.createHash('sha1');
    hash.update(kind);
    hash.update('|');
    hash.update(JSON.stringify(opts || {}));
    hash.update('|');
    hash.update(JSON.stringify(payload || {}));
    return hash.digest('hex');
}

function clearCardRenderCache() {
    pngRenderCache.clear();
    pngPagesCache.clear();
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const CARD_KNOWN_TITLES = new Map([
    ['s.h', 'S.H'],
    ['m.h', 'M.H'],
    ['s.h.i', 'S.H.I'],
    ['m.h.i', 'M.H.I'],
    ['m.kn', 'M.Kn'],
    ['s.kom', 'S.Kom'],
    ['m.kom', 'M.Kom'],
    ['s.e', 'S.E'],
    ['m.e', 'M.E'],
    ['s.t', 'S.T'],
    ['m.t', 'M.T'],
    ['s.sos', 'S.Sos'],
    ['s.ip', 'S.IP'],
    ['s.ag', 'S.Ag'],
    ['m.ag', 'M.Ag'],
    ['m.si', 'M.Si'],
    ['m.m', 'M.M'],
    ['m.a', 'M.A'],
    ['a.md', 'A.Md'],
    ['a.b', 'A.B'],
    ['a.ma', 'A.Ma'],
    ['dr', 'Dr'],
    ['drs', 'Drs'],
    ['dra', 'Dra'],
    ['h', 'H'],
    ['hj', 'Hj'],
    ['ir', 'Ir'],
    ['ph.d', 'Ph.D'],
    ['ll.m', 'LL.M'],
    ['s.psi', 'S.Psi'],
    ['s.pd', 'S.Pd'],
    ['m.pd', 'M.Pd']
]);

function formatPersonCompact(name) {
    const clean = String(name || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!clean) return '';
    return clean
        .split(',')
        .map((seg, idx) =>
            seg
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .map(token => {
                    const trailingDot = token.endsWith('.');
                    const core = trailingDot ? token.slice(0, -1) : token;
                    const lowerCore = core.toLowerCase();
                    if (CARD_KNOWN_TITLES.has(lowerCore)) {
                        return `${CARD_KNOWN_TITLES.get(lowerCore)}${trailingDot ? '.' : ''}`;
                    }
                    if (idx > 0 && /^[a-z](\.[a-z])*$/i.test(core)) {
                        return `${core.toUpperCase()}${trailingDot ? '.' : ''}`;
                    }
                    if (core.includes('.')) {
                        const formatted = core
                            .split('.')
                            .map(part => {
                                if (!part) return '';
                                if (part.length === 1) return part.toUpperCase();
                                return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
                            })
                            .join('.');
                        return `${formatted}${trailingDot ? '.' : ''}`;
                    }
                    if (/^[IVXLCDM]{1,4}$/.test(core)) return `${core}${trailingDot ? '.' : ''}`;
                    return `${core.charAt(0).toUpperCase()}${core.slice(1).toLowerCase()}${trailingDot ? '.' : ''}`;
                })
                .join(' ')
        )
        .filter(Boolean)
        .join(', ');
}

function formatPersonShortName(name) {
    const compact = formatPersonCompact(name);
    if (!compact) return '';
    return compact.split(',')[0].trim() || compact;
}

function splitCaseNumberParts(nomor) {
    const clean = cleanSvgText(nomor || '-');
    const m = /^(\d+\/[^/]+)(\/.*)$/.exec(clean);
    if (!m) return { core: clean, rest: '' };
    return { core: m[1], rest: m[2] };
}

const INDO_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
function formatCardIsoDate(value) {
    const s = String(value || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return s;
    const monthIdx = Number(m[2]) - 1;
    if (monthIdx < 0 || monthIdx > 11) return s;
    return `${Number(m[3])} ${INDO_MONTHS_SHORT[monthIdx]} ${m[1]}`;
}

function replaceInlineIsoDates(text) {
    return String(text || '').replace(/\b(\d{4}-\d{2}-\d{2})\b/g, d => formatCardIsoDate(d));
}

function formatCardRoomName(name) {
    let clean = String(name || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    clean = clean.replace(/^ruang\s+sidang\s+/i, 'Ruang ');
    if (!/^ruang\s+/i.test(clean) && clean.length > 0) {
        clean = `Ruang ${clean}`;
    }
    return clean
        .split(' ')
        .map(w => {
            if (/^[IVXLCDM]{1,4}$/i.test(w)) return w.toUpperCase();
            if (w.length <= 2) return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
            return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
        })
        .join(' ');
}

const AGENDA_ACRONYMS = new Set(['BAS', 'JPU', 'SIPP', 'BHT', 'PN', 'PT', 'MA', 'KTP', 'KK', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII']);
function formatCardAgenda(agenda) {
    const clean = cleanSvgText(agenda || '');
    if (!clean) return '';
    const letters = clean.match(/[A-Za-z]/g) || [];
    const uppers = clean.match(/[A-Z]/g) || [];
    // Only normalize ALL-CAPS shouting text; preserve mixed-case strings verbatim.
    if (letters.length < 12 || uppers.length / letters.length < 0.75) {
        return clean;
    }
    const lower = clean.toLowerCase();
    const withAcronyms = lower.replace(/\b[a-z]+\b/g, word => {
        const up = word.toUpperCase();
        if (AGENDA_ACRONYMS.has(up)) return up;
        return word;
    });
    return withAcronyms.charAt(0).toUpperCase() + withAcronyms.slice(1);
}

function isBhtDeadlineTodayOrOverdue(row = {}, targetDate = '') {
    const rawDays = row.daysUntilBht;
    const hasDays = rawDays !== null && rawDays !== undefined && rawDays !== '' && Number.isFinite(Number(rawDays));
    const isOverdue = row.stage === 'bht_overdue' || (hasDays && Number(rawDays) < 0);
    const cleanTarget = String(targetDate || '').slice(0, 10);
    const dueDate = String(row.dueDate || '').slice(0, 10);
    const arsipDueDate = String(row.arsipDueDate || '').slice(0, 10);
    const isDueToday =
        !isOverdue && (
            row.stage === 'bht_due_today' ||
            (cleanTarget && ((dueDate && dueDate === cleanTarget) || (arsipDueDate && arsipDueDate === cleanTarget))) ||
            (row.stage === 'post_bht_upload' && hasDays && Number(rawDays) === 0)
        );
    const deadlineDate =
        row.stage === 'post_bht_upload' && arsipDueDate
            ? arsipDueDate
            : (dueDate || arsipDueDate || '');
    return { isOverdue, isDueToday, deadlineDate };
}

function classifyBhtTaskPill(taskText) {
    const t = String(taskText || '');
    if (/arsip/i.test(t)) return 'Arsip SIPP';
    if (/input\s+tanggal\s+bht/i.test(t)) return 'Input BHT';
    if (/e-?doc\s+putusan|putusan\s+akhir/i.test(t)) return 'E-Doc Putusan';
    if (/anonim/i.test(t)) return 'Anonimisasi';
    if (/panjar|sisa\s+biaya/i.test(t)) return 'Sisa Panjar';
    if (/minutasi/i.test(t)) return 'Minutasi';
    if (/pbt|verstek/i.test(t)) return 'PBT Verstek';
    return 'Tindak Lanjut';
}

function shortenCardFindingText(message, ruleLabel = '') {
    let short = String(message || '').replace(/\s+/g, ' ').trim();
    if (!short) return '';
    const m = /^E-Doc BAS (?:sidang (\S+) )?diunggah (?:sebelum tanggal sidang|lebih awal) \(([^)]+)\);/.exec(short);
    if (m) {
        short = m[1]
            ? `BAS sidang ${m[1]} unggah dini (${m[2]}) — unggah ulang`
            : `BAS unggah dini (${m[2]}) — unggah ulang`;
    } else if (short === 'Penundaan / jadwal sidang berikutnya belum diinput di SIPP (aturan 1×24 jam).') {
        short = 'Belum input jadwal tunda (1×24 jam)';
    } else if (short === 'Dokumen Elektronik BAS belum diunggah di SIPP.') {
        short = 'E-Doc BAS belum diunggah';
    } else if (short === 'Agenda saksi, tetapi data saksi belum diinput di SIPP.') {
        short = 'Data saksi belum diinput';
    } else if (short === 'Agenda tuntutan, tetapi tanggal tuntutan belum diinput di SIPP.') {
        short = 'Tanggal tuntutan belum diinput';
    } else if (short === 'E-Doc tuntutan belum diunggah di SIPP.') {
        short = 'E-Doc tuntutan belum diunggah';
    } else if (short === 'Agenda putusan/penetapan, tetapi putusan akhir belum diinput di SIPP.') {
        short = 'Putusan akhir belum diinput';
    } else if (short === 'E-Doc putusan akhir belum diunggah di SIPP.') {
        short = 'E-Doc putusan akhir belum diunggah';
    }

    const label = String(ruleLabel || '').trim();
    if (/^e-doc bas$/i.test(label) && /^E-Doc BAS belum diunggah$/i.test(short)) {
        return 'Belum diunggah di SIPP';
    }
    if (/^putusan$/i.test(label)) {
        if (/^Putusan akhir belum diinput$/i.test(short)) return 'Amar belum diinput';
        if (/^E-Doc putusan akhir belum diunggah$/i.test(short)) return 'E-Doc belum diunggah';
    }
    if (/^tuntutan$/i.test(label)) {
        if (/^Tanggal tuntutan belum diinput$/i.test(short)) return 'Tanggal belum diinput';
        if (/^E-Doc tuntutan belum diunggah$/i.test(short)) return 'E-Doc belum diunggah';
    }
    if (/^anonimisasi$/i.test(label) && /^Perkara wajib anonimisasi, tetapi dokumen\/teks putusan anonim belum diisi\.?$/i.test(short)) {
        return 'Dokumen/teks anonimisasi belum diisi';
    }
    return short;
}

function compactHearingFindingsForCard(findings = []) {
    if (!Array.isArray(findings) || findings.length === 0) return [];
    const grouped = new Map();
    for (const f of findings) {
        const ruleLabel = String(f?.ruleLabel || 'Temuan').trim();
        const key = ruleLabel.toLowerCase();
        const sev = f?.severity === 'warning' ? 'warning' : 'error';
        const detail = shortenCardFindingText(f?.detail || f?.message || '', ruleLabel);
        const urgent = Boolean(f?.urgent24h);
        if (!grouped.has(key)) {
            grouped.set(key, {
                ruleLabel,
                severity: sev,
                details: detail ? [detail] : [],
                urgent24h: urgent
            });
        } else {
            const g = grouped.get(key);
            if (sev === 'error') g.severity = 'error';
            if (urgent) g.urgent24h = true;
            if (detail && !g.details.includes(detail)) g.details.push(detail);
        }
    }
    return Array.from(grouped.values()).map(g => {
        let detail = g.details.join(' · ');
        if (g.details.length === 2 && g.details[0] === 'Amar belum diinput' && g.details[1] === 'E-Doc belum diunggah') {
            detail = 'Amar & E-Doc belum diunggah';
        } else if (g.details.length === 2 && g.details[0] === 'Tanggal belum diinput' && g.details[1] === 'E-Doc belum diunggah') {
            detail = 'Tanggal & E-Doc belum diunggah';
        }
        return {
            ruleLabel: g.ruleLabel,
            severity: g.severity,
            detail,
            urgent24h: g.urgent24h
        };
    });
}

function extractPpNames(list = []) {
    const names = [];
    for (const raw of list || []) {
        const text = String(raw || '').trim();
        if (!text) continue;
        if (/^PP\s*:/i.test(text)) {
            names.push(text.replace(/^PP\s*:\s*/i, '').trim());
        } else if (!/^(JS|Jurusita|Hakim)\s*:/i.test(text)) {
            names.push(text);
        }
    }
    return Array.from(new Set(names.filter(Boolean)));
}

function buildImageAlertCaption({
    headerTitle = '*SI CEPU*',
    targetDate = '',
    slotLabel = '',
    sippCheckedAt = '',
    scope = '',
    caseNumber = '',
    missingLabels = [],
    progressNote = '',
    findingCount = 0,
    caseCount = 0,
    mentions = [],
    untaggedNames = [],
    includeUntaggedInCaption = false,
    dashboardUrl = '',
    isPersonal = false,
    staffName = '',
    isFollowUp = false
} = {}) {
    const lines = [];
    const rawHeader = String(headerTitle || '*SI CEPU*').trim();
    const cleanChecked = String(sippCheckedAt || '').trim();
    const headerLine = cleanChecked
        ? (/\*$/.test(rawHeader)
            ? rawHeader.replace(/\*$/, ` (${cleanChecked})*`)
            : `${rawHeader} (${cleanChecked})`)
        : rawHeader;
    lines.push(headerLine);

    if (scope === 'morning_schedule') {
        lines.push(
            Number(caseCount) > 0
                ? `Jadwal sidang hari ini (*${caseCount} perkara*) pada gambar.`
                : 'Tidak ada jadwal sidang hari ini.'
        );
    } else if (scope === 'tomorrow') {
        lines.push(
            Number(caseCount) > 0
                ? `Agenda & tenggat besok (*${caseCount} perkara*) pada gambar.`
                : 'Tidak ada jadwal sidang / tenggat kritis besok.'
        );
    } else if (scope === 'bas_only') {
        lines.push(
            Number(findingCount) > 0
                ? `*${caseCount} perkara* belum unggah E-Doc BAS — rincian pada gambar.`
                : 'Semua E-Doc BAS hari ini sudah lengkap (0 temuan).'
        );
    } else if (scope === 'putusan_only') {
        lines.push(
            Number(findingCount) > 0
                ? `*${caseCount} perkara* belum lengkap Putusan / Anonimisasi — rincian pada gambar.`
                : 'Semua Putusan & Anonimisasi hari ini sudah lengkap (0 temuan).'
        );
    } else if (scope === 'inzage') {
        lines.push(
            Number(findingCount) > 0
                ? `*${caseCount} perkara* Inzage Upaya Hukum pada gambar.`
                : 'Inzage aman (0 tertunda).'
        );
    } else if (scope === 'weekly_recap') {
        const cleanNote = String(progressNote || '').trim();
        lines.push(cleanNote ? `Rekap kepatuhan mingguan · ${cleanNote}` : 'Rekap kepatuhan mingguan terlampir.');
    } else if (scope === 'critical_only') {
        lines.push(
            Number(findingCount) > 0
                ? `*${caseCount} perkara kritis* (*${findingCount} poin prioritas*) — rincian pada gambar.`
                : 'Tidak ada temuan kritis aktif (0 temuan).'
        );
    } else if (scope === 'case_detail') {
        const labels = Array.isArray(missingLabels) ? missingLabels.filter(Boolean) : [];
        if (Number(findingCount) > 0 && labels.length > 0 && labels.length <= 2) {
            lines.push(`⚠️ *${caseNumber || '-'}* tinggal ${Number(findingCount)} lagi: *${labels.join(' & ')}* belum masuk SIPP.`);
        } else {
            lines.push(
                Number(findingCount) > 0
                    ? `*${caseNumber || '-'}*: masih *${findingCount} poin* belum lengkap.`
                    : `✅ *${caseNumber || '-'}* lengkap (0 temuan).`
            );
        }
    } else if (isPersonal) {
        const prettyStaff = formatPersonCompact(staffName);
        const who = prettyStaff ? ` ${prettyStaff}` : ' PP';
        lines.push(
            Number(findingCount) > 0
                ? `Halo${who}, *${caseCount} perkara* (*${findingCount} poin*) tanggungan Anda pada gambar.`
                : `Halo${who}, tanggungan Anda lengkap (0 temuan).`
        );
    } else if (Number(findingCount) > 0) {
        const progMatch = /(\d+)\s+dari\s+\d+\s+temuan\s+sudah/i.exec(String(progressNote || ''));
        const progSuffix = progMatch ? ` (${progMatch[1]} selesai sejak pagi)` : '';
        lines.push(
            isFollowUp
                ? `Masih tersisa *${caseCount} perkara* (*${findingCount} poin*) belum update SIPP${progSuffix}.`
                : `*${caseCount} perkara* (*${findingCount} poin*) belum update SIPP — rincian pada gambar.`
        );
    } else {
        lines.push('Semua entri SIPP hari ini lengkap (0 temuan).');
    }

    const mentionTokens = Array.from(
        new Set(
            (mentions || [])
                .map(jid => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, ''))
                .filter(Boolean)
                .map(digits => `@${digits}`)
        )
    );
    if (mentionTokens.length > 0) {
        lines.push(mentionTokens.join(' '));
    }

    if (includeUntaggedInCaption) {
        const untaggedPp = extractPpNames(untaggedNames).map(formatPersonCompact).filter(Boolean);
        if (untaggedPp.length > 0 && Number(findingCount) > 0 && !isPersonal) {
            lines.push(`Belum ada WA: ${untaggedPp.join(', ')}`);
        }
    }

    const cleanUrl = String(dashboardUrl || '').trim();
    if (cleanUrl) {
        lines.push(`🔗 ${cleanUrl}`);
    }

    return lines.join('\n');
}

function estimateRowHeightPx(sectionKind, row = {}, compactMode = false) {
    const padBase = compactMode ? 48 : 58;
    const perFinding = compactMode ? 22 : 26;
    if (sectionKind === 'audit' || sectionKind === 'hearings') {
        const findingCount = Math.max(1, Array.isArray(row.findings) ? row.findings.length : 1);
        return padBase + findingCount * perFinding;
    }
    if (sectionKind === 'bht' || sectionKind === 'inzage') {
        const taskCount = Math.max(1, Array.isArray(row.tasks) ? row.tasks.length : 1);
        return padBase + taskCount * (compactMode ? 20 : 23);
    }
    if (sectionKind === 'appeals' || sectionKind === 'delegations') {
        const stepRows = Array.isArray(row.steps) && row.steps.length > 0 ? 24 : 0;
        const detailLines = Math.max(1, Math.ceil(String(row.detail || '').length / 58));
        return padBase + stepRows + detailLines * 18;
    }
    return compactMode ? 52 : 64;
}

function paginateCardPayload(
    cardPayload = {},
    {
        maxRowsPerPage = null,
        maxPages = MAX_PAGES,
        maxPageHeightPx = DEFAULT_MAX_PAGE_HEIGHT_PX
    } = {}
) {
    const sections = Array.isArray(cardPayload.sections) ? cardPayload.sections : [];
    const trailingKinds = new Set(['bht_upcoming', 'inzage_monitoring', 'weekly_recap', 'case_detail']);
    const tableSections = sections.filter(s => s && !trailingKinds.has(s.kind) && Array.isArray(s.rows) && s.rows.length > 0);
    const trailingSections = sections.filter(s => s && trailingKinds.has(s.kind) && Array.isArray(s.rows) && s.rows.length > 0);

    if (tableSections.length === 0) {
        return [{ ...cardPayload, pageNumber: 1, totalPages: 1 }];
    }

    const totalTableRows = tableSections.reduce((sum, s) => sum + s.rows.length, 0);
    const compactMode = maxRowsPerPage == null ? totalTableRows > 5 : Boolean(cardPayload.compactMode);
    const effectiveMaxRows = maxRowsPerPage != null
        ? Number(maxRowsPerPage)
        : (compactMode ? COMPACT_MAX_ROWS_PER_PAGE : MAX_ROWS_PER_PAGE);

    const pages = [];
    let currentSections = [];
    let currentRowCount = 0;
    let currentPageHeightPx = 150;

    const flushPage = () => {
        if (currentSections.length > 0) {
            pages.push(currentSections);
            currentSections = [];
            currentRowCount = 0;
            currentPageHeightPx = 150;
        }
    };

    for (const sec of tableSections) {
        const totalInSection = sec.rows.length;
        let offset = 0;
        while (offset < totalInSection) {
            if (currentRowCount >= effectiveMaxRows || (currentRowCount > 0 && currentPageHeightPx >= maxPageHeightPx)) {
                flushPage();
            }
            const slice = [];
            currentPageHeightPx += 56;
            while (offset < totalInSection && currentRowCount < effectiveMaxRows) {
                const row = sec.rows[offset];
                const estH = estimateRowHeightPx(sec.kind, row, compactMode);
                if (currentRowCount > 0 && currentPageHeightPx + estH > maxPageHeightPx) {
                    break;
                }
                slice.push(row);
                currentPageHeightPx += estH;
                currentRowCount += 1;
                offset += 1;
            }
            if (slice.length > 0) {
                currentSections.push({
                    ...sec,
                    rows: slice,
                    totalCount: totalInSection,
                    overflowCount: 0
                });
            }
            if ((currentRowCount >= effectiveMaxRows || currentPageHeightPx >= maxPageHeightPx) && offset < totalInSection) {
                flushPage();
            }
        }
    }
    flushPage();

    let droppedRows = 0;
    if (pages.length > maxPages) {
        const kept = pages.slice(0, maxPages);
        const dropped = pages.slice(maxPages);
        for (const dp of dropped) {
            for (const s of dp) droppedRows += s.rows.length;
        }
        pages.length = 0;
        pages.push(...kept);
    }

    if (droppedRows > 0 && pages.length > 0) {
        const lastPage = pages[pages.length - 1];
        const lastSec = lastPage[lastPage.length - 1];
        if (lastSec) lastSec.overflowCount = droppedRows;
    }

    if (trailingSections.length > 0 && pages.length > 0) {
        pages[pages.length - 1].push(...trailingSections);
    }

    const totalPages = Math.max(1, pages.length);
    return pages.map((pageSections, idx) => ({
        ...cardPayload,
        compactMode,
        sections: pageSections,
        pageNumber: idx + 1,
        totalPages
    }));
}

function cleanSvgText(value) {
    return String(value ?? '')
        .replace(/✓/g, 'OK')
        .replace(/✗/g, 'Belum')
        .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function approxCharWidth(ch, fontSize, isMono = false) {
    if (isMono) return fontSize * 0.61;
    if (ch === ' ' || ch === '.' || ch === ',' || ch === ':' || ch === 'i' || ch === 'l' || ch === 'I' || ch === '!') {
        return fontSize * 0.30;
    }
    if (ch === 'W' || ch === 'M' || ch === 'm' || ch === 'w') return fontSize * 0.76;
    if (ch >= 'A' && ch <= 'Z') return fontSize * 0.60;
    if (ch >= '0' && ch <= '9') return fontSize * 0.55;
    return fontSize * 0.50;
}

function measureTextPx(text, fontSize, isMono = false) {
    const clean = cleanSvgText(text);
    let total = 0;
    for (const ch of clean) total += approxCharWidth(ch, fontSize, isMono);
    return total;
}

function wrapSvgText(text, maxWidthPx, fontSize = 12, isMono = false) {
    const clean = cleanSvgText(text);
    if (!clean) return [];
    const words = clean.split(' ');
    const lines = [];
    let current = '';

    const pushCurrent = () => {
        if (current) {
            lines.push(current);
            current = '';
        }
    };

    for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (measureTextPx(candidate, fontSize, isMono) <= maxWidthPx) {
            current = candidate;
            continue;
        }
        if (current) pushCurrent();
        if (measureTextPx(word, fontSize, isMono) <= maxWidthPx) {
            current = word;
        } else {
            let chunk = '';
            for (const ch of word) {
                if (measureTextPx(chunk + ch, fontSize, isMono) > maxWidthPx && chunk) {
                    lines.push(chunk);
                    chunk = ch;
                } else {
                    chunk += ch;
                }
            }
            current = chunk;
        }
    }
    pushCurrent();
    return lines;
}

function svgTextLines(lines, x, startY, lineHeight, { fontSize = 12, fill = '#1e293b', weight = 400, family = 'Geist' } = {}) {
    if (!lines || lines.length === 0) return '';
    return lines
        .map((line, idx) => {
            const y = startY + idx * lineHeight;
            return `<text x="${x}" y="${y}" font-family="${family}" font-size="${fontSize}" font-weight="${weight}" fill="${fill}">${escapeHtml(line)}</text>`;
        })
        .join('');
}

function svgPill(x, y, text, { bg = '#fee2e2', border = '#fecaca', color = '#b91c1c', fontSize = 10.5, height = 20, weight = 700, padX = 8, minWidth = 0 } = {}) {
    const label = cleanSvgText(text);
    const scale = weight >= 600 ? 1.04 : 1.0;
    const naturalW = Math.round(measureTextPx(label, fontSize, false) * scale + padX * 2);
    const w = Math.max(28, Number(minWidth || 0), naturalW);
    const textY = y + Math.round(height / 2 + fontSize * 0.35);
    return {
        width: w,
        height,
        svg: `<rect x="${x}" y="${y}" width="${w}" height="${height}" rx="5" fill="${bg}" stroke="${border}" stroke-width="1"/><text x="${x + w / 2}" y="${textY}" text-anchor="middle" font-family="Geist" font-size="${fontSize}" font-weight="${weight}" fill="${color}">${escapeHtml(label)}</text>`
    };
}

function buildEvidenceChipsSvg(chips = [], startX, startY, maxW) {
    if (!Array.isArray(chips) || chips.length === 0) return { height: 0, svg: '' };
    const parts = [];
    let px = startX;
    let py = startY;
    const rowH = 21;
    const maxX = startX + maxW;
    for (const chip of chips.slice(0, 6)) {
        const label = cleanSvgText(chip?.label || '');
        if (!label) continue;
        const ok = Boolean(chip?.ok);
        const text = ok ? `OK ${label}` : `BELUM ${label}`;
        const style = ok
            ? { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 10, height: rowH, weight: 700, padX: 7 }
            : { bg: '#fef2f2', border: '#fecaca', color: '#b91c1c', fontSize: 10, height: rowH, weight: 700, padX: 7 };
        const p = svgPill(0, 0, text, style);
        if (px + p.width > maxX && px > startX) {
            px = startX;
            py += rowH + 5;
        }
        parts.push(svgPill(px, py, text, style).svg);
        px += p.width + 6;
    }
    return { height: parts.length ? (py + rowH - startY) : 0, svg: parts.join('') };
}

function buildStaffSvgBlock(staff = {}, x, topY, maxW) {
    const panitera = Array.isArray(staff.panitera) ? staff.panitera : [];
    const jurusita = Array.isArray(staff.jurusita) ? staff.jurusita : [];
    const items = [];
    for (const n of panitera.slice(0, 2)) items.push({ role: 'PP', bg: '#dbeafe', fg: '#1d4ed8', name: formatPersonCompact(n) });
    for (const n of jurusita.slice(0, 2)) items.push({ role: 'JS', bg: '#ccfbf1', fg: '#0f766e', name: formatPersonCompact(n) });
    if (items.length === 0) {
        return {
            height: 18,
            svg: `<text x="${x}" y="${topY + 13}" font-family="Geist" font-size="11.5" fill="#64748b">Belum ada PP/JS</text>`
        };
    }
    let curY = topY;
    const parts = [];
    for (const item of items) {
        parts.push(`<rect x="${x}" y="${curY}" width="24" height="18" rx="4" fill="${item.bg}"/>`);
        parts.push(`<text x="${x + 12}" y="${curY + 12.5}" text-anchor="middle" font-family="Geist" font-size="9.5" font-weight="700" fill="${item.fg}">${item.role}</text>`);
        const lines = wrapSvgText(item.name, Math.max(60, maxW - 30), 11.5, false);
        parts.push(svgTextLines(lines.slice(0, 2), x + 30, curY + 13, 15, { fontSize: 11.5, weight: 600, fill: '#0f172a' }));
        curY += Math.max(22, lines.slice(0, 2).length * 15 + 6);
    }
    return { height: curY - topY, svg: parts.join('') };
}

function buildFindingsSvgList(findings = [], x, topY, maxW) {
    let curY = topY;
    const parts = [];
    const maxPillW = findings.reduce((max, f) => {
        const p = svgPill(0, 0, f.ruleLabel || 'Temuan', { fontSize: 10.5, height: 21, padX: 8 });
        return Math.max(max, p.width);
    }, 0);
    const colW = Math.min(108, Math.max(78, maxPillW));

    for (const f of findings) {
        const sev = String(f.severity || 'error').toLowerCase();
        const style = sev === 'warning'
            ? { bg: '#fef3c7', border: '#fde68a', color: '#92400e' }
            : sev === 'info'
                ? { bg: '#e0f2fe', border: '#bae6fd', color: '#0369a1' }
                : { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' };
        const pill = svgPill(x, curY, f.ruleLabel || 'Temuan', { ...style, fontSize: 10.5, height: 21, padX: 8, minWidth: colW });
        parts.push(pill.svg);
        let textX = x + Math.max(colW, pill.width) + 10;
        let textMaxW = Math.max(120, maxW - (textX - x));
        if (f.urgent24h) {
            const urg = svgPill(textX, curY + 1, 'URGENT < 6 JAM', { bg: '#b91c1c', border: '#b91c1c', color: '#ffffff', fontSize: 9.5, height: 19, padX: 7 });
            parts.push(urg.svg);
            textX += urg.width + 7;
            textMaxW = Math.max(90, maxW - (textX - x));
        }
        const suffixParts = [];
        if (f.repeatCount > 1) suffixParts.push(`×${Number(f.repeatCount)}`);
        if (f.dueLabel) suffixParts.push(`[${cleanSvgText(f.dueLabel)}]`);
        const fullDetail = [cleanSvgText(f.detail || f.message || ''), suffixParts.join(' ')].filter(Boolean).join(' ');
        const lines = wrapSvgText(fullDetail, textMaxW, 12.2, false);
        parts.push(svgTextLines(lines, textX, curY + 14.5, 16.5, { fontSize: 12.2, fill: '#1e293b' }));
        curY += Math.max(25, lines.length * 16.5 + 7);
    }
    return { height: curY - topY, svg: parts.join('') };
}

function resolvePrimaryGroupOwner(row = {}) {
    const pp = Array.isArray(row?.staff?.panitera) ? row.staff.panitera.filter(Boolean) : [];
    if (pp.length > 0) return { role: 'PP', name: formatPersonCompact(pp[0]) };
    const js = Array.isArray(row?.staff?.jurusita) ? row.staff.jurusita.filter(Boolean) : [];
    if (js.length > 0) return { role: 'JS', name: formatPersonCompact(js[0]) };
    return { role: 'PP', name: 'Belum ada PP' };
}

function resolveCardStamp(sectionKind, row = {}, targetDate = '') {
    if (row.ageStamp) {
        const tone = (row.severity === 'critical' || row.severity === 'error' || row.highestSeverity === 'critical' || row.stage === 'bht_overdue' || row.stage === 'inzage_overdue' || row.stage === 'inzage_due_soon' || row.urgent24h)
            ? 'danger'
            : 'warn';
        return { text: String(row.ageStamp), tone };
    }
    if (sectionKind === 'audit') {
        const isCrit = row.highestSeverity === 'critical';
        const suffix = row.urgent24h ? ' · URGEN 24J' : '';
        return {
            text: `${isCrit ? 'KRITIS' : 'PERINGATAN'} · ${Number(row.totalFindings || row.findings?.length || 1)} POIN${suffix}`,
            tone: isCrit ? 'danger' : 'warn'
        };
    }
    if (sectionKind === 'hearings') {
        const hasUrgent = (row.findings || []).some(f => f.urgent24h);
        if (hasUrgent) return { text: 'URGENT < 6 JAM', tone: 'danger' };
        return {
            text: row.severity === 'warning' ? 'PERLU CEK' : 'BELUM UPDATE',
            tone: row.severity === 'warning' ? 'warn' : 'danger'
        };
    }
    if (sectionKind === 'detention') {
        return { text: row.dueLabel || 'PENAHANAN KRITIS', tone: row.severity === 'critical' ? 'danger' : 'warn' };
    }
    if (sectionKind === 'bht') {
        const bhtMeta = isBhtDeadlineTodayOrOverdue(row, targetDate);
        if (bhtMeta.isOverdue) {
            return { text: `LEWAT BHT ${Math.abs(Number(row.daysUntilBht || 0))}H`, tone: 'danger' };
        }
        if (row.stage === 'bht_due_today') {
            return { text: 'BHT HARI INI', tone: 'danger' };
        }
        if (bhtMeta.isDueToday) {
            return { text: 'DEADLINE HARI INI', tone: 'danger' };
        }
        return { text: 'PASCA-BHT', tone: 'warn' };
    }
    if (sectionKind === 'inzage') {
        const overdue = row.stage === 'inzage_overdue';
        const dueSoon = row.stage === 'inzage_due_soon';
        return {
            text: overdue ? `LEWAT INZAGE (${Number(row.workdaysElapsed || 0)}/7HK)` : `${String(row.appealLevel || 'Banding').toUpperCase()} · KE-${Number(row.workdaysElapsed || 0)}/7HK`,
            tone: (overdue || dueSoon) ? 'danger' : 'warn'
        };
    }
    if (sectionKind === 'minutasi') {
        return { text: row.dueLabel || 'MINUTASI', tone: row.severity === 'critical' ? 'danger' : 'warn' };
    }
    if (sectionKind === 'appeals' || sectionKind === 'delegations') {
        return { text: row.dueLabel || row.typeLabel || 'TENGGAT', tone: row.severity === 'critical' ? 'danger' : 'warn' };
    }
    return { text: 'CEK', tone: 'info' };
}

function stampColors(tone) {
    if (tone === 'danger') return { bg: '#dc2626', border: '#dc2626', color: '#ffffff', rail: '#dc2626' };
    if (tone === 'warn') return { bg: '#fef3c7', border: '#f59e0b', color: '#92400e', rail: '#d97706' };
    if (tone === 'ok') return { bg: '#ecfdf5', border: '#10b981', color: '#047857', rail: '#10b981' };
    return { bg: '#e0f2fe', border: '#7dd3fc', color: '#0369a1', rail: '#0284c7' };
}

function buildSvgSection(section, x, topY, width, nextClipId, compactMode = false, targetDate = '') {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    if (rows.length === 0) return { height: 0, svg: '' };
    const parts = [];
    let curY = topY;
    const isDetention = section.kind === 'detention';
    const hasUrgentBht = section.kind === 'bht' && rows.some(r => {
        const b = isBhtDeadlineTodayOrOverdue(r, targetDate);
        return b.isOverdue || b.isDueToday;
    });
    const isUrgentSection = isDetention || hasUrgentBht;
    const borderCol = isUrgentSection ? '#fca5a5' : '#cbd5e1';
    const headBg = isUrgentSection ? '#fef2f2' : '#f1f5f9';
    const headFg = isUrgentSection ? '#991b1b' : '#0f172a';
    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    const countUnit = section.kind === 'schedule' ? 'sidang' : section.kind === 'weekly_recap' ? 'petugas' : 'perkara';

    const secTitle = cleanSvgText(section.title || 'Ringkasan').toUpperCase();
    parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="36" fill="${headBg}"/>`);
    parts.push(`<line x1="${x}" y1="${curY + 36}" x2="${x + width}" y2="${curY + 36}" stroke="${borderCol}" stroke-width="1"/>`);
    parts.push(`<text x="${x + 14}" y="${curY + 23}" font-family="Geist" font-size="12.5" font-weight="700" fill="${headFg}">${escapeHtml(secTitle)}</text>`);
    const cntPill = svgPill(0, 0, `${countLabel} ${countUnit}`, {
        bg: isUrgentSection ? '#fee2e2' : '#dbeafe',
        border: isUrgentSection ? '#fca5a5' : '#bfdbfe',
        color: isUrgentSection ? '#b91c1c' : '#1d4ed8',
        fontSize: 10.5,
        height: 21
    });
    parts.push(
        svgPill(x + width - cntPill.width - 14, curY + 7.5, `${countLabel} ${countUnit}`, {
            bg: isUrgentSection ? '#fee2e2' : '#dbeafe',
            border: isUrgentSection ? '#fca5a5' : '#bfdbfe',
            color: isUrgentSection ? '#b91c1c' : '#1d4ed8',
            fontSize: 10.5,
            height: 21
        }).svg
    );
    curY += 36;

    const wrapSection = (innerSvg, secH) => {
        const cid = nextClipId();
        return {
            height: secH,
            svg: `<g><clipPath id="${cid}"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10"/></clipPath><g clip-path="url(#${cid})"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" fill="#ffffff"/>${innerSvg}</g><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10" fill="none" stroke="${borderCol}" stroke-width="1"/></g>`
        };
    };

    // Pill sections (bht_upcoming / inzage_monitoring — only shown on dedicated scopes)
    if (section.kind === 'bht_upcoming' || section.kind === 'inzage_monitoring') {
        let px = x + 12;
        let py = curY + 12;
        const maxX = x + width - 12;
        for (const it of rows.slice(0, 12)) {
            const ppTxt = it.ppName ? ` · PP: ${it.ppName}` : '';
            const label = section.kind === 'bht_upcoming'
                ? `${it.nomor_perkara} · ${it.minutasi ? 'Minutasi OK' : 'Belum minutasi'} · BHT ${it.dueDate || ''} (${Number(it.daysUntilBht || 0)}h lagi)${ppTxt}`
                : `${it.nomor_perkara} · ${it.appealLevel || 'Banding'} · ${it.statusText || 'Masa Inzage'}${ppTxt}`;
            const isDone = section.kind === 'inzage_monitoring' && it.stage === 'inzage_done';
            const pillOpts = isDone
                ? { bg: '#ecfdf5', border: '#a7f3d0', color: '#065f46', fontSize: 10.5, height: 22, weight: 600, padX: 8 }
                : { bg: '#eff6ff', border: '#bfdbfe', color: '#1e3a8a', fontSize: 10.5, height: 22, weight: 600, padX: 8 };
            const p = svgPill(0, 0, label, pillOpts);
            if (px + p.width > maxX && px > x + 12) {
                px = x + 12;
                py += 28;
            }
            parts.push(svgPill(px, py, label, pillOpts).svg);
            px += p.width + 6;
        }
        return wrapSection(parts.join(''), py + 34 - topY);
    }

    // Weekly Recap bar chart section
    if (section.kind === 'weekly_recap') {
        const entry = rows[0] || {};
        const ranking = Array.isArray(entry.ranking) ? entry.ranking.slice(0, 10) : [];
        const topRules = Array.isArray(entry.topRules) ? entry.topRules.slice(0, 4) : [];
        const pos = entry.positiveMetrics && typeof entry.positiveMetrics === 'object' ? entry.positiveMetrics : null;
        if (pos?.summaryText) {
            const posLines = wrapSvgText(pos.summaryText, width - 48, 11.5, false);
            const posH = Math.max(34, posLines.length * 16 + 16);
            parts.push(`<rect x="${x + 12}" y="${curY + 10}" width="${width - 24}" height="${posH}" rx="8" fill="#ecfdf5" stroke="#a7f3d0"/>`);
            parts.push(`<circle cx="${x + 28}" cy="${curY + 10 + Math.round(posH / 2)}" r="8" fill="#10b981"/>`);
            parts.push(`<polyline points="${x + 24.5},${curY + 10 + Math.round(posH / 2)} ${x + 27.2},${curY + 13 + Math.round(posH / 2)} ${x + 31.8},${curY + 7.5 + Math.round(posH / 2)}" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`);
            parts.push(svgTextLines(posLines, x + 44, curY + 10 + Math.round(posH / 2) + 4, 16, { fontSize: 11.5, weight: 700, fill: '#065f46' }));
            curY += posH + 16;
        }
        if (ranking.length === 0) {
            parts.push(`<text x="${x + width / 2}" y="${curY + 26}" text-anchor="middle" font-family="Geist" font-size="12" fill="#475569">Belum ada statistik petugas minggu ini.</text>`);
            curY += 42;
        } else {
            ranking.forEach((st, idx) => {
                if (idx % 2 === 1) parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="34" fill="#fafcff"/>`);
                const pct = Number(st.complianceRate ?? 100);
                const barColor = pct >= 90 ? '#10b981' : pct >= 75 ? '#f59e0b' : '#ef4444';
                parts.push(`<rect x="${x + 14}" y="${curY + 8}" width="21" height="18" rx="4" fill="${st.role === 'jurusita' ? '#ccfbf1' : '#dbeafe'}"/>`);
                parts.push(`<text x="${x + 24.5}" y="${curY + 21}" text-anchor="middle" font-family="Geist" font-size="10.5" font-weight="700" fill="${st.role === 'jurusita' ? '#0f766e' : '#1d4ed8'}">${idx + 1}</text>`);
                const nameLines = wrapSvgText(st.name || '-', 200, 12, false);
                parts.push(`<text x="${x + 44}" y="${curY + 21}" font-family="Geist" font-size="12" font-weight="600" fill="#0f172a">${escapeHtml(nameLines[0] || '-')}</text>`);
                const barX = x + 258;
                const barW = 200;
                const fillW = Math.max(6, Math.round((Math.max(0, Math.min(100, pct)) / 100) * barW));
                parts.push(`<rect x="${barX}" y="${curY + 12}" width="${barW}" height="10" rx="5" fill="#e2e8f0"/>`);
                parts.push(`<rect x="${barX}" y="${curY + 12}" width="${fillW}" height="10" rx="5" fill="${barColor}"/>`);
                parts.push(`<text x="${barX + barW + 14}" y="${curY + 21}" font-family="Geist" font-size="12.5" font-weight="700" fill="${barColor}">${pct}%</text>`);
                parts.push(`<text x="${barX + barW + 64}" y="${curY + 21}" font-family="Geist" font-size="11.5" fill="#475569">${Number(st.cleanCases || 0)}/${Number(st.totalCases || 0)} bersih (${Number(st.activeFindings || 0)} tmn)</text>`);
                parts.push(`<line x1="${x}" y1="${curY + 34}" x2="${x + width}" y2="${curY + 34}" stroke="#e2e8f0" stroke-width="1"/>`);
                curY += 34;
            });
        }
        if (topRules.length > 0) {
            curY += 10;
            parts.push(`<text x="${x + 14}" y="${curY + 11}" font-family="Geist" font-size="11.5" font-weight="700" fill="#334155">Temuan Terbanyak:</text>`);
            curY += 20;
            let px = x + 14;
            for (const r of topRules) {
                const lbl = `${cleanSvgText(r.label)} · ${Number(r.count || 0)} temuan`;
                const p = svgPill(0, 0, lbl, { bg: '#eff6ff', border: '#bfdbfe', color: '#1e3a8a', fontSize: 10.5, height: 22, weight: 600 });
                if (px + p.width > x + width - 14 && px > x + 14) {
                    px = x + 14;
                    curY += 27;
                }
                parts.push(svgPill(px, curY, lbl, { bg: '#eff6ff', border: '#bfdbfe', color: '#1e3a8a', fontSize: 10.5, height: 22, weight: 600 }).svg);
                px += p.width + 6;
            }
            curY += 32;
        }
        return wrapSection(parts.join(''), curY - topY);
    }

    // Single-case deep inspection proof card
    if (section.kind === 'case_detail') {
        const detail = rows[0] || {};
        curY += 14;
        if (detail.snoozedReason) {
            const snLines = wrapSvgText(`Ditunda hari ini (snooze): ${detail.snoozedReason}`, width - 48, 11.5, false);
            const snH = snLines.length * 16 + 14;
            parts.push(`<rect x="${x + 14}" y="${curY}" width="${width - 28}" height="${snH}" rx="8" fill="#fefce8" stroke="#fde68a"/>`);
            parts.push(svgTextLines(snLines, x + 24, curY + 18, 16, { fontSize: 11.5, weight: 600, fill: '#854d0e' }));
            curY += snH + 12;
        }
        const leftW = Math.round((width - 40) * 0.62);
        const rightW = width - 40 - leftW;
        parts.push(`<text x="${x + 14}" y="${curY + 10}" font-family="Geist" font-size="10.5" font-weight="700" fill="#475569">JADWAL / RIWAYAT SIDANG</text>`);
        parts.push(`<text x="${x + 26 + leftW}" y="${curY + 10}" font-family="Geist" font-size="10.5" font-weight="700" fill="#475569">PETUGAS TERKAIT</text>`);
        curY += 18;
        let hY = curY;
        const hearings = Array.isArray(detail.hearings) ? detail.hearings : [];
        if (hearings.length === 0) {
            parts.push(`<text x="${x + 14}" y="${hY + 13}" font-family="Geist" font-size="11.5" fill="#64748b">Tidak ada jadwal sidang hari ini / terbaru.</text>`);
            hY += 20;
        } else {
            for (const h of hearings.slice(0, 3)) {
                const txt = `• ${h.tanggal_sidang || ''}${h.jam ? ` (${h.jam} WIB)` : ''} · Ke-${h.urutan || '?'} — ${h.agenda || '-'}`;
                const lines = wrapSvgText(txt, leftW, 12, false);
                parts.push(svgTextLines(lines, x + 14, hY + 13, 16, { fontSize: 12, fill: '#1e293b' }));
                hY += lines.length * 16 + 5;
            }
        }
        const stBlock = buildStaffSvgBlock(detail.staff, x + 26 + leftW, curY, rightW);
        parts.push(stBlock.svg);
        curY = Math.max(hY, curY + stBlock.height) + 12;

        if (Array.isArray(detail.evidenceChips) && detail.evidenceChips.length > 0) {
            parts.push(`<text x="${x + 14}" y="${curY + 10}" font-family="Geist" font-size="10.5" font-weight="700" fill="#475569">BUKTI CHECKLIST SIPP</text>`);
            curY += 17;
            const ec = buildEvidenceChipsSvg(detail.evidenceChips, x + 14, curY, width - 28);
            parts.push(ec.svg);
            curY += ec.height + 12;
        }

        parts.push(`<text x="${x + 14}" y="${curY + 10}" font-family="Geist" font-size="10.5" font-weight="700" fill="#475569">TEMUAN &amp; KEWAJIBAN SIPP</text>`);
        curY += 18;
        const findings = Array.isArray(detail.findings) ? detail.findings : [];
        if (findings.length === 0) {
            parts.push(svgPill(x + 14, curY, 'OK - Tidak ada temuan aktif pada perkara ini.', { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 12, height: 26, weight: 700, padX: 10 }).svg);
            curY += 34;
        } else {
            const fl = buildFindingsSvgList(findings, x + 14, curY, width - 28);
            parts.push(fl.svg);
            curY += fl.height + 6;
        }
        const completed = Array.isArray(detail.completed) ? detail.completed.slice(0, 8) : [];
        if (completed.length > 0) {
            curY += 4;
            parts.push(`<text x="${x + 14}" y="${curY + 10}" font-family="Geist" font-size="10.5" font-weight="700" fill="#475569">SUDAH LENGKAP</text>`);
            curY += 18;
            let px = x + 14;
            for (const c of completed) {
                const lbl = `OK · ${cleanSvgText(c)}`;
                const p = svgPill(0, 0, lbl, { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 10.5, height: 21, weight: 700 });
                if (px + p.width > x + width - 14 && px > x + 14) {
                    px = x + 14;
                    curY += 26;
                }
                parts.push(svgPill(px, curY, lbl, { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 10.5, height: 21, weight: 700 }).svg);
                px += p.width + 6;
            }
            curY += 28;
        }
        curY += 8;
        return wrapSection(parts.join(''), curY - topY);
    }

    // Portrait-friendly stacked evidence cards (grouped by PP when >= 2 rows on actionable sections)
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visibleRows = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const isActionableGroupable = section.kind !== 'schedule' && visibleRows.length >= 2;

    const groups = [];
    if (isActionableGroupable) {
        const map = new Map();
        for (const row of visibleRows) {
            const owner = resolvePrimaryGroupOwner(row);
            const gKey = `${owner.role}:${owner.name.toLowerCase()}`;
            if (!map.has(gKey)) {
                map.set(gKey, { role: owner.role, name: owner.name, rows: [] });
            }
            map.get(gKey).rows.push(row);
        }
        groups.push(...map.values());
    } else {
        groups.push({ role: null, name: null, rows: visibleRows });
    }

    const innerPadX = 14;
    const innerW = width - innerPadX * 2;
    let renderedCount = 0;

    for (const group of groups) {
        if (group.name) {
            const grpLabel = formatPersonShortName(group.name);
            const grpCount = `${group.rows.length} perkara`;
            const gh = compactMode ? 25 : 28;
            parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="${gh}" fill="#eff6ff"/>`);
            parts.push(`<line x1="${x}" y1="${curY + gh}" x2="${x + width}" y2="${curY + gh}" stroke="#bfdbfe" stroke-width="1"/>`);
            parts.push(`<rect x="${x + 12}" y="${curY + Math.round((gh - 16) / 2)}" width="22" height="16" rx="4" fill="${group.role === 'JS' ? '#ccfbf1' : '#dbeafe'}"/>`);
            parts.push(`<text x="${x + 23}" y="${curY + Math.round((gh - 16) / 2) + 11.5}" text-anchor="middle" font-family="Geist" font-size="9" font-weight="700" fill="${group.role === 'JS' ? '#0f766e' : '#1d4ed8'}">${group.role}</text>`);
            parts.push(`<text x="${x + 40}" y="${curY + Math.round(gh / 2) + 4}" font-family="Geist" font-size="11.5" font-weight="700" fill="#1e3a8a">${escapeHtml(grpLabel)}</text>`);
            parts.push(`<text x="${x + width - 14}" y="${curY + Math.round(gh / 2) + 4}" text-anchor="end" font-family="Geist" font-size="11" font-weight="600" fill="#1d4ed8">${escapeHtml(grpCount)}</text>`);
            curY += gh;
        }

        for (const row of group.rows) {
            const rowStartY = curY;
            const rowParts = [];
            let cy = curY + (compactMode ? 8 : 11);

            const bhtMeta = section.kind === 'bht' ? isBhtDeadlineTodayOrOverdue(row, targetDate) : null;
            const baseStamp = section.kind === 'schedule'
                ? {
                    text: row.upcoming ? 'TERJADWAL' : row.findingCount > 0 ? `${Number(row.findingCount)} TEMUAN` : 'LENGKAP',
                    tone: row.upcoming ? 'info' : row.findingCount > 0 ? 'danger' : 'ok'
                }
                : resolveCardStamp(section.kind, row, targetDate);

            // #19: Single merged status badge on top-right (zero side-by-side badge clash)
            let stampInfo = baseStamp;
            let originPrefix = '';
            if (row.followUpOrigin === 'sejak_pagi') {
                if (section.kind === 'hearings' || section.kind === 'audit') {
                    stampInfo = { text: 'SEJAK PAGI', tone: 'danger' };
                } else {
                    originPrefix = 'Sejak pagi';
                }
            } else if (row.followUpOrigin === 'baru') {
                if (section.kind === 'hearings' || section.kind === 'audit') {
                    stampInfo = { text: 'BARU', tone: 'warn' };
                } else {
                    originPrefix = 'Baru';
                }
            }

            const sc = stampColors(stampInfo.tone);
            const stampBg = stampInfo.text === 'SEJAK PAGI' ? '#991b1b' : sc.bg;
            const stampBorder = stampInfo.text === 'SEJAK PAGI' ? '#991b1b' : sc.border;
            const stampColor = stampInfo.text === 'SEJAK PAGI' ? '#ffffff' : sc.color;
            const stampPill = svgPill(0, 0, stampInfo.text, {
                bg: stampBg, border: stampBorder, color: stampColor, fontSize: 9.5, height: 20, weight: 700, padX: 8
            });
            const stampX = x + width - stampPill.width - innerPadX;
            rowParts.push(svgPill(stampX, cy, stampInfo.text, {
                bg: stampBg, border: stampBorder, color: stampColor, fontSize: 9.5, height: 20, weight: 700, padX: 8
            }).svg);

            // #18: Highlight core case number (56/Pid.Sus bold navy), mute suffix (/2026/PN Ntn)
            const caseParts = splitCaseNumberParts(row.nomor_perkara || '-');
            const coreFontSize = compactMode ? 13.5 : 14.5;
            const restFontSize = 11;
            const caseX = x + innerPadX + 4;
            const caseY = cy + 14.5;
            if (caseParts.rest) {
                rowParts.push(
                    `<text x="${caseX}" y="${caseY}" font-family="Geist Mono"><tspan font-size="${coreFontSize}" font-weight="700" fill="#1e3a8a">${escapeHtml(caseParts.core)}</tspan><tspan font-size="${restFontSize}" font-weight="400" fill="#64748b">${escapeHtml(caseParts.rest)}</tspan></text>`
                );
            } else {
                rowParts.push(
                    `<text x="${caseX}" y="${caseY}" font-family="Geist Mono" font-size="${coreFontSize}" font-weight="700" fill="#1e3a8a">${escapeHtml(caseParts.core)}</text>`
                );
            }
            cy += compactMode ? 20 : 23;

            // Row 2: Context subline (+ merged agenda in compact mode)
            const metaBits = [];
            if (originPrefix) metaBits.push(originPrefix);
            if (section.kind === 'hearings' || section.kind === 'schedule') {
                metaBits.push(`Ke-${row.urutan || '?'}`);
                if (row.jam) {
                    const timeEnd = section.kind === 'schedule' && row.sampaiJam && row.sampaiJam > row.jam ? `-${row.sampaiJam}` : '';
                    metaBits.push(`${row.jam}${timeEnd} WIB`);
                }
                if (row.ruangan && !compactMode) metaBits.push(formatCardRoomName(row.ruangan));
            } else {
                if (row.putusDate) metaBits.push(`Putus ${formatCardIsoDate(row.putusDate)}`);
                else if (row.tanggal_putusan) metaBits.push(`Putus ${formatCardIsoDate(row.tanggal_putusan)}`);
                else if (row.permohonanDate) metaBits.push(`${row.appealLevel || 'Banding'} ${formatCardIsoDate(row.permohonanDate)}`);
                else if (row.permohonanBanding) metaBits.push(`Banding ${formatCardIsoDate(row.permohonanBanding)}`);
                else if (row.maxSampai) metaBits.push(`Akhir tahanan ${formatCardIsoDate(row.maxSampai)}`);
                else if (row.eventDate) metaBits.push(`Tgl ${formatCardIsoDate(row.eventDate)}`);
                if (row.pnAsal) metaBits.push(`Dari ${row.pnAsal}`);
                if (row.ruleLabel) metaBits.push(row.ruleLabel);
                if (row.dueDate && !(bhtMeta && (bhtMeta.isOverdue || bhtMeta.isDueToday))) {
                    metaBits.push(`Batas ${formatCardIsoDate(row.dueDate)}`);
                }
                if (row.dueCountdownLabel) metaBits.push(row.dueCountdownLabel);
                if (row.typeLabel && section.kind !== 'delegations') metaBits.push(row.typeLabel);
            }
            const staffBits = [];
            if (!group.name) {
                for (const n of (row.staff?.panitera || []).slice(0, 1)) staffBits.push(formatPersonShortName(n));
            }
            for (const n of (row.staff?.jurusita || []).slice(0, 1)) {
                if (!group.name || group.role !== 'JS') staffBits.push(`JS ${formatPersonShortName(n)}`);
            }
            if (compactMode && (section.kind === 'hearings' || section.kind === 'schedule') && row.agenda) {
                metaBits.push(formatCardAgenda(row.agenda));
            }
            const subLineText = [...metaBits, ...staffBits].filter(Boolean).join(' · ');
            if (subLineText) {
                const subLines = wrapSvgText(subLineText, innerW - 6, 11.5, false);
                rowParts.push(svgTextLines(subLines.slice(0, compactMode ? 1 : 2), x + innerPadX + 4, cy + 10.5, 14.5, {
                    fontSize: 11.5, weight: 500, fill: '#475569'
                }));
                cy += subLines.slice(0, compactMode ? 1 : 2).length * 14.5 + (compactMode ? 3 : 5);
            }

            // Row 3: Agenda (full mode only — merged in compact mode)
            if (!compactMode && (section.kind === 'hearings' || section.kind === 'schedule') && row.agenda) {
                const cleanAgenda = formatCardAgenda(row.agenda);
                const agLines = wrapSvgText(cleanAgenda, innerW - 6, 12, false);
                rowParts.push(svgTextLines(agLines.slice(0, 2), x + innerPadX + 4, cy + 11.5, 15.5, {
                    fontSize: 12, weight: 600, fill: '#1e293b'
                }));
                cy += agLines.slice(0, 2).length * 15.5 + 6;
            }

            // BHT Red Deadline Highlight Pill (when due today or overdue)
            if (section.kind === 'bht' && bhtMeta && (bhtMeta.isOverdue || bhtMeta.isDueToday)) {
                const datePart = bhtMeta.deadlineDate ? ` · ${formatCardIsoDate(bhtMeta.deadlineDate)}` : '';
                const dlText = bhtMeta.isOverdue
                    ? `LEWAT TENGGAT${datePart}`
                    : `DEADLINE HARI INI${datePart}`;
                const dlPill = svgPill(x + innerPadX + 4, cy, dlText, {
                    bg: '#fee2e2', border: '#f87171', color: '#991b1b', fontSize: 10.5, height: 22, weight: 700, padX: 9
                });
                rowParts.push(dlPill.svg);
                cy += 29;
            }

            // #16: No duplicate evidenceChips on grouped list rows (only shown inside case_detail)

            // Row 5: Appeal step chips if present
            if (Array.isArray(row.steps) && row.steps.length > 0) {
                let sx = x + innerPadX + 4;
                for (const st of row.steps.slice(0, 8)) {
                    const chipTxt = `${st.done ? 'OK' : '!'} ${st.label || ''}`;
                    const chipStyle = st.done
                        ? { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 10, height: 19, weight: 700, padX: 6 }
                        : { bg: '#fef2f2', border: '#fecaca', color: '#b91c1c', fontSize: 10, height: 19, weight: 700, padX: 6 };
                    const cp = svgPill(0, 0, chipTxt, chipStyle);
                    if (sx + cp.width > x + innerPadX + innerW - 4 && sx > x + innerPadX + 4) {
                        sx = x + innerPadX + 4;
                        cy += 23;
                    }
                    rowParts.push(svgPill(sx, cy, chipTxt, chipStyle).svg);
                    sx += cp.width + 5;
                }
                cy += 24;
            }

            // Row 6: Findings / Tasks / Detail
            if (Array.isArray(row.findings) && row.findings.length > 0) {
                const fl = buildFindingsSvgList(row.findings, x + innerPadX + 4, cy, innerW - 6);
                rowParts.push(fl.svg);
                cy += fl.height;
            } else if (Array.isArray(row.tasks) && row.tasks.length > 0) {
                if (section.kind === 'bht') {
                    const taskFindings = row.tasks.map(t => {
                        let cleaned = replaceInlineIsoDates(t);
                        if (bhtMeta && (bhtMeta.isOverdue || bhtMeta.isDueToday)) {
                            cleaned = cleaned.replace(/\s*\(batas(?:\s+\d+\s+hari\s+pasca-BHT)?\s+s\.d\.\s+[^)]+\)/i, '').trim();
                        }
                        return {
                            ruleLabel: classifyBhtTaskPill(t),
                            severity: bhtMeta && (bhtMeta.isOverdue || bhtMeta.isDueToday) ? 'error' : 'warning',
                            detail: cleaned
                        };
                    });
                    const fl = buildFindingsSvgList(taskFindings, x + innerPadX + 4, cy, innerW - 6);
                    rowParts.push(fl.svg);
                    cy += fl.height;
                } else {
                    for (const taskText of row.tasks) {
                        const tLines = wrapSvgText(`• ${replaceInlineIsoDates(taskText)}`, innerW - 8, 12.5, false);
                        rowParts.push(svgTextLines(tLines, x + innerPadX + 4, cy + 13, 17, { fontSize: 12.5, fill: '#1e293b' }));
                        cy += tLines.length * 17 + 3;
                    }
                }
            } else if (row.detail && section.kind !== 'schedule') {
                const dLines = wrapSvgText(replaceInlineIsoDates(row.detail), innerW - 8, 12.5, false);
                rowParts.push(svgTextLines(dLines, x + innerPadX + 4, cy + 13, 17, { fontSize: 12.5, fill: '#1e293b' }));
                cy += dLines.length * 17 + 3;
            }

            const isUrgentBhtRow = section.kind === 'bht' && stampInfo.tone === 'danger';
            const rowH = Math.max(compactMode ? 44 : 52, (cy + (compactMode ? 6 : 9)) - rowStartY);
            const bg = isUrgentBhtRow ? '#fff5f5' : (renderedCount % 2 === 1 ? '#fafcff' : '#ffffff');
            const railW = isUrgentBhtRow ? 5 : 4;
            parts.push(`<rect x="${x}" y="${rowStartY}" width="${width}" height="${rowH}" fill="${bg}"/>`);
            parts.push(`<rect x="${x}" y="${rowStartY}" width="${railW}" height="${rowH}" fill="${sc.rail}"/>`);
            parts.push(rowParts.join(''));
            renderedCount += 1;
            if (renderedCount < visibleRows.length || overflowCount > 0) {
                parts.push(`<line x1="${x}" y1="${rowStartY + rowH}" x2="${x + width}" y2="${rowStartY + rowH}" stroke="#e2e8f0" stroke-width="1"/>`);
            }
            curY = rowStartY + rowH;
        }
    }

    if (overflowCount > 0) {
        parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="30" fill="#f8fafc"/>`);
        parts.push(`<text x="${x + width / 2}" y="${curY + 19}" text-anchor="middle" font-family="Geist" font-size="11.5" font-weight="600" fill="#475569">+ ${overflowCount} perkara lainnya tersedia di dashboard NatunaSakti</text>`);
        curY += 30;
    }

    return wrapSection(parts.join(''), curY - topY);
}

function buildSiCepuCardSvg(cardPayload = {}) {
    const W = 760;
    const PAD = 16;
    const SX = PAD;
    const SW = W - PAD * 2;
    let clipCounter = 0;
    const nextClipId = () => `sc-cp-${++clipCounter}`;

    const title = cleanSvgText(cardPayload.title || 'Si Cepu');
    const subtitle = cleanSvgText(cardPayload.subtitle || 'Sistem Informasi Cek Entri & Pengingat Urusan');
    const findingCount = Number(cardPayload.findingCount || 0);
    const caseCount = Number(cardPayload.caseCount || 0);
    const checkedAt = cleanSvgText(cardPayload.checkedAt || '');
    const sippCheckedAt = cleanSvgText(cardPayload.sippCheckedAt || checkedAt || '');
    const dashboardUrl = cleanSvgText(cardPayload.dashboardUrl || '');
    const sections = Array.isArray(cardPayload.sections) ? cardPayload.sections : [];
    const pageNumber = Number(cardPayload.pageNumber || 1);
    const totalPages = Number(cardPayload.totalPages || 1);
    const isFollowUp = Boolean(cardPayload.isFollowUp);
    const staleBanner = cleanSvgText(cardPayload.staleBanner || '');
    const progressNote = cleanSvgText(cardPayload.progressNote || '');
    const resolvedSinceMorning = Array.isArray(cardPayload.resolvedSinceMorning) ? cardPayload.resolvedSinceMorning : [];
    const snoozedItems = Array.isArray(cardPayload.snoozedItems) ? cardPayload.snoozedItems : [];
    const personalSummaryStrip = cleanSvgText(cardPayload.personalSummaryStrip || '');
    const ppSummaryBanner = cleanSvgText(cardPayload.ppSummaryBanner || '');
    const tomorrowPreview = cleanSvgText(cardPayload.tomorrowPreview || '');
    const allClearDetail = cleanSvgText(cardPayload.allClearDetail || '');

    const heroH = 86;
    const footerH = 34;
    const compactMode = Boolean(cardPayload.compactMode);

    const metaBitsHero = [];
    if (cardPayload.firstKpiLabel && cardPayload.firstKpiValue != null) {
        metaBitsHero.push(`${cleanSvgText(cardPayload.firstKpiValue)} ${cleanSvgText(cardPayload.firstKpiLabel).toLowerCase()}`);
    } else if (caseCount > 0 || findingCount === 0) {
        metaBitsHero.push(`${caseCount} perkara`);
    }
    if (cardPayload.secondKpiLabel && cardPayload.secondKpiValue != null) {
        metaBitsHero.push(`${cleanSvgText(cardPayload.secondKpiValue)} ${cleanSvgText(cardPayload.secondKpiLabel).toLowerCase()}`);
    } else if (findingCount > 0) {
        metaBitsHero.push(`${findingCount} temuan`);
    }
    if (sippCheckedAt) {
        metaBitsHero.push(`SIPP ${sippCheckedAt}`);
    }
    const heroMetaLine = metaBitsHero.join('  ·  ');

    const bodyParts = [];
    let bodyY = PAD + heroH + 14;
    const contentX = SX + 14;
    const contentW = SW - 28;

    if (staleBanner) {
        const sLines = wrapSvgText(staleBanner, contentW - 28, 11.5, false);
        const bh = Math.max(32, sLines.length * 16 + 14);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#fef2f2" stroke="#fca5a5" stroke-width="1.2"/>`);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="5" height="${bh}" rx="2" fill="#dc2626"/>`);
        bodyParts.push(svgTextLines(sLines, contentX + 16, bodyY + 20, 16, { fontSize: 11.5, weight: 700, fill: '#991b1b' }));
        bodyY += bh + 12;
    }

    if (progressNote) {
        const pLines = wrapSvgText(progressNote, contentW - 44, 11.5, false);
        const bh = Math.max(32, pLines.length * 16 + 14);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#ecfdf5" stroke="#a7f3d0"/>`);
        bodyParts.push(`<polyline points="${contentX + 12},${bodyY + 19} ${contentX + 17},${bodyY + 14} ${contentX + 21},${bodyY + 17} ${contentX + 27},${bodyY + 11}" fill="none" stroke="#059669" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
        bodyParts.push(svgTextLines(pLines, contentX + 34, bodyY + 20, 16, { fontSize: 11.5, weight: 700, fill: '#065f46' }));
        bodyY += bh + 12;
    }

    if (resolvedSinceMorning.length > 0) {
        const resTxt = cleanSvgText(
            `Selesai sejak pagi (${resolvedSinceMorning.length}): ${resolvedSinceMorning.slice(0, 4).join(', ')}${resolvedSinceMorning.length > 4 ? ` +${resolvedSinceMorning.length - 4} lainnya` : ''}`
        );
        const rLines = wrapSvgText(resTxt, contentW - 28, 11.5, false);
        const bh = Math.max(30, rLines.length * 15 + 14);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#ecfdf5" stroke="#a7f3d0"/>`);
        bodyParts.push(svgTextLines(rLines, contentX + 12, bodyY + 19, 15, { fontSize: 11.5, weight: 700, fill: '#065f46' }));
        bodyY += bh + 12;
    }

    if (personalSummaryStrip) {
        const psLines = wrapSvgText(personalSummaryStrip, contentW - 28, 11.5, false);
        const bh = Math.max(30, psLines.length * 15 + 14);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#eff6ff" stroke="#bfdbfe"/>`);
        bodyParts.push(svgTextLines(psLines, contentX + 12, bodyY + 19, 15, { fontSize: 11.5, weight: 700, fill: '#1e3a8a' }));
        bodyY += bh + 12;
    }

    if (ppSummaryBanner) {
        const pbLines = wrapSvgText(ppSummaryBanner, contentW - 28, 11.5, false);
        const bh = Math.max(30, pbLines.length * 15 + 14);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#eff6ff" stroke="#bfdbfe"/>`);
        bodyParts.push(svgTextLines(pbLines, contentX + 12, bodyY + 19, 15, { fontSize: 11.5, weight: 700, fill: '#1e3a8a' }));
        bodyY += bh + 12;
    }

    let renderedSections = 0;
    const targetDate = cleanSvgText(cardPayload.targetDate || '');
    for (const sec of sections) {
        if (!sec || !Array.isArray(sec.rows) || sec.rows.length === 0) continue;
        const built = buildSvgSection(sec, contentX, bodyY, contentW, nextClipId, compactMode, targetDate);
        if (built.height > 0) {
            bodyParts.push(built.svg);
            bodyY += built.height + 12;
            renderedSections += 1;
        }
    }

    if (renderedSections === 0) {
        const bh = 74;
        const subText = allClearDetail || 'Semua indikator yang dipantau pada cakupan ini telah terpenuhi.';
        const subLines = wrapSvgText(subText, contentW - 84, 12, false);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${Math.max(bh, 46 + subLines.length * 16)}" rx="10" fill="#ecfdf5" stroke="#a7f3d0"/>`);
        bodyParts.push(`<circle cx="${contentX + 34}" cy="${bodyY + 37}" r="18" fill="#10b981"/>`);
        bodyParts.push(`<polyline points="${contentX + 25},${bodyY + 37} ${contentX + 32},${bodyY + 44} ${contentX + 43},${bodyY + 30}" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`);
        bodyParts.push(`<text x="${contentX + 64}" y="${bodyY + 32}" font-family="Geist" font-size="14.5" font-weight="700" fill="#065f46">Entri SIPP Lengkap · 0 Temuan</text>`);
        bodyParts.push(svgTextLines(subLines, contentX + 64, bodyY + 51, 16, { fontSize: 12, fill: '#047857' }));
        bodyY += Math.max(bh, 46 + subLines.length * 16) + 12;
    }

    if (snoozedItems.length > 0) {
        const snoozeText = `Ditunda hari ini (snooze): ${snoozedItems.map(s => `${s.nomor_perkara} (${s.reason})`).join(' · ')}`;
        const sLines = wrapSvgText(snoozeText, contentW - 24, 11, false);
        const bh = sLines.length * 15 + 14;
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#fefce8" stroke="#fde68a"/>`);
        bodyParts.push(svgTextLines(sLines, contentX + 12, bodyY + 17, 15, { fontSize: 11, weight: 600, fill: '#854d0e' }));
        bodyY += bh + 12;
    }

    if (tomorrowPreview) {
        const tLines = wrapSvgText(tomorrowPreview, contentW - 24, 11, false);
        const bh = Math.max(28, tLines.length * 15 + 12);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#f1f5f9" stroke="#cbd5e1"/>`);
        bodyParts.push(svgTextLines(tLines, contentX + 12, bodyY + 17, 15, { fontSize: 11, weight: 600, fill: '#334155' }));
        bodyY += bh + 10;
    }

    const shellTop = PAD;
    const footerY = bodyY + 4;
    const shellH = footerY + footerH - shellTop;
    const totalH = shellTop + shellH + PAD;

    // Hero slanted badges (right-aligned)
    const badges = [];
    if (cardPayload.badgeText) {
        const bg = cardPayload.badgeTone === 'ok' ? '#059669' : cardPayload.badgeTone === 'info' ? '#0284c7' : '#dc2626';
        badges.push({ label: cleanSvgText(cardPayload.badgeText), bg });
    } else {
        badges.push({ label: findingCount > 0 ? `${findingCount} TEMUAN` : 'ENTRI LENGKAP', bg: findingCount > 0 ? '#dc2626' : '#059669' });
    }
    if (totalPages > 1) badges.push({ label: `HAL ${pageNumber}/${totalPages}`, bg: '#0284c7' });
    if (isFollowUp) badges.push({ label: 'PENGINGAT ULANG', bg: '#d97706' });

    let badgeRightX = SX + SW - 16;
    const heroBadgesSvg = badges
        .map(b => {
            const bw = Math.max(82, Math.round(measureTextPx(b.label, 11, false) + 28));
            const bx = badgeRightX - bw;
            badgeRightX = bx - 7;
            const by = shellTop + 26;
            const bh = 27;
            return `<polygon points="${bx + 7},${by} ${bx + bw},${by} ${bx + bw - 7},${by + bh} ${bx},${by + bh}" fill="${b.bg}"/><text x="${bx + bw / 2}" y="${by + 17.5}" text-anchor="middle" font-family="Geist" font-size="11" font-weight="700" fill="#ffffff">${escapeHtml(b.label)}</text>`;
        })
        .join('');

    const footerRight = dashboardUrl || '';
    const footerRightColor = '#1d4ed8';
    const footerRightFam = 'Geist Mono';

    const footerLeftText = findingCount > 0
        ? `Reply gambar: "sudah" atau "sudah <no>" untuk cek ulang SIPP${totalPages > 1 ? ` · Hal ${pageNumber}/${totalPages}` : ''}`
        : `NatunaSakti · Bukti Entri SIPP${totalPages > 1 ? ` · Halaman ${pageNumber}/${totalPages}` : ''}`;

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${totalH}" viewBox="0 0 ${W} ${totalH}">
  <defs>
    <linearGradient id="scHeroGrad" x1="0%" y1="0%" x2="100%" y2="30%">
      <stop offset="0%" stop-color="#091529"/>
      <stop offset="58%" stop-color="#0e2346"/>
      <stop offset="100%" stop-color="#15386e"/>
    </linearGradient>
    <clipPath id="scShellClip">
      <rect x="${SX}" y="${shellTop}" width="${SW}" height="${shellH}" rx="14"/>
    </clipPath>
  </defs>
  <rect width="${W}" height="${totalH}" fill="#eef3fa"/>
  <g clip-path="url(#scShellClip)">
    <rect x="${SX}" y="${shellTop}" width="${SW}" height="${shellH}" fill="#ffffff"/>
    <!-- Sleek Single-Banner Hero (No Duplicate KPI Strip) -->
    <rect x="${SX}" y="${shellTop}" width="${SW}" height="${heroH}" fill="url(#scHeroGrad)"/>
    <rect x="${SX}" y="${shellTop + heroH - 3}" width="${SW}" height="3" fill="#38bdf8"/>
    <text x="${SX + 18}" y="${shellTop + 21}" font-family="Geist" font-size="9.5" font-weight="700" letter-spacing="0.7" fill="#7dd3fc">PN NATUNA KELAS II · SI CEPU</text>
    <text x="${SX + 18}" y="${shellTop + 44}" font-family="Geist" font-size="18.5" font-weight="700" fill="#ffffff">${escapeHtml(title)}</text>
    <text x="${SX + 18}" y="${shellTop + 62}" font-family="Geist" font-size="11.5" fill="#cbd5e1">${escapeHtml(subtitle)}</text>
    ${heroMetaLine ? `<text x="${SX + 18}" y="${shellTop + 77}" font-family="Geist Mono" font-size="10.5" font-weight="700" fill="#bae6fd">${escapeHtml(heroMetaLine)}</text>` : ''}
    ${heroBadgesSvg}

    <!-- Content -->
    ${bodyParts.join('')}

    <!-- Footer -->
    <rect x="${SX}" y="${footerY}" width="${SW}" height="${footerH}" fill="#f8fafc"/>
    <line x1="${SX}" y1="${footerY}" x2="${SX + SW}" y2="${footerY}" stroke="#e2e8f0" stroke-width="1"/>
    <text x="${SX + 16}" y="${footerY + 21}" font-family="Geist" font-size="10.5" fill="#475569">${escapeHtml(footerLeftText)}</text>
    ${footerRight ? `<text x="${SX + SW - 16}" y="${footerY + 21}" text-anchor="end" font-family="${footerRightFam}" font-size="10.5" font-weight="600" fill="${footerRightColor}">${escapeHtml(footerRight)}</text>` : ''}
  </g>
  <rect x="${SX}" y="${shellTop}" width="${SW}" height="${shellH}" rx="14" fill="none" stroke="#cbd5e1" stroke-width="1"/>
</svg>`;
}

function loadBundledFontBuffers() {
    if (cachedFontBuffers && cachedFontBuffers.length > 0) {
        return cachedFontBuffers;
    }
    const buffers = [];
    for (const file of FONT_FILENAMES) {
        const fullPath = path.join(FONT_DIR, file);
        if (fs.existsSync(fullPath)) {
            buffers.push(new Uint8Array(fs.readFileSync(fullPath)));
        }
    }
    cachedFontBuffers = buffers;
    return cachedFontBuffers;
}

async function initResvgRuntime() {
    if (resvgModule && cachedFontBuffers && cachedFontBuffers.length > 0) {
        return { Resvg: resvgModule.Resvg, fontBuffers: cachedFontBuffers };
    }
    if (resvgInitPromise) return resvgInitPromise;

    resvgInitPromise = (async () => {
        try {
            const mod = require('@resvg/resvg-wasm');
            const wasmPath = require.resolve('@resvg/resvg-wasm/index_bg.wasm');
            const wasmBytes = fs.readFileSync(wasmPath);
            await mod.initWasm(wasmBytes);
            const fontBuffers = loadBundledFontBuffers();
            if (!fontBuffers.length) {
                throw new Error(`Font TTF tidak ditemukan di ${FONT_DIR}`);
            }
            resvgModule = mod;
            lastRendererError = null;
            return { Resvg: mod.Resvg, fontBuffers };
        } catch (err) {
            lastRendererError = err.message;
            throw err;
        } finally {
            resvgInitPromise = null;
        }
    })();

    return resvgInitPromise;
}

function getRendererStatus() {
    const existingFonts = FONT_FILENAMES.filter(f => fs.existsSync(path.join(FONT_DIR, f)));
    let wasmAvailable = false;
    try {
        require.resolve('@resvg/resvg-wasm');
        require.resolve('@resvg/resvg-wasm/index_bg.wasm');
        wasmAvailable = true;
    } catch {
        wasmAvailable = false;
    }
    return {
        ready: wasmAvailable && existingFonts.length > 0 && !lastRendererError,
        engine: 'resvg-wasm',
        fontsLoaded: existingFonts.length,
        fontFiles: existingFonts,
        error: lastRendererError
    };
}

async function closeRendererBrowser() {
    // No external browser process is used by the WASM SVG renderer.
}

async function renderSvgPayloadToPng(payload, { width = 760, deviceScaleFactor = 2 } = {}) {
    const { Resvg, fontBuffers } = await initResvgRuntime();
    const svg = buildSiCepuCardSvg(payload);
    const targetWidth = Math.max(760, Math.round(Number(width || 760) * Math.min(2, Math.max(1, Number(deviceScaleFactor || 2)))));
    const resvg = new Resvg(svg, {
        font: {
            fontBuffers,
            defaultFontFamily: 'Geist',
            sansSerifFamily: 'Geist',
            monospaceFamily: 'Geist Mono'
        },
        fitTo: {
            mode: 'width',
            value: targetWidth
        }
    });
    const rendered = resvg.render();
    try {
        const buffer = Buffer.from(rendered.asPng());
        return {
            buffer,
            width: Number(rendered.width || targetWidth),
            height: Number(rendered.height || 0),
            pageNumber: Number(payload.pageNumber || 1),
            totalPages: Number(payload.totalPages || 1),
            svg
        };
    } finally {
        if (typeof rendered.free === 'function') rendered.free();
        if (typeof resvg.free === 'function') resvg.free();
    }
}

async function warmUpCardRenderer() {
    const { fontBuffers } = await initResvgRuntime();
    return { ready: true, fontsLoaded: fontBuffers.length, engine: 'resvg-wasm' };
}

async function renderSiCepuCardPng(cardPayload, { width = 760, deviceScaleFactor = 2 } = {}) {
    const key = _makeRenderKey('single', cardPayload, { width, deviceScaleFactor });
    const cached = _lruGet(pngRenderCache, key);
    if (cached) return { ...cached, cacheHit: true };
    const rendered = await renderSvgPayloadToPng(cardPayload, { width, deviceScaleFactor });
    _lruSet(pngRenderCache, key, rendered);
    return rendered;
}

async function renderSiCepuCardPages(
    cardPayload,
    { width = 760, deviceScaleFactor = 2, maxRowsPerPage = null, maxPages = MAX_PAGES } = {}
) {
    const key = _makeRenderKey('pages', cardPayload, { width, deviceScaleFactor, maxRowsPerPage, maxPages });
    const cached = _lruGet(pngPagesCache, key);
    if (cached) return { pages: cached.map(p => ({ ...p, cacheHit: true })), cacheHit: true };
    const pagePayloads = paginateCardPayload(cardPayload, { maxRowsPerPage, maxPages });
    const pages = [];
    for (const payload of pagePayloads) {
        const rendered = await renderSvgPayloadToPng(payload, { width, deviceScaleFactor });
        pages.push(rendered);
    }
    _lruSet(pngPagesCache, key, pages);
    return { pages };
}

module.exports = {
    MAX_ROWS_PER_PAGE,
    COMPACT_MAX_ROWS_PER_PAGE,
    MAX_PAGES,
    MAX_ROWS_PER_SECTION,
    buildImageAlertCaption,
    buildSiCepuCardSvg,
    compactHearingFindingsForCard,
    formatPersonCompact,
    formatPersonShortName,
    splitCaseNumberParts,
    getRendererStatus,
    warmUpCardRenderer,
    clearCardRenderCache,
    paginateCardPayload,
    renderSiCepuCardPng,
    renderSiCepuCardPages,
    closeRendererBrowser
};
