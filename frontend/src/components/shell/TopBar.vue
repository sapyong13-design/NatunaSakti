<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { useTheme } from '../../composables/useTheme'
import { useUiPrefs } from '../../composables/useUiPrefs'
import LiveIndicator from './LiveIndicator.vue'
import NotificationDropdown from './NotificationDropdown.vue'
import Icon from '../Icon.vue'
import { getPerkara, getSippStatus } from '../../lib/api'

let checkInterval = null
let lastKnownSyncIso = ''
let lastPollMs = 0

const theme = useTheme()
const uiPrefs = useUiPrefs()
const lastSync = ref('--')
const lastSyncTitle = ref('')
const syncStatusTone = ref('ok')
const syncStatusLabel = ref('SIPP OK')
const newPerkara = ref([])
const lastKnownCount = ref(0)

defineProps({
    collapsed: { type: Boolean, default: false },
    mobileMenuOpen: { type: Boolean, default: false },
    scrolled: { type: Boolean, default: false },
    pageTitle: { type: String, default: '' }
})

defineEmits(['toggle-menu', 'toggle-collapse'])
defineExpose({ checkNewPerkara })

const displayMenuOpen = ref(false)
const displayWrapRef = ref(null)

function openCommandPalette() {
    window.dispatchEvent(new CustomEvent('ns-open-command-palette'))
}

function handleDisplayOutside(e) {
    if (displayMenuOpen.value && displayWrapRef.value && !displayWrapRef.value.contains(e.target)) {
        displayMenuOpen.value = false
    }
}

function handleDisplayEsc(e) {
    if (e.key === 'Escape') displayMenuOpen.value = false
}

function updateSyncIndicator(countData) {
    const iso = countData?.last_sync
    if (!iso || !Number.isFinite(Date.parse(iso))) {
        lastSync.value = 'Belum sinkron'
        lastSyncTitle.value = 'Belum ada riwayat sinkronisasi SIPP'
        syncStatusTone.value = 'warn'
        syncStatusLabel.value = 'Perlu Sinkron'
        return
    }

    const date = new Date(iso)
    const ageHours = (Date.now() - date.getTime()) / 3600000
    const timeText = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
    }).format(date)

    lastSync.value = `${timeText} WIB`
    lastSyncTitle.value = `Sinkronisasi terakhir: ${date.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB (${countData?.sipp_synced ?? 0}/${countData?.total ?? 0} perkara)`

    if ((countData?.total || 0) > (countData?.sipp_synced || 0)) {
        syncStatusTone.value = 'warn'
        syncStatusLabel.value = 'Parsial'
    } else if (ageHours > 24) {
        syncStatusTone.value = 'warn'
        syncStatusLabel.value = 'Cache >24j'
    } else {
        syncStatusTone.value = 'ok'
        syncStatusLabel.value = 'SIPP OK'
    }
}

async function checkNewPerkara() {
    lastPollMs = Date.now()
    try {
        const countData = await getSippStatus()
        updateSyncIndicator(countData)
        const currentTotal = countData.total || 0

        const storedCount = localStorage.getItem('sipp_last_perkara_count')
        const storedNum = storedCount ? parseInt(storedCount) : 0

        if (storedNum > 0 && currentTotal > storedNum) {
            const data = await getPerkara({ limit: currentTotal - storedNum })
            const perkara = Array.isArray(data) ? data : (data.data || [])
            newPerkara.value = perkara
        }

        if (!storedCount) {
            localStorage.setItem('sipp_last_perkara_count', String(currentTotal))
        }

        const currentSyncIso = String(countData?.last_sync || '')
        if (currentSyncIso) {
            if (lastKnownSyncIso && currentSyncIso !== lastKnownSyncIso) {
                window.dispatchEvent(new CustomEvent('sipp-synced', {
                    detail: { source: 'poll', lastSync: currentSyncIso }
                }))
            }
            lastKnownSyncIso = currentSyncIso
        }

        lastKnownCount.value = currentTotal
    } catch (err) {
        console.error('Check new perkara failed:', err.message)
        syncStatusTone.value = 'error'
        syncStatusLabel.value = 'Offline'
        lastSync.value = 'API tidak terjangkau'
    }
}

function clearNotifications() {
    newPerkara.value = []
    localStorage.setItem('sipp_last_perkara_count', String(lastKnownCount.value))
}

function onExternalSippSynced(event) {
    if (event?.detail?.source === 'poll') return
    void checkNewPerkara()
}

function onVisibilityCheck() {
    if (document.visibilityState === 'visible' && Date.now() - lastPollMs >= 10_000) {
        void checkNewPerkara()
    }
}

onMounted(() => {
    checkNewPerkara()
    checkInterval = setInterval(() => {
        if (document.visibilityState === 'visible') void checkNewPerkara()
    }, 30_000)
    window.addEventListener('sipp-synced', onExternalSippSynced)
    document.addEventListener('visibilitychange', onVisibilityCheck)
    document.addEventListener('click', handleDisplayOutside)
    document.addEventListener('keydown', handleDisplayEsc)
})

onUnmounted(() => {
    if (checkInterval) clearInterval(checkInterval)
    window.removeEventListener('sipp-synced', onExternalSippSynced)
    document.removeEventListener('visibilitychange', onVisibilityCheck)
    document.removeEventListener('click', handleDisplayOutside)
    document.removeEventListener('keydown', handleDisplayEsc)
})
</script>

<template>
    <header class="ns-topbar ns-topbar-c" :class="{ 'is-scrolled': scrolled }">
        <div class="ns-top-left">
            <button
                class="ns-hamburger"
                type="button"
                :aria-label="mobileMenuOpen ? 'Tutup menu' : 'Buka menu'"
                :class="{ 'ns-hamburger--open': mobileMenuOpen }"
                @click="$emit('toggle-menu')"
            >
                <span class="ns-hamburger-line" />
                <span class="ns-hamburger-line" />
                <span class="ns-hamburger-line" />
            </button>

            <img
                class="ns-mobile-emblem"
                src="/brand-logo-icon.png"
                alt=""
                width="26"
                height="26"
                aria-hidden="true"
            />

            <div class="ns-c-org">
                <div class="ns-c-org-line">
                    <Transition name="ns-sub-swap" mode="out-in">
                        <span v-if="scrolled && pageTitle" key="org-pn">PENGADILAN NEGERI NATUNA KELAS II</span>
                        <span v-else key="org-ma">MAHKAMAH AGUNG RI</span>
                    </Transition>
                </div>
                <div class="ns-c-org-sub">
                    <Transition name="ns-sub-swap" mode="out-in">
                        <span v-if="scrolled && pageTitle" :key="`page-${pageTitle}`" class="ns-org-full ns-org-page-active">{{ pageTitle }}</span>
                        <span v-else key="org-name" class="ns-org-full">Pengadilan Negeri Natuna Kelas II</span>
                    </Transition>
                    <span class="ns-org-short">PN Natuna</span>
                </div>
            </div>
        </div>

        <div class="ns-topbar-actions">
            <button
                type="button"
                class="ns-cmd-search-btn"
                title="Cari cepat perkara atau halaman (Ctrl+K)"
                @click="openCommandPalette"
            >
                <Icon name="search" :size="15" />
                <span class="ns-cmd-search-text">Cari perkara…</span>
                <kbd class="ns-cmd-kbd">Ctrl+K</kbd>
            </button>

            <LiveIndicator
                :syncing="false"
                :status="syncStatusTone"
                :label="syncStatusLabel"
                :last-sync="lastSync"
                :title="lastSyncTitle"
            />

            <NotificationDropdown :items="newPerkara" @clear="clearNotifications" />

            <div ref="displayWrapRef" class="ns-display-wrap">
                <button
                    type="button"
                    class="ns-pill-ctrl ns-display-btn"
                    :class="{ 'is-open': displayMenuOpen, 'is-enlarged': uiPrefs.textScale.value === 'comfort' }"
                    title="Pengaturan Tampilan (Ukuran Teks & Efek Gerak)"
                    aria-label="Pengaturan Tampilan"
                    :aria-expanded="displayMenuOpen"
                    @click.stop="displayMenuOpen = !displayMenuOpen"
                >
                    <span class="ns-display-aa">Aa</span>
                    <span v-if="uiPrefs.textScale.value === 'comfort'" class="ns-display-dot" aria-hidden="true" />
                </button>

                <Transition name="ns-pop">
                    <div v-if="displayMenuOpen" class="ns-display-popover" role="dialog" aria-label="Pengaturan tampilan">
                        <div class="ns-display-section">
                            <span class="ns-display-title">Ukuran Teks</span>
                            <div class="ns-display-seg">
                                <span
                                    class="ns-display-glider"
                                    :class="{ 'is-right': uiPrefs.textScale.value === 'comfort' }"
                                    aria-hidden="true"
                                />
                                <button
                                    type="button"
                                    class="ns-display-seg-btn"
                                    :class="{ 'is-active': uiPrefs.textScale.value === 'normal' }"
                                    @click="uiPrefs.setTextScale('normal')"
                                >
                                    Normal 100%
                                </button>
                                <button
                                    type="button"
                                    class="ns-display-seg-btn"
                                    :class="{ 'is-active': uiPrefs.textScale.value === 'comfort' }"
                                    @click="uiPrefs.setTextScale('comfort')"
                                >
                                    Besar 106%
                                </button>
                            </div>
                        </div>
                        <div class="ns-display-section">
                            <span class="ns-display-title">Animasi Antarmuka</span>
                            <button
                                type="button"
                                class="ns-display-toggle-btn"
                                :class="{ 'is-on': uiPrefs.motionEnabled.value }"
                                @click="uiPrefs.toggleMotion()"
                            >
                                <span>{{ uiPrefs.motionEnabled.value ? 'Aktif' : 'Hemat Daya' }}</span>
                                <span class="ns-display-state">{{ uiPrefs.motionEnabled.value ? 'ON' : 'OFF' }}</span>
                            </button>
                        </div>
                    </div>
                </Transition>
            </div>

            <button
                class="ns-icon-btn"
                type="button"
                :aria-label="theme.mode.value === 'dark' ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'"
                :title="theme.mode.value === 'dark' ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'"
                @click="theme.toggle()"
            >
                <Transition name="ns-theme-icon" mode="out-in">
                    <Icon :key="theme.mode.value" :name="theme.mode.value === 'dark' ? 'sun' : 'moon'" :size="16" />
                </Transition>
            </button>
        </div>
    </header>
</template>

<style scoped>
.ns-topbar-c {
    position: sticky;
    top: 0;
    z-index: 40;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 58px;
    padding: 8px 24px;
    background: var(--surface);
    backdrop-filter: blur(18px) saturate(150%);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
    border-bottom: 1px solid var(--border);
    transition: box-shadow 200ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), border-color 180ms ease, background-color 180ms ease;
}

.ns-topbar-c.is-scrolled {
    box-shadow: 0 8px 22px -14px rgba(2, 12, 32, 0.45);
    border-bottom-color: color-mix(in srgb, var(--p3-cyan, var(--accent)) 28%, var(--border));
}

[data-mode="light"] .ns-topbar-c.is-scrolled {
    box-shadow: 0 6px 18px -12px rgba(12, 27, 51, 0.22);
}

.ns-top-left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
}

.ns-c-org {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0;
    line-height: 1.05;
    min-width: 0;
    overflow: hidden;
}

.ns-c-org-line {
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1.08;
    color: var(--p3-text-accent, var(--accent));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.ns-c-org-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.9rem;
    font-weight: 700;
    line-height: 1.15;
    margin-top: 1px;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.ns-org-page-active {
    color: var(--p3-text-accent, var(--accent));
    font-family: var(--font-display);
}

.ns-sub-swap-enter-active,
.ns-sub-swap-leave-active {
    transition: opacity 160ms cubic-bezier(0.16, 1, 0.3, 1), transform 160ms cubic-bezier(0.16, 1, 0.3, 1);
}
.ns-sub-swap-enter-from {
    opacity: 0;
    transform: translateY(4px);
}
.ns-sub-swap-leave-to {
    opacity: 0;
    transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
    .ns-sub-swap-enter-active,
    .ns-sub-swap-leave-active {
        transition: none;
    }
}
html.ns-reduced-motion .ns-sub-swap-enter-active,
html.ns-reduced-motion .ns-sub-swap-leave-active {
    transition: none;
}

.ns-topbar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
}

.ns-cmd-search-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 192px;
    height: 34px;
    min-height: 0;
    padding: 0 11px;
    border: 1px solid var(--control-border, var(--border));
    border-radius: 8px;
    background: var(--control-bg, var(--surface-2));
    box-shadow: var(--control-shadow, none);
    color: var(--text-2);
    font: inherit;
    font-size: 0.84rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;
}

.ns-cmd-search-text {
    white-space: nowrap;
}

.ns-cmd-search-btn:hover {
    background: var(--control-hover, var(--surface-2));
    border-color: var(--p3-cyan, var(--accent));
    color: var(--text);
}

.ns-cmd-kbd {
    margin-left: auto;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    font-family: var(--font-mono);
    font-size: 0.75rem;
    color: var(--text-2);
}

.ns-pill-ctrl {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 34px;
    min-height: 0;
    padding: 0 10px;
    border: 1px solid var(--control-border, var(--border));
    border-radius: 8px;
    background: var(--control-bg, var(--surface-2));
    box-shadow: var(--control-shadow, none);
    color: var(--text);
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: border-color 150ms ease, background 150ms ease;
}

.ns-pill-ctrl:hover,
.ns-pill-ctrl.is-open {
    border-color: var(--p3-cyan, var(--accent));
    background: var(--control-hover, var(--p3-cobalt-soft, var(--accent-soft)));
}

.ns-display-wrap {
    position: relative;
}

.ns-display-btn {
    position: relative;
    min-width: 38px;
    padding: 0 11px;
}

.ns-display-btn.is-enlarged {
    border-color: var(--p3-cyan, var(--accent));
    color: var(--p3-text-accent, var(--accent));
}

.ns-display-dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--p3-cyan, var(--accent));
}

.ns-display-aa {
    font-family: var(--font-display);
    font-size: 0.96rem;
    font-weight: 700;
    letter-spacing: -0.01em;
}

.ns-display-popover {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    width: min(234px, calc(100vw - 24px));
    max-width: calc(100vw - 24px);
    padding: 14px;
    border-radius: 12px;
    background: var(--bg-2);
    border: 1px solid var(--border);
    border-top: 2px solid var(--p3-cyan, var(--accent));
    box-shadow: 0 14px 36px -8px rgba(12, 27, 51, 0.30);
    z-index: var(--z-dropdown, 1200);
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.ns-display-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.ns-display-title {
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-3);
}

.ns-display-seg {
    position: relative;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 3px;
    border-radius: 6px;
    background: var(--surface-2);
    border: 1px solid var(--border);
}

.ns-display-glider {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 3px;
    width: calc(50% - 5px);
    border-radius: 4px;
    background: var(--control-bg, var(--bg-2));
    box-shadow: 0 1px 3px rgba(12, 27, 51, 0.14), 0 0 8px color-mix(in srgb, var(--p3-cyan, #38bdf8) 28%, transparent);
    pointer-events: none;
    z-index: 0;
    transition: transform 190ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}

.ns-display-glider.is-right {
    transform: translateX(calc(100% + 4px));
}

.ns-display-seg-btn {
    position: relative;
    z-index: 1;
    height: 30px;
    min-height: 0;
    padding: 0 6px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-2);
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: color 140ms ease;
}

.ns-display-seg-btn.is-active {
    color: var(--text);
}

.ns-display-toggle-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 34px;
    min-height: 0;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, var(--surface-2));
    color: var(--text);
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
}

.ns-display-toggle-btn.is-on {
    border-color: var(--p3-cyan, var(--accent));
    background: var(--p3-cobalt-soft, var(--accent-soft));
}

.ns-display-state {
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--p3-text-accent, var(--accent));
}

.ns-icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    min-height: 0;
    padding: 0;
    border: 1px solid var(--control-border, var(--border));
    border-radius: 8px;
    background: var(--control-bg, var(--surface-2));
    box-shadow: var(--control-shadow, none);
    color: var(--text-2);
    cursor: pointer;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

.ns-icon-btn:hover,
.ns-icon-btn.is-on {
    background: var(--control-hover, var(--surface-2));
    border-color: var(--p3-cyan, var(--accent));
    color: var(--p3-text-accent, var(--accent));
}

.ns-icon-btn:active:not(:disabled) {
    transform: scale(0.94);
}

.ns-theme-icon-enter-active,
.ns-theme-icon-leave-active {
    transition: opacity 170ms cubic-bezier(0.16, 1, 0.3, 1), transform 170ms cubic-bezier(0.16, 1, 0.3, 1);
}

.ns-theme-icon-enter-from {
    opacity: 0;
    transform: rotate(-65deg) scale(0.74);
}

.ns-theme-icon-leave-to {
    opacity: 0;
    transform: rotate(65deg) scale(0.74);
}

.ns-hamburger {
    display: none;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    width: 36px;
    height: 36px;
    padding: 8px;
    background: var(--control-bg, transparent);
    border: 1px solid var(--control-border, var(--border));
    box-shadow: var(--control-shadow, none);
    border-radius: 6px;
    cursor: pointer;
    transition: border-color 150ms cubic-bezier(0.16, 1, 0.3, 1), background-color 150ms cubic-bezier(0.16, 1, 0.3, 1), transform 110ms ease;
}

.ns-hamburger:active {
    transform: scale(0.95);
}

.ns-hamburger:hover {
    background: var(--control-hover, var(--surface-2));
    border-color: var(--p3-cyan, var(--accent));
}

.ns-hamburger-line {
    width: 100%;
    height: 2px;
    background: var(--text);
    border-radius: 1px;
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 140ms ease;
}

.ns-hamburger--open .ns-hamburger-line:nth-child(1) {
    transform: translateY(7px) rotate(45deg);
}

.ns-hamburger--open .ns-hamburger-line:nth-child(2) {
    opacity: 0;
}

.ns-hamburger--open .ns-hamburger-line:nth-child(3) {
    transform: translateY(-7px) rotate(-45deg);
}

@media (max-width: 1024px) {
    .ns-cmd-search-btn {
        min-width: 0;
    }
    .ns-cmd-search-text,
    .ns-cmd-kbd {
        display: none;
    }
}

.ns-mobile-emblem,
.ns-org-short {
    display: none;
}

@media (max-width: 768px) {
    .ns-topbar-c {
        padding: 6px 12px;
        min-height: 50px;
        gap: 8px;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        background: color-mix(in srgb, var(--bg-2, #ffffff) 98%, transparent);
    }

    [data-mode="dark"] .ns-topbar-c {
        background: rgba(10, 20, 38, 0.98);
    }

    .ns-hamburger {
        display: inline-flex;
        flex-shrink: 0;
        width: 36px;
        height: 36px;
        border-radius: 9px;
    }

    .ns-mobile-emblem {
        display: block;
        width: 26px;
        height: 26px;
        object-fit: contain;
        flex-shrink: 0;
    }

    .ns-c-org-line {
        display: none;
    }

    .ns-org-full {
        display: none;
    }

    .ns-org-short {
        display: inline;
        font-size: 0.9rem;
        font-weight: 700;
        letter-spacing: -0.015em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 52vw;
    }

    .ns-display-wrap {
        display: none;
    }

    .ns-c-org-sub {
        font-size: 0.9rem;
    }

    .ns-topbar-page-chip {
        display: none;
    }

    .ns-topbar-actions {
        gap: 5px;
    }

    .ns-icon-btn,
    .ns-pill-ctrl,
    .ns-cmd-search-btn {
        min-height: 38px;
        height: 38px;
        min-width: 38px;
    }
}

@media (max-width: 480px) {
    .ns-topbar-c {
        padding: 6px 10px;
        gap: 6px;
    }

    .ns-org-short {
        font-size: 0.88rem;
        max-width: 48vw;
    }

    .ns-topbar-actions {
        gap: 4px;
    }

    .ns-icon-btn,
    .ns-pill-ctrl,
    .ns-cmd-search-btn {
        min-height: 36px;
        height: 36px;
        min-width: 36px;
    }
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-topbar-c {
        position: relative;
        min-height: 44px;
        padding: 4px calc(14px + env(safe-area-inset-right, 0px)) 4px 14px;
    }

    .ns-hamburger,
    .ns-mobile-emblem {
        display: none;
    }

    .ns-topbar-actions {
        gap: 6px;
    }

    .ns-topbar-actions :deep(.ns-live) {
        display: none;
    }

    .ns-icon-btn,
    .ns-pill-ctrl,
    .ns-cmd-search-btn {
        min-height: 34px;
        height: 34px;
    }

    .ns-cmd-search-btn {
        min-width: 0;
        padding-inline: 8px;
    }

    .ns-cmd-search-text,
    .ns-cmd-kbd {
        display: none;
    }
}
</style>
