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
    assert.ok(mediaPreview.caption.includes('gambar terlampir'));
    assert.equal(mediaPreview.caption.includes('Bapak/Ibu'), false);
    assert.ok(mediaPreview.caption.includes('PP masing-masing perkara'));
    assert.ok(mediaPreview.caption.includes('@6281211112222'));

    // 2. Manual send uses sendGroupImage with short caption and @mentions
    const sendRes = await service.sendAlert({ scope: 'today', now: now1500 });
    assert.equal(sendRes.sent, true);
    assert.equal(sendRes.deliveryMode, 'image');
    assert.equal(sendRes.pageCount, 1);
    assert.equal(sentImages.length, 1);
    assert.equal(sent.length, 0);
    assert.ok(Buffer.isBuffer(sentImages[0].buffer));
    assert.ok(sentImages[0].caption.includes('gambar terlampir'));
    assert.deepEqual(sentImages[0].mentions, ['6281211112222@s.whatsapp.net']);

    // 2b. Afternoon follow-up slot after prior alarm on the same date detects isFollowUp = true
    const followUpSend = await service.sendAlert({ scope: 'sidang_and_bht', slotId: 'slot-1600', now: new Date('2026-12-11T09:00:00Z') });
    assert.equal(followUpSend.sent, true);
    assert.ok(sentImages[1].caption.includes('Pengingat Ulang Sore'));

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
        admin_it_phone: '081900001111'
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
    assert.ok(sentDirect.some(d => d.phoneOrJid === '6281211112222' && d.text.includes('PENGINGAT PRIBADI SORE')));

    // Admin IT health notification after 3 consecutive SIPP failures & WA reconnect
    sippFailMode = true;
    for (let i = 0; i < 3; i += 1) {
        await assert.rejects(() => service.runCheck({ dates: ['2026-12-11'], trigger: 'cron', now: friday1615 }));
    }
    assert.ok(sentDirect.some(d => d.phoneOrJid === '6281900001111' && d.text.includes('3x berturut-turut')));

    await service.handleWhatsAppConnectionEvent({ type: 'reconnected', attempts: 2 });
    assert.ok(sentDirect.some(d => d.phoneOrJid === '6281900001111' && d.text.includes('WhatsApp Pulih')));

    // Dry-run admin test screenshot & group member match
    const adminTest = await service.sendAdminTestScreenshot({ scope: 'sidang_and_bht', now: friday1615 });
    assert.equal(adminTest.sent, true);
    assert.equal(adminTest.deliveryMode, 'image');
    assert.equal(sentDirectImgs.length, 1);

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

    // Test !cepu status command
    const statusRes = await svc.handleIncomingCommand(
        { remoteJid: '120363000111@g.us', senderJid: '6281355556666@s.whatsapp.net', text: '!cepu status' },
        now
    );
    assert.equal(statusRes.replied, true);
    assert.equal(statusRes.command, 'status');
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
