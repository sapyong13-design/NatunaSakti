const test = require('node:test');
const assert = require('node:assert/strict');
const {
    MAX_ROWS_PER_PAGE,
    MAX_PAGES,
    MAX_ROWS_PER_SECTION,
    buildImageAlertCaption,
    buildSiCepuCardHtml,
    paginateCardPayload
} = require('./sicepuCardRenderer');

test('buildImageAlertCaption uses PP-focused wording without Bapak/Ibu, includes @mentions, untagged PP, and afternoon follow-up', () => {
    const caption = buildImageAlertCaption({
        headerTitle: '🚨 *SI CEPU · PENGAWASAN HARIAN*',
        targetDate: '2026-12-15',
        slotLabel: 'Evaluasi Pulang',
        findingCount: 7,
        caseCount: 3,
        mentions: ['6281211112222@s.whatsapp.net', '628133334444@s.whatsapp.net', '6281211112222@s.whatsapp.net'],
        untaggedNames: ['PP: Ari Putra Utama, A.Md.', 'Jurusita: Hadry.B'],
        dashboardUrl: 'http://192.168.1.2:3000/si-cepu',
        totalPages: 2
    });

    assert.equal(caption.includes('Bapak/Ibu'), false);
    assert.ok(caption.includes('Mohon perhatian kepada PP masing-masing perkara'));
    assert.ok(caption.includes('3 perkara'));
    assert.ok(caption.includes('7 poin temuan'));
    assert.ok(caption.includes('PP: @6281211112222 @628133334444'));
    assert.ok(caption.includes('PP (WA belum diisi): Ari Putra Utama, A.Md.'));
    assert.equal(caption.includes('Hadry.B'), false);
    assert.ok(caption.includes('dibagi menjadi 2 gambar'));
    assert.equal(caption.match(/@6281211112222/g).length, 1);
    assert.ok(caption.includes('🔗 Detail: http://192.168.1.2:3000/si-cepu'));

    const followUpCaption = buildImageAlertCaption({
        headerTitle: '🕒 *SI CEPU · CEK SORE*',
        targetDate: '2026-12-15',
        slotLabel: 'Pengingat Ulang Sore',
        findingCount: 4,
        caseCount: 2,
        isFollowUp: true
    });
    assert.equal(followUpCaption.includes('Bapak/Ibu'), false);
    assert.ok(followUpCaption.includes('Pengingat Ulang Sore:'));
    assert.ok(followUpCaption.includes('PP masing-masing perkara'));

    const cleanCaption = buildImageAlertCaption({
        headerTitle: '*SI CEPU*',
        targetDate: '2026-12-15',
        slotLabel: 'Evaluasi Pulang',
        findingCount: 0,
        caseCount: 0
    });
    assert.ok(cleanCaption.includes('0 temuan'));
    assert.equal(cleanCaption.includes('PP:'), false);

    const personalCaption = buildImageAlertCaption({
        headerTitle: '📌 *SI CEPU · CEK PERSONAL*',
        targetDate: '2026-12-15',
        slotLabel: 'Tanggungan Petugas',
        findingCount: 2,
        caseCount: 1,
        mentions: ['6281211112222@s.whatsapp.net'],
        isPersonal: true,
        staffName: 'Budi Santoso, S.H.'
    });
    assert.equal(personalCaption.includes('Bapak/Ibu'), false);
    assert.ok(personalCaption.includes('Halo Budi Santoso, S.H.'));
    assert.ok(personalCaption.includes('tanggungan Anda sesuai gambar terlampir'));
});

test('paginateCardPayload splits 15 rows cleanly across pages and render overflow beyond MAX_PAGES', () => {
    const rows15 = Array.from({ length: 15 }, (_, idx) => ({
        nomor_perkara: `${idx + 1}/Pid.B/2026/PN Ntn`,
        highestSeverity: 'critical',
        totalFindings: 1,
        findings: [{ ruleLabel: 'BAS', severity: 'error', detail: 'Belum ada' }],
        staff: { panitera: ['Ari'], jurusita: [] }
    }));

    const pages = paginateCardPayload({
        title: 'SI CEPU · AUDIT',
        subtitle: 'Sel, 15 Des 2026',
        findingCount: 15,
        caseCount: 15,
        sections: [{ kind: 'audit', title: 'Audit', rows: rows15 }]
    });

    assert.equal(MAX_ROWS_PER_PAGE, 7);
    assert.equal(pages.length, 3);
    assert.equal(pages[0].pageNumber, 1);
    assert.equal(pages[0].totalPages, 3);
    assert.equal(pages[0].sections[0].rows.length, 7);
    assert.equal(pages[1].sections[0].rows.length, 7);
    assert.equal(pages[2].sections[0].rows.length, 1);
    assert.equal(pages[2].sections[0].totalCount, 15);
    assert.equal(pages[2].sections[0].overflowCount, 0);

    // Overflow beyond MAX_ROWS_PER_PAGE * MAX_PAGES (35) adds overflowCount
    const rows40 = Array.from({ length: MAX_ROWS_PER_PAGE * MAX_PAGES + 5 }, (_, idx) => ({
        nomor_perkara: `${idx + 1}/Pid.Sus/2026/PN Ntn`,
        highestSeverity: 'critical',
        totalFindings: 1,
        findings: [{ ruleLabel: 'BAS', severity: 'error', detail: 'Belum ada' }],
        staff: { panitera: [], jurusita: [] }
    }));
    const capped = paginateCardPayload({
        title: 'SI CEPU',
        findingCount: 40,
        caseCount: 40,
        sections: [{ kind: 'audit', title: 'Audit', rows: rows40 }]
    });
    assert.equal(capped.length, MAX_PAGES);
    assert.equal(capped[capped.length - 1].sections[0].overflowCount, 5);
});

test('buildSiCepuCardHtml renders escaped hearings, audit, BHT, Inzage, follow-up/page badges, and overflow notice', () => {
    const html = buildSiCepuCardHtml({
        title: 'SI CEPU · PENGAWASAN',
        subtitle: 'Sel, 15 Des 2026 · Pengingat Sore',
        findingCount: 3,
        caseCount: 2,
        checkedAt: '15:00 WIB',
        pageNumber: 1,
        totalPages: 3,
        isFollowUp: true,
        dashboardUrl: 'http://192.168.1.2:3000/si-cepu',
        sections: [
            {
                kind: 'hearings',
                title: 'Sidang Hari Ini',
                rows: [
                    {
                        nomor_perkara: '62/Pid.Sus/2026/PN Ntn',
                        urutan: 1,
                        jam: '09:00',
                        ruangan: 'Cakra',
                        agenda: 'Pemeriksaan <Script>alert(1)</Script>',
                        severity: 'error',
                        findings: [{ ruleLabel: 'E-Doc BAS', severity: 'error', detail: 'BAS belum diunggah' }],
                        staff: { panitera: ['Ari Putra, A.Md.'], jurusita: ['Hadry B'] }
                    }
                ]
            },
            {
                kind: 'bht',
                title: 'BHT & Unggah',
                rows: [
                    {
                        nomor_perkara: '27/Pdt.P/2026/PN Ntn',
                        putusDate: '2026-12-11',
                        stage: 'bht_due_today',
                        daysUntilBht: 0,
                        ruleLabel: 'Perdata BHT',
                        dueDate: '2026-12-15',
                        tasks: ['Isi tanggal BHT'],
                        staff: { panitera: ['Ari Putra, A.Md.'], jurusita: [] }
                    }
                ]
            },
            {
                kind: 'inzage',
                title: 'Inzage Banding',
                rows: [
                    {
                        nomor_perkara: '10/Pdt.G/2026/PN Ntn',
                        permohonanBanding: '2026-12-01',
                        workdaysElapsed: 8,
                        stage: 'inzage_overdue',
                        tasks: ['Input Pemberitahuan Inzage Banding'],
                        staff: { panitera: ['Ari Putra, A.Md.'], jurusita: [] }
                    }
                ]
            },
            {
                kind: 'audit',
                title: 'Audit EIS',
                overflowCount: 2,
                totalCount: MAX_ROWS_PER_SECTION + 2,
                rows: Array.from({ length: 2 }, (_, idx) => ({
                    nomor_perkara: `${idx + 1}/Pid.B/2026/PN Ntn`,
                    highestSeverity: 'critical',
                    totalFindings: 1,
                    findings: [{ ruleLabel: 'Putusan', severity: 'error', detail: 'E-Doc kosong', dueLabel: 'Segera', repeatCount: 1 }],
                    staff: { panitera: [], jurusita: [] }
                }))
            }
        ]
    });

    assert.ok(html.includes('id="sc-card-root"'));
    assert.ok(html.includes('HAL 1/3'));
    assert.ok(html.includes('PENGINGAT ULANG'));
    assert.ok(html.includes('62/Pid.Sus/2026/PN Ntn'));
    assert.ok(html.includes('&lt;Script&gt;alert(1)&lt;/Script&gt;'));
    assert.equal(html.includes('<Script>'), false);
    assert.ok(html.includes('BHT Hari Ini'));
    assert.ok(html.includes('Lewat Inzage (8/7hk)'));
    assert.ok(html.includes('+ 2 perkara lainnya tersedia di dashboard NatunaSakti'));
    assert.ok(html.includes('http://192.168.1.2:3000/si-cepu'));

    const allClearHtml = buildSiCepuCardHtml({
        title: 'SI CEPU',
        subtitle: 'Sel, 15 Des 2026',
        findingCount: 0,
        caseCount: 0,
        sections: []
    });
    assert.ok(allClearHtml.includes('ENTRI LENGKAP'));
    assert.ok(allClearHtml.includes('Entri SIPP Lengkap · 0 Temuan'));
});

test('buildSiCepuCardHtml & buildImageAlertCaption support schedule, detention, minutasi, appeals, weekly_recap, case_detail, URGENT < 6 JAM, progressNote & snooze', () => {
    const captionSched = buildImageAlertCaption({
        headerTitle: '🗓️ *SI CEPU · JADWAL SIDANG PAGI*',
        targetDate: '2026-12-15',
        slotLabel: 'Jadwal Pagi',
        scope: 'morning_schedule',
        caseCount: 4,
        mentions: ['6281211112222@s.whatsapp.net']
    });
    assert.ok(captionSched.includes('jadwal sidang hari ini (*4 perkara*)'));
    assert.equal(captionSched.includes('Bapak/Ibu'), false);

    const captionRecap = buildImageAlertCaption({
        headerTitle: '📈 *SI CEPU · REKAP MINGGUAN*',
        targetDate: '2026-12-18',
        scope: 'weekly_recap'
    });
    assert.ok(captionRecap.includes('Rekap Kepatuhan Mingguan'));

    const captionCase = buildImageAlertCaption({
        headerTitle: '🔍 *SI CEPU · CEK PERKARA*',
        targetDate: '2026-12-15',
        scope: 'case_detail',
        caseNumber: '62/Pid.Sus/2026/PN Ntn',
        findingCount: 0
    });
    assert.ok(captionCase.includes('62/Pid.Sus/2026/PN Ntn'));
    assert.ok(captionCase.includes('lengkap'));

    const html = buildSiCepuCardHtml({
        title: 'SI CEPU · CEK SORE',
        subtitle: 'Sel, 15 Des 2026',
        findingCount: 3,
        caseCount: 2,
        isFollowUp: true,
        progressNote: 'Progres sejak pagi: 4 dari 7 temuan sudah dilengkapi (tersisa 3).',
        snoozedItems: [{ nomor_perkara: '58/Pid.Sus/2026/PN Ntn', reason: 'Menunggu salinan JPU' }],
        sections: [
            {
                kind: 'schedule',
                title: 'Jadwal Sidang',
                rows: [{ nomor_perkara: '1/Pid.B/2026/PN Ntn', urutan: 1, jam: '09:00', sampaiJam: '10:30', ruangan: 'Cakra', agenda: 'Dakwaan', upcoming: true, findingCount: 0, staff: { panitera: ['PP A'], jurusita: [] } }]
            },
            {
                kind: 'detention',
                title: 'PRIORITAS: Penahanan Kritis',
                rows: [{ nomor_perkara: '62/Pid.Sus/2026/PN Ntn', maxSampai: '2026-12-18', dueLabel: 'Sisa 3 hari', severity: 'critical', detail: 'Tahanan hampir habis', staff: { panitera: ['PP A'], jurusita: [] } }]
            },
            {
                kind: 'hearings',
                title: 'Sidang Hari Ini',
                rows: [{ nomor_perkara: '62/Pid.Sus/2026/PN Ntn', urutan: 3, jam: '10:00', agenda: 'Tuntutan', severity: 'error', findings: [{ ruleLabel: 'Penundaan', severity: 'error', detail: 'Belum input tunda', urgent24h: true }], staff: { panitera: ['PP A'], jurusita: [] } }]
            },
            {
                kind: 'minutasi',
                title: 'Minutasi Tenggat',
                rows: [{ nomor_perkara: '61/Pid.B/2026/PN Ntn', tanggal_putusan: '2026-12-09', limitDays: 7, dueLabel: 'H-1 Minutasi', severity: 'critical', detail: 'Sisa 1 hari', staff: { panitera: ['PP A'], jurusita: [] } }]
            },
            {
                kind: 'appeals',
                title: 'Upaya Hukum & Delegasi',
                rows: [{ nomor_perkara: '15/Pdt.G/2026/PN Ntn', eventDate: '2026-12-01', typeLabel: 'Delegasi PN', dueLabel: 'Lewat 8/7hk', severity: 'critical', detail: 'Relaas delegasi', staff: { panitera: [], jurusita: ['JS B'] } }]
            },
            {
                kind: 'weekly_recap',
                title: 'Peringkat Mingguan',
                rows: [{ ranking: [{ name: 'PP A', role: 'panitera', complianceRate: 92, cleanCases: 11, totalCases: 12, activeFindings: 1 }], topRules: [{ label: 'BAS', count: 3 }] }]
            },
            {
                kind: 'case_detail',
                title: '62/Pid.Sus/2026/PN Ntn',
                rows: [{ nomor_perkara: '62/Pid.Sus/2026/PN Ntn', snoozedReason: 'Ditunda test', hearings: [{ tanggal_sidang: '2026-12-15', jam: '10:00', urutan: 3, agenda: 'Tuntutan' }], findings: [{ ruleLabel: 'BAS', severity: 'error', detail: 'BAS kosong', urgent24h: true }], completed: ['Dakwaan DOCX'], staff: { panitera: ['PP A'], jurusita: [] } }]
            }
        ]
    });

    assert.ok(html.includes('URGENT &lt; 6 JAM'));
    assert.ok(html.includes('Progres sejak pagi: 4 dari 7 temuan sudah dilengkapi'));
    assert.ok(html.includes('Ditunda hari ini (snooze): 58/Pid.Sus/2026/PN Ntn (Menunggu salinan JPU)'));
    assert.ok(html.includes('PRIORITAS: Penahanan Kritis'));
    assert.ok(html.includes('H-1 Minutasi'));
    assert.ok(html.includes('Delegasi PN'));
    assert.ok(html.includes('92%'));
    assert.ok(html.includes('Inspeksi Perkara'));
});

test('SVG + @resvg/resvg-wasm renderer renders valid PNG bytes without Puppeteer and renders inzage_monitoring', async () => {
    const {
        getRendererStatus,
        buildSiCepuCardSvg,
        renderSiCepuCardPng,
        renderSiCepuCardPages
    } = require('./sicepuCardRenderer');

    const status = getRendererStatus();
    assert.equal(status.ready, true);
    assert.equal(status.engine, 'resvg-wasm');
    assert.ok(status.fontsLoaded >= 4);

    const payload = {
        title: 'SI CEPU · INZAGE UPAYA HUKUM',
        subtitle: 'Sel, 15 Des 2026 · Pengingat Inzage',
        findingCount: 2,
        caseCount: 2,
        checkedAt: '08:00 WIB',
        sections: [
            {
                kind: 'inzage',
                title: 'Pengingat Inzage Upaya Hukum (Banding / Kasasi / PK)',
                rows: [
                    {
                        nomor_perkara: '49/Pid.B/2026/PN Ntn',
                        appealLevel: 'Kasasi',
                        permohonanDate: '2026-12-10',
                        dueCountdownLabel: 'Sisa 4 hari kerja',
                        stage: 'inzage_pending',
                        tasks: ['Beritahukan Inzage Kasasi kepada para pihak (batas 7 hk).'],
                        staff: { panitera: ['Ari Putra'], jurusita: ['Hadry B'] }
                    }
                ]
            },
            {
                kind: 'inzage_monitoring',
                title: 'Sedang Masa / Sudah Inzage',
                rows: [
                    {
                        nomor_perkara: '10/Pdt.G/2026/PN Ntn',
                        appealLevel: 'Banding',
                        statusText: 'Masa baca inzage (sisa 9 hari)'
                    }
                ]
            }
        ]
    };

    const svg = buildSiCepuCardSvg(payload);
    assert.ok(svg.includes('<svg'));
    assert.ok(svg.includes('Kasasi'));
    assert.ok(svg.includes('49/Pid.B/2026/PN Ntn'));
    assert.ok(svg.includes('SEDANG MASA / SUDAH INZAGE'));

    const rendered = await renderSiCepuCardPng(payload);
    assert.ok(Buffer.isBuffer(rendered.buffer));
    assert.ok(rendered.buffer.length > 5000);
    // Check PNG magic bytes: 89 50 4E 47
    assert.equal(rendered.buffer[0], 0x89);
    assert.equal(rendered.buffer[1], 0x50);
    assert.equal(rendered.buffer[2], 0x4e);
    assert.equal(rendered.buffer[3], 0x47);
    assert.ok(rendered.width >= 860);
    assert.ok(rendered.height > 200);

    const paged = await renderSiCepuCardPages(payload);
    assert.equal(paged.pages.length, 1);
    assert.equal(paged.pages[0].totalPages, 1);
});

test('compactHearingFindingsForCard and formatPersonCompact condense duplicate findings and normalize titles', () => {
    const { compactHearingFindingsForCard, formatPersonCompact } = require('./sicepuCardRenderer');
    assert.equal(formatPersonCompact('ARI PUTRA UTAMA, A.Md., A.B.'), 'Ari Putra Utama, A.Md., A.B.');
    assert.equal(formatPersonCompact('BUDI SANTOSO, S.H., M.H.'), 'Budi Santoso, S.H., M.H.');

    const compact = compactHearingFindingsForCard([
        { ruleLabel: 'Putusan', severity: 'error', detail: 'Agenda putusan/penetapan, tetapi putusan akhir belum diinput di SIPP.', urgent24h: true },
        { ruleLabel: 'Putusan', severity: 'warning', detail: 'E-Doc putusan akhir belum diunggah di SIPP.', urgent24h: false },
        { ruleLabel: 'E-Doc BAS', severity: 'error', detail: 'Dokumen Elektronik BAS belum diunggah di SIPP.' }
    ]);
    assert.equal(compact.length, 2);
    assert.equal(compact[0].ruleLabel, 'Putusan');
    assert.equal(compact[0].detail, 'Amar & E-Doc belum diunggah');
    assert.equal(compact[0].urgent24h, true);
    assert.equal(compact[1].detail, 'Belum diunggah di SIPP');
});

test('sicepuCardRenderer supports appeal steps, delegations section, urgent24h, inzage_done ppName, resolvedSinceMorning, and height-budget pagination', async () => {
    const {
        paginateCardPayload,
        buildSiCepuCardHtml,
        buildSiCepuCardSvg,
        renderSiCepuCardPng
    } = require('./sicepuCardRenderer');

    const tallAuditRows = Array.from({ length: 8 }, (_, idx) => ({
        nomor_perkara: `${idx + 1}/Pid.B/2026/PN Ntn`,
        highestSeverity: 'critical',
        totalFindings: 6,
        urgent24h: idx === 0,
        findings: Array.from({ length: 6 }, (__, fi) => ({
            ruleLabel: `Aturan ${fi + 1}`,
            severity: 'critical',
            detail: 'Belum dilengkapi di SIPP'
        })),
        staff: { panitera: ['PP Test'], jurusita: [] }
    }));

    const heightPaged = paginateCardPayload({
        sections: [{ kind: 'audit', title: 'Audit', rows: tallAuditRows }]
    });
    assert.ok(heightPaged.length >= 2);
    assert.ok(heightPaged[0].sections[0].rows.length < 7);

    const payload = {
        title: 'SI CEPU · SORE',
        subtitle: 'Kam, 17 Des 2026',
        findingCount: 2,
        caseCount: 2,
        resolvedSinceMorning: ['10/Pid.B/2026/PN Ntn', '11/Pid.B/2026/PN Ntn'],
        sections: [
            {
                kind: 'audit',
                title: 'Temuan EIS',
                rows: [tallAuditRows[0]]
            },
            {
                kind: 'appeals',
                title: 'Upaya Hukum & Kasasi / PK',
                rows: [
                    {
                        nomor_perkara: '14/Pdt.G/2026/PN Ntn',
                        eventDate: '2026-12-10',
                        typeLabel: 'Memori Banding',
                        dueLabel: 'Terlambat 3h',
                        severity: 'critical',
                        steps: [
                            { label: 'Akta', done: true },
                            { label: 'Memori', done: false },
                            { label: 'Inzage', done: false },
                            { label: 'Kirim', done: false }
                        ],
                        detail: 'Memori belum diserahkan',
                        staff: { panitera: ['PP Banding'], jurusita: [] }
                    }
                ]
            },
            {
                kind: 'delegations',
                title: 'Delegasi Masuk',
                rows: [
                    {
                        nomor_perkara: '99/Pdt.G/2026/PN Tpi',
                        eventDate: '2026-12-10',
                        pnAsal: 'PN Tanjungpinang',
                        typeLabel: 'Delegasi Masuk',
                        dueLabel: 'Belum Upload',
                        severity: 'warning',
                        detail: 'E-doc relaas delegasi belum diunggah.',
                        staff: { panitera: [], jurusita: ['JS Delegasi'] }
                    }
                ]
            },
            {
                kind: 'inzage_monitoring',
                title: 'Pemantauan Inzage',
                rows: [
                    {
                        nomor_perkara: '11/Pdt.G/2026/PN Ntn',
                        appealLevel: 'Banding',
                        stage: 'inzage_done',
                        ppName: 'PP Banding',
                        statusText: 'Sudah Inzage (Siap Kirim)'
                    }
                ]
            }
        ]
    };

    const html = buildSiCepuCardHtml(payload);
    assert.ok(html.includes('SIDANG &lt; 24J'));
    assert.ok(html.includes('Selesai sejak pagi (2): 10/Pid.B/2026/PN Ntn, 11/Pid.B/2026/PN Ntn'));
    assert.ok(html.includes('sc-step-chip is-done'));
    assert.ok(html.includes('Dari PN Tanjungpinang'));
    assert.ok(html.includes('sc-up-pill is-done'));
    assert.ok(html.includes('PP: PP Banding'));

    const svg = buildSiCepuCardSvg(payload);
    assert.ok(svg.includes('URGEN 24J'));
    assert.ok(svg.includes('Selesai sejak pagi (2)'));
    assert.ok(svg.includes('DELEGASI MASUK'));
    assert.ok(svg.includes('PP: PP Banding'));

    const png = await renderSiCepuCardPng(payload);
    assert.equal(png.buffer[0], 0x89);
});
