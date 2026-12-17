<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Icon from '../Icon.vue'

const props = defineProps({
    message: { type: String, required: true },
    type: { type: String, default: 'info' }, // info, success, warning, error
    duration: { type: Number, default: 4000 }
})

const emit = defineEmits(['close'])

const isPaused = ref(false)
let timer = null
let remaining = Number(props.duration) || 0
let lastStartedAt = 0

function startTimer() {
    if (remaining <= 0) return
    lastStartedAt = Date.now()
    timer = window.setTimeout(() => emit('close'), remaining)
}

function pauseTimer() {
    if (props.duration <= 0) return
    isPaused.value = true
    if (timer) {
        window.clearTimeout(timer)
        timer = null
        remaining = Math.max(0, remaining - (Date.now() - lastStartedAt))
    }
}

function resumeTimer() {
    if (props.duration <= 0) return
    isPaused.value = false
    if (!timer && remaining > 0) startTimer()
}

onMounted(() => {
    if (props.duration > 0) startTimer()
})

onUnmounted(() => {
    if (timer) window.clearTimeout(timer)
})

const classes = computed(() => [
    'ns-toast',
    `ns-toast-${props.type}`,
    { 'is-paused': isPaused.value }
])

const iconName = computed(() => {
    if (props.type === 'success') return 'check'
    if (props.type === 'error' || props.type === 'warning') return 'bell'
    return 'activity'
})
</script>

<template>
    <div
        :class="classes"
        role="alert"
        :aria-live="type === 'error' ? 'assertive' : 'polite'"
        @mouseenter="pauseTimer"
        @mouseleave="resumeTimer"
    >
        <span class="ns-toast-accent-ribbon" aria-hidden="true" />
        <span class="ns-toast-icon" aria-hidden="true">
            <Icon :name="iconName" :size="15" />
        </span>
        <span class="ns-toast-message">{{ message }}</span>
        <button
            type="button"
            class="ns-toast-close"
            aria-label="Tutup notifikasi"
            @click="emit('close')"
        >
            <Icon name="close" :size="14" />
        </button>
        <span
            v-if="duration > 0"
            class="ns-toast-progress"
            :style="{ animationDuration: `${duration}ms` }"
            aria-hidden="true"
        />
    </div>
</template>

<style scoped>
.ns-toast {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    gap: 12px;
    width: max-content;
    min-width: min(320px, calc(100vw - 24px));
    max-width: min(460px, calc(100vw - 24px));
    padding: 13px 14px 15px;
    background: var(--bg-2, var(--bg2));
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 14px 34px -10px rgba(2, 12, 32, 0.36);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    z-index: var(--z-toast, 1500);
}

.ns-toast::after {
    content: '';
    position: absolute;
    top: 0;
    right: -12px;
    width: 68px;
    height: 100%;
    background: linear-gradient(155deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 12%, transparent), transparent 72%);
    clip-path: polygon(38% 0, 100% 0, 62% 100%, 0% 100%);
    pointer-events: none;
}

.ns-toast-accent-ribbon {
    position: absolute;
    left: -14px;
    top: 0;
    bottom: 0;
    width: 34px;
    background: linear-gradient(125deg, color-mix(in srgb, var(--p3-cyan, #38bdf8) 18%, transparent), transparent);
    clip-path: polygon(34% 0, 100% 0, 66% 100%, 0% 100%);
    pointer-events: none;
}

.ns-toast-icon {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border-radius: 7px;
}

.ns-toast-message {
    position: relative;
    z-index: 1;
    flex: 1;
    font-size: 0.9rem;
    font-weight: 550;
    line-height: 1.42;
    color: var(--text);
}

.ns-toast-close {
    position: relative;
    z-index: 1;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    min-height: 0;
    padding: 0;
    flex-shrink: 0;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-3);
    border-radius: 6px;
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
}

.ns-toast-close:hover {
    background: var(--surface-2);
    border-color: var(--border);
    color: var(--text);
}

.ns-toast-progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2.5px;
    transform-origin: left center;
    animation: ns-toast-countdown linear forwards;
}

.ns-toast.is-paused .ns-toast-progress {
    animation-play-state: paused;
}

@keyframes ns-toast-countdown {
    from { transform: scaleX(1); }
    to { transform: scaleX(0); }
}

/* Type variants */
.ns-toast-info .ns-toast-icon { background: rgba(56, 189, 248, 0.16); color: var(--p3-cyan, #0284c7); }
.ns-toast-info { border-color: color-mix(in srgb, var(--p3-cyan, #0284c7) 42%, var(--border)); }
.ns-toast-info .ns-toast-progress { background: var(--p3-cyan, #0284c7); }

.ns-toast-success .ns-toast-icon { background: rgba(16, 185, 129, 0.16); color: var(--success, #10b981); }
.ns-toast-success { border-color: color-mix(in srgb, var(--success, #10b981) 42%, var(--border)); }
.ns-toast-success .ns-toast-progress { background: var(--success, #10b981); }

.ns-toast-warning .ns-toast-icon { background: rgba(245, 158, 11, 0.16); color: var(--warn, #d97706); }
.ns-toast-warning { border-color: color-mix(in srgb, var(--warn, #d97706) 44%, var(--border)); }
.ns-toast-warning .ns-toast-progress { background: var(--warn, #d97706); }

.ns-toast-error .ns-toast-icon { background: rgba(239, 68, 68, 0.16); color: var(--danger, #dc2626); }
.ns-toast-error { border-color: color-mix(in srgb, var(--danger, #dc2626) 44%, var(--border)); }
.ns-toast-error .ns-toast-progress { background: var(--danger, #dc2626); }

@media (prefers-reduced-motion: reduce) {
    .ns-toast-progress { animation: none !important; }
}
</style>
