<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Icon from '../Icon.vue'
import SiCepuBotPlanner from './SiCepuBotPlanner.vue'
import SiCepuStaffAvatar from './SiCepuStaffAvatar.vue'
import { resolveOfficialFullName } from '../../lib/judgePhotos'
import { pingWaConnection, requestWaPairingCode } from '../../lib/sicepuApi'
import {
    PRIMARY_BOT_COMMAND_DOCS,
    buildBotCommandsGuideText,
    formatLogStatusMeta,
    formatTimestamp,
    formatWaPhonePreview,
    humanizeOperationalError,
    roleLabel,
    splitPersonNameAndTitles
} from '../../lib/sicepuFormat'
import { useCopyText } from '../../composables/useCopyText'
import { useToast } from '../../composables/useToast'

const props = defineProps({
    overview: { type: Object, default: null },
    waStatus: { type: Object, required: true },
    waBadge: { type: Object, required: true },
    rendererStatus: { type: Object, default: null },
    waGroups: { type: Array, default: () => [] },
    selectedGroupJid: { type: String, default: '' },
    contacts: { type: Array, default: () => [] },
    contactDrafts: { type: Object, required: true },
    configDraft: { type: Object, default: null },
    logs: { type: Array, default: () => [] },
    pinStatus: { type: Object, required: true },
    adminWriteLocked: { type: Boolean, default: false },
    pinBusy: { type: Boolean, default: false },
    waBusy: { type: Boolean, default: false },
    groupsBusy: { type: Boolean, default: false },
    savingConfig: { type: Boolean, default: false },
    syncStaffBusy: { type: Boolean, default: false },
    savingContactId: { type: [Number, String, null], default: null },
    sendBusy: { type: Boolean, default: false },
    sendAdminBusy: { type: Boolean, default: false },
    groupMatchBusy: { type: Boolean, default: false },
    groupMatchResult: { type: Object, default: null },
    savingHolidays: { type: Boolean, default: false },
    snoozes: { type: Array, default: () => [] },
    ruleMeta: { type: Array, default: () => [] },
    auditCategories: { type: Array, default: () => [] },
    auditRuleMeta: { type: Array, default: () => [] },
    contactFocusRequest: { type: Object, default: null },
    settingsTabRequest: { type: Object, default: null }
})

const emit = defineEmits([
    'unlock-pin',
    'lock-pin',
    'set-pin',
    'clear-pin',
    'connect-wa',
    'reconnect-wa',
    'logout-wa',
    'reset-wa-session',
    'load-groups',
    'save-group',
    'test-send',
    'send-admin-test',
    'match-group-members',
    'delete-snooze',
    'sync-staff',
    'create-contact',
    'save-contact',
    'save-contacts-batch',
    'dirty-change',
    'toggle-contact-active',
    'delete-contact',
    'save-config',
    'retry-log',
    'open-holidays',
    'toggle-custom-holiday',
    'open-preview'
])

const toast = useToast()
const { copiedKey, copyText } = useCopyText()

const SUB_TAB_ORDER = ['whatsapp', 'kontak', 'jadwal']
const initialReadyForJadwal = Boolean(props.waStatus?.connected && props.overview?.config?.group_jid)
const subTab = ref(initialReadyForJadwal ? 'jadwal' : 'whatsapp')
const subTabDir = ref('forward')
const subTabsRef = ref(null)
const subTabSlider = ref({ left: 0, width: 0, visible: false })
const subTabSliderGliding = ref(false)
let subGlideTimer = null
let subTabsResizeObserver = null

function triggerSubGlide() {
    if (typeof window === 'undefined') return
    subTabSliderGliding.value = false
    window.clearTimeout(subGlideTimer)
    window.requestAnimationFrame?.(() => {
        subTabSliderGliding.value = true
        subGlideTimer = window.setTimeout(() => {
            subTabSliderGliding.value = false
        }, 230)
    })
}

function setSubTab(nextTab) {
    if (!SUB_TAB_ORDER.includes(nextTab) || nextTab === subTab.value) return
    subTabDir.value = SUB_TAB_ORDER.indexOf(nextTab) < SUB_TAB_ORDER.indexOf(subTab.value) ? 'back' : 'forward'
    subTab.value = nextTab
}

async function syncSubTabSlider() {
    await nextTick()
    const wrap = subTabsRef.value
    if (!wrap) return
    const active = wrap.querySelector('.sc-subtab-btn.is-active')
    if (!active) {
        subTabSlider.value = { left: 0, width: 0, visible: false }
        return
    }
    const nextLeft = active.offsetLeft
    const nextWidth = active.offsetWidth
    const moved = Math.abs(subTabSlider.value.left - nextLeft) > 2
    subTabSlider.value = {
        left: nextLeft,
        width: nextWidth,
        visible: true
    }
    if (moved) triggerSubGlide()
}

const subTabSliderStyle = computed(() => ({
    transform: `translateX(${subTabSlider.value.left}px)`,
    width: `${subTabSlider.value.width}px`,
    opacity: subTabSlider.value.visible ? 1 : 0
}))

const pinInput = ref('')
const rememberPin8h = ref(true)
const pinManage = reactive({ currentPin: '', newPin: '' })

const pingBusy = ref(false)
const pingResult = ref(null)
const pairingPhone = ref('')
const pairingBusy = ref(false)
const pairingResult = ref(null)
const pendingWaDangerAction = ref(null)
const qrCountdown = ref(25)
let qrTimer = null

function refreshQrCountdown() {
    if (props.waStatus?.status !== 'qr' || !props.waStatus?.qrDataUrl) {
        qrCountdown.value = 25
        return
    }
    const baseIso = props.waStatus.qrGeneratedAt || props.waStatus.updatedAt
    const baseMs = baseIso ? Date.parse(baseIso) : Date.now()
    const elapsedSec = Math.max(0, Math.floor((Date.now() - (Number.isFinite(baseMs) ? baseMs : Date.now())) / 1000))
    const rem = 25 - (elapsedSec % 25)
    qrCountdown.value = rem === 0 ? 25 : rem
}

watch(
    () => [props.waStatus?.status, props.waStatus?.qrGeneratedAt, props.waStatus?.qrDataUrl],
    ([status, , qrUrl]) => {
        if (qrTimer) {
            clearInterval(qrTimer)
            qrTimer = null
        }
        if (status === 'qr' && qrUrl) {
            refreshQrCountdown()
            qrTimer = window.setInterval(refreshQrCountdown, 1000)
        } else {
            qrCountdown.value = 25
        }
        if (status !== 'connected') {
            pingResult.value = null
        } else {
            pairingResult.value = null
        }
        if (status === 'connected' || status === 'idle') {
            pendingWaDangerAction.value = null
        }
    },
    { immediate: true }
)

async function handlePingWa() {
    pingBusy.value = true
    try {
        pingResult.value = await pingWaConnection()
        if (pingResult.value?.ok) {
            toast.success(`Koneksi WA aktif (${pingResult.value.latencyMs} ms)`)
        } else {
            toast.warn(pingResult.value?.reason || 'Koneksi WA belum merespons')
        }
    } catch (error) {
        pingResult.value = { ok: false, reason: error.message }
        toast.error(error.message)
    } finally {
        pingBusy.value = false
    }
}

async function handleRequestPairingCode() {
    const cleanPhone = pairingPhone.value.trim()
    if (!cleanPhone) {
        toast.warn('Masukkan nomor WhatsApp bot (mis. 081234567890)')
        return
    }
    pairingBusy.value = true
    try {
        pairingResult.value = await requestWaPairingCode(cleanPhone)
        toast.success(`Kode pairing 8-digit dibuat: ${pairingResult.value.formatted}`)
    } catch (error) {
        toast.error(error.message)
    } finally {
        pairingBusy.value = false
    }
}

const pausedTodayChecked = computed({
    get() {
        const until = String(localConfig.value?.paused_until_date || '').trim()
        const today = String(props.overview?.today || '').trim()
        return Boolean(until && (!today || until >= today))
    },
    set(val) {
        if (!localConfig.value) return
        if (val) {
            const today = String(props.overview?.today || new Date().toISOString().slice(0, 10))
            localConfig.value.paused_until_date = today
        } else {
            localConfig.value.paused_until_date = ''
            localConfig.value.pause_reason = ''
        }
    }
})

function requestWaDanger(action) {
    pendingWaDangerAction.value = action
}

function confirmWaDanger() {
    const action = pendingWaDangerAction.value
    pendingWaDangerAction.value = null
    if (action === 'logout') emit('logout-wa')
    else if (action === 'reset') emit('reset-wa-session')
}

const pairSelections = reactive({})
const pairedPhones = ref(new Set())
const showAllUnmatched = ref(false)

watch(
    () => props.groupMatchResult,
    res => {
        pairedPhones.value = new Set()
        showAllUnmatched.value = false
        for (const key of Object.keys(pairSelections)) delete pairSelections[key]
        for (const u of res?.unmatchedParticipants || []) {
            if (u.suggestedContact?.id) {
                pairSelections[u.phone] = String(u.suggestedContact.id)
            }
        }
    }
)

function pairGroupMember(u) {
    const selection = pairSelections[u.phone] || ''
    if (!selection) return
    if (selection === '__new__') {
        emit('create-contact', {
            role: 'panitera',
            sipp_name: u.waName || `Anggota ${u.phone}`,
            sipp_nip: '',
            phone: u.phone
        })
        pairedPhones.value = new Set([...pairedPhones.value, u.phone])
        return
    }
    const existing = (props.contacts || []).find(c => String(c.id) === String(selection))
    const fallbackContact = existing || { id: selection, sipp_name: u.waName || u.phone }
    emit('save-contact', { contact: fallbackContact, phone: u.phone })
    pairedPhones.value = new Set([...pairedPhones.value, u.phone])
}

const confirmDeleteId = ref(null)
const logStatusFilter = ref('all')
const logSearch = ref('')

const filteredLogs = computed(() => {
    const needle = logSearch.value.trim().toLowerCase()
    return (props.logs || []).filter(log => {
        if (logStatusFilter.value !== 'all' && log.status !== logStatusFilter.value) return false
        if (!needle) return true
        return (
            String(log.slot_label || log.slot_id || '').toLowerCase().includes(needle) ||
            String(log.target_date || '').toLowerCase().includes(needle) ||
            String(log.message_text || '').toLowerCase().includes(needle) ||
            String(log.error || '').toLowerCase().includes(needle)
        )
    })
})

const adminPhonePreview = computed(() => formatWaPhonePreview(localConfig.value?.admin_it_phone || ''))
const newContactPhonePreview = computed(() => formatWaPhonePreview(newContact.phone))
const isConfigDirty = computed(() =>
    Boolean(localConfig.value && props.configDraft && JSON.stringify(localConfig.value) !== JSON.stringify(props.configDraft))
)
const dismissedMissedBanner = ref(false)
const missedSlotsToday = computed(() =>
    Array.isArray(props.overview?.missedSlotsToday) ? props.overview.missedSlotsToday : []
)
const todayActionableCount = computed(() =>
    Number(props.overview?.datesSummary?.today?.caseWithFindings || 0) +
    Number(props.overview?.dailyDeadlines?.totalCount || 0)
)
const showMissedSlotBanner = computed(() =>
    activeBotMode.value === 'auto' &&
    missedSlotsToday.value.length > 0 &&
    !dismissedMissedBanner.value &&
    todayActionableCount.value > 0
)
const primaryMissedSlot = computed(() => missedSlotsToday.value[0] || null)
const nextAutoActionLabel = computed(() => {
    const next = props.overview?.nextAutoAction
    if (next?.summaryText) return next.summaryText
    if (!props.overview?.config?.auto_send_enabled) return 'Auto-WA nonaktif (Mode Pantau)'
    if (!props.overview?.config?.group_jid) return 'Pilih grup WA terlebih dahulu'
    return 'Menunggu jadwal hari kerja'
})
const latestLogBadge = computed(() => {
    const latest = props.logs?.[0]
    if (!latest) return null
    return formatLogStatusMeta(latest)
})
const plannerRefreshKey = computed(() =>
    JSON.stringify([
        props.overview?.config?.auto_send_enabled,
        props.overview?.config?.enabled,
        props.overview?.config?.alarm_deadline_scope,
        props.overview?.config?.catchup_window_minutes,
        props.overview?.config?.paused_until_date,
        props.overview?.config?.custom_holidays,
        props.overview?.config?.slots,
        props.overview?.snapshot?.checkedAt,
        props.overview?.audit?.checkedAt
    ])
)

function discardConfigChanges() {
    if (!props.configDraft) return
    localConfig.value = JSON.parse(JSON.stringify(props.configDraft))
    toast.info('Perubahan pengaturan dibatalkan')
}

function copyCommandChip(item) {
    void copyText(item.cmd, `cmd-${item.cmd}`)
    toast.info(`Perintah "${item.cmd}" disalin — ${item.desc}`)
}

function copyBotGuide() {
    void copyText(buildBotCommandsGuideText(), 'bot-guide')
    toast.success('Panduan lengkap Bot !cepu disalin ke clipboard')
}

const localGroupJid = ref(props.selectedGroupJid || '')
watch(
    () => props.selectedGroupJid,
    val => {
        localGroupJid.value = val || ''
    }
)

const localConfig = ref(props.configDraft ? JSON.parse(JSON.stringify(props.configDraft)) : null)
watch(
    () => props.configDraft,
    val => {
        localConfig.value = val ? JSON.parse(JSON.stringify(val)) : null
    },
    { deep: true }
)

watch(
    () => props.adminWriteLocked,
    locked => {
        if (!locked) {
            pinInput.value = ''
            pinManage.currentPin = ''
            pinManage.newPin = ''
        }
    }
)

const contactRoleFilter = ref('all')
const contactSearch = ref('')
const onlyMissingPhone = ref(false)
const onlyActiveThisMonth = ref(false)
const showManualContactForm = ref(false)
const showBulkImportForm = ref(false)
const bulkImportText = ref('')
const contactSearchInputRef = ref(null)

const suggestedGroup = computed(() => {
    if (props.overview?.config?.group_jid || !Array.isArray(props.waGroups) || props.waGroups.length === 0) return null
    return props.waGroups.find(g => /satgas|sipp|natuna|kepaniteraan|perkara/i.test(String(g?.name || ''))) || null
})

const setupIncomplete = computed(() =>
    !props.waStatus?.connected || !props.overview?.config?.group_jid || !props.overview?.config?.auto_send_enabled
)

const activeStaffNameSet = computed(() => {
    const names = new Set()
    for (const h of props.overview?.snapshot?.hearings || []) {
        for (const p of [...(h.staffSummary?.panitera || []), ...(h.staffSummary?.jurusita || []), ...(h.staffSummary?.hakim || [])]) {
            if (p?.name) names.add(splitPersonNameAndTitles(p.name).main.toLowerCase())
        }
    }
    for (const s of props.overview?.staffCompliance || []) {
        if ((s?.totalCases || 0) > 0 && s?.name) names.add(splitPersonNameAndTitles(s.name).main.toLowerCase())
    }
    return names
})

const bulkImportMatches = computed(() => {
    const rawLines = String(bulkImportText.value || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    const matched = []
    const seenIds = new Set()
    for (const line of rawLines) {
        const phoneMatch = /(?:\+?62|0)8[\d\s-]{7,14}/.exec(line)
        if (!phoneMatch) continue
        const phone = normalizePastedPhone(phoneMatch[0])
        if (!phone || phone.length < 10) continue
        const namePart = line.slice(0, phoneMatch.index).replace(/[-:,\t;|]+$/g, '').trim().toLowerCase()
        if (!namePart) continue
        const contact = (props.contacts || []).find(c => {
            if (seenIds.has(c.id)) return false
            const full = String(c.sipp_name || '').toLowerCase()
            const main = splitPersonNameAndTitles(c.sipp_name || '').main.toLowerCase()
            return full.includes(namePart) || main.includes(namePart) || namePart.includes(main)
        })
        if (contact) {
            seenIds.add(contact.id)
            matched.push({ id: contact.id, name: contact.sipp_name, phone })
        }
    }
    return matched
})

function applyBulkImport() {
    if (!bulkImportMatches.value.length) {
        toast.warn('Belum ada baris Nama + No WA yang cocok dengan Kontak Pegawai')
        return
    }
    emit('save-contacts-batch', bulkImportMatches.value.map(m => ({ id: m.id, phone: m.phone })))
    bulkImportText.value = ''
    showBulkImportForm.value = false
}

watch(
    () => props.contactFocusRequest,
    async req => {
        if (!req || req.query == null) return
        setSubTab('kontak')
        contactRoleFilter.value = 'all'
        onlyMissingPhone.value = false
        contactSearch.value = req.query
        await nextTick()
        contactSearchInputRef.value?.focus()
    },
    { immediate: true }
)

watch(
    () => props.settingsTabRequest,
    req => {
        if (req?.subTab && SUB_TAB_ORDER.includes(req.subTab)) {
            setSubTab(req.subTab)
        }
    },
    { immediate: true }
)

watch([subTab, () => props.contacts?.length], () => {
    void syncSubTabSlider()
})

onMounted(() => {
    void syncSubTabSlider()
    if (typeof ResizeObserver !== 'undefined' && subTabsRef.value) {
        subTabsResizeObserver = new ResizeObserver(() => { void syncSubTabSlider() })
        subTabsResizeObserver.observe(subTabsRef.value)
    }
})

onBeforeUnmount(() => {
    subTabsResizeObserver?.disconnect()
    if (typeof window !== 'undefined') window.clearTimeout(subGlideTimer)
    if (qrTimer) clearInterval(qrTimer)
    emit('dirty-change', false)
})
const newContact = reactive({ role: 'panitera', sipp_name: '', sipp_nip: '', phone: '' })
const newSlot = reactive({ time: '15:30', label: 'Pengingat Sore', scope: 'sidang_and_bht', enabled: true })
const expandedLogId = ref(null)

const missingPhoneCount = computed(() => (props.contacts || []).filter(c => !String(c.phone || '').trim()).length)

function isContactDirty(contact) {
    return String(props.contactDrafts?.[contact.id] ?? '').trim() !== String(contact.phone || '').trim()
}

const dirtyContacts = computed(() => (props.contacts || []).filter(c => isContactDirty(c)))

const isAnySettingsDirty = computed(() =>
    Boolean(
        isConfigDirty.value ||
        dirtyContacts.value.length > 0 ||
        localGroupJid.value !== (props.selectedGroupJid || '')
    )
)

watch(
    isAnySettingsDirty,
    dirty => {
        emit('dirty-change', Boolean(dirty))
    },
    { immediate: true }
)

function normalizePastedPhone(raw) {
    const stripped = String(raw || '')
        .replace(/[\u200B-\u200D\uFEFF\u202A-\u202E]/g, '')
        .replace(/[^\d+]/g, '')
    if (!stripped) return ''
    if (stripped.startsWith('+62')) return `0${stripped.slice(3)}`
    if (stripped.startsWith('62') && stripped.length >= 10) return `0${stripped.slice(2)}`
    return stripped
}

function onPasteContactPhone(contactId, event) {
    const pasted = event?.clipboardData?.getData('text') ?? ''
    const cleaned = normalizePastedPhone(pasted)
    if (cleaned) {
        props.contactDrafts[contactId] = cleaned
    }
}

function discardContactChanges() {
    for (const c of props.contacts || []) {
        props.contactDrafts[c.id] = c.phone || ''
    }
    toast.info('Perubahan nomor kontak dibatalkan')
}

function submitBatchContacts() {
    if (!dirtyContacts.value.length) return
    const updates = dirtyContacts.value.map(c => ({
        id: c.id,
        phone: props.contactDrafts?.[c.id] ?? ''
    }))
    emit('save-contacts-batch', updates)
}

const filteredContacts = computed(() => {
    const needle = contactSearch.value.trim().toLowerCase()
    const hasActiveData = activeStaffNameSet.value.size > 0
    return (props.contacts || []).filter(c => {
        if (contactRoleFilter.value !== 'all' && c.role !== contactRoleFilter.value) return false
        if (onlyMissingPhone.value && String(c.phone || '').trim()) return false
        if (onlyActiveThisMonth.value && hasActiveData) {
            const mainLower = splitPersonNameAndTitles(c.sipp_name || '').main.toLowerCase()
            if (!activeStaffNameSet.value.has(mainLower)) return false
        }
        if (!needle) return true
        return (
            String(c.sipp_name || '').toLowerCase().includes(needle) ||
            String(c.sipp_nip || '').toLowerCase().includes(needle) ||
            String(c.phone || '').toLowerCase().includes(needle)
        )
    })
})

function submitUnlockPin() {
    const pin = pinInput.value.trim()
    if (!pin) {
        toast.warn('Masukkan PIN Admin terlebih dahulu')
        return
    }
    emit('unlock-pin', { pin, remember8h: rememberPin8h.value })
}

function submitSetPin() {
    const cleanNew = pinManage.newPin.trim()
    if (cleanNew.length < 4) {
        toast.warn('PIN minimal 4 karakter')
        return
    }
    emit('set-pin', { currentPin: pinManage.currentPin, newPin: cleanNew })
}

function submitCreateContact() {
    if (!newContact.sipp_name.trim()) {
        toast.warn('Nama pegawai wajib diisi')
        return
    }
    emit('create-contact', { ...newContact })
    newContact.sipp_name = ''
    newContact.sipp_nip = ''
    newContact.phone = ''
}

function addSlot() {
    if (!localConfig.value) return
    const time = newSlot.time.trim()
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        toast.warn('Format jam slot harus HH:MM (mis. 15:30)')
        return
    }
    localConfig.value.slots.push({
        id: `slot-${time.replace(':', '')}-${Date.now()}`,
        time,
        label: newSlot.label.trim() || `Alarm ${time}`,
        scope: newSlot.scope,
        enabled: true
    })
}

function removeSlot(index) {
    if (!localConfig.value) return
    localConfig.value.slots.splice(index, 1)
}

const STANDARD_TWO_SLOTS = [
    { id: 'slot-0800-bht', time: '08:00', label: 'Pengingat Pagi (Sidang, BHT & Inzage)', scope: 'sidang_and_bht', enabled: true },
    { id: 'slot-1500-sore', time: '15:00', label: 'Pengingat Sore (Jika Belum Tuntas)', scope: 'sidang_and_bht', enabled: true }
]

const SLOT_SCOPE_OPTIONS = [
    { value: 'sidang_and_bht', label: 'Sidang, BHT & Inzage (Standar)' },
    { value: 'today', label: 'Sidang Hari Ini Saja' },
    { value: 'bht_morning', label: 'BHT & Inzage Saja' },
    { value: 'weekly_recap', label: 'Rekap Mingguan (Jumat)' }
]

function isKnownSlotScope(scope) {
    return SLOT_SCOPE_OPTIONS.some(opt => opt.value === scope)
}

const isStandardTwoSlots = computed(() => {
    const slots = localConfig.value?.slots || []
    if (slots.length !== 2) return false
    const times = slots.map(s => `${s.time}:${s.scope}:${s.enabled !== false ? '1' : '0'}`).sort()
    return times[0] === '08:00:sidang_and_bht:1' && times[1] === '15:00:sidang_and_bht:1'
})

const activeBotMode = computed(() => {
    const cfg = localConfig.value
    if (!cfg || !cfg.auto_send_enabled) return 'manual'
    return 'auto'
})

const ALARM_DEADLINE_OPTIONS = [
    {
        value: 'due_today_only',
        label: 'Tepat Hari Ini Saja',
        hint: 'Standar: WA otomatis & tab Sidang & BHT Hari Ini hanya menampilkan tenggat yang jatuh tepat pada tanggal hari ini. Data lewat/mendatang tetap bisa dicek lewat tab Audit atau !cepu inzage.'
    },
    {
        value: 'due_and_overdue',
        label: 'Hari Ini & Lewat',
        hint: 'Sertakan juga BHT, Inzage, Tahanan & Minutasi yang sudah lewat tenggat. Tenggat yang masih jauh hari tetap disembunyikan dari WA otomatis.'
    },
    {
        value: 'all',
        label: 'Semua Aktif',
        hint: 'Sertakan semua tenggat aktif termasuk yang masih beberapa hari ke depan (beserta info tenggat besok).'
    }
]

const currentDeadlineScope = computed(() => localConfig.value?.alarm_deadline_scope || 'due_today_only')
const currentDeadlineHint = computed(() =>
    ALARM_DEADLINE_OPTIONS.find(o => o.value === currentDeadlineScope.value)?.hint || ALARM_DEADLINE_OPTIONS[0].hint
)

function setAlarmDeadlineScope(value) {
    if (!localConfig.value) return
    localConfig.value.alarm_deadline_scope = value
    if (!props.adminWriteLocked) {
        emit('save-config', { alarm_deadline_scope: value })
    }
}

function applyStandardSlots() {
    if (!localConfig.value) return
    localConfig.value.slots = STANDARD_TWO_SLOTS.map(s => ({ ...s }))
    localConfig.value.wa_format = 'image'
    localConfig.value.alarm_deadline_scope = 'due_today_only'
    localConfig.value.only_after_hearing_time = false
    localConfig.value.send_clean_summary = false
    localConfig.value.notify_all_clear = true
    toast.info('Jadwal disetel ke standar 08:00 & 15:00 — klik Simpan Pengaturan')
}

function setBotMode(mode) {
    if (!localConfig.value) return
    const patch = {
        enabled: true,
        auto_send_enabled: mode === 'auto',
        bot_commands_enabled: true
    }
    if (mode === 'auto') {
        localConfig.value.enabled = true
        localConfig.value.auto_send_enabled = true
        localConfig.value.wa_format = 'image'
        localConfig.value.only_after_hearing_time = false
        localConfig.value.send_clean_summary = false
        localConfig.value.notify_all_clear = true
        localConfig.value.bot_commands_enabled = true
        patch.wa_format = 'image'
        patch.only_after_hearing_time = false
        patch.send_clean_summary = false
        patch.notify_all_clear = true
        if (!Array.isArray(localConfig.value.slots) || localConfig.value.slots.length === 0) {
            localConfig.value.slots = STANDARD_TWO_SLOTS.map(s => ({ ...s }))
            patch.slots = localConfig.value.slots
        } else {
            localConfig.value.slots = localConfig.value.slots.map(s =>
                s?.id === 'slot-0800-bht' && s.scope === 'today'
                    ? { ...s, scope: 'sidang_and_bht' }
                    : s
            )
            patch.slots = localConfig.value.slots
        }
        dismissedMissedBanner.value = false
    } else {
        localConfig.value.enabled = true
        localConfig.value.auto_send_enabled = false
        localConfig.value.bot_commands_enabled = true
    }
    if (!props.adminWriteLocked) {
        emit('save-config', patch)
    } else {
        toast.info('Buka kunci PIN Admin agar perubahan mode tersimpan')
    }
}

function toggleTagRole(role) {
    if (!localConfig.value) return
    const list = new Set(localConfig.value.tag_roles || [])
    if (list.has(role)) list.delete(role)
    else list.add(role)
    localConfig.value.tag_roles = Array.from(list)
}

function toggleCategoryAuditRules(categoryId, value) {
    if (!localConfig.value?.audit_rules) return
    for (const rule of props.auditRuleMeta) {
        if (rule.categoryId === categoryId) {
            localConfig.value.audit_rules[rule.id] = value
        }
    }
}
</script>

<template>
    <div class="sc-panel">
        <!-- Slim 1-Line PIN Admin Lock Bar -->
        <div
            class="sc-pin-bar"
            :class="adminWriteLocked ? 'is-locked' : pinStatus.configured ? 'is-unlocked' : 'is-unset'"
        >
            <template v-if="adminWriteLocked">
                <div class="sc-pin-label">
                    <Icon name="settings" :size="15" />
                    <strong>Pengaturan WA terkunci</strong>
                    <span class="sc-meta-line">Masukkan PIN Admin untuk mengubah pengaturan atau kirim manual</span>
                </div>
                <div class="sc-inline-form">
                    <input
                        v-model="pinInput"
                        type="password"
                        class="sc-input sc-pin-input"
                        placeholder="PIN Admin"
                        aria-label="PIN Admin"
                        @keyup.enter="submitUnlockPin"
                    />
                    <label class="sc-pin-remember" title="Simpan kunci di browser ini selama 8 jam">
                        <input v-model="rememberPin8h" type="checkbox" />
                        <span>Ingat 8 jam</span>
                    </label>
                    <button type="button" class="sc-btn sc-btn-primary" :disabled="pinBusy" @click="submitUnlockPin">
                        Buka Kunci
                    </button>
                </div>
            </template>
            <template v-else-if="pinStatus.configured">
                <div class="sc-pin-label">
                    <Icon name="check" :size="15" />
                    <strong>Mode Admin terbuka</strong>
                    <span class="sc-meta-line">· Pengaturan WA, kontak, jadwal, dan kirim manual aktif</span>
                </div>
                <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('lock-pin')">
                    Kunci Kembali
                </button>
            </template>
            <template v-else>
                <div class="sc-pin-label">
                    <Icon name="settings" :size="15" />
                    <strong>Belum ada PIN Admin Bot WA</strong>
                    <span class="sc-meta-line">· Disarankan pasang PIN (min. 4 karakter)</span>
                </div>
                <div class="sc-inline-form">
                    <input
                        v-model="pinManage.newPin"
                        type="password"
                        class="sc-input sc-pin-input"
                        placeholder="Buat PIN baru"
                        aria-label="Buat PIN baru"
                        @keyup.enter="submitSetPin"
                    />
                    <button type="button" class="sc-btn sc-btn-primary" :disabled="pinBusy" @click="submitSetPin">
                        Pasang PIN
                    </button>
                </div>
            </template>
        </div>

        <!-- Compact 3-Step Auto-Hiding Setup Wizard (#1) -->
        <div v-if="setupIncomplete" class="sc-setup-wizard" aria-label="Langkah cepat aktifkan Bot WA">
            <span class="sc-wizard-title">Setup Cepat:</span>
            <button type="button" class="sc-wizard-step" :class="waStatus.connected ? 'is-done' : 'is-next'" @click="setSubTab('whatsapp')">
                <span>{{ waStatus.connected ? '✓' : '1' }}</span>
                <span>Scan QR WA</span>
            </button>
            <span class="sc-wizard-sep" aria-hidden="true">→</span>
            <button type="button" class="sc-wizard-step" :class="overview?.config?.group_jid ? 'is-done' : (waStatus.connected ? 'is-next' : '')" @click="setSubTab('whatsapp')">
                <span>{{ overview?.config?.group_jid ? '✓' : '2' }}</span>
                <span>Pilih Grup</span>
            </button>
            <span class="sc-wizard-sep" aria-hidden="true">→</span>
            <button type="button" class="sc-wizard-step" :class="overview?.config?.auto_send_enabled ? 'is-done' : (waStatus.connected && overview?.config?.group_jid ? 'is-next' : '')" @click="setSubTab('jadwal')">
                <span>{{ overview?.config?.auto_send_enabled ? '✓' : '3' }}</span>
                <span>Aktifkan Otomatis</span>
            </button>
        </div>

        <!-- Compact 3-Lamp Readiness Strip + Live Next Auto Action (#15, #17) -->
        <div class="sc-readiness-strip" aria-label="Ringkasan kesiapan Bot WA">
            <div class="sc-readiness-lamps">
                <button type="button" class="sc-readiness-pill" :class="waStatus.connected ? 'is-ok' : 'is-off'" @click="setSubTab('whatsapp')">
                    <span class="sc-dot" aria-hidden="true" />
                    {{ waStatus.connected ? 'WA Terhubung ✓' : 'WA Belum Aktif' }}
                </button>
                <button type="button" class="sc-readiness-pill" :class="overview?.config?.group_jid ? 'is-ok' : 'is-off'" @click="setSubTab('whatsapp')">
                    <span class="sc-dot" aria-hidden="true" />
                    {{ overview?.config?.group_jid ? 'Grup Dipilih ✓' : 'Grup Belum Dipilih' }}
                </button>
                <button type="button" class="sc-readiness-pill" :class="overview?.config?.auto_send_enabled ? 'is-ok' : 'is-warn'" @click="setSubTab('jadwal')">
                    <span class="sc-dot" aria-hidden="true" />
                    {{ overview?.config?.auto_send_enabled ? 'Auto-Kirim Aktif ✓' : 'Mode Pantau' }}
                </button>
                <button type="button" class="sc-readiness-pill" :class="(overview?.contactsReadyCount ?? 0) > 0 ? 'is-ok' : 'is-off'" @click="setSubTab('kontak')">
                    <span>Kontak {{ overview?.contactsReadyCount ?? 0 }}/{{ overview?.contactsCount ?? 0 }}</span>
                </button>
            </div>
            <div class="sc-readiness-next">
                <span class="sc-meta-line">Berikutnya:</span>
                <strong>{{ nextAutoActionLabel }}</strong>
            </div>
        </div>

        <!-- 3 Consolidated Admin Sub-Tabs with sliding indicator -->
        <div ref="subTabsRef" class="sc-subtabs" role="tablist" aria-label="Submenu Pengaturan WA">
            <span class="sc-subtab-slider" :class="{ 'is-gliding': subTabSliderGliding }" :style="subTabSliderStyle" aria-hidden="true" />
            <button
                type="button"
                role="tab"
                class="sc-pill sc-subtab-btn"
                :class="{ 'is-active': subTab === 'whatsapp' }"
                :aria-selected="subTab === 'whatsapp'"
                @click="setSubTab('whatsapp')"
            >
                <span class="sc-subtab-dot" :class="waStatus.connected && overview?.config?.group_jid ? 'is-ok' : 'is-pending'" aria-hidden="true" />
                WhatsApp &amp; Grup
            </button>
            <button
                type="button"
                role="tab"
                class="sc-pill sc-subtab-btn"
                :class="{ 'is-active': subTab === 'kontak' }"
                :aria-selected="subTab === 'kontak'"
                @click="setSubTab('kontak')"
            >
                <span class="sc-subtab-dot" :class="(overview?.contactsReadyCount ?? 0) > 0 ? 'is-ok' : 'is-pending'" aria-hidden="true" />
                Kontak Pegawai ({{ overview?.contactsReadyCount ?? 0 }}/{{ overview?.contactsCount ?? 0 }})
            </button>
            <button
                type="button"
                role="tab"
                class="sc-pill sc-subtab-btn"
                :class="{ 'is-active': subTab === 'jadwal' }"
                :aria-selected="subTab === 'jadwal'"
                @click="setSubTab('jadwal')"
            >
                Jadwal &amp; Riwayat
                <span v-if="isConfigDirty" class="sc-dirty-dot" title="Ada perubahan belum disimpan" />
            </button>
        </div>

        <!-- SUBTAB 1: WHATSAPP & GRUP -->
        <Transition :name="subTabDir === 'back' ? 'sc-p3-wipe-back' : 'sc-p3-wipe'" mode="out-in">
        <div v-if="subTab === 'whatsapp'" key="whatsapp" class="sc-panel">
            <div class="sc-two-col">
            <section class="sc-card">
                <h2 class="sc-card-title">Koneksi WhatsApp (Self-Hosted)</h2>
                <div class="sc-wa-box">
                    <div class="sc-wa-meta">
                        <div class="sc-wa-meta-row">
                            <span>Status: <strong>{{ waBadge.label }}</strong></span>
                            <span v-if="waStatus.connected" class="sc-wa-handshake-pill">✓ Tertaut</span>
                        </div>
                        <div v-if="waStatus.me?.phone">Nomor aktif: <strong>+{{ waStatus.me.phone }}</strong> ({{ waStatus.me.name || 'Bot Si Cepu' }})</div>
                        <div v-if="waStatus.connected && waStatus.connectedAt" class="sc-meta-line">
                            Terhubung sejak {{ formatTimestamp(waStatus.connectedAt) }}
                        </div>
                        <div v-if="waStatus.lastError" class="sc-error-text">{{ humanizeOperationalError(waStatus.lastError) }}</div>
                    </div>

                    <div
                        v-if="overview?.groupMembershipError"
                        class="sc-wa-conflict-banner"
                    >
                        <strong>Akses Grup Tujuan Bermasalah</strong>
                        <p class="sc-meta-line">{{ overview.groupMembershipError }}. Pastikan bot masih menjadi anggota grup yang dipilih.</p>
                    </div>

                    <div
                        v-if="waStatus.sessionConflict || waStatus.disconnectCode === 440 || waStatus.disconnectCode === 401"
                        class="sc-wa-conflict-banner"
                    >
                        <strong>Sesi WhatsApp Tertimpa / Logout ({{ waStatus.disconnectCode || 'Konflik' }})</strong>
                        <p class="sc-meta-line">
                            Sesi lama dihentikan oleh perangkat lain atau server WhatsApp. Reset sesi untuk menghapus kredensial lama dan memunculkan QR baru.
                        </p>
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-danger"
                            :disabled="waBusy || adminWriteLocked"
                            @click="emit('reset-wa-session')"
                        >
                            {{ waBusy ? 'Mereset Sesi…' : 'Reset Sesi & Scan QR Ulang' }}
                        </button>
                    </div>

                    <div v-if="waStatus.status === 'qr' && waStatus.qrDataUrl" class="sc-qr-wrap">
                        <div class="sc-qr-viewfinder">
                            <img :src="waStatus.qrDataUrl" alt="QR Code WhatsApp Si Cepu" class="sc-qr-img" />
                            <span class="sc-qr-corner is-tl" aria-hidden="true" />
                            <span class="sc-qr-corner is-tr" aria-hidden="true" />
                            <span class="sc-qr-corner is-bl" aria-hidden="true" />
                            <span class="sc-qr-corner is-br" aria-hidden="true" />
                            <span class="sc-qr-laser" aria-hidden="true" />
                        </div>
                        <div class="sc-qr-timer-row">
                            <span class="sc-meta-line">Rotasi QR ~<strong>{{ qrCountdown }}d</strong> · Perangkat Tertaut</span>
                            <div class="sc-qr-timer-track">
                                <div class="sc-qr-timer-fill" :style="{ width: `${Math.round((qrCountdown / 25) * 100)}%` }" />
                            </div>
                        </div>
                    </div>

                    <div class="sc-btn-row">
                        <button
                            v-if="!waStatus.connected"
                            type="button"
                            class="sc-btn sc-btn-primary"
                            :disabled="waBusy || adminWriteLocked"
                            @click="emit('connect-wa')"
                        >
                            {{ waBusy ? 'Menyiapkan QR…' : 'Hubungkan / Tampilkan QR' }}
                        </button>
                        <button
                            v-if="waStatus.hasSession"
                            type="button"
                            class="sc-btn sc-btn-ghost"
                            :disabled="waBusy || adminWriteLocked"
                            title="Sambung ulang koneksi tanpa menghapus sesi atau scan QR ulang"
                            @click="emit('reconnect-wa')"
                        >
                            Sambung Ulang (Tanpa Scan QR)
                        </button>
                        <button
                            v-if="(waStatus.hasSession && !waStatus.connected) && !waStatus.sessionConflict"
                            type="button"
                            class="sc-btn sc-btn-ghost"
                            :disabled="waBusy || adminWriteLocked"
                            @click="requestWaDanger('reset')"
                        >
                            Reset Sesi &amp; Scan QR Ulang
                        </button>
                        <button
                            v-if="waStatus.connected || waStatus.hasSession"
                            type="button"
                            class="sc-btn sc-btn-danger"
                            :disabled="waBusy || adminWriteLocked"
                            @click="requestWaDanger('logout')"
                        >
                            Putuskan &amp; Ganti Nomor
                        </button>
                    </div>

                    <Transition name="sc-p3-drawer">
                        <div v-if="pendingWaDangerAction" class="sc-confirm-inline">
                            <span>
                                {{
                                    pendingWaDangerAction === 'logout'
                                        ? 'Putuskan koneksi WhatsApp dan hapus perangkat tertaut saat ini?'
                                        : 'Reset kredensial sesi lama dan buat kode QR baru?'
                                }}
                            </span>
                            <div class="sc-btn-row">
                                <button type="button" class="sc-btn sc-btn-sm sc-btn-danger" :disabled="waBusy" @click="confirmWaDanger">
                                    {{ waBusy ? 'Memproses…' : 'Ya, Lanjutkan' }}
                                </button>
                                <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="pendingWaDangerAction = null">
                                    Batal
                                </button>
                            </div>
                        </div>
                    </Transition>
                </div>
            </section>

            <section class="sc-card">
                <h2 class="sc-card-title">Grup Tujuan (SATGAS SIPP)</h2>
                <div class="sc-form-stack">
                    <div v-if="suggestedGroup" class="sc-group-suggest-bar">
                        <span>Disarankan: <strong>{{ suggestedGroup.name }}</strong> ({{ suggestedGroup.participantCount }} anggota)</span>
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-primary"
                            :disabled="savingConfig || adminWriteLocked"
                            @click="localGroupJid = suggestedGroup.jid; emit('save-group', suggestedGroup.jid)"
                        >
                            Pakai Grup Ini
                        </button>
                    </div>
                    <label class="sc-field">
                        <span>Pilih Grup WhatsApp</span>
                        <div class="sc-inline-form">
                            <select
                                v-model="localGroupJid"
                                class="sc-input sc-grow-select"
                                :disabled="adminWriteLocked || (!waStatus.connected && waGroups.length === 0)"
                            >
                                <option value="">-- Pilih Grup SATGAS SIPP --</option>
                                <option
                                    v-if="localGroupJid && !waGroups.some(g => g.jid === localGroupJid)"
                                    :value="localGroupJid"
                                >
                                    {{ overview?.config?.group_name || localGroupJid }} (tersimpan)
                                </option>
                                <option v-for="g in waGroups" :key="g.jid" :value="g.jid">
                                    {{ g.name }} ({{ g.participantCount }} anggota)
                                </option>
                            </select>
                            <button
                                type="button"
                                class="sc-btn sc-btn-ghost sc-btn-icon"
                                :disabled="!waStatus.connected || groupsBusy || adminWriteLocked"
                                aria-label="Muat daftar grup WA"
                                title="Muat ulang daftar grup WA"
                                @click="emit('load-groups')"
                            >
                                <Icon name="refresh" :size="15" :class="{ 'is-spinning': groupsBusy }" />
                            </button>
                            <button
                                type="button"
                                class="sc-btn"
                                :class="localGroupJid && localGroupJid !== (overview?.config?.group_jid || '') ? 'sc-btn-primary' : 'sc-btn-ghost'"
                                :disabled="savingConfig || !localGroupJid || localGroupJid === (overview?.config?.group_jid || '') || adminWriteLocked"
                                @click="emit('save-group', localGroupJid)"
                            >
                                {{ localGroupJid && localGroupJid === (overview?.config?.group_jid || '') ? 'Tersimpan' : 'Simpan Grup' }}
                            </button>
                        </div>
                    </label>

                    <div class="sc-btn-row">
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            :disabled="!waStatus.connected || !(localGroupJid || overview?.config?.group_jid) || groupMatchBusy || adminWriteLocked"
                            @click="emit('match-group-members', localGroupJid || overview?.config?.group_jid)"
                        >
                            {{ groupMatchBusy ? 'Mencocokkan…' : 'Cocokkan Anggota Grup' }}
                        </button>
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            :disabled="!waStatus.connected || !overview?.config?.group_jid || sendBusy || adminWriteLocked"
                            @click="emit('test-send')"
                        >
                            {{ sendBusy ? 'Mengirim…' : 'Kirim Pesan Tes' }}
                        </button>
                    </div>

                    <div v-if="groupMatchResult" class="sc-match-box sc-mt">
                        <div class="sc-meta-line">
                            <strong>Hasil Pencocokan Grup:</strong> {{ groupMatchResult.matchedCount }}/{{ groupMatchResult.totalParticipants }} anggota grup sudah cocok dengan Kontak Pegawai.
                        </div>
                        <div v-if="groupMatchResult.unmatchedParticipants?.length" class="sc-pair-list sc-mt-xs">
                            <div class="sc-meta-line">
                                Pasangkan anggota grup yang belum terdaftar langsung ke Kontak Pegawai ({{ groupMatchResult.unmatchedParticipants.length }}):
                            </div>
                            <div
                                v-for="u in (showAllUnmatched ? groupMatchResult.unmatchedParticipants : groupMatchResult.unmatchedParticipants.slice(0, 8))"
                                :key="u.phone"
                                class="sc-pair-row"
                            >
                                <div class="sc-pair-info">
                                    <strong class="sc-mono">+{{ u.phone }}</strong>
                                    <span class="sc-meta-line">{{ u.waName || 'Tanpa nama profil' }}</span>
                                </div>
                                <div v-if="pairedPhones.has(u.phone)" class="sc-badge is-success">Tersimpan ✓</div>
                                <div v-else class="sc-pair-actions">
                                    <select
                                        v-model="pairSelections[u.phone]"
                                        class="sc-input sc-pair-select"
                                        :aria-label="`Pasangkan ${u.phone} ke pegawai`"
                                        :disabled="adminWriteLocked"
                                    >
                                        <option value="">-- Pilih pegawai --</option>
                                        <option
                                            v-for="cw in groupMatchResult.contactsWithoutPhone || []"
                                            :key="cw.id"
                                            :value="String(cw.id)"
                                        >
                                            {{ cw.sipp_name }} ({{ roleLabel(cw.role) }})<template v-if="u.suggestedContact?.id === cw.id"> ★ Cocok nama</template>
                                        </option>
                                        <option value="__new__">+ Buat kontak baru ({{ u.waName || u.phone }})</option>
                                    </select>
                                    <button
                                        type="button"
                                        class="sc-btn sc-btn-sm sc-btn-primary"
                                        :disabled="adminWriteLocked || !pairSelections[u.phone]"
                                        @click="pairGroupMember(u)"
                                    >
                                        Pasangkan
                                    </button>
                                </div>
                            </div>
                            <button
                                v-if="groupMatchResult.unmatchedParticipants.length > 8"
                                type="button"
                                class="sc-btn sc-btn-sm sc-btn-ghost"
                                @click="showAllUnmatched = !showAllUnmatched"
                            >
                                {{ showAllUnmatched ? 'Ringkas daftar (8 pertama)' : `Tampilkan semua (${groupMatchResult.unmatchedParticipants.length})` }}
                            </button>
                        </div>
                        <div v-if="groupMatchResult.contactsWithoutPhone?.length" class="sc-meta-line sc-mt-xs">
                            Pegawai SIPP tanpa nomor WA: {{ groupMatchResult.contactsWithoutPhone.length }} orang.
                        </div>
                    </div>
                </div>
            </section>
            </div>

            <!-- Decluttered Technical & Diagnostic Drawer (#13) -->
            <details class="sc-card sc-custom-drawer sc-mt">
                <summary class="sc-custom-drawer-summary">
                    <span>Opsi Teknis &amp; Diagnostik</span>
                    <span class="sc-meta-line">Ping · Kode Pairing 8-Digit · Admin IT · Renderer PNG</span>
                </summary>
                <div class="sc-two-col sc-mt">
                    <div class="sc-form-stack">
                        <div class="sc-wa-meta-row">
                            <span
                                v-if="rendererStatus"
                                class="sc-renderer-pill"
                                :class="rendererStatus.ready ? 'is-ready' : 'is-fallback'"
                                :title="rendererStatus.error || 'Engine SVG + @resvg/resvg-wasm'"
                            >
                                {{ rendererStatus.ready ? `Renderer PNG: WASM Siap (${rendererStatus.fontsLoaded || 0} font)` : 'Renderer: Fallback Teks' }}
                            </span>
                            <button
                                v-if="waStatus.connected"
                                type="button"
                                class="sc-btn sc-btn-sm sc-btn-ghost"
                                :disabled="pingBusy || adminWriteLocked"
                                @click="handlePingWa"
                            >
                                <Icon name="activity" :size="14" :class="{ 'is-spinning': pingBusy }" />
                                <span>{{ pingBusy ? 'Memeriksa…' : 'Cek Koneksi (Ping)' }}</span>
                            </button>
                        </div>
                        <div v-if="pingResult" class="sc-meta-line" :class="pingResult.ok ? 'is-phone-valid' : 'is-phone-invalid'">
                            {{ pingResult.ok ? `Ping aktif · ${pingResult.latencyMs} ms` : `Ping gagal: ${pingResult.reason}` }}
                        </div>

                        <div v-if="!waStatus.connected" class="sc-form-stack sc-mt-xs">
                            <strong class="sc-card-subtitle">Tautkan via Kode 8-Digit (tanpa scan QR)</strong>
                            <span class="sc-meta-line">Masukkan nomor WA bot, lalu input kodenya di WA: <em>Perangkat Tertaut → Tautkan dengan nomor telepon</em>.</span>
                            <div class="sc-inline-form">
                                <input
                                    v-model="pairingPhone"
                                    type="tel"
                                    class="sc-input sc-grow-select"
                                    placeholder="081234567890"
                                    :disabled="adminWriteLocked || pairingBusy"
                                    @keyup.enter="handleRequestPairingCode"
                                />
                                <button
                                    type="button"
                                    class="sc-btn sc-btn-sm sc-btn-primary"
                                    :disabled="adminWriteLocked || pairingBusy"
                                    @click="handleRequestPairingCode"
                                >
                                    {{ pairingBusy ? 'Meminta…' : 'Buat Kode 8-Digit' }}
                                </button>
                            </div>
                            <div v-if="pairingResult?.formatted || waStatus.pairingCode" class="sc-confirm-inline">
                                <span>Kode pairing aktif:</span>
                                <strong class="sc-mono" style="font-size: 1.25rem; letter-spacing: 0.14em;">{{ pairingResult?.formatted || waStatus.pairingCode }}</strong>
                            </div>
                        </div>
                    </div>

                    <div v-if="localConfig" class="sc-admin-health-box">
                        <h3 class="sc-card-subtitle">Nomor WA Admin IT &amp; Tes Dry-Run Pribadi</h3>
                        <p class="sc-meta-line">
                            Untuk laporan kesehatan sistem dan tombol <strong>Tes DM Admin</strong> tanpa mengganggu grup SATGAS.
                        </p>
                        <div class="sc-inline-form sc-mt-xs">
                            <input
                                v-model="localConfig.admin_it_phone"
                                type="tel"
                                class="sc-input"
                                placeholder="Contoh: 081234567890"
                                :disabled="adminWriteLocked"
                            />
                            <button
                                v-if="(localConfig.admin_it_phone || '') !== (overview?.config?.admin_it_phone || '')"
                                type="button"
                                class="sc-btn sc-btn-sm sc-btn-primary"
                                :disabled="savingConfig || adminWriteLocked"
                                @click="emit('save-config', { admin_it_phone: localConfig.admin_it_phone })"
                            >
                                Simpan No. Admin
                            </button>
                            <button
                                type="button"
                                class="sc-btn sc-btn-sm sc-btn-ghost"
                                :disabled="!waStatus.connected || !localConfig.admin_it_phone || sendAdminBusy || adminWriteLocked"
                                @click="emit('send-admin-test', localConfig.admin_it_phone)"
                            >
                                {{ sendAdminBusy ? 'Mengirim Tes…' : 'Tes Paket Lengkap ke Admin' }}
                            </button>
                        </div>
                        <div
                            v-if="!adminPhonePreview.empty"
                            class="sc-phone-preview"
                            :class="adminPhonePreview.valid ? 'is-phone-valid' : 'is-phone-invalid'"
                        >
                            {{ adminPhonePreview.valid ? `${adminPhonePreview.formatted} ✓` : 'Format nomor WA harus diawali 08 / 628 (10–15 digit)' }}
                        </div>
                    </div>
                </div>
            </details>
        </div>

        <!-- SUBTAB 2: KONTAK PEGAWAI -->
        <div v-else-if="subTab === 'kontak'" key="kontak" class="sc-panel">
            <div class="sc-toolbar">
                <div class="sc-btn-row">
                    <button
                        type="button"
                        class="sc-btn sc-btn-primary"
                        :disabled="syncStaffBusy || adminWriteLocked"
                        @click="emit('sync-staff')"
                    >
                        <Icon name="sync" :size="15" :class="{ 'is-spinning': syncStaffBusy }" />
                        <span>{{ syncStaffBusy ? 'Mengambil dari SIPP…' : 'Ambil Pegawai dari SIPP' }}</span>
                    </button>
                    <button
                        type="button"
                        class="sc-btn sc-btn-ghost"
                        :aria-expanded="showBulkImportForm"
                        @click="showBulkImportForm = !showBulkImportForm"
                    >
                        {{ showBulkImportForm ? 'Tutup Import' : 'Import Cepat' }}
                    </button>
                    <button
                        type="button"
                        class="sc-btn sc-btn-ghost"
                        :aria-expanded="showManualContactForm"
                        @click="showManualContactForm = !showManualContactForm"
                    >
                        {{ showManualContactForm ? 'Tutup Form Manual' : '+ Tambah Manual' }}
                    </button>
                </div>
                <div class="sc-filters">
                    <button
                        type="button"
                        class="sc-pill"
                        :class="{ 'is-active': onlyActiveThisMonth }"
                        @click="onlyActiveThisMonth = !onlyActiveThisMonth"
                    >
                        Aktif Bulan Ini
                    </button>
                    <button
                        type="button"
                        class="sc-pill"
                        :class="{ 'is-active': onlyMissingPhone }"
                        @click="onlyMissingPhone = !onlyMissingPhone"
                    >
                        Belum ada WA ({{ missingPhoneCount }})
                    </button>
                    <select v-model="contactRoleFilter" class="sc-input" aria-label="Filter peran pegawai">
                        <option value="all">Semua Peran</option>
                        <option value="panitera">Panitera Pengganti</option>
                        <option value="jurusita">Jurusita</option>
                        <option value="hakim">Hakim</option>
                    </select>
                    <div class="sc-search-wrap">
                        <input
                            ref="contactSearchInputRef"
                            v-model="contactSearch"
                            type="search"
                            class="sc-input sc-search"
                            placeholder="Cari nama, NIP, atau nomor WA…"
                            @keydown.escape="contactSearch = ''"
                        />
                        <button
                            v-if="contactSearch"
                            type="button"
                            class="sc-search-clear"
                            aria-label="Hapus pencarian kontak"
                            title="Hapus pencarian"
                            @click="contactSearch = ''"
                        >×</button>
                    </div>
                </div>
            </div>

            <Transition name="sc-p3-drawer">
                <div v-if="showBulkImportForm" class="sc-card sc-bulk-import-box">
                    <h3 class="sc-card-subtitle">Import Cepat Nomor WA (Tempel Massal)</h3>
                    <p class="sc-meta-line">Tempel daftar dari chat/Excel, 1 orang per baris (contoh: <code>Ari Putra - 081234567890</code>).</p>
                    <textarea
                        v-model="bulkImportText"
                        rows="4"
                        class="sc-input sc-bulk-textarea"
                        placeholder="Ari Putra - 081234567890&#10;Hadry B, 081398765432"
                    />
                    <div class="sc-btn-row sc-mt-xs">
                        <span class="sc-meta-line">Cocok dengan kontak SIPP: <strong>{{ bulkImportMatches.length }}</strong></span>
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-primary"
                            :disabled="!bulkImportMatches.length || savingContactId === 'batch' || adminWriteLocked"
                            @click="applyBulkImport"
                        >
                            Terapkan &amp; Simpan ({{ bulkImportMatches.length }})
                        </button>
                    </div>
                </div>
            </Transition>

            <Transition name="sc-p3-drawer">
                <div v-if="showManualContactForm" class="sc-card">
                    <h3 class="sc-card-subtitle">Tambah Kontak Manual</h3>
                    <div class="sc-inline-form">
                        <select v-model="newContact.role" class="sc-input" aria-label="Peran kontak baru">
                            <option value="panitera">Panitera Pengganti</option>
                            <option value="jurusita">Jurusita</option>
                            <option value="hakim">Hakim</option>
                        </select>
                        <input v-model="newContact.sipp_name" type="text" class="sc-input" placeholder="Nama sesuai SIPP" />
                        <input v-model="newContact.sipp_nip" type="text" class="sc-input" placeholder="NIP (opsional)" />
                        <input v-model="newContact.phone" type="text" class="sc-input" placeholder="0812xxxx" />
                        <button type="button" class="sc-btn sc-btn-primary" :disabled="adminWriteLocked" @click="submitCreateContact">
                            Tambah
                        </button>
                    </div>
                    <div
                        v-if="!newContactPhonePreview.empty"
                        class="sc-phone-preview sc-mt-xs"
                        :class="newContactPhonePreview.valid ? 'is-phone-valid' : 'is-phone-invalid'"
                    >
                        {{ newContactPhonePreview.valid ? `${newContactPhonePreview.formatted} ✓` : 'Format nomor WA harus diawali 08 / 628' }}
                    </div>
                </div>
            </Transition>

            <div class="sc-table-wrap">
                <table class="sc-table sc-kv-table">
                    <thead>
                        <tr>
                            <th>Peran</th>
                            <th>Nama di SIPP</th>
                            <th>NIP</th>
                            <th>Nomor WhatsApp (08 / 628)</th>
                            <th>Aktif Tag</th>
                            <th>Aksi</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="c in filteredContacts" :key="c.id">
                            <td data-label="Peran"><span class="sc-role-pill">{{ roleLabel(c.role) }}</span></td>
                            <td data-label="Nama di SIPP">
                                <span class="sc-staff-with-avatar">
                                    <SiCepuStaffAvatar :name="c.sipp_name" :role="c.role" size="sm" />
                                    <span>
                                        <strong class="sc-staff-main">{{ splitPersonNameAndTitles(resolveOfficialFullName(c.sipp_name, c.role)).main }}</strong><span v-if="splitPersonNameAndTitles(resolveOfficialFullName(c.sipp_name, c.role)).titles" class="sc-staff-titles">, {{ splitPersonNameAndTitles(resolveOfficialFullName(c.sipp_name, c.role)).titles }}</span>
                                    </span>
                                </span>
                            </td>
                            <td data-label="NIP" class="sc-mono">{{ c.sipp_nip || '—' }}</td>
                            <td data-label="Nomor WhatsApp">
                                <input
                                    :value="contactDrafts[c.id] ?? ''"
                                    type="text"
                                    class="sc-input sc-phone-input"
                                    placeholder="0812xxxxxxxx"
                                    @input="contactDrafts[c.id] = $event.target.value"
                                    @paste.prevent="onPasteContactPhone(c.id, $event)"
                                    @keyup.enter="emit('save-contact', { contact: c, phone: contactDrafts[c.id] ?? '' })"
                                />
                                <div
                                    v-if="isContactDirty(c) && !formatWaPhonePreview(contactDrafts[c.id]).empty"
                                    class="sc-phone-preview"
                                    :class="formatWaPhonePreview(contactDrafts[c.id]).valid ? 'is-phone-valid' : 'is-phone-invalid'"
                                >
                                    {{
                                        formatWaPhonePreview(contactDrafts[c.id]).valid
                                            ? `${formatWaPhonePreview(contactDrafts[c.id]).formatted} ✓`
                                            : 'Format belum valid (08/628)'
                                    }}
                                </div>
                            </td>
                            <td data-label="Aktif Tag">
                                <label class="sc-toggle is-sm" :aria-label="`Aktif tag ${c.sipp_name}`">
                                    <input
                                        type="checkbox"
                                        class="sc-toggle-input"
                                        :checked="Boolean(c.active)"
                                        :disabled="adminWriteLocked"
                                        @change="emit('toggle-contact-active', c)"
                                    />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </label>
                            </td>
                            <td data-label="Aksi">
                                <div class="sc-btn-row">
                                    <button
                                        type="button"
                                        class="sc-btn sc-btn-sm"
                                        :class="isContactDirty(c) ? 'sc-btn-primary is-dirty' : 'sc-btn-ghost'"
                                        :disabled="savingContactId === c.id || adminWriteLocked"
                                        @click="emit('save-contact', { contact: c, phone: contactDrafts[c.id] ?? '' })"
                                    >
                                        <span v-if="isContactDirty(c)" class="sc-dirty-dot" aria-hidden="true" />
                                        <span>{{ savingContactId === c.id ? 'Menyimpan…' : 'Simpan' }}</span>
                                    </button>
                                    <template v-if="confirmDeleteId === c.id">
                                        <button
                                            type="button"
                                            class="sc-btn sc-btn-sm sc-btn-danger"
                                            :disabled="adminWriteLocked"
                                            @click="emit('delete-contact', c); confirmDeleteId = null"
                                        >
                                            Ya, Hapus
                                        </button>
                                        <button
                                            type="button"
                                            class="sc-btn sc-btn-sm sc-btn-ghost"
                                            @click="confirmDeleteId = null"
                                        >
                                            Batal
                                        </button>
                                    </template>
                                    <button
                                        v-else
                                        type="button"
                                        class="sc-btn sc-btn-sm sc-btn-ghost"
                                        :disabled="adminWriteLocked"
                                        @click="confirmDeleteId = c.id"
                                    >
                                        Hapus
                                    </button>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <Transition name="sc-p3-drawer">
                <div v-if="dirtyContacts.length > 1" class="sc-sticky-save-bar" role="region" aria-label="Perubahan nomor kontak belum disimpan">
                    <div class="sc-pin-label">
                        <span class="sc-dirty-dot" aria-hidden="true" />
                        <strong>{{ dirtyContacts.length }} nomor kontak diubah</strong>
                    </div>
                    <div class="sc-btn-row">
                        <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="discardContactChanges">
                            Batalkan
                        </button>
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-primary"
                            :disabled="savingContactId === 'batch' || adminWriteLocked"
                            @click="submitBatchContacts"
                        >
                            {{ savingContactId === 'batch' ? 'Menyimpan…' : `Simpan Semua (${dirtyContacts.length})` }}
                        </button>
                    </div>
                </div>
            </Transition>
        </div>

        <!-- SUBTAB 3: JADWAL & RIWAYAT -->
        <div v-else-if="subTab === 'jadwal' && localConfig" key="jadwal" class="sc-panel">
            <!-- Single Clean Mode Card replacing 3 confusing preset cards -->
            <section class="sc-card sc-mode-card" aria-label="Mode pengiriman Bot WA Si Cepu">
                <div class="sc-mode-head">
                    <div class="sc-mode-title-wrap">
                        <div class="sc-mode-title-row">
                            <h2 class="sc-card-title">Mode Pengiriman Bot WA</h2>
                            <span class="sc-badge" :class="activeBotMode === 'auto' ? 'is-success' : 'is-muted'">
                                {{ activeBotMode === 'auto' ? 'Otomatis Aktif' : 'Mode Pantau (Auto-WA Mati)' }}
                            </span>
                        </div>
                        <p class="sc-card-desc">
                            Cek SIPP tetap jalan tiap 10 menit di kedua mode. Pilih apakah bot mengirim alarm otomatis ke grup WA.
                        </p>
                    </div>
                    <div class="sc-mode-switch" role="group" aria-label="Pilih mode pengiriman">
                        <button
                            type="button"
                            class="sc-mode-opt"
                            :class="{ 'is-active': activeBotMode === 'auto' }"
                            :aria-pressed="activeBotMode === 'auto'"
                            @click="setBotMode('auto')"
                        >
                            Otomatis (08:00 &amp; 15:00)
                        </button>
                        <button
                            type="button"
                            class="sc-mode-opt"
                            :class="{ 'is-active': activeBotMode === 'manual' }"
                            :aria-pressed="activeBotMode === 'manual'"
                            @click="setBotMode('manual')"
                        >
                            Manual / Pantau
                        </button>
                    </div>
                </div>

                <div class="sc-flow-inline" aria-label="Ringkasan alur otomatis">
                    <span>Otomatis <strong>08:00 &amp; 15:00 WIB</strong></span>
                    <span aria-hidden="true">·</span>
                    <span>Tuntas (0 temuan) langsung lapor &amp; lewati 15:00</span>
                    <span aria-hidden="true">·</span>
                    <span>Akhir pekan &amp; libur/cuti SKB otomatis senyap</span>
                </div>

                <!-- #16: Smart Midday Missed Slot Prompt -->
                <div v-if="showMissedSlotBanner && primaryMissedSlot" class="sc-missed-slot-banner" role="status">
                    <div class="sc-missed-slot-copy">
                        <strong>Slot {{ primaryMissedSlot.time }} WIB hari ini terlewat</strong>
                        <span>Tidak dikirim otomatis agar tidak spam di tengah hari. Kirim rekap pagi sekarang atau tunggu jadwal berikutnya ({{ overview?.nextAutoAction?.shortLabel || '15:00 WIB' }})?</span>
                    </div>
                    <div class="sc-btn-row">
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-primary"
                            :disabled="adminWriteLocked"
                            @click="emit('open-preview', { scope: primaryMissedSlot.scope, slotId: primaryMissedSlot.id })"
                        >
                            Pratinjau &amp; Kirim Sekarang
                        </button>
                        <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="dismissedMissedBanner = true">
                            Tunggu {{ overview?.nextAutoAction?.time || '15:00' }}
                        </button>
                    </div>
                </div>

                <div class="sc-deadline-scope-row" role="group" aria-label="Filter tenggat BHT dan Inzage di notifikasi WA">
                    <div class="sc-deadline-scope-head">
                        <strong class="sc-deadline-scope-title">Tenggat BHT &amp; Inzage di Notif WA</strong>
                        <div class="sc-deadline-scope-switch">
                            <button
                                v-for="opt in ALARM_DEADLINE_OPTIONS"
                                :key="opt.value"
                                type="button"
                                class="sc-deadline-scope-opt"
                                :class="{ 'is-active': currentDeadlineScope === opt.value }"
                                :aria-pressed="currentDeadlineScope === opt.value"
                                @click="setAlarmDeadlineScope(opt.value)"
                            >
                                {{ opt.label }}
                            </button>
                        </div>
                    </div>
                    <p class="sc-deadline-scope-hint">{{ currentDeadlineHint }}</p>
                </div>

                <div class="sc-mode-foot">
                    <div class="sc-mode-safeguard">
                        <Icon name="calendar" :size="14" />
                        <span>
                            Hanya hari kerja efektif · Sabtu, Minggu, Libur Nasional &amp; Cuti SKB otomatis senyap
                            · <strong :class="overview?.holidaySummary?.needsNextYearUpdate ? 'is-warn-txt' : ''">
                                SKB s.d. {{ overview?.holidaySummary?.coveredUntilYear || 2027 }}{{ overview?.holidaySummary?.needsNextYearUpdate ? ' (perlu update)' : ' ✓' }}
                            </strong>
                        </span>
                    </div>
                    <div class="sc-btn-row">
                        <button
                            v-if="!isStandardTwoSlots"
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            @click="applyStandardSlots"
                        >
                            Pakai Standar 08:00 &amp; 15:00 ({{ localConfig.slots?.length || 0 }} slot saat ini)
                        </button>
                    </div>
                </div>
            </section>

            <!-- Interactive Visual Calendar & Live Preview right up front -->
            <SiCepuBotPlanner
                :admin-write-locked="adminWriteLocked"
                :saving-holidays="savingHolidays"
                :refresh-key="plannerRefreshKey"
                @toggle-custom-holiday="emit('toggle-custom-holiday', $event)"
                @open-holidays="emit('open-holidays')"
                @send-slot-now="slot => emit('open-preview', slot.scope)"
            />

            <!-- #11: Compact Collapsible 5 Core Commands Guide -->
            <details class="sc-card sc-custom-drawer sc-mt" aria-label="Perintah bot WhatsApp">
                <summary class="sc-custom-drawer-summary">
                    <span>Bot 2-Arah · 5 Perintah Utama</span>
                    <span class="sc-cmd-summary-tools" @click.stop>
                        <span class="sc-meta-line">{{ localConfig.bot_commands_enabled ? 'Aktif' : 'Nonaktif' }}</span>
                        <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click.stop="copyBotGuide">
                            {{ copiedKey === 'bot-guide' ? 'Disalin ✓' : 'Salin Panduan' }}
                        </button>
                        <label class="sc-toggle is-sm" aria-label="Aktifkan bot 2-arah" @click.stop>
                            <input v-model="localConfig.bot_commands_enabled" type="checkbox" class="sc-toggle-input" />
                            <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                        </label>
                    </span>
                </summary>
                <p class="sc-card-desc sc-mt-xs">Cukup 5 perintah di grup WA, atau reply gambar bot dengan <strong>sudah</strong> / <strong>👍</strong>.</p>
                <div class="sc-core-cmd-grid sc-mt-xs">
                    <button
                        v-for="item in PRIMARY_BOT_COMMAND_DOCS"
                        :key="item.cmd"
                        type="button"
                        class="sc-core-cmd-item"
                        :class="{ 'is-copied': copiedKey === `cmd-${item.cmd}` }"
                        :title="`Klik untuk menyalin ${item.cmd}`"
                        @click="copyCommandChip(item)"
                    >
                        <code class="sc-core-cmd-code">{{ item.cmd }}</code>
                        <span class="sc-core-cmd-desc">{{ item.desc }}</span>
                    </button>
                </div>
            </details>

            <!-- Collapsible Custom Hours & Advanced Options -->
            <details class="sc-card sc-custom-drawer sc-mt">
                <summary class="sc-custom-drawer-summary">
                    <span>Atur Jam &amp; Opsi Custom</span>
                    <span class="sc-meta-line">{{ localConfig.slots?.length || 0 }} slot · Opsi inti &amp; PIN</span>
                </summary>
                <div class="sc-two-col sc-mt">
                <section class="sc-card sc-nested-flat">
                    <h3 class="sc-card-title">Pengaturan Inti</h3>
                    <div class="sc-switch-group">
                        <div class="sc-toggle-list">
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Sinkron otomatis SIPP tiap 10 menit (hari kerja)</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.enabled" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Kirim kartu hijau Tuntas otomatis saat 0 temuan</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.notify_all_clear" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Tahan sidang belum mulai (hanya ingatkan setelah jam mulai lewat)</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.only_after_hearing_time" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Kirim DM bukti PNG sore ke PP yang belum update</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.dm_escalation_enabled" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Jeda Alarm Hari Ini (Maintenance / Cuti Lokal)</span>
                                <span class="sc-toggle">
                                    <input v-model="pausedTodayChecked" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <div v-if="pausedTodayChecked" class="sc-form-stack">
                                <input
                                    v-model="localConfig.pause_reason"
                                    type="text"
                                    class="sc-input"
                                    placeholder="Alasan jeda (mis. Maintenance SIPP / Rapat kerja)"
                                    maxlength="160"
                                />
                            </div>
                            <label class="sc-field sc-mt-xs">
                                <span>Toleransi susulan jika slot terlewat</span>
                                <select v-model.number="localConfig.catchup_window_minutes" class="sc-input">
                                    <option :value="30">30 menit (Standar — aman dari spam)</option>
                                    <option :value="0">Matikan susulan (hanya kirim tepat di jam slot)</option>
                                    <option :value="360">Susul otomatis sampai 6 jam setelah slot</option>
                                </select>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Kirim maksimal 1 gambar ringkas (anti-tenggelam di grup)</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.single_image_summary" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Hapus pesan pagi otomatis saat kirim sore / Tuntas</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.auto_replace_old_alert" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Cukup reaksi ✅ saat balasan "sudah" sudah 0 temuan</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.quiet_verify_reaction" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Sisipkan 1 baris ringkas sisa Kemarin di pengingat pagi 08:00</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.include_prev_summary_in_morning" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Tolak DM dari nomor yang belum terdaftar di Kontak Pegawai</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.dm_registered_only" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                        </div>
                    </div>

                    <h3 class="sc-card-subtitle sc-mt">Peran yang Di-Tag (@Mention)</h3>
                    <div class="sc-check-row">
                        <label class="sc-check">
                            <input type="checkbox" :checked="localConfig.tag_roles.includes('panitera')" @change="toggleTagRole('panitera')" />
                            <span>Panitera Pengganti</span>
                        </label>
                        <label class="sc-check">
                            <input type="checkbox" :checked="localConfig.tag_roles.includes('jurusita')" @change="toggleTagRole('jurusita')" />
                            <span>Jurusita</span>
                        </label>
                        <label class="sc-check">
                            <input type="checkbox" :checked="localConfig.tag_roles.includes('hakim')" @change="toggleTagRole('hakim')" />
                            <span>Hakim Ketua</span>
                        </label>
                    </div>

                    <!-- Progressive Disclosure for 7 Daily + 36 Audit Checkboxes -->
                    <details class="sc-advanced-box sc-mt">
                        <summary class="sc-advanced-summary">
                            <span>Pengaturan Lanjutan: Aturan EIS Sidang ({{ ruleMeta.length }}) &amp; Audit ({{ auditRuleMeta.length }})</span>
                            <span class="sc-meta-line">Klik untuk atur</span>
                        </summary>
                        <div class="sc-switch-list sc-mt">
                            <strong class="sc-card-subtitle">Aturan Pasca-Sidang Harian</strong>
                            <label v-for="rule in ruleMeta" :key="rule.id" class="sc-switch">
                                <input v-model="localConfig.rules[rule.id]" type="checkbox" />
                                <div>
                                    <strong>{{ rule.label }}</strong>
                                    <div class="sc-meta-line">{{ rule.description }}</div>
                                </div>
                            </label>
                        </div>
                        <div v-if="localConfig.audit_rules" class="sc-audit-cat-toggles">
                            <strong class="sc-card-subtitle">Aturan Audit Keseluruhan EIS (A–F)</strong>
                            <div v-for="cat in auditCategories" :key="cat.id" class="sc-audit-cat-box">
                                <div class="sc-audit-cat-head">
                                    <strong>{{ cat.label }}</strong>
                                    <div class="sc-btn-row">
                                        <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="toggleCategoryAuditRules(cat.id, true)">Semua</button>
                                        <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="toggleCategoryAuditRules(cat.id, false)">Nihil</button>
                                    </div>
                                </div>
                                <div class="sc-switch-list">
                                    <label
                                        v-for="rule in auditRuleMeta.filter(r => r.categoryId === cat.id)"
                                        :key="rule.id"
                                        class="sc-switch"
                                    >
                                        <input v-model="localConfig.audit_rules[rule.id]" type="checkbox" />
                                        <div>
                                            <span>{{ rule.label }}</span>
                                            <div class="sc-meta-line">{{ rule.description }}</div>
                                        </div>
                                    </label>
                                </div>
                            </div>
                        </div>
                    </details>
                </section>

                <section class="sc-card">
                    <h2 class="sc-card-title">Slot Jam Alarm WhatsApp (WIB)</h2>
                    <p class="sc-card-desc">
                        Alarm dikirim sekali per slot per tanggal jika pada jam tersebut masih ada temuan.
                    </p>

                    <div class="sc-slot-list">
                        <div v-for="(slot, idx) in localConfig.slots" :key="slot.id" class="sc-slot-card">
                            <div class="sc-slot-top">
                                <label class="sc-toggle is-sm" :aria-label="`Aktifkan slot ${slot.label || slot.time}`">
                                    <input v-model="slot.enabled" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </label>
                                <input v-model="slot.time" type="time" class="sc-input sc-time-input" aria-label="Jam alarm" />
                                <input v-model="slot.label" type="text" class="sc-input sc-slot-label-input" placeholder="Label slot" aria-label="Label slot" />
                            </div>
                            <div class="sc-slot-bottom">
                                <select v-model="slot.scope" class="sc-input sc-slot-scope-select" aria-label="Cakupan alarm">
                                    <option v-for="opt in SLOT_SCOPE_OPTIONS" :key="opt.value" :value="opt.value">
                                        {{ opt.label }}
                                    </option>
                                    <option v-if="!isKnownSlotScope(slot.scope)" :value="slot.scope">
                                        {{ slot.scope }} (lama)
                                    </option>
                                </select>
                                <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="removeSlot(idx)">Hapus</button>
                            </div>
                        </div>
                    </div>

                    <div class="sc-slot-card is-add-box sc-mt">
                        <div class="sc-slot-top">
                            <input v-model="newSlot.time" type="time" class="sc-input sc-time-input" aria-label="Jam slot baru" />
                            <input v-model="newSlot.label" type="text" class="sc-input sc-slot-label-input" placeholder="Label slot baru" aria-label="Label slot baru" />
                        </div>
                        <div class="sc-slot-bottom">
                            <select v-model="newSlot.scope" class="sc-input sc-slot-scope-select" aria-label="Cakupan slot baru">
                                <option v-for="opt in SLOT_SCOPE_OPTIONS" :key="opt.value" :value="opt.value">
                                    {{ opt.label }}
                                </option>
                            </select>
                            <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="addSlot">+ Tambah Slot</button>
                        </div>
                    </div>

                    <div v-if="pinStatus.source === 'db' && !adminWriteLocked" class="sc-pin-manage sc-mt">
                        <h3 class="sc-card-subtitle">Kelola PIN Admin Bot WA</h3>
                        <div class="sc-inline-form">
                            <input v-model="pinManage.currentPin" type="password" class="sc-input sc-pin-input" placeholder="PIN saat ini" />
                            <input v-model="pinManage.newPin" type="password" class="sc-input sc-pin-input" placeholder="PIN baru (min. 4)" />
                            <button type="button" class="sc-btn sc-btn-sm sc-btn-primary" :disabled="pinBusy" @click="submitSetPin">Ubah PIN</button>
                            <button type="button" class="sc-btn sc-btn-sm sc-btn-danger" :disabled="pinBusy" @click="emit('clear-pin', pinManage.currentPin)">Hapus PIN</button>
                        </div>
                    </div>
                </section>
            </div>
            </details>

            <section v-if="snoozes && snoozes.length > 0" class="sc-card sc-mt">
                <h2 class="sc-card-title">Perkara Ditunda Hari Ini (Snooze via !cepu tunda)</h2>
                <div class="sc-snooze-list">
                    <div v-for="sn in snoozes" :key="sn.id" class="sc-snooze-item">
                        <div>
                            <strong class="sc-mono">{{ sn.nomor_perkara }}</strong>
                            <span class="sc-meta-line"> — {{ sn.reason }}</span>
                            <div class="sc-meta-line">Oleh {{ sn.created_by || 'Petugas' }} · {{ formatTimestamp(sn.created_at) }}</div>
                        </div>
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            :disabled="adminWriteLocked"
                            @click="emit('delete-snooze', sn.id)"
                        >
                            Batalkan Snooze
                        </button>
                    </div>
                </div>
            </section>

            <details class="sc-card sc-custom-drawer sc-mt">
                <summary class="sc-custom-drawer-summary">
                    <span>Riwayat Alarm WhatsApp ({{ logs.length }})</span>
                    <span class="sc-btn-row">
                        <span v-if="latestLogBadge" class="sc-badge" :class="`is-${latestLogBadge.tone}`">
                            Terakhir: {{ latestLogBadge.label }}
                        </span>
                        <span v-else class="sc-meta-line">Belum ada log</span>
                    </span>
                </summary>
                <div class="sc-rule-group-head sc-mt">
                    <div v-if="logs.length > 0" class="sc-filters">
                        <div class="sc-seg-group" role="group" aria-label="Filter status riwayat alarm">
                            <button
                                type="button"
                                class="sc-seg-btn"
                                :class="{ 'is-active': logStatusFilter === 'all' }"
                                @click="logStatusFilter = 'all'"
                            >
                                Semua ({{ logs.length }})
                            </button>
                            <button
                                type="button"
                                class="sc-seg-btn"
                                :class="{ 'is-active': logStatusFilter === 'sent' }"
                                @click="logStatusFilter = 'sent'"
                            >
                                Terkirim
                            </button>
                            <button
                                type="button"
                                class="sc-seg-btn"
                                :class="{ 'is-active': logStatusFilter === 'failed' }"
                                @click="logStatusFilter = 'failed'"
                            >
                                Gagal
                            </button>
                        </div>
                        <input
                            v-model="logSearch"
                            type="search"
                            class="sc-input sc-search"
                            placeholder="Cari slot, tanggal, error…"
                            aria-label="Cari riwayat alarm"
                        />
                    </div>
                </div>
                <div v-if="logs.length === 0" class="sc-empty-sm">Belum ada riwayat pengiriman alarm.</div>
                <div v-else-if="filteredLogs.length === 0" class="sc-empty-sm">
                    Tidak ada riwayat alarm yang cocok dengan filter saat ini.
                </div>
                <div v-else class="sc-table-wrap">
                    <table class="sc-table sc-kv-table">
                        <thead>
                            <tr>
                                <th>Waktu Kirim</th>
                                <th>Tanggal</th>
                                <th>Slot / Pemicu</th>
                                <th>Status &amp; Mode</th>
                                <th>Temuan</th>
                                <th>Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            <template v-for="log in filteredLogs" :key="log.id">
                                <tr>
                                    <td data-label="Waktu Kirim">{{ formatTimestamp(log.sent_at) }}</td>
                                    <td data-label="Tanggal" class="sc-mono">{{ log.target_date }}</td>
                                    <td data-label="Slot / Pemicu">
                                        {{ log.slot_label || log.slot_id }}
                                        <span class="sc-meta-line">({{ formatLogStatusMeta(log).triggerLabel }})</span>
                                    </td>
                                    <td data-label="Status & Mode">
                                        <div class="sc-btn-row">
                                            <span class="sc-badge" :class="`is-${formatLogStatusMeta(log).tone}`">
                                                {{ formatLogStatusMeta(log).label }}
                                            </span>
                                            <span class="sc-mode-pill">{{ formatLogStatusMeta(log).deliveryMode }}</span>
                                        </div>
                                    </td>
                                    <td data-label="Temuan">{{ log.case_count }} perkara / {{ log.finding_count }} temuan</td>
                                    <td data-label="Aksi">
                                        <div class="sc-btn-row">
                                            <button
                                                type="button"
                                                class="sc-btn sc-btn-sm sc-btn-ghost"
                                                @click="expandedLogId = expandedLogId === log.id ? null : log.id"
                                            >
                                                {{ expandedLogId === log.id ? 'Tutup' : 'Lihat Pesan' }}
                                            </button>
                                            <button
                                                v-if="log.status === 'failed'"
                                                type="button"
                                                class="sc-btn sc-btn-sm sc-btn-primary"
                                                @click="emit('retry-log', log)"
                                            >
                                                Kirim Ulang
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                                <tr v-if="expandedLogId === log.id" class="sc-log-expand-row">
                                    <td colspan="6">
                                        <pre class="sc-preview-pre">{{ log.message_text || humanizeOperationalError(log.error) || '—' }}</pre>
                                    </td>
                                </tr>
                            </template>
                        </tbody>
                    </table>
                </div>
            </details>

            <Transition name="sc-p3-drawer">
                <div v-if="isConfigDirty" class="sc-sticky-save-bar" role="region" aria-label="Perubahan pengaturan belum disimpan">
                    <div class="sc-pin-label">
                        <span class="sc-dirty-dot" aria-hidden="true" />
                        <strong>Ada perubahan pengaturan yang belum disimpan</strong>
                    </div>
                    <div class="sc-btn-row">
                        <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="discardConfigChanges">
                            Batalkan
                        </button>
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-primary"
                            :disabled="savingConfig || adminWriteLocked"
                            @click="emit('save-config', localConfig)"
                        >
                            {{ savingConfig ? 'Menyimpan…' : 'Simpan Pengaturan' }}
                        </button>
                    </div>
                </div>
            </Transition>
        </div>
        </Transition>
    </div>
</template>
