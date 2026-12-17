import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

test('brand logo and tactical hero art assets exist and are valid PNGs', () => {
    const files = [
        resolve(root, 'public/brand-logo-icon.png'),
        resolve(root, 'public/brand-logo-horizontal-light.png'),
        resolve(root, 'public/brand-logo-horizontal-dark.png'),
        resolve(root, 'public/art/hero-judicial-cutout.png'),
        resolve(root, 'public/art/victory-clear-banner.png'),
        resolve(root, 'public/art/empty-radar-dossier.png')
    ]

    for (const file of files) {
        assert.equal(existsSync(file), true, `${file} exists`)
        const header = readFileSync(file).subarray(0, 8)
        assert.equal(header.equals(PNG_MAGIC), true, `${file} has PNG signature`)
    }
})

test('sidebar references horizontal brand PNGs and dashboard does not duplicate the logo', () => {
    const dataView = readFileSync(resolve(root, 'src/views/DataView.vue'), 'utf8')
    const sidebar = readFileSync(resolve(root, 'src/components/shell/Sidebar.vue'), 'utf8')
    const index = readFileSync(resolve(root, 'index.html'), 'utf8')

    assert.doesNotMatch(dataView, /brand-logo-horizontal/)
    assert.match(sidebar, /brand-logo-horizontal-\$\{variant\}\.png/)
    assert.match(sidebar, /brand-logo-icon\.png/)
    assert.match(index, /brand-logo-icon\.png/)
})

test('horizontal wordmark has distinct light and dark PNG variants', () => {
    const light = readFileSync(resolve(root, 'public/brand-logo-horizontal-light.png'))
    const dark = readFileSync(resolve(root, 'public/brand-logo-horizontal-dark.png'))

    assert.equal(light.length > 5000, true)
    assert.equal(dark.length > 5000, true)
    assert.equal(light.equals(dark), false)
})
