<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { APP_QUICK_NOTES, CURRENT_VERSION, RELEASE_HISTORY } from '../../data/releaseNotes'
import Icon from '../Icon.vue'

const props = defineProps({
    open: { type: Boolean, default: false }
})

const emit = defineEmits(['close'])
const selectedVersion = ref('all')

const visibleReleases = computed(() => {
    if (selectedVersion.value === 'all') return RELEASE_HISTORY
    return RELEASE_HISTORY.filter(item => item.version === selectedVersion.value)
})

function onKeydown(event) {
    if (event.key === 'Escape' && props.open) {
        emit('close')
    }
}

watch(
    () => props.open,
    isOpen => {
        if (isOpen) selectedVersion.value = 'all'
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
                    <header class="ns-rn-head">
                        <div class="ns-rn-head-copy">
                            <div class="ns-rn-eyebrow">Catatan Rilis &amp; Quick Notes</div>
                            <div class="ns-rn-title-row">
                                <h2 id="ns-rn-title">NatunaSakti</h2>
                                <span class="ns-rn-ver-pill">{{ CURRENT_VERSION }}</span>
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

                    <div class="ns-rn-body">
                        <div class="ns-rn-quick">
                            <div class="ns-rn-quick-head">
                                <strong>Quick Notes Aplikasi</strong>
                                <p>{{ APP_QUICK_NOTES.summary }}</p>
                            </div>
                            <div class="ns-rn-pillar-grid">
                                <div v-for="pillar in APP_QUICK_NOTES.pillars" :key="pillar.title" class="ns-rn-pillar">
                                    <strong>{{ pillar.title }}</strong>
                                    <span>{{ pillar.desc }}</span>
                                </div>
                            </div>
                        </div>

                        <div class="ns-rn-filter-bar" role="group" aria-label="Pilih versi rilis">
                            <button
                                type="button"
                                class="ns-rn-chip"
                                :class="{ 'is-active': selectedVersion === 'all' }"
                                @click="selectedVersion = 'all'"
                            >
                                Semua Versi ({{ RELEASE_HISTORY.length }})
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

                        <div class="ns-rn-list">
                            <article v-for="rel in visibleReleases" :key="rel.version" class="ns-rn-card">
                                <header class="ns-rn-card-head">
                                    <div class="ns-rn-card-ver">
                                        <strong>{{ rel.version }}</strong>
                                        <span class="ns-rn-badge" :class="`is-${rel.badgeTone}`">{{ rel.badge }}</span>
                                    </div>
                                    <time class="ns-rn-date">{{ rel.date }}</time>
                                </header>
                                <p class="ns-rn-summary">{{ rel.summary }}</p>
                                <ul class="ns-rn-changes">
                                    <li v-for="(item, idx) in rel.changes" :key="idx">{{ item }}</li>
                                </ul>
                            </article>
                        </div>
                    </div>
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
    background: rgba(7, 14, 26, 0.64);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    display: grid;
    place-items: center;
    padding: 18px;
}

.ns-rn-modal {
    width: min(760px, 100%);
    max-height: min(88vh, 840px);
    display: flex;
    flex-direction: column;
    border-radius: 14px;
    border: 1px solid var(--border);
    border-top: 3px solid var(--p3-cyan, var(--accent));
    background: var(--bg-2, #0e192d);
    color: var(--text);
    box-shadow: 0 24px 70px -16px rgba(2, 12, 32, 0.55);
    overflow: hidden;
}

.ns-rn-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 20px;
    border-bottom: 1px solid var(--border-soft, var(--border));
    background: var(--surface-2);
}

.ns-rn-eyebrow {
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--p3-text-accent, var(--accent));
    margin-bottom: 4px;
}

.ns-rn-title-row {
    display: flex;
    align-items: center;
    gap: 10px;
}

.ns-rn-head h2 {
    margin: 0;
    font-family: var(--font-display, 'Barlow Semi Condensed', sans-serif);
    font-size: 1.45rem;
    font-weight: 700;
    line-height: 1.1;
}

.ns-rn-ver-pill {
    padding: 2px 10px;
    border-radius: 999px;
    font-family: var(--font-mono, monospace);
    font-size: 0.78rem;
    font-weight: 700;
    background: var(--p3-slash-grad, var(--accent));
    color: #fff;
}

.ns-rn-close {
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border-radius: 8px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, transparent);
    color: var(--text-2);
    cursor: pointer;
    transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}

.ns-rn-close:hover {
    border-color: var(--p3-cyan, var(--accent));
    color: var(--text);
    background: var(--control-hover, var(--accent-soft));
}

.ns-rn-body {
    overflow-y: auto;
    padding: 16px 20px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.ns-rn-quick {
    padding: 14px 16px;
    border-radius: 12px;
    border: 1px solid var(--border);
    border-left: 3px solid var(--p3-cyan, var(--accent));
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.ns-rn-quick-head strong {
    display: block;
    font-size: 0.92rem;
    font-weight: 700;
    color: var(--text);
    margin-bottom: 4px;
}

.ns-rn-quick-head p {
    margin: 0;
    font-size: 0.85rem;
    line-height: 1.5;
    color: var(--text-2);
}

.ns-rn-pillar-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
}

.ns-rn-pillar {
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid var(--border-soft, var(--border));
    background: var(--bg-2);
    display: flex;
    flex-direction: column;
    gap: 3px;
}

.ns-rn-pillar strong {
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--p3-text-accent, var(--accent));
}

.ns-rn-pillar span {
    font-size: 0.77rem;
    line-height: 1.4;
    color: var(--text-2);
}

.ns-rn-filter-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.ns-rn-chip {
    padding: 5px 12px;
    border-radius: 8px;
    border: 1px solid var(--control-border, var(--border));
    background: var(--control-bg, var(--surface-2));
    color: var(--text-2);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 140ms ease;
}

.ns-rn-chip:hover:not(.is-active) {
    border-color: var(--p3-cyan, var(--accent));
    color: var(--text);
}

.ns-rn-chip.is-active {
    background: var(--p3-slash-grad, var(--accent));
    border-color: transparent;
    color: #fff;
}

.ns-rn-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.ns-rn-card {
    padding: 14px 16px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg-2);
    box-shadow: var(--card-shadow, none);
    display: flex;
    flex-direction: column;
    gap: 8px;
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
    font-family: var(--font-mono, monospace);
    font-size: 0.98rem;
    font-weight: 700;
    color: var(--text);
}

.ns-rn-badge {
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 0.72rem;
    font-weight: 700;
}

.ns-rn-badge.is-accent {
    background: var(--accent-soft);
    color: var(--p3-text-accent, var(--accent));
    border: 1px solid color-mix(in srgb, var(--p3-cyan, var(--accent)) 40%, transparent);
}

.ns-rn-badge.is-info {
    background: var(--info-soft);
    color: var(--info);
    border: 1px solid color-mix(in srgb, var(--info) 35%, transparent);
}

.ns-rn-badge.is-muted {
    background: var(--surface-2);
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
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 0.82rem;
    line-height: 1.48;
    color: var(--text-2);
}

.ns-rn-fade-enter-active {
    transition: opacity 190ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1));
}
.ns-rn-fade-leave-active {
    transition: opacity 130ms ease-in;
}
.ns-rn-fade-enter-active .ns-rn-modal {
    animation: ns-p3-card-in 210ms var(--p3-ease, cubic-bezier(0.16, 1, 0.3, 1)) both;
}
.ns-rn-fade-enter-from,
.ns-rn-fade-leave-to {
    opacity: 0;
}

@media (max-width: 640px) {
    .ns-rn-pillar-grid {
        grid-template-columns: 1fr;
    }
}
</style>
