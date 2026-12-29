<script setup>
import { computed, ref, watch } from 'vue'
import { getPersonInitials, resolveStaffPhotoUrl } from '../../lib/judgePhotos'

const props = defineProps({
    name: { type: String, default: '' },
    role: { type: String, default: 'any' },
    size: { type: String, default: 'sm' } // 'xs' | 'sm' | 'md'
})

const failed = ref(false)
const photoUrl = computed(() => {
    if (failed.value) return null
    return resolveStaffPhotoUrl(props.name, props.role, import.meta.env.BASE_URL)
})
const initials = computed(() => getPersonInitials(props.name))

watch(
    () => [props.name, props.role],
    () => {
        failed.value = false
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
        <img
            v-if="photoUrl"
            :src="photoUrl"
            :alt="name"
            loading="lazy"
            decoding="async"
            @error="failed = true"
        />
        <span v-else class="sc-staff-avatar-initials">{{ initials }}</span>
    </span>
</template>
