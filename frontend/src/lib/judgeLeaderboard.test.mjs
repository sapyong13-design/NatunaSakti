import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {parse, compileScript} from '@vue/compiler-sfc'
import * as api from './api.js'

test('leaderboard API sends independent appointment period selectors', async () => {
  const old = globalThis.fetch
  let url
  globalThis.fetch = async value => {url=value; return {ok:true,status:200,json:async()=>({data:[]})}}
  try {
    assert.equal(typeof api.getJudgeLeaderboard,'function')
    assert.deepEqual(await api.getJudgeLeaderboard({period:'yearly',year:2026}),{data:[]})
    assert.match(url,/\/dashboard\/judges\?period=yearly&year=2026/)
    assert.equal(typeof api.getJudgeLeaderboardCases,'function')
    assert.deepEqual(await api.getJudgeLeaderboardCases({period:'yearly',year:2026,hakim_id:8,role:'ketua'}),{data:[]})
    assert.match(url,/\/dashboard\/judges\/cases\?period=yearly&year=2026&hakim_id=8&role=ketua/)
    assert.equal(typeof api.getPaniteraLeaderboard,'function')
    assert.deepEqual(await api.getPaniteraLeaderboard({period:'yearly',year:2026}),{data:[]})
    assert.match(url,/\/dashboard\/panitera\?period=yearly&year=2026/)
    assert.equal(typeof api.getPaniteraLeaderboardCases,'function')
    assert.deepEqual(await api.getPaniteraLeaderboardCases({period:'yearly',year:2026,panitera_id:41,category:'pidana'}),{data:[]})
    assert.match(url,/\/dashboard\/panitera\/cases\?period=yearly&year=2026&panitera_id=41&category=pidana/)
  } finally {globalThis.fetch=old}
})

test('dashboard leaderboard card and cases drawer compile and expose Hakim & Panitera Pengganti sub-tabs', () => {
  const filename = new URL('../components/dashboard/JudgeLeaderboard.vue',import.meta.url)
  assert.equal(fs.existsSync(filename),true,'judge card exists')
  const source=fs.readFileSync(filename,'utf8')
  const {descriptor,errors}=parse(source)
  assert.deepEqual(errors,[])
  assert.ok(compileScript(descriptor,{id:'judge-card',inlineTemplate:true}).content)
  for (const label of ['Hakim','Panitera Pengganti','Tanggal penetapan','Bulanan','Tahunan','Ketua','Tunggal','Anggota 1','Anggota 2','Pidana','Perdata','Perikanan','Aktif','Total unik','Belum ada','Gagal','unknown_roles','includes_inactive']) assert.ok(source.includes(label),label)
  assert.match(fs.readFileSync(new URL('../views/DataView.vue',import.meta.url),'utf8'),/<JudgeLeaderboard/)

  const drawerFile = new URL('../components/dashboard/LeaderboardCasesDrawer.vue',import.meta.url)
  assert.equal(fs.existsSync(drawerFile),true,'cases drawer exists')
  const drawerSource = fs.readFileSync(drawerFile,'utf8')
  const drawerParsed = parse(drawerSource)
  assert.deepEqual(drawerParsed.errors,[])
  assert.ok(compileScript(drawerParsed.descriptor,{id:'lb-drawer',inlineTemplate:true}).content)
})
