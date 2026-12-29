const FIELDS = ['id', 'perkara_id', 'tahapan_id', 'tanggal_penetapan', 'urutan', 'jabatan_hakim_id',
  'jabatan_hakim_nama', 'hakim_id', 'hakim_nama', 'aktif', 'tanggal_tidak_aktif', 'diganti_oleh_id'];
const PANITERA_FIELDS = ['id', 'perkara_id', 'tahapan_id', 'tanggal_penetapan', 'urutan',
  'panitera_id', 'panitera_nama', 'aktif', 'tanggal_tidak_aktif', 'diganti_oleh_id', 'jenis_perkara'];

function ensureAssignmentSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS hakim_assignment (
    id INTEGER PRIMARY KEY, perkara_id INTEGER NOT NULL, tahapan_id INTEGER,
    tanggal_penetapan TEXT, urutan INTEGER, jabatan_hakim_id INTEGER, jabatan_hakim_nama TEXT,
    hakim_id INTEGER, hakim_nama TEXT, aktif TEXT, tanggal_tidak_aktif TEXT, diganti_oleh_id INTEGER);
    CREATE INDEX IF NOT EXISTS hakim_assignment_date ON hakim_assignment(tanggal_penetapan);
    CREATE TABLE IF NOT EXISTS hakim_assignment_sync (id INTEGER PRIMARY KEY CHECK(id=1), synced_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS panitera_assignment (
    id INTEGER PRIMARY KEY, perkara_id INTEGER NOT NULL, tahapan_id INTEGER,
    tanggal_penetapan TEXT, urutan INTEGER, panitera_id INTEGER, panitera_nama TEXT,
    aktif TEXT, tanggal_tidak_aktif TEXT, diganti_oleh_id INTEGER, jenis_perkara TEXT);
    CREATE INDEX IF NOT EXISTS panitera_assignment_date ON panitera_assignment(tanggal_penetapan);
    CREATE TABLE IF NOT EXISTS panitera_assignment_sync (id INTEGER PRIMARY KEY CHECK(id=1), synced_at TEXT NOT NULL);`);
  const ppCols = db.prepare('PRAGMA table_info(panitera_assignment)').all();
  if (!ppCols.some(c => c.name === 'jenis_perkara')) {
    db.exec('ALTER TABLE panitera_assignment ADD COLUMN jenis_perkara TEXT');
  }
}

// Called inside the full-sync transaction: never replace the cache on a partial/detail read.
function replaceAssignments(db, rows) {
  if (!Array.isArray(rows)) throw new Error('Snapshot hakim tidak valid');
  db.prepare('DELETE FROM hakim_assignment').run();
  const insert = db.prepare(`INSERT OR IGNORE INTO hakim_assignment (${FIELDS.join(',')}) VALUES (${FIELDS.map(() => '?').join(',')})`);
  const seen = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(Number(row.id)) || Number(row.id) <= 0 || !Number.isSafeInteger(Number(row.perkara_id)) || Number(row.perkara_id) <= 0) throw new Error('Identitas assignment tidak valid');
    const values = FIELDS.map(key => row[key] ?? null);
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

function replacePaniteraAssignments(db, rows, jenisByPerkaraId = null) {
  if (!Array.isArray(rows)) throw new Error('Snapshot panitera tidak valid');
  db.prepare('DELETE FROM panitera_assignment').run();
  const insert = db.prepare(`INSERT OR IGNORE INTO panitera_assignment (${PANITERA_FIELDS.join(',')}) VALUES (${PANITERA_FIELDS.map(() => '?').join(',')})`);
  const seen = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(Number(row.id)) || Number(row.id) <= 0 || !Number.isSafeInteger(Number(row.perkara_id)) || Number(row.perkara_id) <= 0) {
      throw new Error('Identitas assignment tidak valid');
    }
    const jenisPerkara = row.jenis_perkara ?? jenisByPerkaraId?.get(String(row.perkara_id)) ?? null;
    const values = PANITERA_FIELDS.map(key => (key === 'jenis_perkara' ? jenisPerkara : (row[key] ?? null)));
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

function getJudgeLeaderboard(db, query = {}, now = new Date()) {
  const { period, y, m, start, end } = parseLeaderboardPeriod(query, now);
  const all = db.prepare('SELECT * FROM hakim_assignment ORDER BY tanggal_penetapan,id').all();
  // Pre-scan all history so a bare current-month row still displays the judge's full titled name from SIPP.
  const bestNameByJudgeId = new Map();
  for (const row of all) {
    if (!row.hakim_id || !String(row.hakim_nama || '').trim()) continue;
    bestNameByJudgeId.set(row.hakim_id, pickPreferredJudgeName(bestNameByJudgeId.get(row.hakim_id), row.hakim_nama));
  }
  const rows = all.filter(row => row.tanggal_penetapan >= start && row.tanggal_penetapan < end);
  const judges = new Map(), unknown = new Map();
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
    if (!judges.has(row.hakim_id)) {
      judges.set(row.hakim_id, {
        hakim_id: row.hakim_id,
        hakim_nama: bestNameByJudgeId.get(row.hakim_id) || row.hakim_nama,
        ketua: new Set(), tunggal: new Set(), anggota1: new Set(), anggota2: new Set(), total: new Set()
      });
    }
    const judge = judges.get(row.hakim_id);
    judge.hakim_nama = bestNameByJudgeId.get(row.hakim_id) || pickPreferredJudgeName(judge.hakim_nama, row.hakim_nama);
    judge[role].add(row.perkara_id);
    judge.total.add(row.perkara_id);
  }
  const data = [...judges.values()].map(judge => ({...judge,...Object.fromEntries(['ketua','tunggal','anggota1','anggota2','total'].map(role => [role,judge[role].size]))}));
  data.sort((a,b) => b.total-a.total || a.hakim_nama.localeCompare(b.hakim_nama,'id') || a.hakim_id-b.hakim_id);
  const syncedAt = db.prepare('SELECT synced_at FROM hakim_assignment_sync WHERE id=1').get()?.synced_at || null;
  return { data, date_basis:'tanggal_penetapan', period:{period,year:y,month:period === 'monthly' ? m : null,start,end},
    coverage:{synced_at:syncedAt,cached_rows:all.length,period_rows:rows.length,counted_rows:counted,missing_judge_rows:missingJudge,
      missing_date_rows:all.filter(r=>!r.tanggal_penetapan).length,unknown_roles:[...unknown.values()],all_pn_stages:true,includes_inactive:true} };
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
  const all = db.prepare('SELECT * FROM panitera_assignment ORDER BY tanggal_penetapan,id').all();
  const bestNameByClerkKey = new Map();
  for (const row of all) {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) continue;
    const key = normalizePaniteraKey(row.panitera_nama, row.panitera_id);
    bestNameByClerkKey.set(key, pickPreferredPaniteraName(bestNameByClerkKey.get(key), row.panitera_nama));
  }
  const rows = all.filter(row => row.tanggal_penetapan >= start && row.tanggal_penetapan < end);
  const clerks = new Map();
  let counted = 0, missingClerk = 0;
  for (const row of rows) {
    if (!row.panitera_id || !String(row.panitera_nama || '').trim()) { missingClerk++; continue; }
    counted++;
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
    }
    const clerk = clerks.get(key);
    clerk.panitera_nama = bestNameByClerkKey.get(key) || pickPreferredPaniteraName(clerk.panitera_nama, row.panitera_nama);
    const jenis = String(row.jenis_perkara || '').trim();
    if (jenis === 'Pidana') clerk.pidana.add(row.perkara_id);
    else if (jenis === 'Perdata') clerk.perdata.add(row.perkara_id);
    else if (jenis === 'Perikanan') clerk.perikanan.add(row.perkara_id);
    else clerk.lainnya.add(row.perkara_id);
    if (String(row.aktif || '').toUpperCase() === 'Y') clerk.aktif.add(row.perkara_id);
    clerk.total.add(row.perkara_id);
  }
  const data = [...clerks.values()].map(clerk => ({
    ...clerk,
    ...Object.fromEntries(['pidana', 'perdata', 'perikanan', 'lainnya', 'aktif', 'total'].map(k => [k, clerk[k].size]))
  }));
  data.sort((a, b) => b.total - a.total || a.panitera_nama.localeCompare(b.panitera_nama, 'id') || a.panitera_id - b.panitera_id);
  const syncedAt = db.prepare('SELECT synced_at FROM panitera_assignment_sync WHERE id=1').get()?.synced_at || null;
  return {
    data,
    date_basis: 'tanggal_penetapan',
    period: { period, year: y, month: period === 'monthly' ? m : null, start, end },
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

module.exports = { ensureAssignmentSchema, replaceAssignments, replacePaniteraAssignments, getJudgeLeaderboard, getPaniteraLeaderboard };
