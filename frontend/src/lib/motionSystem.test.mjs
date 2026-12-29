import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parse, compileScript } from '@vue/compiler-sfc'

const FILES_TO_COMPILE = [
    '../App.vue',
    '../layouts/AppShell.vue',
    '../components/shell/TopBar.vue',
    '../components/shell/SidebarEntry.vue',
    '../components/shell/CommandPalette.vue',
    '../components/shell/ReleaseNotesModal.vue',
    '../components/base/EmptyState.vue',
    '../components/report/ReportTable.vue',
    '../components/dashboard/DashboardTabs.vue',
    '../components/dashboard/PerkaraTable.vue',
    '../components/dashboard/JudgeLeaderboard.vue',
    '../components/dashboard/DetailPanel.vue',
    '../components/art/AmbientCausticsCanvas.vue',
    '../components/art/CourtFacadeArt.vue',
    '../components/art/VictoryClearBanner.vue',
    '../components/art/TacticalEmptyArt.vue',
    '../components/sicepu/AnimatedNumber.vue',
    '../components/sicepu/SiCepuDailyTab.vue',
    '../components/sicepu/SiCepuAuditTab.vue',
    '../components/sicepu/SiCepuStatsTab.vue',
    '../components/sicepu/SiCepuPreviewModal.vue',
    '../components/sicepu/SiCepuSettingsTab.vue',
    '../components/feedback/Toast.vue',
    '../views/DataView.vue',
    '../views/MonitoringEisView.vue',
    '../views/SiCepuView.vue',
    '../views/SyncMonitorView.vue',
    '../views/BulananView.vue',
    '../views/MingguanView.vue',
    '../views/KasirView.vue',
    '../views/KasirTemplateView.vue'
]

test('motion system SFCs parse and compile cleanly', () => {
    for (const relPath of FILES_TO_COMPILE) {
        const source = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8')
        const { descriptor, errors } = parse(source)
        assert.deepEqual(errors, [], `Parse errors in ${relPath}`)
        const compiled = compileScript(descriptor, {
            id: relPath.replace(/[^a-z0-9]/gi, '-'),
            inlineTemplate: true
        })
        assert.ok(compiled.content, `Compiled script missing for ${relPath}`)
    }
})

test('no bounce easing or native browser confirm popups remain in polished UI views', () => {
    const checkNoBounce = [
        '../assets/styles/design-tokens.css',
        '../components/dashboard/DetailPanel.vue'
    ]
    for (const relPath of checkNoBounce) {
        const source = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8')
        assert.equal(source.includes('cubic-bezier(0.34, 1.56'), false, `Unexpected bounce curve in ${relPath}`)
    }
    for (const relPath of ['../views/BulananView.vue', '../views/MingguanView.vue', '../views/KasirView.vue', '../views/KasirTemplateView.vue', '../components/dashboard/DetailPanel.vue']) {
        const source = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8')
        assert.equal(/\bconfirm\s*\(/.test(source), false, `Unexpected window.confirm in ${relPath}`)
        assert.equal(/\balert\s*\(/.test(source), false, `Unexpected window.alert in ${relPath}`)
    }
})

test('futuristic kinetic CSS primitives and reduced-motion guards exist', () => {
    const tokens = fs.readFileSync(new URL('../assets/styles/design-tokens.css', import.meta.url), 'utf8')
    for (const symbol of ['ns-slash-lock', 'ns-hud-laser-x', 'ns-radar-scan-active', 'ns-stamp-lock', 'ns-telemetry-fill', 'ns-live-cell-flash', 'html.ns-reduced-motion']) {
        assert.ok(tokens.includes(symbol), `Missing ${symbol} in design-tokens.css`)
    }
})

test('releaseNotes and new motion/art UI files stay clean of confidential design reference labels', () => {
    const confidentialFiles = [
        '../data/releaseNotes.js',
        '../assets/styles/design-tokens.css',
        '../components/sicepu/sicepu.css',
        '../components/art/AmbientCausticsCanvas.vue',
        '../components/art/CourtFacadeArt.vue',
        '../components/art/VictoryClearBanner.vue',
        '../components/art/TacticalEmptyArt.vue',
        '../components/base/EmptyState.vue',
        '../components/report/ReportTable.vue',
        '../components/dashboard/DetailPanel.vue',
        '../components/dashboard/JudgeLeaderboard.vue',
        '../components/dashboard/PerkaraTable.vue',
        '../views/DataView.vue',
        '../views/MonitoringEisView.vue',
        '../views/SyncMonitorView.vue',
        '../views/SiCepuView.vue',
        '../components/sicepu/SiCepuDailyTab.vue',
        '../components/sicepu/SiCepuAuditTab.vue',
        '../components/sicepu/SiCepuStatsTab.vue',
        '../components/sicepu/SiCepuPreviewModal.vue',
        '../components/sicepu/SiCepuSettingsTab.vue'
    ]
    for (const relPath of confidentialFiles) {
        const content = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8')
        assert.equal(/Persona 3|\bP3R\b|\bSEES\b|Dark Hour/i.test(content), false, `Confidential keyword found in ${relPath}`)
    }
})

test('CommandPalette fixes hint reference bug and renders floating glider', () => {
    const source = fs.readFileSync(new URL('../components/shell/CommandPalette.vue', import.meta.url), 'utf8')
    assert.equal(source.includes('filtered.length'), false)
    assert.ok(source.includes('items.length > 0'))
    assert.ok(source.includes('cp-glider'))
})

test('useTheme wraps mode toggle with View Transitions fallback guard', () => {
    const source = fs.readFileSync(new URL('../composables/useTheme.js', import.meta.url), 'utf8')
    assert.ok(source.includes('startViewTransition'))
    assert.ok(source.includes('ns-vt-theme'))
    assert.ok(source.includes('ns-reduced-motion'))
})

test('no Vue SFC uses :global(...) before a descendant selector (prevents scoped CSS truncation)', () => {
    const srcDir = new URL('../', import.meta.url)
    const walk = dir => {
        const out = []
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = new URL(`${ent.name}${ent.isDirectory() ? '/' : ''}`, dir)
            if (ent.isDirectory()) out.push(...walk(full))
            else if (ent.name.endsWith('.vue')) out.push(full)
        }
        return out
    }
    const offenders = []
    for (const file of walk(srcDir)) {
        const content = fs.readFileSync(file, 'utf8')
        if (/:global\([^)]+\)\s+/.test(content)) {
            offenders.push(file.pathname)
        }
    }
    assert.deepEqual(offenders, [], `Found truncated :global() descendant selector in: ${offenders.join(', ')}`)
})

test('global ambient SVG pause rules, dead keyframe cleanup, and unique useId() SVG defs', () => {
    const appShell = fs.readFileSync(new URL('../layouts/AppShell.vue', import.meta.url), 'utf8')
    assert.ok(appShell.includes('ns-tab-hidden'), 'AppShell should toggle ns-tab-hidden on visibilitychange')
    assert.ok(appShell.includes('visibilitychange'), 'AppShell should subscribe to visibilitychange')

    const tokens = fs.readFileSync(new URL('../assets/styles/design-tokens.css', import.meta.url), 'utf8')
    assert.equal(tokens.includes('@keyframes ns-caustic-drift'), false, 'Dead ns-caustic-drift keyframe should be removed')
    assert.ok(tokens.includes('html.ns-tab-hidden .ns-svg-ambient'), 'Tab hidden pause rule missing')
    assert.ok(tokens.includes('html.ns-vt-theme .ns-svg-ambient'), 'Theme transition pause rule missing')
    assert.ok(tokens.includes('.ns-svg-ambient-loop'), 'Mobile/reduced-motion ambient loop selector missing')

    const eis = fs.readFileSync(new URL('../views/MonitoringEisView.vue', import.meta.url), 'utf8')
    assert.equal(eis.includes('@keyframes eis-caustic-drift'), false, 'Dead eis-caustic-drift keyframe should be removed')

    for (const relPath of [
        '../components/art/AmbientCausticsCanvas.vue',
        '../components/art/CourtFacadeArt.vue',
        '../components/art/TacticalEmptyArt.vue',
        '../components/shell/Sidebar.vue'
    ]) {
        const sfc = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8')
        assert.ok(sfc.includes('useId()'), `${relPath} should use useId() for SVG defs`)
    }
})
