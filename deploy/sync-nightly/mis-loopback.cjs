const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');

const basePath = '/mis/Sinkronisasi/';
const endpoints = new Set(['data', 'tampilmodalparsial', 'kirimparsial', 'resetparsial'].map(name => basePath + name));

module.exports = async function startMisLoopback({ key, cert, readOnly, upstreamPort = 80, upstreamTimeoutMs = 310000 }) {
    const tokenPath = `/${randomBytes(24).toString('hex')}`;
    const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
        const upstreamPath = req.url.startsWith(`${tokenPath}/`) ? req.url.slice(tokenPath.length) : '';
        if (req.method !== 'POST' || !endpoints.has(upstreamPath) || (readOnly && /\/(?:kirimparsial|resetparsial)$/.test(upstreamPath))) {
            res.writeHead(404).end();
            return;
        }
        const upstream = http.request({
            hostname: '127.0.0.1', port: upstreamPort, path: upstreamPath, method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
                Referer: 'http://127.0.0.1/mis/sinkronisasi'
            }
        }, incoming => {
            res.writeHead(incoming.statusCode, { 'Content-Type': incoming.headers['content-type'] ?? 'application/octet-stream' });
            incoming.once('error', () => res.destroy());
            incoming.pipe(res);
        });
        upstream.setTimeout(upstreamTimeoutMs, () => {
            upstream.destroy(Object.assign(new Error('Upstream timeout'), { code: 'ETIMEDOUT' }));
        });
        upstream.once('error', () => {
            if (res.headersSent) res.destroy();
            else res.writeHead(502).end();
        });
        req.once('aborted', () => upstream.destroy());
        res.once('close', () => {
            if (!res.writableFinished) upstream.destroy();
        });
        req.pipe(upstream);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { server, url: `https://127.0.0.1:${server.address().port}${tokenPath}/mis` };
};
