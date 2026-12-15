<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import Icon from '../Icon.vue'
import { formatTimestamp, roleLabel } from '../../lib/sicepuFormat'
import { useToast } from '../../composables/useToast'

const props = defineProps({
    overview: { type: Object, default: null },
    waStatus: { type: Object, required: true },
    waBadge: { type: Object, required: true },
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
    snoozes: { type: Array, default: () => [] },
    ruleMeta: { type: Array, default: () => [] },
    auditCategories: { type: Array, default: () => [] },
    auditRuleMeta: { type: Array, default: () => [] },
    contactFocusRequest: { type: Object, default: null }
})

const emit = defineEmits([
    'unlock-pin',
    'lock-pin',
    'set-pin',
    'clear-pin',
    'connect-wa',
    'logout-wa',
    'load-groups',
    'save-group',
    'test-send',
    'send-admin-test',
    'match-group-members',
    'delete-snooze',
    'sync-staff',
    'create-contact',
    'save-contact',
    'toggle-contact-active',
    'delete-contact',
    'save-config'
])

const toast = useToast()

const subTab = ref('whatsapp')
const pinInput = ref('')
const pinManage = reactive({ currentPin: '', newPin: '' })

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
const showManualContactForm = ref(false)
const contactSearchInputRef = ref(null)

watch(
    () => props.contactFocusRequest,
    async req => {
        if (!req || req.query == null) return
        subTab.value = 'kontak'
        contactRoleFilter.value = 'all'
        onlyMissingPhone.value = false
        contactSearch.value = req.query
        await nextTick()
        contactSearchInputRef.value?.focus()
    },
    { immediate: true }
)
const newContact = reactive({ role: 'panitera', sipp_name: '', sipp_nip: '', phone: '' })
const newSlot = reactive({ time: '15:30', label: 'Pengingat Sore', scope: 'today', enabled: true })
const expandedLogId = ref(null)

const missingPhoneCount = computed(() => (props.contacts || []).filter(c => !String(c.phone || '').trim()).length)

function isContactDirty(contact) {
    return String(props.contactDrafts?.[contact.id] ?? '').trim() !== String(contact.phone || '').trim()
}

const filteredContacts = computed(() => {
    const needle = contactSearch.value.trim().toLowerCase()
    return (props.contacts || []).filter(c => {
        if (contactRoleFilter.value !== 'all' && c.role !== contactRoleFilter.value) return false
        if (onlyMissingPhone.value && String(c.phone || '').trim()) return false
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
    emit('unlock-pin', pin)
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
                    <span class="sc-meta-line">· Masukkan PIN Admin untuk mengubah pengaturan atau kirim manual</span>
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

        <!-- 3 Consolidated Admin Sub-Tabs -->
        <div class="sc-subtabs" role="tablist" aria-label="Submenu Pengaturan WA">
            <button
                type="button"
                role="tab"
                class="sc-pill"
                :class="{ 'is-active': subTab === 'whatsapp' }"
                :aria-selected="subTab === 'whatsapp'"
                @click="subTab = 'whatsapp'"
            >
                WhatsApp &amp; Grup
            </button>
            <button
                type="button"
                role="tab"
                class="sc-pill"
                :class="{ 'is-active': subTab === 'kontak' }"
                :aria-selected="subTab === 'kontak'"
                @click="subTab = 'kontak'"
            >
                Kontak Pegawai ({{ overview?.contactsReadyCount ?? 0 }}/{{ overview?.contactsCount ?? 0 }})
            </button>
            <button
                type="button"
                role="tab"
                class="sc-pill"
                :class="{ 'is-active': subTab === 'jadwal' }"
                :aria-selected="subTab === 'jadwal'"
                @click="subTab = 'jadwal'"
            >
                Jadwal &amp; Riwayat
            </button>
        </div>

        <!-- SUBTAB 1: WHATSAPP & GRUP -->
        <Transition name="sc-p3-wipe" mode="out-in">
        <div v-if="subTab === 'whatsapp'" key="whatsapp" class="sc-two-col">
            <section class="sc-card">
                <h2 class="sc-card-title">Koneksi WhatsApp (Self-Hosted)</h2>
                <div class="sc-wa-box">
                    <div class="sc-wa-meta">
                        <div>Status: <strong>{{ waBadge.label }}</strong></div>
                        <div v-if="waStatus.me?.phone">Nomor aktif: <strong>+{{ waStatus.me.phone }}</strong> ({{ waStatus.me.name || 'Bot Si Cepu' }})</div>
                        <div v-if="waStatus.lastError" class="sc-error-text">{{ waStatus.lastError }}</div>
                    </div>

                    <div v-if="waStatus.status === 'qr' && waStatus.qrDataUrl" class="sc-qr-wrap">
                        <img :src="waStatus.qrDataUrl" alt="QR Code WhatsApp Si Cepu" class="sc-qr-img" />
                        <p class="sc-meta-line">Buka WhatsApp → Perangkat Tertaut → Tautkan Perangkat.</p>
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
                            v-if="waStatus.connected || waStatus.hasSession"
                            type="button"
                            class="sc-btn sc-btn-danger"
                            :disabled="waBusy || adminWriteLocked"
                            @click="emit('logout-wa')"
                        >
                            Putuskan &amp; Ganti Nomor
                        </button>
                    </div>
                </div>
            </section>

            <section class="sc-card">
                <h2 class="sc-card-title">Grup Tujuan (SATGAS SIPP)</h2>
                <div class="sc-form-stack">
                    <div class="sc-btn-row">
                        <button
                            type="button"
                            class="sc-btn sc-btn-ghost"
                            :disabled="!waStatus.connected || groupsBusy || adminWriteLocked"
                            @click="emit('load-groups')"
                        >
                            {{ groupsBusy ? 'Memuat Grup…' : 'Muat Daftar Grup WA' }}
                        </button>
                    </div>

                    <label class="sc-field">
                        <span>Pilih Grup WhatsApp</span>
                        <select
                            v-model="localGroupJid"
                            class="sc-input"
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
                    </label>

                    <div class="sc-btn-row">
                        <button
                            type="button"
                            class="sc-btn sc-btn-primary"
                            :disabled="savingConfig || !localGroupJid || adminWriteLocked"
                            @click="emit('save-group', localGroupJid)"
                        >
                            Simpan Grup Tujuan
                        </button>
                        <button
                            type="button"
                            class="sc-btn sc-btn-ghost"
                            :disabled="!waStatus.connected || !overview?.config?.group_jid || sendBusy || adminWriteLocked"
                            @click="emit('test-send')"
                        >
                            {{ sendBusy ? 'Mengirim…' : 'Kirim Pesan Tes' }}
                        </button>
                        <button
                            type="button"
                            class="sc-btn sc-btn-ghost"
                            :disabled="!waStatus.connected || !(localGroupJid || overview?.config?.group_jid) || groupMatchBusy || adminWriteLocked"
                            @click="emit('match-group-members', localGroupJid || overview?.config?.group_jid)"
                        >
                            {{ groupMatchBusy ? 'Mencocokkan…' : 'Cocokkan Anggota Grup' }}
                        </button>
                    </div>

                    <div v-if="groupMatchResult" class="sc-match-box sc-mt">
                        <div class="sc-meta-line">
                            <strong>Hasil Pencocokan Grup:</strong> {{ groupMatchResult.matchedCount }}/{{ groupMatchResult.totalParticipants }} anggota grup sudah cocok dengan Kontak Pegawai.
                        </div>
                        <div v-if="groupMatchResult.unmatchedParticipants?.length" class="sc-meta-line sc-mt-xs">
                            Nomor di grup yang belum terdaftar:
                            <span v-for="(u, i) in groupMatchResult.unmatchedParticipants.slice(0, 8)" :key="u.phone">
                                <span class="sc-mono">{{ u.phone }}</span><template v-if="u.waName"> ({{ u.waName }})</template><template v-if="i < Math.min(8, groupMatchResult.unmatchedParticipants.length) - 1">, </template>
                            </span>
                            <template v-if="groupMatchResult.unmatchedParticipants.length > 8"> (+{{ groupMatchResult.unmatchedParticipants.length - 8 }} lainnya)</template>
                        </div>
                        <div v-if="groupMatchResult.contactsWithoutPhone?.length" class="sc-meta-line sc-mt-xs">
                            Pegawai SIPP tanpa nomor WA: {{ groupMatchResult.contactsWithoutPhone.length }} orang (isi di subtab Kontak Pegawai).
                        </div>
                    </div>

                    <div v-if="localConfig" class="sc-admin-health-box sc-mt">
                        <h3 class="sc-card-subtitle">Nomor WA Admin IT &amp; Tes Dry-Run Pribadi</h3>
                        <p class="sc-meta-line">
                            Dipakai untuk laporan kesehatan sistem (gagal baca SIPP 3× / WA reconnect) serta tombol <strong>Kirim Tes Screenshot ke Admin</strong> tanpa mengganggu grup SATGAS.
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
                                type="button"
                                class="sc-btn sc-btn-ghost"
                                :disabled="savingConfig || adminWriteLocked"
                                @click="emit('save-config', { admin_it_phone: localConfig.admin_it_phone })"
                            >
                                Simpan No. Admin
                            </button>
                            <button
                                type="button"
                                class="sc-btn sc-btn-ghost"
                                :disabled="!waStatus.connected || !localConfig.admin_it_phone || sendAdminBusy || adminWriteLocked"
                                @click="emit('send-admin-test', localConfig.admin_it_phone)"
                            >
                                {{ sendAdminBusy ? 'Mengirim Tes…' : 'Kirim Tes Screenshot ke Admin' }}
                            </button>
                        </div>
                    </div>
                </div>
            </section>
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
                        <Icon name="sync" :size="15" />
                        <span>{{ syncStaffBusy ? 'Mengambil dari SIPP…' : 'Ambil Pegawai dari SIPP' }}</span>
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
                </div>
            </Transition>

            <div class="sc-table-wrap">
                <table class="sc-table">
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
                            <td><span class="sc-role-pill">{{ roleLabel(c.role) }}</span></td>
                            <td><strong>{{ c.sipp_name }}</strong></td>
                            <td class="sc-mono">{{ c.sipp_nip || '—' }}</td>
                            <td>
                                <input
                                    :value="contactDrafts[c.id] ?? ''"
                                    type="text"
                                    class="sc-input sc-phone-input"
                                    placeholder="0812xxxxxxxx"
                                    @input="contactDrafts[c.id] = $event.target.value"
                                    @keyup.enter="emit('save-contact', { contact: c, phone: contactDrafts[c.id] ?? '' })"
                                />
                            </td>
                            <td>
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
                            <td>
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
                                    <button
                                        type="button"
                                        class="sc-btn sc-btn-sm sc-btn-ghost"
                                        :disabled="adminWriteLocked"
                                        @click="emit('delete-contact', c)"
                                    >
                                        Hapus
                                    </button>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>

        <!-- SUBTAB 3: JADWAL & RIWAYAT -->
        <div v-else-if="subTab === 'jadwal' && localConfig" key="jadwal" class="sc-panel">
            <div class="sc-two-col">
                <section class="sc-card">
                    <h2 class="sc-card-title">Pengaturan Sinkron &amp; Alarm</h2>
                    <div class="sc-switch-group">
                        <div class="sc-switch-group-title">Sinkronisasi SIPP</div>
                        <div class="sc-toggle-list">
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Sinkron Si Cepu tiap 10 menit (Senin–Jumat)</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.enabled" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Ikut perbarui cache penuh Dashboard &amp; EIS (sinkron 10 menit)</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.sync_full_cache" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                        </div>
                    </div>

                    <div class="sc-switch-group">
                        <div class="sc-switch-group-title">Notifikasi &amp; Bot WA</div>
                        <div class="sc-toggle-list">
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Alarm WhatsApp otomatis</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.auto_send_enabled" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Hanya ingatkan setelah jam mulai sidang lewat</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.only_after_hearing_time" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Tetap kirim ringkasan ke grup meski 0 temuan</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.send_clean_summary" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Eskalasi DM pribadi sore ke PP dengan temuan belum lengkap</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.dm_escalation_enabled" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <span class="sc-toggle-text">Notifikasi All-Clear otomatis saat temuan tuntas</span>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.notify_all_clear" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                            <label class="sc-toggle-row">
                                <div class="sc-toggle-text">
                                    <span>Aktifkan perintah bot WhatsApp</span>
                                    <div class="sc-cmd-chips">
                                        <code class="sc-cmd-chip">!cepu</code>
                                        <code class="sc-cmd-chip">!cepu jadwal</code>
                                        <code class="sc-cmd-chip">!cepu saya</code>
                                        <code class="sc-cmd-chip">!cepu bht</code>
                                        <code class="sc-cmd-chip">!cepu tahanan</code>
                                        <code class="sc-cmd-chip">!cepu upaya</code>
                                        <code class="sc-cmd-chip">!cepu sore</code>
                                        <code class="sc-cmd-chip">!cepu rekap</code>
                                        <code class="sc-cmd-chip">!cepu 62</code>
                                        <code class="sc-cmd-chip">!cepu ok 62</code>
                                        <code class="sc-cmd-chip">!cepu tunda 62 alasan</code>
                                    </div>
                                </div>
                                <span class="sc-toggle">
                                    <input v-model="localConfig.bot_commands_enabled" type="checkbox" class="sc-toggle-input" />
                                    <span class="sc-toggle-track" aria-hidden="true"><span class="sc-toggle-knob" /></span>
                                </span>
                            </label>
                        </div>
                    </div>

                    <div class="sc-two-col sc-mt">
                        <label class="sc-field">
                            <span>Format Pengelompokan Pesan WA</span>
                            <select v-model="localConfig.wa_group_by" class="sc-input">
                                <option value="staff">Dikelompokkan per Petugas (@Tag sekali)</option>
                                <option value="case">Per Nomor Perkara</option>
                            </select>
                        </label>
                        <label class="sc-field">
                            <span>Gaya Format Pesan WA</span>
                            <select v-model="localConfig.wa_format" class="sc-input">
                                <option value="image">Screenshot + Pembuka Singkat (Rekomendasi)</option>
                                <option value="compact">Teks Ringkas 1-Baris</option>
                                <option value="detailed">Teks Lengkap (Kalimat Penuh)</option>
                            </select>
                        </label>
                    </div>

                    <div class="sc-two-col sc-mt">
                        <label class="sc-field">
                            <span>Tautan Dashboard LAN di Footer WA (Opsional)</span>
                            <input
                                v-model="localConfig.dashboard_url"
                                type="url"
                                class="sc-input"
                                placeholder="Contoh: http://192.168.1.2:3000/si-cepu"
                            />
                        </label>
                        <div class="sc-inline-form">
                            <label class="sc-field">
                                <span>Mulai (WIB)</span>
                                <input v-model="localConfig.work_start_hour" type="time" class="sc-input sc-time-input" />
                            </label>
                            <label class="sc-field">
                                <span>Selesai (WIB)</span>
                                <input v-model="localConfig.work_end_hour" type="time" class="sc-input sc-time-input" />
                            </label>
                            <label class="sc-field">
                                <span>Jeda Sidang (mnt)</span>
                                <input
                                    v-model.number="localConfig.hearing_grace_minutes"
                                    type="number"
                                    min="0"
                                    max="240"
                                    class="sc-input sc-time-input"
                                />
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
                                    <option value="morning_schedule">Jadwal Sidang Pagi (07:45)</option>
                                    <option value="bht_morning">BHT &amp; Inzage Pagi (08:00)</option>
                                    <option value="sidang_and_bht">Sidang, BHT &amp; Inzage Sore (15:00 / 16:00)</option>
                                    <option value="weekly_recap">Rekap Kepatuhan Mingguan (Jumat)</option>
                                    <option value="today">Sidang Hari Ini (H+0)</option>
                                    <option value="prev_workday">Sidang H-1 Kerja</option>
                                    <option value="audit_all">Audit Keseluruhan EIS</option>
                                    <option value="combined">Gabungan (Sidang + Audit Kritis)</option>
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
                                <option value="morning_schedule">Jadwal Sidang Pagi (07:45)</option>
                                <option value="bht_morning">BHT &amp; Inzage Pagi (08:00)</option>
                                <option value="sidang_and_bht">Sidang, BHT &amp; Inzage Sore (15:00 / 16:00)</option>
                                <option value="weekly_recap">Rekap Kepatuhan Mingguan (Jumat)</option>
                                <option value="today">Hari Ini (H+0)</option>
                                <option value="prev_workday">H-1 Kerja</option>
                                <option value="audit_all">Audit Keseluruhan EIS</option>
                                <option value="combined">Gabungan (Sidang + Audit Kritis)</option>
                            </select>
                            <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="addSlot">+ Tambah Slot</button>
                        </div>
                    </div>

                    <div class="sc-btn-row sc-mt">
                        <button
                            type="button"
                            class="sc-btn sc-btn-primary"
                            :disabled="savingConfig || adminWriteLocked"
                            @click="emit('save-config', localConfig)"
                        >
                            {{ savingConfig ? 'Menyimpan…' : 'Simpan Semua Pengaturan' }}
                        </button>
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

            <section class="sc-card sc-mt">
                <h2 class="sc-card-title">Perkara Ditunda Hari Ini (Snooze via !cepu tunda)</h2>
                <div v-if="!snoozes || snoozes.length === 0" class="sc-empty-sm">
                    Belum ada perkara yang ditunda hari ini. Di grup WA ketik <code>!cepu tunda &lt;nomor&gt; &lt;alasan&gt;</code> untuk menunda pengingat berulang 1 hari.
                </div>
                <div v-else class="sc-snooze-list">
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

            <section class="sc-card sc-mt">
                <h2 class="sc-card-title">Riwayat Alarm WhatsApp</h2>
                <div v-if="logs.length === 0" class="sc-empty-sm">Belum ada riwayat pengiriman alarm.</div>
                <div v-else class="sc-table-wrap">
                    <table class="sc-table">
                        <thead>
                            <tr>
                                <th>Waktu Kirim</th>
                                <th>Tanggal</th>
                                <th>Slot / Pemicu</th>
                                <th>Status</th>
                                <th>Temuan</th>
                                <th>Pesan</th>
                            </tr>
                        </thead>
                        <tbody>
                            <template v-for="log in logs" :key="log.id">
                                <tr>
                                    <td>{{ formatTimestamp(log.sent_at) }}</td>
                                    <td class="sc-mono">{{ log.target_date }}</td>
                                    <td>{{ log.slot_label || log.slot_id }} ({{ log.trigger_type }})</td>
                                    <td>
                                        <span
                                            class="sc-badge"
                                            :class="log.status === 'sent' ? 'is-success' : log.status === 'failed' ? 'is-danger' : 'is-muted'"
                                        >
                                            {{ log.status }}
                                        </span>
                                    </td>
                                    <td>{{ log.case_count }} perkara / {{ log.finding_count }} temuan</td>
                                    <td>
                                        <button
                                            type="button"
                                            class="sc-btn sc-btn-sm sc-btn-ghost"
                                            @click="expandedLogId = expandedLogId === log.id ? null : log.id"
                                        >
                                            {{ expandedLogId === log.id ? 'Tutup' : 'Lihat Pesan' }}
                                        </button>
                                    </td>
                                </tr>
                                <tr v-if="expandedLogId === log.id">
                                    <td colspan="6">
                                        <pre class="sc-preview-pre">{{ log.message_text || log.error || '—' }}</pre>
                                    </td>
                                </tr>
                            </template>
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
        </Transition>
    </div>
</template>
