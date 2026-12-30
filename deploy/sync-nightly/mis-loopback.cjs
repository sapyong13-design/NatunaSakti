const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');

const basePath = '/mis/Sinkronisasi/';
const pagePath = '/mis/sinkronisasi';
const statusJsonPath = '/mis/index.php/sinkronisasi/get_sinkronisasi_json';
const endpoints = new Set(['data', 'tampilmodalparsial', 'kirimparsial', 'resetparsial'].map(name => basePath + name));
const SINK_TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/;

module.exports = async function startMisLoopback({ key, cert, readOnly, upstreamPort = 80, upstreamTimeoutMs = 310000 }) {
    const tokenPath = `/${randomBytes(24).toString('hex')}`;
    const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
        const upstreamPath = req.url.startsWith(`${tokenPath}/`) ? req.url.slice(tokenPath.length) : '';
        const isHandshakeGet = req.method === 'GET' && upstreamPath === pagePath;
        const isStatusJsonGet = req.method === 'GET' && upstreamPath === statusJsonPath;
        const isAllowedPost = req.method === 'POST' && endpoints.has(upstreamPath) && !(readOnly && /\/(?:kirimparsial|resetparsial)$/.test(upstreamPath));
        if (!isHandshakeGet && !isStatusJsonGet && !isAllowedPost) {
            res.writeHead(404).end();
            return;
        }
        const upstreamHeaders = isHandshakeGet
            ? { Accept: 'text/html' }
            : isStatusJsonGet
                ? { Accept: 'application/json' }
                : {
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    Referer: 'http://127.0.0.1/mis/sinkronisasi'
                };
        if (typeof req.headers.cookie === 'string' && req.headers.cookie.length <= 4096) {
            upstreamHeaders.Cookie = req.headers.cookie;
        }
        const sinkToken = req.headers['x-sink-token'];
        if (typeof sinkToken === 'string' && SINK_TOKEN_RE.test(sinkToken)) {
            upstreamHeaders['X-Sink-Token'] = sinkToken;
        }
        const upstream = http.request({
            hostname: '127.0.0.1',
            port: upstreamPort,
            path: upstreamPath,
            method: req.method,
            headers: upstreamHeaders
        }, incoming => {
            const responseHeaders = {
                'Content-Type': incoming.headers['content-type'] ?? 'application/octet-stream'
            };
            if (incoming.headers['set-cookie']) {
                responseHeaders['Set-Cookie'] = incoming.headers['set-cookie'];
            }
            res.writeHead(incoming.statusCode, responseHeaders);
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
        if (isHandshakeGet || isStatusJsonGet) {
            upstream.end();
        } else {
            req.pipe(upstream);
        }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { server, url: `https://127.0.0.1:${server.address().port}${tokenPath}/mis` };
};
