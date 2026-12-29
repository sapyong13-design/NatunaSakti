const test = require('node:test');
const assert = require('node:assert/strict');
const {
    DEFAULT_AUDIT_RULES,
    calendarDaysBetween,
    workdaysBetween,
    addMonthsIso,
    computeBhtSchedule,
    evaluateComprehensiveAudit,
    formatComprehensiveWhatsAppAlert,
    formatBhtMorningWhatsAppAlert,
    formatPersonalWhatsAppAlert,
    computeStaffComplianceStats
} = require('./sicepuAudit');

test('date helpers compute calendar days, workdays skipping holidays, and 5-month bounds', () => {
    assert.equal(calendarDaysBetween('2026-12-01', '2026-12-11'), 10);
    // Dec 11 (Fri) -> Dec 14 (Mon) = 1 workday (Dec 14)
    assert.equal(workdaysBetween('2026-12-11', '2026-12-14', () => false), 1);
    assert.equal(addMonthsIso('2026-01-31', 5), '2026-06-30');
});

test('evaluateComprehensiveAudit detects findings across categories A through E', () => {
    const rawAudit = {
        today: '2026-12-11',
        month_start: '2026-12-01',
        staff_by_perkara: {
            '10': {
                panitera: [{ panitera_nama: 'Budi PP', panitera_nip: '198501012010011001' }],
                jurusita: [],
                hakim: []
            }
        },
        groups: {
            registration_cases: [
                {
                    perkara_id: 10,
                    nomor_perkara: '99/Pdt.G.S/2026/PN Ntn',
                    tanggal_pendaftaran: '2026-12-05',
                    jenis_perkara_nama: 'Perceraian',
                    alur_perkara_id: 8,
                    pihak_dipublikasikan: 'Y',
                    petitum_dok: 'petitum.docx',
                    nilai_sengketa: 0,
                    has_barang_bukti: 0
                }
            ],
            early_appointments: [
                {
                    perkara_id: 10,
                    nomor_perkara: '99/Pdt.G.S/2026/PN Ntn',
                    tanggal_pendaftaran: '2026-12-05',
                    alur_perkara_id: 8,
                    first_judge_date: '2026-12-06',
                    has_active_judge: 1,
                    has_active_pp: 0,
                    has_active_js: 0,
                    has_phs: 0
                }
            ],
            overdue_hearings: [
                {
                    perkara_id: 11,
                    nomor_perkara: '50/Pid.B/2026/PN Ntn',
                    last_hearing_date: '2026-12-09',
                    last_agenda: 'Pemeriksaan Saksi',
                    last_urutan: 3
                }
            ],
            monthly_hearings: [
                {
                    sidang_id: 500,
                    perkara_id: 11,
                    nomor_perkara: '50/Pid.B/2026/PN Ntn',
                    tanggal_sidang: '2026-12-09',
                    jam_sidang: '09:00:00',
                    agenda: 'Pemeriksaan Saksi',
                    urutan: 3,
                    edoc_bas: null,
                    witness_named_count: 0,
                    witness_qa_complete_count: 0
                }
            ],
            active_detentions: [
                {
                    perkara_id: 11,
                    nomor_perkara: '50/Pid.B/2026/PN Ntn',
                    max_sampai: '2026-12-14',
                    missing_sampai_count: 0
                }
            ],
            mediation_diversi: [
                {
                    kind: 'mediasi',
                    perkara_id: 10,
                    nomor_perkara: '99/Pdt.G.S/2026/PN Ntn',
                    started_at: '2026-11-01',
                    decided_at: '2026-12-01'
                }
            ],
            post_decision: [
                {
                    perkara_id: 12,
                    nomor_perkara: '30/Pid.B/2026/PN Ntn',
                    jenis_perkara_nama: 'Pidana Biasa',
                    alur_perkara_id: 111,
                    pihak_dipublikasikan: 'Y',
                    tanggal_putusan: '2026-12-01',
                    tanggal_minutasi: null,
                    tanggal_bht: '2026-12-05',
                    amar_putusan_dok: null,
                    last_hearing_date: '2026-12-01',
                    last_hearing_agenda: 'Pembacaan Putusan',
                    has_banding: 0,
                    has_arsip: 0,
                    biaya_rows: 0,
                    sisa_biaya: 0
                }
            ],
            appeals_banding: [],
            appeals_kasasi: [],
            delegations: [
                {
                    delegasi_id: 77,
                    perkara_id: 13,
                    nomor_perkara: '1/Pdt.G/2026/PN Tpi',
                    pn_asal_text: 'PN Tanjungpinang',
                    tgl_surat_diterima: '2026-11-30'
                }
            ],
            active_aging: [
                {
                    perkara_id: 14,
                    nomor_perkara: '20/Pdt.G/2026/PN Ntn',
                    tanggal_pendaftaran: '2026-07-01',
                    start_date: '2026-07-20'
                }
            ]
        }
    };

    const result = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, {
        today: '2026-12-11',
        currentTime: '15:00'
    });

    assert.ok(result.summary.totalFindings >= 12);
    assert.ok(result.summary.criticalCount > 0);
    assert.ok(result.summary.byCategory.A_pendaftaran.findings > 0);
    assert.ok(result.summary.byCategory.B_sidang.findings > 0);
    assert.ok(result.summary.byCategory.C_putusan.findings > 0);
    assert.ok(result.summary.byCategory.D_upaya_hukum.findings > 0);
    assert.ok(result.summary.byCategory.E_kinerja.findings > 0);
    assert.ok(result.byCase.length >= 4);
    assert.ok(result.byRule.some(r => r.ruleId === 'sidang_belum_ditunda'));
    assert.ok(result.byRule.some(r => r.ruleId === 'penahanan_kritis'));
    assert.ok(result.byRule.some(r => r.ruleId === 'minutasi_tenggat'));
    assert.ok(result.byRule.some(r => r.ruleId === 'arsip_terlambat'));
    assert.ok(result.byRule.some(r => r.ruleId === 'delegasi_masuk'));
    assert.ok(result.byRule.some(r => r.ruleId === 'kinerja_5_bulan'));

    const waAlert = formatComprehensiveWhatsAppAlert({
        today: '2026-12-11',
        slotLabel: 'Audit EIS',
        auditEval: result,
        contacts: [{ role: 'panitera', sipp_name: 'Budi PP', sipp_nip: '198501012010011001', phone: '081211112222', active: 1 }],
        tagRoles: ['panitera']
    });
    assert.deepEqual(waAlert.mentions, ['6281211112222@s.whatsapp.net']);
    assert.ok(waAlert.text.includes('99/Pdt.G.S/2026/PN Ntn'));
});

test('evaluateComprehensiveAudit accepts .rtf, .doc, and .docx for post_decision amar_putusan_dok, rejects .txt, and tracks completed', () => {
    const mkAudit = (amarDoc, tanggalBht = null) => ({
        today: '2026-12-11',
        month_start: '2026-12-01',
        groups: {
            post_decision: [
                {
                    perkara_id: 77,
                    nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                    jenis_perkara_nama: 'Permohonan',
                    alur_perkara_id: 2,
                    pihak_dipublikasikan: 'Y',
                    tanggal_putusan: '2026-12-01',
                    tanggal_minutasi: '2026-12-02',
                    tanggal_bht: tanggalBht,
                    amar_putusan_dok: amarDoc,
                    last_hearing_date: '2026-12-01',
                    last_hearing_agenda: 'Pembacaan Penetapan',
                    has_banding: 0,
                    has_arsip: 0,
                    biaya_rows: 0,
                    sisa_biaya: 0
                }
            ]
        }
    });

    const rtfRes = evaluateComprehensiveAudit(mkAudit('penetapan.rtf'), DEFAULT_AUDIT_RULES, { today: '2026-12-11' });
    assert.equal(rtfRes.items.some(i => i.ruleId === 'putusan_doc_bulan_ini'), false);
    assert.ok(rtfRes.byCase[0].completed.some(c => c.key === 'minutasi'));
    assert.ok(rtfRes.byCase[0].completed.some(c => c.key === 'putusan_doc' && c.docExt === 'rtf'));

    const docRes = evaluateComprehensiveAudit(mkAudit('putusan.doc'), DEFAULT_AUDIT_RULES, { today: '2026-12-11' });
    assert.equal(docRes.items.some(i => i.ruleId === 'putusan_doc_bulan_ini'), false);
    assert.ok(docRes.byCase[0].completed.some(c => c.key === 'putusan_doc' && c.docExt === 'doc'));

    const docxRes = evaluateComprehensiveAudit(mkAudit('putusan.DOCX'), DEFAULT_AUDIT_RULES, { today: '2026-12-11' });
    assert.equal(docxRes.items.some(i => i.ruleId === 'putusan_doc_bulan_ini'), false);

    const txtRes = evaluateComprehensiveAudit(mkAudit('putusan.txt'), DEFAULT_AUDIT_RULES, { today: '2026-12-11' });
    assert.equal(txtRes.items.some(i => i.ruleId === 'putusan_doc_bulan_ini'), true);
});

test('evaluateComprehensiveAudit accepts .docx for dakwaan/petitum and computes staff compliance stats', () => {
    const rawAudit = {
        today: '2026-12-11',
        month_start: '2026-12-01',
        staff_by_perkara: {
            '10': { panitera: [{ panitera_nama: 'Andi PP', panitera_nip: '198801012012011001' }], jurusita: [] },
            '11': { panitera: [{ panitera_nama: 'Andi PP', panitera_nip: '198801012012011001' }], jurusita: [] }
        },
        groups: {
            registration_cases: [
                {
                    perkara_id: 10,
                    nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
                    tanggal_pendaftaran: '2026-12-08',
                    jenis_perkara_nama: 'Narkotika',
                    alur_perkara_id: 111,
                    pihak_dipublikasikan: 'Y',
                    dakwaan_dok: 'dakwaan_62.docx',
                    has_barang_bukti: 1
                },
                {
                    perkara_id: 11,
                    nomor_perkara: '63/Pid.B/2026/PN Ntn',
                    tanggal_pendaftaran: '2026-12-08',
                    jenis_perkara_nama: 'Pidana Biasa',
                    alur_perkara_id: 111,
                    pihak_dipublikasikan: 'Y',
                    dakwaan_dok: null,
                    has_barang_bukti: 1
                }
            ]
        }
    };
    const evaluated = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, { today: '2026-12-11' });
    assert.equal(evaluated.items.some(i => i.perkara_id === 10 && i.ruleId === 'dakwaan_petitum'), false);
    assert.equal(evaluated.items.some(i => i.perkara_id === 11 && i.ruleId === 'dakwaan_petitum'), true);

    const stats = computeStaffComplianceStats(rawAudit, evaluated, [
        { role: 'panitera', sipp_name: 'Andi PP', sipp_nip: '198801012012011001', phone: '081277778888', active: 1 }
    ]);
    assert.equal(stats.length, 1);
    assert.equal(stats[0].totalCases, 2);
    assert.equal(stats[0].cleanCases, 1);
    assert.equal(stats[0].casesWithFindings, 1);
    assert.equal(stats[0].complianceRate, 50);
    assert.equal(stats[0].tagReady, true);
});

test('evaluateComprehensiveAudit fixes mediation/non-civil false positives and covers new rules & category F 24h', () => {
    const rawAudit = {
        today: '2026-12-11',
        month_start: '2026-12-01',
        groups: {
            overdue_hearings: [
                {
                    perkara_id: 4699,
                    nomor_perkara: '18/Pdt.G/2026/PN Ntn',
                    last_hearing_date: '2026-11-30',
                    last_agenda: 'Mediasi',
                    last_urutan: 2
                }
            ],
            mediation_diversi: [
                {
                    kind: 'mediasi',
                    perkara_id: 4699,
                    nomor_perkara: '18/Pdt.G/2026/PN Ntn',
                    started_at: '2026-11-30',
                    decided_at: null
                },
                {
                    kind: 'mediasi',
                    perkara_id: 4676,
                    nomor_perkara: '44/Pid.B/2026/PN Ntn',
                    started_at: '2026-08-19',
                    decided_at: '2026-08-19'
                }
            ],
            monthly_hearings: [
                {
                    sidang_id: 901,
                    perkara_id: 500,
                    nomor_perkara: '56/Pid.Sus/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_sidang: '2026-12-08',
                    jam_sidang: '09:00:00',
                    agenda: 'Pembuktian',
                    urutan: 2,
                    edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_56_bas_1765162800.pdf',
                    witness_named_count: 4,
                    witness_incomplete_count: 1,
                    witness_qa_complete_count: 0,
                    tuntutan_tanggal: null,
                    tuntutan_dok: null
                }
            ],
            monthly_charges: [
                {
                    perkara_id: 501,
                    nomor_perkara: '58/Pid.Sus/2026/PN Ntn',
                    alur_perkara_id: 111,
                    tanggal_penuntutan: '2026-12-01',
                    tuntutan_dok: null,
                    diinput_tanggal: '2026-12-04 10:00:00'
                }
            ],
            first_hearing_docs_month: [
                {
                    sidang_id: 902,
                    perkara_id: 502,
                    nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                    alur_perkara_id: 2,
                    tanggal_sidang: '2026-12-07',
                    jam_sidang: '09:00:00',
                    relaas_total: 2,
                    relaas_missing_doc: 1,
                    has_court_calendar_plan: 1,
                    court_calendar_doc: null
                }
            ],
            post_decision: [
                {
                    perkara_id: 503,
                    nomor_perkara: '53/Pid.Sus/2026/PN Ntn',
                    jenis_perkara_nama: 'Perlindungan Anak',
                    alur_perkara_id: 111,
                    pihak_dipublikasikan: 'T',
                    tanggal_putusan: '2026-12-08',
                    tanggal_minutasi: '2026-12-08',
                    tanggal_bht: null,
                    amar_putusan_dok: 'putusan.docx',
                    amar_putusan_anonimisasi_dok: 'anonim.docx',
                    last_hearing_date: '2026-12-08',
                    last_hearing_agenda: 'Putusan Sela',
                    has_banding: 0,
                    has_arsip: 0,
                    biaya_rows: 0,
                    sisa_biaya: 0,
                    has_pn_detention: 1,
                    detention_missing_sampai: 0,
                    detention_max_sampai: '2026-12-05'
                }
            ],
            appeals_kasasi: [
                {
                    perkara_id: 4678,
                    nomor_perkara: '4/Pid.Sus-Anak/2026/PN Ntn',
                    alur_kode: 'Pid.Sus-Anak',
                    permohonan_kasasi: '2026-11-19',
                    pemberitahuan_kasasi: '2026-11-19',
                    penerimaan_memori_kasasi: null,
                    penyerahan_memori_kasasi: '2026-11-26',
                    pengiriman_berkas_kasasi: null
                }
            ],
            appeals_pk: [
                {
                    perkara_id: 504,
                    nomor_perkara: '10/Pid.B/2026/PN Ntn',
                    alur_kode: 'Pid.B',
                    pk_id: 1,
                    permohonan_pk: '2026-11-25',
                    pemberitahuan_pk: null,
                    penerimaan_memori_pk: null,
                    penerimaan_kontra_pk: null,
                    pemeriksaan_pk: '2026-11-01',
                    pengiriman_berkas_pk: null
                }
            ],
            compliance_24h: {
                adjournment_inputs: [
                    { perkara_id: 500, nomor_perkara: '56/Pid.Sus/2026/PN Ntn', sidang_id: 901, urutan: 2, event_at: '2026-12-01', comparison_at: '2026-12-04 09:00:00' }
                ],
                decision_uploads: [
                    { perkara_id: 503, nomor_perkara: '53/Pid.Sus/2026/PN Ntn', event_at: '2026-12-08', comparison_at: '2026-12-10 11:00:00' }
                ],
                registration_inputs: [
                    { perkara_id: 505, nomor_perkara: '64/Pid.B/2026/PN Ntn', event_at: '2026-12-01', comparison_at: '2026-12-03 10:00:00' }
                ],
                appointment_inputs: [
                    { kind: 'judge', perkara_id: 505, nomor_perkara: '64/Pid.B/2026/PN Ntn', event_at: '2026-12-02', comparison_at: '2026-12-05 10:00:00' }
                ],
                process_inputs: [
                    { perkara_id: 503, nomor_perkara: '53/Pid.Sus/2026/PN Ntn', alur_perkara_id: 111, proses_id: 218, event_at: '2026-12-08', comparison_at: '2026-12-11 08:00:00' }
                ],
                detention_inputs: [],
                pk_inputs: []
            }
        }
    };

    const res = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, { today: '2026-12-11', currentTime: '15:00' });
    // Active mediation & non-civil mediation cleared
    assert.equal(res.items.some(i => i.perkara_id === 4699 && i.ruleId === 'sidang_belum_ditunda'), false);
    assert.equal(res.items.some(i => i.perkara_id === 4676 && i.ruleId === 'mediasi_diversi'), false);

    // New detections work
    assert.equal(res.items.some(i => i.perkara_id === 500 && i.ruleId === 'bas_bulan_ini' && i.dueLabel === 'Unggah dini'), true);
    assert.equal(res.items.some(i => i.perkara_id === 500 && i.ruleId === 'saksi_bulan_ini'), true);
    assert.equal(res.items.some(i => i.perkara_id === 500 && i.ruleId === 'saksi_tanya_jawab'), false);
    assert.equal(res.items.some(i => i.perkara_id === 501 && i.ruleId === 'tuntutan_bulan_ini'), true);
    assert.equal(res.items.some(i => i.perkara_id === 502 && i.ruleId === 'relaas_sidang_pertama'), true);
    assert.equal(res.items.some(i => i.perkara_id === 502 && i.ruleId === 'court_calendar_bulan_ini'), true);
    assert.equal(res.items.some(i => i.perkara_id === 503 && i.ruleId === 'penahanan_putusan'), true);
    assert.equal(res.items.some(i => i.perkara_id === 503 && i.ruleId === 'agenda_sidang_terakhir'), true);
    assert.equal(res.items.some(i => i.perkara_id === 4678 && i.ruleId === 'kasasi_tenggat'), true);
    assert.equal(res.items.some(i => i.perkara_id === 504 && i.ruleId === 'pk_tenggat'), true);

    // Category F retrospective 1x24h items exist and are non-actionable for WA alerts
    assert.ok(res.summary.byCategory.F_kepatuhan_24jam.findings >= 6);
    assert.ok(res.summary.retrospectiveFindings >= 6);
    assert.equal(res.items.filter(i => i.categoryId === 'F_kepatuhan_24jam').every(i => i.actionable === false), true);

    const waOnlyActionable = formatComprehensiveWhatsAppAlert({
        today: '2026-12-11',
        auditEval: res,
        contacts: [],
        groupBy: 'case'
    });
    assert.equal(waOnlyActionable.text.includes('64/Pid.B/2026/PN Ntn'), false);
});

test('computeBhtSchedule and formatBhtMorningWhatsAppAlert compute per-track deadlines and post-minutasi morning reminders', () => {
    // 1. Pidana biasa putus 2026-12-04 -> +7 kalender = 2026-12-11 (Friday, exact due today)
    const pidDue = computeBhtSchedule(
        { nomor_perkara: '53/Pid.Sus/2026/PN Ntn', alur_perkara_id: 111, tanggal_putusan: '2026-12-04' },
        '2026-12-11'
    );
    assert.equal(pidDue.bhtDueDate, '2026-12-11');
    assert.equal(pidDue.daysUntilBht, 0);

    // 2. Perdata gugatan putus 2026-12-05 -> +14 kalender = 2026-12-19 (Saturday) -> shifted to Monday 2026-12-21
    const pdtWeekendShift = computeBhtSchedule(
        { nomor_perkara: '20/Pdt.G/2026/PN Ntn', alur_perkara_id: 1, tanggal_putusan: '2026-12-05' },
        '2026-12-15'
    );
    assert.equal(pdtWeekendShift.bhtDueDate, '2026-12-21');
    assert.equal(pdtWeekendShift.daysUntilBht, 6);

    // 3. Gugatan Sederhana: 7 workdays (skip weekend) + pemberitahuan putusan override
    const gs = computeBhtSchedule(
        {
            nomor_perkara: '2/Pdt.G.S/2026/PN Ntn',
            alur_perkara_id: 8,
            tanggal_putusan: '2026-12-01',
            pemberitahuan_putusan_date: '2026-12-03'
        },
        '2026-12-11'
    );
    assert.equal(gs.baseDate, '2026-12-03');
    assert.equal(gs.baseLabel, 'pemberitahuan putusan');
    assert.equal(gs.bhtDueDate, '2026-12-14'); // Thu Dec 3 + 7 workdays = Mon Dec 14

    // 4. Permohonan H+0 & kasasi suppresses BHT
    const permohonan = computeBhtSchedule(
        { nomor_perkara: '28/Pdt.P/2026/PN Ntn', alur_perkara_id: 2, tanggal_putusan: '2026-12-11' },
        '2026-12-11'
    );
    assert.equal(permohonan.bhtDueDate, '2026-12-11');
    const kasasiBlocked = computeBhtSchedule(
        { nomor_perkara: '4/Pid.Sus-Anak/2026/PN Ntn', alur_perkara_id: 118, tanggal_putusan: '2026-12-01', has_kasasi: 1 },
        '2026-12-11'
    );
    assert.equal(kasasiBlocked.hasAppeal, true);

    // 5. Evaluate audit BHT behavior on mixed cases
    const auditEval = evaluateComprehensiveAudit(
        {
            today: '2026-12-11',
            month_start: '2026-12-01',
            staff_by_perkara: {
                '101': { panitera: [{ panitera_nama: 'Dewi PP', panitera_nip: '199101012015012001' }], jurusita: [], hakim: [] },
                '103': { panitera: [{ panitera_nama: 'Dewi PP', panitera_nip: '199101012015012001' }], jurusita: [], hakim: [] }
            },
            groups: {
                post_decision: [
                    {
                        perkara_id: 101,
                        nomor_perkara: '53/Pid.Sus/2026/PN Ntn',
                        alur_perkara_id: 111,
                        tanggal_putusan: '2026-12-04',
                        tanggal_minutasi: '2026-12-04',
                        tanggal_bht: null,
                        amar_putusan_dok: null,
                        has_banding: 0,
                        has_kasasi: 0,
                        has_arsip: 0
                    },
                    {
                        perkara_id: 102,
                        nomor_perkara: '20/Pdt.G/2026/PN Ntn',
                        alur_perkara_id: 1,
                        tanggal_putusan: '2026-12-01',
                        tanggal_minutasi: '2026-12-02',
                        tanggal_bht: null,
                        amar_putusan_dok: 'putusan.pdf',
                        has_banding: 0,
                        has_kasasi: 0,
                        has_arsip: 0
                    },
                    {
                        perkara_id: 103,
                        nomor_perkara: '60/Pid.B/2026/PN Ntn',
                        alur_perkara_id: 111,
                        tanggal_putusan: '2026-12-01',
                        tanggal_minutasi: '2026-12-01',
                        tanggal_bht: '2026-12-08',
                        amar_putusan_dok: 'putusan_60.docx',
                        has_banding: 0,
                        has_kasasi: 0,
                        has_arsip: 0
                    },
                    {
                        perkara_id: 104,
                        nomor_perkara: '21/Pdt.G/2026/PN Ntn',
                        alur_perkara_id: 1,
                        tanggal_putusan: '2026-12-01',
                        tanggal_minutasi: '2026-12-02',
                        tanggal_bht: null,
                        amar_putusan_dok: 'putusan21.pdf',
                        last_hearing_date: '2026-12-01',
                        last_hearing_agenda: 'Pembacaan Putusan',
                        has_banding: 0,
                        has_kasasi: 0,
                        has_arsip: 0,
                        biaya_rows: 2,
                        sisa_biaya: 25000
                    }
                ]
            }
        },
        DEFAULT_AUDIT_RULES,
        { today: '2026-12-11' }
    );

    // Pdt.G day 10 is NOT flagged bht_kosong; appears in bhtUpcoming with explicit Belum Waktunya BHT status
    assert.equal(auditEval.items.some(i => i.perkara_id === 102 && i.ruleId === 'bht_kosong'), false);
    const waitingItem = auditEval.bhtUpcoming.find(u => u.perkara_id === 102);
    assert.ok(waitingItem);
    assert.equal(waitingItem.bhtDueDate, '2026-12-15');
    assert.equal(waitingItem.daysUntilBht, 4);
    assert.equal(waitingItem.statusLabel, 'Belum Waktunya BHT');
    assert.ok(auditEval.byCase.find(c => c.perkara_id === 104)?.completed?.some(c => c.key === 'bht_waiting'));

    // Pid.Sus on day 7 appears in bht_kosong (warning) & bhtReminders (bht_due_today)
    assert.equal(auditEval.items.some(i => i.perkara_id === 101 && i.ruleId === 'bht_kosong' && i.severity === 'warning'), true);
    assert.equal(auditEval.bhtReminders.some(r => r.perkara_id === 101 && r.stage === 'bht_due_today'), true);

    // Post-minutasi + post-BHT missing arsip appears in post_bht_upload
    assert.equal(auditEval.bhtReminders.some(r => r.perkara_id === 103 && r.stage === 'post_bht_upload'), true);

    const morningWa = formatBhtMorningWhatsAppAlert({
        today: '2026-12-11',
        auditEval,
        contacts: [{ role: 'panitera', sipp_name: 'Dewi PP', sipp_nip: '199101012015012001', phone: '081299990000', active: 1 }],
        tagRoles: ['panitera']
    });
    assert.equal(morningWa.caseCount, 2);
    assert.deepEqual(morningWa.mentions, ['6281299990000@s.whatsapp.net']);
    assert.ok(morningWa.text.includes('[BHT HARI INI]'));
    assert.ok(morningWa.text.includes('✓ · SISA ARSIP/UNGGAH]'));
    assert.ok(morningWa.text.includes('Belum Waktunya BHT'));
    assert.ok(morningWa.text.includes('53/Pid.Sus/2026/PN Ntn'));
    assert.ok(morningWa.text.includes('60/Pid.B/2026/PN Ntn'));
    assert.ok(morningWa.text.includes('SI CEPU · BHT PAGI'));

    // Personal alert filters only Dewi PP cases and omits other staff cases
    const personal = formatPersonalWhatsAppAlert({
        contactsMatched: [{ role: 'panitera', sipp_name: 'Dewi PP', sipp_nip: '199101012015012001', phone: '081299990000' }],
        senderPhone: '081299990000',
        today: '2026-12-11',
        evaluatedHearings: [],
        auditEval,
        dashboardUrl: 'http://192.168.1.2:3000/si-cepu'
    });
    assert.deepEqual(personal.mentions, ['6281299990000@s.whatsapp.net']);
    assert.ok(personal.text.includes('SI CEPU · CEK PERSONAL'));
    assert.ok(personal.text.includes('53/Pid.Sus/2026/PN Ntn'));
    assert.equal(personal.text.includes('20/Pdt.G/2026/PN Ntn'), false);
    assert.ok(personal.text.includes('🔗 Detail: http://192.168.1.2:3000/si-cepu'));

    // Personal alert clean path
    const otherClean = formatPersonalWhatsAppAlert({
        contactsMatched: [{ role: 'panitera', sipp_name: 'Budi Lain', sipp_nip: '9999', phone: '081200001111' }],
        today: '2026-12-11',
        evaluatedHearings: [],
        auditEval
    });
    assert.equal(otherClean.caseCount, 0);
    assert.ok(otherClean.text.includes('0 temuan'));
});

test('evaluateComprehensiveAudit checks open/closed hearing visibility, mandatory open last hearing, 2-way publikasi_pihak, and anonimisasi integrity', () => {
    const rawAudit = {
        today: '2026-12-11',
        month_start: '2026-12-01',
        groups: {
            registration_cases: [
                {
                    perkara_id: 901,
                    nomor_perkara: '47/Pid.Sus/2026/PN Ntn',
                    tanggal_pendaftaran: '2026-12-09',
                    jenis_perkara_nama: 'Narkotika',
                    alur_perkara_id: 111,
                    pihak_dipublikasikan: 'T', // Wrong direction: public Narkotika marked T
                    dakwaan_dok: 'dakwaan_47.docx',
                    has_barang_bukti: 1
                },
                {
                    perkara_id: 902,
                    nomor_perkara: '5/Pdt.P/2026/PN Ntn',
                    tanggal_pendaftaran: '2026-12-09',
                    jenis_perkara_nama: 'Permohonan Pengangkatan Anak',
                    alur_perkara_id: 2,
                    pihak_dipublikasikan: 'Y',
                    petitum_dok: 'permohonan_5.docx'
                }
            ],
            monthly_hearings: [
                {
                    sidang_id: 9901,
                    perkara_id: 903,
                    nomor_perkara: '56/Pid.Sus/2026/PN Ntn',
                    jenis_perkara_nama: 'Perlindungan Anak',
                    alur_perkara_id: 111,
                    pihak_dipublikasikan: null, // Missing T flag on active child case!
                    tanggal_sidang: '2026-12-10',
                    jam_sidang: '09:00:00',
                    agenda: 'Pemeriksaan Saksi',
                    urutan: 2,
                    sidang_terbuka_col: 'terbuka',
                    sidang_terbuka_raw: 'Y', // Wrong: examination on Perlindungan Anak marked Terbuka!
                    has_next_hearing: 1,
                    edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_56_bas_1797066000.pdf',
                    witness_named_count: 1,
                    witness_incomplete_count: 0
                }
            ],
            post_decision: [
                {
                    perkara_id: 904,
                    nomor_perkara: '16/Pdt.G/2026/PN Ntn',
                    jenis_perkara_nama: 'Perceraian',
                    alur_perkara_id: 1,
                    pihak_dipublikasikan: 'T',
                    pihak1_text: 'Sahdan Putra',
                    pihak2_text: 'Lia Kartika',
                    tanggal_putusan: '2026-12-10',
                    tanggal_minutasi: '2026-12-10',
                    tanggal_bht: null,
                    amar_putusan_dok: 'putusan_16_cerai.docx',
                    amar_putusan_anonimisasi_dok: 'putusan_16_cerai.docx', // Duplicate!
                    amar_putusan_text: 'Mengabulkan gugatan Penggugat Sahdan Putra dan menjatuhkan talak terhadap Lia Kartika.',
                    amar_anonim_text: 'Mengabulkan gugatan Penggugat Sahdan Putra dan menjatuhkan talak terhadap Tergugat.', // Leaked name!
                    anonim_text_present: 1,
                    last_hearing_date: '2026-12-10',
                    last_hearing_agenda: 'Pembacaan Putusan',
                    last_hearing_terbuka_raw: 'T', // CRITICAL: last hearing / putusan akhir marked Closed!
                    sidang_terbuka_col: 'terbuka',
                    has_banding: 0,
                    has_kasasi: 0,
                    has_arsip: 0
                }
            ]
        }
    };

    const res = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, {
        today: '2026-12-11',
        currentTime: '15:00'
    });

    // Accidental T on Narkotika gives warning; Permohonan Pengangkatan Anak does not
    assert.equal(res.items.some(i => i.perkara_id === 901 && i.ruleId === 'publikasi_pihak' && i.severity === 'warning'), true);
    assert.equal(res.items.some(i => i.perkara_id === 902 && i.ruleId === 'publikasi_pihak'), false);

    // Active child case catches missing T flag AND Open examination hearing
    assert.equal(res.items.some(i => i.perkara_id === 903 && i.ruleId === 'publikasi_pihak' && i.severity === 'critical'), true);
    assert.equal(res.items.some(i => i.perkara_id === 903 && i.ruleId === 'sifat_sidang_bulan_ini' && i.severity === 'critical'), true);

    // Decided divorce case catches duplicate file, leaked party name, AND Closed last hearing (CRITICAL)
    assert.equal(res.items.some(i => i.perkara_id === 904 && i.ruleId === 'sifat_sidang_terakhir' && i.severity === 'critical'), true);
    assert.equal(res.items.some(i => i.perkara_id === 904 && i.ruleId === 'putusan_doc_bulan_ini' && i.dueLabel === 'File sama dgn asli!'), true);
    assert.equal(res.items.some(i => i.perkara_id === 904 && i.ruleId === 'putusan_doc_bulan_ini' && i.dueLabel === 'Nama pihak bocor!'), true);
});

test('evaluateComprehensiveAudit allows Terbuka examination on general KDRT while still requiring publikasi_pihak = T and open last hearing', () => {
    const res = evaluateComprehensiveAudit(
        {
            today: '2026-12-11',
            month_start: '2026-12-01',
            groups: {
                monthly_hearings: [
                    {
                        sidang_id: 9951,
                        perkara_id: 958,
                        nomor_perkara: '58/Pid.Sus/2026/PN Ntn',
                        jenis_perkara_nama: 'Kekerasan Dalam Rumah Tangga',
                        alur_perkara_id: 111,
                        pihak_dipublikasikan: 'T',
                        tanggal_sidang: '2026-12-10',
                        jam_sidang: '09:00:00',
                        agenda: 'Pemeriksaan Saksi',
                        urutan: 2,
                        sidang_terbuka_col: 'terbuka',
                        sidang_terbuka_raw: 'Y',
                        has_next_hearing: 1,
                        edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_58_bas_1797066000.pdf',
                        witness_named_count: 1,
                        witness_incomplete_count: 0
                    },
                    {
                        sidang_id: 9952,
                        perkara_id: 959,
                        nomor_perkara: '59/Pid.Sus/2026/PN Ntn',
                        jenis_perkara_nama: 'Kekerasan Dalam Rumah Tangga',
                        alur_perkara_id: 111,
                        pihak_dipublikasikan: 'Y', // Missing T flag must still flag!
                        tanggal_sidang: '2026-12-10',
                        jam_sidang: '09:00:00',
                        agenda: 'Pemeriksaan Saksi',
                        urutan: 2,
                        sidang_terbuka_col: 'terbuka',
                        sidang_terbuka_raw: 'Y',
                        has_next_hearing: 1,
                        edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_59_bas_1797066000.pdf',
                        witness_named_count: 1,
                        witness_incomplete_count: 0
                    }
                ],
                post_decision: [
                    {
                        perkara_id: 960,
                        nomor_perkara: '60/Pid.Sus/2026/PN Ntn',
                        jenis_perkara_nama: 'Kekerasan Dalam Rumah Tangga',
                        alur_perkara_id: 111,
                        pihak_dipublikasikan: 'T',
                        tanggal_putusan: '2026-12-10',
                        tanggal_minutasi: '2026-12-10',
                        tanggal_bht: null,
                        amar_putusan_dok: 'putusan_60.docx',
                        amar_putusan_anonimisasi_dok: 'anonim_60.docx',
                        anonim_text_present: 1,
                        last_hearing_date: '2026-12-10',
                        last_hearing_agenda: 'Pembacaan Putusan',
                        last_hearing_terbuka_raw: 'T', // Closed verdict must STILL flag!
                        sidang_terbuka_col: 'terbuka',
                        has_banding: 0,
                        has_kasasi: 0,
                        has_arsip: 0
                    }
                ]
            }
        },
        DEFAULT_AUDIT_RULES,
        { today: '2026-12-11', currentTime: '15:00' }
    );

    // 58/Pid.Sus with KDRT + pihak_dipublikasikan=T + Terbuka examination -> clean on both visibility & publikasi_pihak
    assert.equal(res.items.some(i => i.perkara_id === 958 && i.ruleId === 'sifat_sidang_bulan_ini'), false);
    assert.equal(res.items.some(i => i.perkara_id === 958 && i.ruleId === 'publikasi_pihak'), false);

    // 59/Pid.Sus still catches missing T flag, while NOT flagging Terbuka examination
    assert.equal(res.items.some(i => i.perkara_id === 959 && i.ruleId === 'publikasi_pihak' && i.severity === 'critical'), true);
    assert.equal(res.items.some(i => i.perkara_id === 959 && i.ruleId === 'sifat_sidang_bulan_ini'), false);

    // 60/Pid.Sus KDRT with Closed last hearing / putusan akhir still flags CRITICAL
    assert.equal(res.items.some(i => i.perkara_id === 960 && i.ruleId === 'sifat_sidang_terakhir' && i.severity === 'critical'), true);
});

test('evaluateComprehensiveAudit populates inzageReminders and formatBhtMorningWhatsAppAlert includes Inzage Banding', () => {
    const rawAudit = {
        today: '2026-12-15',
        month_start: '2026-12-01',
        staff_by_perkara: {
            '301': {
                panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }],
                jurusita: [],
                hakim: []
            }
        },
        groups: {
            appeals_banding: [
                {
                    perkara_id: 301,
                    nomor_perkara: '10/Pdt.G/2026/PN Ntn',
                    alur_kode: 'Pdt.G',
                    permohonan_banding: '2026-12-01',
                    pemberitahuan_permohonan_banding: '2026-12-02',
                    pemberitahuan_inzage: null
                }
            ]
        }
    };

    const auditEval = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, {
        today: '2026-12-15',
        currentTime: '08:00'
    });
    assert.equal(auditEval.inzageReminders.length, 1);
    assert.equal(auditEval.inzageReminders[0].nomor_perkara, '10/Pdt.G/2026/PN Ntn');
    assert.equal(auditEval.inzageReminders[0].stage, 'inzage_overdue');

    const { formatBhtMorningWhatsAppAlert } = require('./sicepuAudit');
    const alert = formatBhtMorningWhatsAppAlert({
        today: '2026-12-15',
        auditEval,
        contacts: [{ role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', phone: '081211112222', active: true }]
    });
    assert.equal(alert.caseCount, 1);
    assert.equal(alert.findingCount, 1);
    assert.ok(alert.text.includes('INZAGE UPAYA HUKUM'));
    assert.ok(alert.text.includes('10/Pdt.G/2026/PN Ntn'));
    assert.deepEqual(alert.mentions, ['6281211112222@s.whatsapp.net']);
});

test('evaluateComprehensiveAudit builds detentionReminders, minutasiReminders, and appealReminders and surfaces them in morning & personal WA alerts', () => {
    const rawAudit = {
        today: '2026-12-15',
        month_start: '2026-12-01',
        staff_by_perkara: {
            '401': { panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }], jurusita: [], hakim: [] },
            '402': { panitera: [{ panitera_nama: 'A.R Yulisman Erika, S.H.', panitera_nip: '198512022012121001' }], jurusita: [], hakim: [] },
            '403': { panitera: [], jurusita: [{ jurusita_nama: 'Hadry B', jurusita_nip: '199100000000000001' }], hakim: [] }
        },
        groups: {
            active_detentions: [
                {
                    perkara_id: 401,
                    nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
                    max_sampai: '2026-12-18',
                    missing_sampai_count: 0
                }
            ],
            post_decision: [
                {
                    perkara_id: 402,
                    nomor_perkara: '61/Pid.B/2026/PN Ntn',
                    tanggal_putusan: '2026-12-09',
                    tanggal_minutasi: null,
                    tanggal_bht: null,
                    amar_putusan_dok: 'putusan_61.docx'
                }
            ],
            delegations: [
                {
                    perkara_id: 403,
                    delegasi_id: 88,
                    nomor_perkara: '15/Pdt.G/2026/PN Ntn',
                    pn_asal_text: 'PN Tanjungpinang',
                    tgl_surat_diterima: '2026-12-01'
                }
            ]
        }
    };

    const auditEval = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, {
        today: '2026-12-15',
        currentTime: '08:00'
    });
    assert.equal(auditEval.detentionReminders.length, 1);
    assert.equal(auditEval.detentionReminders[0].dueLabel, 'Sisa 3 hari');
    assert.equal(auditEval.minutasiReminders.length, 1);
    assert.equal(auditEval.minutasiReminders[0].dueLabel, 'H-1 Minutasi');
    assert.equal(auditEval.appealReminders.length, 1);
    assert.equal(auditEval.appealReminders[0].kind, 'delegasi');

    const { formatBhtMorningWhatsAppAlert, formatPersonalWhatsAppAlert } = require('./sicepuAudit');
    const contacts = [
        { role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', phone: '081211112222', active: true },
        { role: 'jurusita', sipp_name: 'Hadry B', phone: '081355556666', active: true }
    ];
    const morning = formatBhtMorningWhatsAppAlert({ today: '2026-12-15', auditEval, contacts });
    assert.ok(morning.text.includes('PENAHANAN KRITIS'));
    assert.ok(morning.text.includes('MINUTASI TENGGAT'));
    assert.ok(morning.text.includes('UPAYA HUKUM & DELEGASI'));
    assert.ok(morning.mentions.includes('6281211112222@s.whatsapp.net'));
    assert.ok(morning.mentions.includes('6281355556666@s.whatsapp.net'));

    const personal = formatPersonalWhatsAppAlert({
        contactsMatched: [contacts[0]],
        senderPhone: '081211112222',
        today: '2026-12-15',
        evaluatedHearings: [],
        auditEval
    });
    assert.equal(personal.myDetentions.length, 1);
    assert.equal(personal.myMinutasi.length, 1);
    assert.ok(personal.text.includes('PENAHANAN KRITIS'));
    assert.ok(personal.text.includes('MINUTASI TENGGAT'));
});

test('evaluateComprehensiveAudit tracks multi-level Inzage (Banding, Kasasi, PK) & inzageMonitoring stages', () => {
    const rawAudit = {
        groups: {
            appeals_banding: [
                {
                    // Already notified 5 calendar days ago -> inside 14-day inzage reading period (monitoring)
                    perkara_id: 501,
                    nomor_perkara: '10/Pdt.G/2026/PN Ntn',
                    permohonan_banding: '2026-12-01',
                    pemberitahuan_inzage_pembanding: '2026-12-10',
                    pengiriman_berkas_banding: null,
                    detil_missing_inzage_count: 0,
                    panitera_nama: 'Ari Putra',
                    jurusita_nama: 'Hadry B'
                },
                {
                    // Notified 20 calendar days ago & not sent yet -> siap kirim (monitoring)
                    perkara_id: 502,
                    nomor_perkara: '11/Pdt.G/2026/PN Ntn',
                    permohonan_banding: '2026-11-15',
                    pemberitahuan_inzage: '2026-11-25',
                    pengiriman_berkas_banding: null,
                    detil_missing_inzage_count: 0,
                    panitera_nama: 'Ari Putra',
                    jurusita_nama: 'Hadry B'
                }
            ],
            appeals_kasasi: [
                {
                    // Real-world Kasasi with missing inzage notice within 7-workday window
                    perkara_id: 503,
                    nomor_perkara: '49/Pid.B/2026/PN Ntn',
                    permohonan_kasasi: '2026-12-10',
                    pemberitahuan_inzage_kasasi: null,
                    pengiriman_berkas_kasasi: null,
                    detil_inzage_date: null,
                    panitera_nama: 'Yulisman Erika',
                    jurusita_nama: 'Hadry B'
                },
                {
                    // Kasasi where header col null but detil_inzage_date IS filled -> should go to monitoring, not overdue!
                    perkara_id: 504,
                    nomor_perkara: '51/Pid.Sus/2026/PN Ntn',
                    permohonan_kasasi: '2026-12-01',
                    pemberitahuan_inzage_kasasi: null,
                    detil_inzage_date: '2026-12-12',
                    pengiriman_berkas_kasasi: null,
                    panitera_nama: 'Yulisman Erika',
                    jurusita_nama: 'Hadry B'
                }
            ],
            appeals_pk: [
                {
                    // PK overdue > 7 workdays
                    perkara_id: 505,
                    nomor_perkara: '1/Pid.Sus/2026/PN Ntn',
                    permohonan_pk: '2026-11-25',
                    pemberitahuan_inzage_pk: null,
                    pengiriman_berkas_pk: null,
                    panitera_nama: 'Ari Putra',
                    jurusita_nama: 'Hadry B'
                }
            ]
        }
    };

    const evaluated = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, {
        today: '2026-12-15',
        currentTime: '08:00'
    });

    assert.equal(evaluated.inzageReminders.length, 2);
    const kasasiReminder = evaluated.inzageReminders.find(r => r.nomor_perkara === '49/Pid.B/2026/PN Ntn');
    assert.ok(kasasiReminder);
    assert.equal(kasasiReminder.appealLevel, 'Kasasi');
    assert.ok(kasasiReminder.dueCountdownLabel.includes('hk') || kasasiReminder.dueCountdownLabel.includes('Tenggat'));

    const pkReminder = evaluated.inzageReminders.find(r => r.nomor_perkara === '1/Pid.Sus/2026/PN Ntn');
    assert.ok(pkReminder);
    assert.equal(pkReminder.appealLevel, 'PK');
    assert.equal(pkReminder.stage, 'inzage_overdue');
    assert.ok(pkReminder.dueCountdownLabel.includes('Lewat'));

    assert.equal(evaluated.inzageMonitoring.length, 3);
    const periodItem = evaluated.inzageMonitoring.find(m => m.nomor_perkara === '10/Pdt.G/2026/PN Ntn');
    assert.equal(periodItem.stage, 'inzage_period');
    assert.ok(periodItem.statusText.includes('Masa Inzage'));

    const doneItem = evaluated.inzageMonitoring.find(m => m.nomor_perkara === '11/Pdt.G/2026/PN Ntn');
    assert.equal(doneItem.stage, 'inzage_done');
    assert.ok(/Siap Kirim/i.test(doneItem.statusText));

    const detilFilledKasasi = evaluated.inzageMonitoring.find(m => m.nomor_perkara === '51/Pid.Sus/2026/PN Ntn');
    assert.ok(detilFilledKasasi);
    assert.equal(detilFilledKasasi.appealLevel, 'Kasasi');

    assert.equal(evaluated.summary.inzageMonitoringCount, 3);
    assert.equal(evaluated.summary.activeAppealsCount, 5);
});

test('evaluateComprehensiveAudit covers appeal steps, Kasasi H-4/SK TMS, dual-party Inzage, cancelled suppression, Verstek PBT, Perdata relaas=0, delegation Jurusita, 24h urgent, and stats inclusion', () => {
    const rawAudit = {
        today: '2026-12-17',
        current_time: '10:00',
        month_start: '2026-12-01',
        groups: {
            first_hearing_docs_month: [
                {
                    perkara_id: 901,
                    nomor_perkara: '28/Pdt.P/2026/PN Ntn',
                    alur_perkara_id: 2,
                    tanggal_sidang: '2026-12-21',
                    relaas_total: 0,
                    relaas_missing_doc: 0
                }
            ],
            post_decision: [
                {
                    perkara_id: 902,
                    nomor_perkara: '12/Pdt.G/2026/PN Ntn',
                    alur_perkara_id: 1,
                    tanggal_putusan: '2026-12-10',
                    putusan_verstek: 1,
                    minutasi_date: '2026-12-15',
                    pbt_date: null,
                    tanggal_bht: null
                }
            ],
            appeals_banding: [
                {
                    perkara_id: 903,
                    nomor_perkara: '14/Pdt.G/2026/PN Ntn',
                    alur_perkara_id: 1,
                    permohonan_banding: '2026-12-08',
                    penerimaan_memori_banding: '2026-12-10',
                    penyerahan_memori_banding: null,
                    pemberitahuan_inzage_pembanding: '2026-12-11',
                    pemberitahuan_inzage_terbanding: null,
                    detil_missing_inzage_count: 1,
                    panitera_pembuat_akta_banding: 'PP Banding'
                },
                {
                    perkara_id: 904,
                    nomor_perkara: '15/Pdt.G/2026/PN Ntn',
                    alur_perkara_id: 1,
                    permohonan_banding: '2026-12-01',
                    tanggal_cabut: '2026-12-05',
                    panitera_pembuat_akta_banding: 'PP Cabut'
                }
            ],
            appeals_kasasi: [
                {
                    perkara_id: 905,
                    nomor_perkara: '50/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    permohonan_kasasi: '2026-12-07', // H+10 -> H-4
                    penerimaan_memori_kasasi: null
                },
                {
                    perkara_id: 906,
                    nomor_perkara: '51/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    permohonan_kasasi: '2026-11-28', // >14 days without memori
                    penerimaan_memori_kasasi: null
                },
                {
                    perkara_id: 907,
                    nomor_perkara: '52/Pid.B/2026/PN Ntn',
                    alur_perkara_id: 111,
                    permohonan_kasasi: '2026-11-20',
                    tidak_memenuhi_syarat: 'Y'
                }
            ],
            delegations: [
                {
                    perkara_id: 908,
                    nomor_perkara: '99/Pdt.G/2026/PN Tpi',
                    pn_asal_text: 'PN Tanjungpinang',
                    tgl_surat: '2026-12-01',
                    tgl_relaas: '2026-12-10',
                    document: null,
                    relaas_doc: null,
                    tgl_pengiriman_relaas: null,
                    jurusita_nama: 'JS Delegasi'
                }
            ]
        },
        staff_by_perkara: {
            '901': { panitera: [], jurusita: [{ jurusita_nama: 'JS Relaas' }] },
            '902': { panitera: [{ panitera_nama: 'PP Verstek' }], jurusita: [{ jurusita_nama: 'JS Verstek' }] },
            '905': { panitera: [{ panitera_nama: 'PP Kasasi' }], jurusita: [] },
            '906': { panitera: [{ panitera_nama: 'PP Kasasi TMS' }], jurusita: [] }
        }
    };

    const evaluated = evaluateComprehensiveAudit(rawAudit, DEFAULT_AUDIT_RULES, {
        today: '2026-12-17',
        currentTime: '10:00'
    });

    // 1. Perdata current-month relaas = 0 flagged
    const perdataCase = evaluated.byCase.find(c => c.nomor_perkara === '28/Pdt.P/2026/PN Ntn');
    assert.ok(perdataCase);
    assert.ok(perdataCase.findings.some(f => f.ruleId === 'relaas_sidang_pertama' && f.detail.includes('belum memiliki entri')));

    // 2. Verstek waiting PBT
    const verstekBht = evaluated.bhtReminders.find(b => b.nomor_perkara === '12/Pdt.G/2026/PN Ntn');
    assert.ok(verstekBht);
    assert.equal(verstekBht.stage, 'bht_waiting_pbt');

    // 3. Cancelled / TMS suppression
    assert.equal(evaluated.appealReminders.some(r => r.nomor_perkara === '15/Pdt.G/2026/PN Ntn'), false);
    assert.equal(evaluated.appealReminders.some(r => r.nomor_perkara === '52/Pid.B/2026/PN Ntn'), false);
    assert.equal(evaluated.inzageReminders.some(r => r.nomor_perkara === '15/Pdt.G/2026/PN Ntn'), false);

    // 4. Banding partial Inzage side + Memori steps
    const bandingInz = evaluated.inzageReminders.find(r => r.nomor_perkara === '14/Pdt.G/2026/PN Ntn');
    assert.ok(bandingInz);
    assert.equal(bandingInz.slaKind, 'Wajib EIS 7 HK');
    assert.ok(/Terbanding/i.test(bandingInz.tasks[0]));
    assert.ok(evaluated.items.some(it => it.nomor_perkara === '14/Pdt.G/2026/PN Ntn' && /Terbanding/i.test(it.detail)));
    const bandingMem = evaluated.appealReminders.find(r => r.nomor_perkara === '14/Pdt.G/2026/PN Ntn' && r.kind === 'banding_memori');
    assert.ok(bandingMem);
    assert.equal(Array.isArray(bandingMem.steps), true);
    assert.equal(bandingMem.steps.length, 4);

    // 5. Kasasi H-4 vs >14d SK TMS + Kontrol Pra-Kirim Inzage
    const kasH4 = evaluated.appealReminders.find(r => r.nomor_perkara === '50/Pid.B/2026/PN Ntn' && r.kind === 'kasasi_memori');
    assert.ok(kasH4);
    assert.equal(kasH4.dueLabel, 'H-4 Memori');
    const kasInz = evaluated.inzageReminders.find(r => r.nomor_perkara === '50/Pid.B/2026/PN Ntn');
    assert.ok(kasInz);
    assert.equal(kasInz.slaKind, 'Kontrol Pra-Kirim');
    const kasTms = evaluated.appealReminders.find(r => r.nomor_perkara === '51/Pid.B/2026/PN Ntn' && r.typeLabel === 'Cek Memori / SK TMS');
    assert.ok(kasTms);

    // 6. Delegation Jurusita attribution + missing document
    const delRem = evaluated.appealReminders.find(r => r.nomor_perkara === '99/Pdt.G/2026/PN Tpi' && r.kind === 'delegasi');
    assert.ok(delRem);
    assert.equal(delRem.typeLabel, 'E-Doc Delegasi');
    assert.equal(delRem.pnAsal, 'PN Tanjungpinang');
    assert.ok(delRem.staff.jurusita.some(j => j.jurusita_nama === 'JS Delegasi'));

    // 7. Staff compliance stats include appeal & delegation staff
    const stats = computeStaffComplianceStats(rawAudit, evaluated);
    assert.equal(Array.isArray(stats), true);
    assert.ok(stats.some(p => p.name === 'PP Banding' && p.activeFindings >= 1));
    assert.ok(stats.some(p => p.name === 'JS Delegasi' && p.activeFindings >= 1));
});
