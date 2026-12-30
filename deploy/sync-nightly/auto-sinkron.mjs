import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const configArg = args.find((a) => a.startsWith('--config='))?.slice(9) || null;
const configPath = configArg ? path.resolve(configArg) : path.join(__dirname, 'config.json');
const stateDir = configArg ? path.dirname(configPath) : __dirname;
const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : {};

const flags = {
  dryRun: args.includes('--dry-run'),
  noReset: args.includes('--no-reset'),
  includeAll: args.includes('--include-all'),
  recentOnly: args.includes('--recent-only'),
  forceReset: args.includes('--force-reset'),
  freshReset: args.includes('--fresh-reset'),
  eisCore: args.includes('--eis-core'),
  allowLanHttpReset: args.includes('--allow-lan-http-reset'),
  only: (() => {
    const arg = args.find((a) => a.startsWith('--only='));
    return arg ? arg.slice(7).split(',').map((s) => s.trim()).filter(Boolean) : null;
  })(),
  url: (args.find((a) => a.startsWith('--url='))?.slice(6) ?? config.baseUrl ?? 'http://192.168.1.2/mis').replace(/\/+$/, ''),
};

const EIS_CORE_TABLES = new Set([
  'perkara', 'perkara_pihak1', 'perkara_pihak2', 'perkara_barang_bukti',
  'perkara_hakim_pn', 'perkara_panitera_pn', 'perkara_jurusita',
  'perkara_penetapan_hari_sidang', 'perkara_penuntutan', 'perkara_putusan',
  'perkara_putusan_terdakwa', 'dirput_dokumen', 'perkara_jadwal_sidang',
  'perkara_proses', 'perkara_banding', 'perkara_banding_detil',
  'perkara_kasasi', 'perkara_kasasi_detil', 'perkara_pk', 'perkara_pk_detil',
  'delegasi_masuk', 'delegasi_proses_masuk', 'penahanan_terdakwa',
  'perkara_keterangan_saksi', 'perkara_mediasi', 'perkara_diversi',
  'perkara_pelaksanaan_relaas', 'perkara_court_calendar', 'perkara_edoc_calendar',
  'perkara_biaya', 'arsip', 'sys_config', 'perkara_efiling',
]);

function isPrivateLanHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
  const m172 = /^172\.(\d{1,3})\./.exec(host);
  if (m172) {
    const second = Number(m172[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

const baseUrl = new URL(flags.url);
if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
  throw new Error('Gunakan URL dasar MIS (HTTP/HTTPS) tanpa kredensial, query, atau fragmen.');
}
const lanHttpAllowed = flags.allowLanHttpReset && baseUrl.protocol === 'http:' && isPrivateLanHostname(baseUrl.hostname);
const resetBlocked = flags.noReset || (config.autoReset === false && !args.includes('--reset')) ? 'reset dinonaktifkan'
  : flags.recentOnly ? 'reset tidak boleh diikuti pengiriman sebagian (--recent-only)'
  : (baseUrl.protocol !== 'https:' || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') && !lanHttpAllowed
    ? 'reset memerlukan HTTPS dengan sertifikat tepercaya'
  : null;

const concurrency = Math.max(1, Math.min(5, Number(config.concurrency) || 1));
const requestTimeoutMs = Math.max(30000, Number(config.requestTimeoutMs) || 300000);
const maxAutoResetDiff = Math.max(1, Number(config.maxAutoResetDiff) || 50);
const notificationTable = 'perkara_putusan_pemberitahuan_putusan';
const misCalendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: config.timeZone ?? 'Asia/Jakarta', year: 'numeric', month: '2-digit',
});

const useColor = process.stdout.isTTY || process.env.FORCE_COLOR === '1';
const C = useColor
  ? {
      reset: '\x1b[0m',
      bold: '\x1b[1m',
      red: '\x1b[31m',
      green: '\x1b[32m',
      yellow: '\x1b[33m',
      blue: '\x1b[34m',
      magenta: '\x1b[35m',
      cyan: '\x1b[36m',
      white: '\x1b[37m',
      gray: '\x1b[90m',
      brightGreen: '\x1b[92m',
      brightYellow: '\x1b[93m',
      brightCyan: '\x1b[96m',
      brightRed: '\x1b[91m',
    }
  : {
      reset: '', bold: '', red: '', green: '', yellow: '', blue: '',
      magenta: '', cyan: '', white: '', gray: '', brightGreen: '',
      brightYellow: '', brightCyan: '', brightRed: '',
    };

const logsDir = path.join(stateDir, 'logs');
fs.mkdirSync(logsDir, { recursive: true });
pruneOldLogs(logsDir, { maxAgeDays: 30, keepMin: 30 });
const runStamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const logFile = path.join(logsDir, `sinkron-${runStamp}.log`);

function pruneOldLogs(dir, { maxAgeDays = 30, keepMin = 30 } = {}) {
  try {
    const cutoff = Date.now() - maxAgeDays * 86400000;
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && /^sinkron-.*\.log$/i.test(e.name))
      .map((e) => {
        const full = path.join(dir, e.name);
        return { full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = keepMin; i < entries.length; i++) {
      if (entries[i].mtimeMs < cutoff) {
        try { fs.unlinkSync(entries[i].full); } catch {}
      }
    }
  } catch {
    // Ignore log cleanup errors.
  }
}

function stripAnsi(str) {
  return String(str).replace(/\x1b\[[0-9;]*m/g, '');
}

function log(line = '') {
  console.log(line);
  fs.appendFileSync(logFile, stripAnsi(line) + '\n', 'utf8');
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('id-ID');
}

function padRight(str, len) {
  const clean = stripAnsi(str);
  return str + ' '.repeat(Math.max(0, len - clean.length));
}

function padLeft(str, len) {
  const clean = stripAnsi(str);
  return ' '.repeat(Math.max(0, len - clean.length)) + str;
}

function stripHtml(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCount(cell) {
  const text = stripHtml(cell);
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(text)) {
    throw new Error('Format jumlah data MIS tidak dikenali.');
  }
  const count = Number(text.replace(/[.,]/g, ''));
  if (!Number.isSafeInteger(count)) throw new Error('Jumlah data MIS di luar rentang aman.');
  return count;
}

const resumePath = path.join(stateDir, 'reset-resume.json');

function loadResumeMap() {
  try {
    if (!fs.existsSync(resumePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(resumePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveResumeCheckpoint(tabel, entry) {
  if (flags.dryRun) return;
  try {
    const map = loadResumeMap();
    map[tabel] = entry;
    fs.writeFileSync(resumePath, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    // Ignore non-fatal checkpoint write errors.
  }
}

function clearResumeCheckpoint(tabel) {
  if (flags.dryRun) return;
  try {
    const map = loadResumeMap();
    if (!(tabel in map)) return;
    delete map[tabel];
    if (Object.keys(map).length === 0) {
      fs.unlinkSync(resumePath);
    } else {
      fs.writeFileSync(resumePath, JSON.stringify(map, null, 2), 'utf8');
    }
  } catch {
    // Ignore non-fatal checkpoint cleanup errors.
  }
}

function adaptiveDelayMs(lastDurationMs = 0) {
  const base = Math.max(150, Number(config.delayBetweenCallsMs) || 200);
  if (lastDurationMs > 30000) return Math.max(base, 2500);
  if (lastDurationMs > 15000) return Math.max(base, 1500);
  return base;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function drawBox(titleLines) {
  const width = 72;
  log(`${C.cyan}┌${'─'.repeat(width)}┐${C.reset}`);
  for (const line of titleLines) {
    const cleanLen = stripAnsi(line).length;
    const pad = ' '.repeat(Math.max(0, width - 2 - cleanLen));
    log(`${C.cyan}│${C.reset} ${line}${pad} ${C.cyan}│${C.reset}`);
  }
  log(`${C.cyan}└${'─'.repeat(width)}┘${C.reset}`);
}

const misCookies = new Map();
let misSinkToken = null;
let misActiveYear = null;
let misSessionReady = false;
let misSessionGeneration = 0;
let misSessionPromise = null;

function mergeSetCookies(headers) {
  const list = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
  for (const raw of list) {
    const pair = String(raw || '').split(';', 1)[0].trim();
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) continue;
    if (value) misCookies.set(name, value);
    else misCookies.delete(name);
  }
}

function cookieHeader() {
  return Array.from(misCookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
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

function isTimestampWithinMs(str, maxAgeMs) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(String(str || '').trim());
  if (!m) return false;
  const iso = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6]}+07:00`;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) && (Date.now() - ts) >= 0 && (Date.now() - ts) <= maxAgeMs;
}

async function checkMisBrowserLock() {
  const maxChecks = flags.dryRun ? 1 : 3;
  for (let i = 0; i < maxChecks; i++) {
    try {
      await ensureMisSession(false, 10000);
      const headers = { Accept: 'application/json' };
      const cookies = cookieHeader();
      if (cookies) headers.Cookie = cookies;
      const res = await fetch(`${flags.url}/index.php/sinkronisasi/get_sinkronisasi_json`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return false;
      const json = await res.json();
      const busy = json?.status == 1;
      if (!busy) return false;
      if (flags.dryRun) {
        log(`${C.yellow}⚠ Browser MIS sedang menjalankan sinkronisasi (status=1).${C.reset}`);
        return true;
      }
      log(`${C.yellow}⚠ Browser MIS sedang menjalankan sinkronisasi; menunggu 10 dtk (${i + 1}/${maxChecks})...${C.reset}`);
      await sleep(10000);
    } catch {
      return false;
    }
  }
  return true;
}

async function ensureMisSession(forceRefresh = false, timeoutOverride = 30000) {
  if (misSessionReady && !forceRefresh) return;
  const genBefore = misSessionGeneration;
  if (misSessionPromise) {
    await misSessionPromise;
    if (!forceRefresh || misSessionGeneration > genBefore) return;
  }
  const runHandshake = async () => {
    const headers = { Accept: 'text/html' };
    const existingCookie = cookieHeader();
    if (existingCookie) headers.Cookie = existingCookie;
    const res = await fetch(`${flags.url}/sinkronisasi`, {
      method: 'GET',
      redirect: 'follow',
      headers,
      signal: AbortSignal.timeout(Math.max(10000, timeoutOverride || 30000)),
    });
    mergeSetCookies(res.headers);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} saat membuka halaman sinkronisasi MIS`);
    }
    const html = await res.text();
    const token = extractSinkToken(html);
    if (token) misSinkToken = token;
    const yr = extractActiveMisYear(html);
    if (yr) misActiveYear = yr;
    misSessionReady = true;
    misSessionGeneration += 1;
  };
  misSessionPromise = runHandshake();
  try {
    await misSessionPromise;
  } finally {
    misSessionPromise = null;
  }
}

async function postAjax(endpoint, formObj, retries = 0, timeoutOverride = null) {
  const url = `${flags.url}/Sinkronisasi/${endpoint}`;
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(formObj)) {
    if (v !== undefined && v !== null) {
      body.append(k, String(v));
    }
  }

  let lastErr;
  let refreshedSession = false;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await ensureMisSession(false, Math.min(30000, timeoutOverride || requestTimeoutMs));
      const headers = {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': `${flags.url}/sinkronisasi`,
      };
      const cookies = cookieHeader();
      if (cookies) headers.Cookie = cookies;
      if (misSinkToken) headers['X-Sink-Token'] = misSinkToken;
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: body.toString(),
        signal: AbortSignal.timeout(timeoutOverride || requestTimeoutMs),
      });
      mergeSetCookies(res.headers);
      const rawText = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(rawText); } catch {}
      if ((res.status === 403 || isSessionExpiredPayload(rawText, parsed)) && !refreshedSession) {
        refreshedSession = true;
        await ensureMisSession(true, 30000);
        attempt -= 1;
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (parsed === null) throw new Error('Respons MIS bukan JSON yang valid.');
      return parsed;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await sleep(1000);
      }
    }
  }
  throw lastErr;
}

async function fetchStatusMap() {
  const res = await postAjax('data', { draw: 1 }, 2, 30000);
  if (!Array.isArray(res?.data) || res.data.length === 0) {
    throw new Error('Respons Sinkronisasi/data tidak berisi daftar tabel MIS.');
  }
  if (res.remote_status !== 'ok') {
    throw new Error(`Status Badilum tidak tersedia (${res.remote_status || 'unknown'}).`);
  }

  const rows = [];
  for (const r of res.data) {
    rows.push({
      tabel: stripHtml(r[1]),
      lokal: parseCount(r[2]),
      badilum: parseCount(r[3]),
      selesai: stripHtml(r[5]),
    });
  }
  return { rows };
}

function parseYearsFromSelectHtml(html) {
  const years = [];
  const re = /value=["'](\d{4})["']/g;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const y = parseInt(m[1], 10);
    if (y >= 1990 && y <= 2100) years.push(y);
  }
  return [...new Set(years)].sort((a, b) => a - b);
}

function notificationWindow(lastCompleted) {
  const [year, month] = misCalendar.format(new Date()).split('-').map(Number);
  const current = year * 12 + month - 1;
  // Waktu Badilum hanya petunjuk periode, bukan bukti semua baris sudah tersimpan.
  const lastDate = /^(\d{2})\/(0[1-9]|1[0-2])\/(\d{4})(?:\s|$)/.exec(lastCompleted);
  const last = lastDate ? Number(lastDate[3]) * 12 + Number(lastDate[2]) - 1 : current;
  const start = Math.min(last, current) - 1;
  return [Math.floor(start / 12), String(start % 12 + 1).padStart(2, '0'), year, String(month).padStart(2, '0')];
}

function buildCurrentYearWindows(year, nowMonth, splitQuarters, { newestFirst = false } = {}) {
  const m = Math.max(1, Math.min(12, Number(nowMonth) || 12));
  const endMonthStr = String(m).padStart(2, '0');
  if (!splitQuarters || m <= 3) {
    return [[year, '01', year, endMonthStr]];
  }
  const windows = [];
  for (let start = 1; start <= m; start += 3) {
    const end = Math.min(m, start + 2);
    windows.push([year, String(start).padStart(2, '0'), year, String(end).padStart(2, '0')]);
  }
  return newestFirst ? windows.reverse() : windows;
}

function buildHistoricalYearWindows(minYear, currentYear) {
  const windows = [];
  for (let y = Number(minYear); y < Number(currentYear); y++) {
    windows.push([y, '01', y, '12']);
  }
  return windows;
}

function askInput(question, masked = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    let muted = false;
    const origWrite = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (str) => {
      if (muted) {
        if (str === '\r\n' || str === '\n' || str === '\r') {
          origWrite('\n');
        } else if (str.length > 0 && str !== question) {
          origWrite('*');
        }
      } else {
        origWrite(str);
      }
    };
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans.trim());
    });
    if (masked) muted = true;
  });
}

// Mutations are never retried blindly. Only uncertain timeouts verify counts safely.
async function submit(endpoint, form, prefix, label, { showMessage = false } = {}) {
  let response;
  let state;
  let detail;
  const started = Date.now();
  try {
    response = await postAjax(endpoint, form);
    if (response?.st === 1 || response?.st === '1') state = 'accepted';
    else if (response?.st === 0 || response?.st === '0') state = 'rejected';
    else throw new Error('Status operasi MIS tidak dikenali.');
  } catch (error) {
    state = 'uncertain';
    detail = error.name === 'TimeoutError' ? `timeout (${Math.round(requestTimeoutMs / 1000)}s)` : error.message;
  }
  const labels = {
    accepted: `${C.green}DITERIMA MIS${C.reset}`,
    rejected: `${C.red}MIS MELAPORKAN GAGAL${C.reset}`,
    uncertain: `${C.yellow}BELUM TERKONFIRMASI${C.reset}`,
  };
  const message = detail || (showMessage && state === 'rejected' ? stripHtml(response.msg).slice(0, 160) : '');
  const durationMs = Date.now() - started;
  log(`${prefix} ${label}: ${labels[state]} (${(durationMs / 1000).toFixed(1)}s)${message ? ` — ${message}` : ''}`);
  if (state !== 'accepted') log(`${prefix} Tidak dikirim ulang; status jumlah dicek di akhir.`);
  return { state, durationMs, authRejected: endpoint === 'resetparsial' && state === 'rejected' && /tidak sesuai|bukan Administrator|ditolak/i.test(stripHtml(response?.msg)) };
}

async function sendWindow(key, startY, startM, endY, endM, prefix, tabelName = null) {
  const res = await submit('kirimparsial', {
    key, tahun_awal: startY, bulan_awal: startM, tahun_akhir: endY, bulan_akhir: endM,
  }, prefix, `${startY}-${startM}..${endY}-${endM}`, { showMessage: true });

  if (res.state === 'uncertain' && tabelName && tabelName !== notificationTable) {
    try {
      await sleep(3000);
      const { rows } = await fetchStatusMap();
      const current = rows.find((row) => row.tabel === tabelName);
      if (current && current.lokal === current.badilum) {
        log(`${prefix} ${C.green}✓ Terverifikasi jumlah sudah sama pasca-timeout; lanjut.${C.reset}`);
        return { ...res, state: 'accepted', verifiedAfterTimeout: true };
      }
    } catch {
      // Preserve uncertain state if re-check fails.
    }
  }
  return res;
}

async function processTable(t, idx, total, resetCtx) {
  const prefix = `   ${C.gray}[${t.tabel}]${C.reset}`;
  const encodedTabel = Buffer.from(t.tabel, 'utf8').toString('base64');
  const diff = t.lokal - t.badilum;
  const diffStr = diff > 0 ? `${C.brightRed}+${fmtNum(diff)}${C.reset}` : `${C.magenta}${fmtNum(diff)}${C.reset}`;

  log(`\n${C.bold}${C.white}[${idx + 1}/${total}]${C.reset} ${C.bold}${C.brightCyan}${t.tabel}${C.reset}  ${C.gray}(Lokal: ${fmtNum(t.lokal)} | Badilum: ${fmtNum(t.badilum)} | Selisih: ${diffStr}${C.gray})${C.reset}`);

  let didReset = false;
  try {
    const modal = await postAjax('tampilmodalparsial', { tabel: encodedTabel }, 1, 30000);
    if (modal?.st != 1 || !Number.isSafeInteger(Number(modal.key)) || Number(modal.key) < 1 || modal.tabel !== t.tabel) {
      throw new Error('MIS tidak mengembalikan konfigurasi tabel yang dikenali.');
    }

    const isLoop = modal.loop === true || modal.loop === 1 || modal.loop === '1';
    if (t.tabel === notificationTable) {
      if (!isLoop) throw new Error('Format periode pemberitahuan putusan tidak dikenali.');
      const win = notificationWindow(t.selesai);
      const [startY, startM, endY, endM] = win;
      log(`${prefix} ${flags.dryRun ? '[RENCANA] ' : ''}Parsial non-tilang ${startY}-${startM}..${endY}-${endM}, tanpa reset. Total mentah tidak sebanding.`);
      if (flags.dryRun) return { state: 'planned' };
      return await sendWindow(modal.key, ...win, prefix, t.tabel);
    }
    const years = parseYearsFromSelectHtml(modal.tahun_awal);
    const [year, nowMonth] = misCalendar.format(new Date()).split('-');
    const currentYear = Number(year);
    const minYear = years.length > 0 ? years[0] : currentYear;

    let sent = { state: 'accepted', durationMs: 0 };
    const alreadyResetInSession = resetCtx?.skipResetTables?.has(t.tabel);
    if (t.badilum > t.lokal && !alreadyResetInSession) {
      if (resetBlocked) {
        log(`${prefix} ${C.gray}Dilewati: ${resetBlocked}.${C.reset}`);
        return { state: 'skipped' };
      }
      if (t.lokal === 0 && !flags.forceReset) {
        log(`${prefix} ${C.yellow}↷ Dilewati: guardrail reset (lokal=0, butuh --force-reset).${C.reset}`);
        return { state: 'skipped' };
      }
      const excessDiff = t.badilum - t.lokal;
      if (excessDiff > maxAutoResetDiff && !flags.forceReset) {
        log(`${prefix} ${C.yellow}↷ Dilewati: guardrail reset (selisih ${fmtNum(excessDiff)} > batas ${fmtNum(maxAutoResetDiff)}, butuh --force-reset).${C.reset}`);
        return { state: 'skipped' };
      }
      if (isLoop && years.length === 0) throw new Error('Reset dibatalkan: daftar tahun MIS tidak tersedia.');
      if (flags.dryRun) {
        const curWins = buildCurrentYearWindows(currentYear, nowMonth, true).map((w) => `${w[0]}-${w[1]}..${w[2]}-${w[3]}`).join(', ');
        const histCount = minYear < currentYear ? currentYear - minYear : 0;
        const plan = isLoop
          ? `Reset → Sinkron bertahap ${histCount > 0 ? `${histCount} tahun (${minYear}..${currentYear - 1}, per tahun) + ` : ''}kuartal ${currentYear} (${curWins})`
          : 'Reset → Sinkron Non-Periode';
        log(`${prefix} ${C.magenta}[RENCANA]${C.reset} ${plan}`);
        return { state: 'planned' };
      }
      if (!resetCtx.creds) {
        log(`${prefix} ${C.yellow}↷ Dilewati: kredensial Admin SIPP tidak diisi.${C.reset}`);
        return { state: 'skipped' };
      }
      if (resetCtx.aborted) {
        log(`${prefix} ${C.yellow}↷ Dilewati: kredensial reset sebelumnya ditolak.${C.reset}`);
        return { state: 'skipped' };
      }

      const reset = await submit('resetparsial', { tabel: encodedTabel, ...resetCtx.creds }, prefix, 'Reset');
      if (reset.state !== 'accepted') {
        if (reset.authRejected) resetCtx.aborted = true;
        return { state: reset.state, phase: 'reset' };
      }
      didReset = true;
      if (isLoop) {
        saveResumeCheckpoint(t.tabel, { resetAt: new Date().toISOString(), minYear, lastCompletedYear: minYear - 1 });
      }
      await sleep(adaptiveDelayMs(reset.durationMs));
    }

    if (!isLoop) {
      if (flags.dryRun) {
        log(`${prefix} ${C.cyan}[RENCANA]${C.reset} Sinkron Non-Periode (key=${modal.key})`);
        return { state: 'planned' };
      }
      sent = await submit('kirimparsial', { key: modal.key }, prefix, 'Non-Periode', { showMessage: true });
      return { ...sent, didReset };
    }

    const resumeMap = loadResumeMap();
    const resumeEntry = !didReset && !flags.freshReset ? resumeMap[t.tabel] : null;
    const hasValidResume = Boolean(
      resumeEntry &&
      resumeEntry.resetAt &&
      (Date.now() - Date.parse(resumeEntry.resetAt) < 24 * 3600000) &&
      Number.isInteger(Number(resumeEntry.lastCompletedYear))
    );

    const splitCurrent = didReset || hasValidResume || t.lokal >= 3000;
    const isNormalSync = !didReset && !hasValidResume;
    const currentWins = buildCurrentYearWindows(currentYear, nowMonth, splitCurrent, { newestFirst: isNormalSync });
    const monthStr = String(Number(nowMonth)).padStart(2, '0');
    const firstWin = currentWins[0];
    const useMonthFastProbe = isNormalSync && diff > 0 && diff <= 20 && Number(nowMonth) > 1 &&
      !(firstWin && Number(firstWin[0]) === currentYear && firstWin[1] === monthStr && Number(firstWin[2]) === currentYear && firstWin[3] === monthStr);
    const monthProbeWin = [currentYear, monthStr, currentYear, monthStr];

    if (flags.dryRun) {
      const curLabel = currentWins.map((w) => `${w[0]}-${w[1]}..${w[2]}-${w[3]}`).join(', ');
      const probePrefix = useMonthFastProbe ? `bulan ${currentYear}-${monthStr} dulu → ` : '';
      const plan = hasValidResume
        ? `Lanjutkan reset dari ${Number(resumeEntry.lastCompletedYear) + 1}..${currentYear - 1} + kuartal ${currentYear}`
        : flags.recentOnly || minYear >= currentYear
          ? `${probePrefix}${curLabel}`
          : `1) ${probePrefix}${curLabel}, 2) tahun ${currentYear - 1}..${minYear} per 1 tahun (berhenti otomatis begitu sama)`;
      log(`${prefix} ${C.cyan}[RENCANA]${C.reset} ${plan}`);
      return { state: 'planned' };
    }

    let lastSent = { state: 'accepted', durationMs: 0 };
    if (didReset || hasValidResume) {
      const startHistYear = hasValidResume
        ? Math.max(minYear, Number(resumeEntry.lastCompletedYear) + 1)
        : minYear;
      if (hasValidResume) {
        log(`${prefix} ${C.cyan}↻ Melanjutkan pasca-reset dari tahun ${startHistYear}..${currentYear}.${C.reset}`);
      }
      const histWindows = buildHistoricalYearWindows(startHistYear, currentYear);
      for (const win of histWindows) {
        lastSent = await sendWindow(modal.key, ...win, prefix, t.tabel);
        if (lastSent.state !== 'accepted') return { ...lastSent, didReset: true };
        saveResumeCheckpoint(t.tabel, {
          resetAt: resumeEntry?.resetAt || new Date().toISOString(),
          minYear,
          lastCompletedYear: Number(win[0]),
        });
        await sleep(adaptiveDelayMs(lastSent.durationMs));
      }
      for (const win of currentWins) {
        lastSent = await sendWindow(modal.key, ...win, prefix, t.tabel);
        if (lastSent.state !== 'accepted') return { ...lastSent, didReset: true };
        await sleep(adaptiveDelayMs(lastSent.durationMs));
      }
      clearResumeCheckpoint(t.tabel);
      return { ...lastSent, didReset: true };
    }

    const isMatchedNow = async () => {
      try {
        const { rows } = await fetchStatusMap();
        const current = rows.find((row) => row.tabel === t.tabel);
        return Boolean(current && current.lokal === current.badilum);
      } catch {
        return false;
      }
    };

    if (useMonthFastProbe) {
      lastSent = await sendWindow(modal.key, ...monthProbeWin, prefix, t.tabel);
      if (lastSent.state !== 'accepted') return { ...lastSent, didReset };
      if (await isMatchedNow()) {
        log(`${prefix} Jumlah sudah sama; kuartal/periode lebih lama dilewati.`);
        return { ...lastSent, didReset };
      }
      await sleep(adaptiveDelayMs(lastSent.durationMs));
    }

    for (let wIdx = 0; wIdx < currentWins.length; wIdx++) {
      const win = currentWins[wIdx];
      lastSent = await sendWindow(modal.key, ...win, prefix, t.tabel);
      if (lastSent.state !== 'accepted') return { ...lastSent, didReset };
      if (currentWins.length > 1 && wIdx < currentWins.length - 1) {
        if (await isMatchedNow()) {
          log(`${prefix} Jumlah sudah sama; kuartal/periode lebih lama dilewati.`);
          return { ...lastSent, didReset };
        }
      }
      await sleep(adaptiveDelayMs(lastSent.durationMs));
    }

    if (!flags.recentOnly && minYear < currentYear) {
      for (let y = currentYear - 1; y >= minYear; y--) {
        const { rows } = await fetchStatusMap();
        const current = rows.find((row) => row.tabel === t.tabel);
        if (!current) throw new Error('Tabel tidak ditemukan saat cek status antara periode.');
        if (current.lokal === current.badilum) {
          log(`${prefix} Jumlah sudah sama; periode lebih lama dilewati.`);
          return { ...lastSent, didReset };
        }
        await sleep(adaptiveDelayMs(lastSent.durationMs));
        lastSent = await sendWindow(modal.key, y, '01', y, '12', prefix, t.tabel);
        if (lastSent.state !== 'accepted') return { ...lastSent, didReset };
      }
    }
    return { ...lastSent, didReset };
  } catch (err) {
    log(`${prefix} ${C.brightRed}✗ Error:${C.reset} ${err.message}`);
    return { state: 'error', didReset };
  }
}

async function main() {
  const startAll = Date.now();
  const modeLabel = flags.dryRun
    ? `${C.brightYellow}DRY-RUN (Cek Saja)${flags.eisCore ? ' · EIS CORE' : ''}${C.reset}`
    : `${C.brightGreen}LIVE SYNC${C.reset}${!resetBlocked ? ` ${C.magenta}+ RESET TERKENDALI${C.reset}` : ''}${flags.eisCore ? ` ${C.cyan}+ EIS CORE${C.reset}` : ''}${flags.recentOnly ? ` ${C.cyan}+ RECENT ONLY${C.reset}` : ''}`;

  drawBox([
    `${C.bold}${C.brightCyan}MIS AUTO SINKRON PARSIAL${C.reset}  ${C.gray}•${C.reset}  ${new Date().toLocaleString('id-ID')}`,
    `${C.gray}Target URL :${C.reset} ${C.white}${flags.url}${C.reset}`,
    `${C.gray}Mode       :${C.reset} ${modeLabel}`,
  ]);

  log(`\n${C.cyan}▸ Mengambil status tabel dari MIS...${C.reset}`);
  const before = await fetchStatusMap();
  const [currentJktYear] = misCalendar.format(new Date()).split('-').map(Number);
  if (misActiveYear && misActiveYear !== currentJktYear) {
    log(`  ${C.yellow}⚠ Tahun aktif di MIS adalah ${misActiveYear} (tahun berjalan ${currentJktYear}). Periksa switchtahun di web MIS jika perlu.${C.reset}`);
  }
  await checkMisBrowserLock();

  const skipSet = new Set(flags.includeAll ? [] : (config.skipTables || []));
  const onlySet = flags.only ? new Set(flags.only) : null;

  const inScope = (r) => {
    if (onlySet && !onlySet.has(r.tabel)) return false;
    if (flags.eisCore && !EIS_CORE_TABLES.has(r.tabel)) return false;
    return true;
  };
  const skipFreshNotif = (r) =>
    flags.eisCore &&
    !onlySet?.has(notificationTable) &&
    r.tabel === notificationTable &&
    r.lokal === r.badilum &&
    isTimestampWithinMs(r.selesai, 60 * 60 * 1000);
  const matched = before.rows.filter((r) => r.lokal === r.badilum);
  const candidates = before.rows.filter((r) => inScope(r) && !skipFreshNotif(r) && (onlySet ? true : (r.tabel === notificationTable || r.lokal !== r.badilum)));
  const targets = candidates.filter((r) => !skipSet.has(r.tabel));
  const skipped = candidates.filter((r) => skipSet.has(r.tabel));
  const countSyncOnly = targets.filter((t) => t.tabel !== notificationTable && t.lokal > t.badilum).length;
  const countResetSync = targets.filter((t) => t.tabel !== notificationTable && t.badilum > t.lokal).length;

  const indexedTargets = targets.map((target, idx) => ({ target, idx }));
  const smallSafeTargets = indexedTargets.filter(({ target: t }) =>
    (resetBlocked || t.badilum <= t.lokal) &&
    t.tabel !== notificationTable &&
    t.lokal < 2000 &&
    t.badilum < 2000
  );
  const serialTargets = indexedTargets.filter(({ target: t }) => !smallSafeTargets.some((item) => item.target === t));
  const smallConcurrency = flags.dryRun
    ? 1
    : Math.min(5, Math.min(Math.max(2, concurrency), Math.max(1, smallSafeTargets.length)));
  const queueLabel = smallSafeTargets.length > 0 && smallConcurrency > 1
    ? `${smallSafeTargets.length} kecil (${smallConcurrency} paralel)${serialTargets.length ? ` + ${serialTargets.length} serial` : ''}`
    : 'SERIAL AMAN';

  log('');
  log(`  ${C.green}● Sudah Sama (Hijau)     :${C.reset} ${C.bold}${matched.length}${C.reset} tabel`);
  log(`  ${C.brightRed}● Merah (Lokal > Badilum):${C.reset} ${C.bold}${countSyncOnly}${C.reset} tabel ${C.gray}→ Sinkron Parsial${C.reset}`);
  log(`  ${C.magenta}● Merah (Badilum > Lokal):${C.reset} ${C.bold}${countResetSync}${C.reset} tabel ${C.gray}→ ${resetBlocked ? `Dilewati (${resetBlocked})` : 'Reset + Sinkron Ulang Bertahap'}${C.reset}`);
  if (targets.some((t) => t.tabel === notificationTable)) {
    log(`  ${C.cyan}● Pemberitahuan putusan :${C.reset} Parsial non-tilang, tanpa reset`);
  }
  for (const s of skipped) {
    log(`  ${C.gray}● Dilewati (config)     : ${s.tabel} (lokal=${fmtNum(s.lokal)}, badilum=${fmtNum(s.badilum)})${C.reset}`);
  }

  if (targets.length === 0) {
    log(`\n${C.brightGreen}✓ Semua tabel target sudah sinkron.${C.reset}`);
    return;
  }

  const resetCtx = { creds: null, aborted: false };
  if (countResetSync > 0 && !resetBlocked && !flags.dryRun) {
    if (process.env.SIPP_USER && process.env.SIPP_PASS) {
      resetCtx.creds = { username: process.env.SIPP_USER, password: process.env.SIPP_PASS };
    } else if (process.stdin.isTTY) {
      log(`\n${C.magenta}▸ Ditemukan ${countResetSync} tabel dengan Badilum > Lokal (wajib Reset dulu).${C.reset}`);
      log(`${C.gray}  Masukkan akun Administrator SIPP, atau tekan Enter kosong untuk melewati tabel Reset.${C.reset}`);
      const username = await askInput(`  ${C.bold}Username Admin SIPP${C.reset}: `, false);
      if (username) {
        const password = await askInput(`  ${C.bold}Password Admin SIPP${C.reset}: `, true);
        if (password) {
          resetCtx.creds = { username, password };
        }
      }
      if (!resetCtx.creds) {
        log(`  ${C.yellow}⚠ Reset dilewati; hanya tabel Lokal > Badilum yang akan disinkron.${C.reset}`);
      }
    } else {
      log(`\n${C.yellow}⚠ Mode non-interaktif & SIPP_USER/SIPP_PASS kosong: ${countResetSync} tabel Reset dilewati.${C.reset}`);
    }
  }

  log(`\n${C.cyan}═══ MULAI PROSES (${targets.length} TABEL TARGET · ${queueLabel}) ═══${C.reset}`);

  const results = new Map();
  if (smallSafeTargets.length > 0) {
    let nextSmall = 0;
    const workers = Array.from({ length: smallConcurrency }, async () => {
      while (true) {
        const pos = nextSmall++;
        if (pos >= smallSafeTargets.length) break;
        const { target, idx } = smallSafeTargets[pos];
        results.set(target.tabel, await processTable(target, idx, targets.length, resetCtx));
      }
    });
    await Promise.all(workers);
  }
  for (const { target, idx } of serialTargets) {
    results.set(target.tabel, await processTable(target, idx, targets.length, resetCtx));
  }

  if (!flags.dryRun) {
    const maxPasses = Math.max(1, Math.min(6, Number(process.env.MIS_MAX_RETRY_PASSES) || 4));
    const backoffMs = [4000, 10000, 20000, 30000, 30000, 30000];
    const overrideWait = process.env.MIS_UNCERTAIN_RETRY_MS ? Math.max(500, Number(process.env.MIS_UNCERTAIN_RETRY_MS)) : null;
    let stagnantPasses = 0;

    for (let pass = 1; pass <= maxPasses; pass++) {
      const pendingTargets = targets.filter((t) => ['uncertain', 'error'].includes(results.get(t.tabel)?.state));
      if (pendingTargets.length === 0) break;

      log(`\n${C.cyan}▸ Verifikasi & retry tahap ${pass}/${maxPasses} (${pendingTargets.length} tabel bermasalah)...${C.reset}`);
      const retryWaitMs = overrideWait ?? backoffMs[pass - 1] ?? 30000;
      await sleep(retryWaitMs);

      let byName = new Map();
      try {
        const verifyMap = await fetchStatusMap();
        byName = new Map(verifyMap.rows.map((r) => [r.tabel, r]));
      } catch {
        // Proceed with prior row info if status re-fetch fails transiently.
      }

      for (let uIdx = 0; uIdx < pendingTargets.length; uIdx++) {
        const ut = pendingTargets[uIdx];
        const prev = results.get(ut.tabel);
        const current = byName.get(ut.tabel);
        if (current && ut.tabel !== notificationTable && current.lokal === current.badilum) {
          log(`   ${C.green}✓ [${ut.tabel}] Terverifikasi jumlah sudah sama (${fmtNum(current.lokal)}) pada cek tahap ${pass}.${C.reset}`);
          results.set(ut.tabel, { ...prev, state: 'accepted', verifiedAfterTimeout: true });
        } else {
          log(`   ${C.yellow}↻ [${ut.tabel}] Mengulang pengiriman (tahap ${pass}/${maxPasses})...${C.reset}`);
          const retryCtx = { ...resetCtx, skipResetTables: new Set(prev?.didReset ? [ut.tabel] : []) };
          const retried = await processTable(current || ut, uIdx, pendingTargets.length, retryCtx);
          results.set(ut.tabel, { ...retried, didReset: Boolean(prev?.didReset || retried.didReset) });
        }
      }

      const remainingAfter = targets.filter((t) => ['uncertain', 'error'].includes(results.get(t.tabel)?.state));
      if (remainingAfter.length === 0) break;
      if (remainingAfter.length < pendingTargets.length) {
        stagnantPasses = 0;
      } else {
        stagnantPasses++;
        if (stagnantPasses >= 2) {
          log(`${C.yellow}⚠ Retry MIS dihentikan setelah ${stagnantPasses} tahap tanpa progres (${remainingAfter.length} tabel masih gagal).${C.reset}`);
          break;
        }
      }
    }
  }

  const failed = [...results.values()].some(({ state }) => ['error', 'uncertain', 'rejected'].includes(state));
  if (failed) process.exitCode = 1;
  const elapsed = ((Date.now() - startAll) / 1000).toFixed(1);
  if (flags.dryRun) {
    log(`\n${C.brightYellow}✓ DRY-RUN selesai (${elapsed}s).${C.reset} Tidak ada data yang dikirim.`);
    log(`${C.gray}Log tersimpan: ${logFile}${C.reset}`);
    return;
  }

  log(`\n${C.cyan}═══ RINGKASAN HASIL AKHIR (${elapsed}s) ═══${C.reset}`);
  let afterMap;
  try {
    const { rows } = await fetchStatusMap();
    afterMap = new Map(rows.map((row) => [row.tabel, row]));
  } catch (error) {
    process.exitCode = 1;
    log(`${C.yellow}Cek status akhir gagal: ${error.message}${C.reset}`);
  }

  const outcomes = {
    accepted: `${C.green}DITERIMA MIS${C.reset}`,
    rejected: `${C.red}MIS MELAPORKAN GAGAL${C.reset}`,
    uncertain: `${C.yellow}BELUM TERKONFIRMASI${C.reset}`,
    skipped: `${C.gray}DILEWATI${C.reset}`,
    error: `${C.red}PROSES GAGAL${C.reset}`,
  };
  const tableWidth = Math.max('TABEL'.length, ...targets.map((t) => t.tabel.length));
  log(`\n  ${padRight('TABEL', tableWidth)} ${padLeft('LOKAL', 8)}  ${padLeft('SEBELUM', 8)}  ${padLeft('SESUDAH', 8)}  JUMLAH / PENGIRIMAN`);
  for (const t of targets) {
    const after = afterMap?.get(t.tabel);
    const result = results.get(t.tabel);
    const delta = after ? after.lokal - after.badilum : null;
    if (delta === null || (result.didReset && delta !== 0)) process.exitCode = 1;
    const countStatus = delta === null ? 'JUMLAH TIDAK TERSEDIA' : t.tabel === notificationTable ? 'TOTAL TIDAK SEBANDING'
      : delta === 0 ? 'JUMLAH SAMA' : `SELISIH ${delta > 0 ? '+' : ''}${fmtNum(delta)}`;
    const requestStatus = `${result.phase === 'reset' ? 'RESET: ' : ''}${outcomes[result.state]}`;
    const resetWarning = result.didReset && (result.state !== 'accepted' || delta !== 0) ? ' — CEK: tabel sudah di-reset' : '';
    log(`  ${padRight(t.tabel, tableWidth)} ${padLeft(after ? fmtNum(after.lokal) : '-', 8)}  ${padLeft(fmtNum(t.badilum), 8)}  ${padLeft(after ? fmtNum(after.badilum) : '-', 8)}  ${countStatus} / ${requestStatus}${resetWarning}`);
  }
  if (afterMap) {
    const same = [...afterMap.values()].filter((row) => row.lokal === row.badilum).length;
    log(`\n  Jumlah sama: ${same}/${afterMap.size} tabel (bukan verifikasi isi baris).`);
  }
  log(`  ${C.gray}Log file: ${logFile}${C.reset}\n`);
}

main().catch((err) => {
  log(`\n${C.brightRed}[FATAL]${C.reset} ${err.stack || err.message}`);
  process.exitCode = 1;
});
