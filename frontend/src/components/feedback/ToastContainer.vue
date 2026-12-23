<script setup>
import Toast from './Toast.vue'

defineProps({
    items: { type: Array, required: true }
})

const emit = defineEmits(['remove'])

function remove(id) {
    emit('remove', id)
}
</script>

<template>
    <Teleport to="body">
        <div class="ns-toast-container">
            <TransitionGroup name="nsToast">
                <Toast
                    v-for="item in items"
                    :key="item.id"
                    :message="item.message"
                    :type="item.type"
                    :duration="item.duration"
                    @close="remove(item.id)"
                />
            </TransitionGroup>
        </div>
    </Teleport>
</template>

<style scoped>
.ns-toast-container {
    position: fixed;
    top: max(14px, env(safe-area-inset-top));
    right: max(14px, env(safe-area-inset-right));
    left: auto;
    z-index: var(--z-toast, 1500);
    display: flex;
    flex-direction: column;
    gap: 10px;
    pointer-events: none;
}

.ns-toast-container > * {
    pointer-events: auto;
}

.ns-toast-container :deep(.nsToast-enter-active) {
    transition: opacity 220ms cubic-bezier(0.16, 1, 0.3, 1), transform 220ms cubic-bezier(0.16, 1, 0.3, 1), clip-path 220ms cubic-bezier(0.16, 1, 0.3, 1);
}

.ns-toast-container :deep(.nsToast-leave-active) {
    transition: opacity 150ms ease-in, transform 150ms ease-in;
}

.ns-toast-container :deep(.nsToast-move) {
    transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
}

.ns-toast-container :deep(.nsToast-enter-from) {
    opacity: 0;
    transform: translateX(30px) skewX(-4deg);
    clip-path: polygon(12% 0, 100% 0, 100% 100%, 0 100%);
}

.ns-toast-container :deep(.nsToast-enter-to) {
    opacity: 1;
    transform: translateX(0) skewX(0);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%);
}

.ns-toast-container :deep(.nsToast-leave-to) {
    opacity: 0;
    transform: translateX(28px) scale(0.96);
}

@media (max-width: 768px) {
    .ns-toast-container {
        top: calc(58px + env(safe-area-inset-top, 0px));
        bottom: auto;
        right: calc(10px + env(safe-area-inset-right, 0px));
        left: calc(10px + env(safe-area-inset-left, 0px));
        align-items: stretch;
        gap: 6px;
    }

    .ns-toast-container > :not(:last-child) {
        display: none;
    }
}

@media (orientation: landscape) and (max-height: 500px) {
    .ns-toast-container {
        top: calc(12px + env(safe-area-inset-top, 0px));
        bottom: auto;
        left: auto;
        right: calc(14px + env(safe-area-inset-right, 0px));
        max-width: 340px;
        align-items: flex-end;
    }
}
</style>
