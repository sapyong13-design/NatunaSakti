<script setup>
import AnimatedNumber from '../sicepu/AnimatedNumber.vue'

defineProps({
    stats: {
        type: Object,
        required: true
    }
})
</script>

<template>
    <div class="ns-c-page-stats-strip">
        <div class="ns-c-strip-item">
            <span class="ns-c-strip-label">Total</span>
            <span class="ns-c-strip-value"><AnimatedNumber :value="Number(stats.total) || 0" format-thousands /></span>
        </div>
        <span class="ns-c-strip-divider ns-strip-secondary" />
        <div class="ns-c-strip-item ns-strip-secondary">
            <span class="ns-c-strip-label">Pidana</span>
            <span class="ns-c-strip-value"><AnimatedNumber :value="Number(stats.pidana) || 0" format-thousands /></span>
        </div>
        <span class="ns-c-strip-divider ns-strip-secondary" />
        <div class="ns-c-strip-item ns-strip-secondary">
            <span class="ns-c-strip-label">Perdata</span>
            <span class="ns-c-strip-value"><AnimatedNumber :value="Number(stats.perdata) || 0" format-thousands /></span>
        </div>
        <span class="ns-c-strip-divider ns-strip-secondary" />
        <div class="ns-c-strip-item ns-strip-secondary">
            <span class="ns-c-strip-label">Perikanan</span>
            <span class="ns-c-strip-value"><AnimatedNumber :value="Number(stats.perikanan) || 0" format-thousands /></span>
        </div>
        <span class="ns-c-strip-divider" />
        <div class="ns-c-strip-item is-accent-item">
            <span class="ns-c-strip-label">Aktif</span>
            <span class="ns-c-strip-value is-accent"><AnimatedNumber :value="Number(stats.aktif) || 0" format-thousands /></span>
        </div>
    </div>
</template>

<style scoped>
@media (max-width: 640px) {
    .ns-strip-secondary {
        display: none;
    }
}
</style>
