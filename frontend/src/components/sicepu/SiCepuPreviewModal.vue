<script setup>
import { computed, ref, watch } from 'vue'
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
    adminWriteLocked: { type: Boolean, default: false }
})

const emit = defineEmits(['close', 'change-scope', 'change-format', 'send', 'send-admin-test'])

const sendConfirmed = ref(false)
const activePageIdx = ref(0)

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

watch(
    () => [props.open, props.previewScope, props.previewFormat, props.previewData],
    () => {
        sendConfirmed.value = false
        activePageIdx.value = 0
    }
)
</script>

<template>
    <Transition name="sc-p3-modal">
        <div v-if="open" class="sc-modal-backdrop" @click.self="emit('close')">
        <div class="sc-modal" role="dialog" aria-modal="true" aria-labelledby="preview-modal-title">
            <div class="sc-modal-head">
                <h2 id="preview-modal-title">Pratinjau Pesan WhatsApp Si Cepu</h2>
                <button type="button" class="sc-btn sc-btn-sm sc-btn-ghost" @click="emit('close')">Tutup</button>
            </div>

            <div class="sc-preview-controls">
                <label class="sc-field">
                    <span>Cakupan Pesan Pengingat</span>
                    <select
                        :value="previewScope"
                        class="sc-input"
                        @change="emit('change-scope', $event.target.value)"
                    >
                        <option value="morning_schedule">Jadwal Sidang Pagi (07:45 WIB)</option>
                        <option value="bht_morning">Pengingat Pagi BHT &amp; Inzage (08:00)</option>
                        <option value="sidang_and_bht">Cek Sore Sidang, BHT &amp; Inzage (15:00 &amp; 16:00)</option>
                        <option value="weekly_recap">Rekap Kepatuhan Mingguan (Jumat 16:15)</option>
                        <option value="today">Sidang Tanggal Dipilih / Hari Ini (H+0)</option>
                        <option value="prev_workday">Sidang Hari Kerja Sebelumnya (H-1)</option>
                        <option value="audit_all">Audit Keseluruhan EIS (A–F)</option>
                        <option value="combined">Gabungan (Sidang H+0 + Audit Kritis)</option>
                    </select>
                </label>

                <div class="sc-field">
                    <span>Mode Tampilan WA</span>
                    <div class="sc-seg-group" role="group" aria-label="Mode tampilan pesan WhatsApp">
                        <button
                            type="button"
                            class="sc-seg-btn"
                            :class="{ 'is-active': previewFormat === 'image' }"
                            :disabled="previewBusy"
                            @click="emit('change-format', 'image')"
                        >
                            Screenshot
                        </button>
                        <button
                            type="button"
                            class="sc-seg-btn"
                            :class="{ 'is-active': previewFormat === 'compact' }"
                            :disabled="previewBusy"
                            @click="emit('change-format', 'compact')"
                        >
                            Teks Ringkas
                        </button>
                        <button
                            type="button"
                            class="sc-seg-btn"
                            :class="{ 'is-active': previewFormat === 'detailed' }"
                            :disabled="previewBusy"
                            @click="emit('change-format', 'detailed')"
                        >
                            Teks Lengkap
                        </button>
                    </div>
                </div>
            </div>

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
                    <div class="sc-preview-caption">{{ previewData.caption }}</div>
                    <div v-if="previewImages.length > 1" class="sc-preview-page-tabs" role="tablist" aria-label="Halaman gambar pratinjau">
                        <button
                            v-for="(img, idx) in previewImages"
                            :key="`page-${idx}`"
                            type="button"
                            role="tab"
                            class="sc-seg-btn"
                            :class="{ 'is-active': activePageIdx === idx }"
                            :aria-selected="activePageIdx === idx"
                            @click="activePageIdx = idx"
                        >
                            Hal {{ img.pageNumber || idx + 1 }}/{{ img.totalPages || previewImages.length }}
                        </button>
                    </div>
                    <div class="sc-preview-img-wrap">
                        <img
                            :src="currentImage.dataUrl"
                            :alt="`Pratinjau screenshot Si Cepu ${previewData.targetDate || ''} hal ${activePageIdx + 1}`"
                            class="sc-preview-img"
                        />
                    </div>
                    <div class="sc-preview-img-bar">
                        <span class="sc-meta-line">
                            Lampiran PNG ({{ currentImage.width || 860 }}×{{ currentImage.height || 'auto' }}px)
                            <template v-if="previewImages.length > 1"> · Halaman {{ activePageIdx + 1 }} dari {{ previewImages.length }}</template>
                            · {{ previewData.mentions?.length || 0 }} @mention
                        </span>
                        <a
                            :href="currentImage.dataUrl"
                            :download="downloadFilename"
                            class="sc-btn sc-btn-sm sc-btn-ghost"
                        >
                            {{ previewImages.length > 1 ? `Unduh Hal ${activePageIdx + 1} (PNG)` : 'Unduh PNG' }}
                        </a>
                    </div>
                </div>

                <template v-else>
                    <div v-if="previewData.imageError" class="sc-alert is-warn">
                        Gagal membuat gambar pratinjau ({{ previewData.imageError }}). Menampilkan format teks sebagai cadangan.
                    </div>
                    <pre class="sc-preview-pre">{{ previewData.text }}</pre>
                </template>

                <label class="sc-check">
                    <input v-model="sendConfirmed" type="checkbox" />
                    <span>
                        {{ previewData.format === 'image' && previewData.imageDataUrl
                            ? 'Saya pastikan screenshot & pengantar singkat ini siap dikirim ke grup WhatsApp tujuan sekarang.'
                            : 'Saya pastikan pesan ini siap dikirim ke grup WhatsApp tujuan sekarang.' }}
                    </span>
                </label>

                <div v-if="adminWriteLocked" class="sc-alert is-warn">
                    Kirim manual dikunci oleh PIN Admin. Buka PIN terlebih dahulu di tab <strong>Pengaturan WA</strong>.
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
</template>
