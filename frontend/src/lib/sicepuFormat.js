const jakartaDateFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short'
})

const shortDayFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
})

export function formatTimestamp(iso) {
    if (!iso || !Number.isFinite(Date.parse(iso))) return 'Belum pernah'
    return `${jakartaDateFmt.format(new Date(iso))} WIB`
}

export function formatIsoDay(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return iso || '—'
    return shortDayFmt.format(new Date(`${iso}T00:00:00Z`))
}

export function roleLabel(role) {
    if (role === 'panitera') return 'Panitera Pengganti'
    if (role === 'jurusita') return 'Jurusita'
    if (role === 'hakim') return 'Hakim'
    return role
}

export function extOf(pathOrExt) {
    const text = typeof pathOrExt === 'string' ? pathOrExt.trim() : ''
    if (!text) return null
    if (/^[a-z0-9]{1,8}$/i.test(text)) return text.toLowerCase()
    const match = /\.([a-z0-9]{1,8})$/i.exec(text)
    return match ? match[1].toLowerCase() : null
}

export function fileBaseName(pathValue) {
    const text = typeof pathValue === 'string' ? pathValue.trim() : ''
    if (!text) return ''
    return text.replace(/\\/g, '/').split('/').pop() || text
}

export function docTagClass(pathOrExt) {
    const ext = extOf(pathOrExt)
    if (ext === 'pdf') return 'is-ext-pdf'
    if (ext === 'docx' || ext === 'doc') return 'is-ext-docx'
    if (ext === 'rtf') return 'is-ext-rtf'
    return 'is-ext-other'
}

/**
 * Trim filler prose for scannable table rows while preserving every key date,
 * count, document format, and actionable instruction.
 */
export function shortenFindingMessage(message) {
    const text = String(message || '').trim()
    if (!text) return ''

    let m = /^E-Doc BAS (?:sidang (\S+) )?diunggah (?:sebelum tanggal sidang|lebih awal) \(([^)]+)\);/.exec(text)
    if (m) {
        return m[1]
            ? `BAS sidang ${m[1]} unggah dini (${m[2]}) — unggah ulang`
            : `BAS unggah dini (${m[2]}) — unggah ulang`
    }
    if (text === 'Penundaan / jadwal sidang berikutnya belum diinput di SIPP (aturan 1×24 jam).') {
        return 'Belum input jadwal tunda (1×24 jam)'
    }
    if (text === 'Dokumen Elektronik BAS belum diunggah di SIPP.') {
        return 'E-Doc BAS belum diunggah'
    }
    if (text === 'Agenda saksi, tetapi data saksi belum diinput di SIPP.') {
        return 'Data saksi belum diinput'
    }
    if (text === 'Agenda tuntutan, tetapi tanggal tuntutan belum diinput di SIPP.') {
        return 'Tanggal tuntutan belum diinput'
    }
    if (text === 'E-Doc tuntutan belum diunggah di SIPP.') {
        return 'E-Doc tuntutan belum diunggah'
    }
    if (text === 'Agenda putusan/penetapan, tetapi putusan akhir belum diinput di SIPP.') {
        return 'Putusan akhir belum diinput'
    }
    if (text === 'E-Doc putusan akhir belum diunggah di SIPP.') {
        return 'E-Doc putusan akhir belum diunggah'
    }
    if (/Sidang terakhir \/ pembacaan putusan tercatat Tertutup/i.test(text)) {
        return 'Sidang terakhir tercatat Tertutup — WAJIB Terbuka untuk Umum'
    }
    if (/Sifat sidang pemeriksaan tercatat Terbuka/i.test(text)) {
        return 'Sidang pemeriksaan tercatat Terbuka — wajib Tertutup (kecuali putusan akhir)'
    }
    if (/Sifat sidang tercatat Tertutup pada perkara umum/i.test(text)) {
        return 'Perkara umum tercatat Tertutup — wajib Terbuka untuk Umum'
    }
    if (/Sifat sidang .* belum diisi di SIPP/i.test(text)) {
        return 'Sifat sidang (Terbuka/Tertutup) belum diisi'
    }
    if (/File putusan anonimisasi sama dengan e-doc putusan asli/i.test(text)) {
        return 'File anonimisasi kembar dengan putusan asli'
    }
    if (/Teks amar anonim identik dengan amar putusan asli/i.test(text)) {
        return 'Teks amar anonim belum disamarkan (sama dgn asli)'
    }
    if (/Teks amar anonimisasi masih memuat nama pihak/i.test(text)) {
        return 'Nama pihak masih bocor di teks anonimisasi'
    }
    return text
}

/**
 * Strip redundant rule-badge prefixes when displayed right next to their rule badge.
 */
export function formatFindingForTag(message, ruleLabel = '') {
    const short = shortenFindingMessage(message)
    if (!short) return ''
    const label = String(ruleLabel || '').trim()

    if (/^e-doc bas$/i.test(label) && /^E-Doc BAS belum diunggah$/i.test(short)) {
        return 'Belum diunggah di SIPP'
    }
    if (/^putusan$/i.test(label)) {
        if (/^Putusan akhir belum diinput$/i.test(short)) return 'Amar belum diinput'
        if (/^E-Doc putusan akhir belum diunggah$/i.test(short)) return 'E-Doc belum diunggah'
    }
    if (/^tuntutan$/i.test(label)) {
        if (/^Tanggal tuntutan belum diinput$/i.test(short)) return 'Tanggal belum diinput'
        if (/^E-Doc tuntutan belum diunggah$/i.test(short)) return 'E-Doc belum diunggah'
    }
    if (/^saksi$/i.test(label) && /^Data saksi belum diinput$/i.test(short)) {
        return 'Data saksi belum diinput di SIPP'
    }
    if (/^penundaan$/i.test(label) && /^Belum input jadwal tunda/i.test(short)) {
        return short.replace(/^Belum input jadwal tunda\s*/i, 'Jadwal tunda belum diinput ')
    }
    if (/^anonimisasi$/i.test(label) && /^Perkara wajib anonimisasi, tetapi dokumen\/teks putusan anonim belum diisi\.?$/i.test(short)) {
        return 'Dokumen/teks anonimisasi belum diisi'
    }
    return short
}
