const express = require('express');

function createAnggaranRouter(anggaranService) {
    const router = express.Router();

    router.get('/overview', (req, res) => {
        try {
            const tahun = req.query.tahun ? Number(req.query.tahun) : null;
            const bulan = req.query.bulan ? Number(req.query.bulan) : null;
            const annual = req.query.annual === '1' || req.query.annual === 'true';
            res.json(anggaranService.getOverview({ tahun, bulan, annual }));
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.get('/detail', (req, res) => {
        try {
            const tahun = req.query.tahun ? Number(req.query.tahun) : null;
            const bulan = req.query.bulan ? Number(req.query.bulan) : null;
            const annual = req.query.annual === '1' || req.query.annual === 'true';
            const dipa = typeof req.query.dipa === 'string' ? req.query.dipa : 'all';
            res.json(anggaranService.getDetail({ tahun, bulan, annual, dipa }));
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    router.post('/sync', async (req, res) => {
        try {
            const force = req.body?.force !== false;
            const allYears = req.body?.allYears === true;
            const sync = await anggaranService.syncFromDrive({ force, allYears });
            const overview = anggaranService.getOverview({
                tahun: req.body?.tahun ? Number(req.body.tahun) : null,
                bulan: req.body?.bulan ? Number(req.body.bulan) : null,
                annual: req.body?.annual === true
            });
            res.json({ sync, overview });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    return router;
}

module.exports = createAnggaranRouter;
