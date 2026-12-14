function normalizeAgendaText(raw) {
    let text = String(raw || '')
        .normalize('NFKC')
        .toLowerCase();

    // Join letter-spaced words like "t u n t u t a n" or "p u t u s a n"
    text = text.replace(/\b(?:[a-z]\s+){3,}[a-z]\b/g, match => match.replace(/\s+/g, ''));

    // Replace punctuation/separators with spaces
    text = text.replace(/[^a-z0-9]+/g, ' ').trim();

    // Collapse 3+ consecutive repeated characters ("pembacaaan" -> "pembacaan", "sakkkssi" -> "sakssi")
    text = text.replace(/([a-z])\1{2,}/g, '$1');

    // Normalize common Dutch/loanword double vowels used in Indonesian legal spellings
    text = text.replace(/\bpledo+i\b/g, 'pledoi').replace(/\bpleido+i\b/g, 'pledoi');

    return text.replace(/\s+/g, ' ').trim();
}

function damerauLevenshtein(a, b) {
    const la = a.length;
    const lb = b.length;
    if (la === 0) return lb;
    if (lb === 0) return la;
    const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
    for (let i = 0; i <= la; i += 1) dp[i][0] = i;
    for (let j = 0; j <= lb; j += 1) dp[0][j] = j;

    for (let i = 1; i <= la; i += 1) {
        for (let j = 1; j <= lb; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let best = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            );
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                best = Math.min(best, dp[i - 2][j - 2] + 1);
            }
            dp[i][j] = best;
        }
    }
    return dp[la][lb];
}

function matchesKeywordToken(tokens, canonical, { maxDist = 1, minLen = 5, startPrefixes = null, excludePrefixes = [] } = {}) {
    for (const token of tokens) {
        if (!token) continue;
        if (excludePrefixes.some(pre => token.startsWith(pre))) continue;
        if (token === canonical) return true;
        if (
            token.startsWith(canonical) &&
            /^(?:nya|kan|an|lah|kah|ku|mu|2|saksi)?$/.test(token.slice(canonical.length))
        ) {
            return true;
        }
        if (token.length < minLen || Math.abs(token.length - canonical.length) > maxDist) continue;
        if (Array.isArray(startPrefixes) && startPrefixes.length > 0) {
            if (!startPrefixes.some(pre => token.startsWith(pre))) continue;
        }
        if (damerauLevenshtein(token, canonical) <= maxDist) return true;
    }
    return false;
}

const NON_FINAL_PUTUSAN_SELA_RE =
    /\b(?:(?:putusan|putusn|putsusan|putsan|penetapan|penetpan)\s+(?:sela|eksepsi)|(?:keputusan|putusan)\s+(?:majelis\s+)?(?:hakim\s+)?(?:terhadap|atas)\s+(?:nota\s+)?(?:keberatan|eksepsi))\b/g;
const NON_FINAL_ORDER_RE =
    /\b(?:penetapan|penetpan|penentapan|penatapan)\s+(?:kembali|hari\s+sidang|jadwal|mediator|majelis|sita|penahanan|perpanjangan|diversi|panitera|jurusita|eksekusi|aanmaning|uang\s+paksa)\b/g;
const PENAHANAN_RE = /\b(?:perpanjangan\s+)?penahanan\b/g;

function stripNonFinalOrderPhrases(normalized) {
    return String(normalized || '')
        .replace(NON_FINAL_PUTUSAN_SELA_RE, ' __sela__ ')
        .replace(NON_FINAL_ORDER_RE, ' __order__ ')
        .replace(PENAHANAN_RE, ' __tahan__ ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Parse and classify an Indonesian SIPP hearing agenda with tolerance for typos,
 * letter-spacing, suffixes, and multi-stage combinations.
 */
function classifyAgenda(rawAgenda, context = {}) {
    const normalized = normalizeAgendaText(rawAgenda);
    const maskedText = stripNonFinalOrderPhrases(normalized);
    const maskedTokens = maskedText ? maskedText.split(' ') : [];

    const isPutusanSela = NON_FINAL_PUTUSAN_SELA_RE.test(normalized);
    NON_FINAL_PUTUSAN_SELA_RE.lastIndex = 0;

    const isNonFinalOrder = NON_FINAL_ORDER_RE.test(normalized);
    NON_FINAL_ORDER_RE.lastIndex = 0;

    const hasDecisionWord =
        matchesKeywordToken(maskedTokens, 'putusan', {
            maxDist: 2,
            minLen: 6,
            startPrefixes: ['put', 'ptu']
        }) ||
        matchesKeywordToken(maskedTokens, 'penetapan', {
            maxDist: 2,
            minLen: 7,
            startPrefixes: ['pen', 'pnt'],
            excludePrefixes: ['penahan', 'penentu']
        }) ||
        matchesKeywordToken(maskedTokens, 'vonis', {
            maxDist: 1,
            minLen: 4,
            startPrefixes: ['vo']
        }) ||
        /\b(?:verstek|akta perdamaian|van dading|pencabutan perkara|pengucapan putus|gugur perkara)\b/.test(
            maskedText
        );

    const isWitness =
        matchesKeywordToken(maskedTokens, 'saksi', {
            maxDist: 1,
            minLen: 5,
            startPrefixes: ['sak', 'ska'],
            excludePrefixes: ['sakit', 'sanksi']
        }) ||
        /\b(?:saksi2|ahli|a de charge|ade charge|a decharge|mahkota)\b/.test(maskedText);

    const isCharge =
        matchesKeywordToken(maskedTokens, 'tuntutan', {
            maxDist: 2,
            minLen: 6,
            startPrefixes: ['tun', 'tnt', 'tut'],
            excludePrefixes: ['turut']
        }) || /\b(?:requisitoir|rekuisitoir|penuntutan)\b/.test(maskedText);

    const isDakwaan = matchesKeywordToken(maskedTokens, 'dakwaan', {
        maxDist: 2,
        minLen: 5,
        startPrefixes: ['dak']
    });

    const isFirstHearing =
        Number(context.urutan) === 1 ||
        /\bsidang\s+(?:pertama|i|1)\b/.test(maskedText) ||
        isDakwaan ||
        /\bpembacaan\s+(?:gugatan|permohonan)\b/.test(maskedText);

    const isCourtCalendar = /\b(?:court\s+calender|court\s+calendar|rencana\s+persidangan)\b/.test(
        maskedText
    );

    const isMediation =
        matchesKeywordToken(maskedTokens, 'mediasi', {
            maxDist: 2,
            minLen: 6,
            startPrefixes: ['med']
        }) ||
        matchesKeywordToken(maskedTokens, 'diversi', {
            maxDist: 2,
            minLen: 6,
            startPrefixes: ['div']
        }) ||
        /\b(?:mediator|perdamaian|damai|restoratif|keadilan restoratif)\b/.test(maskedText);

    const isEvidence =
        matchesKeywordToken(maskedTokens, 'pembuktian', {
            maxDist: 2,
            minLen: 8,
            startPrefixes: ['pemb']
        }) || /\b(?:bukti surat|alat bukti|barang bukti|bukti tertulis)\b/.test(maskedText);

    const isDefendant = /\b(?:pemeriksaan|keterangan)\b.*\bterdakwa\b/.test(maskedText);

    const isPleadings =
        /\b(?:eksepsi|jawaban|replik|duplik|pledoi|pembelaan)\b/.test(maskedText) ||
        matchesKeywordToken(maskedTokens, 'kesimpulan', {
            maxDist: 2,
            minLen: 8,
            startPrefixes: ['kes']
        });

    const isLocalInspection = /\b(?:pemeriksaan\s+setempat|descente)\b/.test(maskedText);

    const flags = {
        isFinalDecision: hasDecisionWord,
        isPutusanSela,
        isNonFinalOrder,
        isWitness,
        isCharge,
        isDakwaan,
        isFirstHearing,
        isCourtCalendar,
        isMediation,
        isEvidence,
        isDefendant,
        isPleadings,
        isLocalInspection
    };

    const stages = [];
    const stageLabels = [];
    const pushStage = (id, label) => {
        stages.push(id);
        stageLabels.push(label);
    };

    if (isFirstHearing) pushStage('first_hearing', 'Sidang I / Dakwaan');
    if (isMediation) pushStage('mediation', 'Mediasi / Diversi');
    if (isEvidence) pushStage('evidence', 'Pembuktian');
    if (isWitness) pushStage('witness', 'Saksi / Ahli');
    if (isDefendant) pushStage('defendant', 'Pemeriksaan Terdakwa');
    if (isCharge) pushStage('charge', 'Tuntutan');
    if (isPleadings) pushStage('pleadings', 'Jawab-Jinawab / Pledoi / Kesimpulan');
    if (isLocalInspection) pushStage('local_inspection', 'Pemeriksaan Setempat');
    if (isPutusanSela) pushStage('putusan_sela', 'Putusan Sela');
    if (isNonFinalOrder) pushStage('non_final_order', 'Penetapan Non-Akhir');
    if (hasDecisionWord) pushStage('final_decision', 'Putusan / Penetapan Akhir');

    const isAdjourned = String(context.ditunda || '').toUpperCase() === 'Y';
    const isCriminal = Boolean(context.isCriminal);
    const alurId = Number(context.alurPerkaraId);
    const expectedRequirements = [
        { id: 'bas', label: 'E-Doc BAS (.pdf)', required: true }
    ];

    if (hasDecisionWord && !isAdjourned) {
        expectedRequirements.push({
            id: 'hearing_visibility',
            label: 'Sifat Sidang: Terbuka untuk Umum (Putusan Akhir)',
            required: true
        });
    } else if (context.allowsFlexibleExamination) {
        expectedRequirements.push({
            id: 'hearing_visibility',
            label: 'Sifat Sidang: Terbuka / Tertutup (Sesuai Majelis)',
            required: true
        });
    } else if (context.requiresClosedExamination ?? context.requiresAnonymization) {
        expectedRequirements.push({
            id: 'hearing_visibility',
            label: 'Sifat Sidang: Tertutup untuk Umum',
            required: true
        });
    } else {
        expectedRequirements.push({
            id: 'hearing_visibility',
            label: 'Sifat Sidang: Terbuka untuk Umum',
            required: true
        });
    }

    if (!hasDecisionWord || isAdjourned) {
        expectedRequirements.push({
            id: 'adjournment',
            label: 'Penundaan / Jadwal Berikutnya (1×24 jam)',
            required: true
        });
    }
    if (Number(context.urutan) === 1 || isFirstHearing) {
        expectedRequirements.push({
            id: 'relaas_first',
            label: 'Relaas Panggilan Sidang I',
            required: Number(context.urutan) === 1
        });
    }
    if ((Number(context.urutan) === 1 || isCourtCalendar) && alurId !== 119) {
        expectedRequirements.push({
            id: 'court_calendar',
            label: 'E-Doc Court Calendar',
            required: false
        });
    }
    if (isWitness) {
        expectedRequirements.push({
            id: 'witness',
            label: 'Data Saksi 7 Kolom (perkara_pihak5)',
            required: true
        });
    }
    if (isCharge && isCriminal) {
        expectedRequirements.push({
            id: 'charge',
            label: 'Tanggal & E-Doc Tuntutan',
            required: true
        });
    }
    if (hasDecisionWord && !isAdjourned) {
        expectedRequirements.push({
            id: 'decision',
            label: 'Input Putusan & E-Doc (.pdf/.rtf/.doc/.docx)',
            required: true
        });
        if (context.requiresAnonymization) {
            expectedRequirements.push({
                id: 'anonymization',
                label: 'Anonimisasi Putusan (SK KMA 2-144)',
                required: true
            });
        }
    }
    if (isMediation) {
        expectedRequirements.push({
            id: 'mediation',
            label: 'Laporan Mediator / Diversi (saat selesai)',
            required: false
        });
    }

    return {
        normalized,
        stages,
        stageLabels,
        flags,
        expectedRequirements
    };
}

module.exports = {
    normalizeAgendaText,
    damerauLevenshtein,
    matchesKeywordToken,
    stripNonFinalOrderPhrases,
    classifyAgenda
};
