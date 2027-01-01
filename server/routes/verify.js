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
const { requireTurnstile } = require('../middleware/turnstile');
const { jobQueue } = require('../utils/jobQueue');
const { createSharedQuota } = require('../utils/rateLimitStore');
const { authenticateToken } = require('./auth');
const { writeAuditLog } = require('../utils/auditLog');

const ASYNC_QUOTA_MAX = 10;
const ASYNC_QUOTA_WINDOW_MS = 15 * 60 * 1000;
const asyncJobQuota = createSharedQuota('async_verify', ASYNC_QUOTA_MAX, ASYNC_QUOTA_WINDOW_MS);

async function consumeAsyncQuota(userId) {
  const result = await asyncJobQuota.consume(userId);
  const retryAfterSec = result.allowed
    ? 0
    : Math.max(1, Math.ceil((result.retryAfterMs || ASYNC_QUOTA_WINDOW_MS) / 1000));
  return { allowed: result.allowed, retryAfterSec };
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
router.post('/verify', handleUpload, requireTurnstile('verify'), async (req, res) => {
  const startTime = Date.now();
  const requestId = req.requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

  try {
    if (req.body?.claim !== undefined && typeof req.body.claim !== 'string') {
      return errorResponse(res, 400, 'Claim must be a valid text string.', 'INVALID_CLAIM');
    }

    if (req.file && req.body?.imageConsent !== 'true') {
      return errorResponse(
        res,
        400,
        'Explicit consent is required before uploading an image for OCR processing.',
        'IMAGE_CONSENT_REQUIRED'
      );
    }

    const rawManualClaim = req.body?.claim?.trim() || '';
    if (rawManualClaim.length > 5000) {
      return errorResponse(res, 400, 'Claim must be 5,000 characters or fewer.', 'CLAIM_TOO_LONG');
    }
    let claimText = rawManualClaim;
    let ocrText = null;
    let scrubbedOcrText = null;
    let imageProvided = false;

    // Step 1: If image uploaded, run OCR with circuit breaker
    if (req.file) {
      imageProvided = true;
      console.log(`[${requestId}] 🔍 Running OCR on image (${req.file.mimetype}, ${req.file.size} bytes)`);

      try {
        ocrText = await withCircuitBreaker('mistral', (signal) =>
          extractTextFromImage(req.file.buffer, req.file.mimetype, ...(signal ? [{ signal }] : []))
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

      // Cap OCR text to 5000 chars before running best-effort text PHI redaction (does not scrub image pixels prior to OCR)
      if (ocrText && ocrText.trim()) {
        const boundedOcrText = ocrText.trim().slice(0, 5000);
        scrubbedOcrText = zdrScrubber.scrub(boundedOcrText);
        claimText = claimText
          ? `${boundedOcrText}\n\nAdditional context: ${claimText}`.slice(0, 5000)
          : boundedOcrText;
      }
    }

    // Run best-effort text PHI redaction (does not scrub image pixels prior to OCR) before validation or dispatch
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
      withCircuitBreaker('who', (signal) => queryWHOData(claimText, ...(signal ? [{ signal }] : []))).catch((e) => {
        console.warn(`[${requestId}] WHO query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('healthfinder', (signal) => getHealthRecommendations(claimText, ...(signal ? [{ signal }] : []))).catch((e) => {
        console.warn(`[${requestId}] Healthfinder query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('pubmed', (signal) => searchPubMed(claimText, ...(signal ? [{ signal }] : []))).catch((e) => {
        console.warn(`[${requestId}] PubMed query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('clinicaltrials', (signal) => searchClinicalTrials(claimText, ...(signal ? [{ signal }] : []))).catch((e) => {
        console.warn(`[${requestId}] ClinicalTrials query failed:`, e.message);
        return [];
      }),
      withCircuitBreaker('openfda', (signal) => searchFdaAlerts(claimText, ...(signal ? [{ signal }] : []))).catch((e) => {
        console.warn(`[${requestId}] OpenFDA query failed:`, e.message);
        return [];
      })
    ]);

    console.log(`[${requestId}] 📊 WHO: ${whoData.length} | Healthfinder: ${healthfinderData.length} | PubMed: ${pubmedData.length} | ClinicalTrials: ${trialsData.length} | OpenFDA: ${fdaData.length}`);

    // Step 3: Run Gemini fact-check with the deep-science evidence base
    const factCheckResult = await withCircuitBreaker('gemini', (signal) =>
      factCheckClaim(claimText, whoData, healthfinderData, pubmedData, trialsData, fdaData, ...(signal ? [{ signal }] : []))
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
  const quota = await consumeAsyncQuota(req.user.id);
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
        withCircuitBreaker('who', (signal) => queryWHOData(scrubbed, ...(signal ? [{ signal }] : []))).catch(() => []),
        withCircuitBreaker('healthfinder', (signal) => getHealthRecommendations(scrubbed, ...(signal ? [{ signal }] : []))).catch(() => []),
        withCircuitBreaker('pubmed', (signal) => searchPubMed(scrubbed, ...(signal ? [{ signal }] : []))).catch(() => []),
        withCircuitBreaker('clinicaltrials', (signal) => searchClinicalTrials(scrubbed, ...(signal ? [{ signal }] : []))).catch(() => []),
        withCircuitBreaker('openfda', (signal) => searchFdaAlerts(scrubbed, ...(signal ? [{ signal }] : []))).catch(() => []),
      ]);
      const verdict = await withCircuitBreaker('gemini', (signal) =>
        factCheckClaim(scrubbed, whoData, healthfinderData, pubmedData, trialsData, fdaData, ...(signal ? [{ signal }] : []))
      );
      return {
        claim: scrubbed.slice(0, 500),
        verdict,
        sources: {
          who: whoData,
          healthfinder: healthfinderData,
          pubmed: pubmedData,
          clinicalTrials: trialsData,
          fdaAlerts: fdaData,
        },
      };
    },
    { meta: { ownerId: req.user.id } }
  );
  writeAuditLog({
    userId: req.user.id,
    action: 'verify.async_enqueue',
    resource: 'job',
    resourceId: jobId,
    metadata: { claimLength: scrubbed.length },
    req,
  }).catch(() => {});
  return res.status(202).json({ success: true, jobId, status: 'queued' });
});

router.get('/jobs/:jobId', authenticateToken, async (req, res) => {
  const job = await jobQueue.getAsync(req.params.jobId);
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
