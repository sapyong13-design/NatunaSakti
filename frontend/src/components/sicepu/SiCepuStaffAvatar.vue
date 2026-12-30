<script setup>
import { computed, ref, watch } from 'vue'
import { getPersonInitials, resolveStaffPhotoUrl } from '../../lib/judgePhotos'

const props = defineProps({
    name: { type: String, default: '' },
    role: { type: String, default: 'any' },
    size: { type: String, default: 'sm' } // 'xs' | 'sm' | 'md'
})

const failed = ref(false)
const loaded = ref(false)
const photoUrl = computed(() => {
    if (failed.value) return null
    return resolveStaffPhotoUrl(props.name, props.role, import.meta.env.BASE_URL)
})
const initials = computed(() => getPersonInitials(props.name))

watch(
    () => [props.name, props.role],
    () => {
        failed.value = false
        loaded.value = false
    }
)
</script>

<template>
    <span
        class="sc-staff-avatar"
        :class="`is-${size}`"
        :title="name"
        aria-hidden="true"
    >
        <span class="sc-staff-avatar-initials">{{ initials }}</span>
        <img
            v-if="photoUrl"
            :src="photoUrl"
            :alt="name"
            :class="{ 'is-loaded': loaded }"
            loading="lazy"
            decoding="async"
            @load="loaded = true"
            @error="failed = true"
        />
    </span>
</template>

<style scoped>
.sc-staff-avatar {
    position: relative;
    overflow: hidden;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    border-radius: 999px;
    border: 1.5px solid color-mix(in srgb, var(--border) 85%, var(--accent));
    background: color-mix(in srgb, var(--accent-soft) 72%, var(--surface-2));
    color: var(--accent-text, var(--accent));
    font-weight: 700;
    line-height: 1;
    user-select: none;
}
.sc-staff-avatar.is-xs { width: 20px; height: 20px; font-size: 0.56rem; }
.sc-staff-avatar.is-sm { width: 26px; height: 26px; font-size: 0.66rem; }
.sc-staff-avatar.is-md { width: 32px; height: 32px; font-size: 0.72rem; }
.sc-staff-avatar img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 18%;
    display: block;
    opacity: 0;
    transition: opacity 180ms ease;
}
.sc-staff-avatar img.is-loaded { opacity: 1; }
.sc-staff-avatar-initials { letter-spacing: 0.01em; }
@media (prefers-reduced-motion: reduce) {
    .sc-staff-avatar img { transition: none !important; }
}
html.ns-reduced-motion .sc-staff-avatar img { transition: none !important; }
</style>
