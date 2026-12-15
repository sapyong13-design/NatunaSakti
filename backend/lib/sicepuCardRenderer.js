/**
 * Renders crisp, high-DPI PNG summary cards (auto-paginated for readability)
 * and concise opening WhatsApp captions with PP @mentions for Si Cepu alerts
 * & bot command replies. Uses local Puppeteer/Chromium with pure self-contained HTML.
 */

const { formatShortIndoDate } = require('./sicepuRules');

const MAX_ROWS_PER_PAGE = 7;
const MAX_PAGES = 5;
const MAX_ROWS_PER_SECTION = 28;
const IDLE_CLOSE_MS = 60000;

let sharedBrowser = null;
let browserLaunchPromise = null;
let idleCloseTimer = null;

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatPersonCompact(name) {
    return String(name || '')
        .replace(/\s+/g, ' ')
        .trim();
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

    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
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
            const findingsHtml = (row.findings || []).map(renderFindingBadge).join('');
            return `
            <tr class="${rail}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    <div class="sc-meta-mt">${sevBadge}</div>
                </td>
                <td class="col-main"><div class="sc-findings-list">${findingsHtml}</div></td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');

    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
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

    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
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
            const daysText = overdue
                ? `Lewat Inzage (${Number(row.workdaysElapsed || 0)}/7hk)`
                : `Hari ke-${Number(row.workdaysElapsed || 0)}/7 hk`;
            const tasksHtml = (row.tasks || []).map(t => `<div class="sc-task-item">• ${escapeHtml(t)}</div>`).join('');
            return `
            <tr class="${rail}">
                <td class="col-case">
                    <div class="sc-case-no">${escapeHtml(row.nomor_perkara)}</div>
                    ${row.permohonanBanding ? `<div class="sc-meta">Banding ${escapeHtml(row.permohonanBanding)}</div>` : ''}
                </td>
                <td class="col-bht">
                    <span class="sc-rule-pill ${badgeCls}">${escapeHtml(daysText)}</span>
                    <div class="sc-meta">Batas 7 hari kerja</div>
                </td>
                <td class="col-tasks">${tasksHtml}</td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');

    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Pengingat Inzage Banding (7 Hari Kerja)')}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 22%">Perkara &amp; Tgl Banding</th>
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

    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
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
    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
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
    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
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

function renderAppealsSection(section) {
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
                    ${row.eventDate ? `<div class="sc-meta">Tgl ${escapeHtml(row.eventDate)}</div>` : ''}
                </td>
                <td class="col-bht">
                    <span class="sc-rule-pill ${isCrit ? 'is-danger' : 'is-warn'}">${escapeHtml(row.dueLabel || 'Tenggat')}</span>
                    <div class="sc-meta">${escapeHtml(row.typeLabel || 'Upaya Hukum')}</div>
                </td>
                <td class="col-tasks"><div class="sc-finding-text">${escapeHtml(row.detail || '')}</div></td>
                <td class="col-staff">${renderStaffColumnHtml(row.staff)}</td>
            </tr>`;
        })
        .join('');
    const countLabel = section.totalCount != null ? section.totalCount : rows.length;
    return `
    <section class="sc-sec">
        <div class="sc-sec-head">
            <h3>${escapeHtml(section.title || 'Upaya Hukum & Delegasi')}</h3>
            <span class="sc-sec-count">${countLabel} perkara</span>
        </div>
        <table class="sc-tbl">
            <thead>
                <tr>
                    <th style="width: 22%">Perkara</th>
                    <th style="width: 24%">Jenis &amp; Tenggat</th>
                    <th style="width: 32%">Kewajiban SIPP</th>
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
        .map(
            up =>
                `<span class="sc-up-pill"><strong>${escapeHtml(up.nomor_perkara)}</strong> · ${up.minutasi ? 'Minutasi ✓' : 'Belum minutasi'} · BHT ${escapeHtml(up.dueDate || '')} (${Number(up.daysUntilBht || 0)}h lagi)</span>`
        )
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

function paginateCardPayload(cardPayload = {}, { maxRowsPerPage = MAX_ROWS_PER_PAGE, maxPages = MAX_PAGES } = {}) {
    const sections = Array.isArray(cardPayload.sections) ? cardPayload.sections : [];
    const trailingKinds = new Set(['bht_upcoming', 'weekly_recap', 'case_detail']);
    const tableSections = sections.filter(s => s && !trailingKinds.has(s.kind) && Array.isArray(s.rows) && s.rows.length > 0);
    const trailingSections = sections.filter(s => s && trailingKinds.has(s.kind) && Array.isArray(s.rows) && s.rows.length > 0);

    if (tableSections.length === 0) {
        return [{ ...cardPayload, pageNumber: 1, totalPages: 1 }];
    }

    const pages = [];
    let currentSections = [];
    let currentRowCount = 0;

    const flushPage = () => {
        if (currentSections.length > 0) {
            pages.push(currentSections);
            currentSections = [];
            currentRowCount = 0;
        }
    };

    for (const sec of tableSections) {
        const totalInSection = sec.rows.length;
        let offset = 0;
        while (offset < totalInSection) {
            if (currentRowCount >= maxRowsPerPage) {
                flushPage();
            }
            const remainingCapacity = maxRowsPerPage - currentRowCount;
            const take = Math.min(remainingCapacity, totalInSection - offset);
            const slice = sec.rows.slice(offset, offset + take);
            currentSections.push({
                ...sec,
                rows: slice,
                totalCount: totalInSection,
                overflowCount: 0
            });
            currentRowCount += slice.length;
            offset += take;
            if (currentRowCount >= maxRowsPerPage && offset < totalInSection) {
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
            if (sec.kind === 'minutasi') return renderMinutasiSection(sec);
            if (sec.kind === 'appeals') return renderAppealsSection(sec);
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
    const bodyContent = `${progressHtml}${bodyCore}${snoozeFooterHtml}`;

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

function scheduleIdleClose() {
    if (idleCloseTimer) clearTimeout(idleCloseTimer);
    idleCloseTimer = setTimeout(() => {
        closeRendererBrowser().catch(() => {});
    }, IDLE_CLOSE_MS);
    if (typeof idleCloseTimer.unref === 'function') {
        idleCloseTimer.unref();
    }
}

async function getRendererBrowser() {
    if (sharedBrowser && sharedBrowser.connected) {
        scheduleIdleClose();
        return sharedBrowser;
    }
    if (browserLaunchPromise) return browserLaunchPromise;

    const puppeteer = require('puppeteer');
    browserLaunchPromise = puppeteer
        .launch({
            headless: 'new',
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
        })
        .then(browser => {
            sharedBrowser = browser;
            browser.on('disconnected', () => {
                if (sharedBrowser === browser) sharedBrowser = null;
            });
            scheduleIdleClose();
            return browser;
        })
        .finally(() => {
            browserLaunchPromise = null;
        });
    return browserLaunchPromise;
}

async function closeRendererBrowser() {
    if (idleCloseTimer) {
        clearTimeout(idleCloseTimer);
        idleCloseTimer = null;
    }
    const browser = sharedBrowser;
    sharedBrowser = null;
    if (browser) {
        await browser.close().catch(() => {});
    }
}

async function renderHtmlPageToPng(page, payload, { width = 860, deviceScaleFactor = 2 } = {}) {
    const html = buildSiCepuCardHtml(payload);
    await page.setViewport({ width, height: 600, deviceScaleFactor });
    await page.setContent(html, { waitUntil: 'load' });
    const root = await page.$('#sc-card-root');
    if (!root) {
        throw new Error('Elemen kartu pratinjau tidak ditemukan.');
    }
    const box = await root.boundingBox();
    const buffer = Buffer.from(await root.screenshot({ type: 'png' }));
    return {
        buffer,
        width: Math.round(box?.width || width),
        height: Math.round(box?.height || 0),
        pageNumber: Number(payload.pageNumber || 1),
        totalPages: Number(payload.totalPages || 1),
        html
    };
}

async function renderSiCepuCardPng(cardPayload, { width = 860, deviceScaleFactor = 2 } = {}) {
    const browser = await getRendererBrowser();
    const page = await browser.newPage();
    try {
        const res = await renderHtmlPageToPng(page, cardPayload, { width, deviceScaleFactor });
        scheduleIdleClose();
        return res;
    } finally {
        await page.close().catch(() => {});
    }
}

async function renderSiCepuCardPages(
    cardPayload,
    { width = 860, deviceScaleFactor = 2, maxRowsPerPage = MAX_ROWS_PER_PAGE, maxPages = MAX_PAGES } = {}
) {
    const pagePayloads = paginateCardPayload(cardPayload, { maxRowsPerPage, maxPages });
    const browser = await getRendererBrowser();
    const page = await browser.newPage();
    try {
        const pages = [];
        for (const payload of pagePayloads) {
            const rendered = await renderHtmlPageToPng(page, payload, { width, deviceScaleFactor });
            pages.push(rendered);
        }
        scheduleIdleClose();
        return { pages };
    } finally {
        await page.close().catch(() => {});
    }
}

module.exports = {
    MAX_ROWS_PER_PAGE,
    MAX_PAGES,
    MAX_ROWS_PER_SECTION,
    buildImageAlertCaption,
    buildSiCepuCardHtml,
    paginateCardPayload,
    renderSiCepuCardPng,
    renderSiCepuCardPages,
    closeRendererBrowser
};
