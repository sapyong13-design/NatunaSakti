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
        async packageInfo() {
            try {
                const { statusCode, data } = await requestSocket(socketPath, 'GET', '/package-info', 4000);
                if (statusCode === 200 && data) return data;
            } catch {
                // Fallback if older trigger socket does not expose /package-info yet.
            }
            return { available: false, scannedAt: new Date().toISOString(), packages: [] };
        },
        async pingTargets() {
            try {
                const { statusCode, data } = await requestSocket(socketPath, 'GET', '/ping', 5000);
                if (statusCode === 200 && data) return data;
            } catch {
                // Fallback if older trigger socket does not expose /ping yet.
            }
            return { checkedAt: new Date().toISOString(), targets: [] };
        },
        async resetInfo() {
            try {
                const { statusCode, data } = await requestSocket(socketPath, 'GET', '/reset-info', 3000);
                if (statusCode === 200 && data) return data;
            } catch {
                // Fallback if older trigger socket does not expose /reset-info yet.
            }
            return { enabled: true, resetCapable: false, needsMisCreds: false, runnerKind: 'centos', canCancel: true };
        },
        async cancel() {
            const { statusCode, data } = await requestSocket(socketPath, 'POST', '/cancel', 6000);
            if (statusCode !== 200) {
                const err = new Error(data?.error || `Cancel HTTP ${statusCode}`);
                err.status = statusCode;
                throw err;
            }
            return data;
        },
        async start(stage = 'all', options = {}) {
            const params = new URLSearchParams();
            if (stage && stage !== 'all') params.set('stage', stage);
            if (options?.reset) {
                params.set('reset', '1');
                if (options.force) params.set('force', '1');
            }
            if (Array.isArray(options?.tables) && options.tables.length > 0) {
                params.set('tables', options.tables.join(','));
            }
            if (Array.isArray(options?.parts) && options.parts.length > 0) {
                params.set('parts', options.parts.join(','));
            }
            if (Array.isArray(options?.stages) && options.stages.length > 0) {
                params.set('stages', options.stages.join(','));
            }
            if (options?.eisCore) params.set('eis_core', '1');
            const qs = params.toString();
            const query = qs ? `?${qs}` : '';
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
