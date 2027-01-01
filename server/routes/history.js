const express = require('express');
const router = express.Router();
const { prisma } = require('../prisma/client');
const { ensureDbConnected } = require('../config/db');
const { authenticateToken } = require('./auth');
const { createAppCache } = require('../utils/cache');
const { writeAuditLog } = require('../utils/auditLog');
const {
  encryptHistoryFields,
  decryptHistoryRecord,
  isFieldEncryptionEnabled
} = require('../utils/fieldCrypto');

const idempotencyCache = createAppCache({ namespace: 'mv:idem', maxEntries: 500, defaultTtlMs: 10 * 60 * 1000 });
const REPORT_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const MAX_DAILY_POINT_AWARDS = 10;
const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

function isValidReportId(reportId) {
  return typeof reportId === 'string' && reportId.length >= 1 && reportId.length <= 64 && REPORT_ID_REGEX.test(reportId);
}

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

    const formattedHistory = history.map(item =>
      decryptHistoryRecord({
        id: item.id,
        claim: item.claim,
        verdict: item.verdict,
        confidence: item.confidence,
        synthesis: item.synthesis,
        sources: item.sources,
        savedAt: item.savedAt
      })
    );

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

    if (!isValidReportId(reportId)) {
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
      report: decryptHistoryRecord({
        id: item.id,
        claim: item.claim,
        verdict: item.verdict,
        confidence: item.confidence,
        synthesis: item.synthesis,
        sources: item.sources,
        savedAt: item.savedAt
      })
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
      const cached = await idempotencyCache.get(idemKey);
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

    const encryptionEnabled = isFieldEncryptionEnabled();
    const { savedReport, pointsAwarded, newTotalPoints } = await prisma.$transaction(async (tx) => {
      // Prevent duplicate-claim point farming (decrypt claims when random-IV encryption is active)
      let existingClaim = null;
      if (encryptionEnabled) {
        const userClaims = await tx.history.findMany({
          where: { userId },
          select: { id: true, claim: true }
        });
        existingClaim = userClaims.find((row) => decryptHistoryRecord(row).claim === claimText) || null;
      } else {
        existingClaim = await tx.history.findFirst({
          where: { userId, claim: claimText },
          select: { id: true }
        });
      }

      let awarded = existingClaim ? 0 : POINTS_REWARD;
      if (awarded > 0) {
        const auditClient = typeof tx.auditLog?.count === 'function'
          ? tx.auditLog
          : typeof prisma.auditLog?.count === 'function'
            ? prisma.auditLog
            : null;
        if (auditClient) {
          const recentAwards = await auditClient.count({
            where: {
              userId,
              action: 'history.save',
              createdAt: { gt: new Date(Date.now() - DAILY_WINDOW_MS) },
              metadata: { path: ['pointsAwarded'], gt: 0 }
            }
          });
          if (recentAwards >= MAX_DAILY_POINT_AWARDS) {
            awarded = 0;
          }
        }
      }

      const encryptedFields = encryptHistoryFields({
        claim: claimText,
        synthesis: synthesisText,
        verdict: report.verdict,
        sources: sourcesPayload
      });

      const created = await tx.history.create({
        data: {
          userId,
          claim: encryptedFields.claim,
          verdict: encryptedFields.verdict,
          confidence: confidenceStr,
          synthesis: encryptedFields.synthesis,
          sources: encryptedFields.sources,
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
      report: decryptHistoryRecord({
        id: savedReport.id,
        claim: savedReport.claim,
        verdict: savedReport.verdict,
        confidence: savedReport.confidence,
        synthesis: savedReport.synthesis,
        sources: savedReport.sources,
        savedAt: savedReport.savedAt
      }),
      pointsAwarded,
      newTotalPoints
    };
    if (idemKey) {
      await idempotencyCache.set(idemKey, responsePayload);
    }
    const verdictSummary =
      typeof report.verdict === 'string'
        ? report.verdict.slice(0, 64)
        : report.verdict && typeof report.verdict === 'object'
          ? (typeof report.verdict.rating === 'string'
              ? report.verdict.rating
              : typeof report.verdict.verdict === 'string'
                ? report.verdict.verdict
                : typeof report.verdict.status === 'string'
                  ? report.verdict.status
                  : null)?.slice(0, 64) || null
          : null;
    await writeAuditLog({
      userId,
      action: 'history.save',
      resource: 'history',
      resourceId: savedReport.id,
      metadata: {
        claimLength: claimText.length,
        ...(verdictSummary && { verdict: verdictSummary }),
        pointsAwarded
      },
      req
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

    if (!isValidReportId(reportId)) {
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
      metadata: { deletedCount: deleted.count },
      req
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
