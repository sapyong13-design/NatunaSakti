import test from 'node:test'
import assert from 'node:assert/strict'
import { HOLIDAYS_2027, isHoliday } from './holidays.js'
import { docTagClass, extOf, formatFindingForTag, shortenFindingMessage } from './sicepuFormat.js'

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
