import { ref } from 'vue'
import { useToast } from './useToast'

/**
 * Composable untuk menyalin nomor perkara/teks sekali klik ke clipboard
 * disertai feedback ikon sementara dan notifikasi toast.
 */
export function useCopyText() {
    const toast = useToast()
    const copiedKey = ref('')
    let resetTimer = null

    async function copyText(text, key = text) {
        const value = String(text ?? '').trim()
        if (!value) return false

        let ok = false
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(value)
                ok = true
            } catch {
                ok = false
            }
        }
        if (!ok && typeof document !== 'undefined') {
            const area = document.createElement('textarea')
            area.value = value
            area.setAttribute('readonly', '')
            area.style.position = 'fixed'
            area.style.opacity = '0'
            document.body.appendChild(area)
            area.select()
            try {
                ok = document.execCommand('copy')
            } catch {
                ok = false
            }
            document.body.removeChild(area)
        }

        if (ok) {
            copiedKey.value = String(key ?? value)
            if (resetTimer) window.clearTimeout(resetTimer)
            resetTimer = window.setTimeout(() => {
                copiedKey.value = ''
            }, 1600)
            toast.success(`Nomor perkara disalin: ${value}`, 2600)
        } else {
            toast.error('Gagal menyalin teks ke clipboard')
        }
        return ok
    }

    return {
        copiedKey,
        copyText
    }
}
