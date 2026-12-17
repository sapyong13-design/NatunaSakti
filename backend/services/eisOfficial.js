const { load } = require('cheerio');
const { currentEisDay, parseEisPeriod } = require('../lib/eisPeriod');

const ORIGIN = 'https://evaluasi.badilum.mahkamahagung.go.id';
const PAGE = '/evaluasi3';
const TAB_IDS = ['kinerja', 'kepatuhan', 'kelengkapan', 'kesesuaian', 'konversi'];
const COURT_NAMES = ['PN Natuna', 'Pengadilan Negeri Natuna'];
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const CSRF = 'csrf_cookie_EvaluasiImplementasiSIPP';
const MODAL_FIELDS = ['pn_id', 'tahun_awal', 'tahun_akhir', 'bulan_awal', 'bulan_akhir'];
const MAX_RESPONSE_BYTES = 1024 * 1024;
const SCORE = /^-?\d+(?:[.,]\d+)?\s*%?$/;
const NO_DATA = /^(?:tidak ada data(?: yang tersedia)?|data (?:tidak tersedia|belum tersedia|belum dipublikasikan)|no data available in table)\.?$/i;

class SourceUnavailable extends Error {}

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function publicSession(fetcher) {
    const cookies = new Map();
    const signal = AbortSignal.timeout(25000);
    return async function request(endpoint, fields) {
        const options = { redirect: 'error', signal };
        if (fields) {
            const token = cookies.get(CSRF);
            requireSource(token, 'Sesi publik EIS resmi tidak tersedia.');
            options.method = 'POST';
            options.headers = {
                origin: ORIGIN, referer: ORIGIN + PAGE, 'x-requested-with': 'XMLHttpRequest',
                cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; ')
            };
            try {
                options.body = new URLSearchParams({ ...fields, token: decodeURIComponent(token) });
            } catch {
                throw new SourceUnavailable('Sesi publik EIS resmi tidak valid.');
            }
        }
        try {
            const response = await fetcher(ORIGIN + endpoint, options);
            if (!response.ok) {
                await response.body?.cancel();
                throw new SourceUnavailable(`Situs EIS resmi merespons HTTP ${response.status}.`);
            }
            for (const header of response.headers.getSetCookie()) {
                const match = /^([^=]+)=([^;]*)/.exec(header);
                if (!match || (match[1] !== CSRF && match[1] !== 'session_id')) continue;
                if (match[2]) cookies.set(match[1], match[2]);
                else cookies.delete(match[1]);
            }
            const decoder = new TextDecoder();
            let body = '', size = 0;
            for await (const chunk of response.body) {
                size += chunk.length;
                requireSource(size <= MAX_RESPONSE_BYTES, 'Respons EIS resmi melebihi batas ukuran.');
                body += decoder.decode(chunk, { stream: true });
            }
            body += decoder.decode();
            return fields ? JSON.parse(body) : body;
        } catch (error) {
            if (error instanceof SourceUnavailable) throw error;
            throw new SourceUnavailable('Respons situs EIS resmi tidak dapat dibaca.', { cause: error });
        }
    };
}

function courtDetails(list, headings) {
    requireSource(list && !list.error && !list.sError && Number(list.draw) === 1 &&
        Array.isArray(list.data) && list.recordsFiltered != null && Number(list.recordsFiltered) === list.data.length);
    const column = headings.indexOf('PENGADILAN');
    requireSource(column !== -1 && headings.indexOf('PENGADILAN', column + 1) === -1);
    const rows = [];
    for (const row of list.data) {
        requireSource(Array.isArray(row) && row.length === headings.length && typeof row[column] === 'string');
        const $ = load(row[column], {}, false);
        const links = $('a').toArray().filter(link => [$(link).text(), $(link).attr('title')].some(value => COURT_NAMES.includes(clean(value))));
        if (COURT_NAMES.includes(clean($.root().text())) || links.length) rows.push(links.map(link => $(link).attr('onclick')));
    }
    if (!rows.length) return null;
    requireSource(rows.length === 1 && rows[0].length === 1, 'Tautan detail PN Natuna tidak dapat dikenali.');
    // Interpret the public page's fixed call as data; never evaluate its JavaScript.
    const handler = /^\s*BukaModal\(\s*'([\w+/=]+)'\s*,\s*'([\w+/=]+)'\s*,\s*'([\w+/=]+)'\s*,\s*'([\w+/=]+)'\s*,\s*'([\w+/=]+)'\s*,\s*'([\w+/=]+)'\s*\)\s*;?\s*$/;
    const match = handler.exec(rows[0][0]);
    requireSource(match, 'Tautan detail PN Natuna tidak dapat dikenali.');
    return Object.fromEntries([...MODAL_FIELDS, 'nilai'].map((name, i) => [name, match[i + 1]]));
}

function parseRows(html) {
    requireSource(typeof html === 'string' && html.trim());
    const $ = load(`<table><tbody>${html}</tbody></table>`, {}, false);
    const body = $.root().children('table').children('tbody');
    requireSource(body.length === 1 && body.children('tr').length > 0);
    // Row and column spans are checked by the existing snapshot validator.
    const span = value => /^\d+$/.test(value ?? '') ? Number(value) : 1;
    const cell = c => ({ text: clean($(c).text()), cols: span($(c).attr('colspan')), rows: span($(c).attr('rowspan')) });
    return body.children('tr').toArray().map(row => $(row).children('td, th').toArray().map((c, column) => {
        const shape = cell(c);
        if (column === 1) {
            const label = $(c).find('b, strong')[0];
            shape.label = clean($(label).text());
            const lines = [''];
            function collect(node) {
                if (node === label || ['script', 'style'].includes(node.name)) return;
                if (node.type === 'text') lines[lines.length - 1] += node.data;
                else if (node.name === 'br') lines.push('');
                else node.children?.forEach(collect);
            }
            collect(c);
            shape.description = lines.map(clean).filter(Boolean);
        }
        if (column === 2) {
            shape.details = $(c).find('table').toArray().map(table =>
                $(table).find('tr').toArray().map(detail => $(detail).children('td, th').toArray().map(cell)));
        }
        return shape;
    }));
}

function requireSource(condition, message = 'Format tabel EIS resmi berubah atau belum lengkap.') {
    if (!condition) throw new SourceUnavailable(message);
}

function normalCells(cells, count) {
    return cells.length === count && cells.every(cell => cell.cols === 1 && cell.rows === 1);
}

function extractIndicator(cells) {
    requireSource(normalCells(cells, 4));
    const [number, indicator, breakdown, points] = cells;
    requireSource(/^\d+\.?$/.test(number.text) && indicator.label && SCORE.test(points.text));
    requireSource(breakdown.details.length === 1);
    const [heading, ...entries] = breakdown.details[0];
    requireSource(heading?.length && normalCells(heading, heading.length) && heading.every(cell => cell.text));
    requireSource(entries.every(entry => normalCells(entry, heading.length)));
    const grouped = indicator.description.every(line => /^[a-z][.)]\s/i.test(line)) && indicator.description.length > 1;
    if (entries.length > 1 || grouped) requireSource(grouped && entries.length === indicator.description.length);
    return {
        label: indicator.label,
        description: indicator.description.join('\n'),
        headers: heading.map(cell => cell.text),
        // Blank counts are not zero: the public site sometimes renders four blank rows for PK.
        details: entries.map((entry, i) => ({
            ...(grouped ? { label: indicator.description[i] } : {}),
            values: entry.map(cell => cell.text)
        })),
        points: points.text
    };
}

function extractConversion(table) {
    const headers = table.heading.slice(2);
    const displayNames = ['Kinerja', 'Kepatuhan', 'Kelengkapan', 'Kesesuaian'];
    requireSource(table.rows.length === displayNames.length + 1);
    const rows = table.rows.slice(0, displayNames.length).map((cells, i) => {
        requireSource(normalCells(cells, 5) && cells[1].text === displayNames[i] &&
            cells.slice(2).every(cell => SCORE.test(cell.text)));
        const values = cells.slice(2).map(cell => cell.text);
        return { label: cells[1].text, description: '', headers, details: [{ values }], points: values[2] };
    });
    const summary = table.rows.at(-1);
    requireSource(summary.length === 2 && summary[0].cols === 4 && summary.every(cell => cell.rows === 1) &&
        summary[1].cols === 1 && SCORE.test(summary[1].text));
    rows.push({
        label: summary[0].text || '% Implementasi SIPP', description: '',
        headers: [headers[2]], details: [{ values: [summary[1].text] }], points: summary[1].text
    });
    return rows;
}

function extractSnapshot(data, year, month) {
    const date = `${MONTHS[month - 1]} ${year}`;
    requireSource(COURT_NAMES.includes(data.title) && data.period === `Periode ${date} s.d ${date}`,
        'Judul pengadilan atau bulan pada detail EIS resmi tidak cocok.');
    const conversionHeading = ['#', 'KATEGORI', 'NILAI MAKSIMAL', 'NILAI SATKER', 'KONVERSI %'];
    const indicatorHeading = ['#', 'UNSUR', 'DETAIL', 'POINT'];
    data.tables.forEach((table, i) => {
        const expected = i === 4 ? conversionHeading : indicatorHeading;
        requireSource(table.heading.length === expected.length && table.heading.every((label, j) => label.toUpperCase() === expected[j]));
    });
    if (data.tables.every(table => table.rows.length === 1 && table.rows[0].length === 1 &&
        table.rows[0][0].cols === table.heading.length && NO_DATA.test(table.rows[0][0].text))) {
        return { status: 'unpublished' };
    }
    const tabs = data.tables.map((table, i) => ({
        id: TAB_IDS[i], rows: i === 4 ? extractConversion(table) : table.rows.map(extractIndicator)
    }));
    // Reject a changed page here as a source failure, not as malformed cache data.
    const labels = tabs.slice(0, 4).flatMap(tab => tab.rows.map(row => row.label));
    requireSource(new Set(labels).size === labels.length);
    const conversionLabels = tabs[4].rows.map(row => row.label);
    requireSource(new Set(conversionLabels).size === conversionLabels.length);
    return { status: 'ready', tabs };
}

async function readOfficialEis(period, fetcher) {
    const { year, month } = parseEisPeriod(period);
    const request = publicSession(fetcher);
    try {
        const $ = load(await request(PAGE));
        // A challenge is not a public data response we can read unattended.
        const siteKeys = $('script:not([src])').toArray().flatMap(script =>
            [...$(script).text().matchAll(/\bvar\s+site_key\s*=\s*([^;]*);/g)].map(match => match[1].trim()));
        requireSource(siteKeys.length === 1 && ["''", '""'].includes(siteKeys[0]), 'Akses otomatis ke halaman publik EIS resmi tidak tersedia.');
        const mm = String(month).padStart(2, '0'), yy = String(year);
        const filters = {
            pengadilan_tinggi: '72', kategori: '-1', kelas: '-1',
            bulan_awal: mm, bulan_akhir: mm, tahun_awal: yy, tahun_akhir: yy
        };
        const choices = Object.fromEntries(Object.keys(filters).map(name => [name,
            $(`select#${name} option`).toArray().map(option => $(option).val())]));
        requireSource(Object.values(choices).every(values => values.length), 'Kontrol filter EIS resmi tidak lengkap.');
        if (!choices.tahun_awal.includes(yy) && !choices.tahun_akhir.includes(yy)) return { status: 'unpublished' };
        requireSource(Object.entries(filters).every(([name, value]) => choices[name].includes(value)),
            'Pilihan filter yang diperlukan tidak tersedia pada halaman EIS resmi.');
        const formToken = $('input#token_2').val();
        requireSource(typeof formToken === 'string' && formToken, 'Sesi publik EIS resmi tidak lengkap.');
        const headings = $('#TabelData > thead > tr').first().children('th').toArray().map(th => clean($(th).text()).toUpperCase());
        const list = await request('/evaluasipn', { ...filters, draw: '1', start: '0', length: '-1', token_2: formToken, recaptcha_token: '' });
        const selection = courtDetails(list, headings);
        if (!selection) return { status: 'unpublished' };
        const modal = await request('/HalamanUtamaBaru/modal', selection);
        const date = `${MONTHS[month - 1]} ${year}`;
        const title = clean(modal?.nama_pengadilan), label = clean(modal?.periode);
        requireSource(Number(modal?.st) === 1 && COURT_NAMES.includes(title) && label === `Periode ${date} s.d ${date}`,
            'Judul pengadilan atau bulan pada detail EIS resmi tidak cocok.');
        const fields = Object.fromEntries(MODAL_FIELDS.map(name => [name, modal[name]]));
        requireSource(Object.values(fields).every(value => typeof value === 'string' && /^[\w+/=]+$/.test(value)));
        const tables = [];
        for (let index = 1; index <= TAB_IDS.length; index++) {
            const heading = $(`#tabel_detil_evaluasi_tab${index}`).parent('table').children('thead').children('tr').first()
                .children('th').toArray().map(th => clean($(th).text()));
            const tab = await request(`/HalamanUtamaBaru/detiltab${index}`, fields);
            requireSource(Number(tab?.st) === 1, 'Tab EIS resmi tidak tersedia.');
            tables.push({ heading, rows: parseRows(tab.tabel) });
        }
        return extractSnapshot({ title, period: label, tables }, year, month);
    } catch (error) {
        if (error instanceof SourceUnavailable) return { status: 'unavailable', error: error.message };
        throw error;
    }
}

function text(value) {
    // The public reader extracts text, never markup. Whitelist fields when persisting so an
    // injected reader or a future scraper cannot accidentally retain raw response/HTML fields.
    if (typeof value !== 'string' || /<\/?[a-z][^>]*>/i.test(value)) throw new TypeError('Nilai EIS harus berupa teks.');
    return value;
}

function validateTabs(tabs) {
    if (!Array.isArray(tabs) || tabs.length !== TAB_IDS.length) throw new TypeError('Snapshot EIS harus memiliki lima tab.');
    return TAB_IDS.map(id => {
        const tab = tabs.find(item => item?.id === id);
        if (!Array.isArray(tab?.rows) || !tab.rows.length) throw new TypeError(`Tab EIS belum lengkap: ${id}`);
        const labels = new Set();
        const rows = tab.rows.map(row => {
            const label = text(row.label);
            if (!label.trim() || labels.has(label) || !Array.isArray(row.headers) || !Array.isArray(row.details) ||
                !SCORE.test(row.points)) throw new TypeError(`Indikator EIS tidak valid: ${id}`);
            labels.add(label);
            return {
                ...(row.id === undefined ? {} : { id: text(row.id) }),
                label, description: text(row.description), headers: row.headers.map(text),
                details: row.details.map(detail => {
                    if (!Array.isArray(detail.values) || detail.values.length !== row.headers.length) {
                        throw new TypeError(`Kolom detail EIS tidak cocok: ${label}`);
                    }
                    return { ...(detail.label === undefined ? {} : { label: text(detail.label) }), values: detail.values.map(text) };
                }),
                points: text(row.points)
            };
        });
        return { id, rows };
    });
}

function createOfficialEis(db, { clock = () => new Date(), fetcher = fetch, reader = period => readOfficialEis(period, fetcher) } = {}) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS eis_official_monthly (
            period TEXT PRIMARY KEY,
            attempt_day TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'empty',
            attempted_at TEXT,
            error TEXT,
            snapshot_json TEXT,
            prev_snapshot_json TEXT
        )
    `);
    const existingCols = db.prepare('PRAGMA table_info(eis_official_monthly)').all().map(c => c.name);
    if (!existingCols.includes('prev_snapshot_json')) {
        db.exec('ALTER TABLE eis_official_monthly ADD COLUMN prev_snapshot_json TEXT');
    }
    const read = db.prepare('SELECT * FROM eis_official_monthly WHERE period = ?');
    const readReady = db.prepare(`
        SELECT period, status, attempted_at, snapshot_json
        FROM eis_official_monthly
        WHERE status = 'ready' AND snapshot_json IS NOT NULL
        ORDER BY period ASC
    `);
    const claim = db.prepare(`
        INSERT INTO eis_official_monthly (period, attempt_day) VALUES (?, ?)
        ON CONFLICT(period) DO UPDATE SET attempt_day = excluded.attempt_day
        WHERE ? OR eis_official_monthly.attempt_day < excluded.attempt_day
    `);
    const finish = db.prepare(`
        UPDATE eis_official_monthly
        SET status = @status, attempted_at = @attemptedAt, error = @error,
            snapshot_json = COALESCE(@snapshot, snapshot_json),
            prev_snapshot_json = COALESCE(@prevSnapshot, prev_snapshot_json)
        WHERE period = @period
    `);
    const inFlight = new Map();

    function get(period) {
        parseEisPeriod(period);
        const row = read.get(period);
        return {
            status: row?.status ?? 'empty',
            snapshot: row?.snapshot_json ? JSON.parse(row.snapshot_json) : null,
            ...(row?.attempted_at ? { attemptedAt: row.attempted_at } : {}),
            ...(row?.error ? { error: row.error } : {})
        };
    }

    async function refresh(period, { force = false } = {}) {
        parseEisPeriod(period);
        if (inFlight.has(period)) return inFlight.get(period);
        const started = new Date(clock());
        const today = currentEisDay(started);
        const attemptedAt = started.toISOString();
        if (!force && period !== today.slice(0, 7)) return get(period);
        if (!claim.run(period, today, Number(force)).changes) return get(period);
        // Claim the day before network I/O, so even a restart during I/O won't repeat the
        // automatic attempt. The prior status/snapshot remains readable until a new result.
        const work = Promise.resolve().then(async () => {
            const result = await reader(period);
            let snapshot = null;
            if (result?.status === 'ready') {
                if ((result.period !== undefined && result.period !== period) ||
                    (result.snapshot && result.snapshot.period !== period)) throw new TypeError('Periode snapshot EIS tidak cocok.');
                const tabs = validateTabs(result.snapshot?.tabs ?? result.tabs);
                snapshot = JSON.stringify({ period, fetchedAt: new Date(clock()).toISOString(), tabs });
            } else if (!['unavailable', 'unpublished'].includes(result?.status)) {
                throw new TypeError('Pembaca EIS mengembalikan status yang tidak dikenal.');
            }
            const error = result.status === 'unavailable' ? text(result.error ?? 'EIS resmi tidak tersedia.') : null;
            let prevSnapshot = null;
            if (snapshot !== null) {
                const prior = read.get(period);
                if (prior?.snapshot_json) {
                    try {
                        const oldTabs = JSON.parse(prior.snapshot_json)?.tabs;
                        const newTabs = JSON.parse(snapshot)?.tabs;
                        if (JSON.stringify(oldTabs) !== JSON.stringify(newTabs)) {
                            prevSnapshot = prior.snapshot_json;
                        }
                    } catch {
                        // Preserve prior prev_snapshot_json if existing snapshot cannot be compared.
                    }
                }
            }
            finish.run({ period, status: result.status, attemptedAt, error, snapshot, prevSnapshot });
            return get(period);
        });
        inFlight.set(period, work);
        try {
            return await work;
        } finally {
            inFlight.delete(period);
        }
    }

    function list() {
        return readReady.all().map(row => ({
            period: row.period,
            status: row.status,
            attemptedAt: row.attempted_at,
            snapshot: JSON.parse(row.snapshot_json)
        }));
    }

    function getPreviousSnapshot(period) {
        parseEisPeriod(period);
        const row = read.get(period);
        if (!row?.prev_snapshot_json) return null;
        try {
            return JSON.parse(row.prev_snapshot_json);
        } catch {
            return null;
        }
    }

    return { get, list, refresh, getPreviousSnapshot };
}

module.exports = { createOfficialEis };
