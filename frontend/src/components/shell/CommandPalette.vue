<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { API_BASE } from '../../lib/api'
import { SIDEBAR_ITEMS } from '../../data/sidebarItems.js'
import { useTheme } from '../../composables/useTheme'
import TacticalEmptyArt from '../art/TacticalEmptyArt.vue'

const router = useRouter()
const theme = useTheme()
const open = ref(false)
const query = ref('')
const cursor = ref(0)
const cases = ref([])
const loading = ref(false)
const input = ref(null)
const listRef = ref(null)
const glider = ref({ top: 0, height: 0, visible: false })
const gliderMoving = ref(false)
let debounce
let searchRequest
let glideTimer

// Halaman yang bisa dibuka: ratakan sidebar, lewati item dan grup yang dinonaktifkan.
const pages = (() => {
    const out = []
    const walk = items => {
        for (const item of items) {
            if (item.disabled) continue
            if (item.children) walk(item.children)
            else if (item.to) out.push({ kind: 'page', label: item.label, to: item.to })
        }
    }
    walk(SIDEBAR_ITEMS)
    return out
})()

function dispatchDelayedCmd(action) {
    window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('ns-cmd-action', { detail: action }))
    }, 90)
}

const quickActions = computed(() => [
    ...pages,
    {
        kind: 'action',
        label: 'Pindai Perkara Bermasalah EIS',
        detail: 'Monitoring EIS · Lacak penyebab nilai Tidak',
        run: async () => {
            await router.push('/monitoring-eis')
            dispatchDelayedCmd('eis-reconcile')
        }
    },
    {
        kind: 'action',
        label: 'Sinkron Realisasi Anggaran DIPA 01 & 03',
        detail: 'Realisasi Anggaran · Tarik PDF terbaru dari Google Drive',
        run: async () => {
            await router.push('/realisasi-anggaran')
            dispatchDelayedCmd('anggaran-sync')
        }
    },
    {
        kind: 'action',
        label: 'Cek Jadwal & Temuan SIPP Sekarang',
        detail: 'Si Cepu · Perbarui pemeriksaan sidang & BHT',
        run: async () => {
            await router.push('/si-cepu')
            dispatchDelayedCmd('sicepu-check')
        }
    },
    {
        kind: 'action',
        label: 'Tes Koneksi Tujuan Sinkron',
        detail: 'Monitoring Sinkron · Cek latensi MA, PT, Web, MIS',
        run: async () => {
            await router.push('/monitor-sinkron')
            dispatchDelayedCmd('sync-ping')
        }
    },
    {
        kind: 'action',
        label: 'Buka Catatan Rilis & Versi',
        detail: 'Lihat riwayat pembaruan & panduan modul',
        run: () => window.dispatchEvent(new CustomEvent('ns-open-release-notes'))
    },
    {
        kind: 'action',
        label: theme.mode.value === 'dark' ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap',
        detail: 'Ubah tema antarmuka',
        run: () => theme.toggle()
    }
])

const pageMatches = computed(() => {
    const q = query.value.trim().toLowerCase()
    if (!q) return quickActions.value
    return quickActions.value.filter(p =>
        p.label.toLowerCase().includes(q) || (p.detail && p.detail.toLowerCase().includes(q))
    ).slice(0, 6)
})

const items = computed(() => [
    ...pageMatches.value,
    ...cases.value.map(row => ({
        kind: 'case', id: row.id, label: row.nomor_perkara, detail: row.nama_perkara || row.para_pihak || ''
    }))
])

const empty = computed(() => !loading.value && query.value.trim().length > 1 && items.value.length === 0)

watch(query, value => {
    cursor.value = 0
    window.clearTimeout(debounce)
    searchRequest?.abort()
    const needle = value.trim()
    if (needle.length < 2) { cases.value = []; loading.value = false; return }
    loading.value = true
    debounce = window.setTimeout(async () => {
        const controller = new AbortController()
        searchRequest = controller
        try {
            const res = await fetch(`${API_BASE}/perkara?q=${encodeURIComponent(needle)}&limit=8`, { signal: controller.signal })
            if (!res.ok) throw new Error(String(res.status))
            const body = await res.json()
            cases.value = (body.data || []).map(row => ({ id: row.id, nomor_perkara: row.nomor_perkara, nama_perkara: row.nama_perkara, para_pihak: row.para_pihak }))
        } catch (error) {
            if (error.name !== 'AbortError') cases.value = []
        } finally {
            if (searchRequest === controller) loading.value = false
        }
    }, 180)
})

async function syncGlider() {
    await nextTick()
    const listEl = listRef.value
    if (!open.value || !listEl || items.value.length === 0) {
        glider.value = { top: 0, height: 0, visible: false }
        return
    }
    const opts = listEl.querySelectorAll('li[role="option"]')
    const activeEl = opts[cursor.value]
    if (!activeEl) {
        glider.value = { top: 0, height: 0, visible: false }
        return
    }
    const nextTop = activeEl.offsetTop
    const moved = glider.value.visible && Math.abs(glider.value.top - nextTop) > 2
    glider.value = {
        top: nextTop,
        height: activeEl.offsetHeight,
        visible: true
    }
    if (moved && typeof window !== 'undefined') {
        gliderMoving.value = false
        window.clearTimeout(glideTimer)
        window.requestAnimationFrame?.(() => {
            gliderMoving.value = true
            glideTimer = window.setTimeout(() => {
                gliderMoving.value = false
            }, 185)
        })
    }
    activeEl.scrollIntoView?.({ block: 'nearest' })
}

watch([cursor, () => items.value.length, open], () => {
    void syncGlider()
})

function show() {
    open.value = true
    query.value = ''
    cases.value = []
    cursor.value = 0
    nextTick(() => {
        input.value?.focus()
        void syncGlider()
    })
}

function hide() {
    open.value = false
}

function choose(item) {
    if (!item) return
    hide()
    if (item.kind === 'action' && typeof item.run === 'function') void item.run()
    else if (item.kind === 'page') router.push(item.to)
    else router.push({ name: 'Data', query: { perkara: item.id } })
}

function onKeydown(event) {
    if (items.value.length) {
        if (event.key === 'ArrowDown') { event.preventDefault(); cursor.value = (cursor.value + 1) % items.value.length }
        else if (event.key === 'ArrowUp') { event.preventDefault(); cursor.value = (cursor.value - 1 + items.value.length) % items.value.length }
        else if (event.key === 'Enter') { event.preventDefault(); choose(items.value[cursor.value]) }
    } else if (event.key === 'Enter') {
        event.preventDefault()
    }
    if (event.key === 'Escape') { event.preventDefault(); hide() }
}

function globalKeydown(event) {
    const key = event.key?.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && key === 'k') {
        event.preventDefault()
        if (open.value) hide(); else show()
    } else if (key === '/' && !open.value && !/^(input|textarea|select)$/i.test(event.target?.tagName || '')) {
        event.preventDefault()
        show()
    }
}

onMounted(() => {
    window.addEventListener('keydown', globalKeydown)
    window.addEventListener('ns-open-command-palette', show)
})
onBeforeUnmount(() => {
    window.removeEventListener('keydown', globalKeydown)
    window.removeEventListener('ns-open-command-palette', show)
    window.clearTimeout(debounce)
    window.clearTimeout(glideTimer)
    searchRequest?.abort()
})
</script>

<template>
    <Transition name="ns-cp-fade">
        <div v-if="open" class="cp-backdrop" @click.self="hide">
            <div class="cp" role="dialog" aria-modal="true" aria-label="Pencarian cepat">
                <div class="cp-input-row">
                    <input
                        ref="input"
                        v-model="query"
                        type="text"
                        class="cp-input"
                        role="combobox"
                        aria-expanded="true"
                        aria-controls="cp-list"
                        aria-autocomplete="list"
                        placeholder="Cari nomor perkara, pihak, atau halaman…"
                        @keydown="onKeydown"
                    >
                    <button type="button" class="cp-close-btn" aria-label="Tutup pencarian" @click="hide">Tutup</button>
                </div>
                <div v-if="items.length" class="cp-section-head">
                    {{ query.trim() ? 'Hasil Pencarian' : 'Pintasan Cepat' }}
                </div>
                <ul v-if="items.length" id="cp-list" ref="listRef" class="cp-list" role="listbox">
                    <span
                        class="cp-glider"
                        :class="{ 'is-gliding': gliderMoving }"
                        :style="{
                            transform: `translateY(${glider.top}px)`,
                            height: `${glider.height}px`,
                            opacity: glider.visible ? 1 : 0
                        }"
                        aria-hidden="true"
                    />
                    <li
                        v-for="(item, index) in items"
                        :key="`${item.kind}-${item.label}`"
                        role="option"
                        :style="{ '--cp-idx': Math.min(index, 7) }"
                        :aria-selected="index === cursor"
                        :data-active="index === cursor"
                        @mouseenter="cursor = index"
                        @click="choose(item)"
                    >
                        <span class="cp-kind" :data-kind="item.kind">
                            {{ item.kind === 'page' ? 'Halaman' : item.kind === 'action' ? 'Tindakan' : 'Perkara' }}
                        </span>
                        <span class="cp-label">
                            <svg v-if="index === cursor" class="cp-shard-arrow" viewBox="0 0 8 10" width="7" height="9" aria-hidden="true">
                                <polygon points="0,0.5 8,5 0,9.5 2,5" fill="var(--p3-cyan, #38bdf8)" />
                            </svg>
                            <span>{{ item.label }}</span>
                        </span>
                        <span v-if="item.detail" class="cp-detail">{{ item.detail }}</span>
                    </li>
                </ul>
                <TacticalEmptyArt
                    v-else-if="empty"
                    compact
                    title="Tidak ada hasil yang cocok"
                    subtitle="Coba kata kunci nomor perkara, nama pihak, atau halaman lain."
                />
                <p v-if="!empty" class="cp-hint" :class="{ 'cp-hint--footer': items.length > 0 }">
                    <span><kbd>↑</kbd><kbd>↓</kbd> pilih</span>
                    <span><kbd>Enter</kbd> buka</span>
                    <span><kbd>Esc</kbd> tutup</span>
                </p>
            </div>
        </div>
    </Transition>
</template>

<style scoped>
.cp-backdrop { position: fixed; inset: 0; z-index: var(--z-modal, 1600); display: flex; justify-content: center; align-items: flex-start; padding: 12vh 1rem 1rem; background: rgb(6 12 24 / .62); backdrop-filter: blur(6px); }
.cp { position: relative; width: min(42rem, 100%); border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 38%, var(--border)); border-radius: 12px; background: var(--bg2); box-shadow: 0 24px 70px rgb(0 0 0 / .45); overflow: hidden; }
.cp::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 2px; z-index: 3; background: linear-gradient(90deg, var(--p3-cyan, #38bdf8), var(--accent), transparent); transform-origin: left center; animation: ns-hud-laser-x 230ms cubic-bezier(0.16, 1, 0.3, 1) both; pointer-events: none; }
.ns-cp-fade-enter-active { transition: opacity var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1)); }
.ns-cp-fade-leave-active { transition: opacity var(--motion-modal-out, 140ms ease-in); }
.ns-cp-fade-enter-active .cp { transform-origin: center top; transition: transform var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1)), opacity var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1)); }
.ns-cp-fade-leave-active .cp { transform-origin: center top; transition: transform var(--motion-modal-out, 140ms ease-in), opacity var(--motion-modal-out, 140ms ease-in); }
.ns-cp-fade-enter-from, .ns-cp-fade-leave-to { opacity: 0; }
.ns-cp-fade-enter-from .cp { opacity: 0; transform: scaleY(0.08) translateY(-8px); }
.ns-cp-fade-leave-to .cp { opacity: 0; transform: scaleY(0.92) translateY(-4px); }
.cp-input-row { display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--border-soft, var(--border)); transition: border-color 140ms ease; }
.cp-input-row:focus-within { border-bottom-color: var(--p3-cyan, var(--accent)); }
.cp-input { flex: 1 1 auto; min-width: 0; width: 100%; padding: 1rem 1.2rem; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 1.05rem; outline: none; box-shadow: none; }
.cp-input:focus, .cp-input:focus-visible { outline: none; box-shadow: none; }
.cp-close-btn { display: none; }
.cp-input::placeholder { color: var(--text-2); }
.cp-section-head { padding: .5rem 1.2rem .15rem; font-size: .72rem; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: var(--text-3); }
.cp-list { position: relative; margin: 0; padding: .35rem .45rem .45rem; list-style: none; max-height: 48vh; overflow: auto; }
.cp-glider { position: absolute; left: .45rem; right: .45rem; top: 0; border-radius: 8px; background: var(--p3-cobalt-soft, var(--accent-soft)); border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 36%, transparent); pointer-events: none; z-index: 0; transition: transform 145ms cubic-bezier(0.16, 1, 0.3, 1), height 145ms cubic-bezier(0.16, 1, 0.3, 1), opacity 110ms ease; }
.cp-glider::after { content: ''; position: absolute; inset: 0; border-radius: inherit; background: linear-gradient(180deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 18%, transparent), transparent); opacity: 0; pointer-events: none; }
.cp-glider.is-gliding::after { opacity: 1; animation: ns-slider-smear-y 180ms cubic-bezier(0.16, 1, 0.3, 1) both; }
html.ns-reduced-motion .cp::before,
html.ns-reduced-motion .cp-glider.is-gliding::after { animation: none !important; }
.cp-list li { position: relative; z-index: 1; display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: .15rem .7rem; padding: .6rem .85rem; border-radius: 8px; cursor: pointer; align-items: baseline; animation: ns-p3-row-in 150ms cubic-bezier(0.16, 1, 0.3, 1) both; animation-delay: calc(var(--cp-idx, 0) * 14ms); }
.cp-list li[data-active='true'] .cp-label { color: var(--p3-text-accent, var(--accent)); }
.cp-kind { color: var(--p3-cyan, var(--accent)); font-family: var(--font-display); font-size: .78rem; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; }
.cp-kind[data-kind='action'] { color: var(--info, #38bdf8); }
.cp-label { display: inline-flex; align-items: center; gap: 6px; color: var(--text); font-size: .96rem; font-weight: 650; overflow-wrap: anywhere; }
.cp-shard-arrow { flex-shrink: 0; animation: ns-shard-snap 130ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.cp-detail { grid-column: 2; color: var(--text-2); font-size: .82rem; overflow-wrap: anywhere; }
.cp-empty, .cp-hint { margin: 0; padding: .85rem 1.2rem 1rem; color: var(--text-2); font-size: .86rem; }
.cp-hint { display: flex; gap: 1rem; flex-wrap: wrap; }
.cp-hint--footer { border-top: 1px solid var(--border); padding: .6rem 1.2rem; font-size: .78rem; background: var(--surface-2, var(--bg2)); }
.cp-hint kbd { margin-inline-end: .2rem; padding: .1rem .38rem; border: 1px solid var(--border); border-radius: 4px; background: var(--bg3); font-family: var(--font-mono, monospace); font-size: .76rem; }
@media (max-width: 640px) {
    .cp-backdrop { padding: 8px 8px calc(8px + env(safe-area-inset-bottom, 0px)); backdrop-filter: none; background: rgb(6 12 24 / .68); }
    .cp { max-height: calc(100dvh - 16px); display: flex; flex-direction: column; }
    .cp-input { padding: 0.85rem 0.95rem; font-size: 16px; }
    .cp-close-btn { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; margin-right: 10px; min-height: 36px; padding: 0 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2, var(--bg3)); color: var(--text); font: inherit; font-size: 0.82rem; font-weight: 600; cursor: pointer; }
    .cp-list { max-height: 58dvh; }
    .cp-list li { grid-template-columns: minmax(0, 1fr); gap: 2px; min-height: 44px; padding: 10px 12px; }
    .cp-detail { grid-column: 1; }
    .cp-hint { display: none; }
}
</style>
