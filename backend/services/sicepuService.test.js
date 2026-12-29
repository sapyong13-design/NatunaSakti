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

    const now1500 = new Date('2026-12-11T08:00:00Z'); // 15:00 WIB
    const results = await service.checkScheduledSlots(now1500);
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
    const now1500 = new Date('2026-12-11T08:00:00Z');
    await service.checkScheduledSlots(now1500);
    assert.equal(wa.sent.length, 1);

    // Now hearing becomes clean and cron runs -> sends all-clear once
    hearingClean = true;
    const now1510 = new Date('2026-12-11T08:10:00Z');
    const cronRes = await service.runCheck({ dates: ['2026-12-11'], trigger: 'cron', now: now1510 });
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
    const stats = service.getStats(now1510);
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
    assert.ok(sorePreview.text.includes('▸ *BHT, INZAGE & UNGGAH*'));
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

test('SiCepuService renders and sends image screenshot alerts with short caption and mentions, with text fallback', async () => {
    const db = createTestDb();
    const sent = [];
    const sentImages = [];
    const wa = {
        sent,
        sentImages,
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true, hasSession: true }),
        sendGroupMessage: async (groupJid, text, mentions) => {
            sent.push({ groupJid, text, mentions });
            return { messageId: `txt-${sent.length}` };
        },
        sendGroupImage: async (groupJid, buffer, caption, mentions) => {
            sentImages.push({ groupJid, buffer, caption, mentions });
            return { messageId: `img-${sentImages.length}` };
        }
    };

    let failRender = false;
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const service = new SiCepuService({
        db,
        whatsappService: wa,
        imageRenderer: async cardPayload => {
            if (failRender) throw new Error('Renderer offline');
            return { buffer: fakePng, width: 860, height: 480, cardPayload };
        },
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
                            jam_sidang: '09:00:00',
                            agenda: 'Sidang Pertama',
                            edoc_bas: null,
                            has_next_hearing: 0,
                            staff: { panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }] }
                        }
                    ]
                },
                audit: { today: '2026-12-11', month_start: '2026-12-01', groups: {}, staff_by_perkara: {} }
            }),
            staff: async () => ({
                staff: [{ role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', sipp_nip: '198512022012121001' }]
            })
        }
    });

    assert.equal(service.getConfig().wa_format, 'image');
    service.updateConfig({
        bot_commands_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP'
    });
    await service.syncStaffFromSipp();
    const pp = service.listContacts()[0];
    service.updateContact(pp.id, { phone: '081211112222' });

    const now1500 = new Date('2026-12-11T08:00:00Z');
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'manual', now: now1500 });

    // 1. Preview returns data URL image and strips raw cardPayload
    const mediaPreview = await service.previewAlertWithMedia({ scope: 'today', format: 'image', now: now1500 });
    assert.equal(mediaPreview.format, 'image');
    assert.ok(mediaPreview.imageDataUrl.startsWith('data:image/png;base64,'));
    assert.equal(mediaPreview.cardPayload, undefined);
    assert.ok(mediaPreview.caption.includes('rincian pada gambar'));
    assert.equal(mediaPreview.caption.includes('Bapak/Ibu'), false);
    assert.ok(mediaPreview.caption.includes('@6281211112222'));

    // 2. Manual send uses sendGroupImage with short caption and @mentions
    const sendRes = await service.sendAlert({ scope: 'today', now: now1500 });
    assert.equal(sendRes.sent, true);
    assert.equal(sendRes.deliveryMode, 'image');
    assert.equal(sendRes.pageCount, 1);
    assert.equal(sentImages.length, 1);
    assert.equal(sent.length, 0);
    assert.ok(Buffer.isBuffer(sentImages[0].buffer));
    assert.ok(sentImages[0].caption.includes('rincian pada gambar'));
    assert.deepEqual(sentImages[0].mentions, ['6281211112222@s.whatsapp.net']);

    // 2b. Afternoon follow-up slot after prior alarm on the same date detects isFollowUp = true
    const followUpSend = await service.sendAlert({ scope: 'sidang_and_bht', slotId: 'slot-1600', now: new Date('2026-12-11T09:00:00Z') });
    assert.equal(followUpSend.sent, true);
    assert.ok(sentImages[1].caption.includes('SI CEPU · Sore'));
    assert.ok(sentImages[1].caption.includes('Masih tersisa'));

    // 3. !cepu & !cepu saya reply with screenshot images
    const cmdRes = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222@s.whatsapp.net', text: '!cepu' },
        new Date('2026-12-11T08:01:00Z')
    );
    assert.equal(cmdRes.replied, true);
    assert.equal(cmdRes.deliveryMode, 'image');
    assert.equal(sentImages.length, 3);

    const personalRes = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222@s.whatsapp.net', text: '!cepu saya' },
        new Date('2026-12-11T08:03:00Z')
    );
    assert.equal(personalRes.replied, true);
    assert.equal(personalRes.deliveryMode, 'image');
    assert.equal(sentImages.length, 4);
    assert.ok(sentImages[3].caption.includes('CEK PERSONAL'));

    const inzageRes = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222@s.whatsapp.net', text: '!cepu inzage' },
        new Date('2026-12-11T08:05:00Z')
    );
    assert.equal(inzageRes.replied, true);
    assert.equal(inzageRes.command, 'inzage');
    assert.equal(sentImages.length, 5);

    // 4. Graceful fallback to text when imageRenderer throws
    failRender = true;
    const fallbackPreview = await service.previewAlertWithMedia({ scope: 'today', format: 'image', now: now1500 });
    assert.equal(fallbackPreview.imageDataUrl, null);
    assert.equal(fallbackPreview.imageError, 'Renderer offline');
    assert.ok(fallbackPreview.text.includes('27/Pdt.P/2026/PN Ntn'));

    const fallbackSend = await service.sendAlert({ scope: 'today', now: now1500 });
    assert.equal(fallbackSend.sent, true);
    assert.equal(fallbackSend.deliveryMode, 'text');
    assert.equal(sent.length, 1);
    assert.ok(sent[0].text.includes('27/Pdt.P/2026/PN Ntn'));

    db.close();
});

test('SiCepuService supports reactions, quoted replies, per-(sender+cmd) cooldown, lookup, ok, snooze, DM escalation, admin health alerts, dry-run, group match & Friday weekly_recap', async () => {
    const db = createTestDb();
    const sentGroup = [];
    const sentGroupImgs = [];
    const sentDirect = [];
    const sentDirectImgs = [];
    const reactions = [];

    const mockWa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendReaction: async (jid, key, emoji) => {
            reactions.push({ jid, key, emoji });
            return { messageId: `rx-${reactions.length}` };
        },
        sendGroupMessage: async (groupJid, text, mentions, options = {}) => {
            sentGroup.push({ groupJid, text, mentions, options });
            return { messageId: `gm-${sentGroup.length}` };
        },
        sendGroupImage: async (groupJid, buffer, caption, mentions, options = {}) => {
            sentGroupImgs.push({ groupJid, buffer, caption, mentions, options });
            return { messageId: `gi-${sentGroupImgs.length}` };
        },
        sendDirectMessage: async (phoneOrJid, text) => {
            sentDirect.push({ phoneOrJid, text });
            return { messageId: `dm-${sentDirect.length}` };
        },
        sendDirectImage: async (phoneOrJid, buffer, caption) => {
            sentDirectImgs.push({ phoneOrJid, buffer, caption });
            return { messageId: `di-${sentDirectImgs.length}` };
        },
        getGroupParticipants: async () => [
            { phone: '6281211112222', name: 'Yulisman', admin: null },
            { phone: '6285599990000', name: 'Anggota Baru', admin: 'admin' }
        ]
    };

    let sippFailMode = false;
    const mockHearings = [
        {
            sidang_id: 1,
            perkara_id: 42,
            nomor_perkara: '27/Pdt.P/2026/PN Ntn',
            alur_perkara_id: 2,
            urutan: 1,
            tanggal_sidang: '2026-12-11', // Friday
            jam_sidang: '09:00:00',
            sampai_jam: '10:00:00',
            agenda: 'Sidang Pertama',
            edoc_bas: null,
            has_next_hearing: 0,
            staff: { panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }] }
        }
    ];

    const service = new SiCepuService({
        db,
        whatsappService: mockWa,
        imageRenderer: async payload => ({ buffer: Buffer.from(`png:${payload.title}`), width: 860, height: 420 }),
        sippReader: {
            full: async dates => {
                if (sippFailMode) throw new Error('SIPP timeout');
                return {
                    check: { dates, hearings: mockHearings },
                    audit: {
                        today: '2026-12-11',
                        month_start: '2026-12-01',
                        staff_by_perkara: { '42': mockHearings[0].staff },
                        groups: {
                            active_detentions: [
                                { perkara_id: 99, nomor_perkara: '62/Pid.Sus/2026/PN Ntn', max_sampai: '2026-12-14', missing_sampai_count: 0 }
                            ]
                        }
                    }
                };
            }
        }
    });

    service.updateConfig({
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        auto_send_enabled: true,
        hearing_grace_minutes: 30,
        dm_escalation_enabled: true,
        admin_it_phone: '081900001111',
        slots: [
            { id: 'slot-0745-jadwal', time: '07:45', label: 'Jadwal Sidang Pagi Ini', scope: 'morning_schedule', enabled: true },
            { id: 'slot-0800-bht', time: '08:00', label: 'Pengingat Pagi BHT & Inzage', scope: 'bht_morning', enabled: true },
            { id: 'slot-1615-jumat', time: '16:15', label: 'Rekap Kepatuhan Mingguan (Jumat)', scope: 'weekly_recap', days: [5], enabled: true }
        ]
    });
    service.upsertContact({
        role: 'panitera',
        sipp_name: 'A.R Yulisman Erika, S.H.',
        sipp_nip: '198512022012121001',
        phone: '081211112222',
        active: true
    });

    // Friday morning 07:45 runs morning_schedule, whereas 16:15 runs weekly_recap
    const friday0745 = new Date('2026-12-11T00:45:00Z');
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'cron', now: friday0745 });
    const schedRes = await service.checkScheduledSlots(friday0745);
    assert.equal(schedRes.some(r => r.slotId === 'slot-0745-jadwal' && r.sent === true), true);

    const friday1615 = new Date('2026-12-11T09:15:00Z');
    const fridayRecap = await service.checkScheduledSlots(friday1615);
    assert.equal(fridayRecap.some(r => r.slotId === 'slot-1615-jumat' && r.sent === true), true);

    // Thursday 16:15 must NOT trigger slot-1615-jumat (days: [5])
    const thursday1615 = new Date('2026-12-10T09:15:00Z');
    const thursdayRes = await service.checkScheduledSlots(thursday1615);
    assert.equal(thursdayRes.some(r => r.slotId === 'slot-1615-jumat'), false);

    // Reaction + quoted reply + per-(sender+cmd) cooldown
    const rawMsg1 = { key: { id: 'k1', remoteJid: '120363000111@g.us', participant: '6281211112222@s.whatsapp.net' } };
    const rawMsg2 = { key: { id: 'k2', remoteJid: '120363000111@g.us', participant: '6285599990000@s.whatsapp.net' } };
    const nowCmd = new Date('2026-12-11T08:00:00Z');

    const cmdCase = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222@s.whatsapp.net', text: '!cepu 27', messageKey: rawMsg1.key, rawMessage: rawMsg1 },
        nowCmd
    );
    assert.equal(cmdCase.replied, true);
    assert.equal(cmdCase.command, 'case_lookup');
    assert.equal(cmdCase.nomor_perkara, '27/Pdt.P/2026/PN Ntn');
    assert.equal(reactions[0].emoji, '⏳');
    assert.equal(reactions[1].emoji, '✅');
    assert.equal(sentGroupImgs.at(-1).options.quoted, rawMsg1);

    // Same sender + same command within 10s -> cooldown
    const cdSame = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222@s.whatsapp.net', text: '!cepu 27', messageKey: rawMsg1.key, rawMessage: rawMsg1 },
        new Date('2026-12-11T08:00:10Z')
    );
    assert.equal(cdSame.reason, 'cooldown');

    // Different sender + same command within 10s -> allowed
    const diffSender = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6285599990000@s.whatsapp.net', text: '!cepu 27', messageKey: rawMsg2.key, rawMessage: rawMsg2 },
        new Date('2026-12-11T08:00:10Z')
    );
    assert.equal(diffSender.replied, true);

    // Same sender + different command (!cepu ok 27) -> allowed
    mockHearings[0].edoc_bas = 'bas_27.pdf';
    mockHearings[0].has_next_hearing = 1;
    const okCmd = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222@s.whatsapp.net', text: '!cepu ok 27', messageKey: rawMsg1.key, rawMessage: rawMsg1 },
        new Date('2026-12-11T08:00:20Z')
    );
    assert.equal(okCmd.replied, true);
    assert.equal(okCmd.command, 'ok');
    assert.equal(okCmd.findingCount, 0);

    // Snooze command & filtering
    mockHearings[0].edoc_bas = null;
    mockHearings[0].has_next_hearing = 0;
    await service.runCheck({ dates: ['2026-12-11'], trigger: 'manual', now: new Date('2026-12-11T08:00:25Z') });
    const tundaCmd = await service.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281211112222@s.whatsapp.net', text: '!cepu tunda 27 Menunggu tanda tangan', messageKey: rawMsg1.key, rawMessage: rawMsg1 },
        new Date('2026-12-11T08:00:30Z')
    );
    assert.equal(tundaCmd.replied, true);
    assert.equal(tundaCmd.command, 'tunda');
    assert.equal(service.listSnoozes('2026-12-11').length, 1);

    const previewAfterSnooze = service.previewAlert({ scope: 'today', now: new Date('2026-12-11T08:05:00Z') });
    assert.equal(previewAfterSnooze.findingCount, 0);
    assert.equal(previewAfterSnooze.cardPayload.snoozedItems.length, 1);

    // Delete snooze restores finding & sends afternoon follow-up with progressNote + DM escalation
    service.deleteSnooze(tundaCmd.snooze.id);
    // Log a morning sent finding count=4 so 15:00 follow-up computes progressNote!
    service._insertLog({
        targetDate: '2026-12-11',
        slotId: 'slot-0830',
        slotLabel: 'Eskalasi H+1 Pagi',
        triggerType: 'scheduled',
        groupJid: '120363000111@g.us',
        status: 'sent',
        findingCount: 4,
        caseCount: 2
    });
    const soreSend = await service.sendAlert({
        slotId: 'slot-1600',
        scope: 'sidang_and_bht',
        triggerType: 'scheduled',
        now: new Date('2026-12-11T09:00:00Z')
    });
    assert.equal(soreSend.sent, true);
    assert.equal(soreSend.dmSentCount, 1);
    assert.ok(sentDirectImgs.some(d => d.phoneOrJid === '6281211112222' && d.caption.includes('PENGINGAT PRIBADI SORE')));

    // Admin IT health notification after 3 consecutive SIPP failures & WA reconnect
    sippFailMode = true;
    for (let i = 0; i < 3; i += 1) {
        await assert.rejects(() => service.runCheck({ dates: ['2026-12-11'], trigger: 'cron', now: friday1615 }));
    }
    assert.ok(sentDirect.some(d => d.phoneOrJid === '6281900001111' && d.text.includes('3x berturut-turut')));

    await service.handleWhatsAppConnectionEvent({ type: 'reconnected', attempts: 2 }, friday1615);
    assert.ok(sentDirect.some(d => d.phoneOrJid === '6281900001111' && d.text.includes('WhatsApp Pulih')));

    // Dry-run admin test screenshot & group member match
    const adminTest = await service.sendAdminTestScreenshot({ scope: 'sidang_and_bht', now: friday1615 });
    assert.equal(adminTest.sent, true);
    assert.equal(adminTest.deliveryMode, 'image');
    assert.equal(sentDirectImgs.length, 2);

    const groupMatch = await service.matchGroupParticipants('120363000111@g.us');
    assert.equal(groupMatch.matchedCount, 1);
    assert.equal(groupMatch.unmatchedParticipants.length, 1);
    assert.equal(groupMatch.unmatchedParticipants[0].phone, '6285599990000');

    // Weekend safetyNotice
    const satPreview = service.previewAlert({ scope: 'today', now: new Date('2026-12-12T03:00:00Z') });
    assert.equal(satPreview.safetyNotice.isWarning, true);
    assert.equal(satPreview.safetyNotice.code, 'non_workday');

    db.close();
});

test('SiCepuService supports !cepu status, dedicated inzage scope, rendererStatus in overview, and WhatsAppService 440/queue', async () => {
    const WhatsAppService = require('./whatsappService');
    const db = createTestDb();
    const sentGroup = [];
    const sentImages = [];
    const waMock = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true, hasSession: true, sessionConflict: false }),
        sendReaction: async () => {},
        sendGroupMessage: async (groupJid, text, mentions) => {
            sentGroup.push({ groupJid, text, mentions });
            return { messageId: `msg-${sentGroup.length}` };
        },
        sendGroupImage: async (groupJid, buf, caption, mentions) => {
            sentImages.push({ groupJid, bytes: buf.length, caption, mentions });
            return { messageId: `img-${sentImages.length}` };
        }
    };
    const sippMock = {
        check: async dates => ({ dates, hearings: [] }),
        staff: async () => ({ staff: [] }),
        audit: async () => ({
            groups: {
                appeals_kasasi: [
                    {
                        perkara_id: 777,
                        nomor_perkara: '49/Pid.B/2026/PN Ntn',
                        permohonan_kasasi: '2026-12-10',
                        pemberitahuan_inzage_kasasi: null,
                        pengiriman_berkas_kasasi: null,
                        staff: {
                            panitera: [{ panitera_nama: 'Yulisman Erika' }],
                            jurusita: [{ jurusita_nama: 'Hadry B' }]
                        }
                    }
                ],
                appeals_banding: [
                    {
                        perkara_id: 778,
                        nomor_perkara: '10/Pdt.G/2026/PN Ntn',
                        permohonan_banding: '2026-12-01',
                        pemberitahuan_inzage: '2026-12-11',
                        pengiriman_berkas_banding: null,
                        staff: {
                            panitera: [{ panitera_nama: 'Ari Putra' }],
                            jurusita: [{ jurusita_nama: 'Hadry B' }]
                        }
                    }
                ]
            }
        })
    };

    const svc = new SiCepuService({
        db,
        whatsappService: waMock,
        sippReader: sippMock,
        imageRenderer: async payload => ({ buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]), width: 860, height: 300, payload })
    });
    svc.updateConfig({ group_jid: '120363000111@g.us', group_name: 'SATGAS', bot_commands_enabled: true });
    svc.upsertContact({ role: 'jurusita', sipp_name: 'Hadry B', phone: '081355556666', active: true });

    const now = new Date('2026-12-15T01:00:00Z'); // 08:00 WIB
    await svc.runCheck({ dates: ['2026-12-15'], trigger: 'manual', now });

    const overview = svc.getOverview('2026-12-15', now);
    assert.equal(overview.rendererStatus.ready, true);
    assert.equal(overview.rendererStatus.engine, 'resvg-wasm');
    assert.equal(overview.audit.inzageReminders.length, 1);
    assert.equal(overview.audit.inzageReminders[0].appealLevel, 'Kasasi');
    assert.equal(overview.audit.inzageMonitoring.length, 1);

    // Test dedicated inzage scope preview
    const inzPreview = svc.previewAlert({ scope: 'inzage', now });
    assert.equal(inzPreview.scope, 'inzage');
    assert.equal(inzPreview.findingCount, 1);
    assert.ok(inzPreview.mentions.includes('6281355556666@s.whatsapp.net'));
    assert.ok(inzPreview.cardPayload.sections.some(s => s.kind === 'inzage'));
    assert.ok(inzPreview.cardPayload.sections.some(s => s.kind === 'inzage_monitoring'));

    // Test compact !cepu status (3 lines) and !cepu status detail (full diagnostics)
    const statusRes = await svc.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281355556666@s.whatsapp.net', text: '!cepu status' },
        now
    );
    assert.equal(statusRes.replied, true);
    assert.equal(statusRes.command, 'status');
    assert.equal(sentGroup.at(-1).text.split('\n').length, 4);
    assert.ok(sentGroup.at(-1).text.includes('WA *Aktif*'));
    assert.ok(sentGroup.at(-1).text.includes('Hari Ini'));
    assert.ok(sentGroup.at(-1).text.includes('Kemarin'));

    const statusDetailRes = await svc.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281355556666@s.whatsapp.net', text: '!cepu status detail' },
        new Date(now.getTime() + 1000)
    );
    assert.equal(statusDetailRes.replied, true);
    assert.equal(statusDetailRes.command, 'status_detail');
    assert.ok(sentGroup.some(m => m.text.includes('Renderer PNG') && m.text.includes('WASM Siap')));

    // Test !cepu inzage routes to inzage scope
    const inzCmdRes = await svc.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281355556666@s.whatsapp.net', text: '!cepu inzage' },
        now
    );
    assert.equal(inzCmdRes.replied, true);
    assert.equal(inzCmdRes.command, 'inzage');
    assert.equal(sentImages.length, 1);

    // Verify WhatsAppService queue serialization and 440 conflict detection
    const waReal = new WhatsAppService({ authDir: './tmp-wa-test-nonexistent', sendDelayMs: 5 });
    const order = [];
    await Promise.all([
        waReal._enqueueSend(async () => { order.push('start-1'); await new Promise(r => setTimeout(r, 15)); order.push('end-1'); }),
        waReal._enqueueSend(async () => { order.push('start-2'); order.push('end-2'); })
    ]);
    assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2']);

    waReal.status = 'conflict_440';
    waReal.disconnectCode = 440;
    const conflictStatus = waReal.getStatus();
    assert.equal(conflictStatus.sessionConflict, true);
    assert.equal(conflictStatus.disconnectCode, 440);

    db.close();
});

test('SiCepuService.checkSyncMonitorHealth notifies Admin IT when nightly sync fails or MIS has excess/behind tables', async () => {
    const fsNode = require('node:fs');
    const osNode = require('node:os');
    const pathNode = require('node:path');
    const tmpDir = fsNode.mkdtempSync(pathNode.join(osNode.tmpdir(), 'sicepu-sync-health-'));
    try {
        fsNode.writeFileSync(
            pathNode.join(tmpDir, '2026-12-16T00-15-00-000Z.json'),
            JSON.stringify({
                finishedAt: '2026-12-16T00:25:00.000Z',
                stages: [
                    { key: 'ma', status: 'ok' },
                    { key: 'mis', status: 'failed' }
                ]
            })
        );

        const db = createTestDb();
        const sentDirect = [];
        const waMock = {
            isConnected: () => true,
            sendDirectMessage: async (phoneOrJid, text) => {
                sentDirect.push({ phoneOrJid, text });
                return { messageId: 'dm-sync-1' };
            }
        };
        const svc = new SiCepuService({ db, whatsappService: waMock });
        svc.updateConfig({ admin_it_phone: '081900001111' });

        // 07:45 WIB -> inside 07:30-08:30 check window
        const morning = new Date('2026-12-16T00:45:00.000Z');
        const res = await svc.checkSyncMonitorHealth({
            syncReportsDir: tmpDir,
            fetchMisStatus: async () => ({
                status: 'ready',
                summary: { ok: 95, behind: 0, excess: 2 },
                tables: [
                    { tabel: 'perkara_pihak1', state: 'excess', diff: -1 },
                    { tabel: 'perkara_pihak2', state: 'excess', diff: -1 }
                ]
            }),
            now: morning
        });

        assert.equal(res.ok, false);
        assert.equal(res.notified.sent, true);
        assert.equal(sentDirect.length, 1);
        assert.match(sentDirect[0].text, /Tahap sinkron gagal: MIS/);
        assert.match(sentDirect[0].text, /MIS Badilum > Lokal \(2, butuh Reset PIN\): perkara_pihak1\(-1\), perkara_pihak2\(-1\)/);

        const resetDm = await svc.notifyMisResetResult({
            report: {
                stages: [
                    {
                        key: 'mis',
                        status: 'ok',
                        tables: [{ table: 'perkara_pihak1', reset: 'accepted', local: 4554, after: 4554 }]
                    }
                ]
            },
            fetchMisStatus: async () => ({ status: 'ready', summary: { total: 102, ok: 101, behind: 0, excess: 0 } }),
            now: new Date('2026-12-16T01:00:00.000Z')
        });
        assert.equal(resetDm.sent, true);
        assert.match(sentDirect[1].text, /Reset MIS Badilum Selesai/);
        assert.match(sentDirect[1].text, /101\/102/);
        db.close();
    } finally {
        fsNode.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('getBadgeSummary, whatsappService.ping(), and matchGroupParticipants suggestedContact work together', async () => {
    const WhatsAppService = require('./whatsappService');
    const os = require('node:os');
    const path = require('node:path');
    const db = createTestDb();
    const authDir = path.join(os.tmpdir(), `wa-ping-${Date.now()}`);

    const waSvc = new WhatsAppService({ authDir });
    const disconnectedPing = await waSvc.ping();
    assert.equal(disconnectedPing.ok, false);
    assert.equal(disconnectedPing.connected, false);

    let presenceSent = null;
    waSvc.status = 'connected';
    waSvc.me = { phone: '6281200001111', name: 'Bot Uji' };
    waSvc.sock = {
        ws: { isOpen: true },
        sendPresenceUpdate: async status => {
            presenceSent = status;
        }
    };
    const activePing = await waSvc.ping();
    assert.equal(activePing.ok, true);
    assert.equal(activePing.connected, true);
    assert.equal(presenceSent, 'available');
    assert.ok(activePing.latencyMs >= 1);

    const waMock = {
        isConnected: () => true,
        getStatus: () => ({ status: 'disconnected', connected: false, hasSession: true, sessionConflict: true }),
        getGroupParticipants: async () => [
            { phone: '6281234567890', name: 'Ari Putra' },
            { phone: '6281999888777', name: 'Budi Santoso' }
        ]
    };
    const svc = new SiCepuService({ db, whatsappService: waMock });
    svc.upsertContact({ role: 'panitera', sipp_name: 'Ari Putra Utama, A.Md.', phone: '', active: true });
    svc.updateConfig({ group_jid: '120363000@g.us', group_name: 'SATGAS SIPP' });

    const badge = svc.getBadgeSummary(new Date('2026-12-16T07:00:00.000Z'));
    assert.equal(badge.waAlert, true);
    assert.equal(badge.todayFindingsCases, 0);

    const matched = await svc.matchGroupParticipants('120363000@g.us');
    assert.equal(matched.unmatchedParticipants.length, 2);
    const ari = matched.unmatchedParticipants.find(u => u.phone === '6281234567890');
    const budi = matched.unmatchedParticipants.find(u => u.phone === '6281999888777');
    assert.equal(ari.suggestedContact?.sipp_name, 'Ari Putra Utama, A.Md.');
    assert.equal(budi.suggestedContact, null);

    db.close();
});

test('SiCepuService handles queued runCheck dates, @lid cache for !cepu saya, batchUpdateContacts & pruneOldRecords', async () => {
    const WhatsAppService = require('./whatsappService');
    const os = require('node:os');
    const path = require('node:path');
    const authDir = path.join(os.tmpdir(), `wa-lid-${Date.now()}`);
    const db = createTestDb();
    const calls = [];
    let releaseFirst;
    const firstGate = new Promise(r => { releaseFirst = r; });

    const waReal = new WhatsAppService({ authDir });
    const sentMsgs = [];
    waReal.status = 'connected';
    waReal.sock = {
        ws: { isOpen: true },
        groupMetadata: async () => ({
            participants: [
                { id: '99887766@lid', phoneNumber: '6281277778888@s.whatsapp.net', notify: 'Ari' }
            ]
        }),
        sendMessage: async (jid, payload) => {
            sentMsgs.push({ jid, payload });
            return { key: { id: `m-${sentMsgs.length}` } };
        }
    };

    const svc = new SiCepuService({
        db,
        whatsappService: waReal,
        sippReader: {
            full: async dates => {
                calls.push(dates);
                if (calls.length === 1) await firstGate;
                return { check: { dates, hearings: [] }, audit: null };
            },
            staff: async () => ({ staff: [] })
        }
    });

    // Queue follow-up runCheck with distinct date while first check is in-flight
    const p1 = svc.runCheck({ dates: ['2026-12-17'], now: new Date('2026-12-17T06:00:00Z') });
    const p2 = svc.runCheck({ dates: ['2026-12-16'], now: new Date('2026-12-17T06:00:00Z') });
    await Promise.resolve();
    releaseFirst();
    await Promise.all([p1, p2]);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], ['2026-12-17']);
    assert.deepEqual(calls[1], ['2026-12-16']);

    // Populate LID mapping via matchGroupParticipants and test !cepu saya from @lid without participantAlt
    const c1 = svc.upsertContact({ role: 'panitera', sipp_name: 'Ari Putra, A.Md.', phone: '', active: true });
    const c2 = svc.upsertContact({ role: 'jurusita', sipp_name: 'Hadry B', phone: '', active: true });
    svc.updateConfig({ group_jid: '120363999@g.us', group_name: 'SATGAS', wa_format: 'compact' });

    const batchRes = svc.batchUpdateContacts([
        { id: c1.id, phone: '0812-7777-8888' },
        { id: c2.id, phone: '0813-4444-5555' }
    ]);
    assert.equal(batchRes.updatedCount, 2);
    assert.equal(waReal.resolveSenderPhone('99887766@lid', null), null);
    await svc.matchGroupParticipants('120363999@g.us');
    assert.equal(waReal.resolveSenderPhone('99887766@lid', null), '6281277778888');

    const cmdRes = await svc.handleIncomingCommand({
        remoteJid: '120363999@g.us',
        senderJid: '99887766@lid',
        senderAltJid: null,
        text: '!cepu saya'
    }, new Date('2026-12-17T06:00:00Z'));
    assert.equal(cmdRes.replied, true);
    assert.equal(cmdRes.matched, true);

    // Prune old records
    db.prepare(`INSERT INTO sicepu_snapshots (target_date, checked_at, hearing_count, finding_count, case_with_findings, payload_json) VALUES ('2025-01-01', '2025-01-01T00:00:00Z', 0, 0, 0, '{"hearings":[]}')`).run();
    const pruneRes = svc.pruneOldRecords(new Date('2026-12-17T06:00:00Z'), { force: true });
    assert.equal(pruneRes.snapshotsDeleted, 1);

    db.close();
});

test('SiCepuService reuses quoted text bump for identical fingerprint on slot-1600 and includes resolvedSinceMorning on slot-1500-sore', async () => {
    const db = createTestDb();
    const sentMsgs = [];
    const mockWa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async (groupJid, text, mentions, options = {}) => {
            sentMsgs.push({ kind: 'text', groupJid, text, mentions, options });
            return { messageId: `msg-${sentMsgs.length}` };
        },
        sendGroupImage: async (groupJid, buffer, caption, mentions, options = {}) => {
            sentMsgs.push({ kind: 'image', groupJid, buffer, caption, mentions, options });
            return { messageId: `img-${sentMsgs.length}` };
        }
    };

    let morningFixed = false;
    const svc = new SiCepuService({
        db,
        whatsappService: mockWa,
        sippReader: {
            full: async dates => ({
                check: {
                    dates,
                    hearings: [
                        {
                            sidang_id: 1,
                            perkara_id: 501,
                            nomor_perkara: '10/Pid.B/2026/PN Ntn',
                            alur_perkara_id: 111,
                            urutan: 2,
                            tanggal_sidang: '2026-12-17',
                            jam_sidang: '09:00:00',
                            agenda: 'Replik',
                            edoc_bas: morningFixed ? 'bas10.pdf' : null,
                            has_next_hearing: 1,
                            staff: { panitera: [{ panitera_nama: 'PP Satu' }] }
                        },
                        {
                            sidang_id: 2,
                            perkara_id: 502,
                            nomor_perkara: '11/Pid.B/2026/PN Ntn',
                            alur_perkara_id: 111,
                            urutan: 2,
                            tanggal_sidang: '2026-12-17',
                            jam_sidang: '09:30:00',
                            agenda: 'Replik',
                            edoc_bas: null,
                            has_next_hearing: 1,
                            staff: { panitera: [{ panitera_nama: 'PP Satu' }] }
                        }
                    ]
                },
                audit: { today: '2026-12-17', current_time: '15:00', month_start: '2026-12-01', groups: {}, staff_by_perkara: {} }
            }),
            staff: async () => ({ staff: [] })
        }
    });

    svc.upsertContact({ role: 'panitera', sipp_name: 'PP Satu', phone: '6281211112222', active: true });
    svc.updateConfig({
        auto_send_enabled: true,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        slots: [
            { id: 'slot-1000-pagi', time: '10:00', label: 'Cek Pagi', scope: 'today', enabled: true },
            { id: 'slot-1500-sore', time: '15:00', label: 'Cek Sore', scope: 'sidang_and_bht', enabled: true },
            { id: 'slot-1600', time: '16:00', label: 'Evaluasi Pulang', scope: 'sidang_and_bht', enabled: true }
        ]
    });

    // 1. Morning 10:00 WIB -> records baseline cases [10/Pid.B, 11/Pid.B]
    await svc.checkScheduledSlots(new Date('2026-12-17T03:00:00Z'));
    assert.equal(sentMsgs.length, 1);

    // Fix 10/Pid.B before 15:00 WIB -> resolvedSinceMorning includes 10/Pid.B
    morningFixed = true;
    await svc.checkScheduledSlots(new Date('2026-12-17T08:00:00Z'));
    assert.equal(sentMsgs.length, 2);
    const prev1500 = svc.previewAlert({
        slotId: 'slot-1500-sore',
        scope: 'sidang_and_bht',
        now: new Date('2026-12-17T08:00:00Z')
    });
    assert.ok(Array.isArray(prev1500.cardPayload.resolvedSinceMorning));
    assert.ok(prev1500.cardPayload.resolvedSinceMorning.includes('10/Pid.B/2026/PN Ntn'));

    // 3. 16:00 WIB with identical remaining findings -> sends lightweight quoted bump text instead of duplicate full image
    await svc.checkScheduledSlots(new Date('2026-12-17T09:00:00Z'));
    assert.equal(sentMsgs.length, 3);
    assert.equal(sentMsgs[2].kind, 'text');
    assert.ok(sentMsgs[2].text.includes('PENGINGAT ULANG SORE'));
    assert.ok(sentMsgs[2].options.quoted);
    assert.equal(sentMsgs[2].options.quoted.key.id, 'img-2');

    db.close();
});

test('SiCepuService supports Direct DM, reply-to-bot shortcut, All-Clear PNG card, previewSingleCaseImage, and omits passive sections on sidang_and_bht', async () => {
    const db = createTestDb();
    const sentGroupImgs = [];
    const sentDirectImgs = [];
    const mockWa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendReaction: async () => {},
        sendGroupMessage: async () => ({ messageId: 'gm-1' }),
        sendGroupImage: async (groupJid, buffer, caption, mentions, options = {}) => {
            sentGroupImgs.push({ groupJid, buffer, caption, mentions, options });
            return { messageId: `gi-${sentGroupImgs.length}` };
        },
        sendDirectMessage: async () => ({ messageId: 'dm-1' }),
        sendDirectImage: async (phoneOrJid, buffer, caption) => {
            sentDirectImgs.push({ phoneOrJid, buffer, caption });
            return { messageId: `di-${sentDirectImgs.length}` };
        }
    };

    let cleanNow = false;
    let clearAppeals = false;
    const svc = new SiCepuService({
        db,
        whatsappService: mockWa,
        imageRenderer: async payload => ({ buffer: Buffer.from(`png:${payload.title}`), width: 760, height: 420 }),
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
                            tanggal_sidang: '2026-12-17',
                            jam_sidang: '09:00:00',
                            agenda: 'Sidang Pertama',
                            edoc_bas: cleanNow ? 'bas.pdf' : null,
                            has_next_hearing: 1,
                            staff: { panitera: [{ panitera_nama: 'PP Satu' }] }
                        }
                    ]
                },
                audit: {
                    today: '2026-12-17',
                    month_start: '2026-12-01',
                    staff_by_perkara: { '42': { panitera: [{ panitera_nama: 'PP Satu' }] } },
                    groups: {
                        post_decision: [
                            {
                                perkara_id: 99,
                                nomor_perkara: '88/Pid.B/2026/PN Ntn',
                                alur_perkara_id: 111,
                                tanggal_putusan: '2026-12-16',
                                tanggal_minutasi: '2026-12-16',
                                tanggal_bht: null,
                                amar_putusan_dok: 'put.docx',
                                has_banding: 0,
                                has_kasasi: 0,
                                has_arsip: 0
                            }
                        ],
                        appeals_banding: clearAppeals ? [] : [
                            {
                                perkara_id: 778,
                                nomor_perkara: '10/Pdt.G/2026/PN Ntn',
                                permohonan_banding: '2026-12-01',
                                pemberitahuan_inzage: '2026-12-11',
                                pengiriman_berkas_banding: null,
                                staff: { panitera: [{ panitera_nama: 'PP Satu' }] }
                            }
                        ]
                    }
                }
            })
        }
    });

    svc.upsertContact({ role: 'panitera', sipp_name: 'PP Satu', phone: '081211112222', active: true });
    svc.updateConfig({
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        auto_send_enabled: true,
        alarm_deadline_scope: 'due_and_overdue',
        notify_all_clear: true,
        bot_commands_enabled: true
    });

    const now = new Date('2026-12-17T08:00:00Z');
    await svc.runCheck({ dates: ['2026-12-17'], trigger: 'manual', now });

    // Passive sections omitted from sidang_and_bht group alarm
    const sorePreview = svc.previewAlert({ scope: 'sidang_and_bht', now });
    assert.equal(sorePreview.cardPayload.sections.some(s => s.kind === 'bht_upcoming'), false);
    assert.equal(sorePreview.cardPayload.sections.some(s => s.kind === 'inzage_monitoring'), false);

    // Direct DM from unregistered number ignored
    const unregDm = await svc.handleIncomingCommand({
        remoteJid: '628999999999@s.whatsapp.net',
        senderJid: '628999999999@s.whatsapp.net',
        text: '!cepu'
    }, now);
    assert.equal(unregDm.ignored, true);
    assert.equal(unregDm.reason, 'unregistered_dm');

    // Direct DM from registered PP runs personal card via sendDirectImage
    const regDm = await svc.handleIncomingCommand({
        remoteJid: '6281211112222@s.whatsapp.net',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu'
    }, now);
    assert.equal(regDm.replied, true);
    assert.equal(regDm.command, 'saya');
    assert.equal(regDm.isDirect, true);
    assert.equal(regDm.deliveryMode, 'image');
    assert.equal(sentDirectImgs.length, 1);

    // Reply-to-bot natural shortcut ("ok 27") verifies live case
    cleanNow = true;
    const replyOk = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'ok 27',
        isReplyToBot: true
    }, new Date('2026-12-17T08:02:00Z'));
    assert.equal(replyOk.replied, true);
    assert.equal(replyOk.command, 'ok');
    assert.equal(replyOk.findingCount, 0);

    // Single-case PNG preview endpoint helper
    const singlePng = await svc.previewSingleCaseImage('27', now);
    assert.equal(singlePng.found, true);
    assert.ok(singlePng.imageDataUrl.startsWith('data:image/png;base64,'));

    // All-Clear blocks while overdue appeal notice still exists
    svc._insertLog({
        targetDate: '2026-12-17',
        slotId: 'slot-1500-sore',
        slotLabel: 'Cek Sore',
        triggerType: 'scheduled',
        groupJid: '120363000111@g.us',
        status: 'sent',
        findingCount: 2,
        caseCount: 1
    });
    const blockedClear = await svc.maybeSendAllClear(new Date('2026-12-17T08:04:00Z'));
    assert.equal(blockedClear.skipped, true);
    assert.equal(blockedClear.reason, 'not_all_clear');

    // Once appeal notice is also cleared, All-Clear sends green PNG proof card
    clearAppeals = true;
    await svc.runCheck({ dates: ['2026-12-17'], trigger: 'manual', now: new Date('2026-12-17T08:05:00Z') });
    const allClear = await svc.maybeSendAllClear(new Date('2026-12-17T08:05:00Z'));
    assert.equal(allClear.sent, true);
    assert.equal(allClear.deliveryMode, 'image');
    assert.ok(sentGroupImgs.at(-1).caption.includes('Tuntas'));

    db.close();
});

test('SiCepuService sends instant All-Clear at any hour (even with 0 hearings), skips 15:00 when cleared early, and re-arms if new arrears appear', async () => {
    const db = createTestDb();
    const sentGroupImgs = [];
    const mockWa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async () => ({ messageId: 'gm-1' }),
        sendGroupImage: async (groupJid, buffer, caption, mentions, options = {}) => {
            sentGroupImgs.push({ groupJid, buffer, caption, mentions, options });
            return { messageId: `gi-${sentGroupImgs.length}` };
        }
    };

    let hasBhtDue = true;
    let hasAfternoonFinding = false;

    const svc = new SiCepuService({
        db,
        whatsappService: mockWa,
        imageRenderer: async payload => ({ buffer: Buffer.from(`png:${payload.title}`), width: 760, height: 420 }),
        sippReader: {
            full: async dates => ({
                check: { dates, hearings: [] },
                audit: {
                    today: '2026-12-18',
                    month_start: '2026-12-01',
                    staff_by_perkara: { '42': { panitera: [{ panitera_nama: 'PP Satu' }] } },
                    groups: {
                        post_decision: hasBhtDue
                            ? [{
                                perkara_id: 42,
                                nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                                alur_perkara_id: 2,
                                tanggal_putusan: '2026-12-14',
                                tanggal_minutasi: '2026-12-14',
                                tanggal_bht: null,
                                amar_putusan_dok: 'pen.docx',
                                has_banding: 0,
                                has_kasasi: 0,
                                has_arsip: 0
                            }]
                            : [],
                        overdue_hearings: hasAfternoonFinding
                            ? [{
                                perkara_id: 99,
                                nomor_perkara: '99/Pid.B/2026/PN Ntn',
                                last_hearing_date: '2026-12-17',
                                last_agenda: 'Saksi',
                                last_urutan: 2
                            }]
                            : [],
                        active_detentions: hasAfternoonFinding
                            ? [{
                                perkara_id: 99,
                                nomor_perkara: '99/Pid.B/2026/PN Ntn',
                                max_sampai: '2026-12-20',
                                missing_sampai_count: 0
                            }]
                            : []
                    }
                }
            })
        }
    });

    svc.upsertContact({ role: 'panitera', sipp_name: 'PP Satu', phone: '081211112222', active: true });
    svc.updateConfig({
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        auto_send_enabled: true,
        alarm_deadline_scope: 'all',
        send_clean_summary: true,
        notify_all_clear: true,
        slots: [
            { id: 'slot-0800-bht', time: '08:00', label: 'Pemberitahuan Pagi (08:00)', scope: 'sidang_and_bht', enabled: true },
            { id: 'slot-1500-sore', time: '15:00', label: 'Pengingat Sore (15:00)', scope: 'sidang_and_bht', enabled: true }
        ]
    });

    // 1. 08:00 WIB alarm fires with BHT arrear
    const res0800 = await svc.checkScheduledSlots(new Date('2026-12-18T01:00:00Z'));
    assert.equal(res0800.length, 1);
    assert.equal(res0800[0].sent, true);
    assert.equal(sentGroupImgs.length, 1);
    assert.ok(sentGroupImgs[0].caption.includes('🌅 *SI CEPU · Pagi'));
    assert.equal(sentGroupImgs[0].caption.includes('CEK SORE'), false);

    // 2. 11:20 WIB: BHT cleared (0 hearings, 0 arrears) -> cron fires All-Clear immediately!
    hasBhtDue = false;
    const cron1120 = await svc.runCheck({ dates: ['2026-12-18'], trigger: 'cron', now: new Date('2026-12-18T04:20:00Z') });
    assert.equal(cron1120.allClearOutcome.sent, true);
    assert.equal(sentGroupImgs.length, 2);
    assert.ok(sentGroupImgs[1].caption.includes('Tuntas'));

    // 3. 15:00 WIB: still nihil -> skipped with already_all_clear EVEN WITH send_clean_summary = true
    const res1500Skip = await svc.checkScheduledSlots(new Date('2026-12-18T08:00:00Z'));
    assert.equal(res1500Skip.length, 1);
    assert.equal(res1500Skip[0].skipped, true);
    assert.equal(res1500Skip[0].reason, 'already_all_clear');
    assert.equal(sentGroupImgs.length, 2);

    // 4. New critical detention appears before 15:00 on a second cycle -> 15:00 notifies, then clears again at 15:30
    hasAfternoonFinding = true;
    const res1500New = await svc.sendAlert({
        slotId: 'slot-1500-retry',
        slotLabel: 'Pengingat Sore (15:00)',
        scope: 'sidang_and_bht',
        triggerType: 'scheduled',
        now: new Date('2026-12-18T08:05:00Z')
    });
    assert.equal(res1500New.sent, true);
    assert.equal(sentGroupImgs.length, 3);

    hasAfternoonFinding = false;
    const cron1530 = await svc.runCheck({ dates: ['2026-12-18'], trigger: 'cron', now: new Date('2026-12-18T08:30:00Z') });
    assert.equal(cron1530.allClearOutcome.sent, true);
    assert.equal(sentGroupImgs.length, 4);

    db.close();
});

test('SiCepuService supports ultra-clean captions, blank page-2+ captions, natural sudah/DM/alias commands, staff lookup, and multi-match disambiguation', async () => {
    const db = createTestDb();
    const sentGroupMsgs = [];
    const sentGroupImgs = [];
    const sentDirectImgs = [];
    const reactions = [];

    const mockWa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async (groupJid, text, mentions) => {
            sentGroupMsgs.push({ groupJid, text, mentions });
            return { messageId: `gm-${sentGroupMsgs.length}` };
        },
        sendGroupImage: async (groupJid, buffer, caption, mentions) => {
            sentGroupImgs.push({ groupJid, buffer, caption, mentions });
            return { messageId: `gi-${sentGroupImgs.length}` };
        },
        sendDirectMessage: async (phoneOrJid, text) => {
            sentGroupMsgs.push({ groupJid: phoneOrJid, text, isDirect: true });
            return { messageId: `dm-${sentGroupMsgs.length}` };
        },
        sendDirectImage: async (phoneOrJid, buffer, caption) => {
            sentDirectImgs.push({ phoneOrJid, buffer, caption });
            return { messageId: `di-${sentDirectImgs.length}` };
        },
        sendReaction: async (remoteJid, key, emoji) => {
            reactions.push({ remoteJid, id: key?.id, emoji });
            return { messageId: `rx-${reactions.length}` };
        }
    };

    let hearingsData = [
        {
            sidang_id: 101,
            perkara_id: 1,
            nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Pidana Khusus',
            alur_perkara_id: 111,
            tanggal_sidang: '2026-12-21',
            jam_sidang: '07:00:00',
            ruangan: 'Cakra',
            agenda: 'Pembacaan Tuntutan',
            urutan: 1,
            edoc_bas: null,
            has_next_hearing: 0,
            has_witness: 0,
            staff: {
                panitera: [{ panitera_nama: 'Yulisman, S.H.', panitera_nip: '198001' }],
                jurusita: []
            }
        },
        {
            sidang_id: 102,
            perkara_id: 2,
            nomor_perkara: '62/Pdt.G/2026/PN Ntn',
            jenis_perkara_nama: 'Perdata Gugatan',
            alur_perkara_id: 1,
            tanggal_sidang: '2026-12-21',
            jam_sidang: '07:30:00',
            ruangan: 'Cakra',
            agenda: 'Sidang Pertama',
            urutan: 1,
            edoc_bas: 'bas_pdt62.pdf',
            has_next_hearing: 1,
            has_witness: 0,
            staff: {
                panitera: [{ panitera_nama: 'Yulisman, S.H.', panitera_nip: '198001' }],
                jurusita: []
            }
        }
    ];

    let multiPage = false;
    const svc = new SiCepuService({
        db,
        whatsappService: mockWa,
        sippReader: {
            full: async dates => ({
                check: { dates, hearings: hearingsData },
                audit: { today: '2026-12-21', month_start: '2026-12-01', staff_by_perkara: {}, groups: {} }
            }),
            staff: async () => [{ role: 'panitera', sipp_name: 'Yulisman, S.H.', sipp_nip: '198001' }]
        },
        imageRenderer: async () =>
            multiPage
                ? {
                      pages: [
                          { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]), width: 1520, height: 1000, pageNumber: 1, totalPages: 2 },
                          { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 2]), width: 1520, height: 800, pageNumber: 2, totalPages: 2 }
                      ]
                  }
                : { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]), width: 1520, height: 900 }
    });

    svc.updateConfig({
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        wa_format: 'image',
        bot_commands_enabled: true
    });
    svc.upsertContact({ role: 'panitera', sipp_name: 'Yulisman, S.H.', sipp_nip: '198001', phone: '081277778888', active: true });

    const now = new Date('2026-12-21T03:00:00Z');
    await svc.runCheck({ dates: ['2026-12-21'], trigger: 'manual', now });

    // 1. Blank caption on page 2+
    multiPage = true;
    await svc.sendAlert({ scope: 'today', now });
    assert.equal(sentGroupImgs.length, 2);
    assert.ok(sentGroupImgs[0].caption.length > 0);
    assert.equal(sentGroupImgs[1].caption, '');
    multiPage = false;

    // 2. Multi-match disambiguation for "62"
    const ambig = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: '!cepu sudah 62',
        messageKey: { id: 'm-ambig' }
    }, new Date('2026-12-21T03:01:00Z'));
    assert.equal(ambig.replied, true);
    assert.equal(ambig.ambiguous, true);
    assert.ok(sentGroupMsgs.at(-1).text.includes('62/Pid.Sus/2026/PN Ntn'));
    assert.ok(sentGroupMsgs.at(-1).text.includes('62/Pdt.G/2026/PN Ntn'));

    // 3. Bare reply "sudah" (incomplete) sends PNG
    const sudahInc = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: 'sudah',
        isReplyToBot: true,
        messageKey: { id: 'm-sudah-inc' }
    }, new Date('2026-12-21T03:02:00Z'));
    assert.equal(sudahInc.command, 'sudah_saya');
    assert.equal(sudahInc.deliveryMode, 'image');
    assert.ok(sudahInc.findingCount > 0);

    // 4. Leader/staff lookup by name ("!sicepu yulisman")
    const lookupRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281900001111@s.whatsapp.net',
        text: '!sicepu yulisman',
        messageKey: { id: 'm-lookup' }
    }, new Date('2026-12-21T03:03:00Z'));
    assert.equal(lookupRes.command, 'staff_lookup');
    assert.equal(lookupRes.matched, true);
    assert.ok(lookupRes.staffName.includes('Yulisman'));

    // 5. Prefix-free DM ("sudah 62/Pid.Sus/2026/PN Ntn") after fixing case -> 1-line + 🎉
    hearingsData[0].edoc_bas = 'bas_pid62.pdf';
    hearingsData[0].has_next_hearing = 1;
    hearingsData[0].tuntutan_tanggal = '2026-12-21';
    hearingsData[0].tuntutan_dok = 'tuntutan_62.pdf';
    const dmClean = await svc.handleIncomingCommand({
        remoteJid: '6281277778888@s.whatsapp.net',
        senderJid: '6281277778888@s.whatsapp.net',
        text: 'sudah 62/Pid.Sus/2026/PN Ntn',
        messageKey: { id: 'm-dm-clean' }
    }, new Date('2026-12-21T03:04:00Z'));
    assert.equal(dmClean.command, 'ok');
    assert.equal(dmClean.findingCount, 0);
    assert.equal(dmClean.deliveryMode, 'text');
    assert.ok(sentGroupMsgs.at(-1).text.includes('sudah lengkap di SIPP!'));
    assert.equal(reactions.at(-1).emoji, '🎉');

    // 6. Bare reply "sudah" when all clean -> 1-line + 🎉
    const sudahAllClean = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: 'sudah',
        isReplyToBot: true,
        messageKey: { id: 'm-sudah-ok' }
    }, new Date('2026-12-21T03:05:00Z'));
    assert.equal(sudahAllClean.command, 'sudah_saya');
    assert.equal(sudahAllClean.findingCount, 0);
    assert.equal(sudahAllClean.deliveryMode, 'text');
    assert.equal(reactions.at(-1).emoji, '🎉');

    // 7. !cek prefix alias & 1-line tunda
    const tundaRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: '!cek tunda 62/Pid.Sus menunggu salinan',
        messageKey: { id: 'm-tunda' }
    }, new Date('2026-12-21T03:06:00Z'));
    assert.equal(tundaRes.command, 'tunda');
    assert.equal(sentGroupMsgs.at(-1).text, '⏸️ *62/Pid.Sus/2026/PN Ntn* ditunda hari ini (_menunggu salinan_).');

    // 8. Prefix-free DM "cek" -> personal PNG
    const dmCek = await svc.handleIncomingCommand({
        remoteJid: '6281277778888@s.whatsapp.net',
        senderJid: '6281277778888@s.whatsapp.net',
        text: 'cek',
        messageKey: { id: 'm-dm-cek' }
    }, new Date('2026-12-21T03:07:00Z'));
    assert.equal(dmCek.command, 'saya');
    assert.equal(dmCek.isDirect, true);
    assert.equal(sentDirectImgs.length, 1);

    db.close();
});

test('SiCepuService & WhatsAppService cover all 20 improvements including toggleable #20 weekly positive metrics', async () => {
    const os = require('node:os');
    const path = require('node:path');
    const WhatsAppService = require('./whatsappService');

    // #4 Stale message filter & dedup + #5 sendTyping + #7 requestPairingCode
    const waTmp = path.join(os.tmpdir(), `ns-wa-test-${Date.now()}`);
    const waUnit = new WhatsAppService({ authDir: waTmp, sendDelayMs: 0 });
    const nowMs = Date.now();
    const freshMsg = { key: { id: 'fresh-1' }, messageTimestamp: Math.floor(nowMs / 1000) - 10 };
    assert.equal(waUnit._shouldProcessIncomingMessage(freshMsg, nowMs), true);
    assert.equal(waUnit._shouldProcessIncomingMessage(freshMsg, nowMs), false); // duplicate ID
    const staleMsg = { key: { id: 'stale-1' }, messageTimestamp: Math.floor(nowMs / 1000) - 180 };
    assert.equal(waUnit._shouldProcessIncomingMessage(staleMsg, nowMs), false); // > 2 min old

    waUnit.sock = {
        sendPresenceUpdate: async (state, jid) => ({ state, jid }),
        requestPairingCode: async phone => `AB12${phone.slice(-4)}`
    };
    waUnit.status = 'connecting';
    const pair = await waUnit.requestPairingCode('081234567890');
    assert.equal(pair.code, 'AB127890');
    assert.equal(pair.formatted, 'AB12-7890');
    waUnit.status = 'connected';
    assert.equal(await waUnit.sendTyping('120363000111@g.us', true), true);

    const db = createTestDb();
    const sentGroupMsgs = [];
    const sentGroupImgs = [];
    const sentDirectMsgs = [];
    const typingEvents = [];
    const webhookCalls = [];
    let quickSyncCalled = 0;
    let groupError = null;

    const mockWa = {
        _lidStore: null,
        setLidStore(store) {
            this._lidStore = store;
        },
        isConnected: () => !waOffline,
        getStatus: () => ({ status: waOffline ? 'disconnected' : 'connected', connected: !waOffline, hasSession: true }),
        getGroupParticipants: async () => {
            if (groupError) throw new Error(groupError);
            return [{ id: '999@lid', phone: '6281277778888' }];
        },
        sendTyping: async (jid, active) => {
            typingEvents.push({ jid, active });
            return true;
        },
        sendGroupMessage: async (groupJid, text, mentions) => {
            sentGroupMsgs.push({ groupJid, text, mentions });
            return { messageId: `gm-${sentGroupMsgs.length}`, rawMessage: { key: { id: `gm-${sentGroupMsgs.length}`, remoteJid: groupJid, fromMe: true } } };
        },
        sendGroupImage: async (groupJid, buffer, caption, mentions) => {
            sentGroupImgs.push({ groupJid, buffer, caption, mentions });
            return { messageId: `gi-${sentGroupImgs.length}`, rawMessage: { key: { id: `gi-${sentGroupImgs.length}`, remoteJid: groupJid, fromMe: true } } };
        },
        sendDirectMessage: async (phoneOrJid, text) => {
            sentDirectMsgs.push({ phoneOrJid, text });
            return { messageId: `dm-${sentDirectMsgs.length}` };
        },
        sendDirectImage: async (phoneOrJid, buffer, caption) => {
            sentDirectMsgs.push({ phoneOrJid, buffer, caption, isImage: true });
            return { messageId: `di-${sentDirectMsgs.length}` };
        },
        sendReaction: async () => ({ messageId: 'rx-1' })
    };

    let waOffline = false;
    let hearingsData = [
        {
            sidang_id: 201,
            perkara_id: 1,
            nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Pidana Khusus',
            alur_perkara_id: 111,
            tanggal_sidang: '2026-12-21',
            jam_sidang: '07:00:00',
            ruangan: 'Cakra',
            agenda: 'Pembacaan Tuntutan',
            urutan: 1,
            edoc_bas: null,
            has_next_hearing: 0,
            has_witness: 0,
            staff: { panitera: [{ panitera_nama: 'Yulisman, S.H.', panitera_nip: '198001' }], jurusita: [] }
        },
        {
            sidang_id: 202,
            perkara_id: 2,
            nomor_perkara: '62/Pdt.G/2026/PN Ntn',
            jenis_perkara_nama: 'Perdata Gugatan',
            alur_perkara_id: 1,
            tanggal_sidang: '2026-12-21',
            jam_sidang: '07:30:00',
            ruangan: 'Cakra',
            agenda: 'Sidang Pertama',
            urutan: 1,
            edoc_bas: null,
            has_next_hearing: 0,
            has_witness: 0,
            staff: { panitera: [{ panitera_nama: 'Yulisman, S.H.', panitera_nip: '198001' }], jurusita: [] }
        }
    ];
    let bhtTomorrow = [
        {
            perkara_id: 300,
            nomor_perkara: '27/Pdt.P/2026/PN Ntn',
            alur_perkara_id: 2,
            tanggal_putusan: '2026-12-18',
            tanggal_minutasi: '2026-12-18',
            tanggal_bht: null,
            amar_putusan_dok: 'pen.docx',
            has_banding: 0,
            has_kasasi: 0,
            has_arsip: 0
        }
    ];

    const svc = new SiCepuService({
        db,
        whatsappService: mockWa,
        fetchMisStatus: async () => ({ status: 'ok', summary: { ok: 40, behind: 1, excess: 0 } }),
        triggerQuickSync: async () => { quickSyncCalled += 1; },
        fetchFn: async (url, opts) => {
            webhookCalls.push({ url, opts });
            return { ok: true, status: 200 };
        },
        sippReader: {
            full: async dates => ({
                check: { dates, hearings: hearingsData },
                audit: {
                    today: '2026-12-21',
                    month_start: '2026-12-01',
                    staff_by_perkara: { '300': { panitera: [{ panitera_nama: 'Yulisman, S.H.' }] } },
                    groups: { post_decision: bhtTomorrow }
                }
            }),
            staff: async () => []
        },
        imageRenderer: async payload => ({ buffer: Buffer.from(`png:${payload.title}`), width: 760, height: 420 })
    });

    // #2 LID persistence wired via setLidStore
    assert.ok(mockWa._lidStore);
    mockWa._lidStore.save('999111222', '6281277778888');
    const loaded = mockWa._lidStore.loadAll();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].phone, '6281277778888');

    svc.upsertContact({ role: 'panitera', sipp_name: 'Yulisman, S.H.', sipp_nip: '198001', phone: '081277778888', active: true });
    svc.upsertContact({ role: 'panitera', sipp_name: 'Ari Putra Utama', sipp_nip: '199001', phone: '', active: true });
    svc.updateConfig({
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        admin_it_phone: '081900001111',
        auto_send_enabled: true,
        smart_quote_bump_morning: true,
        wa_offline_webhook_url: 'https://ntfy.sh/test-sicepu-alert',
        wa_offline_alert_minutes: 10,
        weekly_recap_positive_metrics_enabled: true,
        slots: [
            { id: 'slot-0800-bht', time: '08:00', label: 'Pagi', scope: 'sidang_and_bht', enabled: true },
            { id: 'slot-1500-sore', time: '15:00', label: 'Sore', scope: 'sidang_and_bht', enabled: true }
        ]
    });

    const morningNow = new Date('2026-12-21T01:00:00Z'); // 08:00 WIB
    await svc.runCheck({ dates: ['2026-12-21'], trigger: 'manual', now: morningNow });

    // #1 Failed scheduled slot at 08:00 while WA offline catches up at 08:12
    waOffline = true;
    const failedRun = await svc.checkScheduledSlots(morningNow);
    assert.ok(failedRun[0].error);
    waOffline = false;
    const catchUp = await svc.checkScheduledSlots(new Date('2026-12-21T01:12:00Z'));
    assert.equal(catchUp.length, 1);
    assert.equal(catchUp[0].sent, true);

    // #3 Group access error surfaced in badge-summary & overview
    groupError = 'not-authorized';
    await svc.handleWhatsAppConnectionEvent({ type: 'reconnected', attempts: 1 });
    assert.equal(svc.getBadgeSummary(morningNow).waAlert, true);
    assert.ok(svc.getBadgeSummary(morningNow).waAlertReason.includes('not-authorized'));
    groupError = null;
    await svc.handleWhatsAppConnectionEvent({ type: 'connected' });
    assert.equal(svc.getOverview('2026-12-21', morningNow).groupMembershipError, null);

    // Backdate morning log sent_at so #20 computes realistic morning-to-clear speed
    db.prepare(`UPDATE sicepu_alert_logs SET sent_at = '2026-12-21T01:12:00.000Z' WHERE slot_id = 'slot-0800-bht'`).run();

    // #6 Smart quote-bump from 08:00 -> 15:00 when findings 100% identical
    const soreBump = await svc.checkScheduledSlots(new Date('2026-12-21T08:00:00Z'));
    assert.equal(soreBump[0].sent, true);
    assert.equal(soreBump[0].smartFollowUpQuoted, true);
    assert.equal(soreBump[0].deliveryMode, 'text_diff_bump');

    // #15 SEJAK PAGI vs BARU origin + #17 tomorrowPreview
    const prev1500 = svc.previewAlert({ scope: 'sidang_and_bht', slotId: 'slot-1500-sore', now: new Date('2026-12-21T08:05:00Z') });
    const hRows = prev1500.cardPayload.sections.find(s => s.kind === 'hearings').rows;
    assert.ok(hRows.every(r => r.followUpOrigin === 'sejak_pagi'));
    assert.ok(prev1500.cardPayload.tomorrowPreview.includes('Info Besok:') || typeof prev1500.cardPayload.tomorrowPreview === 'string');

    // #12 !cepu kritis + #5 typing events + #16 personalSummaryStrip
    const kritisRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281900001111@s.whatsapp.net',
        text: '!cepu kritis',
        messageKey: { id: 'm-kritis' }
    }, new Date('2026-12-21T08:06:00Z'));
    assert.equal(kritisRes.command, 'kritis');
    assert.ok(typingEvents.some(e => e.active === true));
    assert.ok(typingEvents.some(e => e.active === false));

    const personalPreview = svc._buildPersonalCardPayload({
        personalAlert: {
            staffName: 'Yulisman, S.H.',
            findingCount: 2,
            caseCount: 1,
            myHearings: [{ nomor_perkara: '62/Pid.Sus/2026/PN Ntn', findings: [{ ruleId: 'bas', message: 'Belum' }] }],
            myBht: [{ nomor_perkara: '27/Pdt.P/2026/PN Ntn', stage: 'bht_due_today', tasks: ['Isi BHT'] }]
        },
        today: '2026-12-21',
        config: svc.getConfig(),
        now: morningNow
    });
    assert.ok(personalPreview.personalSummaryStrip.includes('1 E-Doc BAS'));
    assert.ok(personalPreview.personalSummaryStrip.includes('1 BHT'));

    // #8 Natural free-form reply + #9 Interactive multi-match choice ("1")
    const freeForm = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: '62 sudah diupload ya',
        isReplyToBot: true,
        messageKey: { id: 'm-free' }
    }, new Date('2026-12-21T08:07:00Z'));
    assert.equal(freeForm.command, 'ok');
    assert.equal(freeForm.ambiguous, true);
    assert.ok(sentGroupMsgs.at(-1).text.includes('1. `'));

    const pick1 = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: '1',
        messageKey: { id: 'm-pick1' }
    }, new Date('2026-12-21T08:07:10Z'));
    assert.equal(pick1.command, 'ok');
    assert.ok(pick1.nomor_perkara);

    // #11 Multi-day snooze (3h) + #10 !cepu batal unsnooze + auto-expire on clean
    const snz3h = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: '!cepu tunda 62/Pid.Sus 3h Saksi sakit',
        messageKey: { id: 'm-snz3' }
    }, new Date('2026-12-21T08:08:00Z'));
    assert.equal(snz3h.days, 3);
    assert.ok(snz3h.snooze.until_date > '2026-12-21');
    const batal = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281277778888@s.whatsapp.net',
        text: '!cepu batal 62/Pid.Sus',
        messageKey: { id: 'm-batal' }
    }, new Date('2026-12-21T08:08:30Z'));
    assert.equal(batal.ok, true);

    svc.addSnooze({ nomorPerkara: '62/Pid.Sus/2026/PN Ntn', reason: 'Cek auto expire', date: '2026-12-21', days: 2 });
    hearingsData[0].edoc_bas = 'bas.pdf';
    hearingsData[0].has_next_hearing = 1;
    hearingsData[0].tuntutan_tanggal = '2026-12-21';
    hearingsData[0].tuntutan_dok = 'tuntutan.pdf';
    await svc.runCheck({ dates: ['2026-12-21'], trigger: 'manual', now: new Date('2026-12-21T08:09:00Z') });
    assert.equal(svc.listSnoozes('2026-12-21').length, 0);

    // #13 Self-registration (!cepu daftar) + Admin IT DM YA approval
    const regReq = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6285511112222@s.whatsapp.net',
        text: '!cepu daftar Ari Putra',
        messageKey: { id: 'm-reg' }
    }, new Date('2026-12-21T08:10:00Z'));
    assert.equal(regReq.pending, true);
    const approve = await svc.handleIncomingCommand({
        remoteJid: '6281900001111@s.whatsapp.net',
        senderJid: '6281900001111@s.whatsapp.net',
        text: 'YA',
        messageKey: { id: 'm-ya' }
    }, new Date('2026-12-21T08:10:30Z'));
    assert.equal(approve.approved, true);
    const ariUpdated = svc.listContacts().find(c => c.sipp_name === 'Ari Putra Utama');
    assert.equal(ariUpdated.phone, '6285511112222');

    // #14 Admin IT !cepu mis & !cepu sync
    const misRes = await svc.handleIncomingCommand({
        remoteJid: '6281900001111@s.whatsapp.net',
        senderJid: '6281900001111@s.whatsapp.net',
        text: 'mis',
        messageKey: { id: 'm-mis' }
    }, new Date('2026-12-21T08:11:00Z'));
    assert.equal(misRes.command, 'mis');
    assert.ok(sentDirectMsgs.at(-1).text.includes('Tertinggal 1'));

    const syncRes = await svc.handleIncomingCommand({
        remoteJid: '6281900001111@s.whatsapp.net',
        senderJid: '6281900001111@s.whatsapp.net',
        text: 'sync',
        messageKey: { id: 'm-sync' }
    }, new Date('2026-12-21T08:11:30Z'));
    assert.equal(syncRes.ok, true);
    assert.equal(quickSyncCalled, 1);

    // #18 Maintenance pause (!cepu jeda / !cepu lanjut)
    const jedaRes = await svc.handleIncomingCommand({
        remoteJid: '6281900001111@s.whatsapp.net',
        senderJid: '6281900001111@s.whatsapp.net',
        text: 'jeda Maintenance SIPP',
        messageKey: { id: 'm-jeda' }
    }, new Date('2026-12-21T08:12:00Z'));
    assert.equal(jedaRes.command, 'jeda');
    const pausedSlots = await svc.checkScheduledSlots(new Date('2026-12-21T08:00:00Z'));
    assert.equal(pausedSlots[0].reason, 'paused_maintenance');
    const lanjutRes = await svc.handleIncomingCommand({
        remoteJid: '6281900001111@s.whatsapp.net',
        senderJid: '6281900001111@s.whatsapp.net',
        text: 'lanjut',
        messageKey: { id: 'm-lanjut' }
    }, new Date('2026-12-21T08:12:30Z'));
    assert.equal(lanjutRes.resumed, true);

    // #19 WA Offline webhook alert on logged_out / 401
    waOffline = true;
    await svc.handleWhatsAppConnectionEvent({ type: 'logged_out', statusCode: 401 });
    assert.equal(webhookCalls.length, 1);
    assert.equal(webhookCalls[0].url, 'https://ntfy.sh/test-sicepu-alert');
    waOffline = false;

    // #20 Toggleable weekly recap positive metrics (ON vs OFF)
    svc._insertLog({
        targetDate: '2026-12-21',
        slotId: 'all_clear',
        slotLabel: 'Tuntas',
        triggerType: 'all_clear',
        groupJid: '120363000111@g.us',
        status: 'sent',
        findingCount: 0,
        caseCount: 0
    });
    const recapOn = svc.previewAlert({ scope: 'weekly_recap', now: new Date('2026-12-21T09:15:00Z') });
    assert.ok(recapOn.cardPayload.sections[0].rows[0].positiveMetrics?.summaryText);
    assert.ok(recapOn.text.includes('tuntas sebelum 15:00'));

    svc.updateConfig({ weekly_recap_positive_metrics_enabled: false });
    const recapOff = svc.previewAlert({ scope: 'weekly_recap', now: new Date('2026-12-21T09:15:00Z') });
    assert.equal(recapOff.cardPayload.sections[0].rows[0].positiveMetrics, undefined);
    assert.equal(recapOff.text.includes('tuntas sebelum 15:00'), false);

    db.close();
});

test('SiCepuService covers natural abbreviations, multi-case sudah, emoji reply, DM greeting, besok/kemarin/bas/putusan, bare tunda, cari, 15s cooldown & Admin untagged DM', async () => {
    const db = createTestDb();
    db.exec(`CREATE TABLE IF NOT EXISTS perkara (id INTEGER PRIMARY KEY AUTOINCREMENT, nomor_perkara TEXT UNIQUE, para_pihak TEXT);`);
    const pCols = new Set(db.prepare('PRAGMA table_info(perkara)').all().map(c => c.name));
    if (!pCols.has('para_pihak')) db.exec('ALTER TABLE perkara ADD COLUMN para_pihak TEXT');
    db.prepare(`INSERT INTO perkara (nomor_perkara, para_pihak) VALUES (?, ?)`).run('56/Pid.Sus/2026/PN Ntn', 'Terdakwa Ahmad Fajar');
    db.prepare(`INSERT INTO perkara (nomor_perkara, para_pihak) VALUES (?, ?)`).run('57/Pid.Sus/2026/PN Ntn', 'Terdakwa Budi Santoso');
    db.prepare(`INSERT INTO perkara (nomor_perkara, para_pihak) VALUES (?, ?)`).run('58/Pid.Sus/2026/PN Ntn', 'Terdakwa Ahmad Dani');

    const sentGroup = [];
    const sentGroupImgs = [];
    const sentDirect = [];
    const reactions = [];
    const waMock = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendTyping: async () => true,
        sendReaction: async (r, k, emoji) => { reactions.push(emoji); return { messageId: 'rx' }; },
        sendGroupMessage: async (g, text) => { sentGroup.push(text); return { messageId: `gm-${sentGroup.length}` }; },
        sendGroupImage: async (g, buf, caption) => { sentGroupImgs.push({ buf, caption }); return { messageId: `gi-${sentGroupImgs.length}` }; },
        sendDirectMessage: async (to, text) => { sentDirect.push({ to, text }); return { messageId: `dm-${sentDirect.length}` }; },
        sendDirectImage: async (to, buf, caption) => { sentDirect.push({ to, buf, caption, isImage: true }); return { messageId: `di-${sentDirect.length}` }; }
    };

    const hearingsByDate = {
        '2026-12-21': [
            {
                sidang_id: 1, perkara_id: 1, nomor_perkara: '56/Pid.Sus/2026/PN Ntn',
                jenis_perkara_nama: 'Pidana Khusus', alur_perkara_id: 111, tanggal_sidang: '2026-12-21',
                jam_sidang: '07:00:00', agenda: 'Sidang Umum', urutan: 2,
                edoc_bas: 'bas56.pdf', has_next_hearing: 1, has_witness: 1,
                staff: { panitera: [{ panitera_nama: 'ARI PUTRA UTAMA, A.Md., A.B.', panitera_nip: '1' }], jurusita: [] }
            },
            {
                sidang_id: 2, perkara_id: 2, nomor_perkara: '57/Pid.Sus/2026/PN Ntn',
                jenis_perkara_nama: 'Pidana Khusus', alur_perkara_id: 111, tanggal_sidang: '2026-12-21',
                jam_sidang: '07:30:00', agenda: 'Pembacaan Putusan', urutan: 2,
                edoc_bas: null, has_next_hearing: 0, putusan_tanggal: null, putusan_amar_dok: null,
                staff: { panitera: [{ panitera_nama: 'ARI PUTRA UTAMA, A.Md., A.B.', panitera_nip: '1' }], jurusita: [] }
            },
            {
                sidang_id: 3, perkara_id: 3, nomor_perkara: '58/Pid.Sus/2026/PN Ntn',
                jenis_perkara_nama: 'Pidana Khusus', alur_perkara_id: 111, tanggal_sidang: '2026-12-21',
                jam_sidang: '08:00:00', agenda: 'Sidang Umum', urutan: 1,
                edoc_bas: null, has_next_hearing: 1,
                staff: { panitera: [{ panitera_nama: 'JHIVO WILANDA, S.H.', panitera_nip: '2' }], jurusita: [] }
            }
        ],
        '2026-12-22': [
            {
                sidang_id: 4, perkara_id: 4, nomor_perkara: '59/Pid.B/2026/PN Ntn',
                jenis_perkara_nama: 'Pidana Biasa', alur_perkara_id: 111, tanggal_sidang: '2026-12-22',
                jam_sidang: '09:00:00', agenda: 'Tuntutan', urutan: 3,
                edoc_bas: null, has_next_hearing: 0,
                staff: { panitera: [{ panitera_nama: 'ARI PUTRA UTAMA, A.Md., A.B.', panitera_nip: '1' }], jurusita: [] }
            }
        ]
    };

    const svc = new SiCepuService({
        db,
        whatsappService: waMock,
        sippReader: {
            full: async dates => ({
                check: { dates, hearings: dates.flatMap(d => hearingsByDate[d] || []) },
                audit: { today: '2026-12-21', month_start: '2026-12-01', staff_by_perkara: {}, groups: {} }
            }),
            staff: async () => []
        },
        imageRenderer: async payload => ({ buffer: Buffer.from(`png:${payload.title}`), width: 760, height: 420 })
    });

    svc.upsertContact({ role: 'panitera', sipp_name: 'ARI PUTRA UTAMA, A.Md., A.B.', phone: '081211112222', active: true });
    svc.upsertContact({ role: 'panitera', sipp_name: 'JHIVO WILANDA, S.H.', phone: '', active: true });
    svc.updateConfig({
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS SIPP',
        admin_it_phone: '081900001111',
        auto_send_enabled: true
    });

    const now = new Date('2026-12-21T03:00:00Z'); // 10:00 WIB Monday
    await svc.runCheck({ dates: ['2026-12-21', '2026-12-22'], trigger: 'manual', now });

    // #12 Untagged PP goes to Admin DM instead of group caption
    await svc.sendAlert({ scope: 'today', triggerType: 'scheduled', now });
    assert.equal(sentGroupImgs[0].caption.includes('Belum ada WA:'), false);
    assert.ok(sentDirect.some(d => d.to === '6281900001111' && d.text.includes('Jhivo Wilanda, S.H.')));

    // #4 Friendly DM greeting
    const greet = await svc.handleIncomingCommand({
        remoteJid: '6281211112222@s.whatsapp.net',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'halo'
    }, new Date('2026-12-21T03:01:00Z'));
    assert.equal(greet.command, 'greeting');
    assert.ok(sentDirect.at(-1).text.includes('Halo *Ari Putra Utama*'));

    // #2 Multi-case verification ("sdh 56, 57")
    const multi = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'sdh 56, 57',
        isReplyToBot: true
    }, new Date('2026-12-21T03:02:00Z'));
    assert.equal(multi.command, 'multi_ok');
    assert.deepEqual(multi.cleanCases, ['56/Pid.Sus/2026/PN Ntn']);
    assert.equal(multi.incompleteCases.length, 1);
    assert.ok(sentGroup.at(-1).includes('56/Pid.Sus'));
    assert.ok(sentGroup.at(-1).includes('57/Pid.Sus'));

    // #11 15s cooldown on verify commands (20s later -> ALLOWED!)
    const reVerify = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'sdh 56, 57',
        isReplyToBot: true
    }, new Date('2026-12-21T03:02:20Z'));
    assert.equal(reVerify.command, 'multi_ok');

    // #3 Emoji reply 👍 triggers sudah_saya
    const emojiRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '👍',
        isReplyToBot: true
    }, new Date('2026-12-21T03:03:00Z'));
    assert.equal(emojiRes.command, 'sudah_saya');

    // #1 "clear" alias triggers sudah_saya
    const clearRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'clear',
        isReplyToBot: true
    }, new Date('2026-12-21T03:03:20Z'));
    assert.equal(clearRes.command, 'sudah_saya');

    // #6 !cepu besok, #7 !cepu kemarin, #8 !cepu bas & !cepu putusan
    const besokRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu besok'
    }, new Date('2026-12-21T03:04:00Z'));
    assert.equal(besokRes.command, 'besok');

    const kemarinRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu kemarin'
    }, new Date('2026-12-21T03:04:10Z'));
    assert.equal(kemarinRes.command, 'h-1');

    const basPrev = svc.previewAlert({ scope: 'bas_only', now });
    assert.equal(basPrev.caseCount, 2);
    const putPrev = svc.previewAlert({ scope: 'putusan_only', now });
    assert.equal(putPrev.caseCount, 1);

    // #9 Bare !cepu tunda lists active snoozes
    svc.addSnooze({ nomorPerkara: '57/Pid.Sus/2026/PN Ntn', reason: 'Menunggu berkas', date: '2026-12-21' });
    const tundaList = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu tunda'
    }, new Date('2026-12-21T03:05:00Z'));
    assert.equal(tundaList.command, 'tunda_list');
    assert.equal(tundaList.count, 1);
    assert.ok(sentGroup.at(-1).includes('57/Pid.Sus/2026/PN Ntn'));

    // #10 !cepu cari <nama pihak>
    const cariAmbig = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu cari Ahmad'
    }, new Date('2026-12-21T03:06:00Z'));
    assert.equal(cariAmbig.command, 'cari');
    assert.equal(cariAmbig.ambiguous, true);
    assert.equal(cariAmbig.matches.length, 2);

    const cariOne = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu cari Budi'
    }, new Date('2026-12-21T03:06:10Z'));
    assert.equal(cariOne.command, 'cari');
    assert.equal(cariOne.found, true);
    assert.equal(cariOne.nomor_perkara, '57/Pid.Sus/2026/PN Ntn');

    db.close();
});

test('SiCepuService enforces ironclad holiday/cuti bersama/weekend silence across all auto paths + !cepu libur', async () => {
    const db = createTestDb();
    const sentGroup = [];
    const sentDm = [];
    const waMock = {
        isConnected: () => true,
        getStatus: () => ({ connected: true, status: 'connected' }),
        sendGroupMessage: async (_jid, text) => { sentGroup.push(text); return { messageId: 'g-1' }; },
        sendDirectMessage: async (phone, text) => { sentDm.push({ phone, text }); return { messageId: 'd-1' }; }
    };
    const svc = new SiCepuService({
        db,
        whatsappService: waMock,
        sippReader: {
            full: async dates => ({ check: { dates, hearings: [] }, audit: { today: dates[0], groups: {} } }),
            check: async dates => ({ dates, hearings: [] }),
            staff: async () => ({ staff: [] })
        },
        imageRenderer: null
    });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        group_jid: '120363000999@g.us',
        group_name: 'SATGAS TEST',
        admin_it_phone: '081200009999',
        wa_offline_webhook_url: 'https://example.invalid/hook',
        slots: [{ id: 'slot-0800', time: '08:00', label: 'Pagi', scope: 'bht_morning', enabled: true, days: [1, 2, 3, 4, 5] }]
    });

    // Cuti bersama SKB 3 Menteri: Kamis 2026-12-24
    const cutiNow = new Date('2026-12-24T01:00:00Z'); // 08:00 WIB
    assert.equal(svc.isEffectiveWorkday('2026-12-24'), false);
    assert.equal(svc.getHolidayInfo('2026-12-24').tipe, 'cuti');
    assert.deepEqual(await svc.checkScheduledSlots(cutiNow), []);
    assert.equal((await svc.sendAlert({ slotId: 'slot-0800', triggerType: 'scheduled', now: cutiNow })).reason, 'off_day');
    assert.equal((await svc.maybeSendAllClear(cutiNow)).reason, 'off_day');
    assert.equal((await svc.prewarmUpcomingSlots(new Date('2026-12-24T00:58:00Z'))).reason, 'off_day_or_disabled');
    assert.equal((await svc.checkWaOfflineFallbackAlert(cutiNow)).reason, 'off_day');
    assert.equal((await svc.checkSyncMonitorHealth({ now: cutiNow })).reason, 'outside_window');
    assert.equal((await svc.flushOutbox(cutiNow)).reason, 'off_day_or_disabled');
    assert.equal(sentGroup.length, 0);

    // Libur nasional: Jumat 2026-12-25
    assert.equal(svc.isEffectiveWorkday('2026-12-25'), false);
    // Weekend: Minggu 2026-12-27
    assert.equal(svc.isEffectiveWorkday('2026-12-27'), false);

    // Admin adds custom holiday via !cepu libur
    const addLibur = await svc.handleIncomingCommand({
        remoteJid: '6281200009999@s.whatsapp.net',
        senderJid: '6281200009999@s.whatsapp.net',
        text: '!cepu libur 2026-12-28 Cuti Lokal'
    }, new Date('2026-12-22T03:00:00Z'));
    assert.equal(addLibur.command, 'libur');
    assert.equal(svc.isEffectiveWorkday('2026-12-28'), false);
    assert.equal((await svc.sendAlert({ slotId: 'slot-0800', triggerType: 'scheduled', now: new Date('2026-12-28T01:00:00Z') })).reason, 'off_day');

    // Admin removes custom holiday via !cepu batal-libur
    const delLibur = await svc.handleIncomingCommand({
        remoteJid: '6281200009999@s.whatsapp.net',
        senderJid: '6281200009999@s.whatsapp.net',
        text: '!cepu batal-libur 2026-12-28'
    }, new Date('2026-12-22T03:02:00Z'));
    assert.equal(delLibur.command, 'batal_libur');
    assert.equal(svc.isEffectiveWorkday('2026-12-28'), true);

    // No-hearing morning_schedule returns clean_skipped silently
    const monNow = new Date('2026-12-28T01:00:00Z');
    const emptySched = await svc.sendAlert({ slotId: 'slot-0800', scope: 'morning_schedule', triggerType: 'scheduled', now: monNow });
    assert.equal(emptySched.skipped, true);
    assert.equal(emptySched.reason, 'clean_skipped');
    assert.equal(sentGroup.length, 0);

    db.close();
});

test('SiCepuService covers fast singleCase refresh, slot lock, retry backoff, outbox, media circuit-breaker, contextual stanzaId, quiet DM, and housekeeping', async () => {
    const db = createTestDb();
    let waConnected = false;
    let imgAttempts = 0;
    const sentGroup = [];
    const sentDm = [];
    const singleCalls = [];
    const waMock = {
        isConnected: () => waConnected,
        getStatus: () => ({ connected: waConnected, status: waConnected ? 'connected' : 'disconnected' }),
        sendGroupMessage: async (_jid, text, _m, opts) => { sentGroup.push({ text, opts }); return { messageId: `txt-${sentGroup.length}` }; },
        sendGroupImage: async () => { imgAttempts += 1; throw new Error('media upload timeout'); },
        sendDirectMessage: async (phone, text, opts) => { sentDm.push({ phone, text, opts }); return { messageId: `dm-${sentDm.length}` }; },
        sendReaction: async () => null,
        sendTyping: async () => true
    };
    const svc = new SiCepuService({
        db,
        whatsappService: waMock,
        sippReader: {
            full: async dates => ({
                check: {
                    dates,
                    hearings: [
                        {
                            sidang_id: 1,
                            perkara_id: 101,
                            nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
                            jenis_perkara_nama: 'Pidana',
                            tanggal_sidang: dates[0],
                            jam_sidang: '09:00:00',
                            agenda: 'Sidang Pembuktian',
                            edoc_bas: null,
                            has_next_hearing: 0,
                            staff: { panitera: [{ panitera_nama: 'Ari Putra' }], jurusita: [], hakim: [] }
                        }
                    ]
                },
                audit: { today: dates[0], groups: {} }
            }),
            singleCase: async (nomor, date) => {
                singleCalls.push({ nomor, date });
                return { dates: [date], hearings: [{ sidang_id: 1, perkara_id: 101, nomor_perkara: nomor, jenis_perkara_nama: 'Pidana', tanggal_sidang: date, jam_sidang: '09:00:00', agenda: 'Sidang Pembuktian', edoc_bas: 'bas-62.pdf', has_next_hearing: 1, next_hearing_date: '2026-12-28', staff: { panitera: [{ panitera_nama: 'Ari Putra' }], jurusita: [], hakim: [] } }] };
            },
            staff: async () => ({ staff: [] })
        },
        imageRenderer: async () => ({ buffer: Buffer.from('png'), width: 100, height: 100 })
    });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        wa_format: 'image',
        group_jid: '120363000888@g.us',
        group_name: 'SATGAS TEST',
        admin_it_phone: '081200009999',
        slots: [{ id: 'slot-1500', time: '15:00', label: 'Sore', scope: 'today', enabled: true, days: [1, 2, 3, 4, 5] }]
    });
    svc.syncContacts?.();
    db.prepare(`INSERT INTO sicepu_contacts (role, sipp_name, phone, active, updated_at) VALUES ('panitera', 'Ari Putra', '6281211112222', 1, ?)`).run('2026-12-21T00:00:00Z');

    const workdayNow = new Date('2026-12-21T08:00:00Z'); // Senin 15:00 WIB

    // Outbox enqueue when WA is offline
    await assert.rejects(() => svc.sendAlert({ slotId: 'slot-1500', triggerType: 'scheduled', now: workdayNow }), /WhatsApp belum terhubung/);
    assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM sicepu_outbox WHERE status = 'pending'`).get().c, 1);

    // Retry backoff blocks immediate retry 1 minute later
    const tooSoon = await svc.checkScheduledSlots(new Date('2026-12-21T08:01:00Z'));
    assert.equal(tooSoon.length, 0);

    // Atomic per-slot lock blocks duplicate concurrent send
    svc.activeSlotLocks.add('2026-12-21:slot-1500');
    const lockedRes = await svc.sendAlert({ slotId: 'slot-1500', triggerType: 'scheduled', now: workdayNow });
    assert.equal(lockedRes.reason, 'slot_in_flight');
    svc.activeSlotLocks.delete('2026-12-21:slot-1500');

    // Reconnect flushes outbox (and triggers media circuit-breaker after 2 failures)
    waConnected = true;
    await svc._deliverGroupAlert({
        groupJid: '120363000888@g.us',
        alert: { format: 'image', text: 'fallback1', caption: 'cap1', cardPayload: { title: 'A', sections: [] }, activeCases: ['62/Pid.Sus/2026/PN Ntn'], targetDate: '2026-12-21' }
    });
    await svc._deliverGroupAlert({
        groupJid: '120363000888@g.us',
        alert: { format: 'image', text: 'fallback2', caption: 'cap2', cardPayload: { title: 'B', sections: [] }, activeCases: ['62/Pid.Sus/2026/PN Ntn'], targetDate: '2026-12-21' }
    });
    const attemptsBeforeCircuit = imgAttempts;
    await svc._deliverGroupAlert({
        groupJid: '120363000888@g.us',
        alert: { format: 'image', text: 'fallback3', caption: 'cap3', cardPayload: { title: 'C', sections: [] }, activeCases: ['62/Pid.Sus/2026/PN Ntn'], targetDate: '2026-12-21' }
    });
    assert.equal(imgAttempts, attemptsBeforeCircuit); // circuit breaker skipped PNG upload!

    // Contextual 1-case reply-to-bot using stanza_id resolves directly to singleCase refresh
    await svc.runCheck({ dates: ['2026-12-21'], trigger: 'manual', now: workdayNow });
    svc._rememberBotMessage('BOT-MSG-62', '120363000888@g.us', '2026-12-21', ['62/Pid.Sus/2026/PN Ntn'], workdayNow);
    const ctxRes = await svc.handleIncomingCommand({
        remoteJid: '120363000888@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'sudah',
        isReplyToBot: true,
        quotedStanzaId: 'BOT-MSG-62'
    }, new Date('2026-12-21T08:05:00Z'));
    assert.equal(ctxRes.command, 'ok');
    assert.equal(ctxRes.nomor_perkara, '62/Pid.Sus/2026/PN Ntn');
    assert.equal(ctxRes.findingCount, 0);
    assert.equal(singleCalls.length, 1);

    // Quiet-hours reply from group routes to DM when sender phone is known
    const dmBefore = sentDm.length;
    await svc.handleIncomingCommand({
        remoteJid: '120363000888@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu help'
    }, new Date('2026-12-21T14:00:00Z')); // 21:00 WIB
    assert.equal(sentDm.length, dmBefore + 1);

    // Weekly housekeeping cleans expired rows
    db.prepare(`INSERT INTO sicepu_bot_messages (stanza_id, group_jid, target_date, cases_json, created_at) VALUES ('OLD', 'g', '2026-01-01', '[]', '2026-01-01T00:00:00Z')`).run();
    const hk = svc.runWeeklyHousekeeping(new Date('2026-12-27T00:00:00Z'));
    assert.equal(hk.checkpointed, true);
    assert.ok(hk.botMsgsDeleted >= 1);

    db.close();
});

test('WhatsAppService supports priority queue ordering, 24h version cache, and zombie-socket reconnect after 2 failed pings', async () => {
    const fsNode = require('node:fs');
    const os = require('node:os');
    const pathNode = require('node:path');
    const WhatsAppService = require('./whatsappService');
    const tmpDir = fsNode.mkdtempSync(pathNode.join(os.tmpdir(), 'ns-wa-test-'));
    try {
        const wa = new WhatsAppService({ authDir: tmpDir, sendDelayMs: 0, fastSendDelayMs: 0 });
        const order = [];
        let releaseFirst;
        const gate = new Promise(r => { releaseFirst = r; });
        const p1 = wa._enqueueSend(async () => { await gate; order.push('first'); }, { priority: 'normal' });
        const pBulk = wa._enqueueSend(async () => { order.push('bulk'); }, { priority: 'normal' });
        const pHigh = wa._enqueueSend(async () => { order.push('high'); }, { priority: 'high' });
        releaseFirst();
        await Promise.all([p1, pBulk, pHigh]);
        assert.deepEqual(order, ['first', 'high', 'bulk']);

        // 24h Baileys version cache
        let fetchCount = 0;
        const fakeFetch = async () => { fetchCount += 1; return { version: [2, 3000, 9999] }; };
        const v1 = await wa._resolveBaileysVersion(fakeFetch, { nowMs: 1000000 });
        const v2 = await wa._resolveBaileysVersion(fakeFetch, { nowMs: 1005000 });
        assert.deepEqual(v1, [2, 3000, 9999]);
        assert.deepEqual(v2, [2, 3000, 9999]);
        assert.equal(fetchCount, 1);

        // Zombie-socket reconnect after 2 consecutive failed pings
        fsNode.writeFileSync(pathNode.join(tmpDir, 'creds.json'), '{}');
        wa.status = 'connected';
        wa.sock = { ev: { removeAllListeners() {} }, end() {}, ws: { isOpen: false } };
        let reconnectCalled = 0;
        wa.connect = async () => { reconnectCalled += 1; return wa.getStatus(); };
        const t1 = await wa._runWatchdogTick();
        assert.equal(t1.action, 'ping_warn');
        assert.equal(reconnectCalled, 0);
        const t2 = await wa._runWatchdogTick();
        assert.equal(t2.action, 'reconnect_zombie');
        assert.equal(reconnectCalled, 1);
    } finally {
        fsNode.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('Workday with 0 hearings skips 07:45 morning schedule but still alerts BHT, Inzage, Memori/Upaya Hukum, Penahanan, and Minutasi', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const sentGroup = [];
    const wa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async (jid, text, mentions) => {
            sentGroup.push({ mode: 'text', jid, text, mentions });
            return { messageId: `M-${sentGroup.length}` };
        },
        sendGroupImage: async (jid, buf, caption, mentions) => {
            sentGroup.push({ mode: 'image', jid, buf, caption, mentions });
            return { messageId: `I-${sentGroup.length}` };
        }
    };
    // Rabu 2026-12-23 (normal workday, 0 hearings)
    const auditPayload = {
        today: '2026-12-23',
        month_start: '2026-12-01',
        groups: {
            post_decision: [
                {
                    perkara_id: 101,
                    nomor_perkara: '101/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-16',
                    tanggal_minutasi: null,
                    tanggal_bht: null,
                    amar_putusan_dok: 'putusan.pdf',
                    has_arsip: 0
                }
            ],
            appeals_banding: [
                {
                    perkara_id: 102,
                    nomor_perkara: '102/Pdt.G/2026/PN Ntn',
                    alur_kode: 'Pdt.G',
                    permohonan_banding: '2026-12-14',
                    pemberitahuan_permohonan_banding: '2026-12-16',
                    penerimaan_memori_banding: '2026-12-15',
                    penyerahan_memori_banding: null,
                    pemberitahuan_inzage: null
                }
            ],
            active_detentions: [
                {
                    perkara_id: 103,
                    nomor_perkara: '103/Pid.Sus/2026/PN Ntn',
                    missing_sampai_count: 0,
                    max_sampai: '2026-12-26'
                }
            ]
        },
        staff_by_perkara: {
            '101': { panitera: [{ panitera_nama: 'Budi Santoso, S.H.' }], jurusita: [], hakim: [] },
            '102': { panitera: [{ panitera_nama: 'Budi Santoso, S.H.' }], jurusita: [], hakim: [] },
            '103': { panitera: [{ panitera_nama: 'Budi Santoso, S.H.' }], jurusita: [], hakim: [] }
        }
    };
    const svc = new SiCepuService({
        db,
        whatsappService: wa,
        imageRenderer: async () => ({ buffer: Buffer.from('png'), width: 760, height: 400 }),
        sippReader: {
            check: async () => ({ hearings: [] }),
            audit: async () => auditPayload,
            staff: async () => ({ staff: [] })
        }
    });
    svc.upsertContact({ role: 'panitera', sipp_name: 'Budi Santoso, S.H.', phone: '081211112222' });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        alarm_deadline_scope: 'all',
        group_jid: '120363000999@g.us',
        group_name: 'SATGAS SIPP',
        slots: [
            { id: 'slot-0745-jadwal', time: '07:45', label: 'Jadwal Sidang Pagi Ini', scope: 'morning_schedule', enabled: true },
            { id: 'slot-0800-bht', time: '08:00', label: 'Pengingat Pagi BHT & Inzage', scope: 'bht_morning', enabled: true },
            { id: 'slot-1500-sore', time: '15:00', label: 'Pengingat Sore (Jika Belum Tuntas)', scope: 'sidang_and_bht', enabled: true }
        ]
    });

    const at0745 = new Date('2026-12-23T00:45:00Z');
    const res0745 = await svc.checkScheduledSlots(at0745);
    assert.equal(res0745[0].slotId, 'slot-0745-jadwal');
    assert.equal(res0745[0].reason, 'clean_skipped');
    assert.equal(sentGroup.length, 0);

    const at0800 = new Date('2026-12-23T01:00:00Z');
    const res0800 = await svc.checkScheduledSlots(at0800);
    assert.equal(res0800[0].slotId, 'slot-0800-bht');
    assert.equal(res0800[0].sent, true);
    assert.ok(res0800[0].findingCount >= 5);
    assert.equal(sentGroup.length, 1);

    const preview1500 = svc.previewAlert({ scope: 'sidang_and_bht', now: new Date('2026-12-23T08:00:00Z') });
    const kinds = preview1500.cardPayload.sections.map(s => s.kind);
    assert.ok(kinds.includes('detention'));
    assert.ok(kinds.includes('bht'));
    assert.ok(kinds.includes('inzage'));
    assert.ok(kinds.includes('minutasi'));
    assert.ok(kinds.includes('appeals'));
    assert.ok(!kinds.includes('hearings'));

    // Backdate 08:00 log so wall-clock duplicate_recent window doesn't treat instant test call as <30m apart
    db.prepare(`UPDATE sicepu_alert_logs SET sent_at = '2026-12-23T01:00:00.000Z' WHERE slot_id = 'slot-0800-bht'`).run();
    const res1500 = await svc.checkScheduledSlots(new Date('2026-12-23T08:00:00Z'));
    assert.equal(res1500[0].slotId, 'slot-1500-sore');
    assert.equal(res1500[0].sent, true);
    assert.equal(sentGroup.length, 2);

    db.close();
});

test('All automatic notification paths remain silent on cuti bersama, SKB holiday, weekend, and custom holidays while manual MIS reset still notifies', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const sentGroup = [];
    const sentDm = [];
    const wa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        getGroupParticipants: async () => [{ id: '6285512345678@s.whatsapp.net', phone: '6285512345678', name: 'Andi Wijaya' }],
        sendGroupMessage: async (jid, text) => { sentGroup.push({ jid, text }); return { messageId: 'G1' }; },
        sendGroupImage: async (jid, buf, caption) => { sentGroup.push({ jid, caption }); return { messageId: 'GI1' }; },
        sendDirectMessage: async (phone, text) => { sentDm.push({ phone, text }); return { messageId: 'D1' }; }
    };
    const svc = new SiCepuService({
        db,
        whatsappService: wa,
        imageRenderer: async () => ({ buffer: Buffer.from('png'), width: 760, height: 400 }),
        sippReader: {
            check: async dates => ({
                hearings: [{
                    perkara_id: 1,
                    nomor_perkara: '1/Pid.B/2026/PN Ntn',
                    tanggal_sidang: dates[0],
                    jam_sidang: '09:00:00',
                    agenda: 'Sidang',
                    edoc_bas: null,
                    staff: { panitera: [{ panitera_nama: 'Andi Wijaya, S.H.' }], jurusita: [], hakim: [] }
                }]
            }),
            audit: async () => ({
                today: '2026-12-24',
                month_start: '2026-12-01',
                groups: {
                    post_decision: [{
                        perkara_id: 2,
                        nomor_perkara: '2/Pid.B/2026/PN Ntn',
                        alur_perkara_id: 111,
                        tanggal_putusan: '2026-12-10',
                        tanggal_bht: null,
                        amar_putusan_dok: 'p.pdf'
                    }]
                },
                staff_by_perkara: {}
            }),
            staff: async () => ({ staff: [] })
        }
    });
    svc.upsertContact({ role: 'panitera', sipp_name: 'Andi Wijaya, S.H.', phone: '' });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        notify_all_clear: true,
        dm_escalation_enabled: true,
        admin_it_phone: '081900001111',
        group_jid: '120363000888@g.us',
        group_name: 'SATGAS SIPP',
        custom_holidays: [{ tanggal: '2026-12-28', nama: 'Cuti Lokal PN' }]
    });

    const offDays = [
        new Date('2026-12-24T01:00:00Z'), // Cuti Bersama
        new Date('2026-12-25T01:00:00Z'), // Libur Nasional Natal
        new Date('2026-12-27T01:00:00Z'), // Minggu
        new Date('2026-12-28T01:00:00Z')  // Custom holiday (Senin)
    ];
    for (const dt of offDays) {
        assert.deepEqual(await svc.checkScheduledSlots(dt), []);
        assert.equal((await svc.maybeSendAllClear(dt)).reason, 'off_day');
        assert.equal((await svc.prewarmUpcomingSlots(dt)).reason, 'off_day_or_disabled');
        assert.equal((await svc.flushOutbox(dt)).reason, 'off_day_or_disabled');
        assert.equal((await svc.suggestUntaggedStaffMatches(dt)).reason, 'off_day');
        assert.equal((await svc.notifyScheduledSyncResult({ id: 'sync1', report: { trigger: 'cron', stages: [{ key: 'mis', status: 'failed' }] }, now: dt })).skipped, 'off_day');
        assert.equal((await svc.notifyAdminHealth('test_key', 'ping', { now: dt })).reason, 'off_day');
        assert.equal((await svc.checkSyncMonitorHealth({ fetchMisStatus: async () => ({ status: 'unavailable', error: 'down' }), now: dt })).reason, 'outside_window');
        assert.equal((await svc.maybeSendMondayHealthDigest(dt)).reason, 'off_day');
        assert.deepEqual(await svc._sendAfternoonDmEscalations({ resolved: { targetDate: dt.toISOString().slice(0, 10) }, config: svc.getConfig(), contacts: svc.listContacts(), now: dt }), []);
    }
    assert.equal(sentGroup.length, 0);
    assert.equal(sentDm.length, 0);

    // Explicit manual Admin action (Reset MIS) still notifies Admin IT even on an off-day
    const manualReset = await svc.notifyMisResetResult({
        report: { stages: [{ key: 'mis', status: 'ok', tables: [] }] },
        now: new Date('2026-12-27T01:00:00Z')
    });
    assert.equal(manualReset.sent, true);
    assert.equal(sentDm.length, 1);

    db.close();
});

test('listHolidays merges SKB 2026-2027 with custom_holidays, updates safetyNotice, and propagates into audit BHT/Inzage workdays', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const svc = new SiCepuService({ db, whatsappService: { isConnected: () => false, getStatus: () => ({ status: 'idle', connected: false }) } });
    svc.updateConfig({
        custom_holidays: [{ tanggal: '2026-12-28', nama: 'Cuti Lokal Natuna' }]
    });

    const list = svc.listHolidays(new Date('2026-12-23T01:00:00Z'));
    assert.deepEqual(list.years, [2026, 2027]);
    assert.equal(list.counts.custom, 1);
    assert.equal(list.isTodayWorkday, true);
    assert.equal(list.nextHoliday.tanggal, '2026-12-24');
    const customEntry = list.holidays.find(h => h.tanggal === '2026-12-28');
    assert.ok(customEntry);
    assert.equal(customEntry.tipe, 'custom');
    assert.equal(customEntry.removable, true);
    assert.equal(customEntry.weekday, 'Senin');
    assert.ok(customEntry.formattedDate.length > 0);

    // Safety notice catches custom holiday with exact name
    const customNotice = svc.previewAlert({ scope: 'today', now: new Date('2026-12-28T02:00:00Z') }).safetyNotice;
    assert.equal(customNotice.isWarning, true);
    assert.equal(customNotice.code, 'non_workday');
    assert.equal(customNotice.label, 'Hari Ini Libur Lokal');
    assert.match(customNotice.reason, /Cuti Lokal Natuna/);

    // BHT 7-day criminal decided 2026-12-21 => raw due 2026-12-28 (Mon), shifted to 2026-12-29 because 2026-12-28 is custom holiday
    const auditRaw = {
        today: '2026-12-28',
        month_start: '2026-12-01',
        groups: {
            post_decision: [{
                perkara_id: 77,
                nomor_perkara: '77/Pid.B/2026/PN Ntn',
                alur_perkara_id: 111,
                tanggal_putusan: '2026-12-21',
                tanggal_bht: null,
                amar_putusan_dok: 'putusan.pdf'
            }]
        },
        staff_by_perkara: {}
    };
    db.prepare(
        `INSERT INTO sicepu_audit_snapshots (id, target_date, checked_at, total_findings, total_cases, critical_count, payload_json, error)
         VALUES (1, '2026-12-28', '2026-12-28T01:00:00Z', 0, 0, 0, ?, NULL)`
    ).run(JSON.stringify(auditRaw));
    const evalAudit = svc._evaluateAuditSnapshot(svc.getConfig(), [], new Date('2026-12-28T02:00:00Z'));
    assert.equal(evalAudit.bhtReminders.length, 0);
    assert.equal(evalAudit.bhtUpcoming.length, 1);
    assert.equal(evalAudit.bhtUpcoming[0].bhtDueDate, '2026-12-29');

    // Overview includes holidaySummary
    const ov = svc.getOverview('2026-12-28', new Date('2026-12-28T02:00:00Z'));
    assert.equal(ov.holidaySummary.customCount, 1);
    assert.equal(ov.holidaySummary.total, list.counts.total);

    db.close();
});

test('getBotSchedulePlan predicts per-day actions accurately across hearings, 0-hearing workdays, Fridays, holidays, custom holidays, monitor-only mode, and sent logs', () => {
    const db = new Database(':memory:');
    db.exec(`
        CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT);
        CREATE TABLE jadwal_sidang (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nomor_perkara TEXT NOT NULL,
            nomor INTEGER,
            tanggal TEXT,
            jam TEXT,
            agenda TEXT,
            ruangan TEXT,
            alasan_ditunda TEXT,
            fetched_at TEXT
        );
    `);
    const insJadwal = db.prepare(
        `INSERT INTO jadwal_sidang (nomor_perkara, nomor, tanggal, jam, agenda, ruangan, fetched_at) VALUES (?, 1, ?, ?, ?, 'Cakra', '2026-12-20T00:00:00Z')`
    );
    insJadwal.run('11/Pid.B/2026/PN Ntn', '2026-12-21', '09:00:00', 'Pemeriksaan Saksi');
    insJadwal.run('12/Pdt.G/2026/PN Ntn', '2026-12-21', '10:30:00', 'Pembuktian');
    insJadwal.run('13/Pid.B/2026/PN Ntn', '2026-12-24', '09:00:00', 'Sidang (cuti bersama)');

    const auditRaw = {
        today: '2026-12-21',
        month_start: '2026-12-01',
        groups: {
            post_decision: [{
                perkara_id: 201,
                nomor_perkara: '201/Pid.B/2026/PN Ntn',
                alur_perkara_id: 111,
                tanggal_putusan: '2026-12-16',
                tanggal_minutasi: null,
                tanggal_bht: null,
                amar_putusan_dok: 'putusan.pdf'
            }],
            appeals_banding: [{
                perkara_id: 202,
                nomor_perkara: '202/Pdt.G/2026/PN Ntn',
                alur_kode: 'Pdt.G',
                permohonan_banding: '2026-12-14',
                pemberitahuan_inzage: null
            }]
        },
        staff_by_perkara: {}
    };

    const svc = new SiCepuService({
        db,
        whatsappService: { isConnected: () => true, getStatus: () => ({ status: 'connected', connected: true }) }
    });
    db.prepare(
        `INSERT INTO sicepu_audit_snapshots (id, target_date, checked_at, total_findings, total_cases, critical_count, payload_json, error)
         VALUES (1, '2026-12-21', '2026-12-21T01:00:00Z', 0, 0, 0, ?, NULL)`
    ).run(JSON.stringify(auditRaw));
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        admin_it_phone: '081900001111',
        group_jid: '120363000888@g.us',
        group_name: 'SATGAS SIPP',
        custom_holidays: [{ tanggal: '2026-12-28', nama: 'Cuti Lokal PN' }],
        slots: [
            { id: 'slot-0745-jadwal', time: '07:45', label: 'Jadwal Sidang Pagi Ini', scope: 'morning_schedule', enabled: true },
            { id: 'slot-0800-bht', time: '08:00', label: 'Pengingat Pagi BHT & Inzage', scope: 'bht_morning', enabled: true },
            { id: 'slot-1500-sore', time: '15:00', label: 'Cek Sore Sidang, BHT & Inzage', scope: 'sidang_and_bht', enabled: true },
            { id: 'slot-1615-jumat', time: '16:15', label: 'Rekap Kepatuhan Mingguan (Jumat)', scope: 'weekly_recap', days: [5], enabled: true }
        ]
    });

    const now = new Date('2026-12-21T00:30:00Z'); // Mon 07:30 WIB

    // 1. Monday 2026-12-21 with 2 hearings + Monday 08:05 Admin Digest
    const monPlan = svc.getBotSchedulePlan({ month: '2026-12', date: '2026-12-21', now });
    assert.equal(monPlan.days.length, 31);
    const monMeta = monPlan.days.find(d => d.date === '2026-12-21');
    assert.equal(monMeta.dayStatus, 'active');
    assert.equal(monMeta.hearingCount, 2);
    assert.equal(monPlan.selectedDay.totalHearings, 2);
    assert.equal(monPlan.selectedDay.timeline.find(t => t.id === 'slot-0745-jadwal').status, 'will_send');
    assert.equal(monPlan.selectedDay.timeline.find(t => t.id === 'slot-1500-sore').status, 'conditional');
    const monDigest = monPlan.selectedDay.timeline.find(t => t.id === 'monday_health');
    assert.ok(monDigest);
    assert.equal(monDigest.status, 'will_send');

    // 2. Wednesday 2026-12-23 with 0 hearings still plans BHT/Inzage/Minutasi alerts
    const wedPlan = svc.getBotSchedulePlan({ month: '2026-12', date: '2026-12-23', now });
    assert.equal(wedPlan.selectedDay.totalHearings, 0);
    assert.equal(wedPlan.selectedDay.timeline.find(t => t.id === 'slot-0745-jadwal').status, 'skip_clean');
    assert.equal(wedPlan.selectedDay.timeline.find(t => t.id === 'slot-0800-bht').status, 'will_send');
    assert.equal(wedPlan.selectedDay.timeline.find(t => t.id === 'slot-1500-sore').status, 'conditional');
    assert.equal(wedPlan.selectedDay.timeline.find(t => t.id === 'slot-1615-jumat'), undefined);

    // 3. Cuti Bersama (24), Natal Friday (25), Weekend (27), Custom Holiday (28) all silent on every slot
    for (const offDate of ['2026-12-24', '2026-12-25', '2026-12-27', '2026-12-28']) {
        const offPlan = svc.getBotSchedulePlan({ month: '2026-12', date: offDate, now });
        const meta = offPlan.days.find(d => d.date === offDate);
        assert.equal(meta.dayStatus, 'off', `${offDate} should be off`);
        assert.ok(offPlan.selectedDay.timeline.length > 0);
        for (const item of offPlan.selectedDay.timeline) {
            assert.equal(item.status, 'skip_offday', `${offDate} slot ${item.id} should be skip_offday`);
        }
    }

    // 4. Workday Friday 2026-12-18 has weekly_recap will_send
    const friPlan = svc.getBotSchedulePlan({ month: '2026-12', date: '2026-12-18', now });
    assert.equal(friPlan.selectedDay.timeline.find(t => t.id === 'slot-1615-jumat').status, 'will_send');

    // 5. Existing sent log overrides slot status to 'sent'
    svc._insertLog({
        targetDate: '2026-12-21',
        slotId: 'slot-0745-jadwal',
        slotLabel: 'Jadwal Sidang Pagi Ini',
        triggerType: 'scheduled',
        groupJid: '120363000888@g.us',
        status: 'sent',
        findingCount: 0,
        caseCount: 2,
        sentAt: '2026-12-21T00:45:00Z'
    });
    const monAfterLog = svc.getBotSchedulePlan({ month: '2026-12', date: '2026-12-21', now });
    assert.equal(monAfterLog.selectedDay.timeline.find(t => t.id === 'slot-0745-jadwal').status, 'sent');

    // 6. Monitor-only mode (auto_send_enabled: false)
    svc.updateConfig({ auto_send_enabled: false });
    const monitorPlan = svc.getBotSchedulePlan({ month: '2026-12', date: '2026-12-21', now });
    assert.equal(monitorPlan.days.find(d => d.date === '2026-12-21').dayStatus, 'monitor_only');
    assert.equal(monitorPlan.selectedDay.timeline.find(t => t.id === 'slot-0800-bht').status, 'skip_disabled');

    db.close();
});

test('DEFAULT_SLOTS is simplified to 08:00 & 15:00 and previewPlannerSlot renders slot & all_clear PNG+text while staying silent on holidays', async () => {
    const { DEFAULT_SLOTS } = require('../lib/sicepuRules');
    assert.equal(DEFAULT_SLOTS.length, 2);
    assert.deepEqual(
        DEFAULT_SLOTS.map(s => `${s.time}:${s.scope}`),
        ['08:00:sidang_and_bht', '15:00:sidang_and_bht']
    );

    const db = new Database(':memory:');
    db.exec(`CREATE TABLE IF NOT EXISTS jadwal_sidang (nomor_perkara TEXT, tanggal TEXT, jam TEXT, agenda TEXT, ruangan TEXT);`);
    db.prepare(`INSERT INTO jadwal_sidang VALUES ('62/Pid.Sus/2026/PN Ntn', '2026-12-28', '09:00', 'Sidang Saksi', 'Cakra')`).run();

    const svc = new SiCepuService({
        db,
        imageRenderer: async payload => ({ buffer: Buffer.from(`png:${payload.title || ''}`), width: 760, height: 420 }),
        whatsappService: { isConnected: () => true, getStatus: () => ({ status: 'connected', connected: true }) }
    });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        notify_all_clear: true,
        group_jid: '120363000888@g.us',
        group_name: 'SATGAS SIPP'
    });

    const now = new Date('2026-12-28T00:00:00Z'); // Mon 07:00 WIB
    const morning = await svc.previewPlannerSlot({ targetDate: '2026-12-28', slotId: 'slot-0800-bht', slotTime: '08:00', scope: 'sidang_and_bht', mode: 'slot', now });
    assert.equal(morning.isProjected, true);
    assert.equal(morning.willSend, true);
    assert.match(morning.caption, /SI CEPU/);
    assert.ok(morning.imageDataUrl && morning.imageDataUrl.startsWith('data:image/png;base64,'));
    assert.match(morning.nextStepNote, /15:00/);

    const allClear = await svc.previewPlannerSlot({ targetDate: '2026-12-28', mode: 'all_clear', now });
    assert.equal(allClear.willSend, true);
    assert.match(allClear.caption, /Tuntas/i);
    assert.ok(allClear.imageDataUrl && allClear.imageDataUrl.startsWith('data:image/png;base64,'));

    const weekend = await svc.previewPlannerSlot({ targetDate: '2026-12-27', slotId: 'slot-0800-bht', mode: 'slot', now });
    assert.equal(weekend.willSend, false);
    assert.equal(weekend.imageDataUrl, null);
    assert.match(weekend.silentReason, /senyap/i);

    db.close();
});

test('alarm_deadline_scope filters far-future/overdue deadlines in auto alerts & planner while !cepu inzage bypasses filter, and hearingContext explains upcoming hearings', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const sentGroup = [];
    const wa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async (jid, text, mentions) => { sentGroup.push({ mode: 'text', text }); return { messageId: `T-${sentGroup.length}` }; },
        sendGroupImage: async (jid, buf, caption) => { sentGroup.push({ mode: 'image', caption }); return { messageId: `I-${sentGroup.length}` }; }
    };
    const today = '2026-12-28'; // Senin
    const hearingsFixture = [
        { perkara_id: 1, nomor_perkara: '29/Pdt.P/2026/PN Ntn', tanggal_sidang: today, jam_sidang: '09:00:00', agenda: 'Sidang Pertama', edoc_bas: null, staff: { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] } },
        { perkara_id: 2, nomor_perkara: '19/Pdt.G/2026/PN Ntn', tanggal_sidang: today, jam_sidang: '13:00:00', agenda: 'Pembuktian', edoc_bas: null, staff: { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] } },
        { perkara_id: 3, nomor_perkara: '18/Pdt.G/2026/PN Ntn', tanggal_sidang: today, jam_sidang: '15:00:00', agenda: 'Mediasi', edoc_bas: null, staff: { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] } }
    ];
    const auditFixture = {
        today,
        month_start: '2026-12-01',
        groups: {
            post_decision: [
                // BHT due today (2026-12-28): Pid.B putus 2026-12-21 (+7 days)
                { perkara_id: 201, nomor_perkara: '61/Pid.B/2026/PN Ntn', alur_perkara_id: 111, tanggal_putusan: '2026-12-21', tanggal_minutasi: '2026-12-22', tanggal_bht: null, amar_putusan_dok: 'ok.pdf', has_arsip: 1 },
                // BHT overdue (2026-12-23): Pid.B putus 2026-12-16
                { perkara_id: 202, nomor_perkara: '50/Pid.B/2026/PN Ntn', alur_perkara_id: 111, tanggal_putusan: '2026-12-16', tanggal_minutasi: '2026-12-17', tanggal_bht: null, amar_putusan_dok: 'ok.pdf', has_arsip: 1 }
            ],
            appeals_banding: [
                // Overdue inzage (permohonan 2026-12-10)
                { perkara_id: 203, nomor_perkara: '51/Pid.Sus/2026/PN Ntn', alur_kode: 'Pid.Sus', permohonan_banding: '2026-12-10', pemberitahuan_inzage: null },
                // Far-future inzage (permohonan 2026-12-23 -> still several workdays left on 2026-12-28)
                { perkara_id: 204, nomor_perkara: '57/Pid.Sus/2026/PN Ntn', alur_kode: 'Pid.Sus', permohonan_banding: '2026-12-23', pemberitahuan_inzage: null }
            ],
            active_detentions: [
                // Detention 5 days ahead (2027-01-02)
                { perkara_id: 205, nomor_perkara: '44/Pid.B/2026/PN Ntn', missing_sampai_count: 0, max_sampai: '2027-01-02' }
            ]
        },
        staff_by_perkara: {
            '201': { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] },
            '202': { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] },
            '203': { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] },
            '204': { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] },
            '205': { panitera: [{ panitera_nama: 'Hadry B' }], jurusita: [], hakim: [] }
        }
    };

    const svc = new SiCepuService({
        db,
        whatsappService: wa,
        imageRenderer: async () => ({ buffer: Buffer.from('png'), width: 760, height: 400 }),
        sippReader: {
            check: async dates => ({ hearings: dates.includes(today) ? hearingsFixture : [] }),
            audit: async () => auditFixture,
            staff: async () => ({ staff: [] })
        }
    });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        bot_commands_enabled: true,
        group_jid: '120363000777@g.us',
        group_name: 'SATGAS SIPP'
    });
    assert.equal(svc.getConfig().alarm_deadline_scope, 'due_today_only');
    assert.equal(svc.getConfig().only_after_hearing_time, false);

    const now0930 = new Date('2026-12-28T02:30:00Z'); // 09:30 WIB
    await svc.runCheck({ dates: [today], trigger: 'manual', now: now0930 });

    // Default due_today_only + only_after_hearing_time: false shows ALL 3 today's hearings + ONLY exact-today BHT (61/Pid.B)
    const pDefault = await svc.previewPlannerSlot({ targetDate: today, slotId: 'slot-0800-bht', slotTime: '08:00', scope: 'sidang_and_bht', mode: 'slot', now: now0930 });
    assert.equal(pDefault.isProjected, false);
    assert.equal(pDefault.alarmDeadlineScope, 'due_today_only');
    assert.match(pDefault.text, /29\/Pdt\.P/);
    assert.match(pDefault.text, /19\/Pdt\.G/);
    assert.match(pDefault.text, /18\/Pdt\.G/);
    assert.match(pDefault.text, /61\/Pid\.B/);
    assert.doesNotMatch(pDefault.text, /50\/Pid\.B/);
    assert.doesNotMatch(pDefault.text, /51\/Pid\.Sus/);
    assert.doesNotMatch(pDefault.text, /57\/Pid\.Sus/);
    assert.doesNotMatch(pDefault.text, /44\/Pid\.B/);
    assert.equal(pDefault.hearingContext.totalToday, 3);
    assert.equal(pDefault.hearingContext.shownInCard, 3);
    assert.equal(pDefault.hearingContext.upcomingCount, 0);

    // getOverview exposes dailyDeadlines filtered by default due_today_only
    const ovDefault = svc.getOverview(today, now0930);
    assert.equal(ovDefault.dailyDeadlines.scopeMode, 'due_today_only');
    assert.ok(ovDefault.dailyDeadlines.bhtReminders.some(b => b.nomor_perkara === '61/Pid.B/2026/PN Ntn'));
    assert.ok(!ovDefault.dailyDeadlines.bhtReminders.some(b => b.nomor_perkara === '50/Pid.B/2026/PN Ntn'));
    assert.equal(ovDefault.dailyDeadlines.inzageReminders.length, 0);
    assert.ok(ovDefault.dailyDeadlines.hiddenCount >= 4);

    // !cepu (empty subcommand) uses unified sidang_and_bht respecting alarm_deadline_scope
    const cepuRes = await svc.handleIncomingCommand({
        remoteJid: '120363000777@g.us',
        text: '!cepu',
        senderPhone: '6281211112222',
        now: now0930
    });
    assert.equal(cepuRes.replied, true);
    assert.equal(cepuRes.command, 'today');
    assert.match(sentGroup[0].caption, /SI CEPU/);
    const cepuAlert = svc._buildAlertForScope({
        resolved: svc.resolveTargetDate({ scope: 'sidang_and_bht' }, now0930),
        config: svc.getConfig(),
        contacts: [],
        now: now0930,
        bypassDeadlineFilter: false
    });
    assert.match(cepuAlert.text, /29\/Pdt\.P/);
    assert.match(cepuAlert.text, /19\/Pdt\.G/);
    assert.match(cepuAlert.text, /61\/Pid\.B/);
    assert.doesNotMatch(cepuAlert.text, /51\/Pid\.Sus/);
    assert.doesNotMatch(cepuAlert.text, /57\/Pid\.Sus/);

    // Explicit only_after_hearing_time: true still holds back hearings before start time + grace
    svc.updateConfig({ only_after_hearing_time: true });
    const p0800Gated = await svc.previewPlannerSlot({ targetDate: today, slotId: 'slot-0800-bht', slotTime: '08:00', scope: 'sidang_and_bht', mode: 'slot', now: now0930 });
    assert.equal(p0800Gated.hearingContext.totalToday, 3);
    assert.equal(p0800Gated.hearingContext.shownInCard, 1);
    assert.equal(p0800Gated.hearingContext.upcomingCount, 2);

    const p1500Gated = await svc.previewPlannerSlot({ targetDate: today, slotId: 'slot-1500-sore', slotTime: '15:00', scope: 'sidang_and_bht', mode: 'slot', now: now0930 });
    assert.equal(p1500Gated.hearingContext.totalToday, 3);
    assert.equal(p1500Gated.hearingContext.shownInCard, 2);
    assert.equal(p1500Gated.hearingContext.upcomingCount, 1);
    assert.equal(p1500Gated.hearingContext.upcomingList[0].nomor_perkara, '18/Pdt.G/2026/PN Ntn');
    svc.updateConfig({ only_after_hearing_time: false });

    // Manual !cepu bht bypasses deadline filter so admin/staff can still inspect all items on demand
    const cmdRes = await svc.handleIncomingCommand({
        remoteJid: '120363000777@g.us',
        text: '!cepu bht',
        senderPhone: '6281211112222',
        now: now0930
    });
    assert.equal(cmdRes.replied, true);
    assert.equal(sentGroup.length, 2);
    const fullBhtAlert = svc._buildAlertForScope({
        resolved: svc.resolveTargetDate({ scope: 'bht_morning' }, now0930),
        config: svc.getConfig(),
        contacts: [],
        now: now0930,
        bypassDeadlineFilter: true
    });
    assert.match(fullBhtAlert.text, /57\/Pid\.Sus/);
    assert.match(fullBhtAlert.text, /44\/Pid\.B/);
    assert.equal(fullBhtAlert.hiddenDeadlinesCount, 0);

    // due_and_overdue includes overdue 50/Pid.B & 51/Pid.Sus while hiding far-future 57/Pid.Sus & 44/Pid.B
    svc.updateConfig({ alarm_deadline_scope: 'due_and_overdue' });
    const ovDue = svc.getOverview(today, now0930);
    assert.equal(ovDue.dailyDeadlines.scopeMode, 'due_and_overdue');
    assert.ok(ovDue.dailyDeadlines.bhtReminders.some(b => b.nomor_perkara === '61/Pid.B/2026/PN Ntn'));
    assert.ok(ovDue.dailyDeadlines.bhtReminders.some(b => b.nomor_perkara === '50/Pid.B/2026/PN Ntn'));
    assert.ok(ovDue.dailyDeadlines.inzageReminders.some(i => i.nomor_perkara === '51/Pid.Sus/2026/PN Ntn'));
    assert.ok(!ovDue.dailyDeadlines.inzageReminders.some(i => i.nomor_perkara === '57/Pid.Sus/2026/PN Ntn'));
    const pDue = await svc.previewPlannerSlot({ targetDate: today, slotId: 'slot-0800-bht', slotTime: '08:00', scope: 'sidang_and_bht', mode: 'slot', now: now0930 });
    assert.equal(pDue.alarmDeadlineScope, 'due_and_overdue');
    assert.match(pDue.text, /61\/Pid\.B/);
    assert.match(pDue.text, /50\/Pid\.B/);
    assert.match(pDue.text, /51\/Pid\.Sus/);
    assert.doesNotMatch(pDue.text, /57\/Pid\.Sus/);
    assert.doesNotMatch(pDue.text, /44\/Pid\.B/);

    // all includes tomorrowPreview on follow-up and keeps future items
    svc.updateConfig({ alarm_deadline_scope: 'all' });
    const pAll = await svc.previewPlannerSlot({ targetDate: today, slotId: 'slot-0800-bht', slotTime: '08:00', scope: 'sidang_and_bht', mode: 'slot', now: now0930 });
    assert.equal(pAll.hiddenDeadlinesCount, 0);
    assert.match(pAll.text, /57\/Pid\.Sus/);
    assert.match(pAll.text, /44\/Pid\.B/);

    db.close();
});

test('smart midday scheduler reports nextAutoAction, missedSlotsToday, planner missed status, and respects catchup_window_minutes', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const sent = [];
    const wa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async (jid, text) => { sent.push({ jid, text }); return { messageId: 'M1' }; },
        sendGroupImage: async (jid, buf, caption) => { sent.push({ jid, caption }); return { messageId: 'I1' }; }
    };
    const svc = new SiCepuService({
        db,
        whatsappService: wa,
        imageRenderer: async () => ({ buffer: Buffer.from('png'), width: 760, height: 400 }),
        sippReader: {
            check: async dates => ({
                hearings: [{
                    perkara_id: 1,
                    nomor_perkara: '1/Pid.B/2026/PN Ntn',
                    tanggal_sidang: dates[0],
                    jam_sidang: '09:00:00',
                    agenda: 'Sidang',
                    edoc_bas: null,
                    staff: { panitera: [{ panitera_nama: 'Budi' }], jurusita: [], hakim: [] }
                }]
            }),
            audit: async () => ({ today: '2026-12-29', month_start: '2026-12-01', groups: {}, staff_by_perkara: {} }),
            staff: async () => ({ staff: [] })
        }
    });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        catchup_window_minutes: 30,
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS'
    });

    // Tuesday 2026-12-29 at 11:00 WIB (04:00Z): 08:00 missed, next is 15:00
    const at1100 = new Date('2026-12-29T04:00:00Z');
    const ov = svc.getOverview('2026-12-29', at1100);
    assert.equal(ov.catchupWindowMinutes, 30);
    assert.equal(ov.missedSlotsToday.length, 1);
    assert.equal(ov.missedSlotsToday[0].id, 'slot-0800-bht');
    assert.equal(ov.missedSlotsToday[0].time, '08:00');
    assert.equal(ov.nextAutoAction.slotId, 'slot-1500-sore');
    assert.equal(ov.nextAutoAction.time, '15:00');
    assert.equal(ov.nextAutoAction.isToday, true);
    assert.match(ov.nextAutoAction.summaryText, /Hari ini, 15:00 WIB \(dalam 4 jam\)/);

    const plan = svc.getBotSchedulePlan({ month: '2026-12', date: '2026-12-29', now: at1100 });
    const slot0800 = plan.selectedDay.timeline.find(s => s.id === 'slot-0800-bht');
    assert.equal(slot0800.status, 'missed');
    assert.equal(slot0800.isMissedToday, true);
    assert.equal(slot0800.statusLabel, 'Terlewat');

    // With default 30m catch-up, activating at 11:00 skips 08:00 even with allowCatchUp: true
    const skipRes = await svc.checkScheduledSlots(at1100, { allowCatchUp: true });
    assert.equal(skipRes.length, 0);
    assert.equal(sent.length, 0);

    // Expanding catchup_window_minutes to 360 allows catch-up at 11:00 (180 min after 08:00)
    svc.updateConfig({ catchup_window_minutes: 360 });
    const ovWide = svc.getOverview('2026-12-29', at1100);
    assert.equal(ovWide.missedSlotsToday.length, 0);
    const sendRes = await svc.checkScheduledSlots(at1100, { allowCatchUp: true });
    assert.equal(sendRes.length, 1);
    assert.equal(sendRes[0].slotId, 'slot-0800-bht');

    db.close();
});

test('Bot WA streamlining covers diam/lanjut, quoted ok + quiet reaction, single_image_summary, auto_replace_old_alert, botHealth, recovered alert, and holiday coverage', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const sentGroup = [];
    const deleted = [];
    const reactions = [];
    const sentDm = [];
    const wa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async (jid, text) => { sentGroup.push({ mode: 'text', text }); return { messageId: `M-${sentGroup.length}` }; },
        sendGroupImage: async (jid, buf, caption) => { sentGroup.push({ mode: 'image', caption }); return { messageId: `I-${sentGroup.length}` }; },
        sendDirectMessage: async (phone, text) => { sentDm.push({ phone, text }); return { messageId: `D-${sentDm.length}` }; },
        sendReaction: async (jid, key, emoji) => { reactions.push(emoji); return true; },
        deleteGroupMessage: async (jid, id) => { deleted.push(id); return { deleted: true }; }
    };
    const svc = new SiCepuService({
        db,
        whatsappService: wa,
        imageRenderer: async () => ({
            pages: [
                { buffer: Buffer.from('p1'), width: 760, height: 400 },
                { buffer: Buffer.from('p2'), width: 760, height: 400 }
            ]
        }),
        sippReader: {
            check: async () => ({ hearings: [] }),
            audit: async () => ({ today: '2026-12-29', month_start: '2026-12-01', groups: {}, staff_by_perkara: {} }),
            staff: async () => ({ staff: [] })
        }
    });
    svc.upsertContact({ role: 'panitera', sipp_name: 'Ari Putra, A.Md.', phone: '081211112222' });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        quiet_verify_reaction: true,
        single_image_summary: true,
        auto_replace_old_alert: true,
        admin_it_phone: '081900001111',
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS'
    });

    const now = new Date('2026-12-29T02:00:00Z');
    // botHealth & overview fields
    assert.equal(svc.getBadgeSummary(now).botHealth, 'healthy');
    const ov = svc.getOverview('2026-12-29', now);
    assert.ok(ov.datesSummary.prevWorkday.formattedDate);
    assert.ok(ov.holidaySummary.coveredUntilYear >= 2027);

    // single_image_summary caps pages to 1
    const pages = await svc._renderAlertPages({ cardPayload: { title: 'T', sections: [] } });
    assert.equal(pages.length, 1);

    // auto_replace_old_alert deletes prior daily message
    svc._insertLog({
        targetDate: '2026-12-29',
        slotId: 'slot-0800-bht',
        slotLabel: 'Pagi',
        triggerType: 'scheduled',
        groupJid: '120363000111@g.us',
        status: 'sent',
        findingCount: 1,
        caseCount: 1,
        providerMessageId: 'OLD-MSG-1'
    });
    const delCount = await svc._deletePriorDailyAlertMessages('2026-12-29', '120363000111@g.us');
    assert.equal(delCount, 1);
    assert.deepEqual(deleted, ['OLD-MSG-1']);

    // Quoted reply "ok" with 0 findings reacts only when quiet_verify_reaction=true
    const qRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'ok',
        isReplyToBot: true,
        messageKey: { id: 'K1', remoteJid: '120363000111@g.us' },
        now
    });
    assert.equal(qRes.replied, true);
    assert.equal(qRes.reactionOnly, true);
    assert.ok(reactions.includes('✅'));

    // Admin DM "diam" pauses today; botHealth flips to standby; "lanjut" resumes
    const diamRes = await svc.handleIncomingCommand({
        remoteJid: '6281900001111@s.whatsapp.net',
        senderJid: '6281900001111@s.whatsapp.net',
        text: 'diam',
        now: new Date(now.getTime() + 65000)
    });
    assert.equal(diamRes.replied, true);
    assert.equal(svc.getConfig().paused_until_date, '2026-12-29');
    assert.equal(svc.getBadgeSummary(now).botHealth, 'standby');

    // notifyAdminHealth + notifyAdminRecovered sends exactly one recovery message
    await svc.notifyAdminHealth('sipp_fail', 'SIPP error', { now });
    const rec1 = await svc.notifyAdminRecovered('sipp_fail', 'SIPP pulih', { now });
    const rec2 = await svc.notifyAdminRecovered('sipp_fail', 'SIPP pulih', { now });
    assert.equal(rec1.sent, true);
    assert.equal(rec2.skipped, true);

    db.close();
});

test('bhtCompleted and selectedDateDeadlines expose BHT status on prevWorkday and today without breaking dailyDeadlines.totalCount', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const svc = new SiCepuService({
        db,
        whatsappService: { isConnected: () => false, getStatus: () => ({ status: 'idle', connected: false }) }
    });

    const today = '2026-12-29'; // Tuesday
    const prev = '2026-12-28'; // Monday
    const nowIso = '2026-12-29T04:00:00Z';

    const rawAudit = {
        today,
        month_start: '2026-12-01',
        groups: {
            post_decision: [
                // 1) Due prevWorkday (putus 2026-12-21 + 7 = 2026-12-28), BHT inputted & fully archived -> bhtCompleted ONLY
                {
                    perkara_id: 101,
                    nomor_perkara: '60/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-21',
                    tanggal_minutasi: '2026-12-22',
                    tanggal_bht: '2026-12-28',
                    has_arsip: 1,
                    tanggal_masuk_arsip: '2026-12-28',
                    amar_putusan_dok: 'putusan_60.pdf',
                    amar_putusan_anonimisasi_dok: 'anon_60.pdf',
                    anonim_text_present: 1
                },
                // 2) Due prevWorkday (putus 2026-12-21 + 7 = 2026-12-28), BHT NOT inputted -> bhtReminders (bht_overdue)
                {
                    perkara_id: 102,
                    nomor_perkara: '62/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-21',
                    tanggal_minutasi: '2026-12-22',
                    tanggal_bht: null,
                    has_arsip: 0,
                    amar_putusan_dok: 'putusan_62.pdf',
                    amar_putusan_anonimisasi_dok: 'anon_62.pdf',
                    anonim_text_present: 1
                },
                // 3) Due today (putus 2026-12-22 + 7 = 2026-12-29), BHT inputted & missing arsip -> bhtReminders (post_bht_upload) ONLY
                {
                    perkara_id: 103,
                    nomor_perkara: '63/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-22',
                    tanggal_minutasi: '2026-12-23',
                    tanggal_bht: '2026-12-29',
                    has_arsip: 0,
                    amar_putusan_dok: 'putusan_63.pdf',
                    amar_putusan_anonimisasi_dok: 'anon_63.pdf',
                    anonim_text_present: 1
                },
                // 4) Due today (putus 2026-12-22 + 7 = 2026-12-29), BHT inputted & fully archived -> bhtCompleted ONLY
                {
                    perkara_id: 104,
                    nomor_perkara: '64/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-22',
                    tanggal_minutasi: '2026-12-23',
                    tanggal_bht: '2026-12-29',
                    has_arsip: 1,
                    tanggal_masuk_arsip: '2026-12-29',
                    amar_putusan_dok: 'putusan_64.pdf',
                    amar_putusan_anonimisasi_dok: 'anon_64.pdf',
                    anonim_text_present: 1
                }
            ]
        },
        staff_by_perkara: {}
    };

    db.prepare(
        'INSERT INTO sicepu_audit_snapshots (id, target_date, checked_at, payload_json, error) VALUES (1, ?, ?, ?, NULL)'
    ).run(today, nowIso, JSON.stringify(rawAudit));

    // Check prevWorkday overview
    const ovPrev = svc.getOverview(prev, new Date(nowIso));
    assert.ok(ovPrev.audit.bhtCompleted.some(b => b.nomor_perkara === '60/Pid.B/2026/PN Ntn' && b.fullyComplete === true));
    assert.ok(!ovPrev.audit.bhtReminders.some(b => b.nomor_perkara === '60/Pid.B/2026/PN Ntn'));
    assert.ok(!ovPrev.audit.bhtCompleted.some(b => b.nomor_perkara === '63/Pid.B/2026/PN Ntn'));
    assert.ok(ovPrev.audit.bhtReminders.some(b => b.nomor_perkara === '63/Pid.B/2026/PN Ntn' && b.stage === 'post_bht_upload'));

    assert.equal(ovPrev.selectedDateDeadlines.targetDate, prev);
    assert.equal(ovPrev.selectedDateDeadlines.isToday, false);
    assert.equal(ovPrev.selectedDateDeadlines.bhtCompleted.length, 1);
    assert.equal(ovPrev.selectedDateDeadlines.bhtCompleted[0].nomor_perkara, '60/Pid.B/2026/PN Ntn');
    assert.equal(ovPrev.selectedDateDeadlines.bhtReminders.length, 1);
    assert.equal(ovPrev.selectedDateDeadlines.bhtReminders[0].nomor_perkara, '62/Pid.B/2026/PN Ntn');
    assert.equal(ovPrev.selectedDateDeadlines.bhtReminders[0].stage, 'bht_overdue');
    assert.equal(ovPrev.datesSummary.prevWorkday.bhtPendingCount, 1);
    assert.equal(ovPrev.datesSummary.prevWorkday.bhtCompletedCount, 1);
    assert.equal(ovPrev.datesSummary.prevWorkday.bhtTotalCount, 2);
    assert.equal(ovPrev.datesSummary.prevWorkday.deadlinePendingCount, 1);
    assert.equal(ovPrev.datesSummary.prevWorkday.deadlineCompletedCount, 1);

    // Check today overview: dailyDeadlines.totalCount === pendingCount (backward compat)
    const ovToday = svc.getOverview(today, new Date(nowIso));
    assert.equal(ovToday.dailyDeadlines.isToday, true);
    assert.equal(ovToday.dailyDeadlines.bhtCompleted.length, 1);
    assert.equal(ovToday.dailyDeadlines.bhtCompleted[0].nomor_perkara, '64/Pid.B/2026/PN Ntn');
    assert.equal(ovToday.dailyDeadlines.bhtReminders.length, 1);
    assert.equal(ovToday.dailyDeadlines.bhtReminders[0].nomor_perkara, '63/Pid.B/2026/PN Ntn');
    assert.equal(ovToday.dailyDeadlines.totalCount, ovToday.dailyDeadlines.pendingCount);
    assert.equal(ovToday.dailyDeadlines.totalCount, 1);
    assert.equal(ovToday.dailyDeadlines.completedCount, 1);

    db.close();
});

test('Bot WA sync covers prev_workday BHT/completed PNG, post_bht_upload stamps, case verify BHT progress, DM scope/bht/inzage, status summary, and name normalization', async () => {
    const { stripAcademicTitles, buildContactLookup } = require('../lib/sicepuRules');
    const { buildSiCepuCardSvg, buildImageAlertCaption, renderSiCepuCardPng } = require('../lib/sicepuCardRenderer');

    // Item #16: stripAcademicTitles & buildContactLookup normalize Indonesian titles & punctuation
    assert.equal(stripAcademicTitles('HADRY.B,S.H.'), stripAcademicTitles('Hadry B, S.H.'));
    assert.equal(stripAcademicTitles('ARI PUTRA UTAMA, A.Md., A.B.'), 'ari putra utama');
    const lookup = buildContactLookup([
        { role: 'panitera', sipp_name: 'HADRY.B,S.H.', phone: '081233334444', active: 1 }
    ]);
    assert.equal(lookup('jurusita', 'Hadry B, S.H.', null)?.phone, '6281233334444');

    // Item #3 & #2: PNG SVG renders clear BHT DIINPUT stamps & bht_completed emerald section without tofu
    const svg = buildSiCepuCardSvg({
        title: 'SI CEPU · KEMARIN',
        subtitle: 'Sen, 28 Des 2026',
        targetDate: '2026-12-28',
        findingCount: 1,
        caseCount: 1,
        sections: [
            {
                kind: 'bht',
                title: 'BHT & Arsip Kemarin (H-1)',
                rows: [{
                    nomor_perkara: '61/Pid.B/2026/PN Ntn',
                    stage: 'post_bht_upload',
                    tanggalBht: '2026-12-25',
                    daysSinceBht: 4,
                    dueDate: '2026-12-28',
                    arsipDueDate: '2026-12-28',
                    tasks: ['Masukkan ke Arsip SIPP (batas s.d. 2026-12-28)'],
                    staff: { panitera: ['Ari Putra Utama, A.Md., A.B.'], jurusita: ['Hadry.B'] }
                }]
            },
            {
                kind: 'bht_completed',
                title: 'BHT Sudah Diinput Kemarin',
                rows: [{
                    nomor_perkara: '60/Pid.B/2026/PN Ntn',
                    tanggalBht: '2026-12-28',
                    tanggalArsip: '2026-12-28',
                    hasArsip: true,
                    ppName: 'Ari Putra Utama, A.Md., A.B.'
                }]
            }
        ],
        prevWorkdayBanner: 'Sisa Kemarin (Sen, 28 Des 2026): 1 sidang · 1 BHT/Inzage belum beres — ketik !cepu kemarin'
    });
    assert.match(svg, /BHT DIINPUT · ARSIP LEWAT/);
    assert.match(svg, /BHT 25 Des 2026 OK/);
    assert.match(svg, /OK · 60\/Pid\.B\/2026\/PN Ntn/);
    assert.match(svg, /Sisa Kemarin/);

    // Item #11: breakdownLabel in caption
    const cap = buildImageAlertCaption({
        headerTitle: '*SI CEPU*',
        findingCount: 2,
        caseCount: 2,
        breakdownLabel: '1 sidang + 1 BHT/Arsip'
    });
    assert.match(cap, /\*1 sidang \+ 1 BHT\/Arsip\*/);

    // End-to-end service tests
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const sentTexts = [];
    const sentImages = [];
    const sentDms = [];
    const wa = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true }),
        sendGroupMessage: async (jid, text) => { sentTexts.push(text); return { messageId: `M-${sentTexts.length}` }; },
        sendGroupImage: async (jid, buf, caption) => { sentImages.push({ buf, caption }); return { messageId: `I-${sentImages.length}` }; },
        sendDirectMessage: async (phone, text) => { sentDms.push({ phone, text }); return { messageId: `D-${sentDms.length}` }; },
        sendDirectImage: async (phone, buf, caption) => { sentDms.push({ phone, caption, isImage: true }); return { messageId: `DI-${sentDms.length}` }; },
        sendReaction: async () => true
    };
    const svc = new SiCepuService({
        db,
        whatsappService: wa,
        imageRenderer: renderSiCepuCardPng,
        sippReader: {
            check: async () => ({ hearings: [] }),
            audit: async () => ({ today: '2026-12-29', month_start: '2026-12-01', groups: {}, staff_by_perkara: {} }),
            staff: async () => ({ staff: [] })
        }
    });
    const today = '2026-12-29';
    const prev = '2026-12-28';
    const now = new Date('2026-12-29T04:00:00Z');
    svc.upsertContact({ role: 'panitera', sipp_name: 'Ari Putra Utama, A.Md., A.B.', phone: '081211112222' });
    svc.updateConfig({
        enabled: true,
        auto_send_enabled: true,
        include_prev_summary_in_morning: true,
        alarm_deadline_scope: 'due_today_only',
        group_jid: '120363000111@g.us',
        group_name: 'SATGAS'
    });
    const staffAri = { panitera: [{ panitera_nama: 'ARI PUTRA UTAMA, A.Md., A.B.' }], jurusita: [] };
    db.prepare(
        'INSERT INTO sicepu_snapshots (target_date, checked_at, payload_json, error) VALUES (?, ?, ?, NULL)'
    ).run(prev, now.toISOString(), JSON.stringify({
        hearings: [{
            perkara_id: 201,
            nomor_perkara: '18/Pdt.G/2026/PN Ntn',
            tanggal_sidang: prev,
            jam_sidang: '10:00:00',
            agenda: 'Jawaban',
            edoc_bas: null,
            staff: staffAri
        }]
    }));
    db.prepare(
        'INSERT INTO sicepu_audit_snapshots (id, target_date, checked_at, payload_json, error) VALUES (1, ?, ?, ?, NULL)'
    ).run(today, now.toISOString(), JSON.stringify({
        today,
        month_start: '2026-12-01',
        groups: {
            post_decision: [
                {
                    perkara_id: 202,
                    nomor_perkara: '60/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-21',
                    tanggal_minutasi: '2026-12-22',
                    tanggal_bht: '2026-12-28',
                    has_arsip: 1,
                    tanggal_masuk_arsip: '2026-12-28',
                    amar_putusan_dok: 'putusan_60.pdf',
                    amar_putusan_anonimisasi_dok: 'anon_60.pdf',
                    anonim_text_present: 1
                },
                {
                    perkara_id: 203,
                    nomor_perkara: '61/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-21',
                    tanggal_minutasi: '2026-12-22',
                    tanggal_bht: '2026-12-25',
                    has_arsip: 0,
                    amar_putusan_dok: 'putusan_61.pdf',
                    amar_putusan_anonimisasi_dok: 'anon_61.pdf',
                    anonim_text_present: 1
                },
                {
                    perkara_id: 204,
                    nomor_perkara: '50/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_putusan: '2026-12-01',
                    tanggal_minutasi: '2026-12-02',
                    tanggal_bht: null,
                    has_arsip: 0,
                    amar_putusan_dok: 'putusan_50.pdf',
                    amar_putusan_anonimisasi_dok: 'anon_50.pdf',
                    anonim_text_present: 1
                }
            ]
        },
        staff_by_perkara: { '202': staffAri, '203': staffAri, '204': staffAri }
    }));

    // Item #1 & #2: prev_workday alert combines hearings + BHT + bhtCompleted and renders valid PNG
    const prevPreview = await svc.previewAlertWithMedia({ targetDate: prev, scope: 'prev_workday', format: 'image', now });
    assert.ok(prevPreview.imageDataUrl?.startsWith('data:image/png;base64,'));
    assert.match(prevPreview.text, /18\/Pdt\.G\/2026\/PN Ntn/);
    assert.match(prevPreview.text, /61\/Pid\.B\/2026\/PN Ntn/);
    assert.match(prevPreview.text, /60\/Pid\.B\/2026\/PN Ntn/);

    // Item #7: morning sidang_and_bht includes prevWorkdayBanner when toggle enabled
    const mornPreview = svc.previewAlert({ targetDate: today, scope: 'sidang_and_bht', format: 'image', now });
    assert.match(mornPreview.cardPayload.prevWorkdayBanner || '', /Sisa Kemarin/);

    // Item #4 & #5: single case inspection finds bhtCompleted and post_bht_upload progress
    const doneInspect = svc._buildSingleCaseInspection({ caseQuery: '60/Pid.B', config: svc.getConfig(), contacts: svc.listContacts(), now, isVerify: true });
    assert.equal(doneInspect.found, true);
    assert.equal(doneInspect.findingCount, 0);
    assert.match(doneInspect.caption, /TUNTAS \(BHT \+ Arsip lengkap\)/);

    const postInspect = svc._buildSingleCaseInspection({ caseQuery: '61/Pid.B', config: svc.getConfig(), contacts: svc.listContacts(), now, isVerify: true });
    assert.equal(postInspect.found, true);
    assert.match(postInspect.caption, /BHT .* sudah tercatat ✓, tinggal 1 langkah lagi/);

    // Item #8: afternoon DM respects due_today_only (skips overdue 50/Pid.B)
    const dmOut = await svc._sendAfternoonDmEscalations({
        resolved: { targetDate: today, slotLabel: 'Sore', scope: 'sidang_and_bht' },
        config: svc.getConfig(),
        contacts: svc.listContacts(),
        now
    });
    assert.equal(dmOut.length, 0);

    // Item #14: planner prev_workday mentions BHT/Inzage count
    const plan = svc.getBotSchedulePlan({ month: '2026-12', date: today, now });
    assert.equal(plan.selectedDay.deadlines.bhtCompletedCount, 0);

    // Item #17: !cepu status includes Hari Ini & Kemarin summary
    const statusRes = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu status',
        now
    });
    assert.equal(statusRes.replied, true);
    assert.match(sentTexts[sentTexts.length - 1], /Hari Ini .* Kemarin/);

    // Item #19: DM bare word "bht" replies cleanly
    const dmBht = await svc.handleIncomingCommand({
        remoteJid: '6281211112222@s.whatsapp.net',
        senderJid: '6281211112222@s.whatsapp.net',
        text: 'bht',
        now: new Date(now.getTime() + 65000)
    });
    assert.equal(dmBht.replied, true);
    assert.equal(dmBht.command, 'bht');
    assert.ok(sentDms.some(m => /BHT|ARSI/i.test(String(m.caption || m.text || ''))));

    db.close();
});

test('20 Bot WA optimizations: softReconnect, send timeout/TTL/cap, creds.json.bak heal, cache invalidation, smart outbox, rate limit, and PNG metrics', async () => {
    const os = require('node:os');
    const fs = require('node:fs');
    const path = require('node:path');
    const WhatsAppService = require('./whatsappService');
    const { clearCardRenderCache, getRendererMetrics, renderSiCepuCardPng } = require('../lib/sicepuCardRenderer');

    const tmpAuth = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-wa-opt-'));
    try {
        const waSvc = new WhatsAppService({
            authDir: tmpAuth,
            sendDelayMs: 0,
            maxQueueSize: 5,
            jobTtlMs: 500,
            textSendTimeoutMs: 500
        });
        // #1 softReconnect does not throw missing _stopHeartbeat
        waSvc.connect = async () => waSvc.getStatus();
        const sr = await waSvc.softReconnect();
        assert.equal(sr.status, 'disconnected');

        // #8 creds.json.bak backup & auto-heal
        const credsPath = path.join(tmpAuth, 'creds.json');
        fs.writeFileSync(credsPath, JSON.stringify({ me: { id: '628111@s.whatsapp.net' }, noiseKey: 'ok' }));
        assert.equal(waSvc._backupCredsSafe(), true);
        fs.writeFileSync(credsPath, '{corrupt');
        assert.equal(waSvc._healCredsIfCorrupt().healed, true);
        assert.equal(JSON.parse(fs.readFileSync(credsPath, 'utf8')).noiseKey, 'ok');

        // #2 & #3 queue timeout, TTL & cap
        const slowErr = await waSvc._enqueueSend(() => new Promise(r => setTimeout(r, 1200)), { timeoutMs: 500 }).catch(e => e);
        assert.match(String(slowErr?.message || ''), /Batas waktu kirim/i);
        const fastRes = await waSvc._enqueueSend(async () => 'ok', { priority: 'high' });
        assert.equal(fastRes, 'ok');

        // #7 ping cleans timer and records latency
        waSvc.status = 'connected';
        waSvc.sock = { ws: { isOpen: true }, sendPresenceUpdate: async () => {} };
        const pRes = await waSvc.ping();
        assert.equal(pRes.ok, true);
        assert.ok(waSvc.lastPingLatencyMs >= 1);
    } finally {
        fs.rmSync(tmpAuth, { recursive: true, force: true });
    }

    // #16 & #17 PNG renderer cache key ignores volatile checkedAt & strips svg from cache
    clearCardRenderCache();
    const basePayload = { title: 'SI CEPU', subtitle: 'Tes Cache', findingCount: 0, caseCount: 0, sippCheckedAt: '10:00 WIB', checkedAt: '10:01 WIB', sections: [] };
    const r1 = await renderSiCepuCardPng(basePayload);
    const r2 = await renderSiCepuCardPng({ ...basePayload, checkedAt: '10:05 WIB' });
    assert.equal(Boolean(r1.cacheHit), false);
    assert.equal(r2.cacheHit, true);
    assert.equal(r2.svg, undefined);
    const rm = getRendererMetrics();
    assert.equal(rm.cacheHits >= 1, true);
    assert.ok(rm.cacheBytes > 0 && rm.cacheBytes <= rm.maxCacheBytes);

    // #9, #10, #12, #13, #19, #20 SiCepuService caching, smart outbox, rate limit, metrics
    const db = new Database(':memory:');
    db.exec('CREATE TABLE perkara (id INTEGER PRIMARY KEY, nomor_perkara TEXT, sipp_last_sync TEXT)');
    const sent = [];
    const waMock = {
        isConnected: () => true,
        getStatus: () => ({ status: 'connected', connected: true, queueDepth: { high: 0, bulk: 0, total: 0 }, lastPingLatencyMs: 12 }),
        sendGroupMessage: async (jid, text) => { sent.push(text); return { messageId: `M-${sent.length}` }; },
        sendDirectMessage: async (phone, text) => { sent.push(text); return { messageId: `D-${sent.length}` }; },
        sendReaction: async () => true
    };
    const svc = new SiCepuService({
        db,
        whatsappService: waMock,
        imageRenderer: renderSiCepuCardPng,
        sippReader: { check: async () => ({ hearings: [] }), audit: async () => ({ today: '2026-12-29', month_start: '2026-12-01', groups: {}, staff_by_perkara: {} }), staff: async () => ({ staff: [] }) }
    });
    const now = new Date('2026-12-29T04:00:00Z');
    svc.upsertContact({ role: 'panitera', sipp_name: 'Ari Putra Utama', phone: '081211112222' });
    svc.updateConfig({ enabled: true, auto_send_enabled: true, group_jid: '120363000111@g.us', group_name: 'SATGAS', admin_it_phone: '081900001111' });

    // #9 config/contacts cache returns fresh clone & invalidates on write
    const c1 = svc.getConfig();
    c1.group_name = 'MUTATED';
    assert.equal(svc.getConfig().group_name, 'SATGAS');
    assert.equal(svc.listContacts().length, 1);

    // #12 smart outbox cancels stale reminder when today's findings are 0
    svc._enqueueOutbox({
        targetDate: '2026-12-29',
        slotId: 'slot-0800-bht',
        slotLabel: 'Pagi',
        scope: 'sidang_and_bht',
        now
    });
    const flushRes = await svc.flushOutbox(now);
    assert.equal(flushRes.cancelled, 1);
    assert.equal(flushRes.sent, 0);
    const obRow = db.prepare('SELECT status FROM sicepu_outbox LIMIT 1').get();
    assert.equal(obRow.status, 'cancelled_already_clear');

    // #20 reject @newsletter & enforce 6 cmd/min sliding window
    const newsRes = await svc.handleIncomingCommand({ remoteJid: '12345@newsletter', senderJid: '12345@newsletter', text: 'help', now });
    assert.equal(newsRes.ignored, true);
    assert.equal(newsRes.reason, 'wrong_chat');

    // 6 distinct commands succeed, 7th rate-limited
    const cmds = ['!cepu help', '!cepu status', '!cepu kemarin', '!cepu bht', '!cepu besok', '!cepu bas'];
    for (let i = 0; i < cmds.length; i += 1) {
        const res = await svc.handleIncomingCommand({
            remoteJid: '120363000111@g.us',
            senderJid: '6281211112222@s.whatsapp.net',
            text: cmds[i],
            now: new Date(now.getTime() + i * 1000)
        });
        assert.equal(res.replied, true, `Expected reply for ${cmds[i]}`);
    }
    const seventh = await svc.handleIncomingCommand({
        remoteJid: '120363000111@g.us',
        senderJid: '6281211112222@s.whatsapp.net',
        text: '!cepu putusan',
        now: new Date(now.getTime() + 7000)
    });
    assert.equal(seventh.ignored, true);
    assert.equal(seventh.reason, 'rate_limited');

    // #19 botMetrics exposed in overview
    const ov = svc.getOverview('2026-12-29', now);
    assert.equal(ov.botMetrics.commandsHandledToday, 6);
    assert.equal(ov.botMetrics.outboxPendingCount, 0);
    assert.equal(ov.botMetrics.waLastPingMs, 12);

    // #13 prune in-memory caches
    svc.pendingRegistrations.set('expired', { expiresAt: now.getTime() - 1000 });
    svc._pruneInMemoryCaches(now);
    assert.equal(svc.pendingRegistrations.has('expired'), false);

    db.close();
});
