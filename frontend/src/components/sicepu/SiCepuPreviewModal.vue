<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Icon from '../Icon.vue'
import { useCopyText } from '../../composables/useCopyText'
import { useToast } from '../../composables/useToast'
import { formatIsoDay } from '../../lib/sicepuFormat'

const props = defineProps({
    open: { type: Boolean, default: false },
    previewData: { type: Object, default: null },
    previewBusy: { type: Boolean, default: false },
    previewScope: { type: String, default: 'today' },
    previewFormat: { type: String, default: 'image' },
    sendBusy: { type: Boolean, default: false },
    sendAdminBusy: { type: Boolean, default: false },
    adminItPhone: { type: String, default: '' },
    adminWriteLocked: { type: Boolean, default: false },
    pinBusy: { type: Boolean, default: false },
    rendererStatus: { type: Object, default: null }
})

const emit = defineEmits(['close', 'change-scope', 'change-format', 'send', 'send-admin-test', 'unlock-pin'])

const sendConfirmed = ref(false)
const activePageIdx = ref(0)
const pageSlideDir = ref('forward')
const zoomOpen = ref(false)
const modalPinInput = ref('')
const { copiedKey, copyText } = useCopyText()
const toast = useToast()
const copyingImg = ref(false)
let prevBodyOverflow = null

async function copyCurrentImage() {
    const imgUrl = currentImage.value?.dataUrl
    if (!imgUrl) return
    copyingImg.value = true
    try {
        if (!navigator?.clipboard?.write || typeof ClipboardItem === 'undefined') {
            throw new Error('unsupported')
        }
        const blob = await (await fetch(imgUrl)).blob()
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        toast.success('Gambar bukti PNG disalin — siap paste ke WhatsApp!')
    } catch {
        toast.info('Salin gambar tidak didukung browser ini — gunakan Unduh PNG.')
    } finally {
        copyingImg.value = false
    }
}

const previewImages = computed(() => {
    const list = props.previewData?.images
    if (Array.isArray(list) && list.length > 0) return list
    if (props.previewData?.imageDataUrl) {
        return [
            {
                dataUrl: props.previewData.imageDataUrl,
                width: props.previewData.imageWidth,
                height: props.previewData.imageHeight,
                pageNumber: 1,
                totalPages: 1
            }
        ]
    }
    return []
})

const currentImage = computed(() => previewImages.value[activePageIdx.value] || previewImages.value[0] || null)

const downloadFilename = computed(() => {
    const scope = props.previewData?.scope || props.previewScope || 'sicepu'
    const date = props.previewData?.targetDate || 'terbaru'
    const pagePart = previewImages.value.length > 1 ? `-hal${activePageIdx.value + 1}` : ''
    return `sicepu-${scope}-${date}${pagePart}.png`
})

function goToPage(idx) {
    const total = previewImages.value.length
    if (total <= 1 || idx < 0 || idx >= total || idx === activePageIdx.value) return
    pageSlideDir.value = idx < activePageIdx.value ? 'back' : 'forward'
    activePageIdx.value = idx
}

function submitModalPin() {
    const clean = modalPinInput.value.trim()
    if (!clean) return
    emit('unlock-pin', clean)
    modalPinInput.value = ''
}

function handleModalKeydown(e) {
    if (!props.open) return
    if (e.key === 'Escape') {
        e.preventDefault()
        if (zoomOpen.value) zoomOpen.value = false
        else emit('close')
        return
    }
    const tag = String(e.target?.tagName || '')
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if (!zoomOpen.value && previewImages.value.length > 1) {
        if (e.key === 'ArrowRight') {
            e.preventDefault()
            goToPage((activePageIdx.value + 1) % previewImages.value.length)
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            goToPage((activePageIdx.value - 1 + previewImages.value.length) % previewImages.value.length)
        }
    }
}

watch(
    () => props.open,
    isOpen => {
        if (typeof document !== 'undefined') {
            if (isOpen) {
                if (prevBodyOverflow === null) prevBodyOverflow = document.body.style.overflow || ''
                document.body.style.overflow = 'hidden'
                window.addEventListener('keydown', handleModalKeydown)
            } else {
                zoomOpen.value = false
                if (prevBodyOverflow !== null) {
                    document.body.style.overflow = prevBodyOverflow
                    prevBodyOverflow = null
                }
                window.removeEventListener('keydown', handleModalKeydown)
            }
        }
    },
    { immediate: true }
)

onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleModalKeydown)
    }
    if (typeof document !== 'undefined' && prevBodyOverflow !== null) {
        document.body.style.overflow = prevBodyOverflow
        prevBodyOverflow = null
    }
})

watch(
    () => [props.open, props.previewScope, props.previewFormat, props.previewData],
    () => {
        sendConfirmed.value = false
        activePageIdx.value = 0
        pageSlideDir.value = 'forward'
        zoomOpen.value = false
    }
)
</script>

<template>
    <Transition name="sc-p3-modal">
        <div v-if="open" class="sc-modal-backdrop" @click.self="emit('close')">
        <div class="sc-modal" role="dialog" aria-modal="true" aria-labelledby="preview-modal-title">
            <div class="sc-modal-head-pinned">
                <div class="sc-modal-head-compact">
                    <div class="sc-modal-title-group">
                        <h2 id="preview-modal-title">Pratinjau WA</h2>
                        <span
                            v-if="(previewData?.rendererStatus || rendererStatus) && !(previewData?.rendererStatus || rendererStatus).ready"
                            class="sc-renderer-pill is-fallback"
                            :title="(previewData?.rendererStatus || rendererStatus).error || 'Menggunakan cadangan teks'"
                        >
                            Fallback Teks
                        </span>
                    </div>

                    <select
                        :value="previewScope"
                        aria-label="Cakupan pesan pengingat"
                        class="sc-input sc-preview-scope-select"
                        @change="emit('change-scope', $event.target.value)"
                    >
                        <optgroup label="Utama">
                            <option value="sidang_and_bht">Cek Sore Sidang, BHT &amp; Inzage (15:00)</option>
                            <option value="morning_schedule">Jadwal Sidang Pagi (07:45)</option>
                            <option value="bht_morning">Pengingat Pagi BHT &amp; Inzage (08:00)</option>
                            <option value="today">Sidang Hari Ini (H+0)</option>
                            <option value="prev_workday">Hari Kerja Sebelumnya (H-1)</option>
                            <option value="tomorrow">Agenda &amp; Tenggat Besok</option>
                            <option value="critical_only">Pantauan Kritis Pimpinan</option>
                        </optgroup>
                        <optgroup label="Filter Khusus">
                            <option value="bas_only">Belum E-Doc BAS</option>
                            <option value="putusan_only">Putusan &amp; Anonimisasi</option>
                            <option value="inzage">Inzage Upaya Hukum</option>
                            <option value="audit_all">Audit Keseluruhan EIS (A–F)</option>
                            <option value="combined">Gabungan (Sidang + Audit)</option>
                            <option value="weekly_recap">Rekap Mingguan (Jumat 16:15)</option>
                        </optgroup>
                    </select>

                    <div class="sc-modal-head-right">
                        <button
                            type="button"
                            class="sc-format-link"
                            :disabled="previewBusy"
                            @click="emit('change-format', previewFormat === 'image' ? 'compact' : 'image')"
                        >
                            {{ previewFormat === 'image' ? 'Lihat versi teks' : 'Kembali ke PNG' }}
                        </button>
                        <button
                            v-if="previewFormat !== 'image'"
                            type="button"
                            class="sc-format-link is-muted"
                            :disabled="previewBusy"
                            @click="emit('change-format', previewFormat === 'compact' ? 'detailed' : 'compact')"
                        >
                            {{ previewFormat === 'compact' ? 'Teks lengkap' : 'Teks ringkas' }}
                        </button>
                        <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('close')">Tutup</button>
                    </div>
                </div>
            </div>

            <div class="sc-modal-scroll-body">
            <div v-if="previewBusy" class="sc-empty-sm">Menyiapkan pratinjau screenshot &amp; pesan WA…</div>
            <div v-else-if="previewData" class="sc-modal-body">
                <div class="sc-meta-line">
                    Grup tujuan: <strong>{{ previewData.group_name || 'Belum dipilih' }}</strong> ·
                    Tanggal: <strong>{{ formatIsoDay(previewData.targetDate) }}</strong> ·
                    Tag aktif: <strong>{{ previewData.mentions?.length || 0 }}</strong>
                </div>

                <div v-if="previewData.safetyNotice?.isWarning" class="sc-alert is-warn">
                    <strong>Peringatan Waktu ({{ previewData.safetyNotice.label }}):</strong>
                    {{ previewData.safetyNotice.reason }}
                </div>

                <div v-if="previewData.untaggedNames?.length" class="sc-alert is-warn">
                    Petugas tanpa nomor WA (tidak ter-tag): {{ previewData.untaggedNames.join(', ') }}
                </div>

                <div v-if="previewData.format === 'image' && currentImage" class="sc-preview-wa-card">
                    <div class="sc-preview-caption-row">
                        <div class="sc-preview-caption">{{ previewData.caption }}</div>
                        <button
                            v-if="previewData.caption"
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost sc-copy-caption-btn"
                            @click="copyText(previewData.caption, 'wa-caption')"
                        >
                            <Icon :name="copiedKey === 'wa-caption' ? 'check' : 'copy'" :size="12" />
                            <span>{{ copiedKey === 'wa-caption' ? 'Disalin' : 'Salin Pengantar' }}</span>
                        </button>
                    </div>
                    <div v-if="previewImages.length > 1" class="sc-preview-page-tabs" role="tablist" aria-label="Halaman gambar pratinjau">
                        <button
                            v-for="(img, idx) in previewImages"
                            :key="`page-${idx}`"
                            type="button"
                            role="tab"
                            class="sc-seg-btn"
                            :class="{ 'is-active': activePageIdx === idx }"
                            :aria-selected="activePageIdx === idx"
                            @click="goToPage(idx)"
                        >
                            Hal {{ img.pageNumber || idx + 1 }}/{{ img.totalPages || previewImages.length }}
                        </button>
                    </div>
                    <div class="sc-preview-img-wrap">
                        <Transition :name="pageSlideDir === 'back' ? 'sc-page-flip-back' : 'sc-page-flip'" mode="out-in">
                            <img
                                :key="`img-page-${activePageIdx}-${currentImage.dataUrl?.slice(-18) || 'x'}`"
                                :src="currentImage.dataUrl"
                                :alt="`Pratinjau screenshot Si Cepu ${previewData.targetDate || ''} hal ${activePageIdx + 1}`"
                                class="sc-preview-img is-zoomable"
                                title="Klik untuk perbesar 1:1"
                                @click="zoomOpen = true"
                            />
                        </Transition>
                    </div>
                    <div class="sc-preview-img-bar">
                        <span class="sc-meta-line">
                            Lampiran PNG ({{ currentImage.width || 860 }}×{{ currentImage.height || 'auto' }}px)
                            <template v-if="previewImages.length > 1"> · Halaman {{ activePageIdx + 1 }}/{{ previewImages.length }} (←/→)</template>
                            · {{ previewData.mentions?.length || 0 }} @mention
                        </span>
                        <div class="sc-btn-row">
                            <button
                                type="button"
                                class="sc-btn sc-btn-sm sc-btn-ghost"
                                @click="zoomOpen = true"
                            >
                                Perbesar 1:1
                            </button>
                            <button
                                type="button"
                                class="sc-btn sc-btn-sm sc-btn-ghost"
                                :disabled="copyingImg"
                                @click="copyCurrentImage"
                            >
                                {{ copyingImg ? 'Menyalin…' : 'Salin Gambar' }}
                            </button>
                            <a
                                :href="currentImage.dataUrl"
                                :download="downloadFilename"
                                class="sc-btn sc-btn-sm sc-btn-ghost"
                            >
                                {{ previewImages.length > 1 ? `Unduh Hal ${activePageIdx + 1}` : 'Unduh PNG' }}
                            </a>
                        </div>
                    </div>
                </div>

                <template v-else>
                    <div v-if="previewData.imageError" class="sc-alert is-warn">
                        Gagal membuat gambar pratinjau ({{ previewData.imageError }}). Menampilkan format teks sebagai cadangan.
                    </div>
                    <div class="sc-preview-text-actions">
                        <button
                            v-if="previewData.text"
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            @click="copyText(previewData.text, 'wa-text')"
                        >
                            <Icon :name="copiedKey === 'wa-text' ? 'check' : 'copy'" :size="12" />
                            <span>{{ copiedKey === 'wa-text' ? 'Teks Disalin' : 'Salin Teks Pesan' }}</span>
                        </button>
                    </div>
                    <pre class="sc-preview-pre">{{ previewData.text }}</pre>
                </template>
            </div>
            </div>

            <div v-if="!previewBusy && previewData" class="sc-modal-foot-pinned">
                <label class="sc-check">
                    <input v-model="sendConfirmed" type="checkbox" />
                    <span>
                        {{ previewData.format === 'image' && previewData.imageDataUrl
                            ? 'Saya pastikan screenshot & pengantar singkat ini siap dikirim ke grup WhatsApp tujuan sekarang.'
                            : 'Saya pastikan pesan ini siap dikirim ke grup WhatsApp tujuan sekarang.' }}
                    </span>
                </label>

                <div v-if="adminWriteLocked" class="sc-alert is-warn sc-alert-split">
                    <span>Kirim manual dikunci PIN Admin. Buka kunci langsung di sini:</span>
                    <div class="sc-inline-form">
                        <input
                            v-model="modalPinInput"
                            type="password"
                            class="sc-input sc-pin-input"
                            placeholder="PIN Admin"
                            aria-label="PIN Admin"
                            @keyup.enter="submitModalPin"
                        />
                        <button
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-primary"
                            :disabled="pinBusy || !modalPinInput.trim()"
                            @click="submitModalPin"
                        >
                            {{ pinBusy ? 'Membuka…' : 'Buka PIN' }}
                        </button>
                    </div>
                </div>

                <div class="sc-btn-row">
                    <button
                        type="button"
                        class="sc-btn sc-btn-primary"
                        :disabled="!sendConfirmed || sendBusy || !previewData.waConnected || !previewData.group_jid || adminWriteLocked"
                        @click="emit('send')"
                    >
                        {{ sendBusy ? 'Mengirim…' : (previewData.format === 'image' && previewData.imageDataUrl ? 'Kirim Screenshot ke Grup' : 'Kirim ke Grup Sekarang') }}
                    </button>
                    <button
                        type="button"
                        class="sc-btn sc-btn-ghost"
                        :disabled="sendAdminBusy || !previewData.waConnected || !adminItPhone || adminWriteLocked"
                        :title="!adminItPhone ? 'Isi Nomor WA Admin IT di Pengaturan WA terlebih dahulu' : 'Kirim tes pribadi (dry-run) ke WA Admin IT'"
                        @click="emit('send-admin-test')"
                    >
                        {{ sendAdminBusy ? 'Mengirim Tes…' : 'Kirim Tes ke WA Admin' }}
                    </button>
                    <button type="button" class="sc-btn sc-btn-ghost" @click="emit('close')">Batal</button>
                </div>
            </div>
        </div>
        </div>
    </Transition>

    <Teleport to="body">
        <Transition name="sc-p3-modal">
            <div v-if="open && zoomOpen && currentImage" class="sc-zoom-backdrop" @click.self="zoomOpen = false">
                <div class="sc-zoom-toolbar">
                    <span class="sc-meta-line">
                        Pratinjau 1:1 ({{ currentImage.width || 860 }}×{{ currentImage.height || 'auto' }}px)
                        <template v-if="previewImages.length > 1"> · Hal {{ activePageIdx + 1 }}/{{ previewImages.length }}</template>
                    </span>
                    <div class="sc-btn-row">
                        <button
                            v-if="previewImages.length > 1"
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            @click="goToPage((activePageIdx - 1 + previewImages.length) % previewImages.length)"
                        >
                            ← Sebelumnya
                        </button>
                        <button
                            v-if="previewImages.length > 1"
                            type="button"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                            @click="goToPage((activePageIdx + 1) % previewImages.length)"
                        >
                            Berikutnya →
                        </button>
                        <button type="button" class="sc-btn sc-btn-sm sc-btn-primary" @click="zoomOpen = false">
                            Tutup Zoom (Esc)
                        </button>
                    </div>
                </div>
                <div class="sc-zoom-stage" @click.self="zoomOpen = false">
                    <img
                        :src="currentImage.dataUrl"
                        :alt="`Zoom pratinjau Si Cepu hal ${activePageIdx + 1}`"
                        class="sc-zoom-img"
                    />
                </div>
            </div>
        </Transition>
    </Teleport>
</template>
