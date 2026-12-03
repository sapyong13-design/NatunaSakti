const count = text => /^\d+(?:\.\d{3})*$/.test(text) ? Number(text.replaceAll('.', '')) : null;

function sjaReport(log, part) {
    const tables = [];
    let hadError = false;
    for (const line of log.split(/\r?\n/)) {
        const row = line.match(/^\s*(`?[a-zA-Z_][\w]*`?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/);
        if (row) {
            const [, table, source, target, inserted, updated, deleted] = row;
            tables.push({ table: table.replaceAll('`', ''), part, source: +source, target: +target, inserted: +inserted, updated: +updated, deleted: +deleted });
        } else if (/^\s*(?:-\s*)?(?:.+? - )?(?:Could not|(?:Fatal )?Error\b|Warning:.*\baborted|Failed to|You have an error in your SQL syntax|(?:Column|Field|Primary|Unique)\b.*\b(?:mismatch|not equal))/i.test(line)) {
            hadError = true;
        }
    }
    return { tables, hadError };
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
        const result = line.match(/^\s*\[(\w+)\] (?:Non-Periode|\d{4}-\d\d\.\.\d{4}-\d\d): (DITERIMA MIS|MIS MELAPORKAN GAGAL|BELUM TERKONFIRMASI) \(/);
        if (result) events.push({ table: result[1], state: outcomes.get(result[2]) });
        else if (/^\s*\[\w+\] (?:↷ |Dilewati:)/.test(line)) events.push({ table: line.match(/\[(\w+)\]/)[1], state: 'skipped' });
        else if (/^\s*\[\w+\] ✗ Error:/.test(line)) events.push({ table: line.match(/\[(\w+)\]/)[1], state: 'failed' });
    }
    return events;
}

function misReport(log) {
    const resets = new Map();
    const tables = [];
    let summary = false;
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
            comparable: comparison !== 'TOTAL TIDAK SEBANDING', outcome: outcomes.get(outcome), reset: resets.get(table) ?? null
        });
    }
    // A truncated/aborted run can still have changed a table before it printed its final summary.
    for (const [table, reset] of resets) {
        if (!tables.some(row => row.table === table)) tables.push({ table, reset });
    }
    return tables;
}

module.exports = { sjaReport, misReport, misEvents };
