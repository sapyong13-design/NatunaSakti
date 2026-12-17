import { ref, watch, readonly, onMounted } from 'vue'

const STORAGE_KEY = 'ns-theme'

const lightTheme = {
    // Light Mode (anti-glare slate mist + deep navy sidebar)
    bg: '#D5DFED',
    bg2: '#FAFCFF',
    bg3: '#E3ECF7',
    bgSidebar: '#0C1B33',
    surface: '#FAFCFF',
    surface2: '#E6EEF8',
    surface3: '#D5E2F2',
    controlBg: '#FFFFFF',
    controlBorder: '#B3C3D8',
    controlHover: '#EBF3FE',
    controlShadow: '0 1px 2px rgba(12, 27, 51, 0.08)',
    rowHover: '#EBF3FE',
    border: '#BCCADF',
    borderSoft: '#D7E2F0',
    cardShadow: '0 1px 3px rgba(12, 27, 51, 0.08), 0 6px 18px -6px rgba(12, 27, 51, 0.12)',
    text: '#0C1B33',
    text2: '#2C3F5E',
    text3: '#506584',
    // Primary — Royal Cobalt & Deep Sky
    accent: '#1D4ED8',
    accent2: '#0284C7',
    accentSoft: 'rgba(29, 78, 216, 0.12)',
    accentGlow: 'rgba(29, 78, 216, 0.30)',
    // Semantic (high-contrast Light Mode)
    danger: '#B91C1C',
    dangerSoft: '#FEE2E2',
    success: '#047857',
    successSoft: '#DCFCE7',
    warn: '#B45309',
    warnSoft: '#FEF3C7',
    info: '#0369A1',
    infoSoft: '#E0F2FE',
    gradientBg: 'radial-gradient(900px 360px at 92% -10%, rgba(2, 132, 199, 0.10), transparent 58%), linear-gradient(180deg, #DBE4F1 0%, #CFDCEB 100%)',
    // Tooltip colors
    bgTooltip: '#0F172A',
    textTooltip: '#F8FAFC',
    // Theme accent tokens
    p3Cyan: '#0284C7',
    p3TextAccent: '#1D4ED8',
    p3Cobalt: '#1D4ED8',
    p3CobaltSoft: '#EFF6FF',
    p3SlashGrad: 'linear-gradient(125deg, #0284c7 0%, #1d4ed8 100%)',
    p3ClearGrad: 'linear-gradient(125deg, #059669 0%, #0284c7 100%)',
    p3DangerGrad: 'linear-gradient(125deg, #dc2626 0%, #be123c 100%)'
}

const darkTheme = {
    // Dark Mode (deep navy)
    bg: '#070E1A',
    bg2: '#0E192D',
    bg3: '#152540',
    bgDark: '#0E192D',
    bgSidebar: '#0A1324',
    surface: 'rgba(14, 25, 45, 0.92)',
    surface2: 'rgba(56, 189, 248, 0.08)',
    surface3: 'rgba(56, 189, 248, 0.15)',
    controlBg: 'rgba(56, 189, 248, 0.08)',
    controlBorder: 'rgba(148, 197, 255, 0.18)',
    controlHover: 'rgba(56, 189, 248, 0.15)',
    controlShadow: 'none',
    rowHover: 'rgba(56, 189, 248, 0.12)',
    border: 'rgba(148, 197, 255, 0.18)',
    borderSoft: 'rgba(148, 197, 255, 0.10)',
    cardShadow: '0 2px 10px rgba(0, 0, 0, 0.22)',
    text: '#F1F5F9',
    text2: '#B6C7DF',
    text3: '#879DBB',
    // Primary — Electric Sky & Cobalt
    accent: '#38BDF8',
    accent2: '#3B82F6',
    accentSoft: 'rgba(56, 189, 248, 0.16)',
    accentGlow: 'rgba(56, 189, 248, 0.30)',
    // Semantic
    danger: '#F87171',
    dangerSoft: 'rgba(248, 113, 113, 0.16)',
    success: '#34D399',
    successSoft: 'rgba(52, 211, 153, 0.15)',
    warn: '#FBBF24',
    warnSoft: 'rgba(251, 191, 36, 0.16)',
    info: '#38BDF8',
    infoSoft: 'rgba(56, 189, 248, 0.16)',
    gradientBg: 'radial-gradient(1000px 500px at 86% -8%, rgba(56, 189, 248, 0.11), transparent 58%), radial-gradient(820px 420px at 10% 100%, rgba(37, 99, 235, 0.11), transparent 62%), linear-gradient(180deg, #060C16 0%, #0B1424 100%)',
    // Tooltip & Primary button text colors
    bgTooltip: '#F1F5F9',
    textTooltip: '#070E1A',
    // Theme accent tokens
    p3Cyan: '#38BDF8',
    p3TextAccent: '#38BDF8',
    p3Cobalt: '#3B82F6',
    p3CobaltSoft: 'rgba(56, 189, 248, 0.18)',
    p3SlashGrad: 'linear-gradient(125deg, #0ea5e9 0%, #2563eb 100%)',
    p3ClearGrad: 'linear-gradient(125deg, #10b981 0%, #0ea5e9 100%)',
    p3DangerGrad: 'linear-gradient(125deg, #ef4444 0%, #e11d48 100%)'
}

function initialMode() {
    if (typeof window === 'undefined') return 'light'
    const param = new URLSearchParams(window.location.search).get('theme')
    if (param === 'light' || param === 'dark') return param
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function kebab(s) {
    return s
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .toLowerCase()
}

const TOKEN_ALIASES = {
    bg2: '--bg-2',
    bg3: '--bg-3',
    surface2: '--surface-2',
    surface3: '--surface-3',
    text2: '--text-2',
    text3: '--text-3',
    accent2: '--accent-2',
    infoSoft: '--info-soft',
    accentSoft: '--accentSoft',
    successSoft: '--successSoft',
    dangerSoft: '--dangerSoft',
    warnSoft: '--warnSoft',
    borderSoft: '--borderSoft'
}

function applyTheme(m) {
    const t = m === 'dark' ? darkTheme : lightTheme
    const root = document.documentElement

    // Add transition class for smooth theme switch
    root.classList.add('ns-theme-transitioning')

    root.dataset.mode = m
    root.style.colorScheme = m
    root.style.setProperty('--p3-ease', 'cubic-bezier(0.16, 1, 0.3, 1)')
    for (const [key, value] of Object.entries(t)) {
        root.style.setProperty(`--${kebab(key)}`, value)
        if (TOKEN_ALIASES[key]) {
            root.style.setProperty(TOKEN_ALIASES[key], value)
        }
    }
    if (m === 'light') {
        root.style.removeProperty('--bg-dark')
    }
    setTimeout(() => {
        root.classList.remove('ns-theme-transitioning')
    }, 140)
}

const mode = ref(initialMode())
const isSystem = ref(!localStorage.getItem(STORAGE_KEY))

watch(mode, (newMode) => {
    applyTheme(newMode)
    localStorage.setItem(STORAGE_KEY, newMode)
}, { immediate: true })

export function useTheme() {
    // Listen for system preference changes
    onMounted(() => {
        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
        mediaQuery.addEventListener('change', (e) => {
            if (isSystem.value) {
                mode.value = e.matches ? 'dark' : 'light'
            }
        })
    })

    return {
        mode: readonly(mode),
        isDark: () => mode.value === 'dark',
        isLight: () => mode.value === 'light',
        toggle() {
            const nextMode = mode.value === 'dark' ? 'light' : 'dark'
            const canViewTransition =
                typeof document !== 'undefined' &&
                typeof document.startViewTransition === 'function' &&
                !document.documentElement.classList.contains('ns-reduced-motion') &&
                !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

            if (!canViewTransition) {
                mode.value = nextMode
                isSystem.value = false
                return
            }

            const root = document.documentElement
            root.classList.add('ns-vt-theme')
            try {
                const vt = document.startViewTransition(() => {
                    mode.value = nextMode
                    isSystem.value = false
                    applyTheme(nextMode)
                })
                vt.finished.finally(() => {
                    root.classList.remove('ns-vt-theme')
                })
            } catch {
                root.classList.remove('ns-vt-theme')
                mode.value = nextMode
                isSystem.value = false
            }
        },
        set(value) {
            mode.value = value
            isSystem.value = false
        },
        useSystem() {
            const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
            mode.value = systemDark ? 'dark' : 'light'
            isSystem.value = true
            localStorage.removeItem(STORAGE_KEY)
        },
        isUsingSystem: () => isSystem.value
    }
}
