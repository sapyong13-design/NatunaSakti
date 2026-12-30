const DEFAULT_MIS_URL = (process.env.MIS_BASE_URL || 'http://192.168.1.2/mis').replace(/\/+$/, '');
const KNOWN_BUG_TABLES = new Set(['perkara_putusan_pemberitahuan_putusan']);

const normalize = (value) => String(value ?? '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ').replace(/\s*\/\s*/g, '/');

const INDICATOR_MIS_TABLES = new Map([
    ['pendaftaran perkara', ['perkara', 'perkara_pihak1', 'perkara_pihak2']],
    ['publikasi pihak', ['perkara', 'perkara_pihak1', 'perkara_pihak2']],
    ['kesesuaian kode satker nomor perkara', ['perkara']],
    ['pencatatan barang bukti', ['perkara_barang_bukti']],
    ['penetapan hakim', ['perkara_hakim_pn']],
    ['penginputan penetapan majelis/hakim', ['perkara_hakim_pn']],
    ['penetapan panitera pengganti', ['perkara_panitera_pn']],
    ['penginputan penunjukan panitera pengganti', ['perkara_panitera_pn']],
    ['penetapan jurusita/jurusita pengganti', ['perkara_jurusita']],
    ['penginputan penetapan jurusita/jurusita pengganti', ['perkara_jurusita']],
    ['penetapan hari sidang pertama', ['perkara_penetapan_hari_sidang']],
    ['penginputan penetapan hari sidang', ['perkara_penetapan_hari_sidang']],
    ['penginputan tuntutan', ['perkara_penuntutan']],
    ['e-document tuntutan', ['perkara_penuntutan']],
    ['penginputan putusan akhir', ['perkara_putusan', 'perkara_putusan_terdakwa']],
    ['e-document putusan akhir/penetapan', ['perkara_putusan', 'dirput_dokumen']],
    ['unggah putusan akhir', ['perkara_putusan', 'dirput_dokumen']],
    ['pelaksanaan bht', ['perkara_putusan']],
    ['tanggal putusan dan tanggal sidang terakhir', ['perkara_putusan', 'perkara_jadwal_sidang']],
    ['penginputan minutasi', ['perkara_proses', 'perkara_putusan']],
    ['pelaksanaan minutasi', ['perkara_proses', 'perkara_putusan']],
    ['penginputan permohonan banding', ['perkara_banding']],
    ['pengiriman berkas banding', ['perkara_banding', 'perkara_banding_detil']],
    ['penginputan permohonan kasasi', ['perkara_kasasi']],
    ['pengiriman berkas kasasi', ['perkara_kasasi', 'perkara_kasasi_detil']],
    ['penginputan permohonan peninjauan kembali', ['perkara_pk']],
    ['pengiriman berkas peninjauan kembali', ['perkara_pk', 'perkara_pk_detil']],
    ['pemberitahuan putusan/penentapan', ['perkara_putusan_pemberitahuan_putusan']],
    ['jangka waktu pelaksanaan delegasi masuk', ['delegasi_masuk', 'delegasi_proses_masuk']],
    ['penginputan data pelaksanaan delegasi', ['delegasi_masuk', 'delegasi_proses_masuk', 'delegasi_masuk_riwayat']],
    ['kepatuhan penundaan jadwal sidang', ['perkara_jadwal_sidang']],
    ['dokumen elektronik berita acara sidang', ['perkara_jadwal_sidang']],
    ['agenda sidang terakhir', ['perkara_jadwal_sidang']],
    ['penginputan penetapan perpanjangan penahanan', ['penahanan_terdakwa']],
    ['penahanan', ['penahanan_terdakwa']],
    ['tanda tangan elektronik salinan putusan perkara perdata', ['dirput_dokumen', 'perkara_putusan']],
    ['tanda tangan elektronik salinan putusan perkara pidana', ['dirput_dokumen', 'perkara_putusan']],
    ['dokumen elektronik putusan anonimisasi', ['dirput_dokumen', 'perkara_putusan']],
    ['pencatatan saksi', ['perkara_pihak5', 'perkara_keterangan_saksi', 'perkara_jadwal_sidang']],
    ['pelaksanaan mediasi', ['perkara_mediasi', 'perkara_jadwal_mediasi']],
    ['data lapor mediasi', ['perkara_mediasi', 'perkara_jadwal_mediasi']],
    ['data diversi', ['perkara_diversi', 'diversi_register']],
    ['dokumen elektronik relaas panggilan sidang pertama', ['perkara_pelaksanaan_relaas']],
    ['dokumen elektronik rencana persidangan (court callendar)', ['perkara_court_calendar', 'perkara_edoc_calendar']],
    ['dokumen elektronik rencana persidangan (court calendar)', ['perkara_court_calendar', 'perkara_edoc_calendar']],
    ['sisa biaya perkara tk pertama', ['perkara_biaya']],
    ['sisa biaya perkara tingkat pertama', ['perkara_biaya']],
    ['pengarsipan perkara', ['arsip', 'arsip_pinjam']],
    ['rilis versi sipp', ['sys_config']],
    ['verifikasi dokumen elektronik elitigasi', ['perkara_efiling', 'perkara_efiling_id']]
]);

function stripHtml(html) {
    return String(html || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function parseIntFormatted(html) {
    const digits = stripHtml(html).replace(/[^\d]/g, '');
    return digits ? Number.parseInt(digits, 10) : 0;
}

function parseMisTableRows(payload) {
    if (!payload || !Array.isArray(payload.data)) {
        throw new Error('Respons Sinkronisasi/data MIS tidak valid.');
    }

    const tables = payload.data.map((row) => {
        const tabel = stripHtml(row[1]);
        const lokal = parseIntFormatted(row[2]);
        const badilum = parseIntFormatted(row[3]);
        const diff = lokal - badilum;
        const knownBug = KNOWN_BUG_TABLES.has(tabel);
        let state = 'ok';
        if (knownBug && diff !== 0) state = 'known_bug';
        else if (diff > 0) state = 'behind';
        else if (diff < 0) state = 'excess';

        return {
            no: parseIntFormatted(row[0]),
            tabel,
            lokal,
            badilum,
            diff,
            state,
            knownBug,
            mulai: stripHtml(row[4]),
            selesai: stripHtml(row[5])
        };
    });

    const summary = {
        total: tables.length,
        ok: tables.filter((t) => t.state === 'ok').length,
        behind: tables.filter((t) => t.state === 'behind').length,
        excess: tables.filter((t) => t.state === 'excess').length,
        knownBug: tables.filter((t) => t.state === 'known_bug').length
    };

    const indicatorMap = Object.fromEntries(
        Array.from(INDICATOR_MIS_TABLES.entries())
    );

    return {
        status: 'ready',
        checkedAt: new Date().toISOString(),
        remoteStatus: String(payload.remote_status || 'unknown'),
        summary,
        tables,
        indicatorMap
    };
}

const SESSION_TTL_MS = 15 * 60 * 1000;
const STATUS_TTL_MS = 20 * 1000;
const misSessionCache = new Map();
const misSessionInFlight = new Map();
const misStatusCache = new Map();
const misStatusInFlight = new Map();

function extractSetCookies(headers, targetMap = new Map()) {
    const list = typeof headers?.getSetCookie === 'function'
        ? headers.getSetCookie()
        : (headers?.get?.('set-cookie') ? [headers.get('set-cookie')] : []);
    for (const raw of list) {
        const pair = String(raw || '').split(';', 1)[0].trim();
        const eq = pair.indexOf('=');
        if (eq <= 0) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (!name) continue;
        if (value) targetMap.set(name, value);
        else targetMap.delete(name);
    }
    return targetMap;
}

function serializeCookies(cookieMap) {
    if (!cookieMap || cookieMap.size === 0) return '';
    return Array.from(cookieMap.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

function extractSinkToken(html) {
    const match = String(html || '').match(/['"]X-Sink-Token['"]\s*:\s*['"]([A-Za-z0-9_-]{8,128})['"]/i);
    return match ? match[1] : null;
}

function extractActiveMisYear(html) {
    const text = String(html || '');
    const activeOpt = text.match(/class=["'][^"']*year-option[^"']*active[^"']*["'][^>]*data-year=["'](\d{4})["']/i)
        || text.match(/data-year=["'](\d{4})["'][^>]*class=["'][^"']*year-option[^"']*active[^"']*["']/i)
        || text.match(/id=["']yearDisplay["'][^>]*>\s*(\d{4})\s*</i);
    return activeOpt ? Number(activeOpt[1]) : null;
}

function isSessionExpiredPayload(rawText, parsed = null) {
    const trimmed = String(rawText || '').trim();
    if (/^(?:<!doctype|<html\b)/i.test(trimmed)) return true;
    if (parsed && typeof parsed === 'object' && (parsed.st === 0 || parsed.st === '0')) {
        if (/sesi halaman berakhir|muat ulang halaman sinkronisasi|silakan login|belum login/i.test(String(parsed.msg || ''))) {
            return true;
        }
    }
    if (/sesi halaman berakhir|muat ulang halaman sinkronisasi/i.test(trimmed)) return true;
    return false;
}

function clearMisSessionCache(baseUrl = null) {
    if (baseUrl) {
        const key = String(baseUrl).replace(/\/+$/, '');
        misSessionCache.delete(key);
        misSessionInFlight.delete(key);
        misStatusCache.delete(key);
        misStatusInFlight.delete(key);
    } else {
        misSessionCache.clear();
        misSessionInFlight.clear();
        misStatusCache.clear();
        misStatusInFlight.clear();
    }
}

async function ensureMisSession(baseUrl, timeoutMs, { forceRefresh = false } = {}) {
    const key = String(baseUrl).replace(/\/+$/, '');
    const cached = misSessionCache.get(key);
    if (!forceRefresh && cached && (Date.now() - cached.fetchedAt) < SESSION_TTL_MS) {
        return cached;
    }
    const existingGen = cached?.generation || 0;
    const inflight = misSessionInFlight.get(key);
    if (inflight) {
        const result = await inflight;
        if (!forceRefresh || result.generation > existingGen) return result;
    }
    const run = async () => {
        const cookieMap = new Map(cached?.cookies || []);
        const headers = { Accept: 'text/html' };
        const existingCookie = serializeCookies(cookieMap);
        if (existingCookie) headers.Cookie = existingCookie;
        const res = await fetch(`${key}/sinkronisasi`, {
            method: 'GET',
            redirect: 'follow',
            headers,
            signal: AbortSignal.timeout(timeoutMs)
        });
        extractSetCookies(res.headers, cookieMap);
        if (!res.ok) {
            throw new Error(`HTTP ${res.status} saat membuka halaman sinkronisasi MIS`);
        }
        const html = await res.text();
        const sinkToken = extractSinkToken(html);
        const activeYear = extractActiveMisYear(html);
        const session = {
            cookies: cookieMap,
            sinkToken,
            activeYear,
            fetchedAt: Date.now(),
            generation: existingGen + 1
        };
        misSessionCache.set(key, session);
        return session;
    };
    const promise = run();
    misSessionInFlight.set(key, promise);
    try {
        return await promise;
    } finally {
        if (misSessionInFlight.get(key) === promise) {
            misSessionInFlight.delete(key);
        }
    }
}

async function fetchMisSyncStatus({ baseUrl = DEFAULT_MIS_URL, timeoutMs = 8000, force = false } = {}) {
    const normalizedBase = String(baseUrl).replace(/\/+$/, '');
    if (!force) {
        const cached = misStatusCache.get(normalizedBase);
        if (cached && (Date.now() - cached.fetchedAt) < STATUS_TTL_MS) {
            return cached.value;
        }
        const inflight = misStatusInFlight.get(normalizedBase);
        if (inflight) return inflight;
    }

    const url = `${normalizedBase}/Sinkronisasi/data`;
    const postOnce = async (session) => {
        const headers = {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            'Referer': `${normalizedBase}/sinkronisasi`
        };
        const cookieStr = serializeCookies(session?.cookies);
        if (cookieStr) headers.Cookie = cookieStr;
        if (session?.sinkToken) headers['X-Sink-Token'] = session.sinkToken;
        const response = await fetch(url, {
            method: 'POST',
            headers,
            body: 'draw=1',
            signal: AbortSignal.timeout(timeoutMs)
        });
        if (session?.cookies) {
            extractSetCookies(response.headers, session.cookies);
        }
        const rawText = await response.text();
        let parsed = null;
        try { parsed = JSON.parse(rawText); } catch {}
        return { response, rawText, parsed };
    };

    const run = async () => {
        try {
            let session = await ensureMisSession(normalizedBase, timeoutMs);
            let result = await postOnce(session);
            if (result.response.status === 403 || isSessionExpiredPayload(result.rawText, result.parsed)) {
                session = await ensureMisSession(normalizedBase, timeoutMs, { forceRefresh: true });
                result = await postOnce(session);
            }
            if (!result.response.ok) {
                throw new Error(`HTTP ${result.response.status} dari server MIS`);
            }
            if (result.parsed === null) {
                throw new Error('Respons MIS bukan JSON yang valid.');
            }
            const parsedStatus = parseMisTableRows(result.parsed);
            const enriched = {
                ...parsedStatus,
                ...(session?.activeYear ? { activeYear: session.activeYear } : {})
            };
            misStatusCache.set(normalizedBase, { value: enriched, fetchedAt: Date.now() });
            return enriched;
        } catch (error) {
            return {
                status: 'unavailable',
                checkedAt: new Date().toISOString(),
                remoteStatus: 'unreachable',
                error: error?.name === 'TimeoutError'
                    ? 'Permintaan ke MIS lokal melebihi batas waktu.'
                    : (error?.message || 'Gagal membaca status MIS lokal.'),
                summary: null,
                tables: [],
                indicatorMap: Object.fromEntries(Array.from(INDICATOR_MIS_TABLES.entries()))
            };
        }
    };

    const promise = run();
    if (!force) {
        misStatusInFlight.set(normalizedBase, promise);
    }
    try {
        return await promise;
    } finally {
        if (misStatusInFlight.get(normalizedBase) === promise) {
            misStatusInFlight.delete(normalizedBase);
        }
    }
}

module.exports = {
    fetchMisSyncStatus,
    parseMisTableRows,
    extractSinkToken,
    extractActiveMisYear,
    clearMisSessionCache,
    INDICATOR_MIS_TABLES,
    KNOWN_BUG_TABLES,
    normalize
};
