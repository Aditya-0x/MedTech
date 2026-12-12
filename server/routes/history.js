const express = require('express');
const router = express.Router();
const { prisma } = require('../prisma/client');
const { ensureDbConnected } = require('../config/db');
const { authenticateToken } = require('./auth');

/**
 * GET /api/history
 * Returns the logged-in user's verification history
 */
router.get('/history', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const history = await prisma.history.findMany({
      where: { userId },
      orderBy: { savedAt: 'desc' },
      take: 50
    });

    const formattedHistory = history.map(item => ({
      id: item.id,
      claim: item.claim,
      verdict: item.verdict,
      confidence: item.confidence,
      synthesis: item.synthesis,
      sources: item.sources,
      savedAt: item.savedAt
    }));

    res.json({ success: true, history: formattedHistory });
  } catch (err) {
    console.error('❌ Error fetching history:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error fetching history',
      code: 'HISTORY_FETCH_FAILED'
    });
  }
});

/**
 * POST /api/history
 * Saves a verification report into the user's history and awards points!
 */
router.post('/history', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { report } = req.body || {};

    if (!report || typeof report !== 'object' || Array.isArray(report)) {
      return res.status(400).json({
        success: false,
        error: 'No valid report payload provided',
        code: 'MISSING_REPORT'
      });
    }

    const claimText = typeof report.claim === 'string' ? report.claim.trim() : '';
    const hasValidVerdict =
      report.verdict !== undefined &&
      report.verdict !== null &&
      (typeof report.verdict === 'object' || typeof report.verdict === 'string');

    if (!claimText || !hasValidVerdict) {
      return res.status(400).json({
        success: false,
        error: 'Report must include a valid claim and verdict',
        code: 'INVALID_REPORT'
      });
    }

    const sourcesPayload =
      report.sources !== undefined && report.sources !== null && typeof report.sources === 'object'
        ? report.sources
        : {};

    const rawConfidence =
      report.confidence ??
      (typeof report.verdict === 'object' ? report.verdict.confidence : undefined);
    const confidenceStr =
      rawConfidence !== undefined && rawConfidence !== null ? String(rawConfidence) : null;

    const synthesisText =
      typeof report.synthesis === 'string'
        ? report.synthesis
        : typeof report.verdict === 'object' && typeof report.verdict.explanation === 'string'
          ? report.verdict.explanation
          : null;

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const POINTS_REWARD = 15;
    const savedAt = new Date();

    const { savedReport, pointsAwarded, newTotalPoints } = await prisma.$transaction(async (tx) => {
      // Prevent duplicate-claim point farming
      const existingClaim = await tx.history.findFirst({
        where: { userId, claim: claimText },
        select: { id: true }
      });

      const awarded = existingClaim ? 0 : POINTS_REWARD;

      const created = await tx.history.create({
        data: {
          userId,
          claim: claimText,
          verdict: report.verdict,
          confidence: confidenceStr,
          synthesis: synthesisText,
          sources: sourcesPayload,
          savedAt
        }
      });

      // Enforce max 50 items per user by deleting oldest if exceeded
      const count = await tx.history.count({ where: { userId } });
      if (count > 50) {
        const oldest = await tx.history.findMany({
          where: { userId },
          orderBy: { savedAt: 'asc' },
          take: count - 50,
          select: { id: true }
        });
        const oldestIds = oldest.map(doc => doc.id);
        await tx.history.deleteMany({
          where: { id: { in: oldestIds }, userId }
        });
      }

      const updatedUser = awarded > 0
        ? await tx.user.update({
            where: { id: userId },
            data: { points: { increment: awarded } },
            select: { points: true }
          })
        : await tx.user.findUnique({
            where: { id: userId },
            select: { points: true }
          });

      return {
        savedReport: created,
        pointsAwarded: awarded,
        newTotalPoints: updatedUser?.points ?? 0
      };
    });

    res.json({
      success: true,
      report: {
        id: savedReport.id,
        claim: savedReport.claim,
        verdict: savedReport.verdict,
        confidence: savedReport.confidence,
        synthesis: savedReport.synthesis,
        sources: savedReport.sources,
        savedAt: savedReport.savedAt
      },
      pointsAwarded,
      newTotalPoints
    });
  } catch (err) {
    console.error('❌ Error saving history:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error saving history',
      code: 'HISTORY_SAVE_FAILED',
      ...(process.env.NODE_ENV === 'development' && { details: err.message })
    });
  }
});

/**
 * DELETE /api/history/:id
 * Removes a specific verified report from the user's sandbox
 */
router.delete('/history/:id', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const reportId = req.params.id;

    if (!reportId || typeof reportId !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Invalid report ID',
        code: 'INVALID_REPORT_ID'
      });
    }

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const deleted = await prisma.history.deleteMany({
      where: { id: reportId, userId }
    });

    if (deleted.count === 0) {
      return res.status(404).json({
        success: false,
        error: 'Report not found',
        code: 'REPORT_NOT_FOUND'
      });
    }

    res.json({ success: true, message: 'Report successfully deleted from your history' });
  } catch (err) {
    console.error('❌ Error deleting history:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error deleting history',
      code: 'HISTORY_DELETE_FAILED'
    });
  }
});

module.exports = router;
