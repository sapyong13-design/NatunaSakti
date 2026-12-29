const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');

const SILENT_LOGGER = {
    level: 'silent',
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {},
    fatal() {},
    child() {
        return this;
    }
};

function phoneFromJid(jid) {
    if (!jid) return null;
    const base = String(jid).split('@')[0].split(':')[0];
    return /^\d+$/.test(base) ? base : null;
}

function normalizePhoneToJid(phoneOrJid) {
    const raw = String(phoneOrJid || '').trim();
    if (!raw) return null;
    if (raw.includes('@')) return raw;
    let digits = raw.replace(/[^\d]/g, '');
    if (!digits) return null;
    if (digits.startsWith('0')) {
        digits = `62${digits.slice(1)}`;
    } else if (digits.startsWith('8')) {
        digits = `62${digits}`;
    }
    return `${digits}@s.whatsapp.net`;
}

class WhatsAppService {
    constructor({
        authDir,
        logger = console,
        sendDelayMs = 1200,
        fastSendDelayMs = null,
        watchdogIntervalMs = 180000,
        versionCacheTtlMs = 24 * 3600 * 1000,
        maxQueueSize = 50,
        jobTtlMs = 90000,
        textSendTimeoutMs = 15000,
        imageSendTimeoutMs = 25000,
        maxFastReconnectAttempts = 10,
        lidStore = null
    } = {}) {
        if (!authDir) throw new Error('authDir wajib diisi untuk WhatsAppService');
        this.authDir = authDir;
        this.logger = logger;
        this.sendDelayMs = Math.max(0, Number(sendDelayMs) || 0);
        this.fastSendDelayMs = fastSendDelayMs === null
            ? Math.min(this.sendDelayMs, 250)
            : Math.max(0, Number(fastSendDelayMs) || 0);
        this.watchdogIntervalMs = Math.max(1000, Number(watchdogIntervalMs) || 180000);
        this.versionCacheTtlMs = Math.max(1000, Number(versionCacheTtlMs) || 24 * 3600 * 1000);
        this.maxQueueSize = Math.max(5, Number(maxQueueSize) || 50);
        this.jobTtlMs = Math.max(1000, Number(jobTtlMs) || 90000);
        this.textSendTimeoutMs = Math.max(1000, Number(textSendTimeoutMs) || 15000);
        this.imageSendTimeoutMs = Math.max(1000, Number(imageSendTimeoutMs) || 25000);
        this.maxFastReconnectAttempts = Math.max(1, Number(maxFastReconnectAttempts) || 10);
        this.sock = null;
        this.status = 'idle';
        this.qrDataUrl = null;
        this.qrGeneratedAt = null;
        this.pairingCode = null;
        this.pairingCodeAt = null;
        this.me = null;
        this.lastError = null;
        this.disconnectCode = null;
        this.sessionConflict = false;
        this.connectedAt = null;
        this.updatedAt = null;
        this.lastPingLatencyMs = null;
        this.lastPingAt = null;
        this.reconnectTimer = null;
        this.watchdogTimer = null;
        this.reconnectAttempts = 0;
        this.consecutivePingFailures = 0;
        this.hadConnectedBefore = false;
        this.manualClose = false;
        this.connectingPromise = null;
        this.incomingMessageHandler = null;
        this.connectionEventHandler = null;
        this._highPriorityQueue = [];
        this._bulkQueue = [];
        this._drainingQueue = false;
        this._lastSendAt = 0;
        this._participantRefreshTimers = new Map();
        this._groupMetadataCache = new Map();
        this._groupsListCache = null;
        this._groupsInFlight = null;
        this._participantsCache = new Map();
        this._participantsInFlight = new Map();
        this.lidToPhoneMap = new Map();
        this.lidStore = null;
        this._processedMessageIds = new Set();
        if (lidStore) this.setLidStore(lidStore);
    }

    setLidStore(store) {
        this.lidStore = store && typeof store === 'object' ? store : null;
        if (!this.lidStore || typeof this.lidStore.loadAll !== 'function') return;
        try {
            const rows = this.lidStore.loadAll() || [];
            for (const row of rows) {
                const lid = String(row?.lid || '').trim();
                const phone = String(row?.phone || '').replace(/\D/g, '');
                if (lid && /^\d{8,16}$/.test(phone)) {
                    this.lidToPhoneMap.set(lid, phone);
                }
            }
        } catch (err) {
            this.logger.warn('[SiCepu-WA] Gagal memuat cache LID:', err.message);
        }
    }

    _shouldProcessIncomingMessage(msg, nowMs = Date.now()) {
        const msgId = msg?.key?.id ? String(msg.key.id) : '';
        if (msgId && this._processedMessageIds.has(msgId)) return false;

        const rawTs = msg?.messageTimestamp;
        let tsNum = NaN;
        if (typeof rawTs === 'number') {
            tsNum = rawTs;
        } else if (typeof rawTs === 'string' && /^\d+$/.test(rawTs.trim())) {
            tsNum = Number(rawTs.trim());
        } else if (rawTs && typeof rawTs === 'object') {
            if (typeof rawTs.toNumber === 'function') tsNum = Number(rawTs.toNumber());
            else if (Number.isFinite(Number(rawTs.low))) tsNum = Number(rawTs.low);
        }
        if (Number.isFinite(tsNum) && tsNum > 0) {
            const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
            if (nowMs - tsMs > 2 * 60 * 1000) return false;
        }

        if (msgId) {
            this._processedMessageIds.add(msgId);
            while (this._processedMessageIds.size > 500) {
                const oldest = this._processedMessageIds.values().next().value;
                this._processedMessageIds.delete(oldest);
            }
        }
        return true;
    }

    _rememberParticipantMapping(primaryJid, altOrPhoneJid) {
        const cleanDigits = jid => {
            if (!jid) return null;
            const raw = String(jid).split('@')[0].split(':')[0];
            if (!/^\d{8,16}$/.test(raw)) return null;
            if (raw.startsWith('0')) return `62${raw.slice(1)}`;
            if (raw.startsWith('8')) return `62${raw}`;
            return raw;
        };
        const baseOf = jid => (jid ? String(jid).split('@')[0].split(':')[0].trim() : '');
        const isLid = jid => /@lid$/i.test(String(jid || '').trim());

        let lidKey = null;
        let phoneDigits = null;
        if (isLid(primaryJid) && !isLid(altOrPhoneJid)) {
            lidKey = baseOf(primaryJid);
            phoneDigits = cleanDigits(altOrPhoneJid);
        } else if (isLid(altOrPhoneJid) && !isLid(primaryJid)) {
            lidKey = baseOf(altOrPhoneJid);
            phoneDigits = cleanDigits(primaryJid);
        } else if (isLid(primaryJid) && isLid(altOrPhoneJid)) {
            return;
        }
        if (!lidKey || !phoneDigits) return;
        const previous = this.lidToPhoneMap.get(lidKey);
        if (this.lidToPhoneMap.has(lidKey)) {
            this.lidToPhoneMap.delete(lidKey);
        }
        this.lidToPhoneMap.set(lidKey, phoneDigits);
        while (this.lidToPhoneMap.size > 2000) {
            const oldestKey = this.lidToPhoneMap.keys().next().value;
            this.lidToPhoneMap.delete(oldestKey);
        }
        if (previous !== phoneDigits && typeof this.lidStore?.save === 'function') {
            try {
                this.lidStore.save(lidKey, phoneDigits);
            } catch (err) {
                this.logger.warn('[SiCepu-WA] Gagal simpan cache LID:', err.message);
            }
        }
    }

    resolveSenderPhone(senderJid, senderAltJid = null) {
        const altPhone = phoneFromJid(senderAltJid);
        const primaryStr = String(senderJid || '').trim();
        const primaryBase = primaryStr.split('@')[0].split(':')[0].trim();
        if (primaryStr.endsWith('@lid')) {
            if (altPhone) {
                this._rememberParticipantMapping(primaryStr, senderAltJid);
                return altPhone;
            }
            return this.lidToPhoneMap.get(primaryBase) || null;
        }
        return phoneFromJid(primaryStr) || altPhone || (primaryBase ? this.lidToPhoneMap.get(primaryBase) || null : null);
    }

    _purgeExpiredQueueJobs(nowMs = Date.now(), forceRejectAll = false) {
        const filterList = list => {
            const kept = [];
            for (const job of list) {
                if (forceRejectAll || (nowMs - job.enqueuedAt) > job.ttlMs) {
                    job.reject(new Error(forceRejectAll ? 'Antrean dibatalkan karena WhatsApp logout.' : 'Pesan antrean kadaluarsa sebelum sempat terkirim.'));
                } else {
                    kept.push(job);
                }
            }
            return kept;
        };
        this._highPriorityQueue = filterList(this._highPriorityQueue);
        this._bulkQueue = filterList(this._bulkQueue);
    }

    _enqueueSend(fn, { priority = 'normal', timeoutMs = null, ttlMs = null } = {}) {
        const totalQueued = this._highPriorityQueue.length + this._bulkQueue.length;
        if (totalQueued >= this.maxQueueSize) {
            return Promise.reject(new Error(`Antrean kirim WhatsApp penuh (maks ${this.maxQueueSize} pesan).`));
        }
        const isHigh = priority === 'high' || priority === 'fast';
        const effectiveTimeout = timeoutMs != null ? Math.max(500, Number(timeoutMs)) : this.textSendTimeoutMs;
        const effectiveTtl = ttlMs != null ? Math.max(500, Number(ttlMs)) : this.jobTtlMs;
        return new Promise((resolve, reject) => {
            const job = {
                fn,
                isHigh,
                enqueuedAt: Date.now(),
                timeoutMs: effectiveTimeout,
                ttlMs: effectiveTtl,
                resolve,
                reject
            };
            if (isHigh) this._highPriorityQueue.push(job);
            else this._bulkQueue.push(job);
            void this._drainSendQueue();
        });
    }

    async _drainSendQueue() {
        if (this._drainingQueue) return;
        this._drainingQueue = true;
        try {
            while (this._highPriorityQueue.length > 0 || this._bulkQueue.length > 0) {
                const job = this._highPriorityQueue.length > 0
                    ? this._highPriorityQueue.shift()
                    : this._bulkQueue.shift();
                if ((Date.now() - job.enqueuedAt) > job.ttlMs) {
                    job.reject(new Error('Pesan antrean kadaluarsa sebelum sempat terkirim.'));
                    continue;
                }
                const targetDelay = job.isHigh ? this.fastSendDelayMs : this.sendDelayMs;
                if (targetDelay > 0 && this._lastSendAt > 0) {
                    const elapsed = Date.now() - this._lastSendAt;
                    if (elapsed < targetDelay) {
                        await new Promise(resolve => setTimeout(resolve, targetDelay - elapsed));
                    }
                }
                let timer = null;
                try {
                    const res = await Promise.race([
                        Promise.resolve().then(() => job.fn()),
                        new Promise((_, reject) => {
                            timer = setTimeout(() => reject(new Error(`Batas waktu kirim WhatsApp habis (${Math.round(job.timeoutMs / 1000)}d)`)), job.timeoutMs);
                            if (typeof timer.unref === 'function') timer.unref();
                        })
                    ]);
                    this._lastSendAt = Date.now();
                    job.resolve(res);
                } catch (err) {
                    job.reject(err);
                } finally {
                    if (timer) clearTimeout(timer);
                }
            }
        } finally {
            this._drainingQueue = false;
        }
    }

    async _resolveBaileysVersion(fetchLatestBaileysVersion, { timeoutMs = 4000, nowMs = Date.now() } = {}) {
        const cachePath = path.join(this.authDir, 'baileys-version-cache.json');
        let cached = null;
        try {
            if (fs.existsSync(cachePath)) {
                const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
                if (Array.isArray(parsed?.version) && parsed.version.length >= 2) {
                    cached = parsed;
                    if (Number.isFinite(Number(parsed.fetchedAtMs)) && (nowMs - Number(parsed.fetchedAtMs)) < this.versionCacheTtlMs) {
                        return parsed.version;
                    }
                }
            }
        } catch {
            // Ignore malformed cache file.
        }
        if (typeof fetchLatestBaileysVersion !== 'function') return cached?.version;
        let timer = null;
        try {
            const fetched = await Promise.race([
                fetchLatestBaileysVersion(),
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
                    if (typeof timer.unref === 'function') timer.unref();
                })
            ]);
            if (Array.isArray(fetched?.version) && fetched.version.length >= 2) {
                try {
                    fs.mkdirSync(this.authDir, { recursive: true });
                    fs.writeFileSync(cachePath, JSON.stringify({ version: fetched.version, fetchedAtMs: nowMs }), 'utf8');
                } catch {
                    // Non-fatal cache write error.
                }
                return fetched.version;
            }
        } catch {
            // Fall back to cached version or Baileys default.
        } finally {
            if (timer) clearTimeout(timer);
        }
        return cached?.version;
    }

    _scheduleGroupParticipantsRefresh(groupJid, delayMs = 2000) {
        if (!groupJid || !String(groupJid).endsWith('@g.us')) return;
        this._groupMetadataCache.delete(groupJid);
        this._participantsCache.delete(groupJid);
        const existing = this._participantRefreshTimers.get(groupJid);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(async () => {
            this._participantRefreshTimers.delete(groupJid);
            if (!this.isConnected()) return;
            try {
                await this.getGroupParticipants(groupJid, { force: true });
                this._emitConnectionEvent({ type: 'group_participants_updated', groupJid });
            } catch (err) {
                this.logger.warn('[SiCepu-WA] Gagal refresh anggota grup:', err.message);
            }
        }, delayMs);
        if (typeof timer.unref === 'function') timer.unref();
        this._participantRefreshTimers.set(groupJid, timer);
    }

    _isValidCredsFile(filePath) {
        try {
            if (!fs.existsSync(filePath)) return false;
            const raw = fs.readFileSync(filePath, 'utf8');
            if (!raw || raw.trim().length < 20) return false;
            const parsed = JSON.parse(raw);
            return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
        } catch {
            return false;
        }
    }

    _backupCredsSafe() {
        const credsPath = path.join(this.authDir, 'creds.json');
        const bakPath = path.join(this.authDir, 'creds.json.bak');
        const tmpPath = path.join(this.authDir, 'creds.json.bak.tmp');
        try {
            if (!this._isValidCredsFile(credsPath)) return false;
            fs.copyFileSync(credsPath, tmpPath);
            fs.renameSync(tmpPath, bakPath);
            return true;
        } catch (err) {
            try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
            this.logger.warn('[SiCepu-WA] Gagal backup creds.json.bak:', err.message);
            return false;
        }
    }

    _healCredsIfCorrupt() {
        const credsPath = path.join(this.authDir, 'creds.json');
        const bakPath = path.join(this.authDir, 'creds.json.bak');
        if (this._isValidCredsFile(credsPath)) return { healed: false };
        if (!this._isValidCredsFile(bakPath)) return { healed: false };
        try {
            fs.mkdirSync(this.authDir, { recursive: true });
            fs.copyFileSync(bakPath, credsPath);
            this.logger.warn('[SiCepu-WA] creds.json rusak/hilang — dipulihkan otomatis dari creds.json.bak.');
            return { healed: true };
        } catch (err) {
            this.logger.error('[SiCepu-WA] Gagal memulihkan creds.json.bak:', err.message);
            return { healed: false, error: err.message };
        }
    }

    setIncomingMessageHandler(handler) {
        this.incomingMessageHandler = typeof handler === 'function' ? handler : null;
    }

    setConnectionEventHandler(handler) {
        this.connectionEventHandler = typeof handler === 'function' ? handler : null;
    }

    _emitConnectionEvent(event) {
        if (!this.connectionEventHandler) return;
        Promise.resolve(this.connectionEventHandler(event)).catch(err => {
            this.logger.error('[SiCepu-WA] Handler event koneksi error:', err.message);
        });
    }

    _touch(status, extra = {}) {
        this.status = status;
        this.updatedAt = new Date().toISOString();
        Object.assign(this, extra);
    }

    _clearReconnectTimer() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }

    _clearWatchdog() {
        if (this.watchdogTimer) {
            clearInterval(this.watchdogTimer);
            this.watchdogTimer = null;
        }
        for (const timer of this._participantRefreshTimers.values()) {
            clearTimeout(timer);
        }
        this._participantRefreshTimers.clear();
    }

    async _runWatchdogTick() {
        if (this.manualClose || this.status === 'qr') return { skipped: true };
        if (!this.hasStoredSession() || this.connectingPromise) return { skipped: true };
        if (!this.isConnected()) {
            this.logger.warn('[SiCepu-WA] Watchdog mendeteksi WA terputus, mencoba sambung ulang...');
            await this.connect().catch(err => {
                this.logger.error('[SiCepu-WA] Watchdog reconnect gagal:', err.message);
            });
            return { action: 'reconnect_disconnected' };
        }
        // #17 Active heartbeat & zombie socket detector
        const pingRes = await this.ping();
        if (pingRes?.ok) {
            this.consecutivePingFailures = 0;
            return { action: 'ping_ok', latencyMs: pingRes.latencyMs };
        }
        this.consecutivePingFailures += 1;
        this.logger.warn(`[SiCepu-WA] Heartbeat gagal (${this.consecutivePingFailures}/2): ${pingRes?.reason || 'timeout'}`);
        if (this.consecutivePingFailures >= 2) {
            this.consecutivePingFailures = 0;
            this.logger.warn('[SiCepu-WA] Zombie socket terdeteksi; menutup & menyambung ulang...');
            if (this.sock) {
                try {
                    this.sock.ev.removeAllListeners();
                    this.sock.end(undefined);
                } catch {
                    // Ignore stale socket close error.
                }
                this.sock = null;
            }
            this._touch('disconnected', { lastError: 'Zombie socket terdeteksi; menyambung ulang...' });
            await this.connect().catch(err => {
                this.logger.error('[SiCepu-WA] Reconnect pasca zombie socket gagal:', err.message);
            });
            return { action: 'reconnect_zombie' };
        }
        return { action: 'ping_warn', failures: this.consecutivePingFailures };
    }

    _startWatchdog() {
        if (this.watchdogTimer) return;
        this.watchdogTimer = setInterval(() => {
            void this._runWatchdogTick();
        }, this.watchdogIntervalMs);
        if (typeof this.watchdogTimer.unref === 'function') {
            this.watchdogTimer.unref();
        }
    }

    hasStoredSession() {
        return fs.existsSync(path.join(this.authDir, 'creds.json'));
    }

    async autoResumeIfAuthenticated() {
        if (!this.hasStoredSession()) return false;
        try {
            await this.connect();
            return true;
        } catch (error) {
            this.logger.error('[SiCepu-WA] Auto-resume error:', error.message);
            return false;
        }
    }

    isConnected() {
        return this.status === 'connected' && Boolean(this.sock);
    }

    getStatus() {
        return {
            status: this.status,
            connected: this.isConnected(),
            hasSession: this.hasStoredSession(),
            qrDataUrl: this.status === 'qr' ? this.qrDataUrl : null,
            qrGeneratedAt: this.status === 'qr' ? this.qrGeneratedAt : null,
            pairingCode: !this.isConnected() ? this.pairingCode : null,
            pairingCodeAt: !this.isConnected() ? this.pairingCodeAt : null,
            me: this.me,
            lastError: this.lastError,
            disconnectCode: this.disconnectCode,
            sessionConflict: Boolean(this.sessionConflict || this.disconnectCode === 440 || this.disconnectCode === 401),
            connectedAt: this.connectedAt,
            updatedAt: this.updatedAt,
            reconnectAttempts: this.reconnectAttempts,
            lastPingLatencyMs: this.lastPingLatencyMs,
            lastPingAt: this.lastPingAt,
            queueDepth: {
                high: this._highPriorityQueue.length,
                bulk: this._bulkQueue.length,
                total: this._highPriorityQueue.length + this._bulkQueue.length
            }
        };
    }

    async connect() {
        if (this.connectingPromise) return this.connectingPromise;
        if (this.isConnected()) return this.getStatus();

        this.manualClose = false;
        this._clearReconnectTimer();

        this.connectingPromise = (async () => {
            try {
                fs.mkdirSync(this.authDir, { recursive: true });
                this._touch('connecting', { lastError: null, qrDataUrl: null, qrGeneratedAt: null });

                const baileys = await import('@whiskeysockets/baileys');
                const makeWASocket = baileys.makeWASocket || baileys.default;
                const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;

                this._healCredsIfCorrupt();
                const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
                const version = await this._resolveBaileysVersion(fetchLatestBaileysVersion);

                // Close any lingering socket before opening a fresh one.
                if (this.sock) {
                    try {
                        this.sock.ev.removeAllListeners();
                        this.sock.end(undefined);
                    } catch {
                        // Ignore close errors on stale sockets.
                    }
                    this.sock = null;
                }

                const sock = makeWASocket({
                    auth: state,
                    ...(version ? { version } : {}),
                    printQRInTerminal: false,
                    logger: SILENT_LOGGER,
                    browser: ['NatunaSakti Si Cepu', 'Chrome', '1.0.0'],
                    syncFullHistory: false,
                    markOnlineOnConnect: false,
                    shouldIgnoreJid: jid => {
                        const s = String(jid || '');
                        return s === 'status@broadcast' || s.endsWith('@newsletter');
                    },
                    cachedGroupMetadata: async jid => {
                        const entry = this._groupMetadataCache.get(jid);
                        if (entry && (Date.now() - entry.at) < 5 * 60 * 1000) return entry.data;
                        return undefined;
                    }
                });

                this.sock = sock;
                sock.ev.on('creds.update', () => {
                    Promise.resolve(saveCreds())
                        .then(() => this._backupCredsSafe())
                        .catch(err => {
                            this.logger.error('[SiCepu-WA] Gagal simpan creds:', err.message);
                        });
                });

                sock.ev.on('messages.upsert', async ({ messages, type }) => {
                    if (this.sock !== sock || type !== 'notify' || !this.incomingMessageHandler) return;
                    for (const msg of messages || []) {
                        if (!msg?.message || msg.key?.fromMe) continue;
                        if (!this._shouldProcessIncomingMessage(msg)) continue;
                        const text = String(
                            msg.message.conversation ||
                            msg.message.extendedTextMessage?.text ||
                            msg.message.imageMessage?.caption ||
                            ''
                        ).trim();
                        if (!text) continue;
                        const remoteJid = msg.key?.remoteJid || '';
                        const senderJid = msg.key?.participant || remoteJid;
                        const senderAltJid = msg.key?.participantAlt || null;
                        this._rememberParticipantMapping(senderJid, senderAltJid);
                        const contextInfo =
                            msg.message.extendedTextMessage?.contextInfo ||
                            msg.message.imageMessage?.contextInfo ||
                            null;
                        const quotedStanzaId = contextInfo?.stanzaId || null;
                        const quotedParticipant = contextInfo?.participant || null;
                        const mentionedJids = Array.isArray(contextInfo?.mentionedJid) ? contextInfo.mentionedJid : [];
                        const myPhone = phoneFromJid(this.me?.jid) || this.me?.phone || null;
                        const quotedPhone = quotedParticipant
                            ? this.resolveSenderPhone(quotedParticipant, null) || phoneFromJid(quotedParticipant)
                            : null;
                        const isReplyToBot = Boolean(
                            quotedStanzaId &&
                            (quotedParticipant ? Boolean(myPhone && quotedPhone && quotedPhone === myPhone) : true)
                        );
                        Promise.resolve(
                            this.incomingMessageHandler({
                                remoteJid,
                                senderJid,
                                senderAltJid,
                                text,
                                messageKey: msg.key,
                                rawMessage: msg,
                                isReplyToBot,
                                quotedStanzaId,
                                mentionedJids
                            })
                        ).catch(err => {
                            this.logger.error('[SiCepu-WA] Handler pesan masuk error:', err.message);
                        });
                    }
                });

                sock.ev.on('group-participants.update', ev => {
                    if (this.sock !== sock) return;
                    const groupJid = ev?.id || '';
                    if (groupJid) this._scheduleGroupParticipantsRefresh(groupJid, 2000);
                });

                sock.ev.on('connection.update', async update => {
                    if (this.sock !== sock) return;
                    const { connection, lastDisconnect, qr } = update;

                    if (qr) {
                        try {
                            const qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
                            this._touch('qr', {
                                qrDataUrl,
                                qrGeneratedAt: new Date().toISOString(),
                                lastError: null
                            });
                        } catch (err) {
                            this._touch('error', { lastError: `Gagal membuat QR: ${err.message}` });
                        }
                    }

                    if (connection === 'open') {
                        const prevAttempts = this.reconnectAttempts;
                        const isReconnect = this.hadConnectedBefore || prevAttempts > 0;
                        this.hadConnectedBefore = true;
                        this.reconnectAttempts = 0;
                        this.consecutivePingFailures = 0;
                        this.disconnectCode = null;
                        this.sessionConflict = false;
                        this._startWatchdog();
                        const user = sock.user || state?.creds?.me || {};
                        const jid = user.id || null;
                        this._touch('connected', {
                            qrDataUrl: null,
                            qrGeneratedAt: null,
                            pairingCode: null,
                            pairingCodeAt: null,
                            lastError: null,
                            connectedAt: new Date().toISOString(),
                            me: jid
                                ? {
                                      jid,
                                      phone: phoneFromJid(jid),
                                      name: user.name || null
                                  }
                                : null
                        });
                        this._emitConnectionEvent({
                            type: isReconnect ? 'reconnected' : 'connected',
                            attempts: prevAttempts
                        });
                    } else if (connection === 'close') {
                        this.sock = null;
                        const statusCode =
                            lastDisconnect?.error?.output?.statusCode ??
                            lastDisconnect?.error?.statusCode ??
                            null;
                        const reasonMsg = lastDisconnect?.error?.message || null;
                        const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
                        const isConflict = statusCode === 440 || /conflict/i.test(String(reasonMsg || ''));
                        this.disconnectCode = statusCode;
                        this.sessionConflict = isConflict;

                        if (this.manualClose || loggedOut || isConflict) {
                            this._clearWatchdog();
                            const errMsg = loggedOut
                                ? 'Sesi WhatsApp logout (kode 401). Silakan Reset Sesi & scan QR ulang.'
                                : isConflict
                                    ? 'Sesi WA digantikan perangkat lain (kode 440). Klik Reset Sesi & Scan QR Ulang.'
                                    : null;
                            this._touch('disconnected', {
                                qrDataUrl: null,
                                qrGeneratedAt: null,
                                me: loggedOut ? null : this.me,
                                lastError: errMsg
                            });
                            this._emitConnectionEvent({
                                type: loggedOut ? 'logged_out' : isConflict ? 'conflict' : 'manual_disconnect',
                                statusCode,
                                reason: reasonMsg
                            });
                            return;
                        }

                        this._purgeExpiredQueueJobs();
                        if (this.reconnectAttempts >= this.maxFastReconnectAttempts) {
                            this._clearReconnectTimer();
                            this._touch('disconnected', {
                                qrDataUrl: null,
                                qrGeneratedAt: null,
                                lastError: `Gagal menyambung ulang ${this.reconnectAttempts}× berturut; watchdog akan mencoba berkala tiap ${Math.round(this.watchdogIntervalMs / 60000)} menit.`
                            });
                            this._emitConnectionEvent({
                                type: 'disconnected',
                                attempt: this.reconnectAttempts,
                                delayMs: null,
                                reason: reasonMsg
                            });
                            return;
                        }
                        const baseDelay = Math.min(60000, 3000 * Math.pow(2, Math.min(this.reconnectAttempts, 5)));
                        const jitterFactor = 0.75 + Math.random() * 0.5;
                        const delayMs = Math.max(1000, Math.round(baseDelay * jitterFactor));
                        this.reconnectAttempts += 1;
                        this._touch('disconnected', {
                            qrDataUrl: null,
                            qrGeneratedAt: null,
                            lastError: reasonMsg ? `Koneksi terputus (${reasonMsg}); menyambung ulang...` : 'Koneksi terputus; menyambung ulang...'
                        });
                        this._emitConnectionEvent({
                            type: 'disconnected',
                            attempt: this.reconnectAttempts,
                            delayMs,
                            reason: reasonMsg
                        });
                        this._clearReconnectTimer();
                        this.reconnectTimer = setTimeout(() => {
                            this.connect().catch(err => {
                                this.logger.error('[SiCepu-WA] Reconnect gagal:', err.message);
                            });
                        }, delayMs);
                        if (typeof this.reconnectTimer.unref === 'function') {
                            this.reconnectTimer.unref();
                        }
                    }
                });

                return this.getStatus();
            } catch (error) {
                this._touch('error', { lastError: error.message, qrDataUrl: null });
                throw error;
            } finally {
                this.connectingPromise = null;
            }
        })();

        return this.connectingPromise;
    }

    async disconnect() {
        this.manualClose = true;
        this._clearReconnectTimer();
        this._clearWatchdog();
        if (this.sock) {
            try {
                this.sock.ev.removeAllListeners();
                this.sock.end(undefined);
            } catch {
                // Ignore disconnect errors.
            }
            this.sock = null;
        }
        this._touch('disconnected', { qrDataUrl: null });
        return this.getStatus();
    }

    async logout() {
        this.manualClose = true;
        this._clearReconnectTimer();
        this._clearWatchdog();
        if (this.sock) {
            try {
                await this.sock.logout();
            } catch {
                // Fallback to closing socket if logout RPC fails.
            }
            try {
                this.sock.ev.removeAllListeners();
                this.sock.end(undefined);
            } catch {
                // Ignore.
            }
            this.sock = null;
        }
        if (fs.existsSync(this.authDir)) {
            fs.rmSync(this.authDir, { recursive: true, force: true });
        }
        this.reconnectAttempts = 0;
        this.hadConnectedBefore = false;
        this.disconnectCode = null;
        this.sessionConflict = false;
        this.pairingCode = null;
        this.pairingCodeAt = null;
        this._groupsListCache = null;
        this._participantsCache.clear();
        this._groupMetadataCache.clear();
        this._purgeExpiredQueueJobs(Date.now(), true);
        this._touch('idle', { qrDataUrl: null, me: null, connectedAt: null, lastError: null });
        return this.getStatus();
    }

    async requestPairingCode(phone) {
        if (this.isConnected()) {
            throw new Error('WhatsApp sudah terhubung.');
        }
        let digits = String(phone || '').replace(/[^\d]/g, '');
        if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
        else if (digits.startsWith('8')) digits = `62${digits}`;
        if (!/^628\d{7,12}$/.test(digits)) {
            throw new Error('Nomor WhatsApp tidak valid untuk kode pairing (contoh: 081234567890).');
        }
        if (!this.sock) {
            await this.connect();
            const deadline = Date.now() + 2000;
            while (!this.sock && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        }
        if (!this.sock || typeof this.sock.requestPairingCode !== 'function') {
            throw new Error('Socket WhatsApp belum siap atau tidak mendukung kode pairing 8-digit.');
        }
        const rawCode = String(await this.sock.requestPairingCode(digits) || '').trim();
        const clean = rawCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        const formatted = clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : rawCode;
        this.pairingCode = formatted;
        this.pairingCodeAt = new Date().toISOString();
        this.updatedAt = this.pairingCodeAt;
        return {
            code: clean,
            formatted,
            phone: digits,
            generatedAt: this.pairingCodeAt
        };
    }

    async sendTyping(remoteJid, active = true) {
        if (!this.isConnected() || !remoteJid || typeof this.sock?.sendPresenceUpdate !== 'function') {
            return false;
        }
        try {
            await this.sock.sendPresenceUpdate(active ? 'composing' : 'paused', remoteJid);
            return true;
        } catch {
            return false;
        }
    }

    async resetSessionAndReconnect() {
        await this.logout();
        return this.connect();
    }

    async softReconnect() {
        this._clearReconnectTimer();
        this._clearWatchdog();
        this.sessionConflict = false;
        this.disconnectCode = null;
        this.lastError = null;
        this.consecutivePingFailures = 0;
        if (this.sock) {
            try {
                this.sock.ev?.removeAllListeners();
                this.sock.end(new Error('soft_reconnect'));
            } catch {
                // ignore socket teardown errors
            }
            this.sock = null;
        }
        this.status = 'disconnected';
        this.updatedAt = new Date().toISOString();
        return this.connect();
    }

    async deleteGroupMessage(groupJid, messageKeyOrId) {
        if (!this.isConnected() || !groupJid || !messageKeyOrId) {
            return { deleted: false, reason: 'unavailable' };
        }
        let key = null;
        if (typeof messageKeyOrId === 'string') {
            const raw = messageKeyOrId.trim();
            if (!raw) return { deleted: false, reason: 'empty_id' };
            if (raw.startsWith('{')) {
                try {
                    const parsed = JSON.parse(raw);
                    if (parsed?.key?.id) key = parsed.key;
                    else if (parsed?.id) key = { remoteJid: groupJid, fromMe: true, id: parsed.id };
                } catch {
                    key = { remoteJid: groupJid, fromMe: true, id: raw };
                }
            } else {
                key = { remoteJid: groupJid, fromMe: true, id: raw };
            }
        } else if (messageKeyOrId?.key?.id) {
            key = messageKeyOrId.key;
        } else if (messageKeyOrId?.id) {
            key = { remoteJid: groupJid, fromMe: true, id: messageKeyOrId.id };
        }
        if (!key?.id) return { deleted: false, reason: 'invalid_key' };
        try {
            await this.sock.sendMessage(groupJid, { delete: { ...key, remoteJid: key.remoteJid || groupJid, fromMe: true } });
            return { deleted: true, messageId: key.id };
        } catch (err) {
            this.logger.warn('[SiCepu-WA] Gagal menghapus pesan lama:', err.message);
            return { deleted: false, error: err.message };
        }
    }

    async listGroups({ force = false } = {}) {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung. Silakan scan QR terlebih dahulu.');
        }
        const now = Date.now();
        if (!force && this._groupsListCache && (now - this._groupsListCache.at) < 60000) {
            return this._groupsListCache.data;
        }
        if (!force && this._groupsInFlight) {
            return this._groupsInFlight;
        }
        const p = (async () => {
            const groups = await this.sock.groupFetchAllParticipating();
            for (const g of Object.values(groups || {})) {
                if (g?.id) {
                    this._groupMetadataCache.set(g.id, { at: Date.now(), data: g });
                    while (this._groupMetadataCache.size > 200) {
                        this._groupMetadataCache.delete(this._groupMetadataCache.keys().next().value);
                    }
                }
                for (const pItem of g?.participants || []) {
                    this._rememberParticipantMapping(pItem?.id, pItem?.phoneNumber || pItem?.jid);
                    this._rememberParticipantMapping(pItem?.lid, pItem?.phoneNumber || pItem?.id);
                }
            }
            const list = Object.values(groups || {})
                .map(group => ({
                    jid: group.id,
                    name: group.subject || group.id,
                    participantCount: Array.isArray(group.participants) ? group.participants.length : 0
                }))
                .filter(group => typeof group.jid === 'string' && group.jid.endsWith('@g.us'))
                .sort((a, b) => a.name.localeCompare(b.name, 'id'));
            this._groupsListCache = { at: Date.now(), data: list };
            return list;
        })();
        this._groupsInFlight = p;
        try {
            return await p;
        } finally {
            if (this._groupsInFlight === p) this._groupsInFlight = null;
        }
    }

    async getGroupParticipants(groupJid, { force = false } = {}) {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung. Silakan scan QR terlebih dahulu.');
        }
        if (typeof groupJid !== 'string' || !groupJid.endsWith('@g.us')) {
            throw new Error('ID grup WhatsApp tidak valid (harus berakhiran @g.us).');
        }
        const now = Date.now();
        const cached = this._participantsCache.get(groupJid);
        if (!force && cached && (now - cached.at) < 120000) {
            return cached.data;
        }
        if (!force && this._participantsInFlight.has(groupJid)) {
            return this._participantsInFlight.get(groupJid);
        }
        const p = (async () => {
            const metadata = await this.sock.groupMetadata(groupJid);
            this._groupMetadataCache.set(groupJid, { at: Date.now(), data: metadata });
            while (this._groupMetadataCache.size > 200) {
                this._groupMetadataCache.delete(this._groupMetadataCache.keys().next().value);
            }
            const participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
            const mapped = participants
                .map(item => {
                    this._rememberParticipantMapping(item?.id, item?.phoneNumber || item?.jid);
                    this._rememberParticipantMapping(item?.lid, item?.phoneNumber || item?.id);
                    const rawPhoneJid = item?.phoneNumber || item?.id || '';
                    const phone = phoneFromJid(rawPhoneJid) || phoneFromJid(item?.id) || null;
                    return {
                        id: item?.id || null,
                        lid: item?.lid || null,
                        jid: item?.phoneNumber || item?.id || null,
                        phone,
                        admin: item?.admin || null,
                        name: item?.notify || item?.name || null
                    };
                })
                .filter(item => item.id || item.phone);
            this._participantsCache.set(groupJid, { at: Date.now(), data: mapped });
            return mapped;
        })();
        this._participantsInFlight.set(groupJid, p);
        try {
            return await p;
        } finally {
            if (this._participantsInFlight.get(groupJid) === p) {
                this._participantsInFlight.delete(groupJid);
            }
        }
    }

    async sendReaction(remoteJid, messageKey, emoji) {
        if (!this.isConnected() || !remoteJid || !messageKey?.id) return null;
        try {
            const result = await this.sock.sendMessage(remoteJid, {
                react: {
                    text: String(emoji || ''),
                    key: messageKey
                }
            });
            return { messageId: result?.key?.id || null };
        } catch (error) {
            this.logger.warn('[SiCepu-WA] Gagal kirim reaksi:', error.message);
            return null;
        }
    }

    async sendGroupMessage(groupJid, text, mentions = [], options = {}) {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung.');
        }
        if (typeof groupJid !== 'string' || !groupJid.endsWith('@g.us')) {
            throw new Error('ID grup WhatsApp tidak valid (harus berakhiran @g.us).');
        }
        const payload = { text: String(text || '') };
        const cleanMentions = Array.from(new Set((mentions || []).filter(m => typeof m === 'string' && m.includes('@'))));
        if (cleanMentions.length > 0) {
            payload.mentions = cleanMentions;
        }
        const sendOpts = options?.quoted ? { quoted: options.quoted } : undefined;
        return this._enqueueSend(async () => {
            if (!this.isConnected()) throw new Error('WhatsApp terputus saat mengantre kirim.');
            const result = await this.sock.sendMessage(groupJid, payload, sendOpts);
            return { messageId: result?.key?.id || null, rawMessage: result || null };
        }, { priority: options?.priority || 'normal', timeoutMs: this.textSendTimeoutMs });
    }

    async sendGroupImage(groupJid, imageBuffer, caption = '', mentions = [], options = {}) {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung.');
        }
        if (typeof groupJid !== 'string' || !groupJid.endsWith('@g.us')) {
            throw new Error('ID grup WhatsApp tidak valid (harus berakhiran @g.us).');
        }
        if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
            throw new Error('Gambar pratinjau tidak valid.');
        }
        const payload = {
            image: imageBuffer,
            mimetype: 'image/png',
            caption: String(caption || '')
        };
        const cleanMentions = Array.from(new Set((mentions || []).filter(m => typeof m === 'string' && m.includes('@'))));
        if (cleanMentions.length > 0) {
            payload.mentions = cleanMentions;
        }
        const sendOpts = options?.quoted ? { quoted: options.quoted } : undefined;
        return this._enqueueSend(async () => {
            if (!this.isConnected()) throw new Error('WhatsApp terputus saat mengantre kirim.');
            const result = await this.sock.sendMessage(groupJid, payload, sendOpts);
            return { messageId: result?.key?.id || null, rawMessage: result || null };
        }, { priority: options?.priority || 'normal', timeoutMs: this.imageSendTimeoutMs });
    }

    async sendDirectMessage(phoneOrJid, text, options = {}) {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung.');
        }
        const jid = normalizePhoneToJid(phoneOrJid);
        if (!jid) {
            throw new Error('Nomor tujuan DM WhatsApp tidak valid.');
        }
        return this._enqueueSend(async () => {
            if (!this.isConnected()) throw new Error('WhatsApp terputus saat mengantre kirim.');
            const result = await this.sock.sendMessage(jid, { text: String(text || '') });
            return { messageId: result?.key?.id || null, jid };
        }, { priority: options?.priority || 'normal' });
    }

    async sendDirectImage(phoneOrJid, imageBuffer, caption = '', options = {}) {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung.');
        }
        const jid = normalizePhoneToJid(phoneOrJid);
        if (!jid) {
            throw new Error('Nomor tujuan DM WhatsApp tidak valid.');
        }
        if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
            throw new Error('Gambar pratinjau tidak valid.');
        }
        return this._enqueueSend(async () => {
            if (!this.isConnected()) throw new Error('WhatsApp terputus saat mengantre kirim.');
            const result = await this.sock.sendMessage(jid, {
                image: imageBuffer,
                mimetype: 'image/png',
                caption: String(caption || '')
            });
            return { messageId: result?.key?.id || null, jid };
        }, { priority: options?.priority || 'normal', timeoutMs: this.imageSendTimeoutMs });
    }

    async ping() {
        const checkedAt = new Date().toISOString();
        if (!this.isConnected()) {
            return {
                ok: false,
                connected: false,
                latencyMs: null,
                checkedAt,
                reason: 'WhatsApp belum terhubung'
            };
        }
        const t0 = Date.now();
        let timer = null;
        try {
            const wsOpen = !this.sock?.ws || this.sock.ws.isOpen !== false;
            if (wsOpen && typeof this.sock?.sendPresenceUpdate === 'function') {
                await Promise.race([
                    this.sock.sendPresenceUpdate('available'),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error('Batas waktu ping WA habis (6d)')), 6000);
                        if (typeof timer.unref === 'function') timer.unref();
                    })
                ]);
            }
            const latencyMs = Math.max(1, Date.now() - t0);
            this.lastPingLatencyMs = latencyMs;
            this.lastPingAt = checkedAt;
            return {
                ok: wsOpen,
                connected: true,
                latencyMs,
                checkedAt,
                me: this.me
            };
        } catch (err) {
            this.lastPingAt = checkedAt;
            return {
                ok: false,
                connected: this.isConnected(),
                latencyMs: Date.now() - t0,
                checkedAt,
                reason: err.message
            };
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
}

module.exports = WhatsAppService;
