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

class WhatsAppService {
    constructor({ authDir, logger = console } = {}) {
        if (!authDir) throw new Error('authDir wajib diisi untuk WhatsAppService');
        this.authDir = authDir;
        this.logger = logger;
        this.sock = null;
        this.status = 'idle';
        this.qrDataUrl = null;
        this.me = null;
        this.lastError = null;
        this.connectedAt = null;
        this.updatedAt = null;
        this.reconnectTimer = null;
        this.reconnectAttempts = 0;
        this.manualClose = false;
        this.connectingPromise = null;
        this.incomingMessageHandler = null;
    }

    setIncomingMessageHandler(handler) {
        this.incomingMessageHandler = typeof handler === 'function' ? handler : null;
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
            me: this.me,
            lastError: this.lastError,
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
                this._touch('connecting', { lastError: null, qrDataUrl: null });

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
                        Promise.resolve(
                            this.incomingMessageHandler({
                                remoteJid,
                                senderJid,
                                senderAltJid,
                                text,
                                messageKey: msg.key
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
                            this._touch('qr', { qrDataUrl, lastError: null });
                        } catch (err) {
                            this._touch('error', { lastError: `Gagal membuat QR: ${err.message}` });
                        }
                    }

                    if (connection === 'open') {
                        this.reconnectAttempts = 0;
                        const user = sock.user || state?.creds?.me || {};
                        const jid = user.id || null;
                        this._touch('connected', {
                            qrDataUrl: null,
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
                    } else if (connection === 'close') {
                        this.sock = null;
                        const statusCode =
                            lastDisconnect?.error?.output?.statusCode ??
                            lastDisconnect?.error?.statusCode ??
                            null;
                        const reasonMsg = lastDisconnect?.error?.message || null;
                        const loggedOut = statusCode === DisconnectReason.loggedOut;

                        if (this.manualClose || loggedOut) {
                            this._touch('disconnected', {
                                qrDataUrl: null,
                                me: loggedOut ? null : this.me,
                                lastError: loggedOut ? 'Sesi WhatsApp logout. Silakan scan QR ulang.' : null
                            });
                            return;
                        }

                        const delayMs = Math.min(30000, 3000 * Math.pow(2, this.reconnectAttempts));
                        this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 5);
                        this._touch('disconnected', {
                            qrDataUrl: null,
                            lastError: reasonMsg ? `Koneksi terputus (${reasonMsg}); menyambung ulang...` : 'Koneksi terputus; menyambung ulang...'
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
        this._touch('idle', { qrDataUrl: null, me: null, connectedAt: null, lastError: null });
        return this.getStatus();
    }

    async listGroups() {
        if (!this.isConnected()) {
            throw new Error('WhatsApp belum terhubung. Silakan scan QR terlebih dahulu.');
        }
        const groups = await this.sock.groupFetchAllParticipating();
        return Object.values(groups || {})
            .map(group => ({
                jid: group.id,
                name: group.subject || group.id,
                participantCount: Array.isArray(group.participants) ? group.participants.length : 0
            }))
            .filter(group => typeof group.jid === 'string' && group.jid.endsWith('@g.us'))
            .sort((a, b) => a.name.localeCompare(b.name, 'id'));
    }

    async sendGroupMessage(groupJid, text, mentions = []) {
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
        const result = await this.sock.sendMessage(groupJid, payload);
        return { messageId: result?.key?.id || null };
    }
}

module.exports = WhatsAppService;
