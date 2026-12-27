const express = require('express');
const router = express.Router();
const { prisma } = require('../prisma/client');
const { ensureDbConnected } = require('../config/db');
const { authenticateToken } = require('./auth');
const { TtlCache } = require('../utils/ttlCache');
const { writeAuditLog } = require('../utils/auditLog');

const idempotencyCache = new TtlCache({ maxEntries: 500, defaultTtlMs: 10 * 60 * 1000 });

/**
 * GET /api/history?page=1&limit=20
 * Returns paginated verification history for the logged-in user
 */
router.get('/history', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const rawLimit = Number.parseInt(req.query.limit, 10);
    const rawPage = Number.parseInt(req.query.page, 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20;
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const skip = (page - 1) * limit;

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const [history, total] = await Promise.all([
      prisma.history.findMany({
        where: { userId },
        orderBy: { savedAt: 'desc' },
        skip,
        take: limit
      }),
      typeof prisma.history.count === 'function'
        ? prisma.history.count({ where: { userId } })
        : Promise.resolve(0)
    ]);

    const resolvedTotal = total || history.length;
    const totalPages = Math.max(1, Math.ceil(resolvedTotal / limit));

    const formattedHistory = history.map(item => ({
      id: item.id,
      claim: item.claim,
      verdict: item.verdict,
      confidence: item.confidence,
      synthesis: item.synthesis,
      sources: item.sources,
      savedAt: item.savedAt
    }));

    res.json({
      success: true,
      history: formattedHistory,
      pagination: {
        page,
        limit,
        total: resolvedTotal,
        totalPages,
        hasMore: page < totalPages
      }
    });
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
 * GET /api/history/:id
 * Returns a single saved verification report owned by the logged-in user
 */
router.get('/history/:id', authenticateToken, async (req, res) => {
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

    const item = await prisma.history.findFirst({
      where: { id: reportId, userId }
    });

    if (!item) {
      return res.status(404).json({
        success: false,
        error: 'Report not found',
        code: 'REPORT_NOT_FOUND'
      });
    }

    res.json({
      success: true,
      report: {
        id: item.id,
        claim: item.claim,
        verdict: item.verdict,
        confidence: item.confidence,
        synthesis: item.synthesis,
        sources: item.sources,
        savedAt: item.savedAt
      }
    });
  } catch (err) {
    console.error('❌ Error fetching history item:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error fetching history report',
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
    const rawIdemKey = req.headers['idempotency-key'];
    const idemKey =
      typeof rawIdemKey === 'string' && rawIdemKey.trim().length > 0 && rawIdemKey.trim().length <= 128
        ? `${userId}:${rawIdemKey.trim()}`
        : null;
    if (idemKey) {
      const cached = idempotencyCache.get(idemKey);
      if (cached) {
        return res.json({ ...cached, idempotentReplay: true });
      }
    }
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

    const responsePayload = {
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
    };
    if (idemKey) {
      idempotencyCache.set(idemKey, responsePayload);
    }
    const verdictSummary =
      typeof savedReport.verdict === 'string'
        ? savedReport.verdict.slice(0, 64)
        : savedReport.verdict && typeof savedReport.verdict === 'object'
          ? (typeof savedReport.verdict.rating === 'string'
              ? savedReport.verdict.rating
              : typeof savedReport.verdict.verdict === 'string'
                ? savedReport.verdict.verdict
                : typeof savedReport.verdict.status === 'string'
                  ? savedReport.verdict.status
                  : null)?.slice(0, 64) || null
          : null;
    writeAuditLog({
      userId,
      action: 'history.save',
      resource: 'history',
      resourceId: savedReport.id,
      metadata: {
        claimLength: claimText.length,
        ...(verdictSummary && { verdict: verdictSummary }),
        pointsAwarded
      }
    }).catch(() => {});
    res.json(responsePayload);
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

    writeAuditLog({
      userId,
      action: 'history.delete',
      resource: 'history',
      resourceId: reportId,
      metadata: { deletedCount: deleted.count }
    }).catch(() => {});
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
