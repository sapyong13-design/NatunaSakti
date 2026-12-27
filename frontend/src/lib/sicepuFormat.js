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
    const anonFlag = /^Perkara wajib anonimisasi\s*(?:\(([^)]+)\))?,\s*tetapi flag publikasi pihak(?:\s+di DB SIPP)?\s+masih\s*"?([^"\s.]+)"?/i.exec(text)
    if (anonFlag) {
        const cat = anonFlag[1] ? ` · ${anonFlag[1]}` : ''
        if (/^kosong$/i.test(anonFlag[2])) {
            return `Flag publikasi kosong di DB (wajib T${cat}) — buka Edit Data Umum → Simpan`
        }
        return `Flag publikasi ${anonFlag[2]} (wajib T${cat})`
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

/**
 * Group findings within one hearing row by rule label so duplicate badges (e.g. two Putusan or two Anonimisasi rows)
 * collapse into a single compact line with unified severity and full hover tooltip.
 */
export function groupDailyFindings(findings = [], ruleLabels = {}) {
    if (!Array.isArray(findings) || !findings.length) return []
    const groups = new Map()

    for (const f of findings) {
        const ruleLabel = ruleLabels[f?.ruleId] || f?.ruleId || 'Temuan'
        const detail = formatFindingForTag(f?.message || '', ruleLabel)
        const rawMessage = String(f?.message || '').trim()
        const key = ruleLabel.toLowerCase()

        if (!groups.has(key)) {
            groups.set(key, {
                key,
                ruleId: f?.ruleId,
                ruleLabel,
                severity: f?.severity === 'warning' ? 'warning' : 'critical',
                details: detail ? [detail] : [],
                rawMessages: rawMessage ? [rawMessage] : []
            })
        } else {
            const g = groups.get(key)
            if (f?.severity !== 'warning') g.severity = 'critical'
            if (detail && !g.details.includes(detail)) g.details.push(detail)
            if (rawMessage && !g.rawMessages.includes(rawMessage)) g.rawMessages.push(rawMessage)
        }
    }

    return Array.from(groups.values()).map(g => {
        let summaryText = g.details.join(' · ')
        if (g.details.length === 2 && g.details[0] === 'Amar belum diinput' && g.details[1] === 'E-Doc belum diunggah') {
            summaryText = 'Amar & E-Doc belum diunggah'
        } else if (g.details.length === 2 && g.details[0] === 'Tanggal belum diinput' && g.details[1] === 'E-Doc belum diunggah') {
            summaryText = 'Tanggal & E-Doc belum diunggah'
        }
        return {
            key: g.key,
            ruleId: g.ruleId,
            ruleLabel: g.ruleLabel,
            severity: g.severity,
            summaryText,
            tooltip: g.rawMessages.join('\n')
        }
    })
}

const KNOWN_TITLES = new Map([
    ['s.h', 'S.H'],
    ['m.h', 'M.H'],
    ['s.h.i', 'S.H.I'],
    ['m.h.i', 'M.H.I'],
    ['m.kn', 'M.Kn'],
    ['s.kom', 'S.Kom'],
    ['m.kom', 'M.Kom'],
    ['s.e', 'S.E'],
    ['m.e', 'M.E'],
    ['s.t', 'S.T'],
    ['m.t', 'M.T'],
    ['s.sos', 'S.Sos'],
    ['s.ip', 'S.IP'],
    ['s.ag', 'S.Ag'],
    ['m.ag', 'M.Ag'],
    ['m.si', 'M.Si'],
    ['m.m', 'M.M'],
    ['m.a', 'M.A'],
    ['a.md', 'A.Md'],
    ['a.b', 'A.B'],
    ['a.ma', 'A.Ma'],
    ['dr', 'Dr'],
    ['drs', 'Drs'],
    ['dra', 'Dra'],
    ['h', 'H'],
    ['hj', 'Hj'],
    ['ir', 'Ir'],
    ['ph.d', 'Ph.D'],
    ['ll.m', 'LL.M'],
    ['s.psi', 'S.Psi'],
    ['s.pd', 'S.Pd'],
    ['m.pd', 'M.Pd']
])

function toTitleWord(word) {
    if (!word) return ''
    if (/^[IVXLCDM]{1,4}$/.test(word)) return word
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

function formatNameSegment(segment, isTitleSegment = false) {
    return segment
        .split(/\s+/)
        .filter(Boolean)
        .map(token => {
            const trailingDot = token.endsWith('.')
            const core = trailingDot ? token.slice(0, -1) : token
            const lowerCore = core.toLowerCase()

            if (KNOWN_TITLES.has(lowerCore)) {
                return `${KNOWN_TITLES.get(lowerCore)}${trailingDot ? '.' : ''}`
            }
            if (isTitleSegment && /^[a-z](\.[a-z])*$/i.test(core)) {
                return `${core.toUpperCase()}${trailingDot ? '.' : ''}`
            }
            if (core.includes('.')) {
                const formatted = core
                    .split('.')
                    .map(part => {
                        if (!part) return ''
                        if (part.length === 1) return part.toUpperCase()
                        return toTitleWord(part)
                    })
                    .join('.')
                return `${formatted}${trailingDot ? '.' : ''}`
            }
            if (core.includes('-')) {
                const formatted = core.split('-').map(toTitleWord).join('-')
                return `${formatted}${trailingDot ? '.' : ''}`
            }
            return `${toTitleWord(core)}${trailingDot ? '.' : ''}`
        })
        .join(' ')
}

/**
 * Format ALL-CAPS SIPP staff/judge names into readable Title Case while preserving academic titles.
 */
export function formatPersonName(raw) {
    const clean = String(raw || '').trim().replace(/\s+/g, ' ')
    if (!clean) return ''
    const letters = clean.replace(/[^A-Za-z]/g, '')
    if (!letters) return clean
    const upperCount = (clean.match(/[A-Z]/g) || []).length
    // Only normalize if predominantly uppercase (e.g. from SIPP master tables)
    if (upperCount / letters.length < 0.85) return clean

    const parts = clean.split(',').map(p => p.trim()).filter(Boolean)
    if (!parts.length) return clean
    return parts
        .map((part, idx) => formatNameSegment(part, idx > 0))
        .join(', ')
}

const UPPERCASE_ACRO = new Set([
    'PT', 'CV', 'UD', 'FA', 'PD', 'TBK', 'RI', 'TNI', 'POLRI', 'KKP', 'KPK',
    'PN', 'PTUN', 'PA', 'MA', 'KEJARI', 'KEJATI', 'POLRES', 'POLDA', 'BPN',
    'BPJS', 'PLN', 'PDAM', 'BRI', 'BNI', 'BCA', 'BSI', 'KUA', 'DPRD', 'DPR',
    'VIP', 'UGD', 'RSUD', 'PUSKESMAS', 'SD', 'SMP', 'SMA', 'SMK', 'DKI',
    'PP', 'JS', 'JSP', 'SH', 'MH', 'SE', 'MM', 'SPD', 'SAG'
])

const LOWERCASE_WORDS = new Set([
    'bin', 'binti', 'als', 'alias', 'dan', 'atau', 'di', 'ke', 'dari',
    'yang', 'pada', 'untuk', 'oleh', 'dengan', 'cq', 'qq', 'dkk'
])

function formatPartyLine(line) {
    const clean = String(line || '').trim().replace(/\s+/g, ' ')
    if (!clean) return ''

    const colonIdx = clean.indexOf(':')
    if (colonIdx > 0 && colonIdx < 28) {
        const label = formatPartyLine(clean.slice(0, colonIdx))
        const rest = clean.slice(colonIdx + 1).trim()
        return rest ? `${label}: ${formatPartyLine(rest)}` : `${label}:`
    }

    const letters = clean.replace(/[^A-Za-z]/g, '')
    if (!letters) return clean
    const upperCount = (clean.match(/[A-Z]/g) || []).length
    if (upperCount / letters.length < 0.72) return clean

    return clean
        .split(',')
        .map(seg => {
            const words = seg.trim().split(/\s+/).filter(Boolean)
            return words
                .map((word, idx) => {
                    const m = word.match(/^([^A-Za-z0-9]*)([A-Za-z0-9.-]+)([^A-Za-z0-9]*)$/)
                    if (!m) return word
                    const [, pre, core, post] = m
                    const upper = core.toUpperCase()
                    const lower = core.toLowerCase()

                    if (KNOWN_TITLES.has(lower)) return `${pre}${KNOWN_TITLES.get(lower)}${post}`
                    if (UPPERCASE_ACRO.has(upper) || /^[IVXLCDM]{1,4}$/.test(upper)) {
                        return `${pre}${upper}${post}`
                    }
                    if (idx > 0 && LOWERCASE_WORDS.has(lower)) {
                        return `${pre}${lower}${post}`
                    }
                    if (core.includes('.')) {
                        return `${pre}${formatNameSegment(core, true)}${post}`
                    }
                    if (core.includes('-')) {
                        return `${pre}${core.split('-').map(toTitleWord).join('-')}${post}`
                    }
                    return `${pre}${toTitleWord(core)}${post}`
                })
                .join(' ')
        })
        .join(', ')
}

/**
 * Format multi-line ALL-CAPS SIPP party descriptions (`para_pihak`) into readable Title Case.
 */
export function formatPartyText(raw) {
    const text = String(raw ?? '').trim()
    if (!text) return ''
    return text
        .split(/\r?\n/)
        .map(line => formatPartyLine(line))
        .filter(Boolean)
        .join('\n')
}

/**
 * Format ALL-CAPS room labels (and mixed tokens >= 4 uppercase letters like "Ruang Sidang CAKRA")
 * into readable Title Case while preserving Roman numerals and short acronyms (VIP, CAVR).
 */
export function formatRoomName(raw) {
    const clean = String(raw ?? '').trim().replace(/\s+/g, ' ')
    if (!clean) return ''

    return clean
        .split(/\s+/)
        .map(token => {
            if (token === '/' || token === '-' || token === '&') return token
            const letters = token.replace(/[^A-Za-z]/g, '')
            if (!letters) return token
            const upperCount = (token.match(/[A-Z]/g) || []).length
            const upper = token.toUpperCase()
            if (/^[IVXLCDM]{1,4}$/.test(upper) || upper === 'VIP' || upper === 'CAVR') return upper
            if (upperCount === letters.length && (letters.length >= 4 || clean.toUpperCase() === clean)) {
                return toTitleWord(token)
            }
            return token
        })
        .join(' ')
}

/**
 * Format & validasi nomor WhatsApp Indonesia (08 / 628 / +628) secara real-time.
 */
export function formatWaPhonePreview(raw) {
    const clean = String(raw ?? '').trim()
    if (!clean) {
        return { empty: true, valid: false, normalized: '', formatted: '' }
    }
    let digits = clean.replace(/[^\d]/g, '')
    if (digits.startsWith('0')) {
        digits = `62${digits.slice(1)}`
    } else if (digits.startsWith('8')) {
        digits = `62${digits}`
    }
    const valid = /^628\d{7,12}$/.test(digits)
    let formatted = digits
    if (digits.startsWith('62') && digits.length >= 6) {
        const local = digits.slice(2)
        const p1 = local.slice(0, 3)
        const p2 = local.slice(3, 7)
        const p3 = local.slice(7)
        formatted = ['+62', [p1, p2, p3].filter(Boolean).join('-')].join(' ')
    }
    return { empty: false, valid, normalized: digits, formatted }
}

/**
 * Terjemahkan status, pemicu, dan mode kirim riwayat alarm WhatsApp ke label Indonesia.
 */
export function formatLogStatusMeta(log = {}) {
    const rawStatus = String(log.status || '').toLowerCase()
    const statusMap = {
        sent: { label: 'Terkirim', tone: 'success' },
        failed: { label: 'Gagal', tone: 'danger' },
        skipped: { label: 'Dilewati', tone: 'muted' }
    }
    const statusMeta = statusMap[rawStatus] || { label: log.status || 'Tidak diketahui', tone: 'muted' }

    const rawTrigger = String(log.trigger_type || '').toLowerCase()
    const triggerMap = {
        scheduled: 'Terjadwal',
        manual: 'Manual',
        test: 'Tes',
        bot_command: 'Bot !cepu',
        admin_test: 'Tes Admin',
        all_clear: 'All-Clear'
    }
    const triggerLabel = triggerMap[rawTrigger] || (log.trigger_type || 'Manual')
    const msg = String(log.message_text || '')
    const deliveryMode = /\[image|screenshot|lampiran png/i.test(msg) ? 'PNG' : 'Teks'

    return {
        label: statusMeta.label,
        tone: statusMeta.tone,
        triggerLabel,
        deliveryMode
    }
}

export const BOT_COMMAND_DOCS = [
    { cmd: '!cepu', desc: 'Gambar bukti perkara belum update hari ini', primary: true },
    { cmd: '!cepu saya', desc: 'Gambar bukti khusus tanggungan Anda', primary: true },
    { cmd: '!cepu sudah 62', desc: 'Tarik ulang SIPP & cek bukti 1 perkara', primary: true },
    { cmd: '!cepu tunda 62 alasan', desc: 'Tunda pengingat perkara 1 hari (snooze)', primary: true },
    { cmd: '!cepu jadwal', desc: 'Daftar agenda jadwal sidang hari ini' },
    { cmd: '!cepu bht', desc: 'Daftar BHT jatuh tempo & pasca-minutasi' },
    { cmd: '!cepu inzage', desc: 'Status pemberitahuan inzage Banding/Kasasi/PK' },
    { cmd: '!cepu tahanan', desc: 'Pantauan masa penahanan kritis' },
    { cmd: '!cepu upaya', desc: 'Daftar upaya hukum aktif' },
    { cmd: '!cepu sore', desc: 'Cek gabungan sore (sidang, BHT, inzage)' },
    { cmd: '!cepu rekap', desc: 'Rekap kepatuhan entri mingguan' },
    { cmd: '!cepu kritis', desc: 'Ringkasan khusus temuan kritis pimpinan' },
    { cmd: '!cepu besok', desc: 'Jadwal sidang, BHT & tahanan besok' },
    { cmd: '!cepu bas', desc: 'Filter khusus perkara belum unggah E-Doc BAS' },
    { cmd: '!cepu putusan', desc: 'Filter khusus Putusan & Anonimisasi belum lengkap' },
    { cmd: '!cepu cari <nama>', desc: 'Cari perkara dari nama terdakwa / pihak' },
    { cmd: '!cepu batal 62', desc: 'Batalkan tunda (unsnooze) perkara dari WA' },
    { cmd: '!cepu daftar <nama>', desc: 'Ajukan penautan nomor WA pegawai ke Admin' },
    { cmd: '!cepu status', desc: 'Status kesehatan bot, SIPP & antrean WA' },
    { cmd: '!cepu libur <tgl>', desc: 'Tambah/lihat tanggal libur atau cuti bersama (Admin)' },
    { cmd: '!cepu 62', desc: 'Inspeksi bukti 1 nomor perkara tertentu' }
]

export const PRIMARY_BOT_COMMAND_DOCS = BOT_COMMAND_DOCS.filter(item => item.primary)

export function buildBotCommandsGuideText() {
    const primaryLines = PRIMARY_BOT_COMMAND_DOCS.map(item => `• *${item.cmd}* — ${item.desc}`)
    const extraCmds = BOT_COMMAND_DOCS.filter(item => !item.primary).map(item => `\`${item.cmd}\``).join(', ')
    return [
        '*Panduan Bot WA Si Cepu — 4 Perintah Utama*',
        '',
        ...primaryLines,
        '',
        '💡 *Pintasan:* reply gambar bot dengan *sudah* / *sudah 62*, atau japri langsung ke nomor bot ini tanpa prefix `!cepu`.',
        `_Perintah tambahan: ${extraCmds}_`
    ].join('\n')
}

/**
 * Split staff name into main personal name and comma-separated academic/professional titles (`SC-20`).
 */
export function splitPersonNameAndTitles(raw) {
    const formatted = formatPersonName(raw)
    if (!formatted) return { main: '', titles: '' }
    const commaIdx = formatted.indexOf(',')
    if (commaIdx === -1) return { main: formatted, titles: '' }
    const main = formatted.slice(0, commaIdx).trim()
    const titles = formatted.slice(commaIdx + 1).trim()
    return {
        main: main || formatted,
        titles
    }
}

/**
 * Convert technical SQL/Python/WA operational errors into clear actionable Indonesian messages (`SC-20`).
 */
export function humanizeOperationalError(rawError) {
    const raw = String(rawError || '').trim()
    if (!raw) return ''
    if (/AbortError|aborted|dibatalkan/i.test(raw)) {
        return 'Permintaan pemeriksaan dibatalkan atau digantikan permintaan terbaru.'
    }
    if (/OperationalError|Can't connect|ECONNREFUSED|ETIMEDOUT|timeout|MySQL|mariadb|2003|2002|1045/i.test(raw)) {
        return 'Koneksi ke server database SIPP sedang terganggu atau lambat merespons. Coba muat ulang beberapa saat lagi.'
    }
    if (/ENOENT|spawn|python|No such file|not found/i.test(raw)) {
        return 'Modul pembaca data SIPP di server sedang tidak siap. Hubungi administrator server.'
    }
    if (/Stream Errored|Connection Closed|401|logged out|Scan QR|qr|WhatsApp belum terhubung/i.test(raw)) {
        return 'Sesi WhatsApp terputus atau belum tertaut. Silakan pindai ulang QR di tab Pengaturan WA.'
    }
    if (/PIN/i.test(raw)) {
        return raw
    }
    const clean = raw
        .replace(/\(OperationalError\)/gi, '')
        .replace(/^Traceback[\s\S]*$/m, '')
        .trim()
    return clean || 'Terjadi kendala saat memproses permintaan. Silakan coba lagi.'
}

/**
 * Build a concise copy-ready WhatsApp reminder snippet for a single case row (`SC-13`).
 */
export function buildSingleCaseWaSummary(row, context = {}) {
    if (!row) return ''
    const nomor = String(row.nomor_perkara || '-').trim()
    const rawPp = row.staffSummary?.panitera?.[0]?.name || row.pp_name || ''
    const ppFormatted = formatPersonName(rawPp)
    const ppTag = ppFormatted ? `PP: ${ppFormatted}` : ''
    const datePrefix = context.dateLabel ? ` (${context.dateLabel})` : ''
    const isAudit = context.mode === 'audit' || Array.isArray(row.items) || (!row.agenda && !row.sidang_id && Array.isArray(row.findings))

    if (isAudit) {
        const items = Array.isArray(row.items) ? row.items : (Array.isArray(row.findings) ? row.findings : [])
        const lines = items.slice(0, 6).map(item => {
            const label = String(item.ruleLabel || context.ruleLabels?.[item.ruleId] || item.rule || item.ruleId || 'Audit').trim()
            const msg = shortenFindingMessage(item.detail || item.message || item.title || '')
            return `• [${label}] ${msg}`
        })
        if (items.length > 6) lines.push(`• ...dan ${items.length - 6} poin lainnya`)
        return [
            `*Pengingat Audit Perkara ${nomor}*${datePrefix}`,
            ...lines,
            ppTag || null,
            'Mohon tindak lanjutnya di SIPP.'
        ].filter(Boolean).join('\n')
    }

    const jamRaw = String(row.jam_sidang_short || row.jam_sidang || '').trim()
    const jam = jamRaw ? (jamRaw.toUpperCase().includes('WIB') ? jamRaw : `${jamRaw} WIB`) : ''
    const seq = row.urutan || row.sidang_ke
    const ke = seq ? `Sidang ke-${seq}` : ''
    const schedulePart = [ke, jam].filter(Boolean).join(' · ')
    const agenda = String(row.agenda || '').trim()
    const findings = Array.isArray(row.findings) ? row.findings : []
    const lines = findings.length
        ? findings.slice(0, 6).map(f => {
            const label = String(f.ruleLabel || context.ruleLabels?.[f.ruleId] || f.rule || f.ruleId || 'EIS').trim()
            return `• [${label}] ${shortenFindingMessage(f.message || f.detail || '')}`
        })
        : ['• Semua syarat entri sidang telah lengkap']
    return [
        `*Pengingat Entri SIPP — ${nomor}*${datePrefix}`,
        schedulePart ? `Jadwal: ${schedulePart}` : null,
        agenda ? `Agenda: ${agenda}` : null,
        ...lines,
        ppTag || null,
        findings.length ? 'Mohon dilengkapi di SIPP. Terima kasih.' : null
    ].filter(Boolean).join('\n')
}

/**
 * Format live relative check age and stale indicator (>20 min) (`SC-16`).
 */
export function formatRelativeCheckAge(isoTimestamp, nowMs = Date.now()) {
    if (!isoTimestamp) {
        return { label: 'Belum ada pemeriksaan', minutes: null, isStale: false }
    }
    const ts = new Date(isoTimestamp).getTime()
    if (!Number.isFinite(ts)) {
        return { label: 'Belum diketahui', minutes: null, isStale: false }
    }
    const diffMs = Math.max(0, nowMs - ts)
    const minutes = Math.floor(diffMs / 60000)
    const isStale = minutes >= 20
    if (minutes < 1) {
        return { label: 'Baru saja', minutes: 0, isStale: false }
    }
    if (minutes < 60) {
        return { label: `${minutes} mnt lalu`, minutes, isStale }
    }
    const hours = Math.floor(minutes / 60)
    const remMins = minutes % 60
    if (hours < 24) {
        return {
            label: remMins > 0 ? `${hours} jam ${remMins} mnt lalu` : `${hours} jam lalu`,
            minutes,
            isStale
        }
    }
    const days = Math.floor(hours / 24)
    return { label: `${days} hari lalu`, minutes, isStale }
}
