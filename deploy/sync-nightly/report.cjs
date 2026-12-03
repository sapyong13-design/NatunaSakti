const count = text => /^\d+(?:\.\d{3})*$/.test(text) ? Number(text.replaceAll('.', '')) : null;
const cleanError = text => String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);

function extractErrorTable(line) {
    const match = line.match(/(?:for\s+'?`?([a-zA-Z_][\w]*)`?'?|'([a-zA-Z_][\w]*)'\s+table|\btable\s+'?`?([a-zA-Z_][\w]*)`?'?)/i);
    return match ? (match[1] || match[2] || match[3]) : null;
}

function sjaReport(log, part) {
    const tables = [];
    const errors = [];
    let hadError = false;
    for (const rawLine of log.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const row = line.match(/^(`?[a-zA-Z_][\w]*`?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/);
        if (row) {
            const [, table, source, target, inserted, updated, deleted] = row;
            tables.push({ table: table.replaceAll('`', ''), part, source: +source, target: +target, inserted: +inserted, updated: +updated, deleted: +deleted });
            continue;
        }
        const rowErr = line.match(/^(`?[a-zA-Z_][\w]*`?)\s+(\d+)(?:\s+(\d+))?\s+(Error\s+No\.\s*\d.*)$/i);
        if (rowErr) {
            const table = rowErr[1].replaceAll('`', '');
            const message = cleanError(rowErr[4]);
            hadError = true;
            tables.push({ table, part, source: +rowErr[2], target: rowErr[3] != null ? +rowErr[3] : null, inserted: null, updated: null, deleted: null, error: message });
            errors.push({ table, part, message });
            continue;
        }
        if (/^(?:-\s*)?(?:.+?\s-\s)?(?:Could not|HTTP Error\b|ERROR:\s*\d|(?:Fatal )?Error\b|Warning:.*\baborted|Failed to|You have an error in your SQL syntax|(?:Column|Field|Primary|Unique|Definition)\b.*\b(?:mismatch|not equal))/i.test(line)) {
            hadError = true;
            const message = cleanError(line.replace(/^-\s*/, ''));
            if (message && message !== 'ERROR: 0,') {
                errors.push({ table: extractErrorTable(line), part, message });
            }
        }
    }
    return { tables, errors, hadError };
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
            events.push({ table: line.match(/\[(\w+)\]/)[1], state: 'skipped' });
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

module.exports = { sjaReport, misReport, misEvents };
