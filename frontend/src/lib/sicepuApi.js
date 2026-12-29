import { API_BASE } from './api.js'

const PIN_STORAGE_KEY = 'sicepu_admin_pin'
const PIN_REMEMBER_KEY = 'sicepu_admin_pin_8h'

export function getStoredAdminPin() {
    try {
        const sessionPin = sessionStorage.getItem(PIN_STORAGE_KEY) || ''
        if (sessionPin) return sessionPin
    } catch {
        // Ignore sessionStorage errors
    }
    try {
        const raw = localStorage.getItem(PIN_REMEMBER_KEY)
        if (!raw) return ''
        const parsed = JSON.parse(raw)
        if (parsed?.pin && Number(parsed.expiresAt) > Date.now()) {
            return String(parsed.pin)
        }
        localStorage.removeItem(PIN_REMEMBER_KEY)
    } catch {
        // Ignore storage errors
    }
    return ''
}

export function setStoredAdminPin(pin, { remember8h = false } = {}) {
    try {
        if (pin) sessionStorage.setItem(PIN_STORAGE_KEY, pin)
        else sessionStorage.removeItem(PIN_STORAGE_KEY)
    } catch {
        // Ignore storage errors in restricted environments.
    }
    try {
        if (pin && remember8h) {
            localStorage.setItem(
                PIN_REMEMBER_KEY,
                JSON.stringify({ pin, expiresAt: Date.now() + 8 * 3600000 })
            )
        } else if (!pin || !remember8h) {
            localStorage.removeItem(PIN_REMEMBER_KEY)
        }
    } catch {
        // Ignore storage errors
    }
}

async function request(path, { method = 'GET', body = null, timeoutMs = 45000, signal = null } = {}) {
    const headers = {}
    if (body) headers['Content-Type'] = 'application/json'
    const pin = getStoredAdminPin()
    if (pin) headers['X-SiCepu-Pin'] = pin

    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const composedSignal = signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutSignal])
        : (signal || timeoutSignal)

    const options = {
        method,
        cache: 'no-store',
        headers,
        signal: composedSignal
    }
    if (body) options.body = JSON.stringify(body)

    const response = await fetch(`${API_BASE}/sicepu${path}`, options)
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
        const err = new Error(data?.error || `Permintaan Si Cepu gagal (HTTP ${response.status}).`)
        err.status = response.status
        err.pinRequired = Boolean(data?.pinRequired)
        throw err
    }
    return data
}

export function getSiCepuOverview(date = null, { signal = null } = {}) {
    const query = date ? `?${new URLSearchParams({ date })}` : ''
    return request(`/overview${query}`, { signal })
}

export function runSiCepuCheck({ dates = null, includeFullSync = false } = {}) {
    return request('/check', {
        method: 'POST',
        body: { dates, includeFullSync },
        timeoutMs: 90000
    })
}

export function updateSiCepuConfig(patch) {
    return request('/config', { method: 'PUT', body: patch })
}

export function getSiCepuContacts() {
    return request('/contacts')
}

export function createSiCepuContact(payload) {
    return request('/contacts', { method: 'POST', body: payload })
}

export function updateSiCepuContact(id, payload) {
    return request(`/contacts/${id}`, { method: 'PUT', body: payload })
}

export function batchUpdateSiCepuContacts(updates) {
    return request('/contacts-batch', { method: 'PUT', body: { updates } })
}

export function deleteSiCepuContact(id) {
    return request(`/contacts/${id}`, { method: 'DELETE' })
}

export function syncSiCepuStaff() {
    return request('/contacts/sync-sipp', { method: 'POST', timeoutMs: 60000 })
}

export function getWaStatus() {
    return request('/wa/status')
}

export function connectWa() {
    return request('/wa/connect', { method: 'POST', timeoutMs: 30000 })
}

export function reconnectWa() {
    return request('/wa/reconnect', { method: 'POST', timeoutMs: 30000 })
}

export function logoutWa() {
    return request('/wa/logout', { method: 'POST' })
}

export function resetWaSession() {
    return request('/wa/reset-session', { method: 'POST', timeoutMs: 30000 })
}

export function getWaGroups() {
    return request('/wa/groups', { timeoutMs: 30000 })
}

export function previewSiCepuAlert(payload = {}, { signal = null } = {}) {
    return request('/preview', { method: 'POST', body: payload, signal })
}

export function previewSiCepuCaseImage(caseNumber, { signal = null } = {}) {
    return request('/case-image', { method: 'POST', body: { caseNumber }, timeoutMs: 30000, signal })
}

export function sendSiCepuAlert(payload = {}) {
    return request('/send', { method: 'POST', body: payload, timeoutMs: 60000 })
}

export function getSiCepuLogs(limit = 50) {
    return request(`/logs?limit=${limit}`)
}

export function getSiCepuStats() {
    return request('/stats')
}

export function getAdminPinStatus() {
    return request('/admin/pin-status')
}

export function verifyAdminPin(pin) {
    return request('/admin/verify-pin', { method: 'POST', body: { pin } })
}

export function setAdminPin({ currentPin = '', newPin = '' }) {
    return request('/admin/set-pin', { method: 'POST', body: { currentPin, newPin } })
}

export function clearAdminPin(currentPin = '') {
    return request('/admin/clear-pin', { method: 'POST', body: { currentPin } })
}

export function sendAdminTestAlert(payload = {}) {
    return request('/send-admin-test', { method: 'POST', body: payload, timeoutMs: 60000 })
}

export function getWaGroupMembers(groupJid = '') {
    const query = groupJid ? `?groupJid=${encodeURIComponent(groupJid)}` : ''
    return request(`/wa/group-members${query}`, { timeoutMs: 25000 })
}

export function getSiCepuSnoozes(date = null) {
    const query = date ? `?date=${encodeURIComponent(date)}` : ''
    return request(`/snoozes${query}`)
}

export function deleteSiCepuSnooze(id) {
    return request(`/snoozes/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function getSiCepuBadgeSummary() {
    return request('/badge-summary', { timeoutMs: 15000 })
}

export function getSiCepuHolidays() {
    return request('/holidays', { timeoutMs: 15000 })
}

export function getSiCepuBotPlanner({ month = null, date = null } = {}) {
    const params = new URLSearchParams()
    if (month) params.set('month', month)
    if (date) params.set('date', date)
    const qs = params.toString()
    return request(`/planner${qs ? `?${qs}` : ''}`, { timeoutMs: 15000 })
}

export function previewSiCepuPlannerSlot(payload = {}, { signal = null } = {}) {
    return request('/planner-preview', { method: 'POST', body: payload, timeoutMs: 45000, signal })
}

export function pingWaConnection() {
    return request('/wa/ping', { method: 'POST', timeoutMs: 12000 })
}

export function requestWaPairingCode(phone) {
    return request('/wa/pairing-code', { method: 'POST', body: { phone }, timeoutMs: 25000 })
}
