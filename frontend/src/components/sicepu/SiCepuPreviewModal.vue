<script setup>
import { ref, watch } from 'vue'
import { formatIsoDay } from '../../lib/sicepuFormat'

const props = defineProps({
    open: { type: Boolean, default: false },
    previewData: { type: Object, default: null },
    previewBusy: { type: Boolean, default: false },
    previewScope: { type: String, default: 'today' },
    sendBusy: { type: Boolean, default: false },
    adminWriteLocked: { type: Boolean, default: false }
})

const emit = defineEmits(['close', 'change-scope', 'send'])

const sendConfirmed = ref(false)

watch(
    () => [props.open, props.previewScope],
    () => {
        sendConfirmed.value = false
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

            <label class="sc-field">
                <span>Cakupan Pesan Pengingat</span>
                <select
                    :value="previewScope"
                    class="sc-input"
                    @change="emit('change-scope', $event.target.value)"
                >
                    <option value="bht_morning">Pengingat BHT &amp; Unggah Pagi (08:00)</option>
                    <option value="sidang_and_bht">Cek Sidang Ditunda &amp; BHT Sore (15:00)</option>
                    <option value="today">Sidang Tanggal Dipilih / Hari Ini (H+0)</option>
                    <option value="prev_workday">Sidang Hari Kerja Sebelumnya (H-1)</option>
                    <option value="audit_all">Audit Keseluruhan EIS (A–F)</option>
                    <option value="combined">Gabungan (Sidang H+0 + Audit Kritis)</option>
                </select>
            </label>

            <div v-if="previewBusy" class="sc-empty-sm">Menyiapkan pratinjau pesan…</div>
            <div v-else-if="previewData" class="sc-modal-body">
                <div class="sc-meta-line">
                    Grup tujuan: <strong>{{ previewData.group_name || 'Belum dipilih' }}</strong> ·
                    Tanggal: <strong>{{ formatIsoDay(previewData.targetDate) }}</strong> ·
                    Tag aktif: <strong>{{ previewData.mentions?.length || 0 }}</strong>
                </div>

                <div v-if="previewData.untaggedNames?.length" class="sc-alert is-warn">
                    Petugas tanpa nomor WA (tidak ter-tag): {{ previewData.untaggedNames.join(', ') }}
                </div>

                <pre class="sc-preview-pre">{{ previewData.text }}</pre>

                <label class="sc-check">
                    <input v-model="sendConfirmed" type="checkbox" />
                    <span>Saya pastikan pesan ini siap dikirim ke grup WhatsApp tujuan sekarang.</span>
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
                        {{ sendBusy ? 'Mengirim…' : 'Kirim ke Grup Sekarang' }}
                    </button>
                    <button type="button" class="sc-btn sc-btn-ghost" @click="emit('close')">Batal</button>
                </div>
            </div>
        </div>
        </div>
    </Transition>
</template>
