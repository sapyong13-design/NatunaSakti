/**
 * Renders crisp, high-DPI PNG summary cards (auto-paginated for readability)
 * and concise opening WhatsApp captions with PP @mentions for Si Cepu alerts
 * & bot command replies.
 *
 * Uses Pure SVG + @resvg/resvg-wasm (WebAssembly) with bundled Geist TTF fonts —
 * zero Chromium/Puppeteer dependency, identical output on Windows & CentOS 7.
 */

const fs = require('node:fs');
const path = require('node:path');
const { formatShortIndoDate } = require('./sicepuRules');

const MAX_ROWS_PER_PAGE = 7;
const MAX_PAGES = 5;
const MAX_ROWS_PER_SECTION = 28;

const FONT_DIR = path.join(__dirname, '../assets/fonts');
const FONT_FILENAMES = ['Geist-Regular.ttf', 'Geist-SemiBold.ttf', 'Geist-Bold.ttf', 'GeistMono-Bold.ttf'];

let resvgModule = null;
let cachedFontBuffers = null;
let resvgInitPromise = null;
let lastRendererError = null;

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

function shortenCardFindingText(message, ruleLabel = '') {
    let short = String(message || '').replace(/\s+/g, ' ').trim();
    if (!short) return '';
    let m = /^E-Doc BAS (?:sidang (\S+) )?diunggah (?:sebelum tanggal sidang|lebih awal) \(([^)]+)\);/.exec(short);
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
    scope = '',
    caseNumber = '',
    progressNote = '',
    findingCount = 0,
    caseCount = 0,
    mentions = [],
    taggedNames = [],
    untaggedNames = [],
    dashboardUrl = '',
    isPersonal = false,
    staffName = '',
    isFollowUp = false,
    totalPages = 1
} = {}) {
    const lines = [];
    lines.push(String(headerTitle || '*SI CEPU*').trim());
    const dateLabel = targetDate ? formatShortIndoDate(targetDate) : '';
    const subParts = [dateLabel, slotLabel].filter(Boolean);
    if (subParts.length > 0) {
        lines.push(`📅 ${subParts.join(' · ')}`);
    }
    lines.push('');

    if (scope === 'morning_schedule') {
        if (Number(caseCount) > 0) {
            lines.push(
                `Selamat pagi, berikut jadwal sidang hari ini (*${caseCount} perkara*) sesuai gambar terlampir. Mohon perhatian kepada PP masing-masing perkara.`
            );
        } else {
            lines.push('Selamat pagi, tidak ada jadwal sidang terdaftar pada hari ini.');
        }
    } else if (scope === 'inzage') {
        if (Number(findingCount) > 0) {
            lines.push(
                `Mohon perhatian untuk *Inzage Upaya Hukum* pada *${caseCount} perkara* sesuai gambar terlampir.`
            );
        } else {
            lines.push('Status *Inzage Upaya Hukum* saat ini aman (0 pemberitahuan tertunda). Ringkasan terlampir pada gambar.');
        }
    } else if (scope === 'weekly_recap') {
        lines.push('Rekap Kepatuhan Mingguan Si Cepu terlampir pada gambar. Terima kasih atas ketertiban penginputan SIPP.');
    } else if (scope === 'case_detail') {
        if (Number(findingCount) > 0) {
            lines.push(
                `Status perkara *${caseNumber || '-'}*: masih terdapat *${findingCount} poin temuan* sesuai gambar terlampir.`
            );
        } else {
            lines.push(`Status perkara *${caseNumber || '-'}*: lengkap (0 temuan aktif). Detail terlampir pada gambar.`);
        }
    } else if (isPersonal) {
        const who = staffName ? ` ${staffName}` : ' PP';
        if (Number(findingCount) > 0) {
            lines.push(
                `Halo${who}, terdapat *${caseCount} perkara* (*${findingCount} poin temuan*) pada tanggungan Anda sesuai gambar terlampir.`
            );
        } else {
            lines.push(
                `Halo${who}, seluruh perkara tanggungan Anda saat ini sudah lengkap (0 temuan). Ringkasan terlampir pada gambar.`
            );
        }
    } else if (Number(findingCount) > 0) {
        if (isFollowUp) {
            lines.push(
                `⏰ *Pengingat Ulang Sore:* Masih terdapat *${caseCount} perkara* (*${findingCount} poin temuan*) yang belum dilengkapi. Mohon perhatian kepada PP masing-masing perkara untuk segera menindaklanjuti sesuai gambar terlampir.`
            );
        } else {
            lines.push(
                `Mohon perhatian kepada PP masing-masing perkara untuk segera melengkapi entri SIPP pada *${caseCount} perkara* (*${findingCount} poin temuan*) sesuai gambar terlampir.`
            );
        }
    } else {
        lines.push('Seluruh entri SIPP sudah lengkap (0 temuan). Ringkasan terlampir pada gambar.');
    }

    if (progressNote) {
        lines.push(`📈 ${String(progressNote).trim()}`);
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
        lines.push(`PP: ${mentionTokens.join(' ')}`);
    }

    const untaggedPp = extractPpNames(untaggedNames);
    if (untaggedPp.length > 0 && Number(findingCount) > 0 && !isPersonal) {
        lines.push(`PP (WA belum diisi): ${untaggedPp.join(', ')}`);
    }

    if (Number(totalPages) > 1) {
        lines.push(`📄 Ringkasan dibagi menjadi ${Number(totalPages)} gambar agar tetap jelas dibaca.`);
    }

    const cleanUrl = String(dashboardUrl || '').trim();
    if (cleanUrl) {
        lines.push(`🔗 Detail: ${cleanUrl}`);
    }

    return lines.join('\n');
}

function renderStaffColumnHtml(staff = {}) {
    const panitera = Array.isArray(staff.panitera) ? staff.panitera : [];
    const jurusita = Array.isArray(staff.jurusita) ? staff.jurusita : [];
    const items = [];
    for (const name of panitera.slice(0, 2)) {
        items.push(
            `<div class="sc-staff-line"><span class="sc-role is-pp">PP</span><span class="sc-staff-name">${escapeHtml(formatPersonCompact(name))}</span></div>`
        );
    }
    for (const name of jurusita.slice(0, 2)) {
        items.push(
            `<div class="sc-staff-line"><span class="sc-role is-js">JS</span><span class="sc-staff-name">${escapeHtml(formatPersonCompact(name))}</span></div>`
        );
    }
    if (items.length === 0) {
        return '<div class="sc-muted">Belum ada PP/JS</div>';
    }
    return `<div class="sc-staff-col">${items.join('')}</div>`;
}

function renderFindingBadge(f) {
    const sev = String(f.severity || 'error').toLowerCase();
    const cls = sev === 'warning' ? 'is-warn' : sev === 'info' ? 'is-info' : 'is-danger';
    const label = escapeHtml(f.ruleLabel || 'Temuan');
    const text = escapeHtml(f.detail || f.message || '');
    const urgent = f.urgent24h ? `<span class="sc-urgent-pill">URGENT &lt; 6 JAM</span>` : '';
    const due = f.dueLabel ? `<span class="sc-due-pill">${escapeHtml(f.dueLabel)}</span>` : '';
    const repeat = f.repeatCount > 1 ? `<span class="sc-repeat-pill">×${Number(f.repeatCount)}</span>` : '';
    return `<div class="sc-finding-row"><span class="sc-rule-pill ${cls}">${label}</span><div class="sc-finding-text">${urgent}${text}${repeat}${due}</div></div>`;
}

function renderOverflowHtml(section) {
    const ov = Number(section.overflowCount || 0);
    if (ov <= 0) return '';
    return `<div class="sc-overflow-note">+ ${ov} perkara lainnya tersedia di dashboard NatunaSakti</div>`;
}

function renderHearingsSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const bodyHtml = visible
        .map(row => {
            const rail = row.severity === 'warning' ? 'is-rail-warn' : 'is-rail-danger';
            const timeHtml = row.jam ? ` · <strong>${escapeHtml(row.jam)} <span class="sc-unit">WIB</span></strong>` : '';
            const roomHtml = row.ruangan ? `<div class="sc-meta">${escapeHtml(row.ruangan)}</div>` : '';
            const agendaHtml = row.agenda ? `<div class="sc-agenda">${escapeHtml(row.agenda)}</div>` : '';
            const findingsHtml = (row.findings || []).map(renderFindingBadge).join('');
            return `
            <tr class="${rail}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    <div class="sc-meta">Sidang ke-${escapeHtml(row.urutan || '?')}${timeHtml}</div>
                    ${roomHtml}
                </td>
                <td class="col-main">
                    ${agendaHtml}
                    <div class="sc-findings-list">${findingsHtml}</div>
                </td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');

    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Temuan Sidang')}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 24%">Perkara &amp; Jadwal</th>
                    <th style="width: 52%">Agenda &amp; Temuan EIS</th>
                    <th style="width: 24%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderAuditSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const bodyHtml = visible
        .map(row => {
            const isCrit = row.highestSeverity === 'critical';
            const rail = isCrit ? 'is-rail-danger' : 'is-rail-warn';
            const sevBadge = isCrit
                ? `<span class="sc-sev-stamp is-crit">KRITIS · ${Number(row.totalFindings || row.findings?.length || 1)} POIN</span>`
                : `<span class="sc-sev-stamp is-warn">PERINGATAN · ${Number(row.totalFindings || row.findings?.length || 1)} POIN</span>`;
            const urgentBadge = row.urgent24h
                ? `<span class="sc-urgent-pill">SIDANG &lt; 24J</span>`
                : '';
            const findingsHtml = (row.findings || []).map(renderFindingBadge).join('');
            return `
            <tr class="${rail}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    <div class="sc-meta-mt">${sevBadge}${urgentBadge}</div>
                </td>
                <td class="col-main"><div class="sc-findings-list">${findingsHtml}</div></td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');

    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Temuan Audit EIS')}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 25%">Perkara</th>
                    <th style="width: 51%">Temuan EIS</th>
                    <th style="width: 24%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderBhtSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const bodyHtml = visible
        .map(row => {
            const overdue = row.stage === 'bht_overdue';
            const rail = overdue ? 'is-rail-danger' : 'is-rail-warn';
            const statusText =
                row.stage === 'bht_due_today'
                    ? 'BHT Hari Ini'
                    : overdue
                      ? `Lewat BHT ${Math.abs(Number(row.daysUntilBht || 0))}h`
                      : 'Pasca-BHT';
            const tasksHtml = (row.tasks || []).map(t => `<div class="sc-task-item">• ${escapeHtml(t)}</div>`).join('');
            return `
            <tr class="${rail}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    ${row.putusDate ? `<div class="sc-meta">Putus ${escapeHtml(row.putusDate)}</div>` : ''}
                </td>
                <td class="col-bht">
                    <span class="sc-rule-pill ${overdue ? 'is-danger' : 'is-warn'}">${escapeHtml(statusText)}</span>
                    <div class="sc-meta">${escapeHtml(row.ruleLabel || '')}${row.dueDate ? ` · Batas ${escapeHtml(row.dueDate)}` : ''}</div>
                </td>
                <td class="col-tasks">${tasksHtml}</td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');

    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Pengingat BHT & Unggah/Arsip')}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 22%">Perkara</th>
                    <th style="width: 22%">Status BHT</th>
                    <th style="width: 34%">Kewajiban Upload / Arsip</th>
                    <th style="width: 22%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderInzageSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const bodyHtml = visible
        .map(row => {
            const overdue = row.stage === 'inzage_overdue';
            const dueSoon = row.stage === 'inzage_due_soon';
            const rail = overdue || dueSoon ? 'is-rail-danger' : 'is-rail-warn';
            const badgeCls = overdue || dueSoon ? 'is-danger' : 'is-warn';
            const level = row.appealLevel || 'Banding';
            const reqDate = row.permohonanDate || row.permohonanBanding || '';
            const daysText = overdue
                ? `Lewat Inzage (${Number(row.workdaysElapsed || 0)}/7hk)`
                : `Hari ke-${Number(row.workdaysElapsed || 0)}/7 hk`;
            const subDeadline = row.dueCountdownLabel || 'Batas 7 hari kerja';
            const tasksHtml = (row.tasks || []).map(t => `<div class="sc-task-item">• ${escapeHtml(t)}</div>`).join('');
            return `
            <tr class="${rail}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    ${reqDate ? `<div class="sc-meta">${escapeHtml(level)} ${escapeHtml(reqDate)}</div>` : ''}
                </td>
                <td class="col-bht">
                    <span class="sc-rule-pill ${badgeCls}">${escapeHtml(daysText)}</span>
                    <div class="sc-meta">${escapeHtml(subDeadline)}</div>
                </td>
                <td class="col-tasks">${tasksHtml}</td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');

    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Pengingat Inzage Upaya Hukum (7 Hari Kerja)')}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 22%">Perkara &amp; Permohonan</th>
                    <th style="width: 22%">Status Inzage</th>
                    <th style="width: 34%">Tindak Lanjut</th>
                    <th style="width: 22%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderInzageMonitoringSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    if (!rows.length) return '';
    const pills = rows
        .slice(0, 12)
        .map(it => {
            const isDone = it.stage === 'inzage_done';
            const ppTxt = it.ppName ? ` · PP: ${escapeHtml(it.ppName)}` : '';
            return `<span class="sc-up-pill ${isDone ? 'is-done' : ''}"><strong>${escapeHtml(it.nomor_perkara)}</strong> · ${escapeHtml(it.appealLevel || 'Banding')} · ${escapeHtml(it.statusText || 'Masa Inzage')}${ppTxt}</span>`;
        })
        .join('');
    return `
    <section class="sc-sec sc-sec-upcoming">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Pemantauan Masa / Sudah Inzage')}</h3>
            <span class="sc-sec-count">${rows.length} perkara</span>
        </div>
        <div class="sc-up-list">${pills}</div>
    </section>`;
}

function renderScheduleSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const bodyHtml = visible
        .map(row => {
            const timeEnd = row.sampaiJam && row.sampaiJam > (row.jam || '') ? ` – ${escapeHtml(row.sampaiJam)}` : '';
            const timeLabel = row.jam ? `${escapeHtml(row.jam)}${timeEnd} WIB` : 'Waktu belum diisi';
            const roomHtml = row.ruangan ? `<div class="sc-meta">${escapeHtml(row.ruangan)}</div>` : '';
            const statusPill = row.upcoming
                ? '<span class="sc-rule-pill is-info">Terjadwal</span>'
                : row.findingCount > 0
                    ? `<span class="sc-rule-pill is-danger">${Number(row.findingCount)} temuan</span>`
                    : '<span class="sc-done-pill">Lengkap</span>';
            return `
            <tr class="${row.findingCount > 0 ? 'is-rail-danger' : 'is-rail-warn'}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    <div class="sc-meta">Sidang ke-${escapeHtml(row.urutan || '?')}</div>
                    ${roomHtml}
                </td>
                <td class="col-main">
                    <div class="sc-agenda">${escapeHtml(row.agenda || 'Agenda belum diisi')}</div>
                    <div class="sc-meta">🕒 <strong>${timeLabel}</strong> · ${statusPill}</div>
                </td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');

    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Jadwal Sidang Hari Ini')}</h3>
            <span class="sc-sec-count">${countLabel} sidang</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 26%">Perkara &amp; Ruang</th>
                    <th style="width: 50%">Jam &amp; Agenda Sidang</th>
                    <th style="width: 24%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderDetentionSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const bodyHtml = visible
        .map(row => {
            const isCrit = row.severity === 'critical';
            return `
            <tr class="${isCrit ? 'is-rail-danger' : 'is-rail-warn'}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    ${row.maxSampai ? `<div class="sc-meta">Akhir: ${escapeHtml(row.maxSampai)}</div>` : ''}
                </td>
                <td class="col-bht">
                    <span class="sc-rule-pill ${isCrit ? 'is-danger' : 'is-warn'}">${escapeHtml(row.dueLabel || 'Penahanan Kritis')}</span>
                </td>
                <td class="col-tasks"><div class="sc-finding-text">${escapeHtml(row.detail || '')}</div></td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');
    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec sc-sec-detention">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'PRIORITAS: Penahanan Kritis')}</h3>
            <span class="sc-sec-count is-crit">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 22%">Perkara</th>
                    <th style="width: 20%">Batas Masa</th>
                    <th style="width: 36%">Keterangan Tindak Lanjut</th>
                    <th style="width: 22%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderMinutasiSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const bodyHtml = visible
        .map(row => {
            const isCrit = row.severity === 'critical';
            return `
            <tr class="${isCrit ? 'is-rail-danger' : 'is-rail-warn'}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    ${row.tanggal_putusan ? `<div class="sc-meta">Putus ${escapeHtml(row.tanggal_putusan)}</div>` : ''}
                </td>
                <td class="col-bht">
                    <span class="sc-rule-pill ${isCrit ? 'is-danger' : 'is-warn'}">${escapeHtml(row.dueLabel || 'Minutasi')}</span>
                    <div class="sc-meta">Batas ${Number(row.limitDays || 7)} hari</div>
                </td>
                <td class="col-tasks"><div class="sc-finding-text">${escapeHtml(row.detail || '')}</div></td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');
    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Pengingat Minutasi (H-2 / H-1 / Lewat)')}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 22%">Perkara &amp; Putus</th>
                    <th style="width: 22%">Status Minutasi</th>
                    <th style="width: 34%">Keterangan</th>
                    <th style="width: 22%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderAppealStepsHtml(steps) {
    const list = Array.isArray(steps) ? steps.filter(Boolean) : [];
    if (!list.length) return '';
    const chips = list
        .slice(0, 8)
        .map(st => {
            const cls = st.done ? 'is-done' : 'is-todo';
            const mark = st.done ? '✓' : '!';
            return `<span class="sc-step-chip ${cls}">${mark} ${escapeHtml(st.label || '')}</span>`;
        })
        .join('');
    return `<div class="sc-step-row">${chips}</div>`;
}

function renderAppealsSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visible = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);
    const isDelegationSection = section.kind === 'delegations';
    const bodyHtml = visible
        .map(row => {
            const isCrit = row.severity === 'critical';
            const stepsHtml = renderAppealStepsHtml(row.steps);
            const subMeta = [
                row.eventDate ? `Tgl ${row.eventDate}` : '',
                row.pnAsal ? `Dari ${row.pnAsal}` : ''
            ]
                .filter(Boolean)
                .join(' · ');
            return `
            <tr class="${isCrit ? 'is-rail-danger' : 'is-rail-warn'}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    ${subMeta ? `<div class="sc-meta">${escapeHtml(subMeta)}</div>` : ''}
                </td>
                <td class="col-bht">
                    <span class="sc-rule-pill ${isCrit ? 'is-danger' : 'is-warn'}">${escapeHtml(row.dueLabel || 'Tenggat')}</span>
                    <div class="sc-meta">${escapeHtml(row.typeLabel || (isDelegationSection ? 'Delegasi Masuk' : 'Upaya Hukum'))}</div>
                </td>
                <td class="col-tasks">
                    ${stepsHtml}
                    <div class="sc-finding-text">${escapeHtml(row.detail || '')}</div>
                </td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');
    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || (isDelegationSection ? 'Delegasi Masuk' : 'Upaya Hukum & Kasasi / PK'))}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 22%">Perkara</th>
                    <th style="width: 24%">Jenis &amp; Tenggat</th>
                    <th style="width: 32%">${isDelegationSection ? 'Kewajiban Relaas &amp; Kirim' : 'Tahapan &amp; Kewajiban SIPP'}</th>
                    <th style="width: 22%">Petugas</th>
                </tr>
            </thead>
            <tbody>${bodyHtml}</tbody>
        </table>
        ${renderOverflowHtml({ overflowCount })}
    </section>`;
}

function renderWeeklyRecapSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const entry = rows[0] || {};
    const ranking = Array.isArray(entry.ranking) ? entry.ranking : [];
    const topRules = Array.isArray(entry.topRules) ? entry.topRules : [];

    const rankRowsHtml = ranking
        .slice(0, 10)
        .map((st, idx) => {
            const pct = Number(st.complianceRate ?? 100);
            const barColor = pct >= 90 ? '#10b981' : pct >= 75 ? '#f59e0b' : '#ef4444';
            return `
            <tr>
                <td style="width: 34%">
                    <div class="sc-staff-line"><span class="sc-role ${st.role === 'jurusita' ? 'is-js' : 'is-pp'}">${idx + 1}</span><span class="sc-staff-name">${escapeHtml(st.name || '-')}</span></div>
                </td>
                <td style="width: 32%">
                    <div class="sc-recap-bar-wrap"><div class="sc-recap-bar" style="width:${Math.max(4, Math.min(100, pct))}%;background:${barColor}"></div></div>
                </td>
                <td style="width: 16%; font-weight:800; color:${barColor}">${pct}%</td>
                <td style="width: 18%" class="sc-meta">${Number(st.cleanCases || 0)}/${Number(st.totalCases || 0)} bersih (${Number(st.activeFindings || 0)} tmn)</td>
            </tr>`;
        })
        .join('');

    const topRuleHtml = topRules
        .slice(0, 4)
        .map(r => `<span class="sc-up-pill"><strong>${escapeHtml(r.label)}</strong> · ${Number(r.count || 0)} temuan</span>`)
        .join('');

    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Peringkat Kepatuhan Petugas')}</h3>
            <span class="sc-sec-count">${ranking.length} petugas</span>
        </div>
        ${ranking.length > 0 ? `<table class="sc-tbl"><tbody>${rankRowsHtml}</tbody></table>` : '<div class="sc-overflow-note">Belum ada statistik petugas minggu ini.</div>'}
        ${topRuleHtml ? `<div class="sc-up-list" style="padding-bottom:10px"><strong style="font-size:11px;color:#334155;width:100%">Temuan Terbanyak:</strong>${topRuleHtml}</div>` : ''}
    </section>`;
}

function renderCaseDetailSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    const detail = rows[0] || {};
    const findings = Array.isArray(detail.findings) ? detail.findings : [];
    const completed = Array.isArray(detail.completed) ? detail.completed : [];
    const hearings = Array.isArray(detail.hearings) ? detail.hearings : [];

    const hearingHtml = hearings
        .map(h => `<div class="sc-task-item">• <strong>${escapeHtml(h.tanggal_sidang || '')}</strong>${h.jam ? ` (${escapeHtml(h.jam)} WIB)` : ''} · Sidang ke-${escapeHtml(h.urutan || '?')} — ${escapeHtml(h.agenda || '-')}</div>`)
        .join('');
    const doneHtml = completed
        .slice(0, 10)
        .map(d => `<span class="sc-done-pill">✓ ${escapeHtml(d)}</span>`)
        .join('');
    const findingsHtml = findings.length > 0
        ? `<div class="sc-findings-list">${findings.map(renderFindingBadge).join('')}</div>`
        : `<div class="sc-done-pill" style="font-size:12px;padding:6px 10px">✓ Tidak ada temuan aktif pada perkara ini.</div>`;

    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>Inspeksi Perkara · ${escapeHtml(detail.nomor_perkara || '-')}</h3>
            <span class="sc-sec-count ${findings.length > 0 ? 'is-crit' : ''}">${findings.length} temuan aktif</span>
        </div>
        <div class="sc-detail-box">
            ${detail.snoozedReason ? `<div class="sc-snooze-note">Ditunda hari ini (snooze): ${escapeHtml(detail.snoozedReason)}</div>` : ''}
            <div class="sc-detail-grid">
                <div>
                    <div class="sc-detail-label">Jadwal / Riwayat Sidang Terakhir</div>
                    ${hearingHtml || '<div class="sc-muted">Tidak ada jadwal sidang hari ini / terbaru.</div>'}
                </div>
                <div>
                    <div class="sc-detail-label">Petugas Terkait</div>
                    ${renderStaffColumnHtml(detail.staff)}
                </div>
            </div>
            <div style="margin-top:10px">
                <div class="sc-detail-label">Temuan &amp; Kewajiban SIPP</div>
                ${findingsHtml}
            </div>
            ${doneHtml ? `<div style="margin-top:10px"><div class="sc-detail-label">Sudah Lengkap</div><div class="sc-up-list" style="padding:4px 0 0">${doneHtml}</div></div>` : ''}
        </div>
    </section>`;
}

function renderBhtUpcomingSection(section) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    if (!rows.length) return '';
    const pills = rows
        .slice(0, 12)
        .map(up => {
            const ppTxt = up.ppName ? ` · PP: ${escapeHtml(up.ppName)}` : '';
            return `<span class="sc-up-pill"><strong>${escapeHtml(up.nomor_perkara)}</strong> · ${up.minutasi ? 'Minutasi ✓' : 'Belum minutasi'} · BHT ${escapeHtml(up.dueDate || '')} (${Number(up.daysUntilBht || 0)}h lagi)${ppTxt}</span>`;
        })
        .join('');
    return `
    <section class="sc-sec sc-sec-upcoming">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Belum Waktunya BHT')}</h3>
            <span class="sc-sec-count">${rows.length} perkara</span>
        </div>
        <div class="sc-up-list">${pills}</div>
    </section>`;
}

const DEFAULT_MAX_PAGE_HEIGHT_PX = 1380;

function estimateRowHeightPx(sectionKind, row = {}) {
    if (sectionKind === 'audit' || sectionKind === 'hearings') {
        const findingCount = Math.max(1, Array.isArray(row.findings) ? row.findings.length : 1);
        return 34 + findingCount * 28;
    }
    if (sectionKind === 'bht' || sectionKind === 'inzage') {
        const taskCount = Math.max(1, Array.isArray(row.tasks) ? row.tasks.length : 1);
        return 42 + taskCount * 24;
    }
    if (sectionKind === 'appeals' || sectionKind === 'delegations') {
        const stepRows = Array.isArray(row.steps) && row.steps.length > 0 ? 28 : 0;
        const detailLines = Math.max(1, Math.ceil(String(row.detail || '').length / 46));
        return 40 + stepRows + detailLines * 18;
    }
    return 64;
}

function paginateCardPayload(
    cardPayload = {},
    {
        maxRowsPerPage = MAX_ROWS_PER_PAGE,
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

    const pages = [];
    let currentSections = [];
    let currentRowCount = 0;
    let currentPageHeightPx = 220; // hero + KPI + footer baseline

    const flushPage = () => {
        if (currentSections.length > 0) {
            pages.push(currentSections);
            currentSections = [];
            currentRowCount = 0;
            currentPageHeightPx = 220;
        }
    };

    for (const sec of tableSections) {
        const totalInSection = sec.rows.length;
        let offset = 0;
        while (offset < totalInSection) {
            if (currentRowCount >= maxRowsPerPage || (currentRowCount > 0 && currentPageHeightPx >= maxPageHeightPx)) {
                flushPage();
            }
            const slice = [];
            currentPageHeightPx += 62; // section header + table header
            while (offset < totalInSection && currentRowCount < maxRowsPerPage) {
                const row = sec.rows[offset];
                const estH = estimateRowHeightPx(sec.kind, row);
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
            if ((currentRowCount >= maxRowsPerPage || currentPageHeightPx >= maxPageHeightPx) && offset < totalInSection) {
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
        sections: pageSections,
        pageNumber: idx + 1,
        totalPages
    }));
}

function buildSiCepuCardHtml(cardPayload = {}) {
    const title = cardPayload.title || 'Si Cepu';
    const subtitle = cardPayload.subtitle || 'Sistem Informasi Cek Entri & Pengingat Urusan';
    const findingCount = Number(cardPayload.findingCount || 0);
    const caseCount = Number(cardPayload.caseCount || 0);
    const checkedAt = cardPayload.checkedAt || '';
    const dashboardUrl = cardPayload.dashboardUrl || '';
    const sections = Array.isArray(cardPayload.sections) ? cardPayload.sections : [];
    const pageNumber = Number(cardPayload.pageNumber || 1);
    const totalPages = Number(cardPayload.totalPages || 1);
    const isFollowUp = Boolean(cardPayload.isFollowUp);
    const progressNote = String(cardPayload.progressNote || '').trim();
    const resolvedSinceMorning = Array.isArray(cardPayload.resolvedSinceMorning) ? cardPayload.resolvedSinceMorning : [];
    const snoozedItems = Array.isArray(cardPayload.snoozedItems) ? cardPayload.snoozedItems : [];

    let statusBadge;
    if (cardPayload.badgeText) {
        const toneCls = cardPayload.badgeTone === 'ok' ? 'is-ok' : cardPayload.badgeTone === 'info' ? 'is-page' : 'is-alert';
        statusBadge = `<span class="sc-hero-badge ${toneCls}">${escapeHtml(cardPayload.badgeText)}</span>`;
    } else {
        statusBadge =
            findingCount > 0
                ? `<span class="sc-hero-badge is-alert">${findingCount} TEMUAN</span>`
                : `<span class="sc-hero-badge is-ok">ENTRI LENGKAP</span>`;
    }
    const followUpBadge = isFollowUp
        ? `<span class="sc-hero-badge is-followup">PENGINGAT ULANG</span>`
        : '';
    const pageBadge = totalPages > 1
        ? `<span class="sc-hero-badge is-page">HAL ${pageNumber}/${totalPages}</span>`
        : '';

    const sectionsHtml = sections
        .map(sec => {
            if (!sec || !Array.isArray(sec.rows) || sec.rows.length === 0) return '';
            if (sec.kind === 'schedule') return renderScheduleSection(sec);
            if (sec.kind === 'detention') return renderDetentionSection(sec);
            if (sec.kind === 'hearings') return renderHearingsSection(sec);
            if (sec.kind === 'audit') return renderAuditSection(sec);
            if (sec.kind === 'bht') return renderBhtSection(sec);
            if (sec.kind === 'inzage') return renderInzageSection(sec);
            if (sec.kind === 'inzage_monitoring') return renderInzageMonitoringSection(sec);
            if (sec.kind === 'minutasi') return renderMinutasiSection(sec);
            if (sec.kind === 'appeals' || sec.kind === 'delegations') return renderAppealsSection(sec);
            if (sec.kind === 'weekly_recap') return renderWeeklyRecapSection(sec);
            if (sec.kind === 'case_detail') return renderCaseDetailSection(sec);
            if (sec.kind === 'bht_upcoming') return renderBhtUpcomingSection(sec);
            return '';
        })
        .filter(Boolean)
        .join('');

    const progressHtml = progressNote
        ? `<div class="sc-progress-banner">📈 ${escapeHtml(progressNote)}</div>`
        : '';
    const resolvedBannerText = resolvedSinceMorning.length > 0
        ? `✓ Selesai sejak pagi (${resolvedSinceMorning.length}): ${resolvedSinceMorning.slice(0, 4).join(', ')}${resolvedSinceMorning.length > 4 ? ` +${resolvedSinceMorning.length - 4} lainnya` : ''}`
        : '';
    const resolvedHtml = resolvedBannerText
        ? `<div class="sc-resolved-banner">${escapeHtml(resolvedBannerText)}</div>`
        : '';
    const snoozeFooterHtml = snoozedItems.length > 0
        ? `<div class="sc-snooze-note">Ditunda hari ini (snooze): ${snoozedItems.map(s => `${escapeHtml(s.nomor_perkara)} (${escapeHtml(s.reason)})`).join(' · ')}</div>`
        : '';

    const bodyCore =
        sectionsHtml ||
        `<div class="sc-all-clear">
            <div class="sc-all-clear-icon">✓</div>
            <div>
                <strong>Entri SIPP Lengkap · 0 Temuan</strong>
                <div class="sc-meta">Semua indikator yang dipantau pada cakupan ini telah terpenuhi.</div>
            </div>
        </div>`;
    const bodyContent = `${progressHtml}${resolvedHtml}${bodyCore}${snoozeFooterHtml}`;

    const kpi1Label = cardPayload.firstKpiLabel || 'Perkara Perlu Dilengkapi';
    const kpi1Value = cardPayload.firstKpiValue != null ? cardPayload.firstKpiValue : caseCount;
    const kpi2Label = cardPayload.secondKpiLabel || 'Total Poin Temuan';
    const kpi2Value = cardPayload.secondKpiValue != null ? cardPayload.secondKpiValue : findingCount;
    const kpi3Label = cardPayload.thirdKpiLabel || 'Diperiksa';
    const kpi3Value = cardPayload.thirdKpiValue || (checkedAt || 'Terbaru');

    return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #eef3fa;
    font-family: "Segoe UI", "Inter", -apple-system, BlinkMacSystemFont, sans-serif;
    color: #0f172a;
    -webkit-font-smoothing: antialiased;
  }
  #sc-card-root {
    width: 860px;
    background: #f4f7fc;
    padding: 18px;
  }
  .sc-shell {
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 14px;
    overflow: hidden;
    box-shadow: 0 12px 30px -12px rgba(15, 23, 42, 0.22);
  }
  .sc-hero {
    position: relative;
    background: linear-gradient(125deg, #091529 0%, #0e2346 58%, #15386e 100%);
    color: #f8fafc;
    padding: 16px 20px 15px;
    border-bottom: 3px solid #38bdf8;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
  }
  .sc-org {
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #7dd3fc;
    margin-bottom: 3px;
  }
  .sc-title-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .sc-title {
    margin: 0;
    font-size: 21px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #ffffff;
  }
  .sc-sub {
    margin-top: 3px;
    font-size: 12.5px;
    color: #cbd5e1;
    font-weight: 500;
  }
  .sc-hero-badges {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: flex-end;
    flex-shrink: 0;
  }
  .sc-hero-badge {
    display: inline-flex;
    align-items: center;
    padding: 5px 14px;
    clip-path: polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%);
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.05em;
    white-space: nowrap;
  }
  .sc-hero-badge.is-alert { background: #dc2626; color: #ffffff; }
  .sc-hero-badge.is-ok { background: #059669; color: #ffffff; }
  .sc-hero-badge.is-followup { background: #d97706; color: #ffffff; }
  .sc-hero-badge.is-page { background: #0284c7; color: #ffffff; }

  .sc-kpi-strip {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    background: #f8fafc;
    border-bottom: 1px solid #e2e8f0;
  }
  .sc-kpi {
    padding: 10px 16px;
    border-right: 1px solid #e2e8f0;
  }
  .sc-kpi:last-child { border-right: 0; }
  .sc-kpi-lbl {
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #475569;
  }
  .sc-kpi-val {
    margin-top: 2px;
    font-size: 19px;
    font-weight: 800;
    color: #0f172a;
    font-variant-numeric: tabular-nums;
  }
  .sc-kpi-val.is-danger { color: #b91c1c; }
  .sc-kpi-val.is-ok { color: #047857; }
  .sc-kpi-val.is-sm { font-size: 13.5px; margin-top: 5px; font-weight: 700; color: #1e293b; }

  .sc-content {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .sc-sec {
    border: 1px solid #dbe4f0;
    border-radius: 10px;
    overflow: hidden;
    background: #ffffff;
  }
  .sc-sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: #f1f5f9;
    border-bottom: 1px solid #dbe4f0;
  }
  .sc-sec-head h3 {
    margin: 0;
    font-size: 12.5px;
    font-weight: 800;
    color: #0f172a;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .sc-sec-count {
    font-size: 11px;
    font-weight: 700;
    color: #1d4ed8;
    background: #dbeafe;
    padding: 2px 8px;
    border-radius: 999px;
  }
  .sc-tbl {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 12px;
  }
  .sc-tbl thead th {
    padding: 7px 10px;
    text-align: left;
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #475569;
    background: #f8fafc;
    border-bottom: 1px solid #e2e8f0;
  }
  .sc-tbl tbody td {
    padding: 9px 10px;
    border-bottom: 1px solid #e2e8f0;
    vertical-align: top;
    word-break: break-word;
  }
  .sc-tbl tbody tr:last-child td { border-bottom: 0; }
  .sc-tbl tbody tr:nth-child(even) { background: #fafcff; }
  .sc-tbl tbody tr.is-rail-danger td:first-child { box-shadow: inset 3.5px 0 0 #dc2626; }
  .sc-tbl tbody tr.is-rail-warn td:first-child { box-shadow: inset 3.5px 0 0 #d97706; }

  .sc-case-no {
    font-family: "Cascadia Mono", "Consolas", monospace;
    font-size: 12px;
    font-weight: 700;
    color: #1d4ed8;
    line-height: 1.3;
  }
  .sc-meta {
    margin-top: 2px;
    font-size: 11px;
    color: #475569;
    line-height: 1.35;
  }
  .sc-meta-mt { margin-top: 4px; }
  .sc-unit { font-size: 0.85em; font-weight: 600; color: #64748b; }
  .sc-agenda {
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 5px;
    line-height: 1.3;
  }
  .sc-findings-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sc-finding-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    gap: 6px;
    line-height: 1.35;
  }
  .sc-rule-pill {
    display: inline-flex;
    align-items: center;
    padding: 1.5px 7px;
    border-radius: 5px;
    font-size: 10px;
    font-weight: 700;
    white-space: nowrap;
    margin-top: 1px;
  }
  .sc-rule-pill.is-danger { background: #fee2e2; color: #b91c1c; border: 1px solid #fecaca; }
  .sc-rule-pill.is-warn { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
  .sc-rule-pill.is-info { background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; }
  .sc-finding-text { font-size: 11.5px; color: #1e293b; }
  .sc-due-pill {
    display: inline-block;
    margin-left: 5px;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 700;
    background: #eff6ff;
    color: #1d4ed8;
    border: 1px solid #bfdbfe;
  }
  .sc-repeat-pill {
    display: inline-block;
    margin-left: 5px;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 700;
    background: #f1f5f9;
    color: #334155;
  }
  .sc-urgent-pill {
    display: inline-block;
    margin-right: 5px;
    padding: 0 6px;
    border-radius: 4px;
    font-size: 9.5px;
    font-weight: 800;
    background: #b91c1c;
    color: #ffffff;
    letter-spacing: 0.03em;
  }
  .sc-sec-detention { border-color: #fecaca; }
  .sc-sec-detention .sc-sec-head { background: #fef2f2; border-bottom-color: #fecaca; }
  .sc-sec-detention .sc-sec-head h3 { color: #991b1b; }
  .sc-sec-count.is-crit { background: #fee2e2; color: #b91c1c; }
  .sc-progress-banner {
    padding: 8px 12px;
    border-radius: 8px;
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    color: #065f46;
    font-size: 11.5px;
    font-weight: 700;
  }
  .sc-snooze-note {
    padding: 7px 12px;
    border-radius: 8px;
    background: #fefce8;
    border: 1px solid #fde68a;
    color: #854d0e;
    font-size: 11px;
    font-weight: 600;
  }
  .sc-done-pill {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    background: #ecfdf5;
    color: #047857;
    border: 1px solid #a7f3d0;
  }
  .sc-recap-bar-wrap {
    width: 100%;
    height: 9px;
    border-radius: 999px;
    background: #e2e8f0;
    overflow: hidden;
  }
  .sc-recap-bar { height: 100%; border-radius: 999px; }
  .sc-detail-box { padding: 12px; }
  .sc-detail-grid {
    display: grid;
    grid-template-columns: 1.5fr 1fr;
    gap: 12px;
  }
  .sc-detail-label {
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #475569;
    margin-bottom: 4px;
  }
  .sc-sev-stamp {
    display: inline-block;
    padding: 1.5px 8px;
    clip-path: polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%);
    font-size: 9.5px;
    font-weight: 800;
    color: #fff;
    letter-spacing: 0.03em;
  }
  .sc-sev-stamp.is-crit { background: #dc2626; }
  .sc-sev-stamp.is-warn { background: #d97706; }

  .sc-task-item { font-size: 11.5px; color: #1e293b; line-height: 1.4; }
  .sc-staff-col { display: flex; flex-direction: column; gap: 4px; }
  .sc-staff-line { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .sc-role {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 17px;
    border-radius: 4px;
    font-size: 9.5px;
    font-weight: 800;
    flex-shrink: 0;
  }
  .sc-role.is-pp { background: #dbeafe; color: #1d4ed8; }
  .sc-role.is-js { background: #ccfbf1; color: #0f766e; }
  .sc-staff-name { font-size: 11.5px; font-weight: 600; color: #0f172a; line-height: 1.25; }
  .sc-muted { font-size: 11px; color: #64748b; }

  .sc-sec-upcoming { padding-bottom: 10px; }
  .sc-up-list {
    padding: 8px 12px 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .sc-up-pill {
    display: inline-block;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    background: #eff6ff;
    color: #1e3a8a;
    border: 1px solid #bfdbfe;
  }
  .sc-up-pill.is-done {
    background: #ecfdf5;
    color: #065f46;
    border-color: #a7f3d0;
  }
  .sc-urgent-pill {
    display: inline-block;
    margin-left: 4px;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 9px;
    font-weight: 800;
    background: #fef2f2;
    color: #b91c1c;
    border: 1px solid #fecaca;
  }
  .sc-step-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 5px;
  }
  .sc-step-chip {
    display: inline-block;
    padding: 2px 6px;
    border-radius: 5px;
    font-size: 9.5px;
    font-weight: 700;
    border: 1px solid #cbd5e1;
  }
  .sc-step-chip.is-done {
    background: #ecfdf5;
    color: #047857;
    border-color: #a7f3d0;
  }
  .sc-step-chip.is-todo {
    background: #fef2f2;
    color: #b91c1c;
    border-color: #fecaca;
  }
  .sc-resolved-banner {
    margin-bottom: 10px;
    padding: 8px 12px;
    border-radius: 8px;
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    color: #065f46;
    font-size: 11.5px;
    font-weight: 700;
  }
  .sc-overflow-note {
    padding: 7px 12px;
    background: #f8fafc;
    border-top: 1px solid #e2e8f0;
    font-size: 11px;
    font-weight: 600;
    color: #475569;
    text-align: center;
  }
  .sc-all-clear {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px;
    border-radius: 10px;
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    color: #065f46;
  }
  .sc-all-clear-icon {
    width: 34px;
    height: 34px;
    border-radius: 999px;
    display: grid;
    place-items: center;
    background: #10b981;
    color: #fff;
    font-size: 18px;
    font-weight: 800;
    flex-shrink: 0;
  }
  .sc-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    padding: 9px 16px;
    background: #f8fafc;
    border-top: 1px solid #e2e8f0;
    font-size: 10.5px;
    color: #475569;
  }
  .sc-footer-url {
    font-family: "Cascadia Mono", "Consolas", monospace;
    color: #1d4ed8;
    font-weight: 600;
  }
</style>
</head>
<body>
  <div id="sc-card-root">
    <div class="sc-shell">
      <header class="sc-hero">
        <div>
          <div class="sc-org">Mahkamah Agung RI · Pengadilan Negeri Natuna Kelas II</div>
          <div class="sc-title-row">
            <h1 class="sc-title">${escapeHtml(title)}</h1>
          </div>
          <div class="sc-sub">${escapeHtml(subtitle)}</div>
        </div>
        <div class="sc-hero-badges">
          ${followUpBadge}
          ${pageBadge}
          ${statusBadge}
        </div>
      </header>
      <div class="sc-kpi-strip">
        <div class="sc-kpi">
          <div class="sc-kpi-lbl">${escapeHtml(kpi1Label)}</div>
          <div class="sc-kpi-val ${Number(kpi1Value) > 0 && cardPayload.badgeTone !== 'info' ? 'is-danger' : 'is-ok'}">${escapeHtml(kpi1Value)}</div>
        </div>
        <div class="sc-kpi">
          <div class="sc-kpi-lbl">${escapeHtml(kpi2Label)}</div>
          <div class="sc-kpi-val ${Number(kpi2Value) > 0 && cardPayload.badgeTone !== 'info' ? 'is-danger' : 'is-ok'}">${escapeHtml(kpi2Value)}</div>
        </div>
        <div class="sc-kpi">
          <div class="sc-kpi-lbl">${escapeHtml(kpi3Label)}</div>
          <div class="sc-kpi-val is-sm">${escapeHtml(kpi3Value)}</div>
        </div>
      </div>
      <div class="sc-content">${bodyContent}</div>
      <footer class="sc-footer">
        <span>NatunaSakti · Sistem Monitoring SIPP${totalPages > 1 ? ` · Halaman ${pageNumber}/${totalPages}` : ''}</span>
        ${dashboardUrl ? `<span class="sc-footer-url">${escapeHtml(dashboardUrl)}</span>` : `<span>${escapeHtml(checkedAt || '')}</span>`}
      </footer>
    </div>
  </div>
</body>
</html>`;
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
        return fontSize * 0.31;
    }
    if (ch === 'W' || ch === 'M' || ch === 'm' || ch === 'w') return fontSize * 0.78;
    if (ch >= 'A' && ch <= 'Z') return fontSize * 0.65;
    if (ch >= '0' && ch <= '9') return fontSize * 0.56;
    return fontSize * 0.51;
}

function measureTextPx(text, fontSize, isMono = false) {
    const clean = cleanSvgText(text);
    let total = 0;
    for (const ch of clean) total += approxCharWidth(ch, fontSize, isMono);
    return total;
}

function wrapSvgText(text, maxWidthPx, fontSize = 11.5, isMono = false) {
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
            // Hard-wrap long token (e.g. case number or path)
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

function svgTextLines(lines, x, startY, lineHeight, { fontSize = 11.5, fill = '#1e293b', weight = 400, family = 'Geist' } = {}) {
    if (!lines || lines.length === 0) return '';
    return lines
        .map((line, idx) => {
            const y = startY + idx * lineHeight;
            return `<text x="${x}" y="${y}" font-family="${family}" font-size="${fontSize}" font-weight="${weight}" fill="${fill}">${escapeHtml(line)}</text>`;
        })
        .join('');
}

function svgPill(x, y, text, { bg = '#fee2e2', border = '#fecaca', color = '#b91c1c', fontSize = 10, height = 19, weight = 700, padX = 7 } = {}) {
    const label = cleanSvgText(text);
    const scale = weight >= 600 ? 1.07 : 1.0;
    const w = Math.max(28, Math.round(measureTextPx(label, fontSize, false) * scale + padX * 2 + 4));
    const textY = y + Math.round(height / 2 + fontSize * 0.35);
    return {
        width: w,
        height,
        svg: `<rect x="${x}" y="${y}" width="${w}" height="${height}" rx="5" fill="${bg}" stroke="${border}" stroke-width="1"/><text x="${x + padX}" y="${textY}" font-family="Geist" font-size="${fontSize}" font-weight="${weight}" fill="${color}">${escapeHtml(label)}</text>`
    };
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
            svg: `<text x="${x}" y="${topY + 12}" font-family="Geist" font-size="11" fill="#64748b">Belum ada PP/JS</text>`
        };
    }
    let curY = topY;
    const parts = [];
    for (const item of items) {
        parts.push(`<rect x="${x}" y="${curY}" width="22" height="17" rx="4" fill="${item.bg}"/>`);
        parts.push(`<text x="${x + 11}" y="${curY + 12}" text-anchor="middle" font-family="Geist" font-size="9.5" font-weight="700" fill="${item.fg}">${item.role}</text>`);
        const lines = wrapSvgText(item.name, Math.max(60, maxW - 28), 11, false);
        parts.push(svgTextLines(lines.slice(0, 2), x + 28, curY + 12, 14, { fontSize: 11, weight: 600, fill: '#0f172a' }));
        curY += Math.max(21, lines.slice(0, 2).length * 14 + 6);
    }
    return { height: curY - topY, svg: parts.join('') };
}

function buildFindingsSvgList(findings = [], x, topY, maxW) {
    let curY = topY;
    const parts = [];
    for (const f of findings) {
        const sev = String(f.severity || 'error').toLowerCase();
        const style = sev === 'warning'
            ? { bg: '#fef3c7', border: '#fde68a', color: '#92400e' }
            : sev === 'info'
                ? { bg: '#e0f2fe', border: '#bae6fd', color: '#0369a1' }
                : { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' };
        const pill = svgPill(x, curY, f.ruleLabel || 'Temuan', style);
        parts.push(pill.svg);
        let textX = x + pill.width + 7;
        let textMaxW = Math.max(110, maxW - pill.width - 7);
        let detailPrefix = '';
        if (f.urgent24h) {
            const urg = svgPill(textX, curY, 'URGENT < 6 JAM', { bg: '#b91c1c', border: '#b91c1c', color: '#ffffff', fontSize: 9, height: 18, padX: 5 });
            parts.push(urg.svg);
            textX += urg.width + 6;
            textMaxW = Math.max(90, textMaxW - urg.width - 6);
        }
        const suffixParts = [];
        if (f.repeatCount > 1) suffixParts.push(`×${Number(f.repeatCount)}`);
        if (f.dueLabel) suffixParts.push(`[${cleanSvgText(f.dueLabel)}]`);
        const fullDetail = [detailPrefix, cleanSvgText(f.detail || f.message || ''), suffixParts.join(' ')].filter(Boolean).join(' ');
        const lines = wrapSvgText(fullDetail, textMaxW, 11.5, false);
        parts.push(svgTextLines(lines, textX, curY + 13, 15, { fontSize: 11.5, fill: '#1e293b' }));
        curY += Math.max(22, lines.length * 15 + 6);
    }
    return { height: curY - topY, svg: parts.join('') };
}

function buildSvgSection(section, x, topY, width) {
    const rows = Array.isArray(section.rows) ? section.rows : [];
    if (rows.length === 0) return { height: 0, svg: '' };
    const parts = [];
    let curY = topY;
    const isDetention = section.kind === 'detention';
    const borderCol = isDetention ? '#fecaca' : '#cbd5e1';
    const headBg = isDetention ? '#fef2f2' : '#f1f5f9';
    const headFg = isDetention ? '#991b1b' : '#0f172a';
    const countLabel = section.totalCount != null
        ? section.totalCount
        : (section.kind === 'weekly_recap' ? (rows[0]?.ranking?.length || 0) : rows.length);
    const countUnit = section.kind === 'schedule' ? 'sidang' : section.kind === 'weekly_recap' ? 'petugas' : 'perkara';

    const secTitle = cleanSvgText(section.title || 'Ringkasan').toUpperCase();
    parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="34" fill="${headBg}"/>`);
    parts.push(`<line x1="${x}" y1="${curY + 34}" x2="${x + width}" y2="${curY + 34}" stroke="${borderCol}" stroke-width="1"/>`);
    parts.push(`<text x="${x + 12}" y="${curY + 21}" font-family="Geist" font-size="12" font-weight="700" fill="${headFg}">${escapeHtml(secTitle)}</text>`);
    const cntPill = svgPill(0, 0, `${countLabel} ${countUnit}`, {
        bg: isDetention ? '#fee2e2' : '#dbeafe',
        border: isDetention ? '#fecaca' : '#bfdbfe',
        color: isDetention ? '#b91c1c' : '#1d4ed8',
        fontSize: 10.5,
        height: 20
    });
    const cntX = x + width - cntPill.width - 12;
    parts.push(
        svgPill(cntX, curY + 7, `${countLabel} ${countUnit}`, {
            bg: isDetention ? '#fee2e2' : '#dbeafe',
            border: isDetention ? '#fecaca' : '#bfdbfe',
            color: isDetention ? '#b91c1c' : '#1d4ed8',
            fontSize: 10.5,
            height: 20
        }).svg
    );
    curY += 34;

    // Pill sections (bht_upcoming / inzage_monitoring)
    if (section.kind === 'bht_upcoming' || section.kind === 'inzage_monitoring') {
        let px = x + 12;
        let py = curY + 10;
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
        const secH = py + 32 - topY;
        return {
            height: secH,
            svg: `<g><clipPath id="cp-${topY}"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10"/></clipPath><g clip-path="url(#cp-${topY})"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" fill="#ffffff"/>${parts.join('')}</g><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10" fill="none" stroke="${borderCol}" stroke-width="1"/></g>`
        };
    }

    // Weekly Recap bar chart section
    if (section.kind === 'weekly_recap') {
        const entry = rows[0] || {};
        const ranking = Array.isArray(entry.ranking) ? entry.ranking.slice(0, 10) : [];
        const topRules = Array.isArray(entry.topRules) ? entry.topRules.slice(0, 4) : [];
        if (ranking.length === 0) {
            parts.push(`<text x="${x + width / 2}" y="${curY + 24}" text-anchor="middle" font-family="Geist" font-size="11.5" fill="#475569">Belum ada statistik petugas minggu ini.</text>`);
            curY += 38;
        } else {
            ranking.forEach((st, idx) => {
                if (idx % 2 === 1) parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="32" fill="#fafcff"/>`);
                const pct = Number(st.complianceRate ?? 100);
                const barColor = pct >= 90 ? '#10b981' : pct >= 75 ? '#f59e0b' : '#ef4444';
                parts.push(`<rect x="${x + 12}" y="${curY + 7}" width="20" height="17" rx="4" fill="${st.role === 'jurusita' ? '#ccfbf1' : '#dbeafe'}"/>`);
                parts.push(`<text x="${x + 22}" y="${curY + 19}" text-anchor="middle" font-family="Geist" font-size="10" font-weight="700" fill="${st.role === 'jurusita' ? '#0f766e' : '#1d4ed8'}">${idx + 1}</text>`);
                const nameLines = wrapSvgText(st.name || '-', 220, 11.5, false);
                parts.push(`<text x="${x + 40}" y="${curY + 20}" font-family="Geist" font-size="11.5" font-weight="600" fill="#0f172a">${escapeHtml(nameLines[0] || '-')}</text>`);
                const barX = x + 280;
                const barW = 240;
                const fillW = Math.max(6, Math.round((Math.max(0, Math.min(100, pct)) / 100) * barW));
                parts.push(`<rect x="${barX}" y="${curY + 11}" width="${barW}" height="10" rx="5" fill="#e2e8f0"/>`);
                parts.push(`<rect x="${barX}" y="${curY + 11}" width="${fillW}" height="10" rx="5" fill="${barColor}"/>`);
                parts.push(`<text x="${barX + barW + 18}" y="${curY + 20}" font-family="Geist" font-size="12" font-weight="700" fill="${barColor}">${pct}%</text>`);
                parts.push(`<text x="${barX + barW + 76}" y="${curY + 20}" font-family="Geist" font-size="11" fill="#475569">${Number(st.cleanCases || 0)}/${Number(st.totalCases || 0)} bersih (${Number(st.activeFindings || 0)} tmn)</text>`);
                parts.push(`<line x1="${x}" y1="${curY + 32}" x2="${x + width}" y2="${curY + 32}" stroke="#e2e8f0" stroke-width="1"/>`);
                curY += 32;
            });
        }
        if (topRules.length > 0) {
            curY += 10;
            parts.push(`<text x="${x + 12}" y="${curY + 10}" font-family="Geist" font-size="11" font-weight="700" fill="#334155">Temuan Terbanyak:</text>`);
            curY += 18;
            let px = x + 12;
            for (const r of topRules) {
                const lbl = `${cleanSvgText(r.label)} · ${Number(r.count || 0)} temuan`;
                const p = svgPill(0, 0, lbl, { bg: '#eff6ff', border: '#bfdbfe', color: '#1e3a8a', fontSize: 10.5, height: 21, weight: 600 });
                if (px + p.width > x + width - 12 && px > x + 12) {
                    px = x + 12;
                    curY += 26;
                }
                parts.push(svgPill(px, curY, lbl, { bg: '#eff6ff', border: '#bfdbfe', color: '#1e3a8a', fontSize: 10.5, height: 21, weight: 600 }).svg);
                px += p.width + 6;
            }
            curY += 30;
        }
        const secH = curY - topY;
        return {
            height: secH,
            svg: `<g><clipPath id="cp-${topY}"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10"/></clipPath><g clip-path="url(#cp-${topY})"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" fill="#ffffff"/>${parts.join('')}</g><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10" fill="none" stroke="${borderCol}" stroke-width="1"/></g>`
        };
    }

    // Single-case deep inspection section
    if (section.kind === 'case_detail') {
        const detail = rows[0] || {};
        curY += 12;
        if (detail.snoozedReason) {
            const snLines = wrapSvgText(`Ditunda hari ini (snooze): ${detail.snoozedReason}`, width - 48, 11, false);
            const snH = snLines.length * 15 + 14;
            parts.push(`<rect x="${x + 12}" y="${curY}" width="${width - 24}" height="${snH}" rx="8" fill="#fefce8" stroke="#fde68a"/>`);
            parts.push(svgTextLines(snLines, x + 22, curY + 17, 15, { fontSize: 11, weight: 600, fill: '#854d0e' }));
            curY += snH + 10;
        }
        const leftW = Math.round((width - 36) * 0.6);
        const rightW = width - 36 - leftW;
        parts.push(`<text x="${x + 12}" y="${curY + 10}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">JADWAL / RIWAYAT SIDANG</text>`);
        parts.push(`<text x="${x + 24 + leftW}" y="${curY + 10}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">PETUGAS TERKAIT</text>`);
        curY += 18;
        let hY = curY;
        const hearings = Array.isArray(detail.hearings) ? detail.hearings : [];
        if (hearings.length === 0) {
            parts.push(`<text x="${x + 12}" y="${hY + 12}" font-family="Geist" font-size="11" fill="#64748b">Tidak ada jadwal sidang hari ini / terbaru.</text>`);
            hY += 18;
        } else {
            for (const h of hearings.slice(0, 3)) {
                const txt = `• ${h.tanggal_sidang || ''}${h.jam ? ` (${h.jam} WIB)` : ''} · Sidang ke-${h.urutan || '?'} — ${h.agenda || '-'}`;
                const lines = wrapSvgText(txt, leftW, 11, false);
                parts.push(svgTextLines(lines, x + 12, hY + 12, 15, { fontSize: 11, fill: '#1e293b' }));
                hY += lines.length * 15 + 4;
            }
        }
        const stBlock = buildStaffSvgBlock(detail.staff, x + 24 + leftW, curY, rightW);
        parts.push(stBlock.svg);
        curY = Math.max(hY, curY + stBlock.height) + 12;

        parts.push(`<text x="${x + 12}" y="${curY + 10}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">TEMUAN &amp; KEWAJIBAN SIPP</text>`);
        curY += 18;
        const findings = Array.isArray(detail.findings) ? detail.findings : [];
        if (findings.length === 0) {
            const p = svgPill(x + 12, curY, 'OK - Tidak ada temuan aktif pada perkara ini.', { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 11.5, height: 24, weight: 700, padX: 10 });
            parts.push(p.svg);
            curY += 32;
        } else {
            const fl = buildFindingsSvgList(findings, x + 12, curY, width - 24);
            parts.push(fl.svg);
            curY += fl.height + 6;
        }
        const completed = Array.isArray(detail.completed) ? detail.completed.slice(0, 8) : [];
        if (completed.length > 0) {
            curY += 4;
            parts.push(`<text x="${x + 12}" y="${curY + 10}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">SUDAH LENGKAP</text>`);
            curY += 18;
            let px = x + 12;
            for (const c of completed) {
                const lbl = `OK · ${cleanSvgText(c)}`;
                const p = svgPill(0, 0, lbl, { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 10, height: 20, weight: 700 });
                if (px + p.width > x + width - 12 && px > x + 12) {
                    px = x + 12;
                    curY += 25;
                }
                parts.push(svgPill(px, curY, lbl, { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 10, height: 20, weight: 700 }).svg);
                px += p.width + 6;
            }
            curY += 28;
        }
        curY += 6;
        const secH = curY - topY;
        return {
            height: secH,
            svg: `<g><clipPath id="cp-${topY}"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10"/></clipPath><g clip-path="url(#cp-${topY})"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" fill="#ffffff"/>${parts.join('')}</g><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10" fill="none" stroke="${borderCol}" stroke-width="1"/></g>`
        };
    }

    // Standard 3- or 4-column table sections
    const isFourCol = ['detention', 'bht', 'inzage', 'minutasi', 'appeals', 'delegations'].includes(section.kind);
    const cols = isFourCol
        ? [
              { label: section.kind === 'inzage' ? 'PERKARA & MOHON' : section.kind === 'minutasi' ? 'PERKARA & PUTUS' : 'PERKARA', w: Math.round(width * 0.23) },
              { label: section.kind === 'detention' ? 'BATAS MASA' : section.kind === 'bht' ? 'STATUS BHT' : section.kind === 'inzage' ? 'STATUS INZAGE' : section.kind === 'minutasi' ? 'TENGGAT MINUTASI' : 'JENIS & TENGGAT', w: Math.round(width * 0.22) },
              { label: section.kind === 'bht' ? 'KEWAJIBAN UPLOAD / ARSIP' : section.kind === 'inzage' ? 'TINDAK LANJUT' : section.kind === 'delegations' ? 'KEWAJIBAN RELAAS & KIRIM' : section.kind === 'appeals' ? 'TAHAPAN & KEWAJIBAN' : 'KETERANGAN', w: Math.round(width * 0.33) },
              { label: 'PETUGAS', w: width - Math.round(width * 0.23) - Math.round(width * 0.22) - Math.round(width * 0.33) }
          ]
        : [
              { label: section.kind === 'schedule' ? 'PERKARA & RUANG' : section.kind === 'audit' ? 'PERKARA' : 'PERKARA & JADWAL', w: Math.round(width * 0.25) },
              { label: section.kind === 'schedule' ? 'JAM & AGENDA SIDANG' : section.kind === 'audit' ? 'TEMUAN EIS' : 'AGENDA & TEMUAN EIS', w: Math.round(width * 0.51) },
              { label: 'PETUGAS', w: width - Math.round(width * 0.25) - Math.round(width * 0.51) }
          ];

    // Table header row
    parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="26" fill="#f8fafc"/>`);
    let thX = x + 10;
    for (const c of cols) {
        parts.push(`<text x="${thX}" y="${curY + 17}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">${escapeHtml(c.label)}</text>`);
        thX += c.w;
    }
    parts.push(`<line x1="${x}" y1="${curY + 26}" x2="${x + width}" y2="${curY + 26}" stroke="#e2e8f0" stroke-width="1"/>`);
    curY += 26;

    const overflowCount = section.overflowCount != null
        ? Number(section.overflowCount)
        : Math.max(0, rows.length - MAX_ROWS_PER_SECTION);
    const visibleRows = section.overflowCount != null ? rows : rows.slice(0, MAX_ROWS_PER_SECTION);

    visibleRows.forEach((row, rIdx) => {
        const rowParts = [];
        const padTop = 10;
        const padBot = 10;
        let colX = x;
        let maxColH = 26;

        // Col 1: Case number & metadata
        const c1W = cols[0].w - 18;
        const caseLines = wrapSvgText(row.nomor_perkara || '-', c1W, 12, true);
        rowParts.push(svgTextLines(caseLines, colX + 10, curY + padTop + 12, 15, { fontSize: 12, weight: 700, fill: '#1d4ed8', family: 'Geist Mono' }));
        let c1Y = curY + padTop + caseLines.length * 15 + 4;

        if (section.kind === 'hearings' || section.kind === 'schedule') {
            const sub1 = `Sidang ke-${row.urutan || '?'}${section.kind === 'hearings' && row.jam ? ` · ${row.jam} WIB` : ''}`;
            const sub1Lines = wrapSvgText(sub1, c1W, 11, false);
            rowParts.push(svgTextLines(sub1Lines, colX + 10, c1Y + 10, 14, { fontSize: 11, fill: '#475569' }));
            c1Y += sub1Lines.length * 14 + 2;
            if (row.ruangan) {
                const roomLines = wrapSvgText(row.ruangan, c1W, 11, false);
                rowParts.push(svgTextLines(roomLines, colX + 10, c1Y + 10, 14, { fontSize: 11, fill: '#64748b' }));
                c1Y += roomLines.length * 14 + 2;
            }
        } else if (section.kind === 'audit') {
            const isCrit = row.highestSeverity === 'critical';
            const stampText = `${isCrit ? 'KRITIS' : 'PERINGATAN'} · ${Number(row.totalFindings || row.findings?.length || 1)} POIN${row.urgent24h ? ' · URGEN 24J' : ''}`;
            const stPill = svgPill(colX + 10, c1Y, stampText, {
                bg: isCrit ? '#dc2626' : '#d97706',
                border: isCrit ? '#dc2626' : '#d97706',
                color: '#ffffff',
                fontSize: 9.5,
                height: 18,
                padX: 6
            });
            rowParts.push(stPill.svg);
            c1Y += 22;
        } else {
            const baseMeta = row.putusDate ? `Putus ${row.putusDate}`
                : row.permohonanDate ? `${row.appealLevel || 'Banding'} ${row.permohonanDate}`
                : row.permohonanBanding ? `Banding ${row.permohonanBanding}`
                : row.maxSampai ? `Akhir: ${row.maxSampai}`
                : row.tanggal_putusan ? `Putus ${row.tanggal_putusan}`
                : row.eventDate ? `Tgl ${row.eventDate}` : '';
            const metaLine = [baseMeta, row.pnAsal ? `Dari ${row.pnAsal}` : ''].filter(Boolean).join(' · ');
            if (metaLine) {
                const ml = wrapSvgText(metaLine, c1W, 11, false);
                rowParts.push(svgTextLines(ml, colX + 10, c1Y + 10, 14, { fontSize: 11, fill: '#475569' }));
                c1Y += ml.length * 14 + 2;
            }
        }
        maxColH = Math.max(maxColH, c1Y - curY + padBot);
        colX += cols[0].w;

        let railColor = '#d97706';
        if (isFourCol) {
            // Col 2: Status pill + subtitle
            const c2W = cols[1].w - 16;
            let statusText = 'Cek';
            let metaText = '';
            let pillStyle = { bg: '#fef3c7', border: '#fde68a', color: '#92400e' };
            if (section.kind === 'detention') {
                statusText = row.dueLabel || 'Penahanan Kritis';
                if (row.severity === 'critical') {
                    railColor = '#dc2626';
                    pillStyle = { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' };
                }
            } else if (section.kind === 'bht') {
                const overdue = row.stage === 'bht_overdue';
                railColor = overdue ? '#dc2626' : '#d97706';
                if (overdue) pillStyle = { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' };
                statusText = row.stage === 'bht_due_today' ? 'BHT Hari Ini' : overdue ? `Lewat BHT ${Math.abs(Number(row.daysUntilBht || 0))}h` : 'Pasca-BHT';
                metaText = `${row.ruleLabel || ''}${row.dueDate ? ` · Batas ${row.dueDate}` : ''}`;
            } else if (section.kind === 'inzage') {
                const overdue = row.stage === 'inzage_overdue';
                const dueSoon = row.stage === 'inzage_due_soon';
                railColor = overdue || dueSoon ? '#dc2626' : '#d97706';
                if (overdue || dueSoon) pillStyle = { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' };
                statusText = `${row.appealLevel || 'Banding'} · ${overdue ? `Lewat (${Number(row.workdaysElapsed || 0)}/7hk)` : `Ke-${Number(row.workdaysElapsed || 0)}/7hk`}`;
                metaText = row.dueCountdownLabel || 'Batas 7 hari kerja';
            } else if (section.kind === 'minutasi') {
                if (row.severity === 'critical') {
                    railColor = '#dc2626';
                    pillStyle = { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' };
                }
                statusText = row.dueLabel || 'Minutasi';
                metaText = `Batas ${Number(row.limitDays || 7)} hari`;
            } else if (section.kind === 'appeals' || section.kind === 'delegations') {
                if (row.severity === 'critical') {
                    railColor = '#dc2626';
                    pillStyle = { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' };
                }
                statusText = row.dueLabel || 'Tenggat';
                metaText = row.typeLabel || (section.kind === 'delegations' ? 'Delegasi Masuk' : 'Upaya Hukum');
            }
            const p = svgPill(colX + 8, curY + padTop, statusText, pillStyle);
            rowParts.push(p.svg);
            let c2Y = curY + padTop + 23;
            if (metaText) {
                const ml = wrapSvgText(metaText, c2W, 11, false);
                rowParts.push(svgTextLines(ml, colX + 8, c2Y + 10, 14, { fontSize: 11, fill: '#475569' }));
                c2Y += ml.length * 14 + 2;
            }
            maxColH = Math.max(maxColH, c2Y - curY + padBot);
            colX += cols[1].w;

            // Col 3: Optional step chips + Tasks or detail
            const c3W = cols[2].w - 16;
            let c3Y = curY + padTop;
            if (Array.isArray(row.steps) && row.steps.length > 0) {
                let sx = colX + 8;
                for (const st of row.steps.slice(0, 8)) {
                    const chipTxt = `${st.done ? 'OK' : '!'} ${st.label || ''}`;
                    const chipStyle = st.done
                        ? { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', fontSize: 9.5, height: 18, weight: 700, padX: 6 }
                        : { bg: '#fef2f2', border: '#fecaca', color: '#b91c1c', fontSize: 9.5, height: 18, weight: 700, padX: 6 };
                    const cp = svgPill(0, 0, chipTxt, chipStyle);
                    if (sx + cp.width > colX + 8 + c3W && sx > colX + 8) {
                        sx = colX + 8;
                        c3Y += 22;
                    }
                    rowParts.push(svgPill(sx, c3Y, chipTxt, chipStyle).svg);
                    sx += cp.width + 5;
                }
                c3Y += 24;
            }
            const listItems = Array.isArray(row.tasks) && row.tasks.length > 0 ? row.tasks : [row.detail || ''];
            for (const itemText of listItems.filter(Boolean)) {
                const prefix = section.kind === 'bht' || section.kind === 'inzage' ? `• ${itemText}` : itemText;
                const lines = wrapSvgText(prefix, c3W, 11.5, false);
                rowParts.push(svgTextLines(lines, colX + 8, c3Y + 12, 15, { fontSize: 11.5, fill: '#1e293b' }));
                c3Y += lines.length * 15 + 3;
            }
            maxColH = Math.max(maxColH, c3Y - curY + padBot);
            colX += cols[2].w;

            // Col 4: Staff
            const st = buildStaffSvgBlock(row.staff, colX + 8, curY + padTop, cols[3].w - 16);
            rowParts.push(st.svg);
            maxColH = Math.max(maxColH, st.height + padTop + padBot);
        } else {
            // 3-column table: Col 2 Agenda & Findings, Col 3 Staff
            const c2W = cols[1].w - 16;
            let c2Y = curY + padTop;
            if (section.kind === 'schedule') {
                railColor = row.findingCount > 0 ? '#dc2626' : '#0284c7';
                const agLines = wrapSvgText(row.agenda || 'Agenda belum diisi', c2W, 12, false);
                rowParts.push(svgTextLines(agLines, colX + 8, c2Y + 12, 16, { fontSize: 12, weight: 700, fill: '#0f172a' }));
                c2Y += agLines.length * 16 + 5;
                const timeEnd = row.sampaiJam && row.sampaiJam > (row.jam || '') ? ` - ${row.sampaiJam}` : '';
                const timeTxt = row.jam ? `${row.jam}${timeEnd} WIB` : 'Waktu belum diisi';
                // Tiny clock vector icon
                rowParts.push(`<circle cx="${colX + 14}" cy="${c2Y + 9}" r="5.5" fill="none" stroke="#64748b" stroke-width="1.3"/><polyline points="${colX + 14},${c2Y + 6} ${colX + 14},${c2Y + 9.5} ${colX + 16.5},${c2Y + 11}" fill="none" stroke="#64748b" stroke-width="1.3"/>`);
                rowParts.push(`<text x="${colX + 24}" y="${c2Y + 13}" font-family="Geist" font-size="11.5" font-weight="700" fill="#1e293b">${escapeHtml(timeTxt)}</text>`);
                const tw = Math.round(measureTextPx(timeTxt, 11.5, false));
                const stText = row.upcoming ? 'Terjadwal' : row.findingCount > 0 ? `${Number(row.findingCount)} temuan` : 'Lengkap';
                const stStyle = row.upcoming
                    ? { bg: '#e0f2fe', border: '#bae6fd', color: '#0369a1' }
                    : row.findingCount > 0
                        ? { bg: '#fee2e2', border: '#fecaca', color: '#b91c1c' }
                        : { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857' };
                rowParts.push(svgPill(colX + 24 + tw + 8, c2Y, stText, { ...stStyle, fontSize: 10, height: 18 }).svg);
                c2Y += 23;
            } else {
                railColor = (section.kind === 'audit' ? row.highestSeverity === 'critical' : row.severity !== 'warning') ? '#dc2626' : '#d97706';
                if (row.agenda) {
                    const agLines = wrapSvgText(row.agenda, c2W, 12, false);
                    rowParts.push(svgTextLines(agLines, colX + 8, c2Y + 12, 16, { fontSize: 12, weight: 700, fill: '#0f172a' }));
                    c2Y += agLines.length * 16 + 5;
                }
                const fl = buildFindingsSvgList(row.findings || [], colX + 8, c2Y, c2W);
                rowParts.push(fl.svg);
                c2Y += fl.height;
            }
            maxColH = Math.max(maxColH, c2Y - curY + padBot);
            colX += cols[1].w;

            // Col 3: Staff
            const st = buildStaffSvgBlock(row.staff, colX + 8, curY + padTop, cols[2].w - 16);
            rowParts.push(st.svg);
            maxColH = Math.max(maxColH, st.height + padTop + padBot);
        }

        const bg = rIdx % 2 === 1 ? '#fafcff' : '#ffffff';
        parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="${maxColH}" fill="${bg}"/>`);
        parts.push(`<rect x="${x}" y="${curY}" width="3.5" height="${maxColH}" fill="${railColor}"/>`);
        parts.push(rowParts.join(''));
        if (rIdx < visibleRows.length - 1 || overflowCount > 0) {
            parts.push(`<line x1="${x}" y1="${curY + maxColH}" x2="${x + width}" y2="${curY + maxColH}" stroke="#e2e8f0" stroke-width="1"/>`);
        }
        curY += maxColH;
    });

    if (overflowCount > 0) {
        parts.push(`<rect x="${x}" y="${curY}" width="${width}" height="28" fill="#f8fafc"/>`);
        parts.push(`<text x="${x + width / 2}" y="${curY + 18}" text-anchor="middle" font-family="Geist" font-size="11" font-weight="600" fill="#475569">+ ${overflowCount} perkara lainnya tersedia di dashboard NatunaSakti</text>`);
        curY += 28;
    }

    const secH = curY - topY;
    return {
        height: secH,
        svg: `<g><clipPath id="cp-${topY}"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10"/></clipPath><g clip-path="url(#cp-${topY})"><rect x="${x}" y="${topY}" width="${width}" height="${secH}" fill="#ffffff"/>${parts.join('')}</g><rect x="${x}" y="${topY}" width="${width}" height="${secH}" rx="10" fill="none" stroke="${borderCol}" stroke-width="1"/></g>`
    };
}

function buildSiCepuCardSvg(cardPayload = {}) {
    const W = 860;
    const PAD = 18;
    const SX = PAD;
    const SW = W - PAD * 2;
    const title = cleanSvgText(cardPayload.title || 'Si Cepu');
    const subtitle = cleanSvgText(cardPayload.subtitle || 'Sistem Informasi Cek Entri & Pengingat Urusan');
    const findingCount = Number(cardPayload.findingCount || 0);
    const caseCount = Number(cardPayload.caseCount || 0);
    const checkedAt = cleanSvgText(cardPayload.checkedAt || '');
    const dashboardUrl = cleanSvgText(cardPayload.dashboardUrl || '');
    const sections = Array.isArray(cardPayload.sections) ? cardPayload.sections : [];
    const pageNumber = Number(cardPayload.pageNumber || 1);
    const totalPages = Number(cardPayload.totalPages || 1);
    const isFollowUp = Boolean(cardPayload.isFollowUp);
    const progressNote = cleanSvgText(cardPayload.progressNote || '');
    const resolvedSinceMorning = Array.isArray(cardPayload.resolvedSinceMorning) ? cardPayload.resolvedSinceMorning : [];
    const snoozedItems = Array.isArray(cardPayload.snoozedItems) ? cardPayload.snoozedItems : [];

    const heroH = 86;
    const kpiH = 62;
    const footerH = 34;

    const kpi1Label = cleanSvgText(cardPayload.firstKpiLabel || 'Perkara Perlu Dilengkapi').toUpperCase();
    const kpi1Value = cleanSvgText(cardPayload.firstKpiValue != null ? cardPayload.firstKpiValue : caseCount);
    const kpi2Label = cleanSvgText(cardPayload.secondKpiLabel || 'Total Poin Temuan').toUpperCase();
    const kpi2Value = cleanSvgText(cardPayload.secondKpiValue != null ? cardPayload.secondKpiValue : findingCount);
    const kpi3Label = cleanSvgText(cardPayload.thirdKpiLabel || 'Diperiksa').toUpperCase();
    const kpi3Value = cleanSvgText(cardPayload.thirdKpiValue || checkedAt || 'Terbaru');

    const bodyParts = [];
    let bodyY = PAD + heroH + kpiH + 14;
    const contentX = SX + 16;
    const contentW = SW - 32;

    if (progressNote) {
        const pLines = wrapSvgText(progressNote, contentW - 44, 11.5, false);
        const bh = Math.max(32, pLines.length * 15 + 16);
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#ecfdf5" stroke="#a7f3d0"/>`);
        bodyParts.push(`<polyline points="${contentX + 12},${bodyY + 19} ${contentX + 17},${bodyY + 14} ${contentX + 21},${bodyY + 17} ${contentX + 27},${bodyY + 11}" fill="none" stroke="#059669" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
        bodyParts.push(svgTextLines(pLines, contentX + 34, bodyY + 20, 15, { fontSize: 11.5, weight: 700, fill: '#065f46' }));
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

    let renderedSections = 0;
    for (const sec of sections) {
        if (!sec || !Array.isArray(sec.rows) || sec.rows.length === 0) continue;
        const built = buildSvgSection(sec, contentX, bodyY, contentW);
        if (built.height > 0) {
            bodyParts.push(built.svg);
            bodyY += built.height + 12;
            renderedSections += 1;
        }
    }

    if (renderedSections === 0) {
        const bh = 64;
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="10" fill="#ecfdf5" stroke="#a7f3d0"/>`);
        bodyParts.push(`<circle cx="${contentX + 32}" cy="${bodyY + 32}" r="16" fill="#10b981"/>`);
        bodyParts.push(`<polyline points="${contentX + 24},${bodyY + 32} ${contentX + 30},${bodyY + 38} ${contentX + 40},${bodyY + 26}" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`);
        bodyParts.push(`<text x="${contentX + 60}" y="${bodyY + 28}" font-family="Geist" font-size="13.5" font-weight="700" fill="#065f46">Entri SIPP Lengkap · 0 Temuan</text>`);
        bodyParts.push(`<text x="${contentX + 60}" y="${bodyY + 46}" font-family="Geist" font-size="11.5" fill="#047857">Semua indikator yang dipantau pada cakupan ini telah terpenuhi.</text>`);
        bodyY += bh + 12;
    }

    if (snoozedItems.length > 0) {
        const snoozeText = `Ditunda hari ini (snooze): ${snoozedItems.map(s => `${s.nomor_perkara} (${s.reason})`).join(' · ')}`;
        const sLines = wrapSvgText(snoozeText, contentW - 24, 11, false);
        const bh = sLines.length * 15 + 14;
        bodyParts.push(`<rect x="${contentX}" y="${bodyY}" width="${contentW}" height="${bh}" rx="8" fill="#fefce8" stroke="#fde68a"/>`);
        bodyParts.push(svgTextLines(sLines, contentX + 12, bodyY + 17, 15, { fontSize: 11, weight: 600, fill: '#854d0e' }));
        bodyY += bh + 12;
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

    let badgeRightX = SX + SW - 18;
    const heroBadgesSvg = badges
        .map(b => {
            const bw = Math.max(82, Math.round(measureTextPx(b.label, 11.5, false) + 30));
            const bx = badgeRightX - bw;
            badgeRightX = bx - 8;
            const by = shellTop + 29;
            const bh = 28;
            return `<polygon points="${bx + 8},${by} ${bx + bw},${by} ${bx + bw - 8},${by + bh} ${bx},${by + bh}" fill="${b.bg}"/><text x="${bx + bw / 2}" y="${by + 18}" text-anchor="middle" font-family="Geist" font-size="11.5" font-weight="700" fill="#ffffff">${escapeHtml(b.label)}</text>`;
        })
        .join('');

    const kpiW = SW / 3;
    const kpi1Color = Number(kpi1Value) > 0 && cardPayload.badgeTone !== 'info' ? '#b91c1c' : '#047857';
    const kpi2Color = Number(kpi2Value) > 0 && cardPayload.badgeTone !== 'info' ? '#b91c1c' : '#047857';

    const footerRight = dashboardUrl || checkedAt || '';
    const footerRightColor = dashboardUrl ? '#1d4ed8' : '#475569';
    const footerRightFam = dashboardUrl ? 'Geist Mono' : 'Geist';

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
    <!-- Hero -->
    <rect x="${SX}" y="${shellTop}" width="${SW}" height="${heroH}" fill="url(#scHeroGrad)"/>
    <rect x="${SX}" y="${shellTop + heroH - 3}" width="${SW}" height="3" fill="#38bdf8"/>
    <text x="${SX + 20}" y="${shellTop + 24}" font-family="Geist" font-size="10.5" font-weight="700" letter-spacing="0.8" fill="#7dd3fc">MAHKAMAH AGUNG RI · PENGADILAN NEGERI NATUNA KELAS II</text>
    <text x="${SX + 20}" y="${shellTop + 49}" font-family="Geist" font-size="20" font-weight="700" fill="#ffffff">${escapeHtml(title)}</text>
    <text x="${SX + 20}" y="${shellTop + 69}" font-family="Geist" font-size="12" fill="#cbd5e1">${escapeHtml(subtitle)}</text>
    ${heroBadgesSvg}

    <!-- KPI Strip -->
    <rect x="${SX}" y="${shellTop + heroH}" width="${SW}" height="${kpiH}" fill="#f8fafc"/>
    <line x1="${SX + kpiW}" y1="${shellTop + heroH}" x2="${SX + kpiW}" y2="${shellTop + heroH + kpiH}" stroke="#e2e8f0" stroke-width="1"/>
    <line x1="${SX + kpiW * 2}" y1="${shellTop + heroH}" x2="${SX + kpiW * 2}" y2="${shellTop + heroH + kpiH}" stroke="#e2e8f0" stroke-width="1"/>
    <line x1="${SX}" y1="${shellTop + heroH + kpiH}" x2="${SX + SW}" y2="${shellTop + heroH + kpiH}" stroke="#e2e8f0" stroke-width="1"/>

    <text x="${SX + 16}" y="${shellTop + heroH + 22}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">${escapeHtml(kpi1Label)}</text>
    <text x="${SX + 16}" y="${shellTop + heroH + 47}" font-family="Geist" font-size="19" font-weight="700" fill="${kpi1Color}">${escapeHtml(kpi1Value)}</text>

    <text x="${SX + kpiW + 16}" y="${shellTop + heroH + 22}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">${escapeHtml(kpi2Label)}</text>
    <text x="${SX + kpiW + 16}" y="${shellTop + heroH + 47}" font-family="Geist" font-size="19" font-weight="700" fill="${kpi2Color}">${escapeHtml(kpi2Value)}</text>

    <text x="${SX + kpiW * 2 + 16}" y="${shellTop + heroH + 22}" font-family="Geist" font-size="10" font-weight="700" fill="#475569">${escapeHtml(kpi3Label)}</text>
    <text x="${SX + kpiW * 2 + 16}" y="${shellTop + heroH + 45}" font-family="Geist" font-size="13.5" font-weight="700" fill="#1e293b">${escapeHtml(kpi3Value)}</text>

    <!-- Content -->
    ${bodyParts.join('')}

    <!-- Footer -->
    <rect x="${SX}" y="${footerY}" width="${SW}" height="${footerH}" fill="#f8fafc"/>
    <line x1="${SX}" y1="${footerY}" x2="${SX + SW}" y2="${footerY}" stroke="#e2e8f0" stroke-width="1"/>
    <text x="${SX + 16}" y="${footerY + 21}" font-family="Geist" font-size="10.5" fill="#475569">NatunaSakti · Sistem Monitoring SIPP${totalPages > 1 ? ` · Halaman ${pageNumber}/${totalPages}` : ''}</text>
    <text x="${SX + SW - 16}" y="${footerY + 21}" text-anchor="end" font-family="${footerRightFam}" font-size="10.5" font-weight="600" fill="${footerRightColor}">${escapeHtml(footerRight)}</text>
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

async function renderSvgPayloadToPng(payload, { width = 860, deviceScaleFactor = 1.75 } = {}) {
    const { Resvg, fontBuffers } = await initResvgRuntime();
    const svg = buildSiCepuCardSvg(payload);
    const targetWidth = Math.max(860, Math.round(Number(width || 860) * Math.min(2, Math.max(1, Number(deviceScaleFactor || 1.75)))));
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
            svg,
            html: buildSiCepuCardHtml(payload)
        };
    } finally {
        if (typeof rendered.free === 'function') rendered.free();
        if (typeof resvg.free === 'function') resvg.free();
    }
}

async function renderSiCepuCardPng(cardPayload, { width = 860, deviceScaleFactor = 1.75 } = {}) {
    return renderSvgPayloadToPng(cardPayload, { width, deviceScaleFactor });
}

async function renderSiCepuCardPages(
    cardPayload,
    { width = 860, deviceScaleFactor = 1.75, maxRowsPerPage = MAX_ROWS_PER_PAGE, maxPages = MAX_PAGES } = {}
) {
    const pagePayloads = paginateCardPayload(cardPayload, { maxRowsPerPage, maxPages });
    const pages = [];
    for (const payload of pagePayloads) {
        const rendered = await renderSvgPayloadToPng(payload, { width, deviceScaleFactor });
        pages.push(rendered);
    }
    return { pages };
}

module.exports = {
    MAX_ROWS_PER_PAGE,
    MAX_PAGES,
    MAX_ROWS_PER_SECTION,
    buildImageAlertCaption,
    buildSiCepuCardHtml,
    buildSiCepuCardSvg,
    compactHearingFindingsForCard,
    formatPersonCompact,
    getRendererStatus,
    paginateCardPayload,
    renderSiCepuCardPng,
    renderSiCepuCardPages,
    closeRendererBrowser
};
