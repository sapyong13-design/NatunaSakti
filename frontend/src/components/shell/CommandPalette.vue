<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { API_BASE } from '../../lib/api'
import { SIDEBAR_ITEMS } from '../../data/sidebarItems.js'

const router = useRouter()
const open = ref(false)
const query = ref('')
const cursor = ref(0)
const cases = ref([])
const loading = ref(false)
const input = ref(null)
let debounce
let searchRequest

// Halaman yang bisa dibuka: ratakan sidebar, lewati item yang dinonaktifkan.
const pages = (() => {
    const out = []
    const walk = items => {
        for (const item of items) {
            if (item.children) walk(item.children)
            else if (item.to && !item.disabled) out.push({ kind: 'page', label: item.label, to: item.to })
        }
    }
    walk(SIDEBAR_ITEMS)
    return out
})()

const pageMatches = computed(() => {
    const q = query.value.trim().toLowerCase()
    if (!q) return pages.slice(0, 5)
    return pages.filter(p => p.label.toLowerCase().includes(q)).slice(0, 5)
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

function show() {
    open.value = true
    query.value = ''
    cases.value = []
    cursor.value = 0
    nextTick(() => input.value?.focus())
}

function hide() {
    open.value = false
}

function choose(item) {
    if (!item) return
    hide()
    if (item.kind === 'page') router.push(item.to)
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

onMounted(() => window.addEventListener('keydown', globalKeydown))
onBeforeUnmount(() => {
    window.removeEventListener('keydown', globalKeydown)
    window.clearTimeout(debounce)
    searchRequest?.abort()
})
</script>

<template>
    <div v-if="open" class="cp-backdrop" @click.self="hide">
        <div class="cp" role="dialog" aria-modal="true" aria-label="Pencarian cepat">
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
            <ul v-if="items.length" id="cp-list" class="cp-list" role="listbox">
                <li v-for="(item, index) in items" :key="`${item.kind}-${item.label}`" role="option"
                    :aria-selected="index === cursor" :data-active="index === cursor"
                    @mouseenter="cursor = index" @click="choose(item)">
                    <span class="cp-kind">{{ item.kind === 'page' ? 'Halaman' : 'Perkara' }}</span>
                    <span class="cp-label">{{ item.label }}</span>
                    <span v-if="item.detail" class="cp-detail">{{ item.detail }}</span>
                </li>
            </ul>
            <p v-else-if="empty" class="cp-empty">Tidak ada yang cocok.</p>
            <p v-else class="cp-hint">
                <span><kbd>↑</kbd><kbd>↓</kbd> pilih</span>
                <span><kbd>Enter</kbd> buka</span>
                <span><kbd>Esc</kbd> tutup</span>
            </p>
        </div>
    </div>
</template>

<style scoped>
.cp-backdrop { position: fixed; inset: 0; z-index: var(--z-modal, 1600); display: flex; justify-content: center; align-items: flex-start; padding: 12vh 1rem 1rem; background: rgb(0 0 0 / .45); backdrop-filter: blur(2px); }
.cp { width: min(40rem, 100%); border: 1px solid var(--border); border-radius: 14px; background: var(--bg2); box-shadow: 0 24px 70px rgb(0 0 0 / .38); overflow: hidden; }
.cp-input { width: 100%; padding: .95rem 1.1rem; border: 0; border-bottom: 1px solid var(--border); background: transparent; color: var(--text); font: inherit; font-size: 1rem; outline: none; }
.cp-input::placeholder { color: var(--text-2); }
.cp-list { margin: 0; padding: .35rem; list-style: none; max-height: 46vh; overflow: auto; }
.cp-list li { display: grid; grid-template-columns: 5.2rem minmax(0, 1fr); gap: .1rem .6rem; padding: .5rem .7rem; border-radius: 8px; cursor: pointer; align-items: baseline; }
.cp-list li[data-active='true'] { background: var(--accent-soft); }
.cp-kind { color: var(--text-2); font-size: .7rem; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
.cp-label { color: var(--text); font-size: .9rem; font-weight: 650; overflow-wrap: anywhere; }
.cp-detail { grid-column: 2; color: var(--text-2); font-size: .76rem; overflow-wrap: anywhere; }
.cp-empty, .cp-hint { margin: 0; padding: .8rem 1.1rem 1rem; color: var(--text-2); font-size: .82rem; }
.cp-hint { display: flex; gap: 1rem; flex-wrap: wrap; }
.cp-hint kbd { margin-inline-end: .18rem; padding: .05rem .3rem; border: 1px solid var(--border); border-radius: 4px; background: var(--bg3); font: inherit; font-size: .72rem; }
</style>
