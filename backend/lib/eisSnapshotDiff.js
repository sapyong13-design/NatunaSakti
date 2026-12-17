const round2 = value => Math.round((value + Number.EPSILON) * 100) / 100;

function parseNum(value) {
    if (value == null || value === '' || value === '—' || value === '-') return null;
    const raw = String(value).trim();
    if (/^\d{1,3}(?:\.\d{3})+$/.test(raw)) return Number(raw.replaceAll('.', ''));
    const num = Number(raw.replace(',', '.').replace(/%$/, ''));
    return Number.isFinite(num) ? num : null;
}

function summarizeRowMetrics(row) {
    let jumlah = 0;
    let sesuai = 0;
    let tidak = 0;
    let hasCounts = false;
    const headers = (row?.headers || []).map(h => String(h || '').trim().toLowerCase());
    const idxJ = headers.indexOf('jumlah');
    const idxS = headers.indexOf('sesuai');
    const idxT = headers.indexOf('tidak');
    for (const detail of row?.details || []) {
        const vals = detail?.values || [];
        if (idxJ >= 0) {
            const v = parseNum(vals[idxJ]);
            if (v !== null) { jumlah += v; hasCounts = true; }
        }
        if (idxS >= 0) {
            const v = parseNum(vals[idxS]);
            if (v !== null) { sesuai += v; hasCounts = true; }
        }
        if (idxT >= 0) {
            const v = parseNum(vals[idxT]);
            if (v !== null) { tidak += v; hasCounts = true; }
        }
    }
    return {
        points: parseNum(row?.points),
        jumlah: hasCounts && idxJ >= 0 ? jumlah : null,
        sesuai: hasCounts && idxS >= 0 ? sesuai : null,
        tidak: hasCounts && idxT >= 0 ? tidak : null
    };
}

/**
 * Compares two cached EIS monthly snapshots (same period) to highlight daily
 * score movement and which indicators improved or regressed.
 */
function diffEisSnapshots(prevSnapshot, currSnapshot) {
    if (!prevSnapshot || !currSnapshot) return null;
    if (prevSnapshot.period !== currSnapshot.period) return null;

    const totalBefore = parseNum(prevSnapshot.tabs?.find(t => t.id === 'konversi')?.rows?.at(-1)?.points);
    const totalAfter = parseNum(currSnapshot.tabs?.find(t => t.id === 'konversi')?.rows?.at(-1)?.points);
    const totalDeltaPp = totalBefore !== null && totalAfter !== null
        ? round2(totalAfter - totalBefore)
        : null;

    const changes = [];
    for (const tabId of ['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian']) {
        const prevRows = new Map((prevSnapshot.tabs?.find(t => t.id === tabId)?.rows || []).map(r => [r.label, r]));
        const currRows = currSnapshot.tabs?.find(t => t.id === tabId)?.rows || [];
        for (const currRow of currRows) {
            const prevRow = prevRows.get(currRow.label);
            if (!prevRow) continue;
            const prevM = summarizeRowMetrics(prevRow);
            const currM = summarizeRowMetrics(currRow);
            const ptsChanged = prevM.points !== currM.points;
            const tidakChanged = prevM.tidak !== currM.tidak;
            const jumlahChanged = prevM.jumlah !== currM.jumlah;
            if (!ptsChanged && !tidakChanged && !jumlahChanged) continue;

            let direction = 'changed';
            if (tidakChanged && prevM.tidak !== null && currM.tidak !== null) {
                direction = currM.tidak < prevM.tidak ? 'improved' : 'regressed';
            } else if (ptsChanged && prevM.points !== null && currM.points !== null) {
                direction = currM.points > prevM.points ? 'improved' : 'regressed';
            }
            changes.push({
                tabId,
                label: currRow.label,
                pointsBefore: prevM.points,
                pointsAfter: currM.points,
                tidakBefore: prevM.tidak,
                tidakAfter: currM.tidak,
                jumlahBefore: prevM.jumlah,
                jumlahAfter: currM.jumlah,
                direction
            });
        }
    }

    if ((totalDeltaPp === null || totalDeltaPp === 0) && changes.length === 0) return null;
    return {
        previousFetchedAt: prevSnapshot.fetchedAt || null,
        currentFetchedAt: currSnapshot.fetchedAt || null,
        totalBefore,
        totalAfter,
        totalDeltaPp,
        changes
    };
}

module.exports = { diffEisSnapshots };
