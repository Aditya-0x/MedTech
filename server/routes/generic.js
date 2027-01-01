const express = require('express');
const router = express.Router();
const { analyzeGenericMedicine, routeTruMedsMessage } = require('../services/genericDrugService');
const { locatePharmaciesOla, locatePharmaciesOSM, reverseGeocodeLocation, parseCoordinates } = require('../services/pharmacyLocator');
const zdrScrubber = require('../utils/zdrScrubber');
const { withCircuitBreaker, circuitBreakers } = require('../utils/circuitBreaker');
const { createImageUploadMiddleware } = require('../middleware/imageUpload');
const { requireTurnstile } = require('../middleware/turnstile');
const { createAppCache } = require('../utils/cache');

const locationCache = createAppCache({ namespace: 'mv:loc', maxEntries: 500, defaultTtlMs: 30 * 60 * 1000 });

const handleUpload = createImageUploadMiddleware(
  'Unsupported format. Please upload a JPG, JPEG, PNG, WEBP, or GIF prescription/medicine image.'
);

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
 * POST /api/generic/analyze
 * Body: { brandSearch?: string, latitude?: string|number, longitude?: string|number }
 * File: image? (multipart prescription/medicine box)
 * Returns: Mapped generic drug synthesis report and sorted pharmacies list
 */
router.post('/generic/analyze', handleUpload, requireTurnstile('generic_analyze'), async (req, res) => {
  const startTime = Date.now();
  const requestId = req.requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

  try {
    if (req.body?.brandSearch !== undefined && typeof req.body.brandSearch !== 'string') {
      return errorResponse(res, 400, 'Brand search query must be a valid string.', 'INVALID_INPUT');
    }

    const rawBrandSearch = typeof req.body?.brandSearch === 'string' ? req.body.brandSearch : '';
    if (rawBrandSearch.length > 300) {
      return errorResponse(res, 400, 'Brand search query must be 300 characters or fewer.', 'INPUT_TOO_LONG');
    }

    if (req.file && req.body?.imageConsent !== 'true') {
      return errorResponse(
        res,
        400,
        'Explicit consent is required before uploading an image for analysis.',
        'IMAGE_CONSENT_REQUIRED'
      );
    }

    let brandSearch = rawBrandSearch.trim();

    const rawLat = req.body?.latitude;
    const rawLng = req.body?.longitude;
    const hasLat = rawLat !== undefined && rawLat !== null && String(rawLat).trim() !== '';
    const hasLng = rawLng !== undefined && rawLng !== null && String(rawLng).trim() !== '';

    if (hasLat !== hasLng) {
      return errorResponse(res, 400,
        'Both latitude and longitude must be provided together.',
        'INVALID_COORDINATES'
      );
    }

    let hasCoordinates = false;
    let latitude = null;
    let longitude = null;

    if (hasLat && hasLng) {
      latitude = Number(rawLat);
      longitude = Number(rawLng);
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 ||
        longitude < -180 || longitude > 180
      ) {
        return errorResponse(res, 400,
          'Invalid coordinates. Latitude must be -90 to 90, longitude -180 to 180.',
          'INVALID_COORDINATES'
        );
      }
      hasCoordinates = true;
    }

    // Apply best-effort text PHI redaction before outbound AI request if searching by manual string
    if (brandSearch) {
      brandSearch = zdrScrubber.scrub(brandSearch);
    }

    if (!req.file && !brandSearch) {
      return errorResponse(res, 400,
        'Please upload an image of a prescription/medicine or enter a brand name to search.',
        'MISSING_INPUT'
      );
    }

    console.log(`[${requestId}] 🧪 TruMeds Analysis started (${hasCoordinates ? 'with location' : 'no location'})`);

    // Step 1: Call Gemini Vision OCR / Text Drug Analyzer with circuit breaker
    // Let 503/504/API-key errors propagate to the outer catch block
    const genericReport = await withCircuitBreaker('gemini', (signal) => analyzeGenericMedicine({
      imageBuffer: req.file ? req.file.buffer : null,
      mimeType: req.file ? req.file.mimetype : null,
      brandSearch: req.file ? null : brandSearch,
      ...(signal ? { signal } : {})
    }));

    if (!genericReport.genericName || genericReport.genericName.toLowerCase().includes('unknown')) {
      console.warn(`[${requestId}] ⚠️ Generic formulation was not resolved`);
    }

    // Step 2: Fetch and sort nearby pharmacies using coordinates with circuit breakers (Ola -> OSM)
    let pharmacies = [];
    if (hasCoordinates) {
      try {
        pharmacies = await withCircuitBreaker('olamaps', (signal) =>
          locatePharmaciesOla(latitude, longitude, 20000, ...(signal ? [{ signal }] : []))
        );
      } catch (locatorErr) {
        console.warn(`[${requestId}] ⚠️ Ola Maps locator failed, trying OSM fallback:`, locatorErr.message);
      }

      if (!pharmacies || pharmacies.length === 0) {
        try {
          pharmacies = await withCircuitBreaker('osm', (signal) =>
            locatePharmaciesOSM(latitude, longitude, 20000, ...(signal ? [{ signal }] : []))
          );
        } catch (osmErr) {
          console.error(`[${requestId}] ❌ OSM pharmacy locator failed:`, osmErr.message);
          pharmacies = [];
        }
      }
    } else {
      console.log(`[${requestId}] ℹ️ No coordinates provided, skipping pharmacy lookup`);
    }

    const duration = Date.now() - startTime;
    console.log(`[${requestId}] ✅ TruMeds analysis complete in ${duration}ms! Found ${pharmacies.length} shops.`);

    res.json({
      success: true,
      requestId,
      report: {
        brandName: genericReport.brandName,
        genericName: genericReport.genericName,
        therapeuticClass: genericReport.therapeuticClass,
        dosageFormulation: genericReport.dosageFormulation,
        clinicalUsage: genericReport.clinicalUsage,
        avgPriceBrand: genericReport.avgPriceBrand,
        avgPriceGeneric: genericReport.avgPriceGeneric,
        savingsPercentage: genericReport.savingsPercentage,
        safetyPrecautions: genericReport.safetyPrecautions,
        imageProvided: !!req.file,
        modelUsed: genericReport._modelUsed || 'Google Gemini Pro'
      },
      pharmacies,
      meta: {
        processingTimeMs: duration,
        timestamp: new Date().toISOString()
      }
    });

  } catch (err) {
    console.error(`[${requestId}] ❌ Generic route exception:`, err.message);

    const errMsg = (err.message || '').toLowerCase();
    let status = 500;
    let code = 'DRUG_ANALYSIS_FAILED';
    let safeMessage = 'Failed to analyze medication. Please try again later.';

    if (errMsg.includes('circuit breaker open') || errMsg.includes('circuit breaker half_open')) {
      status = 503;
      code = 'SERVICE_UNAVAILABLE';
      safeMessage = 'Medication analysis service is temporarily unavailable. Please try again shortly.';
    } else if (errMsg.includes('timeout') || err.code === 'ECONNABORTED') {
      status = 504;
      code = 'GATEWAY_TIMEOUT';
      safeMessage = 'Medication analysis timed out. Please try again.';
    } else if (errMsg.includes('api key') || errMsg.includes('authentication')) {
      status = 500;
      code = 'CONFIGURATION_ERROR';
      safeMessage = 'Medication analysis service configuration error.';
    }

    const responseMsg = process.env.NODE_ENV === 'development'
      ? `Analysis failed: ${err.message}`
      : safeMessage;

    return errorResponse(res, status, responseMsg, code);
  }
});

/**
 * POST /api/generic/chat
 * Body: { message: string, context?: object, history?: array, latitude?: string|number, longitude?: string|number }
 * Handles follow-up questions about the current medicine, pharmacy lookups, OR switching to a new medicine search.
 */
router.post('/generic/chat', requireTurnstile('generic_chat'), async (req, res) => {
  const startTime = Date.now();
  const requestId = req.requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

  try {
    const rawMessage = req.body?.message;
    if (typeof rawMessage !== 'string') {
      return errorResponse(res, 400, 'Please enter a question or medicine name.', 'INVALID_INPUT');
    }
    if (rawMessage.length > 500) {
      return errorResponse(res, 400, 'Message must be 500 characters or fewer.', 'INPUT_TOO_LONG');
    }

    const trimmedRaw = rawMessage.trim();
    if (trimmedRaw.length < 2) {
      return errorResponse(res, 400, 'Please enter at least 2 characters.', 'MISSING_INPUT');
    }

    const rawLat = req.body?.latitude;
    const rawLng = req.body?.longitude;
    const hasLat = rawLat !== undefined && rawLat !== null && String(rawLat).trim() !== '';
    const hasLng = rawLng !== undefined && rawLng !== null && String(rawLng).trim() !== '';

    if (hasLat !== hasLng) {
      return errorResponse(res, 400,
        'Both latitude and longitude must be provided together.',
        'INVALID_COORDINATES'
      );
    }

    let hasCoordinates = false;
    let latitude = null;
    let longitude = null;
    if (hasLat && hasLng) {
      latitude = Number(rawLat);
      longitude = Number(rawLng);
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 ||
        longitude < -180 || longitude > 180
      ) {
        return errorResponse(res, 400,
          'Invalid coordinates. Latitude must be -90 to 90, longitude -180 to 180.',
          'INVALID_COORDINATES'
        );
      }
      hasCoordinates = true;
    }

    // Best-effort text PHI redaction before outbound AI dispatch
    const scrubbedMessage = zdrScrubber.scrub(trimmedRaw);
    const context = req.body?.context && typeof req.body.context === 'object' && !Array.isArray(req.body.context)
      ? req.body.context
      : null;
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-4) : [];
    const safeHistory = rawHistory
      .filter((h) => h && typeof h === 'object' && typeof h.text === 'string')
      .map((h) => ({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        text: zdrScrubber.scrub(h.text.slice(0, 240)),
      }));

    async function lookupNearbyPharmacies() {
      let shops = [];
      try {
        shops = await withCircuitBreaker('olamaps', (signal) =>
          locatePharmaciesOla(latitude, longitude, 20000, ...(signal ? [{ signal }] : []))
        );
      } catch (locatorErr) {
        console.warn(`[${requestId}] ⚠️ Ola Maps locator failed, trying OSM fallback:`, locatorErr.message);
      }
      if (!shops || shops.length === 0) {
        try {
          shops = await withCircuitBreaker('osm', (signal) =>
            locatePharmaciesOSM(latitude, longitude, 20000, ...(signal ? [{ signal }] : []))
          );
        } catch (osmErr) {
          console.error(`[${requestId}] ❌ OSM pharmacy locator failed:`, osmErr.message);
          shops = [];
        }
      }
      return shops;
    }

    const routed = await withCircuitBreaker('gemini', (signal) =>
      routeTruMedsMessage({
        message: scrubbedMessage,
        context,
        history: safeHistory,
        ...(signal ? { signal } : {}),
      })
    );

    if (routed.intent === 'pharmacy_lookup') {
      if (!hasCoordinates) {
        return res.json({
          success: true,
          requestId,
          intent: 'pharmacy_lookup',
          needsLocation: true,
          answer: 'Share your location so I can look up nearby pharmacies and Jan Aushadhi Kendras.',
          pharmacies: [],
          meta: { processingTimeMs: Date.now() - startTime, timestamp: new Date().toISOString() },
        });
      }

      const pharmacies = await lookupNearbyPharmacies();
      return res.json({
        success: true,
        requestId,
        intent: 'pharmacy_lookup',
        needsLocation: false,
        answer: pharmacies.length > 0
          ? `Found ${pharmacies.length} nearby ${pharmacies.length === 1 ? 'pharmacy' : 'pharmacies'} sorted by distance.`
          : 'No pharmacies were found within 20 km of your current location. Try refreshing your location or searching on Google Maps.',
        pharmacies,
        meta: { processingTimeMs: Date.now() - startTime, timestamp: new Date().toISOString() },
      });
    }

    if (routed.intent === 'medicine_search') {
      const searchName = (routed.searchQuery || scrubbedMessage).slice(0, 300);
      const genericReport = await withCircuitBreaker('gemini', (signal) =>
        analyzeGenericMedicine({
          brandSearch: searchName,
          ...(signal ? { signal } : {}),
        })
      );
      const pharmacies = hasCoordinates ? await lookupNearbyPharmacies() : [];
      return res.json({
        success: true,
        requestId,
        intent: 'medicine_search',
        report: {
          brandName: genericReport.brandName,
          genericName: genericReport.genericName,
          therapeuticClass: genericReport.therapeuticClass,
          dosageFormulation: genericReport.dosageFormulation,
          clinicalUsage: genericReport.clinicalUsage,
          avgPriceBrand: genericReport.avgPriceBrand,
          avgPriceGeneric: genericReport.avgPriceGeneric,
          savingsPercentage: genericReport.savingsPercentage,
          safetyPrecautions: genericReport.safetyPrecautions,
          imageProvided: false,
          modelUsed: genericReport._modelUsed || 'Google Gemini Pro',
        },
        pharmacies,
        meta: { processingTimeMs: Date.now() - startTime, timestamp: new Date().toISOString() },
      });
    }

    return res.json({
      success: true,
      requestId,
      intent: 'followup_question',
      answer: routed.answer || 'I could not generate a clear answer. Please confirm this question with a licensed doctor or pharmacist.',
      keyPoints: routed.keyPoints,
      warnings: routed.warnings,
      modelUsed: routed._modelUsed || 'Google Gemini Pro',
      meta: { processingTimeMs: Date.now() - startTime, timestamp: new Date().toISOString() },
    });
  } catch (err) {
    console.error(`[${requestId}] ❌ Generic chat exception:`, err.message);
    const errMsg = (err.message || '').toLowerCase();
    let status = 500;
    let code = 'FOLLOWUP_FAILED';
    let safeMessage = 'Could not process your question. Please try again.';

    if (errMsg.includes('circuit breaker open') || errMsg.includes('circuit breaker half_open')) {
      status = 503;
      code = 'SERVICE_UNAVAILABLE';
      safeMessage = 'Medication assistant is temporarily unavailable. Please try again shortly.';
    } else if (errMsg.includes('timeout') || err.code === 'ECONNABORTED') {
      status = 504;
      code = 'GATEWAY_TIMEOUT';
      safeMessage = 'Request timed out. Please try again.';
    }

    return errorResponse(res, status, safeMessage, code);
  }
});

// Reverse-geocode GPS coordinates into a concise place name (cached ~1km grid, 30m TTL)
router.get('/generic/location', async (req, res) => {
  try {
    const { userLat, userLng } = parseCoordinates(req.query.lat, req.query.lng);
    const cacheKey = `${userLat.toFixed(2)},${userLng.toFixed(2)}`;
    const cached = await locationCache.get(cacheKey);
    if (cached !== undefined) {
      return res.json({
        success: true,
        locationName: cached,
        cached: true
      });
    }
    const locationName = (await reverseGeocodeLocation(userLat, userLng)) || null;
    if (locationName) {
      await locationCache.set(cacheKey, locationName);
    }
    return res.json({
      success: true,
      locationName,
      cached: false
    });
  } catch (err) {
    return errorResponse(res, 400, err.message || 'Invalid coordinates.', 'INVALID_COORDINATES');
  }
});

// Health check for generic service
router.get('/generic/health', (req, res) => {
  res.json({
    success: true,
    service: 'generic',
    status: 'healthy',
    circuitBreakers: {
      gemini: circuitBreakers.gemini.getState().state,
      olamaps: circuitBreakers.olamaps.getState().state,
      osm: circuitBreakers.osm.getState().state
    },
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
