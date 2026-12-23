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
    constructor({ authDir, logger = console, sendDelayMs = 1200, lidStore = null } = {}) {
        if (!authDir) throw new Error('authDir wajib diisi untuk WhatsAppService');
        this.authDir = authDir;
        this.logger = logger;
        this.sendDelayMs = Math.max(0, Number(sendDelayMs) || 0);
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
        this.reconnectTimer = null;
        this.watchdogTimer = null;
        this.reconnectAttempts = 0;
        this.hadConnectedBefore = false;
        this.manualClose = false;
        this.connectingPromise = null;
        this.incomingMessageHandler = null;
        this.connectionEventHandler = null;
        this._sendQueue = Promise.resolve();
        this._lastSendAt = 0;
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

    _enqueueSend(fn) {
        const task = this._sendQueue.then(async () => {
            if (this.sendDelayMs > 0 && this._lastSendAt > 0) {
                const elapsed = Date.now() - this._lastSendAt;
                if (elapsed < this.sendDelayMs) {
                    await new Promise(resolve => setTimeout(resolve, this.sendDelayMs - elapsed));
                }
            }
            const res = await fn();
            this._lastSendAt = Date.now();
            return res;
        });
        this._sendQueue = task.catch(() => {});
        return task;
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
    }

    _startWatchdog() {
        if (this.watchdogTimer) return;
        this.watchdogTimer = setInterval(() => {
            if (this.manualClose || this.status === 'qr') return;
            if (!this.hasStoredSession() || this.isConnected() || this.connectingPromise) return;
            this.logger.warn('[SiCepu-WA] Watchdog 5 menit mendeteksi WA terputus, mencoba sambung ulang...');
            this.connect().catch(err => {
                this.logger.error('[SiCepu-WA] Watchdog reconnect gagal:', err.message);
            });
        }, 300000);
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
            updatedAt: this.updatedAt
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

                const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
                let version;
                try {
                    const fetched = await fetchLatestBaileysVersion();
                    version = fetched?.version;
                } catch {
                    version = undefined;
                }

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
                    markOnlineOnConnect: false
                });

                this.sock = sock;
                sock.ev.on('creds.update', () => {
                    Promise.resolve(saveCreds()).catch(err => {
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

                        const delayMs = Math.min(60000, 3000 * Math.pow(2, Math.min(this.reconnectAttempts, 5)));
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

    async listGroups() {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung. Silakan scan QR terlebih dahulu.');
        }
        const groups = await this.sock.groupFetchAllParticipating();
        for (const g of Object.values(groups || {})) {
            for (const p of g?.participants || []) {
                this._rememberParticipantMapping(p?.id, p?.phoneNumber || p?.jid);
                this._rememberParticipantMapping(p?.lid, p?.phoneNumber || p?.id);
            }
        }
        return Object.values(groups || {})
            .map(group => ({
                jid: group.id,
                name: group.subject || group.id,
                participantCount: Array.isArray(group.participants) ? group.participants.length : 0
            }))
            .filter(group => typeof group.jid === 'string' && group.jid.endsWith('@g.us'))
            .sort((a, b) => a.name.localeCompare(b.name, 'id'));
    }

    async getGroupParticipants(groupJid) {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung. Silakan scan QR terlebih dahulu.');
        }
        if (typeof groupJid !== 'string' || !groupJid.endsWith('@g.us')) {
            throw new Error('ID grup WhatsApp tidak valid (harus berakhiran @g.us).');
        }
        const metadata = await this.sock.groupMetadata(groupJid);
        const participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
        return participants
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
        });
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
        });
    }

    async sendDirectMessage(phoneOrJid, text) {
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
        });
    }

    async sendDirectImage(phoneOrJid, imageBuffer, caption = '') {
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
        });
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
        try {
            const wsOpen = !this.sock?.ws || this.sock.ws.isOpen !== false;
            if (wsOpen && typeof this.sock?.sendPresenceUpdate === 'function') {
                await Promise.race([
                    this.sock.sendPresenceUpdate('available'),
                    new Promise((_, reject) =>
                        setTimeout(() => reject(new Error('Batas waktu ping WA habis (6d)')), 6000)
                    )
                ]);
            }
            return {
                ok: wsOpen,
                connected: true,
                latencyMs: Math.max(1, Date.now() - t0),
                checkedAt,
                me: this.me
            };
        } catch (err) {
            return {
                ok: false,
                connected: this.isConnected(),
                latencyMs: Date.now() - t0,
                checkedAt,
                reason: err.message
            };
        }
    }
}

module.exports = WhatsAppService;
