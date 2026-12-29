const express = require('express');

function createSiCepuRouter(sicepuService, whatsappService, runFullSync = null) {
    const router = express.Router();

    function requireAdminPin(req, res, next) {
        const status = sicepuService.getAdminPinStatus();
        if (!status.configured) return next();
        const pin = req.get('x-sicepu-pin') || '';
        if (!pin || !sicepuService.verifyAdminPin(pin)) {
            return res.status(401).json({
                error: 'PIN Admin diperlukan atau salah untuk mengubah pengaturan Bot WA.',
                pinRequired: true
            });
        }
        return next();
    }

    router.get('/overview', (req, res) => {
        try {
            const targetDate = typeof req.query.date === 'string' ? req.query.date : null;
            res.json(sicepuService.getOverview(targetDate));
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/badge-summary', (req, res) => {
        try {
            res.json(sicepuService.getBadgeSummary());
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/holidays', (req, res) => {
        try {
            res.json(sicepuService.listHolidays());
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/planner', (req, res) => {
        try {
            const month = typeof req.query.month === 'string' ? req.query.month : null;
            const date = typeof req.query.date === 'string' ? req.query.date : null;
            res.json(sicepuService.getBotSchedulePlan({ month, date }));
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/planner-preview', async (req, res) => {
        try {
            const result = await sicepuService.previewPlannerSlot({
                targetDate: req.body?.targetDate || null,
                slotId: req.body?.slotId || null,
                slotTime: req.body?.slotTime || null,
                scope: req.body?.scope || null,
                mode: req.body?.mode || 'slot'
            });
            res.json(result);
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    router.post('/check', async (req, res) => {
        try {
            const dates = Array.isArray(req.body?.dates) ? req.body.dates : null;
            const includeFullSync = req.body?.includeFullSync === true;
            const checkResult = await sicepuService.runCheck({ dates, trigger: 'manual' });
            let fullSyncResult = null;
            if (includeFullSync && typeof runFullSync === 'function') {
                fullSyncResult = await runFullSync();
            }
            res.json({
                ...checkResult,
                fullSyncResult,
                overview: sicepuService.getOverview(dates?.[0] || null)
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/config', (req, res) => {
        try {
            res.json(sicepuService.getConfig());
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.put('/config', requireAdminPin, (req, res) => {
        try {
            const updated = sicepuService.updateConfig(req.body || {});
            res.json(updated);
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    router.get('/contacts', (req, res) => {
        try {
            res.json({ contacts: sicepuService.listContacts() });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/contacts', requireAdminPin, (req, res) => {
        try {
            const contact = sicepuService.upsertContact(req.body || {});
            res.status(201).json({ contact });
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    router.put('/contacts-batch', requireAdminPin, (req, res) => {
        try {
            const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
            const result = sicepuService.batchUpdateContacts(updates);
            res.json(result);
        } catch (error) {
            const status = /tidak ditemukan/i.test(error.message) ? 404 : 400;
            res.status(status).json({ error: error.message });
        }
    });

    router.put('/contacts/:id', requireAdminPin, (req, res) => {
        try {
            const contact = sicepuService.updateContact(req.params.id, req.body || {});
            res.json({ contact });
        } catch (error) {
            const status = /tidak ditemukan/i.test(error.message) ? 404 : 400;
            res.status(status).json({ error: error.message });
        }
    });

    router.delete('/contacts/:id', requireAdminPin, (req, res) => {
        try {
            const result = sicepuService.deleteContact(req.params.id);
            if (!result.deleted) return res.status(404).json({ error: 'Kontak tidak ditemukan.' });
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/contacts/sync-sipp', requireAdminPin, async (req, res) => {
        try {
            const result = await sicepuService.syncStaffFromSipp();
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/wa/status', (req, res) => {
        try {
            res.json(whatsappService.getStatus());
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/wa/ping', requireAdminPin, async (req, res) => {
        try {
            const result = await whatsappService.ping();
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/wa/connect', requireAdminPin, async (req, res) => {
        try {
            const status = await whatsappService.connect();
            res.json(status);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/wa/reconnect', requireAdminPin, async (req, res) => {
        try {
            const status = typeof whatsappService.softReconnect === 'function'
                ? await whatsappService.softReconnect()
                : await whatsappService.connect();
            res.json(status);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/wa/pairing-code', requireAdminPin, async (req, res) => {
        try {
            const result = await whatsappService.requestPairingCode(req.body?.phone || '');
            res.json(result);
        } catch (error) {
            const status = /tidak valid|sudah terhubung/i.test(error.message) ? 400 : 500;
            res.status(status).json({ error: error.message });
        }
    });

    router.post('/wa/logout', requireAdminPin, async (req, res) => {
        try {
            const status = await whatsappService.logout();
            res.json(status);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/wa/reset-session', requireAdminPin, async (req, res) => {
        try {
            const status = await whatsappService.resetSessionAndReconnect();
            res.json(status);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/wa/groups', requireAdminPin, async (req, res) => {
        try {
            const groups = await whatsappService.listGroups();
            res.json({ groups });
        } catch (error) {
            const status = /belum terhubung/i.test(error.message) ? 409 : 500;
            res.status(status).json({ error: error.message });
        }
    });

    router.get('/wa/group-members', requireAdminPin, async (req, res) => {
        try {
            const groupJid = req.query.groupJid || null;
            const result = await sicepuService.matchGroupParticipants(groupJid);
            res.json(result);
        } catch (error) {
            const status = /belum terhubung/i.test(error.message) ? 409 : /belum dipilih/i.test(error.message) ? 400 : 500;
            res.status(status).json({ error: error.message });
        }
    });

    router.post('/preview', async (req, res) => {
        try {
            const preview = await sicepuService.previewAlertWithMedia({
                targetDate: req.body?.targetDate || null,
                slotId: req.body?.slotId || null,
                scope: req.body?.scope || null,
                format: req.body?.format || null
            });
            res.json(preview);
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    router.post('/case-image', async (req, res) => {
        try {
            const caseNumber = String(req.body?.caseNumber || req.body?.nomor_perkara || '').trim();
            if (!caseNumber) {
                return res.status(400).json({ error: 'Nomor perkara wajib diisi.' });
            }
            const result = await sicepuService.previewSingleCaseImage(caseNumber);
            if (!result.found) {
                return res.status(404).json({ error: `Perkara "${caseNumber}" tidak ditemukan pada data Si Cepu.` });
            }
            return res.json(result);
        } catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });

    router.post('/send', requireAdminPin, async (req, res) => {
        try {
            const result = await sicepuService.sendAlert({
                targetDate: req.body?.targetDate || null,
                slotId: req.body?.slotId || 'manual',
                slotLabel: req.body?.slotLabel || 'Pengingat Manual',
                scope: req.body?.scope || null,
                format: req.body?.format || null,
                triggerType: 'manual',
                testOnly: req.body?.testOnly === true
            });
            res.json(result);
        } catch (error) {
            const status = /belum dipilih|belum terhubung/i.test(error.message) ? 400 : 500;
            res.status(status).json({ error: error.message });
        }
    });

    router.post('/send-admin-test', requireAdminPin, async (req, res) => {
        try {
            const result = await sicepuService.sendAdminTestScreenshot({
                targetDate: req.body?.targetDate || null,
                slotId: req.body?.slotId || null,
                scope: req.body?.scope || null,
                format: req.body?.format || null,
                adminPhone: req.body?.adminPhone || null
            });
            res.json(result);
        } catch (error) {
            const status = /belum diisi|belum terhubung/i.test(error.message) ? 400 : 500;
            res.status(status).json({ error: error.message });
        }
    });

    router.post('/notify-eis-case', requireAdminPin, async (req, res) => {
        try {
            const result = await sicepuService.sendEisCaseReminder(req.body || {});
            res.json(result);
        } catch (error) {
            const status = /wajib|belum dipilih|belum terhubung|kontak/i.test(error.message) ? 400 : 500;
            res.status(status).json({ error: error.message });
        }
    });

    router.get('/snoozes', (req, res) => {
        try {
            const date = req.query.date || null;
            res.json({ snoozes: sicepuService.listSnoozes(date) });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.delete('/snoozes/:id', requireAdminPin, (req, res) => {
        try {
            const result = sicepuService.deleteSnooze(req.params.id);
            res.json(result);
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    router.get('/logs', (req, res) => {
        try {
            const limit = Number(req.query.limit || 50);
            res.json({ logs: sicepuService.listLogs(limit) });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/stats', (req, res) => {
        try {
            res.json(sicepuService.getStats());
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/admin/pin-status', (req, res) => {
        try {
            res.json(sicepuService.getAdminPinStatus());
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/admin/verify-pin', (req, res) => {
        try {
            const valid = sicepuService.verifyAdminPin(req.body?.pin || '');
            res.json({ valid });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/admin/set-pin', (req, res) => {
        try {
            const status = sicepuService.setAdminPin({
                currentPin: req.body?.currentPin || req.get('x-sicepu-pin') || '',
                newPin: req.body?.newPin || ''
            });
            res.json(status);
        } catch (error) {
            const statusCode = /salah/i.test(error.message) ? 401 : 400;
            res.status(statusCode).json({ error: error.message });
        }
    });

    router.post('/admin/clear-pin', (req, res) => {
        try {
            const status = sicepuService.clearAdminPin(
                req.body?.currentPin || req.get('x-sicepu-pin') || ''
            );
            res.json(status);
        } catch (error) {
            const statusCode = /salah/i.test(error.message) ? 401 : 400;
            res.status(statusCode).json({ error: error.message });
        }
    });

    return router;
}

module.exports = createSiCepuRouter;
