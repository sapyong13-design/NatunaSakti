const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAgendaText, classifyAgenda } = require('./sicepuAgenda');

test('normalizeAgendaText collapses letter spacing, separators, and repeated letters', () => {
    assert.equal(normalizeAgendaText('T U N T U T A N'), 'tuntutan');
    assert.equal(normalizeAgendaText('P U T U S A N'), 'putusan');
    assert.equal(normalizeAgendaText('Pembacaaan Pledooi'), 'pembacan pledoi');
});

test('classifyAgenda catches typos, spaced words, suffixes, and multi-stage combinations', () => {
    const spacedTuntutan = classifyAgenda('T U N T U T A N', { isCriminal: true, urutan: 4 });
    assert.equal(spacedTuntutan.flags.isCharge, true);
    assert.ok(spacedTuntutan.expectedRequirements.some(r => r.id === 'charge'));

    const typoTuntutan = classifyAgenda('Pembacaan Tuntuan / Tuntutannya', { isCriminal: true });
    assert.equal(typoTuntutan.flags.isCharge, true);

    const typoDecision = classifyAgenda('PEMBACAAN PENETEPAN HAKIM', { isCivil: true });
    assert.equal(typoDecision.flags.isFinalDecision, true);
    assert.equal(typoDecision.flags.isNonFinalOrder, false);

    const typoWitness = classifyAgenda('pemeriksaan skasi dari pihak Penggugat');
    assert.equal(typoWitness.flags.isWitness, true);
    assert.ok(typoWitness.expectedRequirements.some(r => r.id === 'witness'));

    const expertWitness = classifyAgenda('Pemeriksaan Ahli dan Terdakwa', { isCriminal: true });
    assert.equal(expertWitness.flags.isWitness, true);
    assert.equal(expertWitness.flags.isDefendant, true);

    const comboFirstDecision = classifyAgenda(
        'PEMERIKSAAN IDENTITAS PEMOHON, BUKTI SURAT, PEMERIKSAAN SAKSI 1 DAN SAKSI 2 DAN PEMBACAAN PENETAPAN',
        { urutan: 1, isCivil: true }
    );
    assert.equal(comboFirstDecision.flags.isFirstHearing, true);
    assert.equal(comboFirstDecision.flags.isEvidence, true);
    assert.equal(comboFirstDecision.flags.isWitness, true);
    assert.equal(comboFirstDecision.flags.isFinalDecision, true);
    assert.ok(comboFirstDecision.expectedRequirements.some(r => r.id === 'decision'));
    assert.ok(comboFirstDecision.expectedRequirements.some(r => r.id === 'witness'));

    const cal = classifyAgenda('PEMBACAAN DAKWAAN DAN PENANDATANGANAN COURT CALENDER', {
        urutan: 1,
        isCriminal: true,
        alurPerkaraId: 111
    });
    assert.equal(cal.flags.isFirstHearing, true);
    assert.equal(cal.flags.isCourtCalendar, true);
    assert.ok(cal.expectedRequirements.some(r => r.id === 'court_calendar'));
});

test('classifyAgenda excludes non-final orders and interlocutory decisions from final decision', () => {
    for (const agenda of [
        'Pembacaan Putusan Sela',
        'Penetapan Kembali Hari Sidang',
        'Penetapan Kembali Hari Sidang (Pembacaan Putusan Eksepsi dari Majelis Hakim)',
        'Mendengarkan Keputusan Majelis Hakim Terhadap Nota Keberatan Advokat Terdakwa',
        'Penetapan Mediator',
        'Penetapan Sita Jaminan',
        'Penetapan Perpanjangan Penahanan'
    ]) {
        const res = classifyAgenda(agenda);
        assert.equal(res.flags.isFinalDecision, false, `Expected not final decision: ${agenda}`);
        assert.ok(res.expectedRequirements.some(r => r.id === 'adjournment'));
    }

    const comboChargeOrder = classifyAgenda('Penetapan Kembali Hari Sidang untuk agenda Tuntutan', { isCriminal: true });
    assert.equal(comboChargeOrder.flags.isNonFinalOrder, true);
    assert.equal(comboChargeOrder.flags.isFinalDecision, false);
    assert.equal(comboChargeOrder.flags.isCharge, true);
});
