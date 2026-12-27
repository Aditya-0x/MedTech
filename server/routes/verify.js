const express = require('express');
const router = express.Router();
const { extractTextFromImage } = require('../services/mistralOcr');
const { queryWHOData } = require('../services/whoApi');
const { getHealthRecommendations } = require('../services/healthfinderApi');
const { factCheckClaim } = require('../services/geminiAgent');
const { searchPubMed } = require('../services/pubmedService');
const { searchClinicalTrials } = require('../services/clinicalTrialsService');
const { searchFdaAlerts } = require('../services/openFdaService');
const zdrScrubber = require('../utils/zdrScrubber');
const { withCircuitBreaker, circuitBreakers } = require('../utils/circuitBreaker');
const { createImageUploadMiddleware } = require('../middleware/imageUpload');
const { jobQueue } = require('../utils/jobQueue');
const { authenticateToken } = require('./auth');
const { writeAuditLog } = require('../utils/auditLog');

const ASYNC_QUOTA_MAX = 10;
const ASYNC_QUOTA_WINDOW_MS = 15 * 60 * 1000;
const asyncJobQuota = new Map();

function consumeAsyncQuota(userId) {
  const now = Date.now();
  if (asyncJobQuota.size > 1000) {
    for (const [key, entry] of asyncJobQuota.entries()) {
      if (now >= entry.resetAt) {
        asyncJobQuota.delete(key);
      }
    }
  }
  const existing = asyncJobQuota.get(userId);
  if (!existing || now >= existing.resetAt) {
    asyncJobQuota.set(userId, { count: 1, resetAt: now + ASYNC_QUOTA_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= ASYNC_QUOTA_MAX) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

const handleUpload = createImageUploadMiddleware(
  'Unsupported file format. Please upload a JPG, JPEG, PNG, WEBP, or GIF screenshot.'
);

/**
 * Standardized error response helper
 */
function errorResponse(res, status, message, code, details = null) {
  return res.status(status).json({
    success: false,
    error: message,
    code,
    ...(details && { details }),
    timestamp: new Date().toISOString()
  });
}

/**
 * POST /api/verify
 * Body: { claim: string } OR multipart with image file + optional claim
 * Returns: Structured fact-check result
 */
router.post('/verify', handleUpload, async (req, res) => {
  const startTime = Date.now();
  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

  try {
    if (req.body?.claim !== undefined && typeof req.body.claim !== 'string') {
      return errorResponse(res, 400, 'Claim must be a valid text string.', 'INVALID_CLAIM');
    }

    const rawManualClaim = req.body?.claim?.trim() || '';
    let claimText = rawManualClaim;
    let ocrText = null;
    let scrubbedOcrText = null;
    let imageProvided = false;

    // Step 1: If image uploaded, run OCR with circuit breaker
    if (req.file) {
      imageProvided = true;
      console.log(`[${requestId}] 🔍 Running OCR on image (${req.file.mimetype}, ${req.file.size} bytes)`);

      try {
        ocrText = await withCircuitBreaker('mistral', () =>
          extractTextFromImage(req.file.buffer, req.file.mimetype)
        );
      } catch (ocrErr) {
        console.error(`[${requestId}] ❌ OCR API call failed:`, ocrErr.message);
        return errorResponse(res, 422,
          'Failed to extract text from the image. Please ensure it is not corrupted and try again.',
          'OCR_FAILED'
        );
      }

      console.log(`[${requestId}] ✅ OCR extracted ${ocrText ? ocrText.length : 0} chars`);

      // Empty / Unreadable OCR check
      if ((!ocrText || ocrText.trim().length < 10) && !rawManualClaim) {
        return errorResponse(res, 400,
          'The uploaded screenshot does not seem to contain readable text. Please try another image or type your claim manually.',
          'OCR_EMPTY'
        );
      }

      // Scrub OCR text before returning or forwarding
      if (ocrText && ocrText.trim()) {
        scrubbedOcrText = zdrScrubber.scrub(ocrText);
        claimText = claimText
          ? `${ocrText}\n\nAdditional context: ${claimText}`
          : ocrText;
      }
    }

    // Run Zero-Data-Retention (ZDR) PHI Scrubber pass before validation or dispatch
    const phiCheck = zdrScrubber.detectPhi(claimText);
    if (phiCheck.hasPhi) {
      console.warn(`[${requestId}] ⚠️ PHI detected and scrubbed: ${phiCheck.categories.join(', ')}`);
    }
    claimText = zdrScrubber.scrub(claimText);

    // Validate we have something to check
    if (!claimText) {
      return errorResponse(res, 400,
        'Please provide a claim text or upload an image containing medical claims.',
        'EMPTY_CLAIM'
      );
    }

    if (claimText.length < 10) {
      return errorResponse(res, 400,
        'Claim is too short. Please provide a more detailed medical claim.',
        'CLAIM_TOO_SHORT'
      );
    }

    // Limit claim length to prevent token overflow
    if (claimText.length > 5000) {
      claimText = claimText.slice(0, 5000) + '... [truncated]';
    }

    console.log(`[${requestId}] 🧪 Fact-checking claim (${claimText.length} chars)...`);

    // Step 2: Parallel data fetch from all 5 databases with circuit breakers
    const [whoData, healthfinderData, pubmedData, trialsData, fdaData] = await Promise.all([
      withCircuitBreaker('who', () => queryWHOData(claimText)).catch((e) => {
        console.warn(`[${requestId}] WHO query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('healthfinder', () => getHealthRecommendations(claimText)).catch((e) => {
        console.warn(`[${requestId}] Healthfinder query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('pubmed', () => searchPubMed(claimText)).catch((e) => {
        console.warn(`[${requestId}] PubMed query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('clinicaltrials', () => searchClinicalTrials(claimText)).catch((e) => {
        console.warn(`[${requestId}] ClinicalTrials query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('openfda', () => searchFdaAlerts(claimText)).catch((e) => {
        console.warn(`[${requestId}] OpenFDA query failed:`, e.message);
        return [];
      })
    ]);

    console.log(`[${requestId}] 📊 WHO: ${whoData.length} | Healthfinder: ${healthfinderData.length} | PubMed: ${pubmedData.length} | ClinicalTrials: ${trialsData.length} | OpenFDA: ${fdaData.length}`);

    // Step 3: Run Gemini fact-check with the deep-science evidence base
    const factCheckResult = await withCircuitBreaker('gemini', () =>
      factCheckClaim(claimText, whoData, healthfinderData, pubmedData, trialsData, fdaData)
    );

    // Step 4: Assemble full response
    const processingTime = Date.now() - startTime;

    const modelFriendlyName = factCheckResult._modelUsed
      ? `Google ${factCheckResult._modelUsed}`
      : 'Google Gemini AI';

    res.json({
      success: true,
      requestId,
      claim: claimText.slice(0, 500),
      ocrExtracted: imageProvided ? scrubbedOcrText : null,
      imageProvided,
      verdict: factCheckResult,
      sources: {
        who: whoData.map(d => ({
          name: d.indicator,
          value: d.value,
          year: d.year,
          country: d.country,
          type: 'WHO GHO'
        })),
        healthfinder: healthfinderData.map(t => ({
          title: t.title,
          category: t.category,
          content: t.content?.slice(0, 200),
          url: t.url,
          type: 'MyHealthfinder'
        })),
        pubmed: pubmedData,
        clinicalTrials: trialsData,
        fdaAlerts: fdaData
      },
      meta: {
        processingTimeMs: processingTime,
        dataSourcesQueried: [
          'WHO Global Health Observatory',
          'MyHealthfinder (ODPHP)',
          'PubMed Peer-Reviewed Literature',
          'ClinicalTrials.gov Registries',
          'OpenFDA Safety Recalls',
          modelFriendlyName
        ],
        timestamp: new Date().toISOString(),
        circuitBreakers: {
          who: circuitBreakers.who.getState().state,
          healthfinder: circuitBreakers.healthfinder.getState().state,
          pubmed: circuitBreakers.pubmed.getState().state,
          clinicaltrials: circuitBreakers.clinicaltrials.getState().state,
          openfda: circuitBreakers.openfda.getState().state,
          gemini: circuitBreakers.gemini.getState().state
        }
      }
    });

  } catch (err) {
    console.error(`[${requestId}] ❌ Verify route error:`, err.message);

    const errMsg = (err.message || '').toLowerCase();
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let safeMessage = 'Verification failed due to an internal error. Please try again later.';

    if (errMsg.includes('circuit breaker open') || errMsg.includes('circuit breaker half_open')) {
      status = 503;
      code = 'SERVICE_UNAVAILABLE';
      safeMessage = 'Verification service is temporarily unavailable. Please try again shortly.';
    } else if (errMsg.includes('timeout') || err.code === 'ECONNABORTED') {
      status = 504;
      code = 'GATEWAY_TIMEOUT';
      safeMessage = 'Verification timed out while contacting the upstream AI service. Please try again.';
    } else if (errMsg.includes('api key') || errMsg.includes('authentication')) {
      status = 500;
      code = 'CONFIGURATION_ERROR';
      safeMessage = 'Verification service configuration error.';
    }

    const detailedMessage = process.env.NODE_ENV === 'development'
      ? `Verification failed: ${err.response?.data?.error?.message || err.response?.data?.message || err.message || 'Unknown error'}`
      : safeMessage;

    return errorResponse(res, status, detailedMessage, code);
  }
});

// Async background verification queue endpoint (heavy OCR / multi-source calls)
router.post('/verify/async', authenticateToken, async (req, res) => {
  const quota = consumeAsyncQuota(req.user.id);
  if (!quota.allowed) {
    res.set('Retry-After', String(quota.retryAfterSec));
    return errorResponse(
      res,
      429,
      'Async verification quota exceeded. Please try again later.',
      'ASYNC_QUOTA_EXCEEDED'
    );
  }
  const rawClaim = typeof req.body?.claim === 'string' ? req.body.claim.trim() : '';
  if (rawClaim.length > 5000) {
    return errorResponse(res, 400, 'Claim must be 5,000 characters or fewer.', 'CLAIM_TOO_LONG');
  }
  const scrubbed = zdrScrubber.scrub(rawClaim);
  if (!scrubbed || scrubbed.length < 10) {
    return errorResponse(res, 400, 'Please provide a claim of at least 10 characters.', 'CLAIM_TOO_SHORT');
  }
  const jobId = jobQueue.enqueue(
    'verify_claim',
    async () => {
      const [whoData, healthfinderData, pubmedData, trialsData, fdaData] = await Promise.all([
        withCircuitBreaker('who', () => queryWHOData(scrubbed)).catch(() => []),
        withCircuitBreaker('healthfinder', () => getHealthRecommendations(scrubbed)).catch(() => []),
        withCircuitBreaker('pubmed', () => searchPubMed(scrubbed)).catch(() => []),
        withCircuitBreaker('clinicaltrials', () => searchClinicalTrials(scrubbed)).catch(() => []),
        withCircuitBreaker('openfda', () => searchFdaAlerts(scrubbed)).catch(() => []),
      ]);
      const verdict = await withCircuitBreaker('gemini', () =>
        factCheckClaim(scrubbed, whoData, healthfinderData, pubmedData, trialsData, fdaData)
      );
      return { claim: scrubbed.slice(0, 500), verdict };
    },
    { meta: { ownerId: req.user.id } }
  );
  writeAuditLog({
    userId: req.user.id,
    action: 'verify.async_enqueue',
    resource: 'job',
    resourceId: jobId,
    metadata: { claimLength: scrubbed.length }
  }).catch(() => {});
  return res.status(202).json({ success: true, jobId, status: 'queued' });
});

router.get('/jobs/:jobId', authenticateToken, (req, res) => {
  const job = jobQueue.get(req.params.jobId);
  if (!job || (job.ownerId && job.ownerId !== req.user.id && req.user.role !== 'ADMIN')) {
    return errorResponse(res, 404, 'Job not found or expired.', 'JOB_NOT_FOUND');
  }
  return res.json({ success: true, job });
});

// Health check endpoint for this route
router.get('/verify/health', (req, res) => {
  res.json({
    success: true,
    service: 'verify',
    status: 'healthy',
    circuitBreakers: {
      who: circuitBreakers.who.getState().state,
      healthfinder: circuitBreakers.healthfinder.getState().state,
      pubmed: circuitBreakers.pubmed.getState().state,
      clinicaltrials: circuitBreakers.clinicaltrials.getState().state,
      openfda: circuitBreakers.openfda.getState().state,
      gemini: circuitBreakers.gemini.getState().state,
      mistral: circuitBreakers.mistral.getState().state
    },
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
