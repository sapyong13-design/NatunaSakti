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
        <div class="ns-c-strip-main">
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
        <div class="ns-strip-mobile-breakdown">
            Pidana <strong>{{ (Number(stats.pidana) || 0).toLocaleString('id-ID') }}</strong>
            <span aria-hidden="true">·</span>
            Perdata <strong>{{ (Number(stats.perdata) || 0).toLocaleString('id-ID') }}</strong>
            <span aria-hidden="true">·</span>
            Perikanan <strong>{{ (Number(stats.perikanan) || 0).toLocaleString('id-ID') }}</strong>
        </div>
    </div>
</template>

<style scoped>
.ns-c-strip-main {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
}
.ns-strip-mobile-breakdown {
    display: none;
}
@media (max-width: 640px) {
    .ns-strip-secondary {
        display: none;
    }
    .ns-c-strip-main {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: center;
        gap: 12px;
    }
    .ns-c-strip-main > .ns-c-strip-item:last-child {
        justify-self: end;
    }
    .ns-strip-mobile-breakdown {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 5px 8px;
        padding-top: 8px;
        border-top: 1px solid var(--border-soft, var(--border));
        font-size: 0.76rem;
        color: var(--text-3);
        font-variant-numeric: tabular-nums;
    }
    .ns-c-strip-value {
        font-variant-numeric: tabular-nums;
    }
    .ns-strip-mobile-breakdown strong {
        color: var(--text-2);
        font-weight: 650;
    }
}
</style>
