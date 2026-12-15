<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import SiCepuAuditTab from '../components/sicepu/SiCepuAuditTab.vue'
import SiCepuDailyTab from '../components/sicepu/SiCepuDailyTab.vue'
import SiCepuPreviewModal from '../components/sicepu/SiCepuPreviewModal.vue'
import SiCepuSettingsTab from '../components/sicepu/SiCepuSettingsTab.vue'
import SiCepuStatsTab from '../components/sicepu/SiCepuStatsTab.vue'
import '../components/sicepu/sicepu.css'
import { useToast } from '../composables/useToast'
import {
    clearAdminPin,
    connectWa,
    createSiCepuContact,
    deleteSiCepuContact,
    getSiCepuContacts,
    getSiCepuLogs,
    getSiCepuOverview,
    getSiCepuStats,
    getStoredAdminPin,
    getWaGroupMembers,
    getWaGroups,
    getWaStatus,
    logoutWa,
    previewSiCepuAlert,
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
import { formatTimestamp } from '../lib/sicepuFormat'

const router = useRouter()
const toast = useToast()

const activeTab = ref('pantauan')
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
const previewScope = ref('today')
const previewFormat = ref('image')

const pinUnlocked = ref(false)
const contactFocusRequest = ref(null)
const motionEnabled = inject('sicepuMotionEnabled', ref(true))

function openContactEditor(staffName = '') {
    activeTab.value = 'pengaturan'
    contactFocusRequest.value = { query: String(staffName || '').trim(), seq: Date.now() }
}
const navTabsRef = ref(null)
const tabSlider = ref({ left: 0, width: 0, visible: false })
let tabsResizeObserver = null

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
    tabSlider.value = {
        left: activeBtn.offsetLeft,
        width: Math.max(0, activeBtn.offsetWidth - slantOffset),
        visible: true
    }
}

const tabSliderStyle = computed(() => ({
    transform: `translateX(${tabSlider.value.left}px)`,
    width: `${tabSlider.value.width}px`,
    opacity: tabSlider.value.visible ? 1 : 0
}))

let waPollTimer = null
let overviewPollTimer = null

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

function syncDraftsFromOverview(data) {
    if (!data) return
    if (!selectedDate.value) selectedDate.value = data.selectedDate || data.today
    if (data.config) {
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
    toast.error(error.message)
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
            await loadGroups()
        }
    } catch {
        // Ignore transient poll errors while waiting for QR scan.
    }
}

async function loadOverview(date = selectedDate.value || null, silent = false) {
    if (!silent) loading.value = true
    try {
        const data = await getSiCepuOverview(date)
        overview.value = data
        selectedDate.value = data.selectedDate
        syncDraftsFromOverview(data)
    } catch (error) {
        if (!silent) toast.error(error.message)
    } finally {
        if (!silent) loading.value = false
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
            syncDraftsFromOverview(res.overview)
        } else {
            await loadOverview(selectedDate.value, true)
        }
        void loadStats()
        toast.success('Pemeriksaan jadwal sidang SIPP selesai diperbarui')
    } catch (error) {
        toast.error(error.message)
    } finally {
        checking.value = false
    }
}

async function switchDate(targetDate) {
    selectedDate.value = targetDate
    await loadOverview(targetDate)
}

async function handleUnlockPin(pin) {
    pinBusy.value = true
    try {
        const res = await verifyAdminPin(pin)
        if (!res.valid) {
            toast.error('PIN Admin salah')
            return
        }
        setStoredAdminPin(pin)
        pinUnlocked.value = true
        toast.success('Mode Admin Bot WA terbuka')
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
        if (status.connected) await loadGroups()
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
        toast.info('Sesi WhatsApp diputuskan')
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

async function handleSaveConfig(configPayload) {
    savingConfig.value = true
    try {
        const updated = await updateSiCepuConfig(configPayload)
        if (overview.value) overview.value = { ...overview.value, config: updated }
        configDraft.value = JSON.parse(JSON.stringify(updated))
        toast.success('Pengaturan Si Cepu berhasil disimpan')
        await loadOverview(selectedDate.value, true)
    } catch (error) {
        handleAdminError(error)
    } finally {
        savingConfig.value = false
    }
}

async function loadPreviewForScope(scope, formatOverride = null) {
    previewScope.value = scope
    const targetFormat = formatOverride || previewFormat.value || overview.value?.config?.wa_format || 'image'
    previewFormat.value = targetFormat
    previewBusy.value = true
    try {
        const isTodayScope = scope === 'today'
        previewData.value = await previewSiCepuAlert({
            targetDate: isTodayScope ? (selectedDate.value || overview.value?.today) : null,
            scope,
            format: targetFormat
        })
    } catch (error) {
        toast.error(error.message)
        previewOpen.value = false
    } finally {
        previewBusy.value = false
    }
}

async function loadPreviewForFormat(format) {
    await loadPreviewForScope(previewScope.value, format)
}

async function openPreview(scopeOverride = null) {
    const defaultScope = scopeOverride || (activeTab.value === 'audit' ? 'audit_all' : 'today')
    const defaultFormat = overview.value?.config?.wa_format || 'image'
    previewFormat.value = defaultFormat
    previewOpen.value = true
    await loadPreviewForScope(defaultScope, defaultFormat)
}

async function handleSendManual() {
    sendBusy.value = true
    try {
        const res = await sendSiCepuAlert({
            targetDate: previewScope.value === 'today' ? (previewData.value?.targetDate || selectedDate.value) : null,
            scope: previewScope.value,
            format: previewFormat.value,
            slotLabel: previewData.value?.slotLabel || 'Pengingat Manual Si Cepu'
        })
        previewOpen.value = false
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

function openCaseDetail(caseId) {
    if (!caseId) return
    router.push({ name: 'Data', query: { perkara: caseId } })
}

watch(
    [activeTab, () => summary.value.caseWithFindings, () => auditSummary.value.totalCases, adminWriteLocked],
    () => { void syncTabSlider() }
)

onMounted(async () => {
    void syncTabSlider()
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
    overviewPollTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
            void loadOverview(selectedDate.value, true)
        }
    }, 60000)
})

onBeforeUnmount(() => {
    tabsResizeObserver?.disconnect()
    if (waPollTimer) window.clearInterval(waPollTimer)
    if (overviewPollTimer) window.clearInterval(overviewPollTimer)
})
</script>

<template>
    <section class="sc-page" :class="{ 'is-reduced-motion': !motionEnabled }" aria-labelledby="sicepu-heading">
        <header class="sc-header">
            <div class="sc-header-left">
                <div class="sc-title-row">
                    <h1 id="sicepu-heading" class="sc-title">Si Cepu</h1>
                    <span
                        v-if="snapshot?.hasSnapshot && summary.caseWithFindings > 0"
                        class="sc-p3-stamp is-critical"
                    >
                        {{ summary.caseWithFindings }} TEMUAN
                    </span>
                    <span
                        v-else-if="snapshot?.hasSnapshot && summary.activeHearingCount > 0 && summary.findingCount === 0"
                        class="sc-p3-stamp is-clear"
                    >
                        TUNTAS · 0 TEMUAN
                    </span>
                </div>
                <div class="sc-status-strip">
                    <span class="sc-chip" :class="`is-${waBadge.tone}`">
                        <span class="sc-dot" />
                        {{ waBadge.label }}
                        <template v-if="waStatus.connected && waStatus.me?.phone"> · +{{ waStatus.me.phone }}</template>
                    </span>
                    <span class="sc-chip" :class="overview?.config?.auto_send_enabled ? 'is-success' : 'is-warn'">
                        {{ overview?.config?.auto_send_enabled ? 'Alarm Otomatis Aktif' : 'Mode Pantau' }}
                    </span>
                    <span class="sc-meta-inline sc-group-meta" :class="{ 'is-empty-group': !overview?.config?.group_name }">
                        <span>Grup: <strong>{{ overview?.config?.group_name || 'Belum dipilih' }}</strong></span>
                    </span>
                </div>
            </div>
            <div class="sc-hero-actions">
                <button type="button" class="sc-btn sc-btn-primary" :disabled="checking" @click="handleCheckNow(false)">
                    <Icon name="refresh" :size="15" />
                    <span>{{ checking ? 'Memeriksa SIPP…' : 'Cek SIPP Sekarang' }}</span>
                </button>
                <button type="button" class="sc-btn sc-btn-ghost" :disabled="loading || previewBusy" @click="openPreview()">
                    <Icon name="bell" :size="15" />
                    <span>Pratinjau &amp; Kirim WA</span>
                </button>
            </div>
        </header>

        <nav ref="navTabsRef" class="sc-tabs" role="tablist" aria-label="Navigasi Si Cepu">
            <span class="sc-tab-slider" :style="tabSliderStyle" aria-hidden="true" />
            <button
                type="button"
                role="tab"
                class="sc-tab"
                :class="{ 'is-active': activeTab === 'pantauan' }"
                :aria-selected="activeTab === 'pantauan'"
                @click="activeTab = 'pantauan'"
            >
                Sidang Hari Ini
                <span v-if="summary.caseWithFindings > 0" class="sc-tab-badge is-danger">{{ summary.caseWithFindings }}</span>
            </button>
            <button
                type="button"
                role="tab"
                class="sc-tab"
                :class="{ 'is-active': activeTab === 'audit' }"
                :aria-selected="activeTab === 'audit'"
                @click="activeTab = 'audit'"
            >
                Audit EIS &amp; BHT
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
                @click="activeTab = 'statistik'; loadStats()"
            >
                Statistik
            </button>
            <button
                type="button"
                role="tab"
                class="sc-tab"
                :class="{ 'is-active': activeTab === 'pengaturan' }"
                :aria-selected="activeTab === 'pengaturan'"
                @click="activeTab = 'pengaturan'"
            >
                Pengaturan WA
                <span v-if="adminWriteLocked" class="sc-tab-badge">PIN</span>
            </button>
        </nav>

        <Transition name="sc-p3-wipe" mode="out-in">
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
                @open-audit="activeTab = 'audit'"
                @edit-contact="openContactEditor"
            />

            <SiCepuAuditTab
                v-else-if="activeTab === 'audit'"
                key="tab-audit"
                :audit="audit"
                :audit-summary="auditSummary"
                :audit-categories="overview?.auditCategories || []"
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
            />

            <SiCepuSettingsTab
                v-else-if="activeTab === 'pengaturan'"
                key="tab-pengaturan"
                :overview="overview"
                :wa-status="waStatus"
                :wa-badge="waBadge"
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
                :snoozes="snoozes"
                :rule-meta="overview?.ruleMeta || []"
                :audit-categories="overview?.auditCategories || []"
                :audit-rule-meta="overview?.auditRuleMeta || []"
                :contact-focus-request="contactFocusRequest"
                @unlock-pin="handleUnlockPin"
                @lock-pin="handleLockPin"
                @set-pin="handleSetPin"
                @clear-pin="handleClearPin"
                @connect-wa="handleConnectWa"
                @logout-wa="handleLogoutWa"
                @load-groups="loadGroups"
                @save-group="saveGroupSelection"
                @test-send="handleTestSend"
                @send-admin-test="handleSendAdminTest"
                @match-group-members="handleMatchGroupMembers"
                @delete-snooze="handleDeleteSnooze"
                @sync-staff="handleSyncStaff"
                @create-contact="handleCreateContact"
                @save-contact="handleSaveContact"
                @toggle-contact-active="handleToggleContactActive"
                @delete-contact="handleDeleteContact"
                @save-config="handleSaveConfig"
            />
        </Transition>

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
            @close="previewOpen = false"
            @change-scope="loadPreviewForScope"
            @change-format="loadPreviewForFormat"
            @send="handleSendManual"
            @send-admin-test="handleSendAdminTest()"
        />
    </section>
</template>
