const http = require('node:http');

function requestSocket(socketPath, method, endpoint, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
        const req = http.request({ socketPath, path: endpoint, method, timeout: timeoutMs }, res => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => {
                try {
                    resolve({ statusCode: res.statusCode, data: body ? JSON.parse(body) : null });
                } catch (err) {
                    reject(err);
                }
            });
        });
        req.on('timeout', () => req.destroy(Object.assign(new Error('Trigger timeout'), { code: 'ETIMEDOUT' })));
        req.on('error', reject);
        req.end();
    });
}

function createCentosClient(socketPath) {
    return {
        async status() {
            try {
                const { statusCode, data } = await requestSocket(socketPath, 'GET', '/status', 3000);
                if (statusCode === 200 && data) return data;
            } catch (error) {
                if (['ENOENT', 'ECONNREFUSED', 'EACCES'].includes(error.code)) {
                    return { enabled: false, activeId: null, blocked: false };
                }
                throw error;
            }
            return { enabled: false, activeId: null, blocked: false };
        },
        async start(stage = 'all') {
            const query = stage && stage !== 'all' ? `?stage=${encodeURIComponent(stage)}` : '';
            const { statusCode, data } = await requestSocket(socketPath, 'POST', `/start${query}`, 6000);
            if (statusCode === 409) return null;
            if (statusCode !== 202) {
                const err = new Error(data?.error || `Runner HTTP ${statusCode}`);
                err.code = 'RUNNER_START_FAILED';
                throw err;
            }
            return { id: data?.id ?? null };
        }
    };
}

module.exports = createCentosClient;
