const {test} = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Database = require('better-sqlite3');
const {ensureAssignmentSchema} = require('../lib/judgeLeaderboard');
test('GET judge leaderboard responds with local cache and rejects malformed period', async () => {
  const createRouter = require('./judgeLeaderboard');
  const db = new Database(':memory:'); ensureAssignmentSchema(db);
  const app = express(); app.use('/api/dashboard', createRouter(db));
  const server = await new Promise(resolve => {const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  try {
    const base=`http://127.0.0.1:${server.address().port}/api/dashboard/judges`;
    const response = await fetch(base+'?period=yearly&year=2026');
    assert.equal(response.status,200);
    const data=await response.json();
    assert.deepEqual(data.data,[]); assert.equal(data.coverage.synced_at,null);
    assert.equal((await fetch(base+'?month=13')).status,400);
    const ppBase = `http://127.0.0.1:${server.address().port}/api/dashboard/panitera`;
    const ppRes = await fetch(ppBase + '?period=yearly&year=2026');
    assert.equal(ppRes.status, 200);
    const ppData = await ppRes.json();
    assert.deepEqual(ppData.data, []);
    assert.equal(ppData.coverage.synced_at, null);
    assert.equal((await fetch(ppBase + '?month=13')).status, 400);

    // Drill-down routes validate required IDs & periods and return clean payloads
    const judgeCasesBase = `http://127.0.0.1:${server.address().port}/api/dashboard/judges/cases`;
    assert.equal((await fetch(judgeCasesBase + '?period=yearly&year=2026')).status, 400);
    assert.equal((await fetch(judgeCasesBase + '?period=yearly&year=2026&hakim_id=abc')).status, 400);
    const jcRes = await fetch(judgeCasesBase + '?period=yearly&year=2026&hakim_id=8');
    assert.equal(jcRes.status, 200);
    const jcData = await jcRes.json();
    assert.deepEqual(jcData.cases, []);
    assert.equal(jcData.counts.all, 0);

    const ppCasesBase = `http://127.0.0.1:${server.address().port}/api/dashboard/panitera/cases`;
    assert.equal((await fetch(ppCasesBase + '?period=yearly&year=2026')).status, 400);
    const pcRes = await fetch(ppCasesBase + '?period=yearly&year=2026&panitera_id=41');
    assert.equal(pcRes.status, 200);
    const pcData = await pcRes.json();
    assert.deepEqual(pcData.cases, []);
    assert.equal(pcData.counts.all, 0);
  } finally {await new Promise(resolve=>server.close(resolve)); db.close();}
});
