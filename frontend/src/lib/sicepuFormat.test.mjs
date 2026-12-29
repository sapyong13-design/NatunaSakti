import test from 'node:test'
import assert from 'node:assert/strict'
import { HOLIDAYS_2027, isHoliday } from './holidays.js'
import {
    ADMIN_BOT_COMMAND_DOCS,
    BOT_COMMAND_DOCS,
    buildBotCommandsGuideText,
    buildSingleCaseWaSummary,
    docTagClass,
    extOf,
    formatFindingForTag,
    formatLogStatusMeta,
    formatPartyText,
    formatPersonName,
    formatRelativeCheckAge,
    formatRoomName,
    formatWaPhonePreview,
    groupDailyFindings,
    humanizeOperationalError,
    shortenFindingMessage,
    splitPersonNameAndTitles
} from './sicepuFormat.js'

test('SKB 3 Menteri 2027 holidays include all 26 dates', () => {
    assert.equal(HOLIDAYS_2027.length, 26)
    assert.equal(isHoliday('2027-01-05'), true)
    assert.equal(isHoliday('2027-03-08'), true)
    assert.equal(isHoliday('2027-03-10'), true)
    assert.equal(isHoliday('2027-03-15'), true)
    assert.equal(isHoliday('2027-12-26'), true)
    assert.equal(isHoliday('2027-03-16'), false)
})

test('sicepuFormat shortens boilerplate while preserving dates and formats', () => {
    assert.equal(
        shortenFindingMessage('Penundaan / jadwal sidang berikutnya belum diinput di SIPP (aturan 1×24 jam).'),
        'Belum input jadwal tunda (1×24 jam)'
    )
    assert.equal(
        shortenFindingMessage('E-Doc BAS sidang 2026-12-11 diunggah lebih awal (2026-12-07); di EIS dinilai Tidak. Mohon unggah ulang setelah sidang.'),
        'BAS sidang 2026-12-11 unggah dini (2026-12-07) — unggah ulang'
    )
    assert.equal(extOf('bas_12_2026.PDF'), 'pdf')
    assert.equal(docTagClass('putusan.docx'), 'is-ext-docx')
})

test('formatFindingForTag removes duplicate rule prefixes next to badges', () => {
    assert.equal(formatFindingForTag('Dokumen Elektronik BAS belum diunggah di SIPP.', 'E-Doc BAS'), 'Belum diunggah di SIPP')
    assert.equal(formatFindingForTag('Agenda putusan/penetapan, tetapi putusan akhir belum diinput di SIPP.', 'Putusan'), 'Amar belum diinput')
    assert.equal(formatFindingForTag('E-Doc putusan akhir belum diunggah di SIPP.', 'Putusan'), 'E-Doc belum diunggah')
    assert.equal(
        formatFindingForTag('Perkara wajib anonimisasi, tetapi dokumen/teks putusan anonim belum diisi.', 'Anonimisasi'),
        'Dokumen/teks anonimisasi belum diisi'
    )
})

test('formatPersonName converts ALL-CAPS SIPP names while preserving titles', () => {
    assert.equal(formatPersonName('ARI PUTRA UTAMA, A.Md., A.B.'), 'Ari Putra Utama, A.Md., A.B.')
    assert.equal(formatPersonName('HADRY.B'), 'Hadry.B')
    assert.equal(formatPersonName('BUDI SANTOSO, S.H., M.H.'), 'Budi Santoso, S.H., M.H.')
    assert.equal(formatPersonName('Siti Aminah, S.H.'), 'Siti Aminah, S.H.')
    assert.equal(formatPersonName(''), '')
})

test('formatPartyText converts ALL-CAPS party lines cleanly while preserving acronyms', () => {
    assert.equal(
        formatPartyText('PENUNTUT UMUM:\nKEJAKSAAN NEGERI NATUNA\nTERDAKWA:\nBUDI SANTOSO BIN AHMAD'),
        'Penuntut Umum:\nKejaksaan Negeri Natuna\nTerdakwa:\nBudi Santoso bin Ahmad'
    )
    assert.equal(
        formatPartyText('PT BANK RAKYAT INDONESIA (PERSERO) TBK'),
        'PT Bank Rakyat Indonesia (Persero) TBK'
    )
    assert.equal(
        formatPartyText('Penuntut Umum: HELEN KRISTINA S, S.H.\nTerdakwa: ESSA AL SHOMA Bin SARIYANTO'),
        'Penuntut Umum: Helen Kristina S, S.H.\nTerdakwa: Essa Al Shoma bin Sariyanto'
    )
    assert.equal(formatPartyText('Penggugat: Siti Aminah'), 'Penggugat: Siti Aminah')
})

test('formatRoomName formats ALL-CAPS room names with Roman numerals', () => {
    assert.equal(formatRoomName('RUANG SIDANG I'), 'Ruang Sidang I')
    assert.equal(formatRoomName('RUANG SIDANG UTAMA / CAKRA'), 'Ruang Sidang Utama / Cakra')
    assert.equal(formatRoomName('Ruang Sidang CAKRA'), 'Ruang Sidang Cakra')
    assert.equal(formatRoomName('Ruang Mediasi 1'), 'Ruang Mediasi 1')
})

test('groupDailyFindings merges duplicate rules and shortens verbose anonymization text', () => {
    const labels = {
        putusan_amar_missing: 'Putusan',
        putusan_edoc_missing: 'Putusan',
        anon_flag_missing: 'Anonimisasi',
        anon_doc_missing: 'Anonimisasi'
    }
    const grouped = groupDailyFindings([
        { ruleId: 'putusan_amar_missing', severity: 'critical', message: 'Agenda putusan/penetapan, tetapi putusan akhir belum diinput di SIPP.' },
        { ruleId: 'putusan_edoc_missing', severity: 'critical', message: 'E-Doc putusan akhir belum diunggah di SIPP.' },
        { ruleId: 'anon_flag_missing', severity: 'critical', message: 'Perkara wajib anonimisasi (Perlindungan Anak), tetapi flag publikasi pihak masih "kosong" (seharusnya "T").' },
        { ruleId: 'anon_doc_missing', severity: 'warning', message: 'Perkara wajib anonimisasi, tetapi dokumen/teks putusan anonim belum diisi.' }
    ], labels)

    assert.equal(grouped.length, 2)
    assert.equal(grouped[0].ruleLabel, 'Putusan')
    assert.equal(grouped[0].summaryText, 'Amar & E-Doc belum diunggah')
    assert.equal(grouped[1].ruleLabel, 'Anonimisasi')
    assert.equal(grouped[1].severity, 'critical')
    assert.equal(
        grouped[1].summaryText,
        'Flag publikasi kosong di DB (wajib T · Perlindungan Anak) — buka Edit Data Umum → Simpan · Dokumen/teks anonimisasi belum diisi'
    )

    const nonEmptyFlag = groupDailyFindings([
        { ruleId: 'anon_flag_missing', severity: 'critical', message: 'Perkara wajib anonimisasi (KDRT), tetapi flag publikasi pihak masih "Y" (seharusnya "T").' }
    ], labels)
    assert.equal(nonEmptyFlag[0].summaryText, 'Flag publikasi Y (wajib T · KDRT)')
})

test('formatWaPhonePreview, formatLogStatusMeta, and buildBotCommandsGuideText handle formats properly', () => {
    assert.deepEqual(formatWaPhonePreview(''), { empty: true, valid: false, normalized: '', formatted: '' })
    assert.deepEqual(formatWaPhonePreview('0812-3456-7890'), {
        empty: false,
        valid: true,
        normalized: '6281234567890',
        formatted: '+62 812-3456-7890'
    })
    assert.equal(formatWaPhonePreview('123').valid, false)

    const sentMeta = formatLogStatusMeta({ status: 'sent', trigger_type: 'scheduled', message_text: '[IMAGE] Lampiran PNG' })
    assert.equal(sentMeta.label, 'Terkirim')
    assert.equal(sentMeta.tone, 'success')
    assert.equal(sentMeta.triggerLabel, 'Terjadwal')
    assert.equal(sentMeta.deliveryMode, 'PNG')

    const failedMeta = formatLogStatusMeta({ status: 'failed', trigger_type: 'bot_command', message_text: 'Balasan singkat' })
    assert.equal(failedMeta.label, 'Gagal')
    assert.equal(failedMeta.triggerLabel, 'Bot !cepu')
    assert.equal(failedMeta.deliveryMode, 'Teks')

    assert.equal(BOT_COMMAND_DOCS.length, 7)
    assert.equal(ADMIN_BOT_COMMAND_DOCS.length, 3)
    const guide = buildBotCommandsGuideText()
    assert.match(guide, /\*!cepu\*/)
    assert.match(guide, /\*!cepu kemarin\*/)
    assert.match(guide, /\*!cepu bht\*/)
    assert.match(guide, /\*!cepu sudah 62\*/)
    assert.doesNotMatch(guide, /!cepu inzage/)
})

test('splitPersonNameAndTitles, humanizeOperationalError, buildSingleCaseWaSummary, and formatRelativeCheckAge work cleanly', () => {
    assert.deepEqual(splitPersonNameAndTitles('ARI PUTRA UTAMA, A.Md., A.B.'), {
        main: 'Ari Putra Utama',
        titles: 'A.Md., A.B.'
    })
    assert.deepEqual(splitPersonNameAndTitles('HADRY.B'), {
        main: 'Hadry.B',
        titles: ''
    })

    assert.match(humanizeOperationalError("SIPP DB read failed (OperationalError): Can't connect"), /database SIPP/)
    assert.match(humanizeOperationalError('AbortError: aborted'), /dibatalkan/)

    const dailyWa = buildSingleCaseWaSummary({
        sidang_id: 1,
        nomor_perkara: '56/Pid.Sus/2026/PN Ntn',
        agenda: 'Pembacaan Putusan',
        urutan: 6,
        jam_sidang_short: '09:00',
        staffSummary: { panitera: [{ name: 'ARI PUTRA UTAMA, A.Md.' }] },
        findings: [{ ruleId: 'bas_edoc_missing', message: 'Dokumen Elektronik BAS belum diunggah di SIPP.' }]
    }, { dateLabel: 'Kam, 17 Des 2026', ruleLabels: { bas_edoc_missing: 'E-Doc BAS' } })
    assert.match(dailyWa, /56\/Pid\.Sus\/2026\/PN Ntn/)
    assert.match(dailyWa, /Sidang ke-6 · 09:00 WIB/)
    assert.match(dailyWa, /PP: Ari Putra Utama, A\.Md\./)
    assert.match(dailyWa, /\[E-Doc BAS\]/)

    const auditWa = buildSingleCaseWaSummary({
        nomor_perkara: '12/Pdt.G/2026/PN Ntn',
        staffSummary: { panitera: [{ name: 'BUDI, S.H.' }] },
        findings: [{ ruleLabel: 'Publikasi Pihak', detail: 'Flag publikasi kosong' }]
    }, { mode: 'audit' })
    assert.match(auditWa, /Pengingat Audit Perkara 12\/Pdt\.G\/2026\/PN Ntn/)
    assert.match(auditWa, /\[Publikasi Pihak\]/)

    const now = Date.parse('2026-12-17T10:30:00+07:00')
    assert.deepEqual(formatRelativeCheckAge('2026-12-17T10:29:35+07:00', now), {
        label: 'Baru saja',
        minutes: 0,
        isStale: false
    })
    assert.deepEqual(formatRelativeCheckAge('2026-12-17T10:05:00+07:00', now), {
        label: '25 mnt lalu',
        minutes: 25,
        isStale: true
    })
})
