<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import SiCepuAuditTab from '../components/sicepu/SiCepuAuditTab.vue'
import SiCepuDailyTab from '../components/sicepu/SiCepuDailyTab.vue'
import SiCepuHolidaysModal from '../components/sicepu/SiCepuHolidaysModal.vue'
import SiCepuPreviewModal from '../components/sicepu/SiCepuPreviewModal.vue'
import SiCepuSettingsTab from '../components/sicepu/SiCepuSettingsTab.vue'
import SiCepuStatsTab from '../components/sicepu/SiCepuStatsTab.vue'
import '../components/sicepu/sicepu.css'
import { useToast } from '../composables/useToast'
import {
    batchUpdateSiCepuContacts,
    clearAdminPin,
    connectWa,
    createSiCepuContact,
    deleteSiCepuContact,
    getSiCepuContacts,
    getSiCepuHolidays,
    getSiCepuLogs,
    getSiCepuOverview,
    getSiCepuStats,
    getStoredAdminPin,
    getWaGroupMembers,
    getWaGroups,
    getWaStatus,
    logoutWa,
    previewSiCepuAlert,
    reconnectWa,
    resetWaSession,
    runSiCepuCheck,
    sendAdminTestAlert,
    sendSiCepuAlert,
    deleteSiCepuSnooze,
    setAdminPin,
    setStoredAdminPin,
    syncSiCepuStaff,
    updateSiCepuConfig,
    updateSiCepuContact,
    verifyAdminPin
} from '../lib/sicepuApi'
import { formatRelativeCheckAge, formatTimestamp, humanizeOperationalError } from '../lib/sicepuFormat'
import CourtFacadeArt from '../components/art/CourtFacadeArt.vue'

const VALID_TABS = ['pantauan', 'audit', 'statistik', 'pengaturan']

const route = useRoute()
const router = useRouter()
const toast = useToast()

const initialTab = VALID_TABS.includes(String(route.query?.tab || ''))
    ? String(route.query.tab)
    : 'pantauan'
const activeTab = ref(initialTab)
const tabSlideDir = ref('forward')
const settingsTabRequest = ref(null)
const loading = ref(true)
const checking = ref(false)
const syncStaffBusy = ref(false)
const savingConfig = ref(false)
const waBusy = ref(false)
const groupsBusy = ref(false)
const previewBusy = ref(false)
const sendBusy = ref(false)
const sendAdminBusy = ref(false)
const groupMatchBusy = ref(false)
const groupMatchResult = ref(null)
const pinBusy = ref(false)
const savingContactId = ref(null)

const overview = shallowRef(null)
const selectedDate = ref('')
const contacts = ref([])
const contactDrafts = reactive({})
const waGroups = ref([])
const selectedGroupJid = ref('')
const configDraft = ref(null)
const logs = ref([])
const statsData = shallowRef(null)

const previewOpen = ref(false)
const previewData = shallowRef(null)
const previewScope = ref('sidang_and_bht')
const previewSlotId = ref(null)
const previewFormat = ref('image')
const holidaysOpen = ref(false)
const holidaysLoading = ref(false)
const holidayData = shallowRef(null)
const savingHolidays = ref(false)

const pinUnlocked = ref(false)
const contactFocusRequest = ref(null)
const settingsDirty = ref(false)
const auditStaffJump = ref(null)
const nowTick = ref(Date.now())
const motionEnabled = inject('sicepuMotionEnabled', ref(true))

function emitSiCepuUpdated() {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sicepu-updated'))
    }
}

function setActiveTab(tab, settingsSubTab = null) {
    if (!VALID_TABS.includes(tab)) return
    const prevIdx = VALID_TABS.indexOf(activeTab.value)
    const nextIdx = VALID_TABS.indexOf(tab)
    if (prevIdx !== -1 && nextIdx !== -1 && prevIdx !== nextIdx) {
        tabSlideDir.value = nextIdx < prevIdx ? 'back' : 'forward'
    }
    activeTab.value = tab
    if (tab === 'statistik') {
        void loadStats()
    }
    if (settingsSubTab) {
        settingsTabRequest.value = { subTab: settingsSubTab, seq: Date.now() }
    }
    const nextQuery = { ...route.query }
    if (tab === 'pantauan') delete nextQuery.tab
    else nextQuery.tab = tab
    if (String(route.query?.tab || '') !== String(nextQuery.tab || '')) {
        void router.replace({ query: nextQuery })
    }
}

function openContactEditor(staffName = '') {
    setActiveTab('pengaturan', 'kontak')
    contactFocusRequest.value = { query: String(staffName || '').trim(), seq: Date.now() }
}
const navTabsRef = ref(null)
const tabSlider = ref({ left: 0, width: 0, visible: false })
const tabSliderGliding = ref(false)
let tabGlideTimer = null
let tabsResizeObserver = null

function triggerTabGlide() {
    if (typeof window === 'undefined') return
    tabSliderGliding.value = false
    window.clearTimeout(tabGlideTimer)
    window.requestAnimationFrame?.(() => {
        tabSliderGliding.value = true
        tabGlideTimer = window.setTimeout(() => {
            tabSliderGliding.value = false
        }, 230)
    })
}

async function syncTabSlider() {
    await nextTick()
    const el = navTabsRef.value
    if (!el) return
    const activeBtn = el.querySelector('.sc-tab.is-active')
    if (!activeBtn) {
        tabSlider.value = { left: 0, width: 0, visible: false }
        return
    }
    const slantOffset = 9
    const nextLeft = activeBtn.offsetLeft
    const nextWidth = Math.max(0, activeBtn.offsetWidth - slantOffset)
    const moved = Math.abs(tabSlider.value.left - nextLeft) > 2
    tabSlider.value = {
        left: nextLeft,
        width: nextWidth,
        visible: true
    }
    if (el.scrollWidth > el.clientWidth + 4 && typeof activeBtn.scrollIntoView === 'function') {
        activeBtn.scrollIntoView({
            behavior: motionEnabled.value ? 'smooth' : 'auto',
            block: 'nearest',
            inline: 'center'
        })
    }
    if (moved) triggerTabGlide()
}

const tabSliderStyle = computed(() => ({
    transform: `translateX(${tabSlider.value.left}px)`,
    width: `${tabSlider.value.width}px`,
    opacity: tabSlider.value.visible ? 1 : 0
}))

let waPollTimer = null
let overviewPollTimer = null
let ageTickTimer = null
let overviewReqSeq = 0
let overviewAbort = null
let previewReqSeq = 0
let previewAbort = null

const lastCheckMeta = computed(() =>
    formatRelativeCheckAge(snapshot.value?.checkedAt || audit.value?.checkedAt, nowTick.value)
)

const snapshot = computed(() => overview.value?.snapshot || null)
const summary = computed(() => snapshot.value?.summary || {
    hearingCount: 0,
    activeHearingCount: 0,
    upcomingCount: 0,
    cleanCount: 0,
    caseWithFindings: 0,
    findingCount: 0,
    byRule: {}
})
const audit = computed(() => overview.value?.audit || null)
const selectedDeadlinesPendingCount = computed(() => {
    const dl = overview.value?.selectedDateDeadlines
    if (dl) return Number(dl.pendingCount ?? dl.totalCount ?? 0)
    return selectedDate.value === overview.value?.today ? Number(overview.value?.dailyDeadlines?.totalCount || 0) : 0
})
const dailyTotalFindings = computed(() =>
    Number(summary.value?.caseWithFindings || 0) + selectedDeadlinesPendingCount.value
)
const snoozes = computed(() => overview.value?.snoozes || [])
const auditSummary = computed(() => audit.value?.summary || {
    totalFindings: 0,
    totalCases: 0,
    criticalCount: 0,
    warningCount: 0,
    actionableFindings: 0,
    retrospectiveFindings: 0,
    byCategory: {}
})
const waStatus = computed(() => overview.value?.waStatus || { status: 'idle', connected: false })
const waBadge = computed(() => {
    const map = {
        connected: { label: 'WA Terhubung', tone: 'success' },
        qr: { label: 'Menunggu Scan QR', tone: 'warn' },
        connecting: { label: 'Menyambung WA…', tone: 'accent' },
        disconnected: { label: 'WA Terputus', tone: 'danger' },
        error: { label: 'WA Error', tone: 'danger' },
        idle: { label: 'WA Belum Aktif', tone: 'muted' }
    }
    return map[waStatus.value.status] || map.idle
})
const pinStatus = computed(() => overview.value?.adminPinStatus || { configured: false, source: 'none' })
const adminWriteLocked = computed(() => Boolean(pinStatus.value.configured && !pinUnlocked.value))

function syncDraftsFromOverview(data, { preserveDirty = false } = {}) {
    if (!data) return
    if (!selectedDate.value) selectedDate.value = data.selectedDate || data.today
    if (data.config && (!preserveDirty || !settingsDirty.value)) {
        configDraft.value = JSON.parse(JSON.stringify(data.config))
        selectedGroupJid.value = data.config.group_jid || ''
    }
    if (Array.isArray(data.recentLogs)) {
        logs.value = data.recentLogs
    }
    manageWaPolling(data.waStatus?.status)
}

function handleAdminError(error) {
    if (error?.pinRequired) {
        pinUnlocked.value = false
        setStoredAdminPin('')
    }
    toast.error(humanizeOperationalError(error.message))
}

function manageWaPolling(status) {
    const needsPoll = status === 'connecting' || status === 'qr'
    if (needsPoll && !waPollTimer) {
        waPollTimer = window.setInterval(pollWaStatus, 3000)
    } else if (!needsPoll && waPollTimer) {
        window.clearInterval(waPollTimer)
        waPollTimer = null
    }
}

async function pollWaStatus() {
    try {
        const status = await getWaStatus()
        if (overview.value) overview.value = { ...overview.value, waStatus: status }
        manageWaPolling(status.status)
        if (status.connected) {
            toast.success('WhatsApp Si Cepu berhasil terhubung')
            emitSiCepuUpdated()
            await loadGroups()
        }
    } catch {
        // Ignore transient poll errors while waiting for QR scan.
    }
}

async function loadOverview(date = selectedDate.value || null, silent = false) {
    overviewAbort?.abort()
    const controller = new AbortController()
    overviewAbort = controller
    const reqSeq = ++overviewReqSeq

    if (!silent) loading.value = true
    try {
        const data = await getSiCepuOverview(date, { signal: controller.signal })
        if (reqSeq !== overviewReqSeq) return
        overview.value = data
        selectedDate.value = data.selectedDate
        syncDraftsFromOverview(data, { preserveDirty: silent })
        emitSiCepuUpdated()
    } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted) return
        if (reqSeq === overviewReqSeq && !silent) toast.error(humanizeOperationalError(error.message))
    } finally {
        if (reqSeq === overviewReqSeq && !silent) loading.value = false
    }
}

async function loadContacts() {
    try {
        const res = await getSiCepuContacts()
        contacts.value = res.contacts || []
        for (const c of contacts.value) contactDrafts[c.id] = c.phone || ''
    } catch (error) {
        toast.error(error.message)
    }
}

async function loadStats() {
    try {
        statsData.value = await getSiCepuStats()
    } catch {
        // Fallback to overview.staffCompliance if stats request fails transiently.
    }
}

async function loadGroups() {
    groupsBusy.value = true
    try {
        const res = await getWaGroups()
        waGroups.value = res.groups || []
    } catch (error) {
        handleAdminError(error)
    } finally {
        groupsBusy.value = false
    }
}

async function handleCheckNow(includeFullSync = false) {
    checking.value = true
    try {
        const dates = Array.from(
            new Set([selectedDate.value || overview.value?.today, overview.value?.today, overview.value?.prevWorkday].filter(Boolean))
        )
        const res = await runSiCepuCheck({ dates, includeFullSync })
        if (res.overview) {
            overview.value = res.overview
            syncDraftsFromOverview(res.overview, { preserveDirty: true })
        } else {
            await loadOverview(selectedDate.value, true)
        }
        void loadStats()
        toast.success('Pemeriksaan jadwal sidang SIPP selesai diperbarui')
    } catch (error) {
        toast.error(humanizeOperationalError(error.message))
    } finally {
        checking.value = false
    }
}

async function switchDate(targetDate) {
    selectedDate.value = targetDate
    await loadOverview(targetDate)
}

async function handleUnlockPin(payload) {
    const pin = typeof payload === 'object' ? String(payload?.pin || '') : String(payload || '')
    const remember8h = typeof payload === 'object' ? Boolean(payload?.remember8h) : false
    pinBusy.value = true
    try {
        const res = await verifyAdminPin(pin)
        if (!res.valid) {
            toast.error('PIN Admin salah')
            return
        }
        setStoredAdminPin(pin, { remember8h })
        pinUnlocked.value = true
        toast.success(remember8h ? 'Mode Admin terbuka (diingat 8 jam)' : 'Mode Admin Bot WA terbuka')
        if (overview.value?.waStatus?.connected) void loadGroups()
    } catch (error) {
        toast.error(error.message)
    } finally {
        pinBusy.value = false
    }
}

function handleLockPin() {
    setStoredAdminPin('')
    pinUnlocked.value = false
    toast.info('Pengaturan Bot WA dikunci kembali')
}

async function handleSetPin({ currentPin = '', newPin = '' }) {
    pinBusy.value = true
    try {
        const status = await setAdminPin({ currentPin: currentPin || getStoredAdminPin(), newPin })
        setStoredAdminPin(newPin)
        pinUnlocked.value = true
        if (overview.value) overview.value = { ...overview.value, adminPinStatus: status }
        toast.success('PIN Admin Bot WA berhasil disimpan & aktif')
    } catch (error) {
        toast.error(error.message)
    } finally {
        pinBusy.value = false
    }
}

async function handleClearPin(currentPin = '') {
    pinBusy.value = true
    try {
        const status = await clearAdminPin(currentPin || getStoredAdminPin())
        setStoredAdminPin('')
        pinUnlocked.value = false
        if (overview.value) overview.value = { ...overview.value, adminPinStatus: status }
        toast.info('PIN Admin Bot WA dinonaktifkan')
    } catch (error) {
        toast.error(error.message)
    } finally {
        pinBusy.value = false
    }
}

async function handleConnectWa() {
    waBusy.value = true
    try {
        const status = await connectWa()
        if (overview.value) overview.value = { ...overview.value, waStatus: status }
        manageWaPolling(status.status)
        emitSiCepuUpdated()
        if (status.connected) await loadGroups()
    } catch (error) {
        handleAdminError(error)
    } finally {
        waBusy.value = false
    }
}

async function handleReconnectWa() {
    waBusy.value = true
    try {
        toast.info('Menyambung ulang sesi WhatsApp (tanpa scan QR)…')
        const status = await reconnectWa()
        if (overview.value) overview.value = { ...overview.value, waStatus: status }
        manageWaPolling(status.status)
        emitSiCepuUpdated()
        if (status.connected) {
            toast.success('WhatsApp berhasil tersambung ulang tanpa scan QR')
            await loadGroups()
        }
    } catch (error) {
        handleAdminError(error)
    } finally {
        waBusy.value = false
    }
}

async function handleLogoutWa() {
    waBusy.value = true
    try {
        const status = await logoutWa()
        if (overview.value) overview.value = { ...overview.value, waStatus: status }
        waGroups.value = []
        manageWaPolling(status.status)
        emitSiCepuUpdated()
        toast.info('Sesi WhatsApp diputuskan')
    } catch (error) {
        handleAdminError(error)
    } finally {
        waBusy.value = false
    }
}

async function handleResetWaSession() {
    waBusy.value = true
    try {
        const status = await resetWaSession()
        if (overview.value) overview.value = { ...overview.value, waStatus: status }
        waGroups.value = []
        manageWaPolling(status.status)
        emitSiCepuUpdated()
        toast.success('Sesi WhatsApp direset. Silakan scan QR baru')
    } catch (error) {
        handleAdminError(error)
    } finally {
        waBusy.value = false
    }
}

async function saveGroupSelection(groupJid) {
    if (!groupJid) {
        toast.warn('Pilih grup WhatsApp terlebih dahulu')
        return
    }
    const found = waGroups.value.find(g => g.jid === groupJid)
    savingConfig.value = true
    try {
        const updated = await updateSiCepuConfig({
            group_jid: groupJid,
            group_name: found?.name || overview.value?.config?.group_name || groupJid
        })
        if (overview.value) overview.value = { ...overview.value, config: updated }
        configDraft.value = JSON.parse(JSON.stringify(updated))
        selectedGroupJid.value = updated.group_jid || ''
        toast.success(`Grup tujuan disimpan: ${updated.group_name}`)
    } catch (error) {
        handleAdminError(error)
    } finally {
        savingConfig.value = false
    }
}

async function handleTestSend() {
    sendBusy.value = true
    try {
        await sendSiCepuAlert({ testOnly: true, targetDate: selectedDate.value })
        toast.success('Pesan tes berhasil dikirim ke grup WhatsApp')
        const logRes = await getSiCepuLogs(30)
        logs.value = logRes.logs || []
    } catch (error) {
        handleAdminError(error)
    } finally {
        sendBusy.value = false
    }
}

async function handleSyncStaff() {
    syncStaffBusy.value = true
    try {
        const res = await syncSiCepuStaff()
        contacts.value = res.contacts || []
        for (const c of contacts.value) contactDrafts[c.id] = c.phone || ''
        toast.success(`Sinkron pegawai SIPP selesai (+${res.inserted} baru dari ${res.totalRead} pegawai aktif)`)
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        syncStaffBusy.value = false
    }
}

async function handleSaveContact({ contact, phone }) {
    savingContactId.value = contact.id
    try {
        const res = await updateSiCepuContact(contact.id, { phone })
        const idx = contacts.value.findIndex(c => c.id === contact.id)
        if (idx !== -1) contacts.value[idx] = res.contact
        contactDrafts[contact.id] = res.contact.phone || ''
        toast.success(`Nomor WA ${res.contact.sipp_name} disimpan`)
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        savingContactId.value = null
    }
}

async function handleToggleContactActive(contact) {
    savingContactId.value = contact.id
    try {
        const res = await updateSiCepuContact(contact.id, { active: !contact.active })
        const idx = contacts.value.findIndex(c => c.id === contact.id)
        if (idx !== -1) contacts.value[idx] = res.contact
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        savingContactId.value = null
    }
}

async function handleDeleteContact(contact) {
    try {
        await deleteSiCepuContact(contact.id)
        contacts.value = contacts.value.filter(c => c.id !== contact.id)
        delete contactDrafts[contact.id]
        toast.info(`Kontak ${contact.sipp_name} dihapus`)
    } catch (error) {
        handleAdminError(error)
    }
}

async function handleCreateContact(payload) {
    try {
        const res = await createSiCepuContact({ ...payload, active: true })
        contacts.value = [...contacts.value, res.contact].sort((a, b) => a.sipp_name.localeCompare(b.sipp_name, 'id'))
        contactDrafts[res.contact.id] = res.contact.phone || ''
        toast.success(`Kontak ${res.contact.sipp_name} ditambahkan`)
    } catch (error) {
        handleAdminError(error)
    }
}

async function handleSaveContactsBatch(updates) {
    if (!Array.isArray(updates) || !updates.length) return
    savingContactId.value = 'batch'
    try {
        const res = await batchUpdateSiCepuContacts(updates)
        if (Array.isArray(res.contacts)) {
            contacts.value = res.contacts
            for (const c of contacts.value) contactDrafts[c.id] = c.phone || ''
        } else {
            await loadContacts()
        }
        toast.success(`${res.updatedCount ?? updates.length} nomor WhatsApp petugas disimpan sekaligus`)
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        savingContactId.value = null
    }
}

function handleInspectStaff(staffName) {
    if (!staffName) return
    auditStaffJump.value = { name: staffName, token: Date.now() }
    setActiveTab('audit')
}

async function handleSaveConfig(configPayload, { silentToast = false } = {}) {
    savingConfig.value = true
    try {
        const updated = await updateSiCepuConfig(configPayload)
        if (overview.value) overview.value = { ...overview.value, config: updated }
        configDraft.value = JSON.parse(JSON.stringify(updated))
        settingsDirty.value = false
        if (!silentToast) toast.success('Pengaturan Si Cepu berhasil disimpan')
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        savingConfig.value = false
    }
}

async function loadPreviewForScope(scope, formatOverride = null, { preserveSlotId = false } = {}) {
    previewAbort?.abort()
    const controller = new AbortController()
    previewAbort = controller
    const reqSeq = ++previewReqSeq

    previewScope.value = scope
    if (!preserveSlotId) previewSlotId.value = null
    const targetFormat = formatOverride || previewFormat.value || overview.value?.config?.wa_format || 'image'
    previewFormat.value = targetFormat
    previewBusy.value = true
    try {
        const isTodayScope = scope === 'today' || scope === 'sidang_and_bht'
        const targetDate =
            scope === 'prev_workday'
                ? (overview.value?.prevWorkday || selectedDate.value)
                : (isTodayScope ? (selectedDate.value || overview.value?.today) : null)
        const data = await previewSiCepuAlert({
            targetDate,
            slotId: previewSlotId.value || null,
            scope,
            format: targetFormat
        }, { signal: controller.signal })
        if (reqSeq !== previewReqSeq) return
        previewData.value = data
    } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted) return
        if (reqSeq === previewReqSeq) {
            toast.error(humanizeOperationalError(error.message))
            previewOpen.value = false
        }
    } finally {
        if (reqSeq === previewReqSeq) previewBusy.value = false
    }
}

async function loadPreviewForFormat(format) {
    await loadPreviewForScope(previewScope.value, format, { preserveSlotId: Boolean(previewSlotId.value) })
}

async function openPreview(scopeOverride = null) {
    let explicitScope = null
    let explicitSlotId = null
    if (scopeOverride && typeof scopeOverride === 'object') {
        explicitScope = scopeOverride.scope || null
        explicitSlotId = scopeOverride.slotId || null
    } else if (typeof scopeOverride === 'string') {
        explicitScope = scopeOverride
    }
    const isViewingPrev = Boolean(
        activeTab.value === 'pantauan' &&
        overview.value?.prevWorkday &&
        selectedDate.value === overview.value.prevWorkday
    )
    const defaultScope = explicitScope || (activeTab.value === 'audit' ? 'audit_all' : (isViewingPrev ? 'prev_workday' : 'sidang_and_bht'))
    const defaultFormat = overview.value?.config?.wa_format || 'image'
    previewSlotId.value = explicitSlotId
    previewFormat.value = defaultFormat
    previewOpen.value = true
    await loadPreviewForScope(defaultScope, defaultFormat, { preserveSlotId: Boolean(explicitSlotId) })
}

async function handleSendManual() {
    sendBusy.value = true
    try {
        const isTodayScope = previewScope.value === 'today' || previewScope.value === 'sidang_and_bht'
        const targetDate =
            previewScope.value === 'prev_workday'
                ? (previewData.value?.targetDate || overview.value?.prevWorkday || selectedDate.value)
                : (isTodayScope ? (previewData.value?.targetDate || selectedDate.value) : null)
        const res = await sendSiCepuAlert({
            targetDate,
            slotId: previewSlotId.value || null,
            scope: previewScope.value,
            format: previewFormat.value,
            slotLabel: previewData.value?.slotLabel || 'Pengingat Manual Si Cepu'
        })
        previewOpen.value = false
        previewSlotId.value = null
        const modeLabel =
            res.deliveryMode === 'image'
                ? (res.pageCount > 1 ? `${res.pageCount} halaman screenshot` : 'screenshot + pengantar')
                : 'teks'
        toast.success(`Alarm (${modeLabel}) terkirim ke grup (${res.caseCount} perkara, ${res.mentions?.length || 0} mention)`)
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        sendBusy.value = false
    }
}

async function handleSendAdminTest(adminPhoneOverride = null) {
    sendAdminBusy.value = true
    try {
        const res = await sendAdminTestAlert({
            targetDate: previewScope.value === 'today' ? (previewData.value?.targetDate || selectedDate.value) : null,
            scope: previewScope.value || 'sidang_and_bht',
            format: previewFormat.value || overview.value?.config?.wa_format || 'image',
            adminPhone: typeof adminPhoneOverride === 'string' ? adminPhoneOverride : undefined
        })
        const modeLabel = res.deliveryMode === 'image' ? `screenshot (${res.pageCount || 1} hal)` : 'teks'
        toast.success(`Tes ${modeLabel} terkirim ke DM Admin IT (${res.adminPhone})`)
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        sendAdminBusy.value = false
    }
}

async function handleMatchGroupMembers(groupJidOverride = '') {
    groupMatchBusy.value = true
    try {
        groupMatchResult.value = await getWaGroupMembers(groupJidOverride || selectedGroupJid.value || '')
        toast.success(`Berhasil membaca ${groupMatchResult.value.totalParticipants} anggota grup WA`)
    } catch (error) {
        handleAdminError(error)
    } finally {
        groupMatchBusy.value = false
    }
}

async function handleDeleteSnooze(id) {
    try {
        await deleteSiCepuSnooze(id)
        toast.success('Snooze perkara dibatalkan')
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    }
}

async function openHolidaysModal() {
    holidaysOpen.value = true
    holidaysLoading.value = true
    try {
        holidayData.value = await getSiCepuHolidays()
    } catch (error) {
        toast.error(humanizeOperationalError(error.message))
    } finally {
        holidaysLoading.value = false
    }
}

async function handleSaveCustomHolidays(nextCustomHolidays) {
    savingHolidays.value = true
    try {
        await updateSiCepuConfig({ custom_holidays: nextCustomHolidays })
        holidayData.value = await getSiCepuHolidays()
        await loadOverview(selectedDate.value, true)
        toast.success('Daftar libur & cuti lokal diperbarui')
    } catch (error) {
        handleAdminError(error)
    } finally {
        savingHolidays.value = false
    }
}

async function handleToggleCustomHoliday({ tanggal, add, nama }) {
    const clean = String(tanggal || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return
    const current = Array.isArray(overview.value?.config?.custom_holidays)
        ? overview.value.config.custom_holidays
        : []
    const map = new Map(current.map(h => [h.tanggal, { tanggal: h.tanggal, nama: h.nama || 'Cuti / Libur Lokal' }]))
    if (add) map.set(clean, { tanggal: clean, nama: nama || 'Cuti / Libur Lokal' })
    else map.delete(clean)
    const nextList = Array.from(map.values()).sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    await handleSaveCustomHolidays(nextList)
}

function inferScopeFromLog(log = {}) {
    const slotId = String(log.slot_id || '').toLowerCase()
    const slotLabel = String(log.slot_label || '').toLowerCase()
    if (slotId === 'morning_schedule' || slotLabel.includes('jadwal sidang pagi')) return 'morning_schedule'
    if (slotId === 'bht_morning' || slotLabel.includes('bht')) return 'bht_morning'
    if (slotId === 'inzage' || slotLabel.includes('inzage')) return 'inzage'
    if (slotId === 'sidang_and_bht' || slotLabel.includes('sore')) return 'sidang_and_bht'
    if (slotId === 'weekly_recap' || slotLabel.includes('mingguan')) return 'weekly_recap'
    if (slotId === 'audit_all' || slotLabel.includes('audit')) return 'audit_all'
    return 'today'
}

async function handleRetryLog(log) {
    if (log?.target_date && /^\d{4}-\d{2}-\d{2}$/.test(log.target_date)) {
        selectedDate.value = log.target_date
    }
    await openPreview(inferScopeFromLog(log))
}

function openCaseDetail(caseId) {
    if (!caseId) return
    router.push({ name: 'Data', query: { perkara: caseId } })
}

watch(
    () => route.query?.tab,
    nextTab => {
        const clean = String(nextTab || '')
        const resolved = VALID_TABS.includes(clean) ? clean : 'pantauan'
        if (resolved !== activeTab.value) {
            const prevIdx = VALID_TABS.indexOf(activeTab.value)
            const nextIdx = VALID_TABS.indexOf(resolved)
            tabSlideDir.value = nextIdx < prevIdx ? 'back' : 'forward'
            activeTab.value = resolved
            if (resolved === 'statistik') void loadStats()
        }
    }
)

watch(
    [activeTab, () => summary.value.caseWithFindings, () => auditSummary.value.totalCases, adminWriteLocked],
    () => { void syncTabSlider() }
)

function onCmdAction(event) {
    if (event?.detail === 'sicepu-check') {
        void handleCheckNow(false)
    }
}

onMounted(async () => {
    void syncTabSlider()
    window.addEventListener('ns-cmd-action', onCmdAction)
    if (typeof document !== 'undefined' && document.fonts?.ready) {
        document.fonts.ready.then(() => { void syncTabSlider() }).catch(() => {})
    }
    if (typeof ResizeObserver !== 'undefined' && navTabsRef.value) {
        tabsResizeObserver = new ResizeObserver(() => { void syncTabSlider() })
        tabsResizeObserver.observe(navTabsRef.value)
    }
    await Promise.all([loadOverview(), loadContacts(), loadStats()])
    const savedPin = getStoredAdminPin()
    if (savedPin && overview.value?.adminPinStatus?.configured) {
        try {
            const check = await verifyAdminPin(savedPin)
            if (check.valid) pinUnlocked.value = true
            else setStoredAdminPin('')
        } catch {
            setStoredAdminPin('')
        }
    }
    if (overview.value?.waStatus?.connected && !adminWriteLocked.value) {
        void loadGroups()
    }
    let lastSiCepuVisPoll = Date.now()
    const refreshSiCepuRealtime = () => {
        lastSiCepuVisPoll = Date.now()
        void loadOverview(selectedDate.value, true)
        if (activeTab.value === 'statistik') void loadStats()
    }
    const onSiCepuSippSynced = () => {
        if (document.visibilityState === 'visible') refreshSiCepuRealtime()
    }
    const onSiCepuVisibility = () => {
        if (document.visibilityState === 'visible' && Date.now() - lastSiCepuVisPoll >= 10_000) {
            refreshSiCepuRealtime()
        }
    }
    window.addEventListener('sipp-synced', onSiCepuSippSynced)
    document.addEventListener('visibilitychange', onSiCepuVisibility)
    overviewPollTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
            refreshSiCepuRealtime()
        }
    }, 30000)
    ageTickTimer = window.setInterval(() => {
        nowTick.value = Date.now()
    }, 30000)
    cleanupRealtimeListeners = () => {
        window.removeEventListener('sipp-synced', onSiCepuSippSynced)
        document.removeEventListener('visibilitychange', onSiCepuVisibility)
    }
})

const facadeTone = computed(() => {
    if (snapshot.value?.hasSnapshot && dailyTotalFindings.value > 0) return 'danger'
    if (snapshot.value?.hasSnapshot && summary.value.activeHearingCount > 0 && dailyTotalFindings.value === 0) return 'clear'
    return 'default'
})

let cleanupRealtimeListeners = null

onBeforeUnmount(() => {
    tabsResizeObserver?.disconnect()
    overviewAbort?.abort()
    previewAbort?.abort()
    cleanupRealtimeListeners?.()
    cleanupRealtimeListeners = null
    window.removeEventListener('ns-cmd-action', onCmdAction)
    if (typeof window !== 'undefined') window.clearTimeout(tabGlideTimer)
    if (waPollTimer) window.clearInterval(waPollTimer)
    if (overviewPollTimer) window.clearInterval(overviewPollTimer)
    if (ageTickTimer) window.clearInterval(ageTickTimer)
})
</script>

<template>
    <section class="sc-page" :class="{ 'is-reduced-motion': !motionEnabled }" aria-labelledby="sicepu-heading">
        <header class="sc-header" :class="{ 'ns-radar-scan-active': checking }">
            <CourtFacadeArt class="sc-header-art" :active="checking" :tone="facadeTone" />
            <div class="sc-header-left">
                <div class="sc-title-row">
                    <h1 id="sicepu-heading" class="sc-title ns-title-kinetic">Si Cepu</h1>
                    <span
                        v-if="snapshot?.hasSnapshot && dailyTotalFindings > 0"
                        class="sc-p3-stamp is-critical"
                    >
                        {{ dailyTotalFindings }} TEMUAN
                    </span>
                    <span
                        v-else-if="snapshot?.hasSnapshot && summary.activeHearingCount > 0 && dailyTotalFindings === 0"
                        class="sc-p3-stamp is-clear"
                    >
                        TUNTAS · 0 TEMUAN
                    </span>
                </div>
                <div class="sc-mobile-status-bar">
                    <div class="sc-mobile-status-text">
                        <span class="sc-dot" :class="`is-${waBadge.tone}`" />
                        <span>{{ waStatus.connected ? 'WA Aktif' : 'WA Off' }}</span>
                        <span aria-hidden="true">·</span>
                        <span>{{ overview?.config?.group_name ? 'Grup OK' : 'Grup —' }}</span>
                        <template v-if="snapshot?.checkedAt || audit?.checkedAt">
                            <span aria-hidden="true">·</span>
                            <span :class="{ 'is-stale-txt': lastCheckMeta.isStale }">{{ lastCheckMeta.label }}</span>
                        </template>
                        <template v-if="snoozes.length > 0">
                            <span aria-hidden="true">·</span>
                            <span>{{ snoozes.length }} tunda</span>
                        </template>
                    </div>
                    <button
                        type="button"
                        class="sc-mobile-status-btn"
                        @click="setActiveTab('pengaturan', 'whatsapp')"
                    >
                        Atur
                    </button>
                </div>
                <div class="sc-status-strip">
                    <button
                        type="button"
                        class="sc-chip is-interactive"
                        :class="`is-${waBadge.tone}`"
                        :title="`Pengaturan WhatsApp${waStatus.connected && waStatus.me?.phone ? ` (+${waStatus.me.phone})` : ''}${overview?.config?.group_name ? ` · Grup: ${overview.config.group_name}` : ''}`"
                        @click="setActiveTab('pengaturan', 'whatsapp')"
                    >
                        <span class="sc-dot" />
                        {{ waBadge.label }}
                    </button>
                    <button
                        type="button"
                        class="sc-meta-link-btn"
                        :class="{ 'is-warn-txt': !overview?.config?.auto_send_enabled }"
                        title="Buka pengaturan mode pengiriman bot WhatsApp"
                        @click="setActiveTab('pengaturan', 'jadwal')"
                    >
                        {{ overview?.config?.auto_send_enabled ? 'Alarm 08:00 & 15:00' : 'Mode Pantau (Auto-WA Mati)' }}
                    </button>
                    <button
                        type="button"
                        class="sc-meta-link-btn"
                        :class="{ 'is-warn-txt': Boolean(overview?.todayHoliday) }"
                        title="Lihat daftar Hari Libur Nasional, Cuti Bersama & Libur Lokal"
                        @click="openHolidaysModal"
                    >
                        · {{ overview?.todayHoliday ? `Libur: ${overview.todayHoliday.nama}` : 'Libur & Cuti' }}
                    </button>
                    <button
                        v-if="!overview?.config?.group_name"
                        type="button"
                        class="sc-meta-link-btn is-warn-txt"
                        title="Pilih grup tujuan WhatsApp"
                        @click="setActiveTab('pengaturan', 'whatsapp')"
                    >
                        <span class="sc-meta-sep" aria-hidden="true">· </span>Grup belum dipilih
                    </button>
                    <button
                        v-if="snoozes.length > 0"
                        type="button"
                        class="sc-meta-link-btn"
                        title="Lihat perkara yang sedang ditunda hari ini"
                        @click="setActiveTab('pengaturan', 'jadwal')"
                    >
                        <span class="sc-meta-sep" aria-hidden="true">· </span>{{ snoozes.length }} ditunda
                    </button>
                    <span
                        v-if="snapshot?.checkedAt || audit?.checkedAt"
                        class="sc-meta-inline sc-last-check"
                        :class="{ 'is-stale': lastCheckMeta.isStale }"
                        :title="`Cek terakhir: ${formatTimestamp(snapshot?.checkedAt || audit?.checkedAt)}`"
                        aria-live="polite"
                    >
                        <span class="sc-meta-sep" aria-hidden="true">· </span>Cek {{ lastCheckMeta.label }}<template v-if="lastCheckMeta.isStale"><span class="sc-meta-sep" aria-hidden="true"> · </span>Perlu cek ulang</template>
                    </span>
                </div>
            </div>
            <div class="sc-hero-actions">
                <button type="button" class="sc-btn sc-btn-primary" :class="{ 'is-scanning': checking }" :disabled="checking" @click="handleCheckNow(false)">
                    <span v-if="checking" class="sc-sonar-wrap" aria-hidden="true">
                        <span class="sc-sonar-core" />
                        <span class="sc-sonar-ring" />
                        <span class="sc-sonar-ring is-delayed" />
                    </span>
                    <Icon v-else name="refresh" :size="15" />
                    <Transition name="ns-slot-flip" mode="out-in">
                        <span :key="checking ? 'checking' : 'idle'">
                            <span class="sc-btn-label-full">{{ checking ? 'Memeriksa SIPP…' : 'Cek SIPP Sekarang' }}</span>
                            <span class="sc-btn-label-short">{{ checking ? 'Memeriksa…' : 'Cek SIPP' }}</span>
                        </span>
                    </Transition>
                </button>
                <button type="button" class="sc-btn sc-btn-ghost sc-btn-wa-preview" :disabled="loading || previewBusy" @click="openPreview()">
                    <Icon name="bell" :size="15" />
                    <span class="sc-btn-label-full">Pratinjau &amp; Kirim WA</span>
                    <span class="sc-btn-label-short">Kirim WA</span>
                </button>
            </div>
        </header>

        <nav ref="navTabsRef" class="sc-tabs" role="tablist" aria-label="Navigasi Si Cepu">
            <span class="sc-tab-slider" :class="{ 'is-gliding': tabSliderGliding }" :style="tabSliderStyle" aria-hidden="true" />
            <button
                type="button"
                role="tab"
                class="sc-tab"
                :class="{ 'is-active': activeTab === 'pantauan' }"
                :aria-selected="activeTab === 'pantauan'"
                @click="setActiveTab('pantauan')"
            >
                <span class="sc-tab-label-full">Sidang &amp; BHT Hari Ini</span>
                <span class="sc-tab-label-short">Hari Ini</span>
                <span v-if="dailyTotalFindings > 0" class="sc-tab-badge is-danger">{{ dailyTotalFindings }}</span>
            </button>
            <button
                type="button"
                role="tab"
                class="sc-tab"
                :class="{ 'is-active': activeTab === 'audit' }"
                :aria-selected="activeTab === 'audit'"
                @click="setActiveTab('audit')"
            >
                <span class="sc-tab-label-full">Audit EIS &amp; BHT</span>
                <span class="sc-tab-label-short">Audit</span>
                <span
                    v-if="auditSummary.totalCases > 0"
                    class="sc-tab-badge"
                    :class="auditSummary.criticalCount > 0 ? 'is-danger' : ''"
                >
                    {{ auditSummary.totalCases }}
                </span>
            </button>
            <button
                type="button"
                role="tab"
                class="sc-tab"
                :class="{ 'is-active': activeTab === 'statistik' }"
                :aria-selected="activeTab === 'statistik'"
                @click="setActiveTab('statistik')"
            >
                Statistik
            </button>
            <button
                type="button"
                role="tab"
                class="sc-tab"
                :class="{ 'is-active': activeTab === 'pengaturan' }"
                :aria-selected="activeTab === 'pengaturan'"
                @click="setActiveTab('pengaturan')"
            >
                <span class="sc-tab-label-full">Pengaturan WA</span>
                <span class="sc-tab-label-short">WA</span>
                <span v-if="adminWriteLocked" class="sc-tab-badge">PIN</span>
            </button>
        </nav>

        <Transition :name="tabSlideDir === 'back' ? 'sc-p3-wipe-back' : 'sc-p3-wipe'" mode="out-in">
            <SiCepuDailyTab
                v-if="activeTab === 'pantauan'"
                key="tab-pantauan"
                :overview="overview"
                :snapshot="snapshot"
                :summary="summary"
                :audit-summary="auditSummary"
                :selected-date="selectedDate"
                :rule-meta="overview?.ruleMeta || []"
                :loading="loading"
                :checking="checking"
                @switch-date="switchDate"
                @check-now="handleCheckNow"
                @open-case="openCaseDetail"
                @open-audit="setActiveTab('audit')"
                @edit-contact="openContactEditor"
            />

            <SiCepuAuditTab
                v-else-if="activeTab === 'audit'"
                key="tab-audit"
                :audit="audit"
                :audit-summary="auditSummary"
                :audit-categories="overview?.auditCategories || []"
                :staff-jump="auditStaffJump"
                :loading="loading"
                :checking="checking"
                @check-now="handleCheckNow"
                @open-preview="openPreview"
                @open-case="openCaseDetail"
                @edit-contact="openContactEditor"
            />

            <SiCepuStatsTab
                v-else-if="activeTab === 'statistik'"
                key="tab-statistik"
                :stats-data="statsData"
                :fallback-staff-compliance="overview?.staffCompliance || []"
                @inspect-staff="handleInspectStaff"
            />

            <SiCepuSettingsTab
                v-else-if="activeTab === 'pengaturan'"
                key="tab-pengaturan"
                :overview="overview"
                :wa-status="waStatus"
                :wa-badge="waBadge"
                :renderer-status="overview?.rendererStatus || null"
                :wa-groups="waGroups"
                :selected-group-jid="selectedGroupJid"
                :contacts="contacts"
                :contact-drafts="contactDrafts"
                :config-draft="configDraft"
                :logs="logs"
                :pin-status="pinStatus"
                :admin-write-locked="adminWriteLocked"
                :pin-busy="pinBusy"
                :wa-busy="waBusy"
                :groups-busy="groupsBusy"
                :saving-config="savingConfig"
                :sync-staff-busy="syncStaffBusy"
                :saving-contact-id="savingContactId"
                :send-busy="sendBusy"
                :send-admin-busy="sendAdminBusy"
                :group-match-busy="groupMatchBusy"
                :group-match-result="groupMatchResult"
                :saving-holidays="savingHolidays"
                :snoozes="snoozes"
                :rule-meta="overview?.ruleMeta || []"
                :audit-categories="overview?.auditCategories || []"
                :audit-rule-meta="overview?.auditRuleMeta || []"
                :contact-focus-request="contactFocusRequest"
                :settings-tab-request="settingsTabRequest"
                @unlock-pin="handleUnlockPin"
                @lock-pin="handleLockPin"
                @set-pin="handleSetPin"
                @clear-pin="handleClearPin"
                @connect-wa="handleConnectWa"
                @reconnect-wa="handleReconnectWa"
                @logout-wa="handleLogoutWa"
                @reset-wa-session="handleResetWaSession"
                @load-groups="loadGroups"
                @save-group="saveGroupSelection"
                @test-send="handleTestSend"
                @send-admin-test="handleSendAdminTest"
                @match-group-members="handleMatchGroupMembers"
                @delete-snooze="handleDeleteSnooze"
                @sync-staff="handleSyncStaff"
                @create-contact="handleCreateContact"
                @save-contact="handleSaveContact"
                @save-contacts-batch="handleSaveContactsBatch"
                @dirty-change="settingsDirty = $event"
                @toggle-contact-active="handleToggleContactActive"
                @delete-contact="handleDeleteContact"
                @save-config="handleSaveConfig"
                @retry-log="handleRetryLog"
                @open-holidays="openHolidaysModal"
                @toggle-custom-holiday="handleToggleCustomHoliday"
                @open-preview="scope => openPreview(scope)"
            />
        </Transition>

        <SiCepuHolidaysModal
            :open="holidaysOpen"
            :holiday-data="holidayData"
            :loading="holidaysLoading"
            :saving="savingHolidays"
            :admin-write-locked="adminWriteLocked"
            @close="holidaysOpen = false"
            @save-custom-holidays="handleSaveCustomHolidays"
        />

        <SiCepuPreviewModal
            :open="previewOpen"
            :preview-data="previewData"
            :preview-busy="previewBusy"
            :preview-scope="previewScope"
            :preview-format="previewFormat"
            :send-busy="sendBusy"
            :send-admin-busy="sendAdminBusy"
            :admin-it-phone="overview?.config?.admin_it_phone || ''"
            :admin-write-locked="adminWriteLocked"
            :pin-busy="pinBusy"
            :renderer-status="overview?.rendererStatus || null"
            @close="previewOpen = false; previewSlotId = null"
            @change-scope="loadPreviewForScope"
            @change-format="loadPreviewForFormat"
            @send="handleSendManual"
            @send-admin-test="handleSendAdminTest()"
            @unlock-pin="handleUnlockPin"
        />
    </section>
</template>
