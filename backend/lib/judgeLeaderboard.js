const FIELDS = ['id', 'perkara_id', 'tahapan_id', 'tanggal_penetapan', 'urutan', 'jabatan_hakim_id',
  'jabatan_hakim_nama', 'hakim_id', 'hakim_nama', 'aktif', 'tanggal_tidak_aktif', 'diganti_oleh_id',
  'nomor_perkara', 'jenis_perkara'];
const PANITERA_FIELDS = ['id', 'perkara_id', 'tahapan_id', 'tanggal_penetapan', 'urutan',
  'panitera_id', 'panitera_nama', 'aktif', 'tanggal_tidak_aktif', 'diganti_oleh_id',
  'jenis_perkara', 'nomor_perkara'];

const VALID_JUDGE_ROLES = ['ketua', 'tunggal', 'anggota1', 'anggota2'];
const VALID_JENIS = ['Pidana', 'Perdata', 'Perikanan', 'Lainnya'];
const VALID_PP_CATEGORIES = ['pidana', 'perdata', 'perikanan', 'lainnya', 'aktif'];

function ensureAssignmentSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS hakim_assignment (
    id INTEGER PRIMARY KEY, perkara_id INTEGER NOT NULL, tahapan_id INTEGER,
    tanggal_penetapan TEXT, urutan INTEGER, jabatan_hakim_id INTEGER, jabatan_hakim_nama TEXT,
    hakim_id INTEGER, hakim_nama TEXT, aktif TEXT, tanggal_tidak_aktif TEXT, diganti_oleh_id INTEGER,
    nomor_perkara TEXT, jenis_perkara TEXT);
    CREATE INDEX IF NOT EXISTS hakim_assignment_date ON hakim_assignment(tanggal_penetapan);
    CREATE TABLE IF NOT EXISTS hakim_assignment_sync (id INTEGER PRIMARY KEY CHECK(id=1), synced_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS panitera_assignment (
    id INTEGER PRIMARY KEY, perkara_id INTEGER NOT NULL, tahapan_id INTEGER,
    tanggal_penetapan TEXT, urutan INTEGER, panitera_id INTEGER, panitera_nama TEXT,
    aktif TEXT, tanggal_tidak_aktif TEXT, diganti_oleh_id INTEGER, jenis_perkara TEXT, nomor_perkara TEXT);
    CREATE INDEX IF NOT EXISTS panitera_assignment_date ON panitera_assignment(tanggal_penetapan);
    CREATE TABLE IF NOT EXISTS panitera_assignment_sync (id INTEGER PRIMARY KEY CHECK(id=1), synced_at TEXT NOT NULL);`);

  const hakimCols = db.prepare('PRAGMA table_info(hakim_assignment)').all();
  if (!hakimCols.some(c => c.name === 'nomor_perkara')) {
    db.exec('ALTER TABLE hakim_assignment ADD COLUMN nomor_perkara TEXT');
  }
  if (!hakimCols.some(c => c.name === 'jenis_perkara')) {
    db.exec('ALTER TABLE hakim_assignment ADD COLUMN jenis_perkara TEXT');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS hakim_assignment_perkara_id ON hakim_assignment(perkara_id);
    CREATE INDEX IF NOT EXISTS hakim_assignment_nomor ON hakim_assignment(nomor_perkara);`);

  const ppCols = db.prepare('PRAGMA table_info(panitera_assignment)').all();
  if (!ppCols.some(c => c.name === 'jenis_perkara')) {
    db.exec('ALTER TABLE panitera_assignment ADD COLUMN jenis_perkara TEXT');
  }
  if (!ppCols.some(c => c.name === 'nomor_perkara')) {
    db.exec('ALTER TABLE panitera_assignment ADD COLUMN nomor_perkara TEXT');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS panitera_assignment_perkara_id ON panitera_assignment(perkara_id);
    CREATE INDEX IF NOT EXISTS panitera_assignment_nomor ON panitera_assignment(nomor_perkara);`);
}

function inferJenisFromNomor(nomor) {
  const upper = String(nomor || '').toUpperCase();
  if (!upper) return null;
  if (upper.includes('PRK')) return 'Perikanan';
  if (upper.includes('/PDT')) return 'Perdata';
  if (upper.includes('/PID')) return 'Pidana';
  return 'Lainnya';
}

// Called inside the full-sync transaction: never replace the cache on a partial/detail read.
function replaceAssignments(db, rows, caseMetaByPerkaraId = null) {
  if (!Array.isArray(rows)) throw new Error('Snapshot hakim tidak valid');
  db.prepare('DELETE FROM hakim_assignment').run();
  const insert = db.prepare(`INSERT OR IGNORE INTO hakim_assignment (${FIELDS.join(',')}) VALUES (${FIELDS.map(() => '?').join(',')})`);
  const seen = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(Number(row.id)) || Number(row.id) <= 0 || !Number.isSafeInteger(Number(row.perkara_id)) || Number(row.perkara_id) <= 0) throw new Error('Identitas assignment tidak valid');
    const meta = caseMetaByPerkaraId?.get(String(row.perkara_id)) || null;
    const nomorPerkara = row.nomor_perkara ?? meta?.nomor_perkara ?? null;
    const jenisPerkara = row.jenis_perkara ?? meta?.jenis_perkara ?? inferJenisFromNomor(nomorPerkara);
    const values = FIELDS.map(key => {
      if (key === 'nomor_perkara') return nomorPerkara;
      if (key === 'jenis_perkara') return jenisPerkara;
      return row[key] ?? null;
    });
    const encoded = JSON.stringify(values);
    const id = Number(row.id);
    if (seen.has(id)) {
      if (seen.get(id) !== encoded) throw new Error('Assignment duplikat bertentangan');
      continue;
    }
    seen.set(id, encoded);
    insert.run(...values);
  }
  db.prepare('INSERT OR REPLACE INTO hakim_assignment_sync (id,synced_at) VALUES (1,?)').run(new Date().toISOString());
}

function replacePaniteraAssignments(db, rows, jenisByPerkaraId = null, caseMetaByPerkaraId = null) {
  if (!Array.isArray(rows)) throw new Error('Snapshot panitera tidak valid');
  db.prepare('DELETE FROM panitera_assignment').run();
  const insert = db.prepare(`INSERT OR IGNORE INTO panitera_assignment (${PANITERA_FIELDS.join(',')}) VALUES (${PANITERA_FIELDS.map(() => '?').join(',')})`);
  const seen = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(Number(row.id)) || Number(row.id) <= 0 || !Number.isSafeInteger(Number(row.perkara_id)) || Number(row.perkara_id) <= 0) {
      throw new Error('Identitas assignment tidak valid');
    }
    const meta = caseMetaByPerkaraId?.get(String(row.perkara_id)) || null;
    const nomorPerkara = row.nomor_perkara ?? meta?.nomor_perkara ?? null;
    const jenisPerkara = row.jenis_perkara ?? jenisByPerkaraId?.get(String(row.perkara_id)) ?? meta?.jenis_perkara ?? inferJenisFromNomor(nomorPerkara);
    const values = PANITERA_FIELDS.map(key => {
      if (key === 'jenis_perkara') return jenisPerkara;
      if (key === 'nomor_perkara') return nomorPerkara;
      return row[key] ?? null;
    });
    const encoded = JSON.stringify(values);
    const id = Number(row.id);
    if (seen.has(id)) {
      if (seen.get(id) !== encoded) throw new Error('Assignment duplikat bertentangan');
      continue;
    }
    seen.set(id, encoded);
    insert.run(...values);
  }
  db.prepare('INSERT OR REPLACE INTO panitera_assignment_sync (id,synced_at) VALUES (1,?)').run(new Date().toISOString());
}

function parseLeaderboardPeriod(query = {}, now = new Date()) {
  const period = query.period ?? 'monthly';
  const year = query.year ?? now.getFullYear();
  const month = query.month ?? now.getMonth() + 1;
  if (!['monthly', 'yearly'].includes(period) || !/^\d{4}$/.test(String(year)) || Number(year) < 1000 || Number(year) > 9998 || !/^\d{1,2}$/.test(String(month)) || Number(month) < 1 || Number(month) > 12) {
    throw new Error('Invalid leaderboard period');
  }
  const y = Number(year), m = Number(month);
  const iso = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  const start = iso(y, period === 'yearly' ? 1 : m);
  const end = period === 'yearly' ? iso(y + 1, 1) : iso(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
  return { period, y, m, start, end };
}

function getPreviousPeriodRange({ period, y, m }) {
  const iso = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  if (period === 'yearly') {
    const py = y - 1;
    return { period, year: py, month: null, start: iso(py, 1), end: iso(y, 1), label: `vs ${py}` };
  }
  const pm = m === 1 ? 12 : m - 1;
  const py = m === 1 ? y - 1 : y;
  return { period, year: py, month: pm, start: iso(py, pm), end: iso(y, m), label: 'vs bln lalu' };
}

function parseJenisFilter(raw) {
  const text = String(raw || '').trim();
  if (!text || text.toLowerCase() === 'semua' || text.toLowerCase() === 'all') return null;
  const found = VALID_JENIS.find(j => j.toLowerCase() === text.toLowerCase());
  return found || null;
}

function parseBoolFlag(raw) {
  return raw === true || raw === '1' || raw === 1 || String(raw || '').toLowerCase() === 'true';
}

function parsePositiveId(raw, label) {
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`Invalid ${label}`);
  }
  return num;
}

function hasPerkaraTable(db) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='perkara'").get());
}

function loadPerkaraByNomor(db, nomorSet) {
  const map = new Map();
  if (!nomorSet.size || !hasPerkaraTable(db)) return map;
  const nomors = [...nomorSet].filter(Boolean);
  const stmt = db.prepare(`SELECT id, nomor_perkara, jenis_perkara, tahun_masuk, sipp_klasifikasi, para_pihak,
    sipp_status, sipp_lama_proses, sipp_tanggal_register, tanggal_putus
    FROM perkara WHERE nomor_perkara = ?`);
  for (const nomor of nomors) {
    const row = stmt.get(nomor);
    if (row) map.set(nomor, row);
  }
  return map;
}

function classifyCaseStage(p) {
  if (!p) return null;
  const status = String(p.sipp_status || '').trim();
  if (/banding|kasasi|\bpk\b|peninjauan kembali/i.test(status)) return 'appeal';
  if (Number(p.tahun_masuk) < 2016) return 'finalized';
  if (status === 'Minutasi' || status === 'Putusan' || Boolean(p.tanggal_putus)) return 'finalized';
  return 'running';
}

function isCaseActiveFromPerkara(p) {
  const stage = classifyCaseStage(p);
  if (stage === null) return null;
  return stage === 'running';
}

function computeCaseAgeDays(p, now = new Date()) {
  if (!p) return null;
  const match = String(p.sipp_lama_proses || '').match(/(\d+)\s*hari/i);
  if (match) return Number(match[1]);
  const stage = classifyCaseStage(p);
  if (stage === 'running' && p.sipp_tanggal_register) {
    const reg = new Date(p.sipp_tanggal_register);
    if (Number.isFinite(reg.getTime())) {
      return Math.max(0, Math.floor((now.getTime() - reg.getTime()) / 86400000));
    }
  }
  return null;
}

function buildSparklineBuckets(period, y, m) {
  const endMonth = period === 'yearly' ? 12 : m;
  const buckets = [];
  for (let i = 5; i >= 0; i--) {
    let bm = endMonth - i;
    let by = y;
    while (bm <= 0) { bm += 12; by -= 1; }
    const nextM = bm === 12 ? 1 : bm + 1;
    const nextY = bm === 12 ? by + 1 : by;
    buckets.push({
      start: `${by}-${String(bm).padStart(2, '0')}-01`,
      end: `${nextY}-${String(nextM).padStart(2, '0')}-01`
    });
  }
  return buckets;
}

function computeSummary(data, countedRows) {
  const totalPeople = data.length;
  const totals = data.map(item => Number(item.total || 0));
  const sumTotals = totals.reduce((acc, n) => acc + n, 0);
  const maxPerPerson = totalPeople ? Math.max(...totals) : 0;
  const minPerPerson = totalPeople ? Math.min(...totals) : 0;
  const avgPerPerson = totalPeople ? Number((sumTotals / totalPeople).toFixed(1)) : 0;
  const spreadRatio = totalPeople > 1 && minPerPerson > 0
    ? Number((maxPerPerson / minPerPerson).toFixed(2))
    : null;
  let spreadLabel = '—';
  if (totalPeople === 1) spreadLabel = 'Tunggal';
  else if (totalPeople > 1) {
    if (maxPerPerson - minPerPerson <= 2 || (spreadRatio !== null && spreadRatio <= 1.35)) spreadLabel = 'Merata';
    else if (spreadRatio !== null && spreadRatio <= 2.0) spreadLabel = 'Cukup Merata';
    else spreadLabel = 'Perlu Pemerataan';
  }
  return {
    total_people: totalPeople,
    total_assignments: countedRows,
    sum_person_cases: sumTotals,
    avg_per_person: avgPerPerson,
    max_per_person: maxPerPerson,
    min_per_person: minPerPerson,
    spread_ratio: spreadRatio,
    spread_label: spreadLabel
  };
}

// Verified SIPP PN semantics: member order 2/3, not guessed zero/one-based ranks.
function assignmentRole(row) {
  const name = String(row.jabatan_hakim_nama || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const id = Number(row.jabatan_hakim_id);
  const order = Number(row.urutan);
  if (id === 1 && name === 'hakim ketua' && order === 1) return 'ketua';
  if (id === 3 && name === 'hakim tunggal' && order === 1) return 'tunggal';
  if (id === 2 && name === 'hakim anggota' && order === 2) return 'anggota1';
  if (id === 2 && name === 'hakim anggota' && order === 3) return 'anggota2';
  return null;
}

function pickPreferredJudgeName(currentName, nextName) {
  const a = String(currentName || '').trim();
  const b = String(nextName || '').trim();
  if (!a) return b;
  if (!b) return a;
  // Strongly prefer spellings that include academic titles (comma + dot / degree) over bare uppercase names.
  const score = s => {
    const hasComma = /,/.test(s) ? 10 : 0;
    const hasCommaSpace = /, /.test(s) ? 3 : 0;
    const hasTitle = /\b(S\.?H\.?|M\.?H\.?|M\.?Si\.?|M\.?Hum\.?|LL\.?M\.?|A\.?Pi\.?|S\.?E\.?|M\.?M\.?|Dr\.?|Ir\.)/i.test(s) ? 8 : 0;
    const hasMixedCase = /[a-z]/.test(s.split(',')[0] || '') ? 2 : 0;
    return hasComma + hasCommaSpace + hasTitle + hasMixedCase + (s.length / 1000);
  };
  return score(b) >= score(a) ? b : a;
}

function getEffectiveJenis(row) {
  return String(row.jenis_perkara || inferJenisFromNomor(row.nomor_perkara) || '').trim();
}

function getJudgeLeaderboard(db, query = {}, now = new Date()) {
  const { period, y, m, start, end } = parseLeaderboardPeriod(query, now);
  const prevRange = getPreviousPeriodRange({ period, y, m });
  const jenisFilter = parseJenisFilter(query.jenis);
  const activeOnly = parseBoolFlag(query.active_only);

  const all = db.prepare('SELECT * FROM hakim_assignment ORDER BY tanggal_penetapan,id').all();
  // Pre-scan all history so a bare current-month row still displays the judge's full titled name from SIPP.
  const bestNameByJudgeId = new Map();
  for (const row of all) {
    if (!row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    bestNameByJudgeId.set(row.hakim_id, pickPreferredJudgeName(bestNameByJudgeId.get(row.hakim_id), row.hakim_nama));
  }

  const filterRow = row => {
    if (activeOnly && String(row.aktif || '').toUpperCase() !== 'Y') return false;
    if (jenisFilter && getEffectiveJenis(row) !== jenisFilter) return false;
    return true;
  };

  const rows = all.filter(row => row.tanggal_penetapan >= start && row.tanggal_penetapan < end && filterRow(row));
  const prevRows = all.filter(row => row.tanggal_penetapan >= prevRange.start && row.tanggal_penetapan < prevRange.end && filterRow(row));

  const judges = new Map(), unknown = new Map(), uniqueCases = new Set();
  const judgeCaseMeta = new Map();
  const nomorSet = new Set();
  let counted = 0, missingJudge = 0;

  for (const row of rows) {
    const role = assignmentRole(row);
    if (!role) {
      const key = JSON.stringify([row.jabatan_hakim_id, row.jabatan_hakim_nama, row.urutan]);
      if (!unknown.has(key)) unknown.set(key, {jabatan_hakim_id:row.jabatan_hakim_id,jabatan_hakim_nama:row.jabatan_hakim_nama,urutan:row.urutan,rows:0});
      unknown.get(key).rows++;
      continue;
    }
    if (!row.hakim_id || !String(row.hakim_nama || '').trim()) { missingJudge++; continue; }
    counted++;
    uniqueCases.add(row.perkara_id);
    if (row.nomor_perkara) nomorSet.add(row.nomor_perkara);
    if (!judges.has(row.hakim_id)) {
      judges.set(row.hakim_id, {
        hakim_id: row.hakim_id,
        hakim_nama: bestNameByJudgeId.get(row.hakim_id) || row.hakim_nama,
        ketua: new Set(), tunggal: new Set(), anggota1: new Set(), anggota2: new Set(), total: new Set()
      });
      judgeCaseMeta.set(row.hakim_id, new Map());
    }
    const judge = judges.get(row.hakim_id);
    judge.hakim_nama = bestNameByJudgeId.get(row.hakim_id) || pickPreferredJudgeName(judge.hakim_nama, row.hakim_nama);
    judge[role].add(row.perkara_id);
    judge.total.add(row.perkara_id);

    const caseMap = judgeCaseMeta.get(row.hakim_id);
    const existing = caseMap.get(row.perkara_id) || { nomor_perkara: null, hasActive: false };
    if (row.nomor_perkara) existing.nomor_perkara = row.nomor_perkara;
    if (String(row.aktif || '').toUpperCase() === 'Y') existing.hasActive = true;
    caseMap.set(row.perkara_id, existing);
  }

  const prevByJudge = new Map();
  const prevUniqueCases = new Set();
  for (const row of prevRows) {
    if (!assignmentRole(row) || !row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    prevUniqueCases.add(row.perkara_id);
    if (!prevByJudge.has(row.hakim_id)) prevByJudge.set(row.hakim_id, new Set());
    prevByJudge.get(row.hakim_id).add(row.perkara_id);
  }

  // Build 6-month sparkline buckets per judge (respecting filterRow).
  const sparkBuckets = buildSparklineBuckets(period, y, m);
  const sparkSetsByJudge = new Map();
  for (const row of all) {
    if (!row.tanggal_penetapan || !assignmentRole(row) || !row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    if (!filterRow(row)) continue;
    const bIdx = sparkBuckets.findIndex(b => row.tanggal_penetapan >= b.start && row.tanggal_penetapan < b.end);
    if (bIdx === -1) continue;
    if (!sparkSetsByJudge.has(row.hakim_id)) {
      sparkSetsByJudge.set(row.hakim_id, sparkBuckets.map(() => new Set()));
    }
    sparkSetsByJudge.get(row.hakim_id)[bIdx].add(row.perkara_id);
  }
  const sparklines = {};
  for (const [judgeId, sets] of sparkSetsByJudge.entries()) {
    sparklines[String(judgeId)] = sets.map(s => s.size);
  }

  // Always compute replaced-only unique cases per judge across period (ignoring active_only).
  const allJudgePeriodMeta = new Map();
  for (const row of all) {
    if (!(row.tanggal_penetapan >= start && row.tanggal_penetapan < end)) continue;
    if (!assignmentRole(row) || !row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    if (jenisFilter && getEffectiveJenis(row) !== jenisFilter) continue;
    if (!allJudgePeriodMeta.has(row.hakim_id)) allJudgePeriodMeta.set(row.hakim_id, new Map());
    const map = allJudgePeriodMeta.get(row.hakim_id);
    if (String(row.aktif || '').toUpperCase() === 'Y') map.set(row.perkara_id, true);
    else if (!map.has(row.perkara_id)) map.set(row.perkara_id, false);
  }
  const replacedOnlyCounts = {};
  for (const [judgeId, map] of allJudgePeriodMeta.entries()) {
    let count = 0;
    for (const hasActive of map.values()) if (!hasActive) count++;
    replacedOnlyCounts[String(judgeId)] = count;
  }

  const perkaraMap = loadPerkaraByNomor(db, nomorSet);
  const caseProgress = {};
  const previousTotals = {};
  for (const [judgeId, caseMap] of judgeCaseMeta.entries()) {
    let active = 0, finalized = 0, replaced = 0, linked = 0;
    for (const meta of caseMap.values()) {
      if (!meta.hasActive) replaced++;
      const p = meta.nomor_perkara ? perkaraMap.get(meta.nomor_perkara) : null;
      if (p) {
        linked++;
        if (isCaseActiveFromPerkara(p)) active++;
        else finalized++;
      }
    }
    caseProgress[String(judgeId)] = { active, finalized, replaced, linked };
    previousTotals[String(judgeId)] = prevByJudge.get(judgeId)?.size || 0;
  }

  const data = [...judges.values()].map(judge => ({
    hakim_id: judge.hakim_id,
    hakim_nama: judge.hakim_nama,
    ketua: judge.ketua.size,
    tunggal: judge.tunggal.size,
    anggota1: judge.anggota1.size,
    anggota2: judge.anggota2.size,
    total: judge.total.size
  }));
  data.sort((a, b) =>
    (b.total - a.total) ||
    (b.ketua - a.ketua) ||
    (b.tunggal - a.tunggal) ||
    (b.anggota1 - a.anggota1) ||
    ((caseProgress[String(b.hakim_id)]?.active || 0) - (caseProgress[String(a.hakim_id)]?.active || 0)) ||
    a.hakim_nama.localeCompare(b.hakim_nama, 'id') ||
    (a.hakim_id - b.hakim_id)
  );
  const summary = {
    ...computeSummary(data, counted),
    total_unique_cases: uniqueCases.size,
    prev_total_unique_cases: prevUniqueCases.size
  };
  const syncedAt = db.prepare('SELECT synced_at FROM hakim_assignment_sync WHERE id=1').get()?.synced_at || null;
  return {
    data,
    date_basis: 'tanggal_penetapan',
    period: { period, year: y, month: period === 'monthly' ? m : null, start, end },
    filters: { jenis: jenisFilter || 'Semua', active_only: activeOnly },
    summary,
    previous_period: { year: prevRange.year, month: prevRange.month, start: prevRange.start, end: prevRange.end, label: prevRange.label },
    previous_totals: previousTotals,
    case_progress: caseProgress,
    replaced_only_counts: replacedOnlyCounts,
    sparklines,
    coverage: {
      synced_at: syncedAt,
      cached_rows: all.length,
      period_rows: rows.length,
      counted_rows: counted,
      missing_judge_rows: missingJudge,
      missing_date_rows: all.filter(r => !r.tanggal_penetapan).length,
      unknown_roles: [...unknown.values()],
      all_pn_stages: true,
      includes_inactive: true
    }
  };
}

function normalizePaniteraKey(rawName, fallbackId) {
  const beforeComma = String(rawName || '').split(',')[0] || '';
  const cleaned = beforeComma
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return cleaned || `id:${fallbackId}`;
}

function pickPreferredPaniteraName(currentName, nextName) {
  const a = String(currentName || '').trim();
  const b = String(nextName || '').trim();
  if (!a) return b;
  if (!b) return a;
  // Strongly prefer spellings with academic titles (comma + space) over cramped/bare names like "HADRY.B".
  const score = s => {
    const hasComma = /,/.test(s) ? 10 : 0;
    const hasCommaSpace = /, /.test(s) ? 3 : 0;
    const hasTitle = /\b(S\.?H\.?|M\.?H\.?|A\.?Md\.?|A\.?B\.?|S\.?E\.?|S\.?Sos\.?)/i.test(s) ? 8 : 0;
    const spacedBase = /\./.test(s) && / /.test(s.split(',')[0] || '') ? 2 : 0;
    return hasComma + hasCommaSpace + hasTitle + spacedBase + (s.length / 1000);
  };
  return score(b) >= score(a) ? b : a;
}

function getPaniteraLeaderboard(db, query = {}, now = new Date()) {
  const { period, y, m, start, end } = parseLeaderboardPeriod(query, now);
  const prevRange = getPreviousPeriodRange({ period, y, m });
  const jenisFilter = parseJenisFilter(query.jenis);
  const activeOnly = parseBoolFlag(query.active_only);

  const all = db.prepare('SELECT * FROM panitera_assignment ORDER BY tanggal_penetapan,id').all();
  const bestNameByClerkKey = new Map();
  for (const row of all) {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    bestNameByClerkKey.set(key, pickPreferredPaniteraName(bestNameByClerkKey.get(key), row.panitera_nama));
  }

  const filterRow = row => {
    if (activeOnly && String(row.aktif || '').toUpperCase() !== 'Y') return false;
    if (jenisFilter && getEffectiveJenis(row) !== jenisFilter) return false;
    return true;
  };

  const rows = all.filter(row => row.tanggal_penetapan >= start && row.tanggal_penetapan < end && filterRow(row));
  const prevRows = all.filter(row => row.tanggal_penetapan >= prevRange.start && row.tanggal_penetapan < prevRange.end && filterRow(row));

  const clerks = new Map(), uniqueCases = new Set();
  const clerkCaseMeta = new Map();
  const nomorSet = new Set();
  let counted = 0, missingClerk = 0;
  for (const row of rows) {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) { missingClerk++; continue; }
    counted++;
    uniqueCases.add(row.perkara_id);
    if (row.nomor_perkara) nomorSet.add(row.nomor_perkara);
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    if (!clerks.has(key)) {
      clerks.set(key, {
        panitera_id: row.panitera_id,
        panitera_nama: bestNameByClerkKey.get(key) || row.panitera_nama,
        pidana: new Set(),
        perdata: new Set(),
        perikanan: new Set(),
        lainnya: new Set(),
        aktif: new Set(),
        total: new Set()
      });
      clerkCaseMeta.set(key, new Map());
    }
    const clerk = clerks.get(key);
    clerk.panitera_nama = bestNameByClerkKey.get(key) || pickPreferredPaniteraName(clerk.panitera_nama, row.panitera_nama);
    const jenis = getEffectiveJenis(row);
    if (jenis === 'Pidana') clerk.pidana.add(row.perkara_id);
    else if (jenis === 'Perdata') clerk.perdata.add(row.perkara_id);
    else if (jenis === 'Perikanan') clerk.perikanan.add(row.perkara_id);
    else clerk.lainnya.add(row.perkara_id);
    if (String(row.aktif || '').toUpperCase() === 'Y') clerk.aktif.add(row.perkara_id);
    clerk.total.add(row.perkara_id);

    const caseMap = clerkCaseMeta.get(key);
    const existing = caseMap.get(row.perkara_id) || { nomor_perkara: null, hasActive: false };
    if (row.nomor_perkara) existing.nomor_perkara = row.nomor_perkara;
    if (String(row.aktif || '').toUpperCase() === 'Y') existing.hasActive = true;
    caseMap.set(row.perkara_id, existing);
  }

  const prevByClerkKey = new Map();
  const prevUniqueCases = new Set();
  for (const row of prevRows) {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    prevUniqueCases.add(row.perkara_id);
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    if (!prevByClerkKey.has(key)) prevByClerkKey.set(key, new Set());
    prevByClerkKey.get(key).add(row.perkara_id);
  }

  // Build 6-month sparkline buckets per clerk (respecting filterRow).
  const sparkBuckets = buildSparklineBuckets(period, y, m);
  const sparkSetsByClerkKey = new Map();
  for (const row of all) {
    if (!row.tanggal_penetapan || !row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    if (!filterRow(row)) continue;
    const bIdx = sparkBuckets.findIndex(b => row.tanggal_penetapan >= b.start && row.tanggal_penetapan < b.end);
    if (bIdx === -1) continue;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    if (!sparkSetsByClerkKey.has(key)) {
      sparkSetsByClerkKey.set(key, sparkBuckets.map(() => new Set()));
    }
    sparkSetsByClerkKey.get(key)[bIdx].add(row.perkara_id);
  }

  // Always compute replaced-only unique cases per clerk across period (ignoring active_only).
  const allClerkPeriodMeta = new Map();
  for (const row of all) {
    if (!(row.tanggal_penetapan >= start && row.tanggal_penetapan < end)) continue;
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    if (jenisFilter && getEffectiveJenis(row) !== jenisFilter) continue;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    if (!allClerkPeriodMeta.has(key)) allClerkPeriodMeta.set(key, new Map());
    const map = allClerkPeriodMeta.get(key);
    if (String(row.aktif || '').toUpperCase() === 'Y') map.set(row.perkara_id, true);
    else if (!map.has(row.perkara_id)) map.set(row.perkara_id, false);
  }

  const perkaraMap = loadPerkaraByNomor(db, nomorSet);
  const caseProgress = {};
  const previousTotals = {};
  const replacedOnlyCounts = {};
  const sparklines = {};
  for (const [key, clerk] of clerks.entries()) {
    const caseMap = clerkCaseMeta.get(key);
    let active = 0, finalized = 0, replaced = 0, linked = 0;
    for (const meta of caseMap.values()) {
      if (!meta.hasActive) replaced++;
      const p = meta.nomor_perkara ? perkaraMap.get(meta.nomor_perkara) : null;
      if (p) {
        linked++;
        if (isCaseActiveFromPerkara(p)) active++;
        else finalized++;
      }
    }
    caseProgress[String(clerk.panitera_id)] = { active, finalized, replaced, linked };
    previousTotals[String(clerk.panitera_id)] = prevByClerkKey.get(key)?.size || 0;
    const spSets = sparkSetsByClerkKey.get(key);
    sparklines[String(clerk.panitera_id)] = spSets ? spSets.map(s => s.size) : sparkBuckets.map(() => 0);
    let repOnly = 0;
    const periodMap = allClerkPeriodMeta.get(key);
    if (periodMap) for (const hasActive of periodMap.values()) if (!hasActive) repOnly++;
    replacedOnlyCounts[String(clerk.panitera_id)] = repOnly;
  }

  const data = [...clerks.values()].map(clerk => ({
    panitera_id: clerk.panitera_id,
    panitera_nama: clerk.panitera_nama,
    pidana: clerk.pidana.size,
    perdata: clerk.perdata.size,
    perikanan: clerk.perikanan.size,
    lainnya: clerk.lainnya.size,
    aktif: clerk.aktif.size,
    total: clerk.total.size
  }));
  data.sort((a, b) =>
    (b.total - a.total) ||
    ((caseProgress[String(b.panitera_id)]?.active || 0) - (caseProgress[String(a.panitera_id)]?.active || 0)) ||
    (b.aktif - a.aktif) ||
    a.panitera_nama.localeCompare(b.panitera_nama, 'id') ||
    (a.panitera_id - b.panitera_id)
  );
  const summary = {
    ...computeSummary(data, counted),
    total_unique_cases: uniqueCases.size,
    prev_total_unique_cases: prevUniqueCases.size
  };
  const syncedAt = db.prepare('SELECT synced_at FROM panitera_assignment_sync WHERE id=1').get()?.synced_at || null;
  return {
    data,
    date_basis: 'tanggal_penetapan',
    period: { period, year: y, month: period === 'monthly' ? m : null, start, end },
    filters: { jenis: jenisFilter || 'Semua', active_only: activeOnly },
    summary,
    previous_period: { year: prevRange.year, month: prevRange.month, start: prevRange.start, end: prevRange.end, label: prevRange.label },
    previous_totals: previousTotals,
    case_progress: caseProgress,
    replaced_only_counts: replacedOnlyCounts,
    sparklines,
    coverage: {
      synced_at: syncedAt,
      cached_rows: all.length,
      period_rows: rows.length,
      counted_rows: counted,
      missing_clerk_rows: missingClerk,
      missing_date_rows: all.filter(r => !r.tanggal_penetapan).length,
      all_pn_stages: true,
      includes_inactive: true
    }
  };
}

function buildMajelisMap(allHakim, allPanitera, bestJudgeNames, bestClerkNames, targetPerkaraIds) {
  const majelisMap = new Map();
  const ensure = id => {
    if (!majelisMap.has(id)) {
      majelisMap.set(id, { ketua: null, tunggal: null, anggota1: null, anggota2: null, panitera: null });
    }
    return majelisMap.get(id);
  };
  const assignJudge = (entry, role, name, id, isActive) => {
    if (!role || !name) return;
    if (!entry[role] || (isActive && !entry[role].aktif)) {
      entry[role] = { name, id: id ?? null, aktif: isActive };
    }
  };
  for (const row of allHakim) {
    if (!targetPerkaraIds.has(row.perkara_id)) continue;
    const role = assignmentRole(row);
    if (!role || !row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    const name = bestJudgeNames.get(row.hakim_id) || row.hakim_nama;
    assignJudge(ensure(row.perkara_id), role, name, row.hakim_id, String(row.aktif || '').toUpperCase() === 'Y');
  }
  for (const row of allPanitera) {
    if (!targetPerkaraIds.has(row.perkara_id)) continue;
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    const name = bestClerkNames.get(key) || row.panitera_nama;
    const entry = ensure(row.perkara_id);
    const isActive = String(row.aktif || '').toUpperCase() === 'Y';
    if (!entry.panitera || (isActive && !entry.panitera.aktif)) {
      entry.panitera = { name, id: row.panitera_id ?? null, aktif: isActive };
    }
  }
  // Flatten to plain { names, ids } for clean UI consumption and cross-jump navigation.
  const result = new Map();
  for (const [id, entry] of majelisMap.entries()) {
    result.set(id, {
      names: {
        ketua: entry.ketua?.name || null,
        tunggal: entry.tunggal?.name || null,
        anggota1: entry.anggota1?.name || null,
        anggota2: entry.anggota2?.name || null,
        panitera: entry.panitera?.name || null
      },
      ids: {
        ketua: entry.ketua?.id ?? null,
        tunggal: entry.tunggal?.id ?? null,
        anggota1: entry.anggota1?.id ?? null,
        anggota2: entry.anggota2?.id ?? null,
        panitera: entry.panitera?.id ?? null
      }
    });
  }
  return result;
}

function getJudgeLeaderboardCases(db, query = {}, now = new Date()) {
  const { period, y, m, start, end } = parseLeaderboardPeriod(query, now);
  const hakimId = parsePositiveId(query.hakim_id, 'hakim_id');
  const rawRole = String(query.role || 'all').trim().toLowerCase();
  const roleFilter = (VALID_JUDGE_ROLES.includes(rawRole) || rawRole === 'replaced') ? rawRole : 'all';
  const jenisFilter = parseJenisFilter(query.jenis);
  const activeOnly = parseBoolFlag(query.active_only);
  const statusFilter = ['active', 'finalized'].includes(String(query.status || '').toLowerCase())
    ? String(query.status).toLowerCase()
    : 'all';

  const allHakim = db.prepare('SELECT * FROM hakim_assignment ORDER BY tanggal_penetapan,id').all();
  const allPanitera = db.prepare('SELECT * FROM panitera_assignment ORDER BY tanggal_penetapan,id').all();

  const bestJudgeNames = new Map();
  for (const row of allHakim) {
    if (!row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    bestJudgeNames.set(row.hakim_id, pickPreferredJudgeName(bestJudgeNames.get(row.hakim_id), row.hakim_nama));
  }
  const bestClerkNames = new Map();
  for (const row of allPanitera) {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    bestClerkNames.set(key, pickPreferredPaniteraName(bestClerkNames.get(key), row.panitera_nama));
  }

  // Always collect all period rows for this judge so counts.replaced & role='replaced' stay accurate.
  const matchedRows = allHakim.filter(row => {
    if (Number(row.hakim_id) !== hakimId) return false;
    if (!(row.tanggal_penetapan >= start && row.tanggal_penetapan < end)) return false;
    if (!assignmentRole(row)) return false;
    if (jenisFilter && getEffectiveJenis(row) !== jenisFilter) return false;
    return true;
  });

  const caseGroups = new Map();
  const nomorSet = new Set();
  for (const row of matchedRows) {
    const role = assignmentRole(row);
    if (!caseGroups.has(row.perkara_id)) {
      caseGroups.set(row.perkara_id, {
        perkara_id: row.perkara_id,
        nomor_perkara: row.nomor_perkara || null,
        jenis_perkara: getEffectiveJenis(row) || null,
        tanggal_penetapan: row.tanggal_penetapan || null,
        roles: new Set(),
        activeRoles: new Set(),
        hasActive: false,
        tanggal_tidak_aktif: null
      });
    }
    const group = caseGroups.get(row.perkara_id);
    if (!group.nomor_perkara && row.nomor_perkara) group.nomor_perkara = row.nomor_perkara;
    if (!group.jenis_perkara && getEffectiveJenis(row)) group.jenis_perkara = getEffectiveJenis(row);
    if (row.tanggal_penetapan && (!group.tanggal_penetapan || row.tanggal_penetapan < group.tanggal_penetapan)) {
      group.tanggal_penetapan = row.tanggal_penetapan;
    }
    group.roles.add(role);
    if (String(row.aktif || '').toUpperCase() === 'Y') {
      group.hasActive = true;
      group.activeRoles.add(role);
    }
    if (row.tanggal_tidak_aktif && !group.tanggal_tidak_aktif) group.tanggal_tidak_aktif = row.tanggal_tidak_aktif;
    if (group.nomor_perkara) nomorSet.add(group.nomor_perkara);
  }

  const perkaraMap = loadPerkaraByNomor(db, nomorSet);
  const majelisMap = buildMajelisMap(allHakim, allPanitera, bestJudgeNames, bestClerkNames, new Set(caseGroups.keys()));

  let linkedCount = 0;
  const counts = { all: 0, ketua: 0, tunggal: 0, anggota1: 0, anggota2: 0, active: 0, finalized: 0, replaced: 0 };
  const allItems = [];
  for (const group of caseGroups.values()) {
    const p = group.nomor_perkara ? perkaraMap.get(group.nomor_perkara) : null;
    if (p) linkedCount++;
    const caseStage = p ? classifyCaseStage(p) : null;
    const isActive = p ? caseStage === 'running' : null;
    const isReplaced = !group.hasActive;
    const effectiveRoles = activeOnly && !isReplaced ? group.activeRoles : group.roles;
    const rolesArr = VALID_JUDGE_ROLES.filter(r => effectiveRoles.has(r));

    if (isReplaced) counts.replaced++;
    if (!activeOnly || !isReplaced) {
      counts.all++;
      for (const r of rolesArr) counts[r]++;
      if (isActive === true) counts.active++;
      else if (isActive === false) counts.finalized++;
    }

    const mInfo = majelisMap.get(group.perkara_id);
    allItems.push({
      perkara_id: group.perkara_id,
      local_id: p?.id ?? null,
      nomor_perkara: p?.nomor_perkara || group.nomor_perkara || null,
      jenis_perkara: p?.jenis_perkara || group.jenis_perkara || inferJenisFromNomor(group.nomor_perkara) || 'Lainnya',
      klasifikasi: p?.sipp_klasifikasi || null,
      para_pihak: p?.para_pihak || null,
      sipp_status: p?.sipp_status || null,
      sipp_lama_proses: p?.sipp_lama_proses || null,
      tanggal_register: p?.sipp_tanggal_register || null,
      tanggal_putus: p?.tanggal_putus || null,
      case_stage: caseStage,
      age_days: computeCaseAgeDays(p, now),
      is_active: isActive,
      tanggal_penetapan: group.tanggal_penetapan,
      roles: rolesArr,
      aktif: group.hasActive ? 'Y' : 'T',
      tanggal_tidak_aktif: group.hasActive ? null : group.tanggal_tidak_aktif,
      replaced: isReplaced,
      majelis: mInfo?.names || { ketua: null, tunggal: null, anggota1: null, anggota2: null, panitera: null },
      majelis_ids: mInfo?.ids || { ketua: null, tunggal: null, anggota1: null, anggota2: null, panitera: null }
    });
  }

  const filtered = allItems.filter(item => {
    if (roleFilter === 'replaced') {
      if (!item.replaced) return false;
    } else {
      if (activeOnly && item.replaced) return false;
      if (roleFilter !== 'all' && !item.roles.includes(roleFilter)) return false;
    }
    if (statusFilter === 'active' && item.is_active !== true) return false;
    if (statusFilter === 'finalized' && item.is_active !== false) return false;
    return true;
  });

  filtered.sort((a, b) =>
    String(b.tanggal_penetapan || '').localeCompare(String(a.tanggal_penetapan || '')) ||
    String(b.nomor_perkara || '').localeCompare(String(a.nomor_perkara || ''), 'id') ||
    (b.perkara_id - a.perkara_id)
  );

  const syncedAt = db.prepare('SELECT synced_at FROM hakim_assignment_sync WHERE id=1').get()?.synced_at || null;
  return {
    hakim: {
      hakim_id: hakimId,
      hakim_nama: bestJudgeNames.get(hakimId) || `Hakim #${hakimId}`
    },
    period: { period, year: y, month: period === 'monthly' ? m : null, start, end },
    filters: { role: roleFilter, jenis: jenisFilter || 'Semua', active_only: activeOnly, status: statusFilter },
    counts,
    linked_count: linkedCount,
    synced_at: syncedAt,
    cases: filtered
  };
}

function getPaniteraLeaderboardCases(db, query = {}, now = new Date()) {
  const { period, y, m, start, end } = parseLeaderboardPeriod(query, now);
  const paniteraId = parsePositiveId(query.panitera_id, 'panitera_id');
  const rawCat = String(query.category || 'all').trim().toLowerCase();
  const categoryFilter = (VALID_PP_CATEGORIES.includes(rawCat) || rawCat === 'replaced') ? rawCat : 'all';
  const activeOnly = parseBoolFlag(query.active_only);
  const statusFilter = ['active', 'finalized'].includes(String(query.status || '').toLowerCase())
    ? String(query.status).toLowerCase()
    : 'all';

  const allHakim = db.prepare('SELECT * FROM hakim_assignment ORDER BY tanggal_penetapan,id').all();
  const allPanitera = db.prepare('SELECT * FROM panitera_assignment ORDER BY tanggal_penetapan,id').all();

  const bestJudgeNames = new Map();
  for (const row of allHakim) {
    if (!row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    bestJudgeNames.set(row.hakim_id, pickPreferredJudgeName(bestJudgeNames.get(row.hakim_id), row.hakim_nama));
  }
  const bestClerkNames = new Map();
  let targetKey = null;
  for (const row of allPanitera) {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    bestClerkNames.set(key, pickPreferredPaniteraName(bestClerkNames.get(key), row.panitera_nama));
    if (Number(row.panitera_id) === paniteraId) targetKey = key;
  }

  // Always collect all period rows for this clerk so counts.replaced & category='replaced' stay accurate.
  const matchedRows = allPanitera.filter(row => {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) return false;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    const samePerson = targetKey ? key === targetKey : Number(row.panitera_id) === paniteraId;
    if (!samePerson) return false;
    if (!(row.tanggal_penetapan >= start && row.tanggal_penetapan < end)) return false;
    return true;
  });

  const caseGroups = new Map();
  const nomorSet = new Set();
  for (const row of matchedRows) {
    if (!caseGroups.has(row.perkara_id)) {
      caseGroups.set(row.perkara_id, {
        perkara_id: row.perkara_id,
        nomor_perkara: row.nomor_perkara || null,
        jenis_perkara: getEffectiveJenis(row) || null,
        tanggal_penetapan: row.tanggal_penetapan || null,
        hasActive: false,
        tanggal_tidak_aktif: null
      });
    }
    const group = caseGroups.get(row.perkara_id);
    if (!group.nomor_perkara && row.nomor_perkara) group.nomor_perkara = row.nomor_perkara;
    if (!group.jenis_perkara && getEffectiveJenis(row)) group.jenis_perkara = getEffectiveJenis(row);
    if (row.tanggal_penetapan && (!group.tanggal_penetapan || row.tanggal_penetapan < group.tanggal_penetapan)) {
      group.tanggal_penetapan = row.tanggal_penetapan;
    }
    if (String(row.aktif || '').toUpperCase() === 'Y') group.hasActive = true;
    if (row.tanggal_tidak_aktif && !group.tanggal_tidak_aktif) group.tanggal_tidak_aktif = row.tanggal_tidak_aktif;
    if (group.nomor_perkara) nomorSet.add(group.nomor_perkara);
  }

  const perkaraMap = loadPerkaraByNomor(db, nomorSet);
  const majelisMap = buildMajelisMap(allHakim, allPanitera, bestJudgeNames, bestClerkNames, new Set(caseGroups.keys()));

  let linkedCount = 0;
  const counts = { all: 0, pidana: 0, perdata: 0, perikanan: 0, lainnya: 0, aktif: 0, active: 0, finalized: 0, replaced: 0 };
  const allItems = [];
  for (const group of caseGroups.values()) {
    const p = group.nomor_perkara ? perkaraMap.get(group.nomor_perkara) : null;
    if (p) linkedCount++;
    const jenis = p?.jenis_perkara || group.jenis_perkara || inferJenisFromNomor(group.nomor_perkara) || 'Lainnya';
    const catKey = ['Pidana', 'Perdata', 'Perikanan'].includes(jenis) ? jenis.toLowerCase() : 'lainnya';
    const caseStage = p ? classifyCaseStage(p) : null;
    const isActive = p ? caseStage === 'running' : null;
    const isReplaced = !group.hasActive;

    if (isReplaced) counts.replaced++;
    if (!activeOnly || !isReplaced) {
      counts.all++;
      counts[catKey]++;
      if (group.hasActive) counts.aktif++;
      if (isActive === true) counts.active++;
      else if (isActive === false) counts.finalized++;
    }

    const mInfo = majelisMap.get(group.perkara_id);
    allItems.push({
      perkara_id: group.perkara_id,
      local_id: p?.id ?? null,
      nomor_perkara: p?.nomor_perkara || group.nomor_perkara || null,
      jenis_perkara: jenis,
      category_key: catKey,
      klasifikasi: p?.sipp_klasifikasi || null,
      para_pihak: p?.para_pihak || null,
      sipp_status: p?.sipp_status || null,
      sipp_lama_proses: p?.sipp_lama_proses || null,
      tanggal_register: p?.sipp_tanggal_register || null,
      tanggal_putus: p?.tanggal_putus || null,
      case_stage: caseStage,
      age_days: computeCaseAgeDays(p, now),
      is_active: isActive,
      tanggal_penetapan: group.tanggal_penetapan,
      roles: ['panitera'],
      aktif: group.hasActive ? 'Y' : 'T',
      tanggal_tidak_aktif: group.hasActive ? null : group.tanggal_tidak_aktif,
      replaced: isReplaced,
      majelis: mInfo?.names || { ketua: null, tunggal: null, anggota1: null, anggota2: null, panitera: null },
      majelis_ids: mInfo?.ids || { ketua: null, tunggal: null, anggota1: null, anggota2: null, panitera: null }
    });
  }

  const filtered = allItems.filter(item => {
    if (categoryFilter === 'replaced') {
      if (!item.replaced) return false;
    } else {
      if (activeOnly && item.replaced) return false;
      if (categoryFilter === 'aktif' && item.aktif !== 'Y') return false;
      else if (['pidana', 'perdata', 'perikanan', 'lainnya'].includes(categoryFilter) && item.category_key !== categoryFilter) return false;
    }
    if (statusFilter === 'active' && item.is_active !== true) return false;
    if (statusFilter === 'finalized' && item.is_active !== false) return false;
    return true;
  });

  filtered.sort((a, b) =>
    String(b.tanggal_penetapan || '').localeCompare(String(a.tanggal_penetapan || '')) ||
    String(b.nomor_perkara || '').localeCompare(String(a.nomor_perkara || ''), 'id') ||
    (b.perkara_id - a.perkara_id)
  );

  const syncedAt = db.prepare('SELECT synced_at FROM panitera_assignment_sync WHERE id=1').get()?.synced_at || null;
  return {
    panitera: {
      panitera_id: paniteraId,
      panitera_nama: (targetKey && bestClerkNames.get(targetKey)) || `Panitera #${paniteraId}`
    },
    period: { period, year: y, month: period === 'monthly' ? m : null, start, end },
    filters: { category: categoryFilter, active_only: activeOnly, status: statusFilter },
    counts,
    linked_count: linkedCount,
    synced_at: syncedAt,
    cases: filtered
  };
}

module.exports = {
  ensureAssignmentSchema,
  replaceAssignments,
  replacePaniteraAssignments,
  getJudgeLeaderboard,
  getPaniteraLeaderboard,
  getJudgeLeaderboardCases,
  getPaniteraLeaderboardCases
};
