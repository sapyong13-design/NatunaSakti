const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { ensureAssignmentSchema, replaceAssignments, replacePaniteraAssignments, getJudgeLeaderboard, getPaniteraLeaderboard } = require('./judgeLeaderboard');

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
