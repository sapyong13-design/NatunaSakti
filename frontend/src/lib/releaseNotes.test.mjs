import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { APP_QUICK_NOTES, CURRENT_VERSION, RELEASE_HISTORY } from '../data/releaseNotes.js'

test('release notes expose v0.3.3 down to v0.1 initial release with quick notes', () => {
    assert.equal(CURRENT_VERSION, 'v0.3.3')
    assert.equal(RELEASE_HISTORY[0].version, CURRENT_VERSION)

    const versions = RELEASE_HISTORY.map(item => item.version)
    assert.deepEqual(versions, ['v0.3.3', 'v0.3.2', 'v0.3.1', 'v0.3.0', 'v0.2.6', 'v0.2.5', 'v0.2.4', 'v0.2.3', 'v0.2.2', 'v0.2.1', 'v0.2', 'v0.1'])
    for (const rel of RELEASE_HISTORY) {
        assert.ok(rel.summary.length > 20)
        assert.ok(Array.isArray(rel.changes) && rel.changes.length >= 4)
    }
    assert.ok(APP_QUICK_NOTES.pillars.length >= 4)
})

test('sidebar wires clickable version button to ReleaseNotesModal', () => {
    const sidebarSource = readFileSync(new URL('../components/shell/Sidebar.vue', import.meta.url), 'utf8')
    assert.match(sidebarSource, /CURRENT_VERSION/)
    assert.match(sidebarSource, /<ReleaseNotesModal/)
    assert.match(sidebarSource, /@click="showReleaseNotes = true"/)
})
