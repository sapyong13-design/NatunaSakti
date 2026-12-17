<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({ message: { type: String, required: true } })
const feedback = ref('')
const details = ref(null)
const raw = ref(null)

const label = computed(() => {
    const text = props.message
    const definition = text.match(/Definition mismatch for ['"]([^'"]+)['"] column/i)
    if (definition) return `Definisi kolom berbeda. Log menyebut ${definition[1]}.`
    if (/Field count not equal|column count doesn't match/i.test(text)) return 'Jumlah kolom berbeda antara sumber dan target.'
    if (/Column NAME mismatch/i.test(text)) return 'Nama kolom berbeda antara sumber dan target.'
    const key = text.match(/(primary|unique) key mismatch/i)
    if (key) return `Definisi ${key[1].toLowerCase()} key berbeda.`
    const column = text.match(/(?:Data too long for|Data truncated for|Unknown) column ['`]([^'`]+)['`]/i)
    if (column) {
        const reason = /^Unknown/i.test(column[0]) ? 'Kolom tidak ditemukan' : /^Data truncated/i.test(column[0]) ? 'Data terpotong di kolom' : 'Data terlalu panjang untuk kolom'
        return `${reason} ${column[1]}.`
    }
    if (/Could not get (?:FIELD|key) information/i.test(text)) return 'Informasi struktur tabel tidak dapat dibaca.'
    if (/Access denied|bukan Administrator/i.test(text)) return 'Kredensial database/admin ditolak server tujuan.'
    if (/Lock wait timeout|Deadlock found/i.test(text)) return 'Database terkunci sementara (lock timeout), coba ulangi.'
    if (/BELUM TERKONFIRMASI|timeout/i.test(text)) return 'Koneksi ke MIS timeout saat mengirim batch data.'
    if (/502|503|504|gateway/i.test(text)) return 'Gateway server tujuan timeout sementara (502/504).'
    if (/guardrail reset/i.test(text)) return 'Reset ditahan pengaman selisih besar atau data lokal kosong.'
    if (/reset dinonaktifkan|memerlukan HTTPS/i.test(text)) return 'Tabel Badilum > Lokal dilewati karena mode tanpa reset.'
    if (/HTTP Error|Error in tunneling|Can't connect|Lost connection/i.test(text)) return 'Koneksi atau respons server sinkron bermasalah.'
    if (/error in your SQL syntax[\s\S]*\b\d+\.sinkronisasi\b/i.test(text)) {
        return 'Bug SQL bawaan file vendor (nama DB angka tanpa kutip di before.xml); sinkron data tetap dijalankan.'
    }
    if (/error in your SQL syntax/i.test(text)) return 'Sintaks SQL ditolak server.'
    const code = text.match(/Error\s+No\.\s*(\d+)/i)
    return code ? `Job melaporkan error ${code[1]}.` : text
})

watch(() => props.message, () => { feedback.value = '' })

async function copy() {
    try {
        await navigator.clipboard.writeText(props.message)
        feedback.value = 'Detail disalin.'
    } catch {
        details.value.open = true
        raw.value.focus()
        raw.value.select()
        feedback.value = 'Salin teks yang dipilih.'
    }
}
</script>

<template>
    <div class="sync-diagnostic">
        <strong>{{ label }}</strong>
        <details ref="details">
            <summary>Detail log</summary>
            <textarea ref="raw" aria-label="Detail log tersanitasi" :value="message" readonly rows="3" />
            <button type="button" class="ns-btn ns-btn-ghost" @click="copy">Salin detail</button>
            <span role="status">{{ feedback }}</span>
        </details>
    </div>
</template>

<style scoped>
.sync-diagnostic { min-width: 0; width: 100%; color: var(--sync-err-fg); overflow-wrap: anywhere; white-space: normal; text-align: left; }
.sync-diagnostic summary { cursor: pointer; color: var(--text); width: fit-content; padding-block: 3px; }
.sync-diagnostic textarea { display: block; resize: vertical; width: 100%; margin-block: 4px; padding: 6px; border: 1px solid var(--border); border-radius: 6px; color: var(--text); background: var(--bg-2); font: inherit; }
.sync-diagnostic :is(button, span) { font-size: .8rem; }
.sync-diagnostic span { margin-inline-start: 6px; color: var(--text); }
</style>
