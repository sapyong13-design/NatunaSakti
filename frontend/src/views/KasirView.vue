<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import PageHeader from '../components/shell/PageHeader.vue'
import TacticalEmptyArt from '../components/art/TacticalEmptyArt.vue'
import Icon from '../components/Icon.vue'
import { generatePenutupanRekapXlsx } from '../lib/api'

const STORAGE_KEY = 'natunasakti-kasir-rekap-v1'

const BULAN = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

const bukuOptions = [
    'Buku Induk Keuangan Perkara',
    'Buku Keuangan Konsinyasi',
    'Buku Keuangan Biaya/Penawaran Konsinyasi',
    'Buku Keuangan Eksekusi',
    'Buku Keuangan Eksekusi Biaya',
    'Buku Uang Titipan Perkara Pidana',
    'Buku Keuangan PHI',
    'Buku Keuangan Eksekusi PHI',
    'Buku Keuangan Niaga',
    'Buku Keuangan Eksekusi Niaga',
    'Buku Keuangan Delegasi',
    'Buku Keuangan Hasil Lelang',
    'Buku Keuangan Biaya Proses (ATK Perdata)',
    'Buku Keuangan Biaya Proses (ATK PHI)',
    'Buku Keuangan Biaya Proses (ATK Niaga)',
    'Buku Keuangan Lain-Lain'
]

const bukuGroups = [
    {
        label: 'Perdata & Induk',
        items: [
            { value: 'Buku Induk Keuangan Perkara', label: 'Induk Keuangan Perkara' },
            { value: 'Buku Keuangan Konsinyasi', label: 'Konsinyasi' },
            { value: 'Buku Keuangan Biaya/Penawaran Konsinyasi', label: 'Biaya/Penawaran Konsinyasi' },
            { value: 'Buku Keuangan Delegasi', label: 'Delegasi' },
            { value: 'Buku Keuangan Hasil Lelang', label: 'Hasil Lelang' }
        ]
    },
    {
        label: 'Pidana & Khusus',
        items: [
            { value: 'Buku Uang Titipan Perkara Pidana', label: 'Uang Titipan Pidana' },
            { value: 'Buku Keuangan PHI', label: 'Keuangan PHI' },
            { value: 'Buku Keuangan Niaga', label: 'Keuangan Niaga' },
            { value: 'Buku Keuangan Lain-Lain', label: 'Lain-Lain' }
        ]
    },
    {
        label: 'Eksekusi & Biaya Proses',
        items: [
            { value: 'Buku Keuangan Eksekusi', label: 'Eksekusi' },
            { value: 'Buku Keuangan Eksekusi Biaya', label: 'Eksekusi Biaya' },
            { value: 'Buku Keuangan Eksekusi PHI', label: 'Eksekusi PHI' },
            { value: 'Buku Keuangan Eksekusi Niaga', label: 'Eksekusi Niaga' },
            { value: 'Buku Keuangan Biaya Proses (ATK Perdata)', label: 'Biaya Proses (ATK Perdata)' },
            { value: 'Buku Keuangan Biaya Proses (ATK PHI)', label: 'Biaya Proses (ATK PHI)' },
            { value: 'Buku Keuangan Biaya Proses (ATK Niaga)', label: 'Biaya Proses (ATK Niaga)' }
        ]
    }
]

const kategoriOptions = [
    'PNBP',
    'Biaya Pendaftaran',
    'Materai',
    'Biaya Panggilan',
    'Lain-lain'
]

const sheetTabs = [
    { id: 'input', label: 'Sheet 1 Input' },
    { id: 'laporan', label: 'Sheet 2 Laporan' },
    { id: 'rekap', label: 'Sheet 3 Rekap' }
]
const mobileSetupOpen = ref(false)

const form = reactive({
    bulan: new Date().getMonth() + 1,
    tahun: new Date().getFullYear(),
    tanggalPenutupan: new Date().toISOString().slice(0, 10),
    saldoBank: 0,
    uangTunai: 0,
    materai: 0,
    penjelasan: 'Tidak Ada Selisih'
})

const newRow = reactive({
    tanggal: new Date().toISOString().slice(0, 10),
    buku: bukuOptions[0],
    kategori: 'PNBP',
    nomorPerkara: '',
    uraian: '',
    penerimaan: 0,
    pengeluaran: 0,
    ket: ''
})

const rows = ref([])
const exporting = ref(false)
const activeSheet = ref('input')
const sheetDir = ref('forward')
const kasirTabsRef = ref(null)
const kasirTabButtons = ref([])
const kasirSlider = ref({ left: 0, width: 0, visible: false })
const kasirGliding = ref(false)
const confirmingReset = ref(false)
let kasirGlideTimer = null
let kasirResizeObserver = null
const notice = ref({ type: '', message: '' })

function triggerKasirGlide() {
    if (typeof window === 'undefined') return
    kasirGliding.value = false
    window.clearTimeout(kasirGlideTimer)
    window.requestAnimationFrame?.(() => {
        kasirGliding.value = true
        kasirGlideTimer = window.setTimeout(() => {
            kasirGliding.value = false
        }, 230)
    })
}

async function syncKasirSlider() {
    await nextTick()
    const idx = sheetTabs.findIndex(t => t.id === activeSheet.value)
    const btn = kasirTabButtons.value[idx]
    if (!btn) {
        kasirSlider.value = { left: 0, width: 0, visible: false }
        return
    }
    const slantOffset = 9
    const nextLeft = Number(btn.offsetLeft) || 0
    const nextWidth = Math.max(0, (Number(btn.offsetWidth) || 0) - slantOffset)
    const moved = Math.abs(kasirSlider.value.left - nextLeft) > 2
    kasirSlider.value = { left: nextLeft, width: nextWidth, visible: true }
    if (moved) triggerKasirGlide()
}

const kasirSliderStyle = computed(() => ({
    transform: `translateX(${kasirSlider.value.left}px)`,
    width: `${kasirSlider.value.width}px`,
    opacity: kasirSlider.value.visible ? 1 : 0
}))

async function onKasirTabKeydown(event, index) {
    let target
    if (event.key === 'ArrowRight') target = (index + 1) % sheetTabs.length
    else if (event.key === 'ArrowLeft') target = (index + sheetTabs.length - 1) % sheetTabs.length
    else if (event.key === 'Home') target = 0
    else if (event.key === 'End') target = sheetTabs.length - 1
    else return
    event.preventDefault()
    activeSheet.value = sheetTabs[target].id
    await nextTick()
    kasirTabButtons.value[target]?.focus()
}

watch(activeSheet, (nextId, prevId) => {
    const nextIdx = sheetTabs.findIndex(t => t.id === nextId)
    const prevIdx = sheetTabs.findIndex(t => t.id === prevId)
    if (nextIdx !== -1 && prevIdx !== -1 && nextIdx !== prevIdx) {
        sheetDir.value = nextIdx < prevIdx ? 'back' : 'forward'
    }
    void syncKasirSlider()
})

const rekap = computed(() => {
    return bukuOptions.map(buku => {
        const related = rows.value.filter(row => row.buku === buku)
        const penerimaan = related.reduce((sum, row) => sum + toNumber(row.penerimaan), 0)
        const pengeluaran = related.reduce((sum, row) => sum + toNumber(row.pengeluaran), 0)
        return {
            buku,
            penerimaan,
            pengeluaran,
            saldo: penerimaan - pengeluaran
        }
    })
})

const kategoriSummary = computed(() => {
    return kategoriOptions.map(kategori => {
        const related = rows.value.filter(row => row.kategori === kategori)
        const penerimaan = related.reduce((sum, row) => sum + toNumber(row.penerimaan), 0)
        const pengeluaran = related.reduce((sum, row) => sum + toNumber(row.pengeluaran), 0)
        return {
            kategori,
            count: related.length,
            penerimaan,
            pengeluaran,
            saldo: penerimaan - pengeluaran
        }
    }).filter(item => item.count > 0)
})

const totalPenerimaan = computed(() => rekap.value.reduce((sum, row) => sum + row.penerimaan, 0))
const totalPengeluaran = computed(() => rekap.value.reduce((sum, row) => sum + row.pengeluaran, 0))
const saldoPembukuan = computed(() => totalPenerimaan.value - totalPengeluaran.value)
const saldoKas = computed(() => toNumber(form.saldoBank) + toNumber(form.uangTunai) + toNumber(form.materai))
const selisih = computed(() => saldoPembukuan.value - saldoKas.value)
const namaBulan = computed(() => BULAN[form.bulan - 1] || '')
function toNumber(value) {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
}

function formatCurrency(value) {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0
    }).format(toNumber(value))
}

function formatDate(iso) {
    if (!iso) return ''
    const date = new Date(iso)
    if (isNaN(date.getTime())) return iso
    return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })
}

function addRow() {
    if (!newRow.uraian.trim()) {
        notice.value = { type: 'error', message: 'Uraian transaksi wajib diisi.' }
        return
    }

    rows.value.push({
        id: Date.now(),
        tanggal: newRow.tanggal,
        buku: newRow.buku,
        kategori: newRow.kategori,
        nomorPerkara: newRow.nomorPerkara.trim(),
        uraian: newRow.uraian.trim(),
        penerimaan: toNumber(newRow.penerimaan),
        pengeluaran: toNumber(newRow.pengeluaran),
        ket: newRow.ket.trim()
    })

    newRow.nomorPerkara = ''
    newRow.uraian = ''
    newRow.penerimaan = 0
    newRow.pengeluaran = 0
    newRow.ket = ''
    notice.value = { type: 'success', message: 'Transaksi ditambahkan.' }
}

function appendTransaction(overrides) {
    rows.value.push({
        id: Date.now() + Math.random(),
        tanggal: newRow.tanggal,
        buku: newRow.buku,
        kategori: overrides.kategori,
        nomorPerkara: newRow.nomorPerkara.trim(),
        uraian: overrides.uraian,
        penerimaan: toNumber(overrides.penerimaan),
        pengeluaran: toNumber(overrides.pengeluaran),
        ket: overrides.ket || ''
    })
}

function addBiayaPerkaraMasuk() {
    appendTransaction({ kategori: 'PNBP', uraian: 'PNBP', penerimaan: 30000, pengeluaran: 0, ket: 'Auto biaya perkara masuk' })
    appendTransaction({ kategori: 'Biaya Pendaftaran', uraian: 'Biaya Pendaftaran', penerimaan: 50000, pengeluaran: 0, ket: 'Auto biaya perkara masuk' })
}

function addMaterai() {
    appendTransaction({ kategori: 'Materai', uraian: 'Materai', penerimaan: 10000, pengeluaran: 0, ket: 'Auto materai' })
}

function prepareBiayaPanggilan() {
    newRow.kategori = 'Biaya Panggilan'
    newRow.uraian = 'Biaya Panggilan'
    newRow.penerimaan = 0
    newRow.pengeluaran = 0
}

function removeRow(id) {
    rows.value = rows.value.filter(row => row.id !== id)
}

function saveLocal() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ form, rows: rows.value }))
}

function loadLocal() {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    try {
        const parsed = JSON.parse(raw)
        Object.assign(form, parsed.form || {})
        rows.value = Array.isArray(parsed.rows) ? parsed.rows : []
    } catch {
        rows.value = []
    }
}

function resetData() {
    rows.value = []
    form.saldoBank = 0
    form.uangTunai = 0
    form.materai = 0
    form.penjelasan = 'Tidak Ada Selisih'
    confirmingReset.value = false
    notice.value = { type: 'success', message: 'Data rekap kasir dikosongkan.' }
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

async function exportExcel() {
    exporting.value = true
    notice.value = { type: '', message: '' }
    try {
        const blob = await generatePenutupanRekapXlsx({
            bulanNama: namaBulan.value,
            tahun: form.tahun,
            rows: rows.value
        })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `REKAP_KASIR_${namaBulan.value.toUpperCase()}_${form.tahun}.xlsx`
        a.click()
        URL.revokeObjectURL(url)
        notice.value = { type: 'success', message: 'File rekap Excel dibuat.' }
    } catch (err) {
        notice.value = { type: 'error', message: 'Gagal membuat Excel: ' + err.message }
    } finally {
        exporting.value = false
    }
}

watch([form, rows], saveLocal, { deep: true })
onMounted(() => {
    loadLocal()
    void syncKasirSlider()
    if (typeof ResizeObserver !== 'undefined' && kasirTabsRef.value) {
        kasirResizeObserver = new ResizeObserver(() => { void syncKasirSlider() })
        kasirResizeObserver.observe(kasirTabsRef.value)
    }
})
onBeforeUnmount(() => {
    kasirResizeObserver?.disconnect()
    if (typeof window !== 'undefined') window.clearTimeout(kasirGlideTimer)
})
</script>

<template>
    <div class="ns-kasir-view">
        <PageHeader
            eyebrow="Kasir"
            title="Rekap Excel Kasir"
            sub="Pendataan uang kasir, rekap saldo, dan export Excel penutupan."
        />

        <div class="ns-kasir-balance-bar" :class="selisih === 0 ? 'is-ok' : 'is-diff'" aria-label="Ringkasan saldo kasir">
            <div class="ns-kb-item">
                <span class="ns-kb-label">Penerimaan</span>
                <strong class="ns-kb-val">{{ formatCurrency(totalPenerimaan) }}</strong>
            </div>
            <div class="ns-kb-item">
                <span class="ns-kb-label">Pengeluaran</span>
                <strong class="ns-kb-val">{{ formatCurrency(totalPengeluaran) }}</strong>
            </div>
            <div class="ns-kb-item">
                <span class="ns-kb-label">Saldo Pembukuan</span>
                <strong class="ns-kb-val">{{ formatCurrency(saldoPembukuan) }}</strong>
            </div>
            <div class="ns-kb-item">
                <span class="ns-kb-label">Saldo Kas</span>
                <strong class="ns-kb-val">{{ formatCurrency(saldoKas) }}</strong>
            </div>
            <div class="ns-kb-item is-selisih">
                <span class="ns-kb-label">Selisih</span>
                <div class="ns-kb-selisih-row">
                    <strong class="ns-kb-val" :class="{ danger: selisih !== 0 }">{{ formatCurrency(selisih) }}</strong>
                    <span class="ns-kasir-balance-badge" :class="selisih === 0 ? 'is-ok' : 'is-diff'">
                        {{ selisih === 0 ? 'Cocok' : 'Selisih' }}
                    </span>
                </div>
            </div>
        </div>

        <button
            type="button"
            class="ns-kasir-mobile-setup-toggle"
            :aria-expanded="mobileSetupOpen"
            @click="mobileSetupOpen = !mobileSetupOpen"
        >
            <span>
                <strong>{{ namaBulan }} {{ form.tahun }}</strong>
                <span aria-hidden="true"> · </span>
                <span :class="{ danger: selisih !== 0 }">Selisih {{ formatCurrency(selisih) }}</span>
            </span>
            <span class="ns-kasir-mobile-setup-cta">{{ mobileSetupOpen ? 'Tutup ▴' : 'Atur Saldo ▾' }}</span>
        </button>

        <section class="ns-kasir-grid" :class="{ 'is-mobile-open': mobileSetupOpen }">
            <div class="ns-panel">
                <div class="ns-panel-title">Periode & Saldo Kas</div>
                <div class="ns-form-grid">
                    <label>
                        <span>Bulan</span>
                        <select v-model.number="form.bulan">
                            <option v-for="(b, idx) in BULAN" :key="b" :value="idx + 1">{{ b }}</option>
                        </select>
                    </label>
                    <label>
                        <span>Tahun</span>
                        <input v-model.number="form.tahun" type="number">
                    </label>
                    <label>
                        <span>Tanggal Penutupan</span>
                        <input v-model="form.tanggalPenutupan" type="date">
                    </label>
                    <label>
                        <span>Saldo Bank</span>
                        <input v-model.number="form.saldoBank" type="number" min="0">
                    </label>
                    <label>
                        <span>Uang Tunai</span>
                        <input v-model.number="form.uangTunai" type="number" min="0">
                    </label>
                    <label>
                        <span>Materai</span>
                        <input v-model.number="form.materai" type="number" min="0">
                    </label>
                    <label class="is-wide">
                        <span>Penjelasan Selisih</span>
                        <input v-model="form.penjelasan" type="text">
                    </label>
                </div>
            </div>
        </section>

        <div v-if="notice.message" class="ns-kasir-notice" :class="`is-${notice.type}`" role="status" aria-live="polite">
            {{ notice.message }}
        </div>

        <div class="kasir-tabs-bar">
            <nav ref="kasirTabsRef" class="kasir-tabs" role="tablist" aria-label="Sheet rekap kasir">
                <span class="kasir-tab-slider" :class="{ 'is-gliding': kasirGliding }" :style="kasirSliderStyle" aria-hidden="true" />
                <button
                    v-for="(tab, idx) in sheetTabs"
                    :key="tab.id"
                    :ref="el => kasirTabButtons[idx] = el"
                    type="button"
                    role="tab"
                    :class="{ active: activeSheet === tab.id }"
                    :aria-selected="activeSheet === tab.id"
                    :tabindex="activeSheet === tab.id ? 0 : -1"
                    @click="activeSheet = tab.id"
                    @keydown="onKasirTabKeydown($event, idx)"
                >
                    {{ tab.label }}
                </button>
            </nav>

            <div class="ns-actions">
                <Transition name="ns-inline-confirm-fade" mode="out-in">
                    <div v-if="confirmingReset" key="confirm" class="ns-inline-confirm" role="status">
                        <span>Kosongkan semua?</span>
                        <button type="button" class="ns-btn ns-btn-sm ns-btn-danger" @click="resetData">Ya, Kosongkan</button>
                        <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="confirmingReset = false">Batal</button>
                    </div>
                    <button v-else key="reset" type="button" class="ns-btn ns-btn-sm ns-btn-ghost" :disabled="!rows.length" @click="confirmingReset = true">
                        <Icon name="trash" :size="14" />
                        Kosongkan
                    </button>
                </Transition>
                <button type="button" class="ns-btn ns-btn-sm ns-btn-primary" :disabled="exporting || !rows.length" @click="exportExcel">
                    <Icon name="download" :size="14" />
                    {{ exporting ? 'Mengekspor…' : 'Export Excel' }}
                </button>
            </div>
        </div>

        <section v-show="activeSheet === 'input'" :data-dir="sheetDir" class="ns-panel kasir-sheet-panel">
            <div class="ns-panel-head-row">
                <div class="ns-panel-title">Sheet 1 Input Transaksi</div>
                <div class="ns-quick-actions">
                    <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="addBiayaPerkaraMasuk">
                        <Icon name="filePlus" :size="13" />
                        + Biaya Perkara Masuk
                    </button>
                    <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="addMaterai">
                        <Icon name="filePlus" :size="13" />
                        + Materai 10.000
                    </button>
                    <button type="button" class="ns-btn ns-btn-sm ns-btn-ghost" @click="prepareBiayaPanggilan">
                        <Icon name="filePlus" :size="13" />
                        + Biaya Panggilan
                    </button>
                </div>
            </div>
            <div class="ns-transaction-form">
                <label class="ns-tf-field">
                    <span>Tanggal</span>
                    <input v-model="newRow.tanggal" type="date">
                </label>
                <label class="ns-tf-field ns-tf-buku">
                    <span>Buku Kasir</span>
                    <select v-model="newRow.buku" aria-label="Pilih buku kasir">
                        <optgroup v-for="group in bukuGroups" :key="group.label" :label="group.label">
                            <option v-for="item in group.items" :key="item.value" :value="item.value">{{ item.label }}</option>
                        </optgroup>
                    </select>
                </label>
                <label class="ns-tf-field">
                    <span>Kategori</span>
                    <select v-model="newRow.kategori">
                        <option v-for="kategori in kategoriOptions" :key="kategori" :value="kategori">{{ kategori }}</option>
                    </select>
                </label>
                <label class="ns-tf-field">
                    <span>Nomor Perkara</span>
                    <input v-model="newRow.nomorPerkara" type="text" placeholder="Contoh: 12/Pdt.G/2026">
                </label>
                <label class="ns-tf-field ns-tf-uraian">
                    <span>Uraian</span>
                    <input v-model="newRow.uraian" type="text" placeholder="Uraian transaksi">
                </label>
                <label class="ns-tf-field">
                    <span>Penerimaan (Rp)</span>
                    <input v-model.number="newRow.penerimaan" type="number" min="0" placeholder="0">
                </label>
                <label class="ns-tf-field">
                    <span>Pengeluaran (Rp)</span>
                    <input v-model.number="newRow.pengeluaran" type="number" min="0" placeholder="0">
                </label>
                <label class="ns-tf-field">
                    <span>Keterangan</span>
                    <input v-model="newRow.ket" type="text" placeholder="Opsional">
                </label>
                <div class="ns-tf-submit">
                    <button class="ns-btn ns-btn-primary" @click="addRow">
                        <Icon name="filePlus" :size="14" />
                        Tambah
                    </button>
                </div>
            </div>
        </section>

        <section v-show="activeSheet === 'rekap'" :data-dir="sheetDir" class="ns-panel kasir-sheet-panel">
            <div class="ns-panel-title">Sheet 3 Rekap Per Buku</div>
            <div class="ns-table-wrap">
                <table class="kasir-rekap-table">
                    <thead>
                        <tr>
                            <th>Buku</th>
                            <th class="is-num">Penerimaan</th>
                            <th class="is-num">Pengeluaran</th>
                            <th class="is-num">Saldo</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in rekap" :key="row.buku">
                            <td data-label="Buku">{{ row.buku }}</td>
                            <td data-label="Penerimaan" class="is-num">{{ formatCurrency(row.penerimaan) }}</td>
                            <td data-label="Pengeluaran" class="is-num">{{ formatCurrency(row.pengeluaran) }}</td>
                            <td data-label="Saldo" class="is-num">{{ formatCurrency(row.saldo) }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <div v-if="kategoriSummary.length" class="ns-panel-title" style="margin-top: 16px;">Ringkasan Per Kategori</div>
            <div v-if="kategoriSummary.length" class="ns-table-wrap">
                <table class="kasir-kat-table">
                    <thead>
                        <tr>
                            <th>Kategori</th>
                            <th class="is-num">Transaksi</th>
                            <th class="is-num">Penerimaan</th>
                            <th class="is-num">Pengeluaran</th>
                            <th class="is-num">Saldo</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="item in kategoriSummary" :key="item.kategori">
                            <td data-label="Kategori">{{ item.kategori }}</td>
                            <td data-label="Transaksi" class="is-num">{{ item.count }}</td>
                            <td data-label="Penerimaan" class="is-num">{{ formatCurrency(item.penerimaan) }}</td>
                            <td data-label="Pengeluaran" class="is-num">{{ formatCurrency(item.pengeluaran) }}</td>
                            <td data-label="Saldo" class="is-num">{{ formatCurrency(item.saldo) }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>

        <section v-show="activeSheet === 'input'" :data-dir="sheetDir" class="ns-panel kasir-sheet-panel">
            <div class="ns-panel-title">Sheet 1 Input</div>
            <div class="ns-table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>No</th>
                            <th>Tanggal</th>
                            <th>Buku</th>
                            <th>Kategori</th>
                            <th>Nomor Perkara</th>
                            <th>Uraian</th>
                            <th class="is-num">Penerimaan</th>
                            <th class="is-num">Pengeluaran</th>
                            <th>Ket</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-if="!rows.length">
                            <td colspan="10" class="ns-empty">
                                <TacticalEmptyArt
                                    compact
                                    title="Belum ada transaksi"
                                    subtitle="Tambahkan baris transaksi pada formulir input untuk mulai merekap."
                                />
                            </td>
                        </tr>
                        <tr v-for="(row, idx) in rows" :key="row.id">
                            <td data-label="No">{{ idx + 1 }}</td>
                            <td data-label="Tanggal">{{ formatDate(row.tanggal) }}</td>
                            <td data-label="Buku">{{ row.buku }}</td>
                            <td data-label="Kategori">{{ row.kategori || '-' }}</td>
                            <td data-label="No. Perkara">{{ row.nomorPerkara || '-' }}</td>
                            <td data-label="Uraian">{{ row.uraian }}</td>
                            <td data-label="Penerimaan" class="is-num">{{ formatCurrency(row.penerimaan) }}</td>
                            <td data-label="Pengeluaran" class="is-num">{{ formatCurrency(row.pengeluaran) }}</td>
                            <td data-label="Ket">{{ row.ket || '-' }}</td>
                            <td data-label="Aksi">
                                <button class="ns-icon-btn" @click="removeRow(row.id)" title="Hapus" aria-label="Hapus transaksi">
                                    <Icon name="trash" :size="14" />
                                </button>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>

        <section v-show="activeSheet === 'laporan'" :data-dir="sheetDir" class="ns-panel kasir-sheet-panel">
            <div class="ns-panel-title">Sheet 2 Laporan Mengikuti Sheet 1</div>
            <div class="ns-table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>No</th>
                            <th>Uraian Laporan</th>
                            <th class="is-num">Penerimaan</th>
                            <th class="is-num">Pengeluaran</th>
                            <th class="is-num">Saldo</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-if="!rows.length">
                            <td colspan="5" class="ns-empty">Sheet 2 akan terisi dari Sheet 1</td>
                        </tr>
                        <tr v-for="(row, idx) in rows" :key="`lap-${row.id}`">
                            <td>{{ idx + 1 }}</td>
                            <td>{{ row.uraian }}</td>
                            <td class="is-num">{{ formatCurrency(row.penerimaan) }}</td>
                            <td class="is-num">{{ formatCurrency(row.pengeluaran) }}</td>
                            <td class="is-num">{{ formatCurrency(toNumber(row.penerimaan) - toNumber(row.pengeluaran)) }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>
    </div>
</template>

<style scoped>
.ns-kasir-view {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    width: 100%;
    max-width: 1480px;
    min-width: 0;
    margin-inline: auto;
}

.ns-kasir-mobile-setup-toggle {
    display: none;
}

.ns-kasir-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    align-items: stretch;
    min-width: 0;
}

.ns-kasir-balance-bar {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 12px 0;
    align-items: center;
    padding: 13px 18px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg-2);
    transition: background-color 200ms ease, border-color 200ms ease;
}

.ns-kasir-balance-bar.is-ok {
    border-color: color-mix(in srgb, var(--success, #10b981) 34%, var(--border));
    background: color-mix(in srgb, var(--success, #10b981) 5%, var(--bg-2));
}

.ns-kasir-balance-bar.is-diff {
    border-color: color-mix(in srgb, var(--danger, #dc2626) 40%, var(--border));
    background: color-mix(in srgb, var(--danger, #dc2626) 6%, var(--bg-2));
}

.ns-kb-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding-inline-end: 12px;
}

.ns-kb-item + .ns-kb-item {
    border-inline-start: 1px solid var(--border-soft, var(--border));
    padding-inline-start: 16px;
}

.ns-kb-item.is-selisih {
    padding-inline-end: 0;
}

.ns-kb-label {
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-3);
}

.ns-kb-val {
    font-family: var(--font-mono);
    font-size: 1rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    white-space: nowrap;
}

.ns-kb-val.danger {
    color: var(--danger, #dc2626);
}

.ns-kb-selisih-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

.ns-kb-divider {
    width: 1px;
    height: 28px;
    background: var(--border-soft, var(--border));
    flex-shrink: 0;
}

@media (max-width: 900px) {
    .ns-kasir-balance-bar {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px 14px;
    }
    .ns-kb-item,
    .ns-kb-item + .ns-kb-item {
        border-inline-start: 0;
        padding-inline: 0;
    }
    .ns-kb-item.is-selisih {
        grid-column: 1 / -1;
        padding-top: 8px;
        border-top: 1px solid var(--border-soft, var(--border));
    }
}

@media (max-width: 768px) {
    .ns-kasir-mobile-setup-toggle {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        min-height: 44px;
        padding: 10px 14px;
        border-radius: 10px;
        border: 1px solid var(--border);
        background: var(--surface);
        color: var(--text);
        font: inherit;
        font-size: 0.84rem;
        cursor: pointer;
    }

    .ns-kasir-mobile-setup-toggle .danger {
        color: var(--danger, #dc2626);
        font-weight: 700;
    }

    .ns-kasir-mobile-setup-cta {
        color: var(--p3-text-accent, var(--accent));
        font-weight: 700;
        white-space: nowrap;
    }

    .ns-kasir-grid:not(.is-mobile-open) {
        display: none;
    }
}

.ns-kasir-balance-badge {
    width: fit-content;
    margin-top: 0;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
}
.ns-kasir-balance-badge.is-ok {
    background: rgba(16, 185, 129, 0.14);
    color: var(--success, #15803d);
}
.ns-kasir-balance-badge.is-diff {
    background: rgba(239, 68, 68, 0.14);
    color: var(--danger, #dc2626);
}
.ns-panel-head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 12px;
}
.ns-panel-head-row .ns-panel-title {
    margin-bottom: 0;
}
.ns-panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px;
    min-width: 0;
}

.ns-panel-title {
    margin-bottom: 12px;
    color: var(--text);
    font-size: 13px;
    font-weight: 700;
}

.ns-form-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
}

label {
    display: grid;
    gap: 6px;
    color: var(--text-2);
    font-size: 12px;
}

label.is-wide {
    grid-column: 1 / -1;
}

input,
select {
    width: 100%;
    height: 36px;
    border: 1px solid var(--control-border, var(--border));
    border-radius: 8px;
    padding: 0 10px;
    background: var(--control-bg, var(--surface));
    box-shadow: var(--control-shadow, none);
    color: var(--text);
    outline: 0;
    transition: border-color 150ms ease, box-shadow 150ms ease;
}

input:focus-visible,
select:focus-visible {
    border-color: var(--p3-cyan, var(--accent));
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.ns-summary {
    display: grid;
    gap: 12px;
    align-content: center;
}

.ns-summary div {
    display: grid;
    gap: 4px;
}

.ns-summary span {
    color: var(--text-3);
    font-size: 12px;
}

.ns-summary strong {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    color: var(--text);
    font-size: 20px;
}

.ns-summary strong.danger {
    color: var(--danger, #dc2626);
}

.ns-excel-toolbar {
    display: grid;
    gap: 10px;
}

.ns-quick-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}

.ns-quick-actions .ns-btn {
    min-height: 34px;
    height: 34px;
    transition: border-color 140ms ease, color 140ms ease, background-color 140ms ease;
}

.ns-quick-actions .ns-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
}

.kasir-tabs-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 14px;
    border-bottom: 2px solid var(--border);
    padding-bottom: 0;
}

.kasir-tabs {
    position: relative;
    display: flex;
    flex-wrap: nowrap;
    gap: 6px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
}

.kasir-tabs::-webkit-scrollbar {
    display: none;
}

.kasir-tab-slider {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    clip-path: polygon(1px 0, 100% 0, calc(100% - 1px) 100%, 0 100%);
    background: var(--p3-cyan, #38bdf8);
    box-shadow: 0 -1px 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 45%, transparent);
    pointer-events: none;
    z-index: 2;
    transition: transform 240ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), width 240ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), opacity 160ms ease;
}

.kasir-tab-slider::after {
    content: '';
    position: absolute;
    inset: 0;
    background: inherit;
    clip-path: inherit;
    pointer-events: none;
}

.kasir-tab-slider.is-gliding::after {
    animation: ns-slider-smear-x 220ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.kasir-tabs button {
    position: relative;
    z-index: 1;
    overflow: hidden;
    flex: 0 0 auto;
    min-height: 0;
    padding: 10px 18px;
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-family: var(--font-display);
    font-size: 0.94rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    white-space: nowrap;
    cursor: pointer;
    clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%);
    transition: background-color 150ms ease, color 150ms ease;
}

.kasir-tabs button::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 -45%;
    width: 36%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.34), transparent);
    transform: translateX(-140%) skewX(-24deg);
    pointer-events: none;
    opacity: 0;
}

.kasir-tabs button:hover:not(.active) {
    color: var(--text);
    background: var(--p3-cobalt-soft, var(--accent-soft));
}

.kasir-tabs button.active {
    color: #fff;
    background: var(--p3-slash-grad, var(--accent));
    animation: ns-cyan-edge-flash 260ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.kasir-tabs button.active::before {
    opacity: 1;
    animation: ns-slash-lock 240ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

@media (prefers-reduced-motion: reduce) {
    .kasir-tabs button.active,
    .kasir-tabs button.active::before,
    .ns-kasir-balance-badge {
        animation: none !important;
    }
}
html.ns-reduced-motion .kasir-tabs button.active,
html.ns-reduced-motion .kasir-tabs button.active::before,
html.ns-reduced-motion .ns-kasir-balance-badge {
    animation: none !important;
}

.kasir-sheet-panel {
    animation: ns-p3-tab-in 190ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.kasir-sheet-panel[data-dir="back"] {
    animation: ns-p3-card-in 190ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.ns-inline-confirm {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 30px;
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--danger);
}

.ns-inline-confirm-fade-enter-active,
.ns-inline-confirm-fade-leave-active {
    transition: opacity 140ms cubic-bezier(0.16, 1, 0.3, 1), transform 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.ns-inline-confirm-fade-enter-from,
.ns-inline-confirm-fade-leave-to {
    opacity: 0;
    transform: translateY(-3px) scale(0.97);
}
@media (prefers-reduced-motion: reduce) {
    .ns-inline-confirm-fade-enter-active,
    .ns-inline-confirm-fade-leave-active {
        transition: none;
    }
}
html.ns-reduced-motion .ns-inline-confirm-fade-enter-active,
html.ns-reduced-motion .ns-inline-confirm-fade-leave-active {
    transition: none;
}

.ns-kasir-notice {
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
}

.ns-kasir-notice.is-success {
    border-color: color-mix(in srgb, var(--success, #4A7C59) 32%, var(--border));
    background: color-mix(in srgb, var(--success, #4A7C59) 10%, var(--surface));
}

.ns-kasir-notice.is-error {
    border-color: color-mix(in srgb, var(--danger, #C75B4A) 32%, var(--border));
    background: color-mix(in srgb, var(--danger, #C75B4A) 10%, var(--surface));
}

.ns-transaction-form {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px 12px;
    align-items: end;
}

.ns-tf-field {
    display: grid;
    gap: 5px;
    min-width: 0;
}

.ns-tf-field > span {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-2);
}

.ns-tf-field select {
    padding-right: 28px;
}

.ns-tf-buku {
    grid-column: span 2;
}

.ns-tf-uraian {
    grid-column: span 3;
}

.ns-tf-submit {
    display: flex;
    align-items: end;
    justify-content: flex-end;
}

.ns-tf-submit .ns-btn {
    width: 100%;
    height: 36px;
    justify-content: center;
}

.ns-actions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    min-height: 36px;
    flex-wrap: wrap;
    gap: 8px;
}

.ns-actions .ns-btn-primary:disabled {
    opacity: 0.68;
    background: var(--surface-2);
    color: var(--text-2);
    border: 1px solid var(--border);
    box-shadow: none;
    cursor: not-allowed;
}

.ns-table-wrap {
    overflow-x: auto;
    scrollbar-gutter: stable;
    -webkit-overflow-scrolling: touch;
}

table {
    width: 100%;
    min-width: 900px;
    border-collapse: collapse;
    font-size: 12px;
}

th,
td {
    padding: 10px 12px;
    border-bottom: 1px solid var(--border-soft, var(--border));
    text-align: left;
    vertical-align: top;
}

th {
    color: var(--text-2);
    background: var(--surface-2);
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    white-space: nowrap;
}

th.is-num,
td.is-num {
    text-align: right;
    font-variant-numeric: tabular-nums;
}

td.is-num {
    font-family: var(--font-mono);
}

tbody tr {
    transition: background-color 140ms ease, box-shadow 140ms ease;
}

tbody tr:hover {
    background-color: var(--row-hover, var(--p3-cobalt-soft, var(--surface-2)));
    background-image: linear-gradient(90deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 10%, transparent) 0%, transparent 60%);
    box-shadow: inset 3px 0 0 var(--p3-cyan, var(--accent));
}

td {
    color: var(--text);
    overflow-wrap: anywhere;
}

td:nth-child(1),
td:nth-child(4) {
    font-variant-numeric: tabular-nums;
}

.ns-empty {
    height: 90px;
    text-align: center;
    color: var(--text-3);
    font-weight: 600;
}

.ns-icon-btn {
    display: inline-grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--surface);
    color: var(--text-2);
    cursor: pointer;
}

.ns-icon-btn:hover {
    color: var(--danger, #dc2626);
    border-color: currentColor;
}

@media (max-width: 1200px) {
    .ns-kasir-grid {
        grid-template-columns: 1fr;
    }

    .ns-transaction-form {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .ns-tf-buku,
    .ns-tf-uraian {
        grid-column: span 2;
    }
}

@media (max-width: 700px) {
    .kasir-tabs-bar {
        flex-direction: column;
        align-items: stretch;
        gap: 8px;
    }

    .kasir-tabs {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 2px;
        width: 100%;
        overflow-x: visible;
    }

    .kasir-tabs button {
        justify-content: center;
        text-align: center;
        min-height: 40px;
        padding: 8px 4px;
        font-size: 0.78rem;
        clip-path: none;
        border-radius: 8px 8px 0 0;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .ns-form-grid,
    .ns-transaction-form {
        grid-template-columns: 1fr;
    }

    .ns-tf-buku,
    .ns-tf-uraian,
    .ns-tf-submit {
        grid-column: 1 / -1;
    }

    .ns-panel {
        padding: 12px;
    }

    .ns-quick-actions {
        flex-wrap: nowrap;
        overflow-x: auto;
        scrollbar-width: none;
        width: 100%;
        padding-bottom: 2px;
    }

    .ns-quick-actions::-webkit-scrollbar {
        display: none;
    }

    .ns-quick-actions .ns-btn {
        flex: 0 0 auto;
        white-space: nowrap;
        min-height: 38px;
    }

    .ns-icon-btn {
        width: 38px;
        height: 38px;
    }

    .ns-table-wrap {
        overflow-x: visible;
    }

    table {
        min-width: 0;
        display: block;
    }

    thead {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }

    tbody {
        display: grid;
        gap: 10px;
    }

    tbody tr {
        display: grid;
        gap: 6px;
        padding: 12px;
        border: 1px solid var(--border);
        border-radius: 10px;
        background: var(--surface);
    }

    tbody td {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 2px 0;
        border-bottom: 0;
        text-align: right;
    }

    tbody td[data-label]::before {
        content: attr(data-label);
        font-size: 12px;
        font-weight: 700;
        color: var(--text-3);
        text-transform: uppercase;
        letter-spacing: 0.02em;
        text-align: left;
        flex-shrink: 0;
    }
}
</style>
