import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    JUDGE_PHOTO_ENTRIES,
    PANITERA_PHOTO_ENTRIES,
    getPersonInitials,
    normalizeJudgeName,
    resolveJudgePhotoUrl,
    resolveOfficialFullName,
    resolvePaniteraPhotoUrl,
    resolveStaffPhotoUrl
} from './judgePhotos.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const JUDGES_DIR = path.resolve(__dirname, '../../public/images/judges')
const PANITERA_DIR = path.resolve(__dirname, '../../public/images/panitera')

test('all referenced PN Natuna judge and panitera photo files exist on disk', () => {
    assert.equal(JUDGE_PHOTO_ENTRIES.length, 12)
    for (const entry of JUDGE_PHOTO_ENTRIES) {
        const fullPath = path.join(JUDGES_DIR, entry.file)
        assert.ok(fs.existsSync(fullPath), `Missing judge photo: ${entry.file}`)
        const stat = fs.statSync(fullPath)
        assert.ok(stat.size > 1000, `Unexpectedly small photo: ${entry.file}`)
    }
    assert.equal(PANITERA_PHOTO_ENTRIES.length, 4)
    for (const entry of PANITERA_PHOTO_ENTRIES) {
        const fullPath = path.join(PANITERA_DIR, entry.file)
        assert.ok(fs.existsSync(fullPath), `Missing panitera photo: ${entry.file}`)
        const stat = fs.statSync(fullPath)
        assert.ok(stat.size > 1000, `Unexpectedly small photo: ${entry.file}`)
    }
})

test('resolveJudgePhotoUrl matches all 12 PN Natuna judges with SIPP titles & casing', () => {
    const cases = [
        ['JOKO CIPTANTO, S.H., M.H.', '/images/judges/joko-ciptanto.jpg'],
        ['Salihin Ardiansyah, S.H.', '/images/judges/salihin.jpg'],
        ['ALFARIZ MAULANA REZA, S.H.', '/images/judges/alfariz.jpg'],
        ['Geraldo Gracelo Mario Situmeang, S.H., M.H.', '/images/judges/geraldo.jpeg'],
        ['HADITIO, S.H.', '/images/judges/haditio.png'],
        ['Swandi Hutabarat, S.H., M.H.', '/images/judges/swandi.jpeg'],
        ['SUTRIYADI, S.Pi.', '/images/judges/sutriyadi.png'],
        ['Endro Basuki Prabowo, S.Pi.', '/images/judges/endro.png'],
        ['SURIADI, S.Pi., M.Si.', '/images/judges/suriadi.png'],
        ['SIRODJUDDIN, S.Pi.', '/images/judges/sirodjuddin.png'],
        ['DR. HALOMOAN FREDDY SITINJAK ALEXANDRA, S.H., M.H.', '/images/judges/halomoan-freddy-sitinjak.png'],
        ['Dr. Halomoan Freddy Sitinjak, S.H., M.H.', '/images/judges/halomoan-freddy-sitinjak.png'],
        ['LODEWYK IVANDRIE SIMANJUNTAK, S.H.,M.H.', '/images/judges/lodewyk-ivandrie-simanjuntak.jpg'],
        ['LODEWYK IVANDRIE SIMANJUTAK, S.H., M.H.', '/images/judges/lodewyk-ivandrie-simanjuntak.jpg'],
        ['Lodewyk Ivandrie Simanjuntak', '/images/judges/lodewyk-ivandrie-simanjuntak.jpg']
    ]
    for (const [input, expected] of cases) {
        assert.equal(resolveJudgePhotoUrl(input, '/'), expected, `Failed for ${input}`)
    }
    assert.equal(resolveJudgePhotoUrl('Alfariz Maulana Reza', '/app/'), '/app/images/judges/alfariz.jpg')
})

test('resolvePaniteraPhotoUrl matches official PN Natuna PP photos and returns null for unknown PP', () => {
    const cases = [
        ['ARI PUTRA UTAMA, A.Md., A.B.', '/images/panitera/ari.webp'],
        ['HADRY B, S.H.', '/images/panitera/hadry.jpg'],
        ['HADRY.B,S.H.', '/images/panitera/hadry.jpg'],
        ['HADRY.B,SH', '/images/panitera/hadry.jpg'],
        ['JHIVO WILANDA, S.H.', '/images/panitera/jhivo.png'],
        ['MARIHOD TUA LUBIS, S.H.', '/images/panitera/marihod.webp']
    ]
    for (const [input, expected] of cases) {
        assert.equal(resolvePaniteraPhotoUrl(input, '/'), expected, `Failed for ${input}`)
    }
    assert.equal(resolvePaniteraPhotoUrl('YOVANI APRILLYA, A.Md', '/'), null)
    assert.equal(resolvePaniteraPhotoUrl('', '/'), null)
})

test('resolveJudgePhotoUrl returns null for unknown names and getPersonInitials ignores titles', () => {
    assert.equal(resolveJudgePhotoUrl('Hakim Tidak Dikenal, S.H.', '/'), null)
    assert.equal(resolveJudgePhotoUrl('', '/'), null)
    assert.equal(normalizeJudgeName('Dr. H. Joko Ciptanto, S.H., M.H.'), 'joko ciptanto')
    assert.equal(getPersonInitials('Dr. Halomoan Freddy Sitinjak, S.H.'), 'HF')
    assert.equal(getPersonInitials('HADITIO, S.H.'), 'HA')
    assert.equal(getPersonInitials(''), '?')
})

test('resolveOfficialFullName returns official titles for judges & PP and resolveStaffPhotoUrl supports cross-role matching', () => {
    assert.equal(resolveOfficialFullName('JOKO CIPTANTO', 'hakim'), 'Joko Ciptanto, S.H., M.H.')
    assert.equal(resolveOfficialFullName('ENDRO BASUKI PRABOWO', 'hakim'), 'Endro Basuki Prabowo, A.Pi.')
    assert.equal(resolveOfficialFullName('HADRY.B', 'jurusita'), 'Hadry B., S.H.')
    assert.equal(resolveOfficialFullName('ARI PUTRA UTAMA', 'panitera'), 'Ari Putra Utama, A.Md., A.B.')
    assert.equal(resolveOfficialFullName('Nama Lain', 'panitera'), 'Nama Lain')
    assert.equal(resolveStaffPhotoUrl('HADRY.B', 'jurusita', '/'), '/images/panitera/hadry.jpg')
    assert.equal(resolveStaffPhotoUrl('JOKO CIPTANTO', 'hakim', '/'), '/images/judges/joko-ciptanto.jpg')
})
