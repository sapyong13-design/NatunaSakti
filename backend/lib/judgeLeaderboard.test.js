const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const {
  ensureAssignmentSchema,
  replaceAssignments,
  replacePaniteraAssignments,
  getJudgeLeaderboard,
  getPaniteraLeaderboard,
  getJudgeLeaderboardCases,
  getPaniteraLeaderboardCases
} = require('./judgeLeaderboard');

test('assignment replacement rejects conflicting duplicate source IDs without silently discarding data', () => {
  const db = new Database(':memory:');
  try {
    ensureAssignmentSchema(db);
    const row = {id:1,perkara_id:1};
    assert.throws(() => db.transaction(() => replaceAssignments(db,[row,{...row,id:'1',perkara_id:2}]))(), /duplikat/);
  } finally {db.close();}
});

test('leaderboard uses appointment dates, distinct cases, all stages and inactive history; excludes unknown roles visibly', () => {
  const db = new Database(':memory:');
  try {
    ensureAssignmentSchema(db);
    const base = { perkara_id: 10, tahapan_id: 10, tanggal_penetapan: '2026-02-01', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 8, hakim_nama: 'Hakim A', aktif: 'T' };
    replaceAssignments(db, [base, {...base,id:1}, {...base,id:2,tahapan_id:17}, {...base,id:3,jabatan_hakim_id:3,jabatan_hakim_nama:'Hakim Tunggal'}, {...base,id:4,perkara_id:11,jabatan_hakim_id:2,jabatan_hakim_nama:'Hakim Anggota',urutan:2}, {...base,id:5,perkara_id:12,jabatan_hakim_id:2,jabatan_hakim_nama:'Hakim Anggota',urutan:3}, {...base,id:6,perkara_id:13,jabatan_hakim_id:2,jabatan_hakim_nama:'Hakim Anggota',urutan:9}, {...base,id:7,tanggal_penetapan:'2026-01-01'}, {...base,id:8,jabatan_hakim_id:99,jabatan_hakim_nama:'Hakim Ketua'}].filter(r=>r.id));
    const result = getJudgeLeaderboard(db, {period:'monthly',year:'2026',month:'2'});
    assert.deepEqual(result.data[0], { hakim_id:8,hakim_nama:'Hakim A',ketua:1,tunggal:1,anggota1:1,anggota2:1,total:3 });
    assert.equal(result.coverage.period_rows,7);
    assert.equal(result.coverage.counted_rows,5);
    assert.equal(result.coverage.unknown_roles.reduce((n,r)=>n+r.rows,0),2);
    assert.equal(result.date_basis,'tanggal_penetapan');
    assert.equal(getJudgeLeaderboard(db,{period:'yearly',year:'2026'}).coverage.period_rows,8);
    assert.deepEqual(getJudgeLeaderboard(db,{},new Date(2026,1,15)).period,{period:'monthly',year:2026,month:2,start:'2026-02-01',end:'2026-03-01'});
    for (const q of [{year:'2026junk'},{month:'13'},{period:'weekly'},{year:'0'}]) assert.throws(()=>getJudgeLeaderboard(db,q),/invalid/i);
  } finally { db.close(); }
});

test('panitera leaderboard aggregates distinct cases by case type and active status', () => {
  const db = new Database(':memory:');
  try {
    ensureAssignmentSchema(db);
    const jenisMap = new Map([
      ['10', 'Pidana'],
      ['11', 'Perdata'],
      ['12', 'Perikanan'],
      ['13', 'Pidana']
    ]);
    replacePaniteraAssignments(db, [
      { id: 1, perkara_id: 10, tahapan_id: 10, tanggal_penetapan: '2026-02-01', urutan: 1, panitera_id: 41, panitera_nama: 'PP Alpha', aktif: 'Y' },
      { id: 2, perkara_id: 10, tahapan_id: 17, tanggal_penetapan: '2026-02-02', urutan: 1, panitera_id: 41, panitera_nama: 'PP Alpha', aktif: 'T' },
      { id: 3, perkara_id: 11, tahapan_id: 10, tanggal_penetapan: '2026-02-05', urutan: 1, panitera_id: 41, panitera_nama: 'PP Alpha', aktif: 'Y' },
      { id: 4, perkara_id: 12, tahapan_id: 10, tanggal_penetapan: '2026-02-08', urutan: 1, panitera_id: 41, panitera_nama: 'PP Alpha', aktif: 'T' },
      { id: 5, perkara_id: 13, tahapan_id: 10, tanggal_penetapan: '2026-02-09', urutan: 1, panitera_id: 42, panitera_nama: 'PP Beta', aktif: 'Y' },
      { id: 6, perkara_id: 13, tahapan_id: 10, tanggal_penetapan: '2026-02-10', urutan: 1, panitera_id: null, panitera_nama: '' }
    ], jenisMap);
    const res = getPaniteraLeaderboard(db, { period: 'monthly', year: '2026', month: '2' });
    assert.equal(res.data.length, 2);
    assert.deepEqual(res.data[0], {
      panitera_id: 41,
      panitera_nama: 'PP Alpha',
      pidana: 1,
      perdata: 1,
      perikanan: 1,
      lainnya: 0,
      aktif: 2,
      total: 3
    });
    assert.deepEqual(res.data[1], {
      panitera_id: 42,
      panitera_nama: 'PP Beta',
      pidana: 1,
      perdata: 0,
      perikanan: 0,
      lainnya: 0,
      aktif: 1,
      total: 1
    });
    assert.equal(res.coverage.counted_rows, 5);
    assert.equal(res.coverage.missing_clerk_rows, 1);
  } finally { db.close(); }
});

test('panitera leaderboard merges duplicate SIPP clerk IDs with same normalized name without double counting', () => {
  const db = new Database(':memory:');
  try {
    ensureAssignmentSchema(db);
    const jenisMap = new Map([['101', 'Pidana'], ['102', 'Perdata'], ['103', 'Pidana']]);
    replacePaniteraAssignments(db, [
      { id: 1, perkara_id: 101, tahapan_id: 10, tanggal_penetapan: '2026-03-01', urutan: 1, panitera_id: 71, panitera_nama: 'HADRY.B,S.H.', aktif: 'Y' },
      { id: 2, perkara_id: 102, tahapan_id: 10, tanggal_penetapan: '2026-03-02', urutan: 1, panitera_id: 72, panitera_nama: 'HADRY B, S.H.', aktif: 'Y' },
      { id: 3, perkara_id: 101, tahapan_id: 17, tanggal_penetapan: '2026-03-03', urutan: 1, panitera_id: 72, panitera_nama: 'HADRY B, S.H.', aktif: 'T' },
      { id: 4, perkara_id: 103, tahapan_id: 10, tanggal_penetapan: '2026-03-04', urutan: 1, panitera_id: 71, panitera_nama: 'HADRY.B,SH', aktif: 'Y' }
    ], jenisMap);
    const res = getPaniteraLeaderboard(db, { period: 'monthly', year: '2026', month: '3' });
    assert.equal(res.data.length, 1);
    assert.equal(res.data[0].panitera_nama, 'HADRY B, S.H.');
    assert.equal(res.data[0].pidana, 2);
    assert.equal(res.data[0].perdata, 1);
    assert.equal(res.data[0].total, 3);
  } finally { db.close(); }
});

test('leaderboards preserve full academic titles from history over bare uppercase appointment rows', () => {
  const db = new Database(':memory:');
  try {
    ensureAssignmentSchema(db);
    replaceAssignments(db, [
      { id: 1, perkara_id: 1, tahapan_id: 10, tanggal_penetapan: '2025-11-01', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 10, hakim_nama: 'JOKO CIPTANTO, S.H., M.H.', aktif: 'Y' },
      { id: 2, perkara_id: 2, tahapan_id: 10, tanggal_penetapan: '2026-03-01', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 10, hakim_nama: 'JOKO CIPTANTO', aktif: 'Y' }
    ]);
    const judgeRes = getJudgeLeaderboard(db, { period: 'monthly', year: '2026', month: '3' });
    assert.equal(judgeRes.data[0].hakim_nama, 'JOKO CIPTANTO, S.H., M.H.');

    const jenisMap = new Map([['1', 'Pidana'], ['2', 'Pidana']]);
    replacePaniteraAssignments(db, [
      { id: 1, perkara_id: 1, tahapan_id: 10, tanggal_penetapan: '2025-11-01', urutan: 1, panitera_id: 50, panitera_nama: 'ARI PUTRA UTAMA, A.Md., A.B.', aktif: 'Y' },
      { id: 2, perkara_id: 2, tahapan_id: 10, tanggal_penetapan: '2026-03-01', urutan: 1, panitera_id: 50, panitera_nama: 'ARI PUTRA UTAMA', aktif: 'Y' }
    ], jenisMap);
    const ppRes = getPaniteraLeaderboard(db, { period: 'monthly', year: '2026', month: '3' });
    assert.equal(ppRes.data[0].panitera_nama, 'ARI PUTRA UTAMA, A.Md., A.B.');
  } finally { db.close(); }
});

test('leaderboard summary, deltas, filters, and drill-down cases join perkara by nomor_perkara with susunan majelis', () => {
  const db = new Database(':memory:');
  try {
    ensureAssignmentSchema(db);
    db.exec(`CREATE TABLE perkara (
      id INTEGER PRIMARY KEY, nomor_perkara TEXT UNIQUE, jenis_perkara TEXT, tahun_masuk INTEGER,
      sipp_klasifikasi TEXT, para_pihak TEXT, sipp_status TEXT, sipp_lama_proses TEXT,
      sipp_tanggal_register TEXT, tanggal_putus TEXT
    );`);
    db.prepare(`INSERT INTO perkara (id, nomor_perkara, jenis_perkara, tahun_masuk, sipp_klasifikasi, para_pihak, sipp_status, sipp_lama_proses, sipp_tanggal_register, tanggal_putus)
      VALUES (9001, '12/Pid.B/2026/PN Ntn', 'Pidana', 2026, 'Pencurian', 'PU vs Terdakwa A', 'Persidangan', '12 Hari', '2026-03-01', NULL),
             (9002, '15/Pdt.G/2026/PN Ntn', 'Perdata', 2026, 'PMH', 'P vs T', 'Minutasi', '30 Hari', '2026-03-02', '2026-03-31');`).run();

    const meta = new Map([
      ['10', { nomor_perkara: '12/Pid.B/2026/PN Ntn', jenis_perkara: 'Pidana' }],
      ['11', { nomor_perkara: '15/Pdt.G/2026/PN Ntn', jenis_perkara: 'Perdata' }],
      ['9', { nomor_perkara: '10/Pid.B/2026/PN Ntn', jenis_perkara: 'Pidana' }]
    ]);
    replaceAssignments(db, [
      // Previous month (Feb 2026) for delta
      { id: 1, perkara_id: 9, tahapan_id: 10, tanggal_penetapan: '2026-02-15', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 10, hakim_nama: 'JOKO CIPTANTO, S.H., M.H.', aktif: 'Y' },
      // March 2026: Case 10 (Pidana, aktif)
      { id: 2, perkara_id: 10, tahapan_id: 10, tanggal_penetapan: '2026-03-01', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 10, hakim_nama: 'JOKO CIPTANTO, S.H., M.H.', aktif: 'Y' },
      { id: 3, perkara_id: 10, tahapan_id: 10, tanggal_penetapan: '2026-03-01', urutan: 2, jabatan_hakim_id: 2, jabatan_hakim_nama: 'Hakim Anggota', hakim_id: 11, hakim_nama: 'ALFARIZ MAULANA REZA, S.H.', aktif: 'Y' },
      { id: 4, perkara_id: 10, tahapan_id: 10, tanggal_penetapan: '2026-03-01', urutan: 3, jabatan_hakim_id: 2, jabatan_hakim_nama: 'Hakim Anggota', hakim_id: 12, hakim_nama: 'SALIHIN ARDIANSYAH, S.H.', aktif: 'Y' },
      // March 2026: Case 11 (Perdata, minutasi, Judge 10 replaced)
      { id: 5, perkara_id: 11, tahapan_id: 10, tanggal_penetapan: '2026-03-02', urutan: 2, jabatan_hakim_id: 2, jabatan_hakim_nama: 'Hakim Anggota', hakim_id: 10, hakim_nama: 'JOKO CIPTANTO, S.H., M.H.', aktif: 'T', tanggal_tidak_aktif: '2026-03-10' }
    ], meta);
    replacePaniteraAssignments(db, [
      { id: 1, perkara_id: 10, tahapan_id: 10, tanggal_penetapan: '2026-03-01', urutan: 1, panitera_id: 23, panitera_nama: 'HADRY B, S.H.', aktif: 'Y' },
      { id: 2, perkara_id: 11, tahapan_id: 10, tanggal_penetapan: '2026-03-02', urutan: 1, panitera_id: 23, panitera_nama: 'HADRY B, S.H.', aktif: 'Y' }
    ], null, meta);

    // Summary, deltas & case progress
    const lb = getJudgeLeaderboard(db, { period: 'monthly', year: 2026, month: 3 });
    assert.equal(lb.summary.total_unique_cases, 2);
    assert.equal(lb.summary.total_people, 3);
    assert.equal(lb.previous_totals['10'], 1);
    assert.deepEqual(lb.case_progress['10'], { active: 1, finalized: 1, replaced: 1, linked: 2 });

    // jenis & active_only filters
    const pidOnly = getJudgeLeaderboard(db, { period: 'monthly', year: 2026, month: 3, jenis: 'Pidana' });
    assert.equal(pidOnly.summary.total_unique_cases, 1);
    const activeOnly = getJudgeLeaderboard(db, { period: 'monthly', year: 2026, month: 3, active_only: '1' });
    assert.equal(activeOnly.data.find(j => j.hakim_id === 10).total, 1);

    // Judge drill-down with full Susunan Majelis & replaced badge
    const jCases = getJudgeLeaderboardCases(db, { period: 'monthly', year: 2026, month: 3, hakim_id: 10 });
    assert.equal(jCases.counts.all, 2);
    assert.equal(jCases.counts.ketua, 1);
    assert.equal(jCases.counts.anggota1, 1);
    assert.equal(jCases.counts.active, 1);
    assert.equal(jCases.counts.finalized, 1);
    assert.equal(jCases.counts.replaced, 1);
    const case10 = jCases.cases.find(c => c.nomor_perkara === '12/Pid.B/2026/PN Ntn');
    assert.equal(case10.local_id, 9001);
    assert.equal(case10.klasifikasi, 'Pencurian');
    assert.equal(case10.is_active, true);
    assert.equal(case10.majelis.ketua, 'JOKO CIPTANTO, S.H., M.H.');
    assert.equal(case10.majelis.anggota1, 'ALFARIZ MAULANA REZA, S.H.');
    assert.equal(case10.majelis.anggota2, 'SALIHIN ARDIANSYAH, S.H.');
    assert.equal(case10.majelis.panitera, 'HADRY B, S.H.');
    const case11 = jCases.cases.find(c => c.nomor_perkara === '15/Pdt.G/2026/PN Ntn');
    assert.equal(case11.replaced, true);
    assert.equal(case11.is_active, false);

    // Filtered by role
    const ketuaOnly = getJudgeLeaderboardCases(db, { period: 'monthly', year: 2026, month: 3, hakim_id: 10, role: 'ketua' });
    assert.equal(ketuaOnly.cases.length, 1);
    assert.equal(ketuaOnly.cases[0].nomor_perkara, '12/Pid.B/2026/PN Ntn');

    // PP drill-down
    const ppCases = getPaniteraLeaderboardCases(db, { period: 'monthly', year: 2026, month: 3, panitera_id: 23, category: 'pidana' });
    assert.equal(ppCases.counts.all, 2);
    assert.equal(ppCases.counts.pidana, 1);
    assert.equal(ppCases.counts.perdata, 1);
    assert.equal(ppCases.cases.length, 1);
    assert.equal(ppCases.cases[0].nomor_perkara, '12/Pid.B/2026/PN Ntn');

    // replaced_only_counts & replaced drill-down under active_only=1
    assert.equal(activeOnly.replaced_only_counts['10'], 1);
    const jReplaced = getJudgeLeaderboardCases(db, { period: 'monthly', year: 2026, month: 3, hakim_id: 10, role: 'replaced', active_only: '1' });
    assert.equal(jReplaced.counts.all, 1);
    assert.equal(jReplaced.counts.replaced, 1);
    assert.equal(jReplaced.cases.length, 1);
    assert.equal(jReplaced.cases[0].nomor_perkara, '15/Pdt.G/2026/PN Ntn');

    // Enriched fields: case_stage, age_days, majelis_ids, prev_total_unique_cases, sparklines
    assert.equal(lb.summary.prev_total_unique_cases, 1);
    assert.ok(Array.isArray(lb.sparklines['10']) && lb.sparklines['10'].length === 6);
    assert.equal(lb.sparklines['10'][4], 1); // Feb 2026
    assert.equal(lb.sparklines['10'][5], 2); // Mar 2026
    assert.equal(case10.case_stage, 'running');
    assert.equal(case10.age_days, 12);
    assert.equal(case10.majelis_ids.ketua, 10);
    assert.equal(case10.majelis_ids.panitera, 23);
    db.prepare(`INSERT INTO perkara (id, nomor_perkara, jenis_perkara, tahun_masuk, sipp_status, tanggal_putus)
      VALUES (9003, '20/Pid.B/2026/PN Ntn', 'Pidana', 2026, 'Permohonan Kasasi', '2026-03-20');`).run();
    const meta2 = new Map([...meta.entries(), ['12', { nomor_perkara: '20/Pid.B/2026/PN Ntn', jenis_perkara: 'Pidana' }]]);
    replaceAssignments(db, [
      { id: 9, perkara_id: 12, tahapan_id: 10, tanggal_penetapan: '2026-03-05', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 10, hakim_nama: 'JOKO CIPTANTO, S.H., M.H.', aktif: 'Y' }
    ], meta2);
    const appealCase = getJudgeLeaderboardCases(db, { period: 'monthly', year: 2026, month: 3, hakim_id: 10 }).cases[0];
    assert.equal(appealCase.case_stage, 'appeal');
    assert.equal(appealCase.is_active, false);
  } finally { db.close(); }
});

test('judge leaderboard tie-breaks equal total by ketua, tunggal, anggota1, active count before name', () => {
  const db = new Database(':memory:');
  try {
    ensureAssignmentSchema(db);
    replaceAssignments(db, [
      { id: 1, perkara_id: 1, tahapan_id: 10, tanggal_penetapan: '2026-12-01', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 20, hakim_nama: 'ALFARIZ', aktif: 'Y' },
      { id: 2, perkara_id: 2, tahapan_id: 10, tanggal_penetapan: '2026-12-02', urutan: 2, jabatan_hakim_id: 2, jabatan_hakim_nama: 'Hakim Anggota', hakim_id: 20, hakim_nama: 'ALFARIZ', aktif: 'Y' },
      { id: 3, perkara_id: 3, tahapan_id: 10, tanggal_penetapan: '2026-12-01', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 21, hakim_nama: 'SALIHIN', aktif: 'Y' },
      { id: 4, perkara_id: 4, tahapan_id: 10, tanggal_penetapan: '2026-12-02', urutan: 1, jabatan_hakim_id: 1, jabatan_hakim_nama: 'Hakim Ketua', hakim_id: 21, hakim_nama: 'SALIHIN', aktif: 'Y' }
    ]);
    const res = getJudgeLeaderboard(db, { period: 'monthly', year: 2026, month: 12 });
    assert.equal(res.data.length, 2);
    assert.equal(res.data[0].hakim_nama, 'SALIHIN');
    assert.equal(res.data[0].total, 2);
    assert.equal(res.data[0].ketua, 2);
    assert.equal(res.data[1].hakim_nama, 'ALFARIZ');
    assert.equal(res.data[1].total, 2);
    assert.equal(res.data[1].ketua, 1);
  } finally { db.close(); }
});
