const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const SiCepuService = require('./sicepuService');

function createTestDb() {
    const db = new Database(':memory:');
    db.exec(`
        CREATE TABLE perkara (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nomor_perkara TEXT UNIQUE NOT NULL
        );
        INSERT INTO perkara (id, nomor_perkara) VALUES (42, '27/Pdt.P/2026/PN Ntn');
    `);
    return db;
}

function createMockWa(connected = true) {
    const sent = [];
    return {
        sent,
        isConnected: () => connected,
        getStatus: () => ({ status: connected ? 'connected' : 'idle', connected, hasSession: connected }),
        sendGroupMessage: async (groupJid, text, mentions) => {
            sent.push({ groupJid, text, mentions });
            return { messageId: `msg-${sent.length}` };
        }
    };
}

function createMockReader(hearings) {
    return {
        check: async dates => ({ dates, hearings }),
        staff: async () => ({
            staff: [
                { role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', sipp_nip: '198512022012121001' },
                { role: 'jurusita', sipp_name: 'Budi Santoso', sipp_nip: null }
            ]
        })
    };
}

test('SiCepuService manages config, contacts, and staff sync', async () => {
    const db = createTestDb();
    const service = new SiCepuService({
        db,
        whatsappService: createMockWa(),
        sippReader: createMockReader([])
    });

    const initial = service.getConfig();
    assert.equal(initial.enabled, true);
    assert.equal(initial.auto_send_enabled, false);
    assert.equal(initial.sync_interval_minutes, 10);

    const updated = service.updateConfig({
        auto_send_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP PN Natuna',
        tag_roles: ['panitera', 'jurusita']
    });
    assert.equal(updated.auto_send_enabled, true);
    assert.equal(updated.group_jid, '120363000111@g.us');

    const syncRes = await service.syncStaffFromSipp();
    assert.equal(syncRes.inserted, 2);
    const contact = syncRes.contacts.find(c => c.role === 'panitera');
    const saved = service.updateContact(contact.id, { phone: '0812-3456-7890' });
    assert.equal(saved.phone, '6281234567890');

    assert.throws(() => service.updateContact(contact.id, { phone: '123' }), /tidak valid/);
    db.close();
});

test('SiCepuService evaluates snapshot, previews, sends group mentions, and enforces scheduled idempotency', async () => {
    const db = createTestDb();
    const wa = createMockWa(true);
    const sampleHearings = [
        {
            sidang_id: 16509,
            perkara_id: 4715,
            nomor_perkara: '27/Pdt.P/2026/PN Ntn',
            jenis_perkara_nama: 'Lain-Lain',
            alur_perkara_id: 2,
            pihak_dipublikasikan: 'Y',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '08:00:00',
            agenda: 'Pembacaan Penetapan',
            edoc_bas: null,
            has_next_hearing: 0,
            putusan_tanggal: null,
            putusan_amar_dok: null,
            staff: {
                panitera: [{ panitera_nama: 'A.R YULISMAN ERIKA', panitera_nip: '198512022012121001' }],
                jurusita: [],
                hakim: []
            }
        }
    ];
    const service = new SiCepuService({
        db,
        whatsappService: wa,
        sippReader: createMockReader(sampleHearings),
        getLastSyncAt: () => '2026-12-11T09:00:00.000Z'
    });

    await service.syncStaffFromSipp();
    const pp = service.listContacts().find(c => c.role === 'panitera');
    service.updateContact(pp.id, { phone: '081211112222' });
    service.updateConfig({
        auto_send_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP'
    });

    // Friday Dec 11, 2026 at 15:00 WIB (08:00 UTC - matches slot-1500-sore)
    const now1500 = new Date('2026-12-11T08:00:00Z');
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'manual', now: now1500 });

    const overview = service.getOverview('2026-12-11', now1500);
    assert.equal(overview.snapshot.summary.caseWithFindings, 1);
    assert.equal(overview.snapshot.hearings[0].local_case_id, 42);
    assert.equal(overview.snapshot.hearings[0].staffSummary.panitera[0].tagReady, true);

    const preview = service.previewAlert({ targetDate: '2026-12-11', now: now1500 });
    assert.deepEqual(preview.mentions, ['6281211112222@s.whatsapp.net']);
    assert.ok(preview.text.includes('27/Pdt.P/2026/PN Ntn'));

    // First scheduled trigger at 15:00 sends
    const first = await service.checkScheduledSlots(now1500);
    assert.equal(first.length, 1);
    assert.equal(first[0].sent, true);
    assert.equal(wa.sent.length, 1);
    assert.deepEqual(wa.sent[0].mentions, ['6281211112222@s.whatsapp.net']);

    // Second trigger for same date + slot is idempotent (skipped)
    const second = await service.checkScheduledSlots(now1500);
    assert.equal(second.length, 1);
    assert.equal(second[0].skipped, true);
    assert.equal(second[0].reason, 'already_sent');
    assert.equal(wa.sent.length, 1);

    db.close();
});

test('SiCepuService skips clean scheduled alert when send_clean_summary is false', async () => {
    const db = createTestDb();
    const wa = createMockWa(true);
    const service = new SiCepuService({
        db,
        whatsappService: wa,
        sippReader: createMockReader([])
    });
    service.updateConfig({
        auto_send_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP'
    });

    const now1600 = new Date('2026-12-11T09:00:00Z'); // 16:00 WIB
    const results = await service.checkScheduledSlots(now1600);
    assert.equal(results.length, 1);
    assert.equal(results[0].skipped, true);
    assert.equal(results[0].reason, 'clean_skipped');
    assert.equal(wa.sent.length, 0);
    db.close();
});

test('SiCepuService syncs comprehensive audit via full reader and previews/sends audit_all & combined scopes', async () => {
    const db = createTestDb();
    const wa = createMockWa(true);
    const service = new SiCepuService({
        db,
        whatsappService: wa,
        sippReader: {
            full: async dates => ({
                check: { dates, hearings: [] },
                audit: {
                    today: '2026-12-11',
                    month_start: '2026-12-01',
                    staff_by_perkara: {
                        '42': {
                            panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }],
                            jurusita: [],
                            hakim: []
                        }
                    },
                    groups: {
                        overdue_hearings: [
                            {
                                perkara_id: 42,
                                nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                                last_hearing_date: '2026-12-08',
                                last_agenda: 'Pemeriksaan Saksi',
                                last_urutan: 1
                            }
                        ]
                    }
                }
            }),
            staff: async () => ({
                staff: [{ role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', sipp_nip: '198512022012121001' }]
            })
        }
    });

    await service.syncStaffFromSipp();
    const pp = service.listContacts()[0];
    service.updateContact(pp.id, { phone: '081211112222' });
    service.updateConfig({
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        audit_rules: { sidang_belum_ditunda: true }
    });

    const now = new Date('2026-12-11T08:00:00Z');
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'manual', now });

    const overview = service.getOverview('2026-12-11', now);
    assert.equal(overview.audit.hasSnapshot, true);
    assert.equal(overview.audit.summary.totalCases, 1);
    assert.equal(overview.audit.byCase[0].local_case_id, 42);

    const preview = service.previewAlert({ scope: 'audit_all', now });
    assert.equal(preview.caseCount, 1);
    assert.deepEqual(preview.mentions, ['6281211112222@s.whatsapp.net']);
    assert.ok(preview.text.includes('27/Pdt.P/2026/PN Ntn'));

    const sent = await service.sendAlert({ scope: 'combined', now });
    assert.equal(sent.sent, true);
    assert.equal(wa.sent.length, 1);
    assert.ok(wa.sent[0].text.includes('27/Pdt.P/2026/PN Ntn'));
    db.close();
});

test('SiCepuService manages admin PIN hash, all-clear notification, 2-way bot commands, and stats', async () => {
    const db = createTestDb();
    const wa = createMockWa(true);
    let hearingClean = false;

    const service = new SiCepuService({
        db,
        whatsappService: wa,
        sippReader: {
            full: async dates => ({
                check: {
                    dates,
                    hearings: [
                        {
                            sidang_id: 1,
                            perkara_id: 42,
                            nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                            alur_perkara_id: 2,
                            urutan: 1,
                            tanggal_sidang: '2026-12-11',
                            jam_sidang: '08:00:00',
                            agenda: 'Pembacaan Penetapan',
                            edoc_bas: hearingClean ? 'bas.pdf' : null,
                            putusan_tanggal: '2026-12-11',
                            putusan_amar_dok: 'penetapan.doc',
                            staff: { panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }] }
                        }
                    ]
                },
                audit: { today: '2026-12-11', month_start: '2026-12-01', groups: {}, staff_by_perkara: {} }
            }),
            staff: async () => ({ staff: [] })
        }
    });

    // 1. Admin PIN lifecycle
    assert.equal(service.getAdminPinStatus().configured, false);
    service.setAdminPin({ newPin: '1234' });
    assert.equal(service.getAdminPinStatus().configured, true);
    assert.equal(service.verifyAdminPin('1234'), true);
    assert.equal(service.verifyAdminPin('9999'), false);
    assert.equal(service.getConfig().admin_pin_hash, undefined);
    assert.throws(() => service.setAdminPin({ currentPin: '0000', newPin: '5678' }), /salah/);
    service.clearAdminPin('1234');
    assert.equal(service.getAdminPinStatus().configured, false);

    // 2. All-clear after prior alarm
    service.updateConfig({
        auto_send_enabled: true,
        notify_all_clear: true,
        bot_commands_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP'
    });
    const now1600 = new Date('2026-12-11T09:00:00Z');
    await service.checkScheduledSlots(now1600);
    assert.equal(wa.sent.length, 1);

    // Now hearing becomes clean and cron runs -> sends all-clear once
    hearingClean = true;
    const now1610 = new Date('2026-12-11T09:10:00Z');
    const cronRes = await service.runCheck({ dates: ['2026-12-11'], trigger: 'cron', now: now1610 });
    assert.equal(cronRes.allClearOutcome.sent, true);
    assert.equal(wa.sent.length, 2);
    assert.ok(wa.sent[1].text.includes('Tuntas'));

    // Second cron run must not resend all-clear
    const cronRes2 = await service.runCheck({ dates: ['2026-12-11'], trigger: 'cron', now: new Date('2026-12-11T07:50:00Z') });
    assert.equal(cronRes2.allClearOutcome.skipped, true);
    assert.equal(wa.sent.length, 2);

    // 3. 2-way bot command ignores other chats & replies in SATGAS SIPP with 60s cooldown
    const wrongChat = await service.handleIncomingCommand({ remoteJid: 'other@g.us', text: '!cepu' }, new Date('2026-12-11T08:00:00Z'));
    assert.equal(wrongChat.ignored, true);

    const cmdReply = await service.handleIncomingCommand({ remoteJid: '120363000111@g.us', text: '!cepu' }, new Date('2026-12-11T08:00:00Z'));
    assert.equal(cmdReply.replied, true);
    assert.equal(wa.sent.length, 3);

    const cooldownReply = await service.handleIncomingCommand({ remoteJid: '120363000111@g.us', text: '/cek' }, new Date('2026-12-11T08:00:20Z'));
    assert.equal(cooldownReply.reason, 'cooldown');
    assert.equal(wa.sent.length, 3);

    // 4. Stats endpoint data
    const stats = service.getStats(now1610);
    assert.equal(stats.dailyTrend.length, 1);
    assert.equal(stats.dailyTrend[0].all_clear, 1);
    assert.equal(stats.deliverySummary.sentAlarms, 1);
    assert.equal(stats.deliverySummary.allClearCount, 1);
    assert.equal(stats.deliverySummary.commandReplies, 1);
    db.close();
});

test('SiCepuService supports bht_morning preview, !cepu bht command, and resets daily stats when audit clears to 0', async () => {
    const db = createTestDb();
    const wa = createMockWa(true);
    let hasOverdue = true;

    const service = new SiCepuService({
        db,
        whatsappService: wa,
        sippReader: {
            full: async dates => ({
                check: { dates, hearings: [] },
                audit: {
                    today: '2026-12-11',
                    month_start: '2026-12-01',
                    staff_by_perkara: {
                        '42': {
                            panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }],
                            jurusita: [],
                            hakim: []
                        }
                    },
                    groups: {
                        overdue_hearings: hasOverdue
                            ? [
                                  {
                                      perkara_id: 99,
                                      nomor_perkara: '53/Pid.Sus/2026/PN Ntn',
                                      last_hearing_date: '2026-12-08',
                                      last_agenda: 'Saksi',
                                      last_urutan: 2
                                  }
                              ]
                            : [],
                        post_decision: [
                            {
                                perkara_id: 42,
                                nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                                alur_perkara_id: 2,
                                tanggal_putusan: '2026-12-11',
                                tanggal_minutasi: '2026-12-11',
                                tanggal_bht: null,
                                amar_putusan_dok: null,
                                has_banding: 0,
                                has_kasasi: 0,
                                has_arsip: 0
                            }
                        ]
                    }
                }
            }),
            staff: async () => ({
                staff: [{ role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', sipp_nip: '198512022012121001' }]
            })
        }
    });

    await service.syncStaffFromSipp();
    const pp = service.listContacts()[0];
    service.updateContact(pp.id, { phone: '081211112222' });
    service.updateConfig({
        bot_commands_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP'
    });

    const now0800 = new Date('2026-12-11T01:00:00Z'); // 08:00 WIB
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'manual', now: now0800 });

    const bhtPreview = service.previewAlert({ scope: 'bht_morning', now: now0800 });
    assert.equal(bhtPreview.scope, 'bht_morning');
    assert.equal(bhtPreview.caseCount, 1);
    assert.ok(bhtPreview.text.includes('27/Pdt.P/2026/PN Ntn'));

    const sorePreview = service.previewAlert({ scope: 'sidang_and_bht', now: new Date('2026-12-11T08:00:00Z') });
    assert.equal(sorePreview.scope, 'sidang_and_bht');
    assert.ok(sorePreview.text.includes('27/Pdt.P/2026/PN Ntn'));

    const cmdBht = await service.handleIncomingCommand({ remoteJid: '120363000111@g.us', text: '!cepu bht' }, now0800);
    assert.equal(cmdBht.replied, true);
    assert.equal(cmdBht.command, 'bht');
    assert.equal(wa.sent.length, 1);

    // Resolve overdue finding and run audit check again -> daily stats audit_cases resets cleanly
    hasOverdue = false;
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'manual', now: new Date('2026-12-11T01:10:00Z') });
    const row = db.prepare('SELECT audit_cases, audit_findings FROM sicepu_daily_stats WHERE stat_date = ?').get('2026-12-11');
    assert.equal(row.audit_cases, 1); // only 27/Pdt.P BHT remains (down from 2)
    db.close();
});

test('SiCepuService validates wa_format & dashboard_url, merges single-header unified alerts, and handles !cepu saya', async () => {
    const db = createTestDb();
    const wa = createMockWa(true);
    const service = new SiCepuService({
        db,
        whatsappService: wa,
        sippReader: {
            full: async dates => ({
                check: {
                    dates,
                    hearings: [
                        {
                            sidang_id: 1,
                            perkara_id: 42,
                            nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                            alur_perkara_id: 2,
                            urutan: 1,
                            tanggal_sidang: '2026-12-11',
                            jam_sidang: '08:00:00',
                            agenda: 'Sidang Pertama',
                            edoc_bas: null,
                            has_next_hearing: 0,
                            staff: { panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }] }
                        },
                        {
                            sidang_id: 2,
                            perkara_id: 88,
                            nomor_perkara: '99/Pid.B/2026/PN Ntn',
                            alur_perkara_id: 111,
                            urutan: 1,
                            tanggal_sidang: '2026-12-11',
                            jam_sidang: '09:00:00',
                            agenda: 'Dakwaan',
                            edoc_bas: null,
                            has_next_hearing: 0,
                            staff: { panitera: [{ panitera_nama: 'PP Lain', panitera_nip: '199000000000000001' }] }
                        }
                    ]
                },
                audit: {
                    today: '2026-12-11',
                    month_start: '2026-12-01',
                    staff_by_perkara: {
                        '42': {
                            panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }],
                            jurusita: [],
                            hakim: []
                        }
                    },
                    groups: {
                        post_decision: [
                            {
                                perkara_id: 42,
                                nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                                alur_perkara_id: 2,
                                tanggal_putusan: '2026-12-11',
                                tanggal_minutasi: '2026-12-11',
                                tanggal_bht: null,
                                amar_putusan_dok: null,
                                has_banding: 0,
                                has_kasasi: 0,
                                has_arsip: 0
                            }
                        ]
                    }
                }
            }),
            staff: async () => ({
                staff: [{ role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', sipp_nip: '198512022012121001' }]
            })
        }
    });

    assert.throws(() => service.updateConfig({ dashboard_url: 'ftp://invalid-host' }), /http/);
    const updated = service.updateConfig({
        bot_commands_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        wa_format: 'compact',
        dashboard_url: 'http://192.168.1.2:3000/si-cepu'
    });
    assert.equal(updated.wa_format, 'compact');
    assert.equal(updated.dashboard_url, 'http://192.168.1.2:3000/si-cepu');

    await service.syncStaffFromSipp();
    const pp = service.listContacts()[0];
    service.updateContact(pp.id, { phone: '081211112222' });

    const now1500 = new Date('2026-12-11T08:00:00Z');
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'manual', now: now1500 });

    // Single-header unified alert for sidang_and_bht
    const sorePreview = service.previewAlert({ scope: 'sidang_and_bht', now: now1500 });
    assert.equal((sorePreview.text.match(/SI CEPU/g) || []).length, 1);
    assert.ok(sorePreview.text.includes('▸ *SIDANG HARI INI*'));
    assert.ok(sorePreview.text.includes('▸ *BHT & UNGGAH*'));
    assert.ok(sorePreview.text.includes('🔗 Detail: http://192.168.1.2:3000/si-cepu'));

    // !cepu saya for registered sender only includes sender's cases
    const personalRes = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222:5@s.whatsapp.net', text: '!cepu saya' },
        now1500
    );
    assert.equal(personalRes.replied, true);
    assert.equal(personalRes.matched, true);
    assert.ok(wa.sent[0].text.includes('27/Pdt.P/2026/PN Ntn'));
    assert.equal(wa.sent[0].text.includes('99/Pid.B/2026/PN Ntn'), false);

    // !cepu saya for unregistered sender responds with onboarding note
    const unknownRes = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '628999999999@s.whatsapp.net', text: '/cek saya' },
        new Date('2026-12-11T08:02:00Z')
    );
    assert.equal(unknownRes.replied, true);
    assert.equal(unknownRes.matched, false);
    assert.ok(wa.sent[1].text.includes('belum terdaftar'));

    db.close();
});
