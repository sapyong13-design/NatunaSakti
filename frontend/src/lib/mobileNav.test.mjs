import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from '@vue/compiler-sfc'
import { SIDEBAR_ITEMS, getMobileNavItems } from '../data/sidebarItems.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

test('getMobileNavItems derives all 5 active routes in exact sidebar order', () => {
    const res = getMobileNavItems(SIDEBAR_ITEMS)
    assert.equal(res.showMenuButton, false)
    assert.equal(res.slotCount, 5)
    assert.deepEqual(
        res.items.map(item => ({ id: item.id, label: item.label, to: item.to })),
        [
            { id: 'akurasi', label: 'Data', to: '/data' },
            { id: 'realisasi-anggaran', label: 'Anggaran', to: '/realisasi-anggaran' },
            { id: 'monitoring-eis', label: 'EIS', to: '/monitoring-eis' },
            { id: 'si-cepu', label: 'Si Cepu', to: '/si-cepu' },
            { id: 'monitor-sinkron', label: 'Sinkron', to: '/monitor-sinkron' }
        ]
    )
})

test('getMobileNavItems collapses overflow into Menu button when active items exceed 5', () => {
    const sample = [
        ...SIDEBAR_ITEMS.filter(i => !i.disabled),
        { id: 'extra-one', label: 'Ekstra', icon: 'table', to: '/ekstra' }
    ]
    const res = getMobileNavItems(sample, 5)
    assert.equal(res.showMenuButton, true)
    assert.equal(res.slotCount, 5)
    assert.equal(res.items.length, 4)
    assert.deepEqual(res.items.map(i => i.id), ['akurasi', 'realisasi-anggaran', 'monitoring-eis', 'si-cepu'])
})

test('MobileBottomNav.vue compiles cleanly and reads from getMobileNavItems', () => {
    const filePath = path.join(__dirname, '../components/shell/MobileBottomNav.vue')
    const source = fs.readFileSync(filePath, 'utf8')
    assert.match(source, /getMobileNavItems/)
    assert.doesNotMatch(source, /const\s+NAV_ITEMS\s*=/)

    const { descriptor, errors } = parse(source, { filename: 'MobileBottomNav.vue' })
    assert.equal(errors.length, 0)
    const script = compileScript(descriptor, { id: 'mobile-bottom-nav-test' })
    assert.ok(script.content.length > 0)
    const template = compileTemplate({
        source: descriptor.template.content,
        filename: 'MobileBottomNav.vue',
        id: 'mobile-bottom-nav-test',
        compilerOptions: { bindingMetadata: script.bindings }
    })
    assert.equal(template.errors.length, 0)
})

test('si-cepu uses distinct shieldCheck icon and NotificationDropdown teleports mobile sheet to body', () => {
    const res = getMobileNavItems(SIDEBAR_ITEMS)
    const sicepu = res.items.find(i => i.id === 'si-cepu')
    assert.equal(sicepu?.icon, 'shieldCheck')

    const notifPath = path.join(__dirname, '../components/shell/NotificationDropdown.vue')
    const source = fs.readFileSync(notifPath, 'utf8')
    assert.match(source, /<Teleport\s+v-if="isMobile"\s+to="body">/)
    assert.match(source, /formatPartyText/)
    const { descriptor, errors } = parse(source, { filename: 'NotificationDropdown.vue' })
    assert.equal(errors.length, 0)
    const script = compileScript(descriptor, { id: 'notif-dropdown-test' })
    const template = compileTemplate({
        source: descriptor.template.content,
        filename: 'NotificationDropdown.vue',
        id: 'notif-dropdown-test',
        compilerOptions: { bindingMetadata: script.bindings }
    })
    assert.equal(template.errors.length, 0)
})
