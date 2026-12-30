<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { APP_CREDITS, APP_QUICK_NOTES, CURRENT_VERSION, RELEASE_HISTORY } from '../../data/releaseNotes'
import Icon from '../Icon.vue'

const props = defineProps({
    open: { type: Boolean, default: false }
})

const emit = defineEmits(['close'])
const activeTab = ref('history')
const rnTabDir = computed(() => (activeTab.value === 'quick' ? 'forward' : 'back'))
const selectedVersion = ref('all')
const expandedVersions = ref(new Set([CURRENT_VERSION]))
const brandLogoSrc = `${import.meta.env.BASE_URL}brand-logo-horizontal-dark.png?v=brand-2026b`
const heroArtSrc = `${import.meta.env.BASE_URL}art/hero-judicial-cutout.png`

const visibleReleases = computed(() => {
    if (selectedVersion.value === 'all') return RELEASE_HISTORY
    return RELEASE_HISTORY.filter(item => item.version === selectedVersion.value)
})

function isReleaseExpanded(version) {
    if (selectedVersion.value !== 'all') return true
    return expandedVersions.value.has(version)
}

function toggleReleaseExpanded(version) {
    const next = new Set(expandedVersions.value)
    if (next.has(version)) next.delete(version)
    else next.add(version)
    expandedVersions.value = next
}

function normalizeChange(entry) {
    if (typeof entry === 'string') {
        return { tag: 'INFO', tone: 'cyan', text: entry }
    }
    return {
        tag: entry?.tag || 'INFO',
        tone: entry?.tone || 'cyan',
        text: entry?.text || ''
    }
}

function onKeydown(event) {
    if (event.key === 'Escape' && props.open) {
        emit('close')
    }
}

watch(
    () => props.open,
    isOpen => {
        if (isOpen) {
            activeTab.value = 'history'
            selectedVersion.value = 'all'
            expandedVersions.value = new Set([CURRENT_VERSION])
        }
    }
)

onMounted(() => {
    document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
    document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
    <Teleport to="body">
        <Transition name="ns-rn-fade">
            <div
                v-if="open"
                class="ns-rn-backdrop"
                role="dialog"
                aria-modal="true"
                aria-labelledby="ns-rn-title"
                @click.self="emit('close')"
            >
                <section class="ns-rn-modal">
                    <header class="ns-rn-hero">
                        <img :src="heroArtSrc" alt="" class="ns-rn-hero-art" aria-hidden="true" decoding="async" />
                        <span class="ns-rn-ver-watermark" aria-hidden="true">{{ CURRENT_VERSION }}</span>
                        <div class="ns-rn-hero-brand">
                            <img :src="brandLogoSrc" alt="Natuna SAKTI" class="ns-rn-brand-logo" width="900" height="372" />
                            <div class="ns-rn-hero-copy">
                                <span class="ns-rn-eyebrow">Catatan Rilis &amp; Tentang Aplikasi</span>
                                <div class="ns-rn-title-row">
                                    <h2 id="ns-rn-title" class="ns-sr-title">Natuna SAKTI</h2>
                                    <span class="ns-rn-ver-pill">{{ CURRENT_VERSION }}</span>
                                    <span class="ns-rn-hero-meta">{{ RELEASE_HISTORY[0]?.date }} · {{ RELEASE_HISTORY.length }} rilis</span>
                                </div>
                            </div>
                        </div>
                        <button
                            type="button"
                            class="ns-rn-close"
                            aria-label="Tutup catatan rilis"
                            @click="emit('close')"
                        >
                            <Icon name="close" :size="16" />
                        </button>
                    </header>

                    <div class="ns-rn-tabs" role="tablist" aria-label="Bagian catatan rilis">
                        <button
                            type="button"
                            role="tab"
                            class="ns-rn-tab"
                            :class="{ 'is-active': activeTab === 'history' }"
                            :aria-selected="activeTab === 'history'"
                            @click="activeTab = 'history'"
                        >
                            Riwayat Perubahan ({{ RELEASE_HISTORY.length }})
                        </button>
                        <button
                            type="button"
                            role="tab"
                            class="ns-rn-tab"
                            :class="{ 'is-active': activeTab === 'quick' }"
                            :aria-selected="activeTab === 'quick'"
                            @click="activeTab = 'quick'"
                        >
                            Ringkasan Fitur &amp; Info
                        </button>
                    </div>

                    <div class="ns-rn-body">
                        <Transition :name="rnTabDir === 'back' ? 'ns-rn-wipe-back' : 'ns-rn-wipe'" mode="out-in">
                            <div v-if="activeTab === 'history'" key="history" class="ns-rn-pane">
                                <div class="ns-rn-filter-bar" role="group" aria-label="Filter versi rilis">
                                    <button
                                        type="button"
                                        class="ns-rn-chip"
                                        :class="{ 'is-active': selectedVersion === 'all' }"
                                        @click="selectedVersion = 'all'"
                                    >
                                        Semua Versi
                                    </button>
                                    <button
                                        v-for="rel in RELEASE_HISTORY"
                                        :key="rel.version"
                                        type="button"
                                        class="ns-rn-chip"
                                        :class="{ 'is-active': selectedVersion === rel.version }"
                                        @click="selectedVersion = rel.version"
                                    >
                                        {{ rel.version }}
                                    </button>
                                </div>

                                <div class="ns-rn-timeline">
                                    <article
                                        v-for="(rel, rIdx) in visibleReleases"
                                        :key="rel.version"
                                        class="ns-rn-item"
                                        :class="{ 'is-latest': rel.version === CURRENT_VERSION }"
                                        :style="{ '--rn-idx': Math.min(rIdx, 6) }"
                                    >
                                        <span class="ns-rn-node" aria-hidden="true" />
                                        <div class="ns-rn-card">
                                            <header class="ns-rn-card-head">
                                                <div class="ns-rn-card-ver">
                                                    <strong>{{ rel.version }}</strong>
                                                    <span class="ns-rn-badge" :class="`is-${rel.badgeTone}`">{{ rel.badge }}</span>
                                                </div>
                                                <div class="ns-rn-card-meta">
                                                    <time class="ns-rn-date">{{ rel.date }}</time>
                                                    <button
                                                        v-if="selectedVersion === 'all'"
                                                        type="button"
                                                        class="ns-rn-toggle-btn"
                                                        :aria-expanded="isReleaseExpanded(rel.version)"
                                                        @click="toggleReleaseExpanded(rel.version)"
                                                    >
                                                        {{ isReleaseExpanded(rel.version) ? 'Ringkas ▴' : `${rel.changes.length} perubahan ▾` }}
                                                    </button>
                                                </div>
                                            </header>
                                            <p class="ns-rn-summary">{{ rel.summary }}</p>
                                            <Transition name="ns-rn-drawer">
                                                <ul v-if="isReleaseExpanded(rel.version)" class="ns-rn-changes">
                                                    <li v-for="(entry, idx) in rel.changes" :key="idx">
                                                        <span class="ns-rn-tag" :class="`is-${normalizeChange(entry).tone}`">
                                                            {{ normalizeChange(entry).tag }}
                                                        </span>
                                                        <span class="ns-rn-change-text">{{ normalizeChange(entry).text }}</span>
                                                    </li>
                                                </ul>
                                            </Transition>
                                        </div>
                                    </article>
                                </div>
                            </div>

                            <div v-else key="quick" class="ns-rn-quick-wrap">
                                <div class="ns-rn-quick-banner">
                                    <strong>Apa itu NatunaSakti?</strong>
                                    <p>{{ APP_QUICK_NOTES.summary }}</p>
                                </div>
                                <div class="ns-rn-pillar-grid">
                                    <article v-for="pillar in APP_QUICK_NOTES.pillars" :key="pillar.title" class="ns-rn-pillar">
                                        <div class="ns-rn-pillar-top">
                                            <span class="ns-rn-pillar-icon" aria-hidden="true">
                                                <Icon :name="pillar.icon || 'check'" :size="15" />
                                            </span>
                                            <span class="ns-rn-pillar-tag">{{ pillar.tag }}</span>
                                        </div>
                                        <strong>{{ pillar.title }}</strong>
                                        <p>{{ pillar.desc }}</p>
                                    </article>
                                </div>
                                <div class="ns-rn-about-card">
                                    <div class="ns-rn-about-row">
                                        <span class="ns-rn-about-label">Pengembang</span>
                                        <strong>{{ APP_CREDITS.author }}</strong>
                                    </div>
                                    <div class="ns-rn-about-row">
                                        <span class="ns-rn-about-label">Satuan Kerja</span>
                                        <strong>{{ APP_CREDITS.org }}</strong>
                                    </div>
                                    <div class="ns-rn-about-row">
                                        <span class="ns-rn-about-label">Arsitektur</span>
                                        <span>{{ APP_CREDITS.architecture }}</span>
                                    </div>
                                </div>
                            </div>
                        </Transition>
                    </div>

                    <footer class="ns-rn-footer">
                        <div class="ns-rn-credits">
                            <span>Dibuat oleh <strong>{{ APP_CREDITS.author }}</strong></span>
                            <span aria-hidden="true">·</span>
                            <span>&copy; {{ APP_CREDITS.year }} {{ APP_CREDITS.org }}</span>
                            <span class="ns-rn-readonly-pill">Internal · Read-Only SIPP</span>
                        </div>
                        <button type="button" class="ns-rn-footer-close" @click="emit('close')">
                            Tutup
                        </button>
                    </footer>
                </section>
            </div>
        </Transition>
    </Teleport>
</template>

<style scoped>
.ns-rn-backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgba(6, 12, 24, 0.66);
    backdrop-filter: blur(7px);
    -webkit-backdrop-filter: blur(7px);
    display: grid;
    place-items: center;
    padding: 18px;
}

.ns-rn-modal {
    position: relative;
    width: min(760px, 100%);
    max-height: min(86vh, 800px);
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 38%, var(--border));
    background: var(--bg-2, #0e192d);
    color: var(--text);
    box-shadow: 0 26px 72px -18px rgba(2, 12, 32, 0.58);
    overflow: hidden;
}

.ns-rn-modal::before {
    content: "";
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2px;
    z-index: 5;
    background: linear-gradient(90deg, var(--p3-cyan, #38bdf8), #2563eb, transparent);
    transform-origin: left center;
    animation: ns-hud-laser-x 230ms cubic-bezier(0.16, 1, 0.3, 1) both;
    pointer-events: none;
}

.ns-rn-hero {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 18px 22px;
    background: linear-gradient(125deg, #091529 0%, #0E2346 60%, #15386E 100%);
    color: #F8FAFC;
    border-bottom: 2px solid #0284C7;
}

.ns-rn-hero-art {
    position: absolute;
    right: -14px;
    top: 50%;
    transform: translateY(-50%);
    height: 150%;
    width: min(320px, 50%);
    object-fit: cover;
    opacity: 0.24;
    pointer-events: none;
    -webkit-mask-image: linear-gradient(110deg, transparent 10%, rgba(0, 0, 0, 0.85) 58%, #000 100%);
    mask-image: linear-gradient(110deg, transparent 10%, rgba(0, 0, 0, 0.85) 58%, #000 100%);
}

.ns-rn-ver-watermark {
    position: absolute;
    right: 52px;
    top: 50%;
    transform: translateY(-50%) skewX(-12deg);
    font-family: var(--font-display);
    font-size: 3.6rem;
    font-weight: 900;
    letter-spacing: -0.04em;
    color: rgba(125, 211, 252, 0.09);
    pointer-events: none;
    user-select: none;
    line-height: 1;
}

.ns-rn-hero::after {
    content: "";
    position: absolute;
    top: -18px;
    right: 68px;
    width: 130px;
    height: 150%;
    background: linear-gradient(160deg, rgba(56, 189, 248, 0.16), transparent 72%);
    clip-path: polygon(34% 0, 100% 0, 66% 100%, 0% 100%);
    pointer-events: none;
}

.ns-rn-hero-brand {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    min-width: 0;
}

.ns-rn-brand-logo {
    height: 46px;
    width: auto;
    flex-shrink: 0;
    object-fit: contain;
    filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.35));
}

.ns-rn-hero-copy {
    position: relative;
    z-index: 1;
    padding-left: 12px;
    border-left: 3px solid #38BDF8;
}

.ns-sr-title {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}

.ns-rn-hero-meta {
    font-size: 0.78rem;
    color: #CBD5E1;
}

.ns-rn-eyebrow {
    display: block;
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.09em;
    color: #7DD3FC;
    margin-bottom: 4px;
}

.ns-rn-title-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 10px;
}

.ns-rn-ver-pill {
    position: relative;
    overflow: hidden;
    padding: 2px 12px;
    clip-path: polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%);
    font-family: var(--font-mono);
    font-size: 0.8rem;
    font-weight: 700;
    background: linear-gradient(125deg, #0EA5E9 0%, #2563EB 100%);
    color: #FFFFFF;
}

.ns-rn-ver-pill::after {
    content: "";
    position: absolute;
    inset: 0 auto 0 -45%;
    width: 38%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.36), transparent);
    transform: translateX(-140%) skewX(-24deg);
    animation: ns-p3-sheen 520ms 160ms cubic-bezier(0.16, 1, 0.3, 1) both;
    pointer-events: none;
}

.ns-rn-close {
    position: relative;
    z-index: 1;
    width: 34px;
    height: 34px;
    min-height: 0;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 8px;
    border: 1px solid rgba(148, 197, 255, 0.25);
    background: rgba(12, 27, 51, 0.55);
    color: #E2E8F0;
    cursor: pointer;
    transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
}

.ns-rn-close:hover {
    border-color: #38BDF8;
    background: rgba(56, 189, 248, 0.22);
    color: #FFFFFF;
}

.ns-rn-tabs {
    display: flex;
    gap: 6px;
    padding: 10px 22px 0;
    background: var(--surface-2);
    border-bottom: 1.5px solid var(--border);
}

.ns-rn-tab {
    min-height: 0;
    padding: 8px 18px;
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-family: var(--font-display);
    font-size: 0.94rem;
    font-weight: 700;
    cursor: pointer;
    clip-path: polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%);
    transition: background 150ms ease, color 150ms ease;
}

.ns-rn-tab:hover:not(.is-active) {
    color: var(--text);
    background: var(--p3-cobalt-soft, var(--accent-soft));
}

.ns-rn-tab.is-active {
    position: relative;
    overflow: hidden;
    background: var(--p3-slash-grad, var(--accent));
    color: #FFFFFF;
    animation: ns-cyan-edge-flash 260ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
.ns-rn-tab.is-active::before {
    content: "";
    position: absolute;
    inset: 0 auto 0 -45%;
    width: 36%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.36), transparent);
    transform: translateX(-140%) skewX(-24deg);
    animation: ns-slash-lock 240ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    pointer-events: none;
}

.ns-rn-body {
    overflow-y: auto;
    padding: 16px 22px 20px;
    flex: 1;
    min-height: 0;
}

.ns-rn-pane {
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.ns-rn-filter-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.ns-rn-chip {
    height: 30px;
    min-height: 0;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, var(--surface-2));
    color: var(--text-2);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}

.ns-rn-chip:hover:not(.is-active) {
    border-color: var(--p3-cyan, var(--accent));
    color: var(--text);
}

.ns-rn-chip.is-active {
    background: var(--p3-slash-grad, var(--accent));
    border-color: transparent;
    color: #FFFFFF;
}

.ns-rn-timeline {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding-left: 20px;
}

.ns-rn-timeline::before {
    content: "";
    position: absolute;
    left: 6px;
    top: 12px;
    bottom: 12px;
    width: 2px;
    background: linear-gradient(180deg, var(--p3-cyan, var(--accent)) 0%, var(--border) 100%);
    border-radius: 2px;
    transform-origin: top center;
    animation: ns-rn-spine-in 320ms 50ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

@keyframes ns-rn-spine-in {
    from { transform: scaleY(0); opacity: 0.4; }
    to { transform: scaleY(1); opacity: 1; }
}

.ns-rn-item {
    position: relative;
    animation: ns-p3-card-in 210ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
    animation-delay: calc(var(--rn-idx, 0) * 45ms);
}

.ns-rn-node {
    position: absolute;
    left: -19px;
    top: 16px;
    width: 12px;
    height: 12px;
    border-radius: 999px;
    background: var(--bg-2);
    border: 2.5px solid var(--border);
}

.ns-rn-item.is-latest .ns-rn-node {
    background: var(--p3-cyan, var(--accent));
    border-color: var(--bg-2);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--p3-cyan, var(--accent)) 30%, transparent);
    animation: ns-rn-node-pulse 2.4s ease-in-out infinite;
}

@keyframes ns-rn-node-pulse {
    0%, 100% { box-shadow: 0 0 0 3px color-mix(in srgb, var(--p3-cyan, var(--accent)) 28%, transparent); }
    50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--p3-cyan, var(--accent)) 12%, transparent); }
}

.ns-rn-card-meta {
    display: flex;
    align-items: center;
    gap: 8px;
}

.ns-rn-toggle-btn {
    min-height: 0;
    height: 24px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--bg-2);
    color: var(--p3-text-accent, var(--accent));
    font: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 140ms ease, background 140ms ease;
}

.ns-rn-toggle-btn:hover {
    border-color: var(--p3-cyan, var(--accent));
    background: var(--p3-cobalt-soft, var(--accent-soft));
}

.ns-rn-card {
    padding: 14px 16px;
    border-radius: 12px;
    border: 1px solid var(--border-soft, var(--border));
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.ns-rn-item.is-latest .ns-rn-card {
    background: var(--bg-2);
    border-color: color-mix(in srgb, var(--p3-cyan, var(--accent)) 45%, var(--border));
    box-shadow: var(--card-shadow, none);
}

.ns-rn-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
}

.ns-rn-card-ver {
    display: flex;
    align-items: center;
    gap: 8px;
}

.ns-rn-card-ver strong {
    font-family: var(--font-mono);
    font-size: 1rem;
    font-weight: 700;
    color: var(--text);
}

.ns-rn-badge {
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 0.75rem;
    font-weight: 700;
}

.ns-rn-badge.is-accent {
    background: var(--accent-soft);
    color: var(--p3-text-accent, var(--accent));
}

.ns-rn-badge.is-info {
    background: var(--info-soft);
    color: var(--info);
}

.ns-rn-badge.is-muted {
    background: var(--bg-2);
    color: var(--text-2);
    border: 1px solid var(--border-soft, var(--border));
}

.ns-rn-date {
    font-size: 0.78rem;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
}

.ns-rn-summary {
    margin: 0;
    font-size: 0.86rem;
    font-weight: 500;
    line-height: 1.48;
    color: var(--text);
}

.ns-rn-changes {
    list-style: none;
    margin: 2px 0 0;
    padding: 8px 0 0;
    border-top: 1px solid var(--border-soft, var(--border));
    display: flex;
    flex-direction: column;
    gap: 7px;
}

.ns-rn-changes li {
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr);
    align-items: start;
    gap: 8px;
    font-size: 0.82rem;
    line-height: 1.48;
    color: var(--text-2);
}

.ns-rn-tag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-top: 2px;
    padding: 1px 6px;
    border-radius: 6px;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.04em;
}

.ns-rn-tag.is-danger { background: var(--danger-soft); color: var(--danger); }
.ns-rn-tag.is-cobalt { background: var(--accent-soft); color: var(--p3-text-accent, var(--accent)); }
.ns-rn-tag.is-cyan { background: var(--info-soft); color: var(--info); }
.ns-rn-tag.is-success { background: var(--success-soft); color: var(--success); }

.ns-rn-quick-wrap {
    display: flex;
    flex-direction: column;
    gap: 12px;
    animation: ns-p3-tab-in 180ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}

.ns-rn-quick-banner {
    padding: 14px 16px;
    border-radius: 12px;
    border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 36%, var(--border));
    background: var(--p3-cobalt-soft, var(--surface-2));
}

.ns-rn-quick-banner strong {
    display: block;
    font-size: 0.92rem;
    font-weight: 700;
    margin-bottom: 4px;
    color: var(--text);
}

.ns-rn-quick-banner p {
    margin: 0;
    font-size: 0.84rem;
    line-height: 1.5;
    color: var(--text-2);
}

.ns-rn-pillar-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
}

.ns-rn-pillar {
    padding: 14px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: transform 160ms var(--p3-ease, ease), border-color 160ms ease, box-shadow 160ms ease;
}

.ns-rn-pillar:hover {
    transform: translateY(-2px);
    border-color: color-mix(in srgb, var(--p3-cyan, var(--accent)) 55%, var(--border));
    box-shadow: var(--card-shadow, none);
}

.ns-rn-pillar-top {
    display: flex;
    align-items: center;
    gap: 7px;
}

.ns-rn-pillar-icon {
    width: 26px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 7px;
    background: var(--p3-cobalt-soft, var(--accent-soft));
    color: var(--p3-text-accent, var(--accent));
    border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 30%, transparent);
}

.ns-rn-pillar-tag {
    width: fit-content;
    padding: 1px 7px;
    border-radius: 6px;
    background: var(--accent-soft);
    color: var(--p3-text-accent, var(--accent));
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.05em;
}

.ns-rn-pillar strong {
    font-size: 0.9rem;
    font-weight: 700;
    color: var(--text);
}

.ns-rn-pillar p {
    margin: 0;
    font-size: 0.8rem;
    line-height: 1.48;
    color: var(--text-2);
}

.ns-rn-about-card {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px 14px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--surface-2);
}

.ns-rn-about-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 0.8rem;
    color: var(--text);
}

.ns-rn-about-label {
    font-size: 0.7rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-3);
}

.ns-rn-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 11px 22px;
    border-top: 1px solid var(--border);
    background: var(--surface-2);
    font-size: 0.78rem;
    color: var(--text-2);
}

.ns-rn-credits {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px 8px;
}

.ns-rn-credits strong {
    color: var(--text);
}

.ns-rn-readonly-pill {
    padding: 1px 7px;
    border-radius: 999px;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 600;
    background: var(--accent-soft);
    color: var(--p3-text-accent, var(--accent));
}

.ns-rn-footer-close {
    height: 30px;
    min-height: 0;
    padding: 0 13px;
    border-radius: 7px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, var(--bg-2));
    color: var(--text);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 140ms ease, background 140ms ease;
}

.ns-rn-footer-close:hover {
    border-color: var(--p3-cyan, var(--accent));
    background: var(--p3-cobalt-soft, var(--accent-soft));
}

.ns-rn-wipe-enter-active,
.ns-rn-wipe-back-enter-active {
    transition: opacity 175ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)), transform 175ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-rn-wipe-leave-active,
.ns-rn-wipe-back-leave-active {
    transition: opacity 90ms ease-in, transform 90ms ease-in;
}
.ns-rn-wipe-enter-from {
    opacity: 0;
    transform: translateX(12px);
}
.ns-rn-wipe-back-enter-from {
    opacity: 0;
    transform: translateX(-12px);
}
.ns-rn-wipe-leave-to {
    opacity: 0;
    transform: translateX(-8px);
}
.ns-rn-wipe-back-leave-to {
    opacity: 0;
    transform: translateX(8px);
}

.ns-rn-drawer-enter-active {
    transition: opacity 160ms ease, transform 160ms ease;
}
.ns-rn-drawer-leave-active {
    transition: opacity 100ms ease-in;
}
.ns-rn-drawer-enter-from,
.ns-rn-drawer-leave-to {
    opacity: 0;
    transform: translateY(-4px);
}

.ns-rn-fade-enter-active {
    transition: opacity var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-rn-fade-leave-active {
    transition: opacity var(--motion-modal-out, 140ms ease-in);
}
.ns-rn-fade-enter-active .ns-rn-modal {
    transform-origin: center top;
    transition: transform var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1)), opacity var(--motion-modal-in, 220ms cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-rn-fade-leave-active .ns-rn-modal {
    transform-origin: center top;
    transition: transform var(--motion-modal-out, 140ms ease-in), opacity var(--motion-modal-out, 140ms ease-in);
}
.ns-rn-fade-enter-from,
.ns-rn-fade-leave-to {
    opacity: 0;
}
.ns-rn-fade-enter-from .ns-rn-modal {
    opacity: 0;
    transform: scaleY(0.08) translateY(-10px);
}
.ns-rn-fade-leave-to .ns-rn-modal {
    opacity: 0;
    transform: scaleY(0.92) translateY(5px);
}

@media (max-width: 640px) {
    .ns-rn-backdrop {
        align-items: end;
        justify-items: stretch;
        padding: 0;
    }
    .ns-rn-modal {
        width: 100%;
        max-height: 90dvh;
        border-radius: 18px 18px 0 0;
        border-left: 0;
        border-right: 0;
        border-bottom: 0;
    }
    .ns-rn-fade-enter-from .ns-rn-modal,
    .ns-rn-fade-leave-to .ns-rn-modal {
        opacity: 0;
        transform: translateY(100%);
    }
    .ns-rn-hero {
        padding: 14px 16px;
    }
    .ns-rn-brand-logo {
        height: 34px;
    }
    .ns-rn-tabs {
        padding: 8px 14px 0;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
        scrollbar-width: none;
    }
    .ns-rn-tabs::-webkit-scrollbar {
        display: none;
    }
    .ns-rn-body {
        padding: 14px 16px calc(20px + env(safe-area-inset-bottom, 0px));
    }
    .ns-rn-footer {
        padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px));
    }
    .ns-rn-pillar-grid,
    .ns-rn-about-card {
        grid-template-columns: 1fr;
    }
    .ns-rn-timeline {
        padding-left: 16px;
    }
    .ns-rn-node {
        left: -15px;
    }
}

@media (prefers-reduced-motion: reduce) {
    .ns-rn-item,
    .ns-rn-item.is-latest .ns-rn-node,
    .ns-rn-timeline::before,
    .ns-rn-ver-pill::after,
    .ns-rn-modal::before,
    .ns-rn-tab.is-active,
    .ns-rn-tab.is-active::before {
        animation: none;
    }
}

html.ns-reduced-motion .ns-rn-item,
html.ns-reduced-motion .ns-rn-item.is-latest .ns-rn-node,
html.ns-reduced-motion .ns-rn-timeline::before,
html.ns-reduced-motion .ns-rn-ver-pill::after,
html.ns-reduced-motion .ns-rn-modal::before,
html.ns-reduced-motion .ns-rn-tab.is-active,
html.ns-reduced-motion .ns-rn-tab.is-active::before {
    animation: none;
}
</style>
