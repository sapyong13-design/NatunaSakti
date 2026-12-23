const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const SIPPSyncService = require('./sippSyncService');
const { ensurePutusanSchema, getPutusanCache } = require('../lib/putusanCache');

function database() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE perkara (
    id INTEGER PRIMARY KEY, nomor_perkara TEXT UNIQUE NOT NULL, nama_perkara TEXT,
    para_pihak TEXT, tahun_masuk INTEGER, jenis_perkara TEXT, sipp_tanggal_register TEXT,
    sipp_klasifikasi TEXT, sipp_status TEXT, sipp_lama_proses TEXT, sipp_synced INTEGER,
    sipp_last_sync TEXT, updated_at TEXT, keterangan TEXT, tanggal_putus TEXT);
    CREATE TABLE jadwal_sidang (id INTEGER PRIMARY KEY, nomor_perkara TEXT, nomor INTEGER,
    tanggal TEXT, jam TEXT, agenda TEXT, ruangan TEXT, alasan_ditunda TEXT, fetched_at TEXT);`);
  ensurePutusanSchema(db);
  return db;
}

test('full sync caches assignments atomically and preserves them on failed read/write', async () => {
  const db = database();
  try {
    const service = new SIPPSyncService(db);
    const row = { id: 7, perkara_id: 1, tahapan_id: 10, tanggal_penetapan: '2026-02-02', urutan: 1,
      jabatan_hakim_id: 3, jabatan_hakim_nama: 'Hakim Tunggal', hakim_id: 9, hakim_nama: 'Hakim A',
      aktif: 'T', tanggal_tidak_aktif: '2026-03-01', diganti_oleh_id: null };
    service.readSource = async () => ({
      ...source(),
      hakim: [row, row],
      panitera: [{ id: 12, perkara_id: 1, tahapan_id: 10, tanggal_penetapan: '2026-02-02', urutan: 1, panitera_id: 31, panitera_nama: 'PP Test', aktif: 'Y' }]
    });
    await service.saveToDatabase(await service.fetchSIPPData());
    assert.equal(db.prepare('SELECT COUNT(*) n FROM hakim_assignment').get().n, 1);
    assert.equal(db.prepare('SELECT aktif FROM hakim_assignment').get().aktif, 'T');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM panitera_assignment').get().n, 1);
    assert.equal(db.prepare('SELECT jenis_perkara FROM panitera_assignment').get().jenis_perkara, 'Pidana');
    db.exec("CREATE TRIGGER reject_hakim BEFORE INSERT ON hakim_assignment BEGIN SELECT RAISE(ABORT,'assignment failure'); END");
    service.readSource = async () => ({ ...source('Y', 'rollback'), hakim: [{ ...row, id: 8 }] });
    await assert.rejects(service.saveToDatabase(await service.fetchSIPPData()), /assignment failure/);
    assert.equal(db.prepare('SELECT id FROM hakim_assignment').get().id, 7);
    assert.match(db.prepare('SELECT para_pihak FROM perkara').get().para_pihak, /Nama lengkap sumber/);
    service.readSource = async () => { const s = source(); delete s.hakim; return s; };
    await assert.rejects(service.fetchSIPPData(), /hakim|snapshot/i);
    assert.equal(db.prepare('SELECT id FROM hakim_assignment').get().id, 7);
  } finally { db.close(); }
});

function source(flag = 'T', name = 'Nama lengkap sumber') {
  return { perkara: [{ perkara_id: 1, nomor_perkara: '1/Pid.B/2026/PN Ntn',
    jenis_perkara_nama: 'Penipuan', tanggal_pendaftaran: '2026-01-01',
    pihak1_text: 'Jaksa', pihak2_text: name, pihak_dipublikasikan: flag,
    proses_terakhir_text: 'Minutasi' }],
    jadwal: [{ perkara_id: 1, tanggal_sidang: '2026-01-02', agenda: 'Pembuktian' }],
    putusan: [{ perkara_id: 1, tanggal_putusan: '2026-01-03', tanggal_minutasi: '2026-01-04' }],
    terdakwa: [], hakim: [] };
}

test('full sync keeps real names and independent publication flags; upsert preserves identity/manual fields', async () => {
  const db = database();
  try {
    const service = new SIPPSyncService(db);
    service.readSource = async () => source();
    await service.saveToDatabase(await service.fetchSIPPData());
    const first = db.prepare('SELECT * FROM perkara').get();
    assert.match(first.para_pihak, /Nama lengkap sumber/);
    assert.equal(first.sipp_pihak_dipublikasikan, 'T');
    assert.equal(first.tanggal_putus, '2026-01-03');
    assert.equal(first.sipp_lama_proses, '3 Hari');
    assert.deepEqual(getPutusanCache(db, first.nomor_perkara).raw.find(r => r.label === 'Pihak dipublikasikan'),
      { label: 'Pihak dipublikasikan', value: 'Tidak' });
    db.prepare("UPDATE perkara SET keterangan='catatan lokal'").run();
    service.readSource = async () => source('Y', 'Nama diperbarui');
    await service.saveToDatabase(await service.fetchSIPPData());
    const second = db.prepare('SELECT * FROM perkara').get();
    assert.equal(second.id, first.id);
    assert.equal(second.keterangan, 'catatan lokal');
    assert.match(second.para_pihak, /Nama diperbarui/);
    assert.equal(second.sipp_pihak_dipublikasikan, 'Y');
    service.readSource = async () => source('');
    await service.saveToDatabase(await service.fetchSIPPData());
    assert.equal(db.prepare('SELECT sipp_pihak_dipublikasikan FROM perkara').get().sipp_pihak_dipublikasikan, null);
    assert.equal(getPutusanCache(db, first.nomor_perkara).raw.some(r => r.label === 'Pihak dipublikasikan'), false);
    service.readSource = async () => {
      const snapshot = source();
      snapshot.perkara[0].nomor_perkara = '8/PID.SUS/PN.RNI';
      return snapshot;
    };
    const historical = await service.fetchSIPPData();
    assert.equal(historical.perkara[0].tahun_masuk, 2026);
    assert.equal(historical.perkara[0].nomor_perkara, '8/PID.SUS/PN.RNI');
  } finally { db.close(); }
});

test('failed detail write rolls back names and schedule cache; failed source read leaves cache untouched', async () => {
  const db = database();
  try {
    const service = new SIPPSyncService(db);
    service.readSource = async () => source();
    await service.saveToDatabase(await service.fetchSIPPData());
    db.exec("CREATE TRIGGER reject_putusan BEFORE UPDATE ON putusan_perkara BEGIN SELECT RAISE(ABORT,'forced failure'); END");
    service.readSource = async () => ({ ...source('Y', 'Must roll back'), jadwal: [] });
    await assert.rejects(service.saveToDatabase(await service.fetchSIPPData()), /forced failure/);
    assert.match(db.prepare('SELECT para_pihak FROM perkara').get().para_pihak, /Nama lengkap sumber/);
    assert.equal(db.prepare('SELECT agenda FROM jadwal_sidang').get().agenda, 'Pembuktian');
    service.readSource = async () => { throw new Error('DB unavailable'); };
    await assert.rejects(service.fetchSIPPData(), /DB unavailable/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM perkara').get().n, 1);
  } finally { db.close(); }
});

test('readSource retries once on transient connection errors and throws directly on non-transient errors', async () => {
  const db = database();
  try {
    const service = new SIPPSyncService(db);
    let attempts = 0;
    service._readSourceOnce = async () => {
      attempts++;
      if (attempts === 1) throw new Error('SIPP DB read failed (OperationalError)');
      return source();
    };
    const res = await service.readSource(null, { retryDelayMs: 5 });
    assert.equal(attempts, 2);
    assert.equal(res.perkara.length, 1);

    let fatalAttempts = 0;
    service._readSourceOnce = async () => {
      fatalAttempts++;
      throw new Error('Respons DB SIPP tidak valid');
    };
    await assert.rejects(() => service.readSource(null, { retryDelayMs: 5 }), /tidak valid/);
    assert.equal(fatalAttempts, 1);
  } finally { db.close(); }
});

test('content-hash diffing skips rewriting unchanged rows while updating MAX(sipp_last_sync), and updates old cases when changed', async () => {
  const db = database();
  try {
    const service = new SIPPSyncService(db);
    const oldCase = {
      perkara: [
        {
          perkara_id: 101, nomor_perkara: '10/Pdt.G/2018/PN Ntn',
          jenis_perkara_nama: 'Wanprestasi', tanggal_pendaftaran: '2018-02-01',
          pihak1_text: 'Penggugat Lama', pihak2_text: 'Tergugat Lama',
          pihak_dipublikasikan: 'Y', proses_terakhir_text: 'Minutasi'
        },
        {
          perkara_id: 102, nomor_perkara: '1/Pid.B/2026/PN Ntn',
          jenis_perkara_nama: 'Penipuan', tanggal_pendaftaran: '2026-01-01',
          pihak1_text: 'Jaksa', pihak2_text: 'Terdakwa',
          pihak_dipublikasikan: 'T', proses_terakhir_text: 'Sidang'
        }
      ],
      jadwal: [
        { perkara_id: 101, tanggal_sidang: '2018-03-01', agenda: 'Putusan' },
        { perkara_id: 102, tanggal_sidang: '2026-02-01', agenda: 'Pemeriksaan' }
      ],
      putusan: [
        { perkara_id: 101, tanggal_putusan: '2018-03-01', tanggal_minutasi: '2018-03-10' }
      ],
      terdakwa: [], hakim: []
    };

    service.readSource = async () => oldCase;
    await service.saveToDatabase(await service.fetchSIPPData());
    const initialSyncTs = db.prepare('SELECT MAX(sipp_last_sync) ts FROM perkara').get().ts;
    const initialPutusanFetch = db.prepare("SELECT fetched_at FROM putusan_perkara WHERE nomor_perkara = '10/Pdt.G/2018/PN Ntn'").get().fetched_at;
    const initialJadwalFetch = db.prepare("SELECT fetched_at FROM jadwal_sidang WHERE nomor_perkara = '1/Pid.B/2026/PN Ntn'").get().fetched_at;

    // Install trigger that would fail if jadwal_sidang or putusan_perkara are rewritten on identical data
    await new Promise(resolve => setTimeout(resolve, 15));
    db.exec("CREATE TRIGGER block_rewrite_putusan BEFORE UPDATE ON putusan_perkara BEGIN SELECT RAISE(ABORT,'should not rewrite unchanged putusan'); END");
    db.exec("CREATE TRIGGER block_rewrite_jadwal BEFORE DELETE ON jadwal_sidang BEGIN SELECT RAISE(ABORT,'should not rewrite unchanged jadwal'); END");

    await service.saveToDatabase(await service.fetchSIPPData());
    const secondSyncTs = db.prepare('SELECT MAX(sipp_last_sync) ts FROM perkara').get().ts;
    assert.ok(secondSyncTs > initialSyncTs, 'MAX(sipp_last_sync) must advance even when zero rows changed');
    assert.equal(
      db.prepare("SELECT fetched_at FROM putusan_perkara WHERE nomor_perkara = '10/Pdt.G/2018/PN Ntn'").get().fetched_at,
      initialPutusanFetch
    );
    assert.equal(
      db.prepare("SELECT fetched_at FROM jadwal_sidang WHERE nomor_perkara = '1/Pid.B/2026/PN Ntn'").get().fetched_at,
      initialJadwalFetch
    );

    // Drop triggers and change 1 field on the old 2018 case — it MUST update immediately
    db.exec('DROP TRIGGER block_rewrite_putusan; DROP TRIGGER block_rewrite_jadwal;');
    const updatedOldCase = {
      ...oldCase,
      perkara: [
        { ...oldCase.perkara[0], proses_terakhir_text: 'PK Terdaftar' },
        oldCase.perkara[1]
      ]
    };
    service.readSource = async () => updatedOldCase;
    await service.saveToDatabase(await service.fetchSIPPData());
    assert.equal(
      db.prepare("SELECT sipp_status FROM perkara WHERE nomor_perkara = '10/Pdt.G/2018/PN Ntn'").get().sipp_status,
      'PK Terdaftar'
    );
    assert.equal(
      db.prepare("SELECT fetched_at FROM jadwal_sidang WHERE nomor_perkara = '1/Pid.B/2026/PN Ntn'").get().fetched_at,
      initialJadwalFetch,
      'unchanged 2026 case jadwal must remain untouched'
    );
  } finally { db.close(); }
});
