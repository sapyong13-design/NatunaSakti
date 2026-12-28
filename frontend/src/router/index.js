import { createRouter, createWebHistory } from 'vue-router'

const routes = [
    {
        path: '/',
        name: 'Home',
        redirect: '/data'
    },
    {
        path: '/bulanan',
        redirect: '/bulanan/pidana'
    },
    {
        path: '/bulanan/:jenis',
        name: 'Bulanan',
        component: () => import('../views/BulananView.vue')
    },
    {
        path: '/mingguan',
        redirect: '/mingguan/pidana'
    },
    {
        path: '/mingguan/:jenis',
        name: 'Mingguan',
        component: () => import('../views/MingguanView.vue')
    },
    {
        path: '/kasir',
        redirect: '/kasir/rekap'
    },
    {
        path: '/kasir/rekap',
        name: 'KasirRekap',
        component: () => import('../views/KasirView.vue')
    },
    {
        path: '/kasir/:template',
        name: 'KasirTemplate',
        component: () => import('../views/KasirTemplateView.vue')
    },
    {
        path: '/monitoring-eis',
        name: 'MonitoringEis',
        component: () => import('../views/MonitoringEisView.vue')
    },
    {
        path: '/realisasi-anggaran',
        name: 'RealisasiAnggaran',
        component: () => import('../views/RealisasiAnggaranView.vue')
    },
    {
        path: '/si-cepu',
        name: 'SiCepu',
        component: () => import('../views/SiCepuView.vue')
    },
    {
        path: '/monitor-sinkron',
        name: 'SyncMonitor',
        component: () => import('../views/SyncMonitorView.vue')
    },
    {
        path: '/data',
        name: 'Data',
        component: () => import('../views/DataView.vue')
    }
]

const router = createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
    routes
})

export default router
