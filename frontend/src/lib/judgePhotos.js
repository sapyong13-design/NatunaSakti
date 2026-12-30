export const JUDGE_PHOTO_ENTRIES = [
    { name: 'joko ciptanto', fullName: 'Joko Ciptanto, S.H., M.H.', tokens: ['joko', 'ciptanto'], file: 'joko-ciptanto.jpg', leadership: true },
    { name: 'salihin ardiansyah', fullName: 'Salihin Ardiansyah, S.H., M.H.', tokens: ['salihin', 'ardiansyah'], file: 'salihin.jpg' },
    { name: 'alfariz maulana reza', fullName: 'Alfariz Maulana Reza, S.H., M.H.', tokens: ['alfariz', 'maulana', 'reza'], file: 'alfariz.jpg' },
    { name: 'geraldo gracelo mario situmeang', fullName: 'Geraldo Gracelo Mario Situmeang, S.H., M.H.', tokens: ['geraldo', 'gracelo', 'mario', 'situmeang'], file: 'geraldo.jpeg' },
    { name: 'haditio', fullName: 'Haditio, S.H.', tokens: ['haditio'], file: 'haditio.png' },
    { name: 'swandi hutabarat', fullName: 'Swandi Hutabarat, S.H.', tokens: ['swandi', 'hutabarat'], file: 'swandi.jpeg' },
    { name: 'sutriyadi', fullName: 'Sutriyadi, S.H., M.Si.', tokens: ['sutriyadi'], file: 'sutriyadi.png' },
    { name: 'endro basuki prabowo', fullName: 'Endro Basuki Prabowo, A.Pi.', tokens: ['endro', 'basuki', 'prabowo'], file: 'endro.png' },
    { name: 'suriadi', fullName: 'Suriadi, S.H.', tokens: ['suriadi'], file: 'suriadi.png' },
    { name: 'sirodjuddin', fullName: 'Sirodjuddin, S.H., M.H.', tokens: ['sirodjuddin'], file: 'sirodjuddin.png' },
    { name: 'halomoan freddy sitinjak alexandra', fullName: 'Dr. Halomoan Freddy Sitinjak Alexandra, S.H., M.H.', tokens: ['halomoan', 'freddy', 'sitinjak', 'alexandra'], file: 'halomoan-freddy-sitinjak.png' },
    { name: 'lodewyk ivandrie simanjuntak', fullName: 'Lodewyk Ivandrie Simanjuntak, S.H., M.H.', tokens: ['lodewyk', 'ivandrie', 'simanjuntak', 'simanjutak'], file: 'lodewyk-ivandrie-simanjuntak.jpg', leadership: true }
]

export const PANITERA_PHOTO_ENTRIES = [
    { name: 'hadry b', fullName: 'Hadry B., S.H.', tokens: ['hadry'], file: 'hadry.jpg' },
    { name: 'jhivo wilanda', fullName: 'Jhivo Wilanda, S.H.', tokens: ['jhivo', 'wilanda'], file: 'jhivo.png' },
    { name: 'ari putra utama', fullName: 'Ari Putra Utama, A.Md., A.B.', tokens: ['ari', 'putra', 'utama'], file: 'ari.webp' },
    { name: 'marihod tua lubis', fullName: 'Marihod Tua Lubis, S.H.', tokens: ['marihod', 'tua', 'lubis'], file: 'marihod.webp' }
]

const LEADING_TITLES = new Set([
    'dr', 'drs', 'dra', 'prof', 'ir', 'h', 'hj', 'kh', 'ust', 'tgh', 'rd', 'r'
])

export function normalizeJudgeName(rawName) {
    const beforeComma = String(rawName || '').split(',')[0] || ''
    const cleaned = beforeComma
        .replace(/[.,/()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    if (!cleaned) return ''
    const tokens = cleaned.split(' ').filter(Boolean)
    while (tokens.length > 1 && LEADING_TITLES.has(tokens[0])) {
        tokens.shift()
    }
    return tokens.join(' ')
}

function findPortraitEntry(rawName, entries) {
    const norm = normalizeJudgeName(rawName)
    if (!norm) return null

    // 1. Exact normalized match
    const exact = entries.find(entry => entry.name === norm)
    if (exact) return exact

    // 2. Token-based resilient match
    const inputTokens = norm.split(' ').filter(Boolean)
    const inputSet = new Set(inputTokens)

    let bestEntry = null
    let bestScore = 0
    for (const entry of entries) {
        const matched = entry.tokens.filter(t => inputSet.has(t)).length
        if (matched === 0) continue
        const isUniqueSingle = entry.tokens.length === 1 && matched === 1
        const isFullInputMatch = inputTokens.length >= 2 && matched === inputTokens.length
        const isStrongPartial = matched >= 2
        if (isUniqueSingle || isFullInputMatch || isStrongPartial) {
            const score = matched * 10 + (entry.tokens.length === matched ? 5 : 0)
            if (score > bestScore) {
                bestScore = score
                bestEntry = entry
            }
        } else if (entry.tokens.length >= 2 && inputTokens.length === 1 && inputTokens[0] === entry.tokens[0]) {
            const score = 4
            if (score > bestScore) {
                bestScore = score
                bestEntry = entry
            }
        }
    }

    return bestEntry
}

function resolvePortraitUrl(rawName, entries, folder, baseUrl = '/') {
    const entry = findPortraitEntry(rawName, entries)
    if (!entry) return null
    const safeBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
    return `${safeBase}images/${folder}/${entry.file}`
}

export function resolveJudgePhotoUrl(rawName, baseUrl = '/') {
    return resolvePortraitUrl(rawName, JUDGE_PHOTO_ENTRIES, 'judges', baseUrl)
}

export function resolvePaniteraPhotoUrl(rawName, baseUrl = '/') {
    return resolvePortraitUrl(rawName, PANITERA_PHOTO_ENTRIES, 'panitera', baseUrl)
}

export function resolveStaffPhotoUrl(rawName, role = 'any', baseUrl = '/') {
    if (role === 'hakim') {
        return resolveJudgePhotoUrl(rawName, baseUrl) || resolvePaniteraPhotoUrl(rawName, baseUrl)
    }
    return resolvePaniteraPhotoUrl(rawName, baseUrl) || resolveJudgePhotoUrl(rawName, baseUrl)
}

export function resolveOfficialFullName(rawName, role = 'any') {
    const fallback = String(rawName || '').trim()
    if (!fallback) return ''
    if (role === 'hakim') {
        return findPortraitEntry(fallback, JUDGE_PHOTO_ENTRIES)?.fullName || fallback
    }
    if (role === 'panitera' || role === 'jurusita') {
        return findPortraitEntry(fallback, PANITERA_PHOTO_ENTRIES)?.fullName || fallback
    }
    return (
        findPortraitEntry(fallback, PANITERA_PHOTO_ENTRIES)?.fullName ||
        findPortraitEntry(fallback, JUDGE_PHOTO_ENTRIES)?.fullName ||
        fallback
    )
}

export function isLeadershipJudge(rawName) {
    return Boolean(findPortraitEntry(rawName, JUDGE_PHOTO_ENTRIES)?.leadership)
}

export function getPersonInitials(rawName) {
    const norm = normalizeJudgeName(rawName)
    if (!norm) return '?'
    const parts = norm.split(' ').filter(Boolean)
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase()
}
