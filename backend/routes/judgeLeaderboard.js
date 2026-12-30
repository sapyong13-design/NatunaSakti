const express = require('express');
const {
  getJudgeLeaderboard,
  getPaniteraLeaderboard,
  getJudgeLeaderboardCases,
  getPaniteraLeaderboardCases
} = require('../lib/judgeLeaderboard');

const BAD_REQUEST_ERRORS = new Set([
  'Invalid leaderboard period',
  'Invalid hakim_id',
  'Invalid panitera_id'
]);

module.exports = function createJudgeLeaderboardRouter(db) {
  const router = express.Router();
  router.get('/judges', (req, res, next) => {
    try { res.json(getJudgeLeaderboard(db, req.query)); }
    catch (error) {
      if (BAD_REQUEST_ERRORS.has(error.message)) return res.status(400).json({ error: error.message });
      next(error);
    }
  });
  router.get('/judges/cases', (req, res, next) => {
    try { res.json(getJudgeLeaderboardCases(db, req.query)); }
    catch (error) {
      if (BAD_REQUEST_ERRORS.has(error.message)) return res.status(400).json({ error: error.message });
      next(error);
    }
  });
  router.get('/panitera', (req, res, next) => {
    try { res.json(getPaniteraLeaderboard(db, req.query)); }
    catch (error) {
      if (BAD_REQUEST_ERRORS.has(error.message)) return res.status(400).json({ error: error.message });
      next(error);
    }
  });
  router.get('/panitera/cases', (req, res, next) => {
    try { res.json(getPaniteraLeaderboardCases(db, req.query)); }
    catch (error) {
      if (BAD_REQUEST_ERRORS.has(error.message)) return res.status(400).json({ error: error.message });
      next(error);
    }
  });
  return router;
};
