const test = require('node:test');
const assert = require('node:assert/strict');
const {
    MAX_ROWS_PER_PAGE,
    MAX_PAGES,
    MAX_ROWS_PER_SECTION,
    buildImageAlertCaption,
    buildSiCepuCardSvg,
    compactHearingFindingsForCard,
    paginateCardPayload,
    renderSiCepuCardPng,
    renderSiCepuCardPages,
    warmUpCardRenderer,
    clearCardRenderCache
} = require('./sicepuCardRenderer');

test('buildImageAlertCaption produces ultra-clean 2-3 line captions with inline timestamp, bare @mentions, untagged PP, and reply tip in PNG footer', () => {
    const caption = buildImageAlertCaption({
        headerTitle: '🌅 *SI CEPU · Pagi*',
        targetDate: '2026-12-15',
        slotLabel: 'Pagi',
        sippCheckedAt: '08:00 WIB',
        findingCount: 7,
        caseCount: 3,
        mentions: ['6281211112222@s.whatsapp.net', '628133334444@s.whatsapp.net', '6281211112222@s.whatsapp.net'],
        untaggedNames: ['PP: Ari Putra Utama, A.Md.', 'Jurusita: Hadry.B'],
        dashboardUrl: 'http://192.168.1.2:3000/si-cepu',
        totalPages: 2
    });

    assert.equal(caption.includes('Bapak/Ibu'), false);
    assert.ok(caption.includes('🌅 *SI CEPU · Pagi (08:00 WIB)*'));
    assert.ok(caption.includes('*3 perkara* (*7 poin*) belum update SIPP — rincian pada gambar.'));
    assert.ok(caption.includes('@6281211112222 @628133334444'));
    assert.equal(caption.includes('PP: @'), false);
    assert.equal(caption.includes('Belum ada WA:'), false);
    assert.equal(caption.includes('Hadry.B'), false);
    assert.equal(caption.includes('dibagi menjadi'), false);
    assert.equal(caption.includes('ok <nomor>'), false);
    assert.equal(caption.match(/@6281211112222/g).length, 1);
    assert.ok(caption.includes('🔗 http://192.168.1.2:3000/si-cepu'));

    const optInUntagged = buildImageAlertCaption({
        headerTitle: '🌅 *SI CEPU · Pagi*',
        findingCount: 2,
        caseCount: 1,
        untaggedNames: ['PP: ARI PUTRA UTAMA, A.Md., A.B.'],
        includeUntaggedInCaption: true
    });
    assert.ok(optInUntagged.includes('Belum ada WA: Ari Putra Utama, A.Md., A.B.'));

    const specificMissing = buildImageAlertCaption({
        headerTitle: '🔍 *SI CEPU · VERIFIKASI LANGSUNG*',
        scope: 'case_detail',
        caseNumber: '62/Pid.Sus/2026/PN Ntn',
        findingCount: 1,
        missingLabels: ['E-Doc BAS']
    });
    assert.ok(specificMissing.includes('tinggal 1 lagi: *E-Doc BAS* belum masuk SIPP.'));

    const followUpCaption = buildImageAlertCaption({
        headerTitle: '⏰ *SI CEPU · Sore*',
        targetDate: '2026-12-15',
        slotLabel: 'Pengingat Sore',
        sippCheckedAt: '15:00 WIB',
        progressNote: 'Progres sejak pagi: 3 dari 7 temuan sudah dilengkapi (tersisa 4).',
        findingCount: 4,
        caseCount: 2,
        isFollowUp: true
    });
    assert.ok(followUpCaption.includes('⏰ *SI CEPU · Sore (15:00 WIB)*'));
    assert.ok(followUpCaption.includes('Masih tersisa *2 perkara* (*4 poin*) belum update SIPP (3 selesai sejak pagi).'));

    const cleanCaption = buildImageAlertCaption({
        headerTitle: '*SI CEPU*',
        targetDate: '2026-12-15',
        slotLabel: 'Evaluasi Pulang',
        findingCount: 0,
        caseCount: 0
    });
    assert.ok(cleanCaption.includes('Semua entri SIPP hari ini lengkap (0 temuan).'));
    assert.equal(cleanCaption.includes('@'), false);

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
    assert.ok(personalCaption.includes('Halo Budi Santoso, S.H., *1 perkara* (*2 poin*) tanggungan Anda pada gambar.'));
});

test('paginateCardPayload splits 15 rows cleanly across pages and renders overflow beyond MAX_PAGES', () => {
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
    assert.equal(pages.length, 2);
    assert.equal(pages[0].compactMode, true);
    assert.equal(pages[0].pageNumber, 1);
    assert.equal(pages[0].totalPages, 2);
    assert.equal(pages[0].sections[0].rows.length, 10);
    assert.equal(pages[1].sections[0].rows.length, 5);
    assert.equal(pages[1].sections[0].totalCount, 15);
    assert.equal(pages[1].sections[0].overflowCount, 0);

    const rows40 = Array.from({ length: MAX_ROWS_PER_PAGE * MAX_PAGES + 5 }, (_, idx) => ({
        nomor_perkara: `${idx + 1}/Pid.Sus/2026/PN Ntn`,
        highestSeverity: 'critical',
        totalFindings: 1,
        findings: [{ ruleLabel: 'BAS', severity: 'error', detail: 'Belum ada' }],
        staff: { panitera: [], jurusita: [] }
    }));
    const capped = paginateCardPayload(
        {
            title: 'SI CEPU',
            findingCount: 40,
            caseCount: 40,
            sections: [{ kind: 'audit', title: 'Audit', rows: rows40 }]
        },
        { maxRowsPerPage: MAX_ROWS_PER_PAGE }
    );
    assert.equal(capped.length, MAX_PAGES);
    assert.equal(capped[capped.length - 1].sections[0].overflowCount, 5);
});

test('buildSiCepuCardSvg renders portrait-friendly 760px evidence cards with PP grouping, factual chips, SIPP timestamp, stale banner, and XSS escaping', () => {
    const svg = buildSiCepuCardSvg({
        title: 'SI CEPU · PENGAWASAN',
        subtitle: 'Sel, 15 Des 2026 · Pengingat Sore',
        sippCheckedAt: '15:00 WIB',
        staleBanner: 'BELUM ADA UPDATE SEJAK PENGINGAT PAGI',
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
                        evidenceChips: [
                            { label: 'BAS', ok: false },
                            { label: 'Dakwaan', ok: true }
                        ],
                        findings: [{ ruleLabel: 'E-Doc BAS', severity: 'error', detail: 'BAS belum diunggah' }],
                        staff: { panitera: ['Ari Putra, A.Md.'], jurusita: ['Hadry B'] }
                    },
                    {
                        nomor_perkara: '63/Pid.Sus/2026/PN Ntn',
                        urutan: 2,
                        jam: '10:00',
                        ruangan: 'Cakra',
                        agenda: 'Tuntutan',
                        severity: 'warning',
                        findings: [{ ruleLabel: 'Tuntutan', severity: 'warning', detail: 'E-Doc belum ada' }],
                        staff: { panitera: ['Ari Putra, A.Md.'], jurusita: [] }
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

    assert.ok(svg.includes('width="760"'));
    assert.ok(svg.includes('SIPP 15:00 WIB'));
    assert.equal(svg.includes('DATA SIPP:'), false); // No duplicate KPI strip
    assert.ok(svg.includes('BELUM ADA UPDATE SEJAK PENGINGAT PAGI'));
    assert.ok(svg.includes('HAL 1/3'));
    assert.ok(svg.includes('PENGINGAT ULANG'));
    assert.ok(svg.includes('Ari Putra'));
    assert.equal(svg.includes('PP: Ari Putra'), false); // No duplicate PP: label or academic title
    assert.ok(svg.includes('2 perkara'));
    assert.equal(svg.includes('BELUM BAS'), false); // No duplicate evidenceChips on list cards
    assert.equal(svg.includes('OK Dakwaan'), false);
    assert.ok(svg.includes('>62/Pid.Sus</tspan>')); // Split core case highlight
    assert.ok(svg.includes('>/2026/PN Ntn</tspan>'));
    assert.ok(svg.includes('&lt;Script&gt;alert(1)&lt;/Script&gt;'));
    assert.equal(svg.includes('<Script>'), false);
    assert.ok(svg.includes('BHT HARI INI'));
    assert.ok(svg.includes('LEWAT INZAGE (8/7HK)'));
    assert.ok(svg.includes('+ 2 perkara lainnya tersedia di dashboard NatunaSakti'));
    assert.ok(svg.includes('Reply gambar: &quot;sudah&quot; atau &quot;sudah &lt;no&gt;&quot; untuk cek ulang SIPP · Hal 1/3'));
    assert.ok(svg.includes('http://192.168.1.2:3000/si-cepu'));

    const allClearSvg = buildSiCepuCardSvg({
        title: 'SI CEPU · SEMUA ENTRI TUNTAS',
        subtitle: 'Sel, 15 Des 2026',
        findingCount: 0,
        caseCount: 0,
        allClearDetail: 'Seluruh 4 perkara tuntas hari ini.',
        sections: []
    });
    assert.ok(allClearSvg.includes('ENTRI LENGKAP'));
    assert.ok(allClearSvg.includes('Entri SIPP Lengkap · 0 Temuan'));
    assert.ok(allClearSvg.includes('Seluruh 4 perkara tuntas hari ini.'));
});

test('compactHearingFindingsForCard merges duplicate Putusan and BAS findings cleanly', () => {
    const compact = compactHearingFindingsForCard([
        { ruleLabel: 'Putusan', severity: 'error', detail: 'Agenda putusan/penetapan, tetapi putusan akhir belum diinput di SIPP.', urgent24h: true },
        { ruleLabel: 'Putusan', severity: 'error', detail: 'E-Doc putusan akhir belum diunggah di SIPP.' },
        { ruleLabel: 'E-Doc BAS', severity: 'error', detail: 'Dokumen Elektronik BAS belum diunggah di SIPP.' }
    ]);
    assert.equal(compact.length, 2);
    assert.equal(compact[0].ruleLabel, 'Putusan');
    assert.equal(compact[0].detail, 'Amar & E-Doc belum diunggah');
    assert.equal(compact[0].urgent24h, true);
    assert.equal(compact[1].detail, 'Belum diunggah di SIPP');
});

test('SVG + @resvg/resvg-wasm renderer renders valid PNG bytes without dead HTML export', async () => {
    const mod = require('./sicepuCardRenderer');
    assert.equal(mod.buildSiCepuCardHtml, undefined);

    const status = mod.getRendererStatus();
    assert.equal(status.ready, true);
    assert.equal(status.engine, 'resvg-wasm');
    assert.ok(status.fontsLoaded >= 4);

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
    assert.ok(heightPaged[0].sections[0].rows.length < tallAuditRows.length);

    const payload = {
        title: 'SI CEPU · SORE',
        subtitle: 'Kam, 17 Des 2026',
        findingCount: 2,
        caseCount: 2,
        sippCheckedAt: '15:00 WIB',
        resolvedSinceMorning: ['10/Pid.B/2026/PN Ntn', '11/Pid.B/2026/PN Ntn'],
        progressNote: 'Progres sejak pagi: 4 dari 7 temuan sudah dilengkapi (tersisa 3).',
        snoozedItems: [{ nomor_perkara: '58/Pid.Sus/2026/PN Ntn', reason: 'Menunggu salinan JPU' }],
        sections: [
            { kind: 'audit', title: 'Temuan EIS', rows: [tallAuditRows[0]] },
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
                            { label: 'Memori', done: false }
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

    const svg = buildSiCepuCardSvg(payload);
    assert.ok(svg.includes('URGEN 24J'));
    assert.ok(svg.includes('Selesai sejak pagi (2)'));
    assert.ok(svg.includes('DELEGASI MASUK'));
    assert.ok(svg.includes('Pp Banding'));
    assert.ok(svg.includes('Progres sejak pagi: 4 dari 7 temuan sudah dilengkapi'));
    assert.ok(svg.includes('Ditunda hari ini (snooze): 58/Pid.Sus/2026/PN Ntn (Menunggu salinan JPU)'));

    const png = await renderSiCepuCardPng(payload);
    assert.equal(png.buffer[0], 0x89);
    assert.equal(png.width, 1520);
    assert.equal(png.html, undefined);
});

test('SVG card supports SEJAK PAGI / BARU badges, personalSummaryStrip, ppSummaryBanner, tomorrowPreview, critical_only caption, and weekly positiveMetrics', () => {
    const svg = buildSiCepuCardSvg({
        title: 'SI CEPU · SORE',
        findingCount: 2,
        caseCount: 2,
        personalSummaryStrip: 'Ringkasan: 2 E-Doc BAS · 1 BHT',
        ppSummaryBanner: 'Ringkasan per PP: Ari (2)',
        tomorrowPreview: 'Info Besok: 1 BHT jatuh tempo besok (27/Pdt.P/2026/PN Ntn)',
        sections: [
            {
                kind: 'hearings',
                title: 'Sidang Hari Ini',
                rows: [
                    {
                        nomor_perkara: '10/Pid.B/2026/PN Ntn',
                        followUpOrigin: 'sejak_pagi',
                        severity: 'error',
                        findings: [{ ruleLabel: 'BAS', severity: 'error', detail: 'Belum ada' }],
                        staff: { panitera: ['Ari'], jurusita: [] }
                    },
                    {
                        nomor_perkara: '11/Pid.B/2026/PN Ntn',
                        followUpOrigin: 'baru',
                        severity: 'warning',
                        findings: [{ ruleLabel: 'BAS', severity: 'warning', detail: 'Belum ada' }],
                        staff: { panitera: ['Ari'], jurusita: [] }
                    }
                ]
            }
        ]
    });
    assert.ok(svg.includes('SEJAK PAGI'));
    assert.ok(svg.includes('BARU'));
    assert.ok(svg.includes('Ringkasan: 2 E-Doc BAS · 1 BHT'));
    assert.ok(svg.includes('Ringkasan per PP: Ari (2)'));
    assert.ok(svg.includes('Info Besok: 1 BHT jatuh tempo besok'));

    const recapSvgOn = buildSiCepuCardSvg({
        title: 'SI CEPU · REKAP MINGGUAN',
        sections: [
            {
                kind: 'weekly_recap',
                title: 'Peringkat',
                rows: [
                    {
                        positiveMetrics: { summaryText: '4/5 hari tuntas sebelum 15:00 · Rata-rata tuntas 1j 35m' },
                        ranking: [{ name: 'Ari', role: 'panitera', complianceRate: 95, cleanCases: 19, totalCases: 20, activeFindings: 1 }]
                    }
                ]
            }
        ]
    });
    assert.ok(recapSvgOn.includes('4/5 hari tuntas sebelum 15:00'));

    const recapSvgOff = buildSiCepuCardSvg({
        title: 'SI CEPU · REKAP MINGGUAN',
        sections: [
            {
                kind: 'weekly_recap',
                title: 'Peringkat',
                rows: [{ ranking: [{ name: 'Ari', role: 'panitera', complianceRate: 95, cleanCases: 19, totalCases: 20, activeFindings: 1 }] }]
            }
        ]
    });
    assert.equal(recapSvgOff.includes('sebelum 15:00'), false);

    const critCaption = buildImageAlertCaption({
        headerTitle: '🚨 *SI CEPU · KRITIS PIMPINAN*',
        scope: 'critical_only',
        findingCount: 3,
        caseCount: 2
    });
    assert.ok(critCaption.includes('*2 perkara kritis* (*3 poin prioritas*)'));

    const recapCaptionOn = buildImageAlertCaption({
        headerTitle: '📈 *SI CEPU · REKAP MINGGUAN*',
        scope: 'weekly_recap',
        progressNote: '4/5 hari tuntas sebelum 15:00'
    });
    assert.ok(recapCaptionOn.includes('4/5 hari tuntas sebelum 15:00'));

    assert.ok(buildImageAlertCaption({ scope: 'tomorrow', caseCount: 3 }).includes('*3 perkara*'));
    assert.ok(buildImageAlertCaption({ scope: 'bas_only', findingCount: 2, caseCount: 2 }).includes('E-Doc BAS'));
    assert.ok(buildImageAlertCaption({ scope: 'putusan_only', findingCount: 1, caseCount: 1 }).includes('Putusan / Anonimisasi'));
});

test('warmUpCardRenderer initializes runtime and PNG LRU cache returns cacheHit for identical payloads', async () => {
    clearCardRenderCache();
    const warm = await warmUpCardRenderer();
    assert.equal(warm.ready, true);
    assert.ok(warm.fontsLoaded > 0);

    const payload = { title: 'CACHE TEST', subtitle: 'OK', findingCount: 0, caseCount: 0, sections: [] };
    const first = await renderSiCepuCardPng(payload);
    assert.equal(Boolean(first.cacheHit), false);
    const second = await renderSiCepuCardPng(payload);
    assert.equal(second.cacheHit, true);
    assert.ok(Buffer.isBuffer(second.buffer));

    const p1 = await renderSiCepuCardPages(payload);
    assert.equal(Boolean(p1.cacheHit), false);
    const p2 = await renderSiCepuCardPages(payload);
    assert.equal(p2.cacheHit, true);
    assert.equal(p2.pages[0].cacheHit, true);
});

test('BHT due today / overdue renders red urgency emphasis, aligned action pills, and cleans ALL-CAPS room/agenda', () => {
    const svg = buildSiCepuCardSvg({
        title: 'SI CEPU · Pagi',
        subtitle: 'Sen, 28 Des 2026',
        targetDate: '2026-12-28',
        findingCount: 2,
        caseCount: 2,
        sections: [
            {
                kind: 'hearings',
                title: 'Sidang Hari Ini',
                rows: [
                    {
                        nomor_perkara: '29/Pdt.P/2026/PN Ntn',
                        urutan: 1,
                        jam: '09:00',
                        ruangan: 'RUANG SIDANG CANDRA',
                        agenda: 'SIDANG PERTAMA, PEMBACAAN PERMOHONAN, BUKTI SURAT DAN PENETAPAN',
                        severity: 'error',
                        findings: [{ ruleLabel: 'E-Doc BAS', severity: 'error', detail: 'Belum diunggah di SIPP' }],
                        staff: { panitera: ['Hadry B'], jurusita: ['Hadry.B'] }
                    }
                ]
            },
            {
                kind: 'bht',
                title: 'BHT & Kewajiban Unggah',
                rows: [
                    {
                        nomor_perkara: '61/Pid.B/2026/PN Ntn',
                        putusDate: '2026-12-18',
                        stage: 'post_bht_upload',
                        daysUntilBht: 0,
                        dueDate: '2026-12-25',
                        arsipDueDate: '2026-12-28',
                        ruleLabel: '7 hari kalender (Pidana)',
                        tasks: ['Masukkan ke Arsip SIPP (batas s.d. 2026-12-28)'],
                        staff: { panitera: ['Ari Putra Utama'], jurusita: ['Hadry.B'] }
                    }
                ]
            }
        ]
    });

    // Clean room & agenda casing
    assert.ok(svg.includes('Ruang Candra'));
    assert.equal(svg.includes('RUANG SIDANG CANDRA'), false);
    assert.ok(svg.includes('Sidang pertama, pembacaan permohonan, bukti surat dan penetapan'));
    // Red urgency emphasis for BHT due today
    assert.ok(svg.includes('#fef2f2')); // urgent section header bg
    assert.ok(svg.includes('#991b1b')); // dark crimson heading/pill text
    assert.ok(svg.includes('#fff5f5')); // subtle crimson row tint
    assert.ok(svg.includes('#dc2626')); // solid red stamp & rail
    assert.ok(svg.includes('BHT DIINPUT · BATAS ARSIP'));
    assert.ok(svg.includes('BATAS ARSIP HARI INI · 28 Des 2026'));
    assert.ok(svg.includes('Arsip SIPP'));
    assert.ok(svg.includes('Putus 18 Des 2026'));
    assert.equal(svg.includes('(batas s.d. 2026-12-28)'), false);
});

test('branded PNG card embeds NatunaSakti logo, summaryStrip, staff workload, case category badge, compact checklist, and next auto check footer', () => {
    const svg = buildSiCepuCardSvg({
        title: 'SI CEPU · Pagi',
        subtitle: 'Sel, 29 Des 2026',
        targetDate: '2026-12-29',
        findingCount: 3,
        caseCount: 2,
        nextAutoCheckLabel: '15:00 WIB',
        summaryStrip: [
            { label: 'Sidang', value: '1/3 Lengkap · 2 Belum', tone: 'danger' },
            { label: 'BHT & Inzage', value: '1 Perkara', tone: 'danger' },
            { label: 'Total', value: '3 Temuan', tone: 'danger' }
        ],
        sections: [
            {
                kind: 'hearings',
                title: 'Sidang Hari Ini',
                rows: [
                    {
                        nomor_perkara: '19/Pdt.G/2026/PN Ntn',
                        urutan: 5,
                        jam: '13:00',
                        ruangan: 'Cakra',
                        agenda: 'Tanggapan Replik',
                        severity: 'error',
                        deadlineCountdown: 'URGENT < 6 jam',
                        evidenceChips: [
                            { label: 'BAS', ok: false },
                            { label: 'Tunda', ok: false },
                            { label: 'Dakwaan', ok: true }
                        ],
                        findings: [{ ruleLabel: 'E-Doc BAS', severity: 'error', detail: 'Belum diunggah' }],
                        staff: { panitera: ['Ari Putra Utama, A.Md.'], jurusita: ['Hadry B'] }
                    },
                    {
                        nomor_perkara: '61/Pid.B/2026/PN Ntn',
                        urutan: 1,
                        jam: '09:00',
                        ruangan: 'Cakra',
                        agenda: 'Putusan',
                        severity: 'error',
                        findings: [{ ruleLabel: 'Putusan', severity: 'error', detail: 'Amar belum diinput' }],
                        staff: { panitera: ['Ari Putra Utama, A.Md.'], jurusita: [] }
                    }
                ]
            }
        ]
    });

    assert.ok(svg.includes('<image '));
    assert.ok(svg.includes('data:image/png;base64,'));
    assert.ok(svg.includes('NATUNASAKTI'));
    assert.ok(svg.includes('1/3 Lengkap'));
    assert.ok(svg.includes('Beban Aktif: Ari Putra Utama (2)'));
    assert.ok(svg.includes('PERDATA'));
    assert.ok(svg.includes('PIDANA'));
    assert.ok(svg.includes('>BAS</text>'));
    assert.ok(svg.includes('>Dakwaan</text>'));
    assert.equal(svg.includes('✓'), false);
    assert.equal(svg.includes('✗'), false);
    assert.ok(svg.includes('URGENT &lt; 6 jam'));
    assert.ok(svg.includes('Cek berikutnya: 15:00 WIB'));
});
