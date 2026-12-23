const test = require('node:test');
const assert = require('node:assert/strict');
const { HOLIDAYS_2027, isHoliday } = require('./holidays');
const {
    DEFAULT_RULES,
    normalizePhone,
    toWhatsAppJid,
    isWorkday,
    previousWorkday,
    evaluateHearing,
    evaluateHearingsSnapshot,
    formatWhatsAppAlert
} = require('./sicepuRules');

test('SKB 3 Menteri 2027 national holidays and cuti bersama are registered', () => {
    assert.equal(HOLIDAYS_2027.length, 26);
    assert.equal(isHoliday('2027-01-05'), true);
    assert.equal(isHoliday('2027-03-08'), true);
    assert.equal(isHoliday('2027-03-10'), true);
    assert.equal(isHoliday('2027-03-15'), true);
    assert.equal(isHoliday('2027-12-26'), true);
    assert.equal(isWorkday('2027-03-09', isHoliday), false);
    assert.equal(isWorkday('2027-03-16', isHoliday), true);
});

test('normalizePhone normalizes Indonesian numbers and rejects invalid ones', () => {
    assert.equal(normalizePhone('0812-3456-7890'), '6281234567890');
    assert.equal(normalizePhone('+62 812 3456 7890'), '6281234567890');
    assert.equal(normalizePhone('6281234567890'), '6281234567890');
    assert.equal(normalizePhone('81234567890'), '6281234567890');
    assert.equal(normalizePhone('12345'), null);
    assert.equal(normalizePhone('abc'), null);
    assert.equal(toWhatsAppJid('081234567890'), '6281234567890@s.whatsapp.net');
});

test('isWorkday and previousWorkday skip weekends and holidays', () => {
    const isHol = d => d === '2026-12-24' || d === '2026-12-25';
    assert.equal(isWorkday('2026-12-11', isHol), true); // Friday
    assert.equal(isWorkday('2026-12-12', isHol), false); // Saturday
    assert.equal(isWorkday('2026-12-25', isHol), false); // Holiday Friday
    assert.equal(previousWorkday('2026-12-14', isHol), '2026-12-11'); // Monday -> Friday
    assert.equal(previousWorkday('2026-12-28', isHol), '2026-12-23'); // Skips Dec 24-27
});

test('evaluateHearing detects missing adjournment, non-PDF BAS, missing witness, tuntutan, putusan, and relaas', () => {
    const base = {
        sidang_id: 100,
        perkara_id: 20,
        nomor_perkara: '45/Pid.B/2026/PN Ntn',
        jenis_perkara_nama: 'Tindak Pidana Anak',
        alur_perkara_id: 118,
        pihak_dipublikasikan: 'T',
        urutan: 1,
        tanggal_sidang: '2026-12-11',
        jam_sidang: '09:00:00',
        agenda: 'Saksi dan Tuntutan',
        edoc_bas: 'uploads/bas.docx',
        has_next_hearing: 0,
        witness_named_count: 0,
        witness_qa_complete_count: 0,
        tuntutan_tanggal: null,
        tuntutan_dok: null,
        putusan_tanggal: null,
        putusan_amar_dok: null,
        putusan_anonim_dok: null,
        putusan_anonim_text_present: 0,
        relaas_missing_doc: 1,
        has_court_calendar_plan: 1,
        court_calendar_doc: null
    };

    const evaluated = evaluateHearing(base, DEFAULT_RULES, {
        today: '2026-12-11',
        currentTime: '14:30',
        onlyAfterHearingTime: true
    });

    assert.equal(evaluated.upcoming, false);
    assert.equal(evaluated.status, 'findings');
    const rules = evaluated.findings.map(f => f.ruleId);
    assert.ok(rules.includes('adjournment'));
    assert.ok(rules.includes('bas'));
    assert.ok(rules.includes('witness'));
    assert.ok(rules.includes('charge'));
    assert.ok(rules.includes('first_hearing_docs'));
    assert.ok(evaluated.findings.some(f => f.message.includes('.docx')));
});

test('evaluateHearing marks upcoming today hearings as upcoming without active findings', () => {
    const hearing = {
        sidang_id: 101,
        perkara_id: 21,
        nomor_perkara: '10/Pdt.G/2026/PN Ntn',
        urutan: 2,
        tanggal_sidang: '2026-12-11',
        jam_sidang: '15:00:00',
        agenda: 'Pembacaan Putusan',
        edoc_bas: null,
        has_next_hearing: 0
    };

    const evaluated = evaluateHearing(hearing, DEFAULT_RULES, {
        today: '2026-12-11',
        currentTime: '14:30',
        onlyAfterHearingTime: true
    });

    assert.equal(evaluated.upcoming, true);
    assert.equal(evaluated.status, 'upcoming');
    assert.equal(evaluated.findings.length, 0);
    assert.ok(evaluated.pendingChecksCount > 0);
});

test('evaluateHearing passes clean hearing when PDF BAS, next hearing, and putusan are complete', () => {
    const hearing = {
        sidang_id: 102,
        perkara_id: 22,
        nomor_perkara: '12/Pdt.P/2026/PN Ntn',
        jenis_perkara_nama: 'Permohonan',
        alur_perkara_id: 2,
        pihak_dipublikasikan: 'Y',
        urutan: 2,
        tanggal_sidang: '2026-12-11',
        jam_sidang: '09:00:00',
        agenda: 'Pembacaan Penetapan',
        edoc_bas: 'bas_12_2026.PDF',
        has_next_hearing: 0,
        putusan_tanggal: '2026-12-11',
        putusan_amar_dok: 'putusan_12_2026.pdf',
        putusan_anonim_dok: null,
        putusan_anonim_text_present: 0
    };

    const evaluated = evaluateHearing(hearing, DEFAULT_RULES, {
        today: '2026-12-11',
        currentTime: '14:30'
    });

    assert.equal(evaluated.status, 'clean');
    assert.equal(evaluated.findings.length, 0);
});

test('evaluateHearing accepts .rtf, .doc, and .docx for putusan/penetapan e-doc while rejecting .txt and tracks completed', () => {
    const base = {
        sidang_id: 103,
        perkara_id: 23,
        nomor_perkara: '13/Pdt.P/2026/PN Ntn',
        jenis_perkara_nama: 'Permohonan',
        alur_perkara_id: 2,
        pihak_dipublikasikan: 'Y',
        urutan: 2,
        tanggal_sidang: '2026-12-11',
        jam_sidang: '09:00:00',
        agenda: 'Pembacaan Penetapan',
        edoc_bas: 'bas_13_2026.pdf',
        has_next_hearing: 0,
        putusan_tanggal: '2026-12-11'
    };

    const rtfEval = evaluateHearing({ ...base, putusan_amar_dok: 'penetapan_13.rtf' }, DEFAULT_RULES, {
        today: '2026-12-11',
        currentTime: '14:30'
    });
    assert.equal(rtfEval.status, 'clean');
    assert.ok(rtfEval.completed.some(c => c.ruleId === 'bas' && c.docExt === 'pdf'));
    assert.ok(rtfEval.completed.some(c => c.ruleId === 'decision' && c.docExt === 'rtf'));

    const docEval = evaluateHearing({ ...base, putusan_amar_dok: 'putusan_13.doc' }, DEFAULT_RULES, {
        today: '2026-12-11',
        currentTime: '14:30'
    });
    assert.equal(docEval.status, 'clean');
    assert.ok(docEval.completed.some(c => c.docExt === 'doc'));

    const docxEval = evaluateHearing({ ...base, putusan_amar_dok: 'putusan_13.docx' }, DEFAULT_RULES, {
        today: '2026-12-11',
        currentTime: '14:30'
    });
    assert.equal(docxEval.status, 'clean');

    const txtEval = evaluateHearing({ ...base, putusan_amar_dok: 'putusan_13.txt' }, DEFAULT_RULES, {
        today: '2026-12-11',
        currentTime: '14:30'
    });
    assert.equal(txtEval.status, 'findings');
    assert.ok(txtEval.findings.some(f => f.ruleId === 'decision' && f.message.includes('.txt')));
});

test('formatWhatsAppAlert tags matched PP and JS by NIP or normalized name and creates valid mentions', () => {
    const snapshot = evaluateHearingsSnapshot(
        [
            {
                sidang_id: 201,
                perkara_id: 30,
                nomor_perkara: '27/Pdt.G/2026/PN Ntn',
                urutan: 1,
                tanggal_sidang: '2026-12-11',
                jam_sidang: '09:00:00',
                agenda: 'Sidang Pertama',
                edoc_bas: null,
                has_next_hearing: 0,
                relaas_missing_doc: 1,
                staff: {
                    panitera: [{ panitera_nama: 'A.R YULISMAN ERIKA', panitera_nip: '198512022012121001' }],
                    jurusita: [{ jurusita_nama: 'Budi Santoso', jurusita_nip: null }],
                    hakim: [{ hakim_nama: 'Hakim Ketua', hakim_nip: '198001012005011001' }]
                }
            }
        ],
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );

    const contacts = [
        { role: 'panitera', sipp_name: 'A.R Yulisman Erika, S.H.', sipp_nip: '198512022012121001', phone: '081211112222', active: 1 },
        { role: 'jurusita', sipp_name: 'Budi Santoso, S.H.', sipp_nip: null, phone: '081333334444', active: 1 },
        { role: 'hakim', sipp_name: 'Hakim Ketua', sipp_nip: '198001012005011001', phone: '081999998888', active: 1 }
    ];

    const alert = formatWhatsAppAlert({
        targetDate: '2026-12-11',
        slotLabel: 'Pengingat Siang',
        evaluatedHearings: snapshot.hearings,
        contacts,
        tagRoles: ['panitera', 'jurusita']
    });

    assert.equal(alert.caseCount, 1);
    assert.ok(alert.findingCount >= 3);
    assert.deepEqual(alert.mentions, ['6281211112222@s.whatsapp.net', '6281333334444@s.whatsapp.net']);
    assert.ok(alert.text.includes('@6281211112222'));
    assert.ok(alert.text.includes('@6281333334444'));
    assert.ok(!alert.text.includes('@628199998888'));
});

test('evaluateHearing allows .docx for tuntutan_dok and formatWhatsAppAlert groups multiple cases under 1 staff header', () => {
    const hearings = [
        {
            sidang_id: 301,
            perkara_id: 40,
            nomor_perkara: '50/Pid.B/2026/PN Ntn',
            alur_perkara_id: 111,
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Tuntutan',
            edoc_bas: null,
            has_next_hearing: 0,
            tuntutan_tanggal: '2026-12-11',
            tuntutan_dok: 'tuntutan_50.docx',
            staff: { panitera: [{ panitera_nama: 'Rina PP', panitera_nip: '199001012015012001' }] }
        },
        {
            sidang_id: 302,
            perkara_id: 41,
            nomor_perkara: '51/Pid.B/2026/PN Ntn',
            alur_perkara_id: 111,
            urutan: 3,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '10:00:00',
            agenda: 'Pembelaan',
            edoc_bas: null,
            has_next_hearing: 0,
            staff: { panitera: [{ panitera_nama: 'Rina PP', panitera_nip: '199001012015012001' }] }
        }
    ];
    const snap = evaluateHearingsSnapshot(hearings, DEFAULT_RULES, { today: '2026-12-11', currentTime: '14:30' });
    // Charge finding should not trigger for .docx tuntutan
    assert.equal(snap.hearings[0].findings.some(f => f.ruleId === 'charge'), false);
    assert.ok(snap.hearings[0].completed.some(c => c.ruleId === 'charge' && c.docExt === 'docx'));

    const contacts = [{ role: 'panitera', sipp_name: 'Rina PP', sipp_nip: '199001012015012001', phone: '081255556666', active: 1 }];
    const staffGrouped = formatWhatsAppAlert({
        targetDate: '2026-12-11',
        slotLabel: 'Pengingat Siang',
        evaluatedHearings: snap.hearings,
        contacts,
        tagRoles: ['panitera'],
        groupBy: 'staff'
    });
    const tagMatches = staffGrouped.text.match(/@6281255556666/g) || [];
    assert.equal(tagMatches.length, 1);
    assert.ok(staffGrouped.text.includes('50/Pid.B/2026/PN Ntn'));
    assert.ok(staffGrouped.text.includes('51/Pid.B/2026/PN Ntn'));
});

test('evaluateHearing distinguishes Putusan Sela, adjourned Putusan, active mediation, and postponed witness', () => {
    const putusanSela = evaluateHearing(
        {
            sidang_id: 401,
            perkara_id: 50,
            nomor_perkara: '10/Pdt.G/2026/PN Ntn',
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Putusan Sela',
            edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_bas_1797066000.pdf',
            has_next_hearing: 0
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(putusanSela.findings.some(f => f.ruleId === 'adjournment'), true);
    assert.equal(putusanSela.findings.some(f => f.ruleId === 'decision'), false);

    const adjournedDecision = evaluateHearing(
        {
            sidang_id: 402,
            perkara_id: 51,
            nomor_perkara: '11/Pdt.G/2026/PN Ntn',
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Putusan',
            ditunda: 'Y',
            edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_bas_1797066000.pdf',
            has_next_hearing: 1,
            next_hearing_date: '2026-12-18'
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(adjournedDecision.findings.length, 0);

    const mediating = evaluateHearing(
        {
            sidang_id: 403,
            perkara_id: 52,
            nomor_perkara: '18/Pdt.G/2026/PN Ntn',
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Mediasi',
            edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_bas_1797066000.pdf',
            has_next_hearing: 0,
            has_active_mediation: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(mediating.status, 'clean');
    assert.ok(mediating.completed.some(c => c.label === 'Sedang Mediasi'));

    const postponedWitness = evaluateHearing(
        {
            sidang_id: 404,
            perkara_id: 53,
            nomor_perkara: '61/Pid.B/2026/PN Ntn',
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            ditunda: 'Y',
            alasan_ditunda: 'PU Belum dapat menghadirkan Saksi Korban',
            edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_bas_1797066000.pdf',
            has_next_hearing: 1,
            next_hearing_date: '2026-12-14',
            witness_named_count: 0
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(postponedWitness.findings.some(f => f.ruleId === 'witness'), false);
    assert.ok(postponedWitness.completed.some(c => c.label === 'Agenda Saksi Ditunda'));
});

test('evaluateHearing detects early BAS upload, 7-column witness incompleteness, and opt-in witness_qa', () => {
    // 1765335600 = 2025-12-10 WIB (< 2026-12-11)
    const evaluated = evaluateHearing(
        {
            sidang_id: 405,
            perkara_id: 54,
            nomor_perkara: '56/Pid.Sus/2026/PN Ntn',
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_56_bas_1765335600.pdf',
            has_next_hearing: 1,
            witness_named_count: 3,
            witness_incomplete_count: 2,
            witness_qa_complete_count: 0
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(evaluated.findings.some(f => f.ruleId === 'bas' && f.message.includes('sebelum tanggal sidang')), true);
    assert.equal(evaluated.findings.some(f => f.ruleId === 'witness' && f.message.includes('2 data saksi')), true);
    assert.equal(evaluated.findings.some(f => f.ruleId === 'witness_qa'), false);

    const withQaEnabled = evaluateHearing(
        {
            sidang_id: 406,
            perkara_id: 55,
            nomor_perkara: '57/Pid.Sus/2026/PN Ntn',
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_57_bas_1797066000.pdf',
            has_next_hearing: 1,
            witness_named_count: 3,
            witness_incomplete_count: 0,
            witness_qa_complete_count: 0
        },
        { ...DEFAULT_RULES, witness_qa: true },
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(withQaEnabled.findings.some(f => f.ruleId === 'witness_qa'), true);
});

test('evaluateHearing uses typo-tolerant agenda classifier and exposes detected stage & expected EIS requirements', () => {
    const nonFinal = evaluateHearing(
        {
            sidang_id: 407,
            perkara_id: 56,
            nomor_perkara: '40/Pid.B/2026/PN Ntn',
            alur_perkara_id: 111,
            urutan: 5,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Penetapan Kembali Hari Sidang (T U N T U T A N)',
            edoc_bas: 'resources/file/doc/2026/12/PN_Ntn_40_bas_1797066000.pdf',
            has_next_hearing: 0,
            tuntutan_tanggal: null,
            tuntutan_dok: null
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );

    assert.equal(nonFinal.findings.some(f => f.ruleId === 'adjournment'), true);
    assert.equal(nonFinal.findings.some(f => f.ruleId === 'charge'), true);
    assert.equal(nonFinal.findings.some(f => f.ruleId === 'decision'), false);
    assert.ok(nonFinal.agendaAnalysis.stageLabels.includes('Tuntutan'));
    assert.ok(nonFinal.agendaAnalysis.expectedRequirements.some(r => r.id === 'charge'));
});

test('formatWhatsAppAlert supports compact 1-line mode, escalating headers, and dashboardUrl footer', () => {
    const snap = evaluateHearingsSnapshot(
        [
            {
                sidang_id: 501,
                perkara_id: 60,
                nomor_perkara: '53/Pid.Sus/2026/PN Ntn',
                urutan: 2,
                tanggal_sidang: '2026-12-11',
                jam_sidang: '10:00:00',
                agenda: 'Pemeriksaan Saksi',
                edoc_bas: null,
                has_next_hearing: 0,
                witness_named_count: 0,
                staff: { panitera: [{ panitera_nama: 'Dewi PP', panitera_nip: null }] }
            }
        ],
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '16:10' }
    );

    const compact = formatWhatsAppAlert({
        targetDate: '2026-12-11',
        slotLabel: 'Evaluasi Pulang',
        scope: 'today',
        slotTime: '16:00',
        evaluatedHearings: snap.hearings,
        contacts: [],
        format: 'compact',
        dashboardUrl: 'http://192.168.1.2:3000/si-cepu'
    });
    assert.ok(compact.text.includes('SI CEPU · FINAL SORE'));
    assert.ok(compact.text.includes('→ Belum: Tunda · BAS PDF · Data Saksi'));
    assert.ok(compact.text.includes('🔗 Detail: http://192.168.1.2:3000/si-cepu'));

    const h1Escalate = formatWhatsAppAlert({
        targetDate: '2026-12-10',
        slotLabel: 'Eskalasi H+1 Pagi',
        scope: 'prev_workday',
        slotTime: '08:30',
        evaluatedHearings: snap.hearings,
        contacts: [],
        format: 'detailed'
    });
    assert.ok(h1Escalate.text.includes('SI CEPU · ESKALASI H+1'));
    assert.ok(h1Escalate.text.includes('Penundaan / jadwal sidang berikutnya belum diinput'));
    assert.ok(compact.text.length < h1Escalate.text.length);
});

test('evaluateHearing enforces open/closed hearing visibility and mandatory open final verdict', () => {
    // 1. Confidential case (Perlindungan Anak) during examination MUST be closed ('T'), NOT open ('Y')
    const childExamOpen = evaluateHearing(
        {
            sidang_id: 601,
            perkara_id: 70,
            nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Perlindungan Anak',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 3,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'Y',
            edoc_bas: 'bas_62.pdf',
            has_next_hearing: 1,
            witness_named_count: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(
        childExamOpen.findings.some(f => f.ruleId === 'hearing_visibility' && /Wajib Tertutup|TERTUTUP/i.test(f.message)),
        true
    );

    const childExamClosed = evaluateHearing(
        {
            sidang_id: 602,
            perkara_id: 70,
            nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Perlindungan Anak',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 3,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'T',
            edoc_bas: 'bas_62.pdf',
            has_next_hearing: 1,
            witness_named_count: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(childExamClosed.findings.some(f => f.ruleId === 'hearing_visibility'), false);
    assert.ok(childExamClosed.completed.some(c => c.ruleId === 'hearing_visibility' && c.label.includes('Tertutup')));

    // 2. Final verdict / last hearing MUST ALWAYS be Terbuka ('Y'), EVEN on confidential Perlindungan Anak case
    const childVerdictClosed = evaluateHearing(
        {
            sidang_id: 603,
            perkara_id: 71,
            nomor_perkara: '5/Pid.Sus-Anak/2026/PN Ntn',
            jenis_perkara_nama: 'Perlindungan Anak',
            alur_perkara_id: 118,
            pihak_dipublikasikan: 'T',
            urutan: 6,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Putusan',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'T',
            edoc_bas: 'bas_5.pdf',
            has_next_hearing: 0,
            putusan_tanggal: '2026-12-11',
            putusan_amar_dok: 'putusan_5.docx',
            putusan_anonim_dok: 'anonim_5.docx'
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(
        childVerdictClosed.findings.some(f => f.ruleId === 'hearing_visibility' && /WAJIB diucapkan dalam sidang Terbuka/i.test(f.message)),
        true
    );

    const childVerdictOpen = evaluateHearing(
        {
            sidang_id: 604,
            perkara_id: 71,
            nomor_perkara: '5/Pid.Sus-Anak/2026/PN Ntn',
            jenis_perkara_nama: 'Perlindungan Anak',
            alur_perkara_id: 118,
            pihak_dipublikasikan: 'T',
            urutan: 6,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Putusan',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'Y',
            edoc_bas: 'bas_5.pdf',
            has_next_hearing: 0,
            putusan_tanggal: '2026-12-11',
            putusan_amar_dok: 'putusan_5.docx',
            putusan_anonim_dok: 'anonim_5.docx'
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(childVerdictOpen.status, 'clean');
    assert.ok(childVerdictOpen.completed.some(c => c.label === 'Sidang Putusan Terbuka'));

    // 3. Public case marked Closed ('T'), inverted column sidang_tertutup, and missing value warning
    const publicClosed = evaluateHearing(
        {
            sidang_id: 605,
            perkara_id: 72,
            nomor_perkara: '60/Pid.B/2026/PN Ntn',
            jenis_perkara_nama: 'Pencurian',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'Y',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembuktian',
            sidang_terbuka_col: 'sidang_tertutup',
            sidang_terbuka_raw: 'Y',
            edoc_bas: 'bas_60.pdf',
            has_next_hearing: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(publicClosed.findings.some(f => f.ruleId === 'hearing_visibility'), true);

    const blankVisibility = evaluateHearing(
        {
            sidang_id: 606,
            perkara_id: 73,
            nomor_perkara: '60/Pid.B/2026/PN Ntn',
            jenis_perkara_nama: 'Pencurian',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'Y',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembuktian',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: null,
            edoc_bas: 'bas_60.pdf',
            has_next_hearing: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    const visWarn = blankVisibility.findings.find(f => f.ruleId === 'hearing_visibility');
    assert.ok(visWarn);
    assert.equal(visWarn.severity, 'warning');
});

test('evaluateHearing checks 2-way pihak_dipublikasikan and detects duplicate file or leaked names in anonimisasi', () => {
    // 1. Wajib anonim (Perlindungan Anak) but flag is null/Y
    const wrongFlagNull = evaluateHearing(
        {
            sidang_id: 701,
            perkara_id: 80,
            nomor_perkara: '56/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Perlindungan Anak',
            alur_perkara_id: 111,
            pihak_dipublikasikan: null,
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembuktian',
            edoc_bas: 'bas_56.pdf',
            has_next_hearing: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(
        wrongFlagNull.findings.some(
            f => f.ruleId === 'anonymization'
                && f.message.includes('seharusnya "T"')
                && f.message.includes('Edit Data Umum')
        ),
        true
    );

    // 2. Permohonan Pengangkatan Anak (Pdt.P) should NOT force T when flag is Y; public Narkotika marked T triggers warning
    const pengangkatanAnak = evaluateHearing(
        {
            sidang_id: 702,
            perkara_id: 81,
            nomor_perkara: '5/Pdt.P/2026/PN Ntn',
            jenis_perkara_nama: 'Permohonan Pengangkatan Anak',
            alur_perkara_id: 2,
            pihak_dipublikasikan: 'Y',
            urutan: 1,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Sidang Pertama',
            edoc_bas: 'bas_5p.pdf',
            has_next_hearing: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(pengangkatanAnak.findings.some(f => f.ruleId === 'anonymization'), false);

    const accidentalHide = evaluateHearing(
        {
            sidang_id: 703,
            perkara_id: 82,
            nomor_perkara: '47/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Narkotika',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembuktian',
            edoc_bas: 'bas_47.pdf',
            has_next_hearing: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    const flagWarn = accidentalHide.findings.find(f => f.ruleId === 'anonymization');
    assert.ok(flagWarn);
    assert.equal(flagWarn.severity, 'warning');

    // 3. Duplicate verdict file & leaked real party name in amar_anonim
    const duplicateAnonFile = evaluateHearing(
        {
            sidang_id: 704,
            perkara_id: 83,
            nomor_perkara: '17/Pdt.G/2026/PN Ntn',
            jenis_perkara_nama: 'Perceraian',
            alur_perkara_id: 1,
            pihak_dipublikasikan: 'T',
            pihak1_text: 'Siti Aminah',
            pihak2_text: 'Rahmat Hidayat',
            urutan: 5,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Putusan',
            edoc_bas: 'bas_17.pdf',
            has_next_hearing: 0,
            putusan_tanggal: '2026-12-11',
            putusan_amar_dok: 'resources/file/putusan/putusan_17_2026.docx',
            putusan_anonim_dok: 'resources/file/anonim/putusan_17_2026.docx',
            putusan_amar_text: 'Menyatakan gugatan Penggugat Siti Aminah dikabulkan seluruhnya terhadap Tergugat Rahmat Hidayat.',
            putusan_anonim_text: 'Menyatakan gugatan Penggugat Siti Aminah dikabulkan seluruhnya terhadap Tergugat Rahmat Hidayat.',
            putusan_anonim_text_present: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(
        duplicateAnonFile.findings.some(f => f.ruleId === 'anonymization' && /sama dengan e-doc putusan asli/i.test(f.message)),
        true
    );
    assert.equal(
        duplicateAnonFile.findings.some(f => f.ruleId === 'anonymization' && /S\*\*\* A\*\*\*/.test(f.message)),
        true
    );

    // Properly masked text passes cleanly
    const cleanAnon = evaluateHearing(
        {
            sidang_id: 705,
            perkara_id: 83,
            nomor_perkara: '17/Pdt.G/2026/PN Ntn',
            jenis_perkara_nama: 'Perceraian',
            alur_perkara_id: 1,
            pihak_dipublikasikan: 'T',
            pihak1_text: 'Siti Aminah',
            pihak2_text: 'Rahmat Hidayat',
            urutan: 5,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Putusan',
            edoc_bas: 'bas_17.pdf',
            has_next_hearing: 0,
            putusan_tanggal: '2026-12-11',
            putusan_amar_dok: 'putusan_17_2026.docx',
            putusan_anonim_dok: 'anonim_17_2026.docx',
            putusan_amar_text: 'Menyatakan gugatan Penggugat Siti Aminah dikabulkan.',
            putusan_anonim_text: 'Menyatakan gugatan Penggugat dikabulkan untuk seluruhnya.',
            putusan_anonim_text_present: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(cleanAnon.status, 'clean');
});

test('evaluateHearing treats general KDRT examination visibility as flexible (Terbuka or Tertutup allowed) while keeping sexual-violence KDRT closed and final verdict open', () => {
    // 1. General KDRT examination marked Terbuka ('Y') -> NO visibility finding & NO anonymization finding (T flag still enforced)
    const kdrtGeneralOpen = evaluateHearing(
        {
            sidang_id: 801,
            perkara_id: 91,
            nomor_perkara: '58/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Kekerasan Dalam Rumah Tangga',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'Y',
            edoc_bas: 'bas_58.pdf',
            has_next_hearing: 1,
            witness_named_count: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(kdrtGeneralOpen.findings.some(f => f.ruleId === 'hearing_visibility'), false);
    assert.equal(kdrtGeneralOpen.findings.some(f => f.ruleId === 'anonymization'), false);
    assert.ok(kdrtGeneralOpen.completed.some(c => c.ruleId === 'hearing_visibility' && c.label === 'Sidang Terbuka (KDRT)'));

    // 2. General KDRT examination marked Tertutup ('T') -> also valid
    const kdrtGeneralClosed = evaluateHearing(
        {
            sidang_id: 802,
            perkara_id: 91,
            nomor_perkara: '58/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Kekerasan Dalam Rumah Tangga',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'T',
            edoc_bas: 'bas_58.pdf',
            has_next_hearing: 1,
            witness_named_count: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(kdrtGeneralClosed.findings.some(f => f.ruleId === 'hearing_visibility'), false);
    assert.ok(kdrtGeneralClosed.completed.some(c => c.ruleId === 'hearing_visibility' && c.label === 'Sidang Tertutup (KDRT)'));

    // 3. KDRT WITH sexual violence / child indicator marked Terbuka ('Y') -> still Wajib Tertutup
    const kdrtSexualOpen = evaluateHearing(
        {
            sidang_id: 803,
            perkara_id: 92,
            nomor_perkara: '59/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'KDRT / Kekerasan Seksual',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'Y',
            edoc_bas: 'bas_59.pdf',
            has_next_hearing: 1,
            witness_named_count: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(
        kdrtSexualOpen.findings.some(f => f.ruleId === 'hearing_visibility' && /WAJIB Tertutup/i.test(f.message)),
        true
    );

    // 4. General KDRT final verdict marked Tertutup ('T') -> still Wajib Terbuka
    const kdrtVerdictClosed = evaluateHearing(
        {
            sidang_id: 804,
            perkara_id: 93,
            nomor_perkara: '58/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Kekerasan Dalam Rumah Tangga',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 5,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pembacaan Putusan',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: 'T',
            edoc_bas: 'bas_58.pdf',
            has_next_hearing: 0,
            putusan_tanggal: '2026-12-11',
            putusan_amar_dok: 'putusan_58.docx',
            putusan_anonim_dok: 'anonim_58.docx'
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    assert.equal(
        kdrtVerdictClosed.findings.some(f => f.ruleId === 'hearing_visibility' && /WAJIB diucapkan dalam sidang Terbuka/i.test(f.message)),
        true
    );

    // 5. General KDRT examination with blank visibility -> warning
    const kdrtBlank = evaluateHearing(
        {
            sidang_id: 805,
            perkara_id: 94,
            nomor_perkara: '58/Pid.Sus/2026/PN Ntn',
            jenis_perkara_nama: 'Kekerasan Dalam Rumah Tangga',
            alur_perkara_id: 111,
            pihak_dipublikasikan: 'T',
            urutan: 2,
            tanggal_sidang: '2026-12-11',
            jam_sidang: '09:00:00',
            agenda: 'Pemeriksaan Saksi',
            sidang_terbuka_col: 'terbuka',
            sidang_terbuka_raw: null,
            edoc_bas: 'bas_58.pdf',
            has_next_hearing: 1,
            witness_named_count: 1
        },
        DEFAULT_RULES,
        { today: '2026-12-11', currentTime: '14:30' }
    );
    const blankVis = kdrtBlank.findings.find(f => f.ruleId === 'hearing_visibility');
    assert.ok(blankVis);
    assert.equal(blankVis.severity, 'warning');
});

test('isUpcomingHearing respects sampai_jam + hearingGraceMinutes, urgent24h sorts urgent first, and headers cover new scopes', () => {
    const { isUpcomingHearing, evaluateHearingsSnapshot, resolveEscalationHeader } = require('./sicepuRules');

    // Hearing 09:00-11:30 with 30m grace -> cutoff 12:00
    const row = {
        sidang_id: 901,
        perkara_id: 901,
        nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
        urutan: 2,
        tanggal_sidang: '2026-12-15',
        jam_sidang: '09:00:00',
        sampai_jam: '11:30:00',
        agenda: 'Tuntutan',
        edoc_bas: null,
        has_next_hearing: 0
    };
    assert.equal(
        isUpcomingHearing(row, { today: '2026-12-15', currentTime: '11:50', onlyAfterHearingTime: true, hearingGraceMinutes: 30 }),
        true
    );
    assert.equal(
        isUpcomingHearing(row, { today: '2026-12-15', currentTime: '12:05', onlyAfterHearingTime: true, hearingGraceMinutes: 30 }),
        false
    );

    // Invalid placeholder sampai_jam ('00:00:00') falls back to jam_sidang + grace
    const placeholderRow = { ...row, sampai_jam: '00:00:00' };
    assert.equal(
        isUpcomingHearing(placeholderRow, { today: '2026-12-15', currentTime: '09:35', onlyAfterHearingTime: true, hearingGraceMinutes: 30 }),
        false
    );

    // Afternoon urgent24h sorts cases with adjournment/bas/decision to top
    const witnessOnly = {
        sidang_id: 902,
        perkara_id: 902,
        nomor_perkara: '10/Pdt.G/2026/PN Ntn',
        urutan: 2,
        tanggal_sidang: '2026-12-15',
        jam_sidang: '08:00:00',
        agenda: 'Pemeriksaan Saksi',
        edoc_bas: 'bas_10.pdf',
        has_next_hearing: 1,
        witness_named_count: 0,
        sidang_terbuka_raw: 'Y'
    };
    const snap = evaluateHearingsSnapshot([witnessOnly, row], DEFAULT_RULES, {
        today: '2026-12-15',
        currentTime: '14:30',
        onlyAfterHearingTime: true,
        hearingGraceMinutes: 30
    });
    assert.equal(snap.hearings[0].nomor_perkara, '62/Pid.Sus/2026/PN Ntn');
    assert.equal(snap.hearings[0].hasUrgent24h, true);
    assert.equal(snap.hearings[0].findings.some(f => f.urgent24h === true), true);
    assert.equal(snap.hearings[1].hasUrgent24h, false);

    assert.ok(resolveEscalationHeader({ scope: 'morning_schedule' }).includes('JADWAL SIDANG PAGI'));
    assert.ok(resolveEscalationHeader({ scope: 'weekly_recap' }).includes('REKAP MINGGUAN'));
    assert.ok(resolveEscalationHeader({ scope: 'inzage' }).includes('INZAGE UPAYA HUKUM'));
    assert.equal(resolveEscalationHeader({ scope: 'sidang_and_bht', slotTime: '08:00' }), '🌅 *SI CEPU · Pagi*');
    assert.equal(resolveEscalationHeader({ scope: 'sidang_and_bht', slotTime: '15:00' }), '⏰ *SI CEPU · Sore*');
    assert.equal(resolveEscalationHeader({ scope: 'sidang_and_bht', slotLabel: 'Pemberitahuan Pagi' }), '🌅 *SI CEPU · Pagi*');
});

test('addWorkdaysIso skips weekends and national holidays cleanly', () => {
    const { addWorkdaysIso } = require('./sicepuRules');
    // Friday 2026-12-11 + 7 workdays = Tuesday 2026-12-22 (skips Sat/Sun Dec 12-13 & Sat/Sun Dec 19-20)
    assert.equal(addWorkdaysIso('2026-12-11', 7, isHoliday), '2026-12-22');
    // Zero workdays returns start iso date
    assert.equal(addWorkdaysIso('2026-12-11', 0, isHoliday), '2026-12-11');
    // 2027 holiday skip: Friday 2027-03-05 + 1 workday skips Mon 2027-03-08 (Nyepi)? Actually verify next workday != 2027-03-08 if holiday
    const nextAfter = addWorkdaysIso('2027-03-05', 1, isHoliday);
    assert.equal(isWorkday(nextAfter, isHoliday), true);
    assert.notEqual(nextAfter, '2027-03-06');
    assert.notEqual(nextAfter, '2027-03-07');
});
