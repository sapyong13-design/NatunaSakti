export const SIDEBAR_ITEMS = [
    {
        id: 'akurasi',
        label: 'Dashboard',
        icon: 'chartBar',
        to: '/data'
    },
    {
        id: 'realisasi-anggaran',
        label: 'Realisasi Anggaran',
        icon: 'wallet',
        to: '/realisasi-anggaran'
    },
    {
        id: 'monitoring',
        label: 'Monitoring',
        icon: 'activity',
        children: [
            { id: 'monitoring-eis', label: 'Monitoring EIS', icon: 'fileCheck', to: '/monitoring-eis' },
            { id: 'si-cepu', label: 'Si Cepu', icon: 'bell', to: '/si-cepu' },
            { id: 'monitor-sinkron', label: 'Monitoring Sinkron', icon: 'clock', to: '/monitor-sinkron' }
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
