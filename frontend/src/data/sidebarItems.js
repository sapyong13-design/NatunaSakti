export const SIDEBAR_ITEMS = [
    {
        id: 'akurasi',
        label: 'Dashboard',
        mobileLabel: 'Data',
        icon: 'chartBar',
        to: '/data'
    },
    {
        id: 'realisasi-anggaran',
        label: 'Realisasi Anggaran',
        mobileLabel: 'Anggaran',
        icon: 'wallet',
        to: '/realisasi-anggaran'
    },
    {
        id: 'monitoring',
        label: 'Monitoring',
        icon: 'activity',
        children: [
            { id: 'monitoring-eis', label: 'Monitoring EIS', mobileLabel: 'EIS', icon: 'fileCheck', to: '/monitoring-eis' },
            { id: 'si-cepu', label: 'Si Cepu', mobileLabel: 'Si Cepu', icon: 'shieldCheck', to: '/si-cepu' },
            { id: 'monitor-sinkron', label: 'Monitoring Sinkron', mobileLabel: 'Sinkron', icon: 'clock', to: '/monitor-sinkron' }
        ]
    },
    { id: 'monitoring-mis', label: 'Monitoring MIS', icon: 'table', disabled: true },
    {
        id: 'laporan-kepaniteraan',
        label: 'Laporan Kepaniteraan',
        icon: 'calendar',
        disabled: true,
        children: [
            {
                id: 'mingguan',
                label: 'Mingguan',
                icon: 'clock',
                disabled: true,
                children: [
                    { id: 'mingguan-pidana',    label: 'Pidana',    icon: 'gavel',     to: '/mingguan/pidana' },
                    { id: 'mingguan-perdata',   label: 'Perdata',   icon: 'scale',     to: '/mingguan/perdata' },
                    { id: 'mingguan-perikanan', label: 'Perikanan', icon: 'fish',      to: '/mingguan/perikanan' },
                    { id: 'mingguan-hukum',     label: 'Hukum',     icon: 'fileCheck', to: '/mingguan/hukum' }
                ]
            },
            {
                id: 'bulanan',
                label: 'Bulanan',
                icon: 'calendar',
                disabled: true,
                children: [
                    { id: 'bulanan-pidana',    label: 'Pidana',    icon: 'gavel',     to: '/bulanan/pidana' },
                    { id: 'bulanan-perdata',   label: 'Perdata',   icon: 'scale',     to: '/bulanan/perdata' },
                    { id: 'bulanan-perikanan', label: 'Perikanan', icon: 'fish',      to: '/bulanan/perikanan' },
                    { id: 'bulanan-hukum',     label: 'Hukum',     icon: 'fileCheck', to: '/bulanan/hukum' }
                ]
            }
        ]
    },
    {
        id: 'kasir',
        label: 'Kasir',
        icon: 'wallet',
        disabled: true,
        children: [
            { id: 'kasir-rekap', label: 'Rekap Excel', icon: 'download', to: '/kasir/rekap' },
            { id: 'kasir-mendadak', label: 'Pemeriksaan Mendadak', icon: 'fileCheck', to: '/kasir/pemeriksaan-mendadak' },
            { id: 'kasir-penutupan', label: 'Penutupan Kas', icon: 'filePlus', to: '/kasir/penutupan-kas' }
        ]
    }
]

function collectActiveLeafItems(items, out = []) {
    for (const item of items || []) {
        if (!item || item.disabled) continue
        if (Array.isArray(item.children) && item.children.length) {
            collectActiveLeafItems(item.children, out)
        } else if (typeof item.to === 'string' && item.to.trim()) {
            out.push({
                id: item.id,
                label: item.mobileLabel || item.label,
                fullLabel: item.label,
                icon: item.icon,
                to: item.to
            })
        }
    }
    return out
}

export function getMobileNavItems(items = SIDEBAR_ITEMS, maxSlots = 5) {
    const leaves = collectActiveLeafItems(items)
    if (leaves.length <= maxSlots) {
        return {
            items: leaves,
            showMenuButton: false,
            slotCount: Math.max(1, leaves.length)
        }
    }
    return {
        items: leaves.slice(0, Math.max(1, maxSlots - 1)),
        showMenuButton: true,
        slotCount: maxSlots
    }
}
