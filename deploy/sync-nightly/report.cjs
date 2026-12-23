const count = text => /^\d+(?:\.\d{3})*$/.test(text) ? Number(text.replaceAll('.', '')) : null;
const cleanError = text => String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

function extractErrorTable(line) {
    const inTable = line.match(/(?:\bin|\bfor)\s+['"`]*([a-zA-Z_][\w]*)['"`]*\s+table\b/i);
    if (inTable) return inTable[1];
    const info = line.match(/\binformation\s+for\s+['"`]*([a-zA-Z_][\w]*)['"`]*/i);
    if (info) return info[1];
    return line.match(/\btable\s+['"`](?:[\w]+\.)?([a-zA-Z_][\w]*)['"`]/i)?.[1] ?? null;
}

const sjaErrorRe = /^(?:-\s*)?(?:.+?\s-\s)?(?:Could not|HTTP Error\b|ERROR:\s*\d|(?:Fatal )?Error\b|Error\s+(?:in\s+tunneling|fetching)\b|Warning:.*\baborted|Failed to|Sending Failed!?|You have an error in your SQL syntax|(?:Column|Field|Definition|Primary\s+KEY|Unique\s+KEY)\b.*\b(?:mismatch|not equal|doesn't match)|Can't connect to MySQL|The server,\s*while acting as a gateway|MySQL server has gone away|Lost connection to MySQL|Data truncated\b|Data too long\b|Incorrect\s+\w+\s+value\b|Unknown column\b|Column\s+'[^']+'\s+cannot be null|Duplicate entry\b|Table\s+'[^']+'\s+doesn't exist|Row size too large|Specified key was too long|Cannot add or update a child row|Lock wait timeout|Deadlock found)/i;

function sjaReport(log, part, progress = {}) {
    const tables = [];
    const errors = [];
    let hadError = false;
    let updated = false;
    let lastRowError = progress.lastRowError;
    for (const rawLine of log.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const row = line.match(/^(`?[a-zA-Z_][\w]*`?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/);
        if (row) {
            lastRowError = null;
            const [, table, source, target, inserted, updated, deleted] = row;
            tables.push({ table: table.replaceAll('`', ''), part, source: +source, target: +target, inserted: +inserted, updated: +updated, deleted: +deleted });
            continue;
        }
        const rowErr = line.match(/^(`?[a-zA-Z_][\w]*`?)(?:\s+(\d+))?(?:\s+(\d+))?\s+(Error\s+No\.\s*\d.*)$/i);
        if (rowErr && !/^(?:Fatal|HTTP)$/i.test(rowErr[1])) {
            const table = rowErr[1].replaceAll('`', '');
            const message = cleanError(rowErr[4]);
            hadError = true;
            const entry = { table, part, source: rowErr[2] != null ? +rowErr[2] : null, target: rowErr[3] != null ? +rowErr[3] : null, inserted: null, updated: null, deleted: null, error: message };
            const errObj = { table, part, message };
            tables.push(entry);
            errors.push(errObj);
            lastRowError = { entry, errObj };
            continue;
        }
        if (sjaErrorRe.test(line)) {
            hadError = true;
            const message = cleanError(line.replace(/^-\s*/, ''));
            if (!message || /^ERROR:\s*0,?$/i.test(message)) continue;
            const table = extractErrorTable(line);
            if (!table && lastRowError) {
                const detail = message.replace(/\s*You may send the HTTP response.*$/i, '').trim();
                if (detail) {
                    lastRowError.entry.error = cleanError(`${lastRowError.entry.error} — ${detail}`);
                    lastRowError.errObj.message = lastRowError.entry.error;
                    updated = true;
                    lastRowError = null;
                    continue;
                }
            }
            lastRowError = null;
            // Deduplicate standalone split gateway noise lines already captured on the same part.
            if (!table && /^(?:Error\s+No\.\s*0\b.*|The server,\s*while acting as a gateway.*)$/i.test(message)) {
                const isGatewayLine = /acting as a gateway/i.test(message);
                const isBareErr0 = /^Error\s+No\.\s*0\s*$/i.test(message);
                const alreadyLogged = errors.some(item =>
                    item.part === part && (
                        item.message === message ||
                        (isGatewayLine && /acting as a gateway/i.test(item.message)) ||
                        (isBareErr0 && /^Error\s+No\.\s*0\b/i.test(item.message))
                    )
                );
                if (alreadyLogged) continue;
            }
            errors.push({ table, part, message });
            if (table) {
                const existing = tables.find(item => item.table === table && item.part === part);
                if (existing) existing.error = existing.error ? cleanError(`${existing.error} — ${message}`) : message;
                else tables.push({ table, part, source: null, target: null, inserted: null, updated: null, deleted: null, error: message });
            }
        } else {
            lastRowError = null;
        }
    }
    progress.lastRowError = lastRowError;
    return { tables, errors, hadError, updated };
}

const outcomes = new Map([
    ['DITERIMA MIS', 'accepted'], ['MIS MELAPORKAN GAGAL', 'rejected'],
    ['BELUM TERKONFIRMASI', 'uncertain'], ['DILEWATI', 'skipped'], ['PROSES GAGAL', 'failed']
]);

function misEvents(log) {
    const events = [];
    for (const line of log.split(/\r?\n/)) {
        const start = line.match(/^\[\d+\/\d+\]\s+(\w+)\s+\(Lokal: ([\d.]+) \| Badilum: ([\d.]+) \| Selisih:/);
        if (start) {
            events.push({ table: start[1], state: 'running', local: count(start[2]), before: count(start[3]) });
            continue;
        }
        const result = line.match(/^\s*\[(\w+)\] (?:Non-Periode|\d{4}-\d\d\.\.\d{4}-\d\d): (DITERIMA MIS|MIS MELAPORKAN GAGAL|BELUM TERKONFIRMASI) \([^)]*\)(?:\s+—\s+(.+))?/);
        if (result) {
            events.push({ table: result[1], state: outcomes.get(result[2]), ...(result[3] ? { detail: cleanError(result[3]) } : {}) });
        } else if (/^\s*\[\w+\] (?:↷ |Dilewati:)/.test(line)) {
            const m = line.match(/^\s*\[(\w+)\]\s+(?:↷\s*)?Dilewati:\s*(.+)/);
            events.push({
                table: m ? m[1] : line.match(/\[(\w+)\]/)[1],
                state: 'skipped',
                ...(m?.[2] ? { detail: cleanError(m[2]) } : {})
            });
        } else if (/^\s*\[\w+\] ✗ Error:\s*(.+)/.test(line)) {
            const m = line.match(/^\s*\[(\w+)\] ✗ Error:\s*(.+)/);
            events.push({ table: m[1], state: 'failed', detail: cleanError(m[2]) });
        }
    }
    return events;
}

function misReport(log) {
    const resets = new Map();
    const details = new Map();
    const tables = [];
    let summary = false;
    for (const event of misEvents(log)) {
        if (event.detail) details.set(event.table, event.detail);
    }
    for (const line of log.split(/\r?\n/)) {
        const reset = line.match(/^\s*\[([\w]+)\] Reset: (.+?) \(/);
        if (reset) resets.set(reset[1], outcomes.get(reset[2]));
        if (line.includes('RINGKASAN HASIL AKHIR')) summary = true;
        if (!summary) continue;
        const row = line.match(/^\s*(\w+)\s+([\d.]+|-)\s+([\d.]+|-)\s+([\d.]+|-)\s+(.+?) \/ (?:RESET: )?(.+?)(?: — .*)?\s*$/);
        if (!row) continue;
        const [, table, local, before, after, comparison, outcome] = row;
        if (!outcomes.has(outcome)) continue;
        tables.push({
            table, local: count(local), before: count(before), after: count(after),
            comparable: comparison !== 'TOTAL TIDAK SEBANDING', outcome: outcomes.get(outcome), reset: resets.get(table) ?? null,
            ...(details.has(table) ? { detail: details.get(table) } : {})
        });
    }
    // A truncated/aborted run can still have changed a table before it printed its final summary.
    for (const [table, reset] of resets) {
        if (!tables.some(row => row.table === table)) {
            tables.push({ table, reset, ...(details.has(table) ? { detail: details.get(table) } : {}) });
        }
    }
    return tables;
}

function extractMisErrors(log, { includeSkipped = false, ignoreNoResetSkip = false } = {}) {
    const errors = [];
    const seen = new Set();
    const pushErr = (table, message) => {
        const msg = cleanError(message);
        if (!msg) return;
        const key = `${table || ''}:${msg}`;
        if (seen.has(key) || errors.length >= 50) return;
        seen.add(key);
        errors.push({ table: table || null, message: msg });
    };

    for (const rawLine of String(log || '').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const mSubmit = line.match(/^\[(\w+)\]\s+(?:Reset|Non-Periode|\d{4}-\d\d\.\.\d{4}-\d\d):\s+(MIS MELAPORKAN GAGAL|BELUM TERKONFIRMASI)(?:\s+\([^)]*\))?(?:\s+—\s+(.+))?/);
        if (mSubmit) {
            pushErr(mSubmit[1], `${mSubmit[2]}${mSubmit[3] ? `: ${mSubmit[3]}` : ''}`);
            continue;
        }
        const mErr = line.match(/^\[(\w+)\]\s+✗\s*Error:\s*(.+)/);
        if (mErr) {
            pushErr(mErr[1], mErr[2]);
            continue;
        }
        const mSkip = includeSkipped && line.match(/^\[(\w+)\]\s+(?:↷\s*)?Dilewati:\s*(.+)/);
        if (mSkip) {
            if (ignoreNoResetSkip && /reset dinonaktifkan/i.test(mSkip[2])) continue;
            pushErr(mSkip[1], `Dilewati: ${mSkip[2]}`);
            continue;
        }
        if (/\[FATAL\]|^Error:|HTTP \d{3}/i.test(line)) {
            pushErr(null, line.replace(/^\[FATAL\]\s*/i, ''));
        }
    }
    return errors;
}

const TRANSIENT_SJA_NET_RE = /Can't connect to MySQL|HTTP Error\s*(?:\.|502|503|504)|Error\s+No\.\s*(?:0|10)\b|Could not connect to the tunneling URL|Error in tunneling|Lost connection to MySQL|MySQL server has gone away|The server,\s*while acting as a gateway/i;
const FATAL_SJA_SCHEMA_RE = /(?:Column|Field|Definition|Primary\s+KEY|Unique\s+KEY)\b.*\b(?:mismatch|not equal|doesn't match)|You have an error in your SQL syntax|Data truncated\b|Data too long\b|Unknown column\b|cannot be null|Duplicate entry\b|doesn't exist/i;

function isTransientSjaMessage(msg) {
    const text = String(msg || '');
    return TRANSIENT_SJA_NET_RE.test(text) && !FATAL_SJA_SCHEMA_RE.test(text);
}

function isTransientSjaNetworkError(errors = []) {
    if (!Array.isArray(errors) || errors.length === 0) return false;
    return errors.every(err => isTransientSjaMessage(err?.message));
}

function hasTransientSjaNetworkError(errors = []) {
    if (!Array.isArray(errors) || errors.length === 0) return false;
    return errors.some(err => isTransientSjaMessage(err?.message));
}

module.exports = {
    sjaReport,
    misReport,
    misEvents,
    extractMisErrors,
    isTransientSjaMessage,
    isTransientSjaNetworkError,
    hasTransientSjaNetworkError
};
