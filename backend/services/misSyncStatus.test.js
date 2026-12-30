const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { fetchMisSyncStatus, extractSinkToken, extractActiveMisYear, clearMisSessionCache } = require('./misSyncStatus');

test('extractSinkToken parses X-Sink-Token from MIS inline ajaxSetup script', () => {
    const html = `<script>$.ajaxSetup({ headers: { 'X-Sink-Token': "f4fceb4722c17aa5fa4cdb337453856c" } });</script>`;
    assert.equal(extractSinkToken(html), 'f4fceb4722c17aa5fa4cdb337453856c');
    assert.equal(extractSinkToken('<html></html>'), null);
});

test('extractActiveMisYear parses active year from MIS dropdown or display badge', () => {
    assert.equal(extractActiveMisYear('<a class="year-option active" data-year="2026">2026</a>'), 2026);
    assert.equal(extractActiveMisYear('<span id="yearDisplay">2027</span>'), 2027);
    assert.equal(extractActiveMisYear('<div>no year</div>'), null);
});

test('fetchMisSyncStatus performs session handshake, caches 20s, and refreshes on 403 or HTTP-200 session expiry', async (t) => {
    let validSid = 'sid-one';
    let validToken = 'token_aaaaaaaaaaaaaaaa';
    let forceHttp200Expired = false;
    let handshakes = 0;
    let posts = 0;

    const server = http.createServer((req, res) => {
        if (req.method === 'GET' && req.url === '/mis/sinkronisasi') {
            handshakes += 1;
            res.writeHead(200, {
                'Content-Type': 'text/html',
                'Set-Cookie': `monitoring-badil=${validSid}; path=/; HttpOnly`
            });
            res.end(`<span id="yearDisplay">2026</span><script>$.ajaxSetup({ headers: { 'X-Sink-Token': "${validToken}" } });</script>`);
            return;
        }
        if (req.method === 'POST' && req.url === '/mis/Sinkronisasi/data') {
            posts += 1;
            if (forceHttp200Expired) {
                forceHttp200Expired = false;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ st: 0, msg: 'Sesi halaman berakhir. Muat ulang halaman sinkronisasi.' }));
                return;
            }
            const cookie = req.headers.cookie || '';
            const token = req.headers['x-sink-token'] || '';
            if (!cookie.includes(`monitoring-badil=${validSid}`) || token !== validToken) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ st: 0, msg: 'Sesi halaman berakhir. Muat ulang halaman sinkronisasi.' }));
                return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                remote_status: 'ok',
                data: [
                    ['1', 'perkara', '2,200', '2,200', '30/12/2026 08:00:00', '30/12/2026 08:00:00'],
                    ['2', 'perkara_pihak5', '4,421', '4,420', '30/12/2026 08:00:00', '30/12/2026 08:00:00']
                ]
            }));
            return;
        }
        res.writeHead(404).end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));

    const baseUrl = `http://127.0.0.1:${server.address().port}/mis`;
    clearMisSessionCache(baseUrl);

    const first = await fetchMisSyncStatus({ baseUrl, timeoutMs: 5000 });
    assert.equal(first.status, 'ready');
    assert.equal(first.remoteStatus, 'ok');
    assert.equal(first.activeYear, 2026);
    assert.equal(first.summary.total, 2);
    assert.equal(first.summary.behind, 1);
    assert.equal(handshakes, 1);
    assert.equal(posts, 1);

    // Status cache serves repeated call without extra HTTP roundtrip.
    const cached = await fetchMisSyncStatus({ baseUrl, timeoutMs: 5000 });
    assert.equal(cached.status, 'ready');
    assert.equal(handshakes, 1);
    assert.equal(posts, 1);

    // force: true bypasses 20s status cache while reusing valid session cookie/token.
    const forced = await fetchMisSyncStatus({ baseUrl, timeoutMs: 5000, force: true });
    assert.equal(forced.status, 'ready');
    assert.equal(handshakes, 1);
    assert.equal(posts, 2);

    // Rotate session & token server-side: client must refresh once on 403 and succeed.
    validSid = 'sid-two';
    validToken = 'token_bbbbbbbbbbbbbbbb';
    const third = await fetchMisSyncStatus({ baseUrl, timeoutMs: 5000, force: true });
    assert.equal(third.status, 'ready');
    assert.equal(handshakes, 2);
    assert.equal(posts, 4);

    // Simulate HTTP 200 carrying session-expired payload.
    forceHttp200Expired = true;
    const fourth = await fetchMisSyncStatus({ baseUrl, timeoutMs: 5000, force: true });
    assert.equal(fourth.status, 'ready');
    assert.equal(handshakes, 3);
    assert.equal(posts, 6);
    clearMisSessionCache(baseUrl);
});
