import { API_BASE } from './api.js'

async function request(path, { method = 'GET', body = null, timeoutMs = 45000, signal = null } = {}) {
    const headers = {}
    if (body) headers['Content-Type'] = 'application/json'

    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const composedSignal = signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutSignal])
        : (signal || timeoutSignal)

    const response = await fetch(`${API_BASE}/anggaran${path}`, {
        method,
        cache: 'no-store',
        headers,
        signal: composedSignal,
        ...(body ? { body: JSON.stringify(body) } : {})
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
        throw new Error(data?.error || `Permintaan Realisasi Anggaran gagal (HTTP ${response.status}).`)
    }
    return data
}

function buildQuery({ tahun = null, bulan = null, annual = false, dipa = null } = {}) {
    const params = new URLSearchParams()
    if (tahun) params.set('tahun', String(tahun))
    if (annual) params.set('annual', '1')
    else if (bulan) params.set('bulan', String(bulan))
    if (dipa) params.set('dipa', String(dipa))
    const qs = params.toString()
    return qs ? `?${qs}` : ''
}

export function getAnggaranOverview({ tahun = null, bulan = null, annual = false, signal = null } = {}) {
    return request(`/overview${buildQuery({ tahun, bulan, annual })}`, { signal })
}

export function getAnggaranDetail({ tahun = null, bulan = null, annual = false, dipa = 'all', signal = null } = {}) {
    return request(`/detail${buildQuery({ tahun, bulan, annual, dipa })}`, { signal })
}

export function syncAnggaranNow({ force = true, allYears = false, tahun = null, bulan = null, annual = false } = {}) {
    return request('/sync', {
        method: 'POST',
        body: { force, allYears, tahun, bulan, annual },
        timeoutMs: 90000
    })
}
