const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const axios = require('axios');
const express = require('express');

// Ensure JWT_SECRET is set before auth/index modules are required
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-minimum-32-characters-long';
process.env.NODE_ENV = 'test';

const zdrScrubber = require('../utils/zdrScrubber');
const {
  CircuitBreaker,
  withCircuitBreaker,
  getCircuitBreakerHealth,
  circuitBreakers,
} = require('../utils/circuitBreaker');
const fhirFormatter = require('../services/fhirFormatter');
const {
  MODEL_CONFIGS,
  getGeminiApiKey,
  extractResponseText,
  parseJsonResponse,
  callWithModelFallback,
} = require('../services/geminiClient');
const { parseCoordinates } = require('../services/pharmacyLocator');
const { sanitizeDrugPricing, isPharmacyIntent } = require('../services/genericDrugService');
const { extractMedicalKeywords } = require('../services/pubmedService');
const { extractIndicators } = require('../services/whoApi');
const { createAppCache, getActiveCacheBackend } = require('../utils/cache');

function extractCookieToken(res, cookieName = 'mv_token') {
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(new RegExp(`${cookieName}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function issueTestJwt(prismaSessionStore, payload, expiresInMs = 3600_000) {
  const jwt = require('jsonwebtoken');
  const jti = crypto.randomUUID();
  prismaSessionStore.set(jti, {
    id: jti,
    userId: payload.id,
    createdAt: new Date(),
    lastSeenAt: new Date(),
    expiresAt: new Date(Date.now() + expiresInMs),
    revokedAt: null,
  });
  return jwt.sign({ ...payload, jti }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '1h',
  });
}

function resetAllCircuitBreakers() {
  for (const breaker of Object.values(circuitBreakers)) {
    breaker.reset();
  }
}

function setModuleMock(relativePath, exportsObj) {
  const resolved = require.resolve(path.resolve(__dirname, relativePath));
  require.cache[resolved] = {
    id: resolved,
    filename: resolved,
    loaded: true,
    exports: exportsObj,
  };
  return resolved;
}

function startServer(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${address.port}`,
      });
    });
  });
}

function stopServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
  });
}

// ==========================================
// 1. ZDR PHI Scrubber Tests
// ==========================================
test.describe('zdrScrubber', () => {
  test('redacts HIPAA Safe Harbor identifiers while preserving clinical context', () => {
    const raw = [
      'Dr. John Smith examined Patient Jane Doe on 05/14/2021 (dob: 1988-03-22).',
      'MRN: A123456, SSN 123-45-6789, email jane.doe@example.com, phone (555) 123-4567.',
      'IP 192.168.1.42, zip: 90210, link https://clinic.example.com/record?id=42.',
      'Claim: Metformin helps manage Diabetes and COVID-19.',
    ].join(' ');

    const scrubbed = zdrScrubber.scrub(raw);

    assert.ok(!scrubbed.includes('123-45-6789'), 'SSN should be redacted');
    assert.ok(scrubbed.includes('[REDACTED_SSN]'));
    assert.ok(!scrubbed.includes('jane.doe@example.com'), 'Email should be redacted');
    assert.ok(scrubbed.includes('[REDACTED_EMAIL]'));
    assert.ok(!scrubbed.includes('(555) 123-4567'), 'Phone should be redacted');
    assert.ok(scrubbed.includes('[REDACTED_PHONE]'));
    assert.ok(!scrubbed.includes('192.168.1.42'), 'IP should be redacted');
    assert.ok(scrubbed.includes('[REDACTED_IP]'));
    assert.ok(!scrubbed.includes('https://clinic.example.com'), 'URL should be redacted');
    assert.ok(scrubbed.includes('[REDACTED_URL]'));
    assert.ok(!scrubbed.includes('A123456'), 'MRN should be redacted');
    assert.ok(scrubbed.includes('[REDACTED_MRN]'));
    assert.ok(scrubbed.includes('[REDACTED_DATE_RETAINED_YEAR-2021]'));
    assert.ok(scrubbed.includes('[REDACTED_DATE_RETAINED_YEAR-1988]'));
    assert.ok(!scrubbed.includes('90210'), 'Zip code should be redacted');
    assert.ok(scrubbed.includes('[REDACTED_LOCATION]'));
    assert.ok(!scrubbed.includes('John Smith'), 'Titled name should be redacted');
    assert.ok(!scrubbed.includes('Jane Doe'), 'Patient name should be redacted');

    // Allowlisted clinical terms must remain intact
    assert.ok(scrubbed.includes('Metformin'));
    assert.ok(scrubbed.includes('Diabetes'));
    assert.ok(scrubbed.includes('COVID-19'));
  });

  test('handles empty, null, and non-string inputs safely', () => {
    assert.equal(zdrScrubber.scrub(''), '');
    assert.equal(zdrScrubber.scrub(null), '');
    assert.equal(zdrScrubber.scrub(undefined), '');
    assert.equal(zdrScrubber.scrub(12345), '');
    assert.deepEqual(zdrScrubber.detectPhi(''), { hasPhi: false, categories: [] });
    assert.deepEqual(zdrScrubber.detectPhi(null), { hasPhi: false, categories: [] });
  });

  test('detectPhi identifies PHI categories', () => {
    const result = zdrScrubber.detectPhi('Patient SSN 123-45-6789 email test@clinic.org');
    assert.equal(result.hasPhi, true);
    assert.ok(result.categories.includes('ssn'));
    assert.ok(result.categories.includes('email'));
  });
});

// ==========================================
// 2. Circuit Breaker Tests
// ==========================================
test.describe('circuitBreaker', () => {
  test('opens after reaching failureThreshold and short-circuits subsequent calls', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, resetTimeout: 100, timeout: 200 });
    let calls = 0;

    await assert.rejects(
      breaker.execute(async () => {
        calls++;
        throw new Error('Upstream 503');
      }),
      /Upstream 503/
    );
    assert.equal(breaker.getState().state, 'CLOSED');
    assert.equal(breaker.getState().failureCount, 1);

    await assert.rejects(
      breaker.execute(async () => {
        calls++;
        throw new Error('Upstream 503');
      }),
      /Upstream 503/
    );
    assert.equal(breaker.getState().state, 'OPEN');

    await assert.rejects(
      breaker.execute(async () => {
        calls++;
        return 'should-not-run';
      }),
      /Circuit breaker OPEN/
    );
    assert.equal(calls, 2, 'Operation must not run while circuit is OPEN');
  });

  test('recovers from OPEN to HALF_OPEN to CLOSED after resetTimeout and two successes', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, resetTimeout: 30, timeout: 200 });

    await assert.rejects(
      breaker.execute(async () => {
        throw new Error('Transient error');
      }),
      /Transient error/
    );
    assert.equal(breaker.getState().state, 'OPEN');

    await new Promise((r) => setTimeout(r, 45));

    const first = await breaker.execute(async () => 'recovered-1');
    assert.equal(first, 'recovered-1');
    assert.equal(breaker.getState().state, 'HALF_OPEN');

    const second = await breaker.execute(async () => 'recovered-2');
    assert.equal(second, 'recovered-2');
    assert.equal(breaker.getState().state, 'CLOSED');
  });

  test('rejects timed-out operations and exposes health map', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 3, resetTimeout: 100, timeout: 25 });
    await assert.rejects(
      breaker.execute(() => new Promise((resolve) => setTimeout(() => resolve('late'), 100))),
      /Operation timeout/
    );
    assert.equal(breaker.getState().failureCount, 1);

    const directResult = await withCircuitBreaker('unregistered-service', async () => 'direct');
    assert.equal(directResult, 'direct');

    const health = getCircuitBreakerHealth();
    assert.ok(health.gemini && health.who && health.pubmed && health.mistral);
  });

  test('aborts AbortSignal when an operation exceeds timeout', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 3, resetTimeout: 100, timeout: 25 });
    let aborted = false;
    await assert.rejects(
      breaker.execute((signal) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          reject(signal.reason || new Error('Aborted'));
        });
      })),
      /Operation timeout/
    );
    assert.equal(aborted, true, 'CircuitBreaker must abort signal on timeout');
  });
});

// ==========================================
// 3. FHIR R4 Formatter Tests
// ==========================================
test.describe('fhirFormatter', () => {
  test('formats ABDM DocumentBundle with Composition, Patient, Organization, and Observation entries', () => {
    const user = {
      _id: 'user-42',
      name: 'Asha Verma',
      abhaId: '91-1234-5678-9012',
      phone: '+91-9876543210',
      gender: 'female',
    };
    const verificationResult = {
      verdict: {
        verdict: 'TRUE',
        confidence: 94,
        headline: 'Supported by peer-reviewed clinical guidelines.',
      },
    };

    const bundle = fhirFormatter.toABDMDocumentBundle(user, verificationResult);
    assert.equal(bundle.resourceType, 'Bundle');
    assert.equal(bundle.type, 'document');
    assert.equal(bundle.entry.length, 4);
    assert.deepEqual(bundle.meta.profile, [
      'https://nrces.in/ndhm/fhir/r4/StructureDefinition/DocumentBundle',
    ]);

    const composition = bundle.entry[0].resource;
    assert.equal(composition.resourceType, 'Composition');

    const patient = bundle.entry[1].resource;
    assert.equal(patient.resourceType, 'Patient');
    assert.equal(patient.id, 'user-42');
    assert.equal(patient.identifier[0].value, '91-1234-5678-9012');
    assert.equal(patient.name[0].family, 'Verma');
    assert.deepEqual(patient.name[0].given, ['Asha']);

    const org = bundle.entry[2].resource;
    assert.equal(org.resourceType, 'Organization');

    const obs = bundle.entry[3].resource;
    assert.equal(obs.resourceType, 'Observation');
    assert.equal(obs.interpretation[0].coding[0].code, 'N');
    assert.ok(obs.valueString.includes('Verdict: TRUE'));
    assert.ok(obs.valueString.includes('94%'));
  });

  test('maps FALSE and UNVERIFIED verdicts and handles missing inputs safely', () => {
    const falseBundle = fhirFormatter.toABDMDocumentBundle(null, {
      verdict: { verdict: 'FALSE', confidence: 88, headline: 'Contradicted' },
    });
    assert.equal(falseBundle.entry[1].resource.id, 'anonymous-patient');
    assert.equal(falseBundle.entry[3].resource.interpretation[0].coding[0].code, 'A');

    const fallbackBundle = fhirFormatter.toABDMDocumentBundle(undefined, undefined);
    assert.equal(fallbackBundle.entry[3].resource.interpretation[0].coding[0].code, 'OTH');
    assert.ok(fallbackBundle.entry[3].resource.valueString.includes('Verdict: UNVERIFIED'));
  });
});

// ==========================================
// 4. Gemini Client Tests
// ==========================================
test.describe('geminiClient', () => {
  let originalPost;
  let originalGoogleKey;
  let originalGeminiKey;

  test.beforeEach(() => {
    originalPost = axios.post;
    originalGoogleKey = process.env.GOOGLE_API_KEY;
    originalGeminiKey = process.env.GEMINI_API_KEY;
  });

  test.afterEach(() => {
    axios.post = originalPost;
    if (originalGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = originalGoogleKey;
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
  });

  test('resolves API key from environment and throws when missing', () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    assert.throws(() => getGeminiApiKey(), /Missing Gemini API key/);

    process.env.GOOGLE_API_KEY = 'google-test-key';
    assert.equal(getGeminiApiKey(), 'google-test-key');

    process.env.GEMINI_API_KEY = 'gemini-preferred-key';
    assert.equal(getGeminiApiKey(), 'gemini-preferred-key');
  });

  test('parseJsonResponse handles raw JSON, fenced JSON, and invalid text', () => {
    assert.deepEqual(parseJsonResponse('{"verdict":"TRUE"}'), { verdict: 'TRUE' });
    assert.deepEqual(parseJsonResponse('```json\n{"verdict":"FALSE"}\n```'), { verdict: 'FALSE' });
    assert.deepEqual(parseJsonResponse('Note:\n{"verdict":"MISLEADING"}'), { verdict: 'MISLEADING' });
    assert.throws(() => parseJsonResponse(''), /Empty JSON text/);
    assert.throws(() => parseJsonResponse('not json'), /Failed to parse JSON/);
  });

  test('extractResponseText excludes thinking parts and handles malformed payloads', () => {
    const data = {
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: 'Internal chain of thought' },
              { text: '{"verdict":' },
              { text: '"TRUE"}' },
            ],
          },
        },
      ],
    };
    assert.equal(extractResponseText(data), '{"verdict":"TRUE"}');
    assert.equal(extractResponseText({}), '');
    assert.equal(extractResponseText(null), '');
  });

  test('callWithModelFallback returns primary model result and falls back on 429/503', async () => {
    process.env.GOOGLE_API_KEY = 'test-key';
    const calledUrls = [];

    axios.post = async (url) => {
      calledUrls.push(url);
      if (url.includes(MODEL_CONFIGS[0].model)) {
        const err = new Error('Rate limited');
        err.response = { status: 429, data: { error: { message: 'Resource exhausted' } } };
        throw err;
      }
      return {
        data: {
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
        },
      };
    };

    const res = await callWithModelFallback({ parts: [{ text: 'hello' }] }, 'Test');
    assert.equal(res.model, MODEL_CONFIGS[1].model);
    assert.equal(res.text, '{"ok":true}');
    assert.equal(calledUrls.length, 2);
  });

  test('callWithModelFallback fails fast on non-recoverable 400 and aggregates when all models fail', async () => {
    process.env.GOOGLE_API_KEY = 'test-key';
    let calls = 0;

    axios.post = async () => {
      calls++;
      const err = new Error('Bad request');
      err.response = { status: 400, data: { error: { message: 'Invalid JSON schema' } } };
      throw err;
    };

    await assert.rejects(
      callWithModelFallback({ parts: [{ text: 'hello' }] }, 'Test'),
      /Bad request/
    );
    assert.equal(calls, 1, '400 validation error must not retry fallback models');

    calls = 0;
    axios.post = async () => {
      calls++;
      const err = new Error('Service unavailable');
      err.response = { status: 503, data: { error: { message: 'Overloaded' } } };
      throw err;
    };

    await assert.rejects(
      callWithModelFallback({ parts: [{ text: 'hello' }] }, 'Test'),
      /All Gemini models unavailable.*Overloaded/
    );
    assert.equal(calls, MODEL_CONFIGS.length);
  });
});

// ==========================================
// 4b. Wave 1-3 Regression Checks (Pure / Unmocked Modules)
// ==========================================
test.describe('Wave 1-3 Regression Checks', () => {
  test('H7: sanitizeDrugPricing validates bounds, rejects inverted/NaN prices, and recomputes savings', () => {
    assert.deepEqual(
      sanitizeDrugPricing({ avgPriceBrand: 100, avgPriceGeneric: 25, savingsPercentage: 99 }),
      { avgPriceBrand: 100, avgPriceGeneric: 25, savingsPercentage: 75 }
    );
    assert.deepEqual(
      sanitizeDrugPricing({ avgPriceBrand: 50, avgPriceGeneric: 80, savingsPercentage: 40 }),
      { avgPriceBrand: 50, avgPriceGeneric: 80, savingsPercentage: 0 }
    );
    assert.deepEqual(
      sanitizeDrugPricing({ avgPriceBrand: -10, avgPriceGeneric: 'NaN', savingsPercentage: 50 }),
      { avgPriceBrand: null, avgPriceGeneric: null, savingsPercentage: 0 }
    );
    assert.deepEqual(
      sanitizeDrugPricing({ avgPriceBrand: 999999, avgPriceGeneric: 10, savingsPercentage: 99 }),
      { avgPriceBrand: null, avgPriceGeneric: 10, savingsPercentage: 0 }
    );
  });

  test('M10: PubMed uses grouped OR keywords and WHO maps covid without unrelated fallbacks', () => {
    const pmQuery = extractMedicalKeywords('Does regular aerobic exercise lower hypertension and diabetes risk?');
    assert.ok(pmQuery.includes(' OR '), `Expected OR-grouped PubMed query, got: ${pmQuery}`);
    assert.ok(!pmQuery.includes(' AND '), `PubMed query should not use brittle AND chaining: ${pmQuery}`);

    const covidIndicators = extractIndicators('COVID-19 vaccines reduce severe hospitalization.');
    assert.ok(covidIndicators.length > 0, 'COVID-19 claim should map to WHO indicators');
    assert.deepEqual(extractIndicators('Does drinking cold water hurt digestion?'), []);
  });

  test('M12: getActiveCacheBackend reports memory when Redis is unset and checkDbHealth masks raw error messages', async () => {
    const prevRedis = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    try {
      const appCache = createAppCache('test-wave', { maxEntries: 10, defaultTtlMs: 1000 });
      assert.equal(appCache.backend, 'memory');
      assert.equal(getActiveCacheBackend(), 'memory');
    } finally {
      if (prevRedis !== undefined) process.env.REDIS_URL = prevRedis;
    }

    const prismaPath = require.resolve(path.resolve(__dirname, '../prisma/client.js'));
    const dbPath = require.resolve(path.resolve(__dirname, '../config/db.js'));
    const prevPrismaMod = require.cache[prismaPath];
    const prevDbMod = require.cache[dbPath];
    const prevDbUrl = process.env.DATABASE_URL;
    const origConsoleError = console.error;
    console.error = () => {};
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
    try {
      setModuleMock('../prisma/client.js', {
        prisma: {
          $connect: async () => {},
          $queryRaw: async () => {
            throw new Error('postgresql://secret-user:secret-pass@internal-rds:5432/db refused');
          },
        },
        disconnectPrisma: async () => {},
      });
      delete require.cache[dbPath];
      const { checkDbHealth } = require('../config/db');
      const health = await checkDbHealth();
      assert.equal(health.status, 'unhealthy');
      assert.equal(health.error, 'Database connectivity check failed');
      assert.ok(!JSON.stringify(health).includes('secret-pass'));
    } finally {
      console.error = origConsoleError;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevPrismaMod) require.cache[prismaPath] = prevPrismaMod;
      else delete require.cache[prismaPath];
      if (prevDbMod) require.cache[dbPath] = prevDbMod;
      else delete require.cache[dbPath];
    }
  });
});

// ==========================================
// 5. Route Smoke Checks (Verify & Generic)
// ==========================================
test.describe('Verify & Generic Route Smoke Checks', () => {
  let server;
  let baseUrl;
  let capturedClaim = null;

  test.before(async () => {
    resetAllCircuitBreakers();

    setModuleMock('../services/mistralOcr.js', {
      extractTextFromImage: async () => 'Vitamin D supplementation prevents deficiency.',
    });
    setModuleMock('../services/whoApi.js', {
      queryWHOData: async () => [{ indicator: 'Hypertension prevalence', value: 22.5, year: 2023, country: 'Global' }],
    });
    setModuleMock('../services/healthfinderApi.js', {
      getHealthRecommendations: async () => [{ title: 'Blood Pressure', category: 'Heart', content: 'Exercise regularly.', url: 'https://health.gov' }],
    });
    setModuleMock('../services/pubmedService.js', {
      searchPubMed: async () => [{ title: 'Aerobic study', authors: 'Lee A', journal: 'JAMA', year: '2024', url: 'https://pubmed.ncbi.nlm.nih.gov/1' }],
    });
    setModuleMock('../services/clinicalTrialsService.js', {
      searchClinicalTrials: async () => [],
    });
    setModuleMock('../services/openFdaService.js', {
      searchFdaAlerts: async () => [],
    });
    setModuleMock('../services/geminiAgent.js', {
      factCheckClaim: async (claim) => {
        capturedClaim = claim;
        return {
          verdict: 'TRUE',
          confidence: 91,
          headline: 'Regular exercise helps lower blood pressure.',
          explanation: 'Clinical trials support aerobic activity.',
          keyFacts: ['Reduces systolic BP'],
          warnings: [],
          relatedTopics: ['Hypertension'],
          bibliography: { pubmed: [], clinicalTrials: [], fdaAlerts: [] },
          _modelUsed: 'gemini-4-hydrogen',
        };
      },
    });
    setModuleMock('../services/genericDrugService.js', {
      isPharmacyIntent,
      routeTruMedsMessage: async ({ message }) => {
        if (isPharmacyIntent(message)) {
          return { intent: 'pharmacy_lookup', searchQuery: '', answer: '', keyPoints: [], warnings: [], _modelUsed: 'deterministic' };
        }
        if (/dolo/i.test(message)) {
          return { intent: 'medicine_search', searchQuery: 'Dolo 650', answer: '', keyPoints: [], warnings: [], _modelUsed: 'gemini-4-hydrogen' };
        }
        return {
          intent: 'followup_question',
          searchQuery: '',
          answer: 'Take this antibiotic with food to reduce stomach upset.',
          keyPoints: ['Complete the full prescribed course', 'Store below 25C'],
          warnings: ['Consult a doctor if you develop a rash.'],
          _modelUsed: 'gemini-4-hydrogen',
        };
      },
      analyzeGenericMedicine: async ({ brandSearch }) => ({
        brandName: brandSearch || 'Crocin',
        genericName: 'Paracetamol',
        therapeuticClass: 'Analgesic / Antipyretic',
        dosageFormulation: '500mg Tablet',
        clinicalUsage: 'Fever and mild pain relief',
        avgPriceBrand: 30,
        avgPriceGeneric: 10,
        savingsPercentage: 67,
        safetyPrecautions: ['Do not exceed 4g/day'],
        _modelUsed: 'gemini-4-hydrogen',
      }),
    });
    const mockPharmacies = [
      {
        id: 'ola-1',
        name: 'Jan Aushadhi Kendra',
        address: 'Bengaluru',
        distanceKm: 1.2,
        latitude: 12.9716,
        longitude: 77.5946,
        isPartner: true,
      },
    ];
    setModuleMock('../services/pharmacyLocator.js', {
      locatePharmacies: async () => mockPharmacies,
      locatePharmaciesOla: async () => mockPharmacies,
      locatePharmaciesOSM: async () => mockPharmacies,
      reverseGeocodeLocation: async () => 'Bengaluru, Karnataka',
      parseCoordinates,
    });

    const verifyRouter = require('../routes/verify');
    const genericRouter = require('../routes/generic');

    const app = express();
    app.use(express.json());
    app.use('/api', verifyRouter);
    app.use('/api', genericRouter);

    ({ server, baseUrl } = await startServer(app));
  });

  test.after(async () => {
    resetAllCircuitBreakers();
    await stopServer(server);
  });

  test('GET /api/verify/health and /api/generic/health return healthy status', async () => {
    const verifyRes = await fetch(`${baseUrl}/api/verify/health`);
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.success, true);
    assert.equal(verifyJson.service, 'verify');

    const genericRes = await fetch(`${baseUrl}/api/generic/health`);
    assert.equal(genericRes.status, 200);
    const genericJson = await genericRes.json();
    assert.equal(genericJson.success, true);
    assert.equal(genericJson.service, 'generic');
  });

  test('POST /api/verify scrubs PHI and returns structured verdict', async () => {
    const res = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        claim: 'Patient John Doe (SSN 123-45-6789): Regular exercise reduces hypertension.',
      }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.verdict.verdict, 'TRUE');
    assert.ok(!capturedClaim.includes('123-45-6789'), 'PHI must be scrubbed before AI dispatch');
    assert.ok(!capturedClaim.includes('John Doe'), 'Patient name must be scrubbed before AI dispatch');
    assert.equal(data.sources.who.length, 1);
    assert.equal(data.sources.pubmed.length, 1);
  });

  test('POST /api/verify validates missing, short, and invalid-mime inputs', async () => {
    const emptyRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(emptyRes.status, 400);
    assert.equal((await emptyRes.json()).code, 'EMPTY_CLAIM');

    const shortRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claim: 'Too short' }),
    });
    assert.equal(shortRes.status, 400);
    assert.equal((await shortRes.json()).code, 'CLAIM_TOO_SHORT');

    const form = new FormData();
    form.append('image', new Blob(['<svg></svg>'], { type: 'image/svg+xml' }), 'bad.svg');
    const badMimeRes = await fetch(`${baseUrl}/api/verify`, { method: 'POST', body: form });
    assert.equal(badMimeRes.status, 400);
    assert.equal((await badMimeRes.json()).code, 'INVALID_FILE_FORMAT');

    const tooLongRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claim: 'a'.repeat(5001) }),
    });
    assert.equal(tooLongRes.status, 400);
    assert.equal((await tooLongRes.json()).code, 'CLAIM_TOO_LONG');
  });

  test('POST /api/generic/analyze returns drug report and validates coordinates/input', async () => {
    const okRes = await fetch(`${baseUrl}/api/generic/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandSearch: 'Crocin', latitude: '12.9716', longitude: '77.5946' }),
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.success, true);
    assert.equal(okData.report.genericName, 'Paracetamol');
    assert.equal(okData.pharmacies.length, 1);

    const badCoordRes = await fetch(`${baseUrl}/api/generic/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandSearch: 'Crocin', latitude: '999', longitude: '77.5' }),
    });
    assert.equal(badCoordRes.status, 400);
    assert.equal((await badCoordRes.json()).code, 'INVALID_COORDINATES');

    const missingRes = await fetch(`${baseUrl}/api/generic/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingRes.status, 400);
    assert.equal((await missingRes.json()).code, 'MISSING_INPUT');

    const longBrandRes = await fetch(`${baseUrl}/api/generic/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandSearch: 'a'.repeat(301) }),
    });
    assert.equal(longBrandRes.status, 400);
    assert.equal((await longBrandRes.json()).code, 'INPUT_TOO_LONG');

    // Valid PNG magic bytes without imageConsent must be rejected with 400 IMAGE_CONSENT_REQUIRED
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const verifyNoConsent = new FormData();
    verifyNoConsent.append('image', new Blob([pngBytes], { type: 'image/png' }), 'test.png');
    const vncRes = await fetch(`${baseUrl}/api/verify`, { method: 'POST', body: verifyNoConsent });
    assert.equal(vncRes.status, 400);
    assert.equal((await vncRes.json()).code, 'IMAGE_CONSENT_REQUIRED');

    const genericNoConsent = new FormData();
    genericNoConsent.append('image', new Blob([pngBytes], { type: 'image/png' }), 'rx.png');
    const gncRes = await fetch(`${baseUrl}/api/generic/analyze`, { method: 'POST', body: genericNoConsent });
    assert.equal(gncRes.status, 400);
    assert.equal((await gncRes.json()).code, 'IMAGE_CONSENT_REQUIRED');
  });

  test('GET /api/generic/location resolves place name and validates coordinates', async () => {
    const okRes = await fetch(`${baseUrl}/api/generic/location?lat=12.9716&lng=77.5946`);
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.success, true);
    assert.equal(okData.locationName, 'Bengaluru, Karnataka');

    const badRes = await fetch(`${baseUrl}/api/generic/location?lat=invalid&lng=77.5`);
    assert.equal(badRes.status, 400);
    assert.equal((await badRes.json()).code, 'INVALID_COORDINATES');
  });

  test('POST /api/generic/chat routes pharmacy lookup, follow-up question, and medicine search cleanly', async () => {
    assert.equal(isPharmacyIntent('pharmacy near me'), true);
    assert.equal(isPharmacyIntent('where can I buy this generic'), true);
    assert.equal(isPharmacyIntent('can I take Bedom-200 with milk?'), false);

    // Pharmacy intent without coordinates prompts for location instead of returning "Not applicable"
    const pharmNoLoc = await (await fetch(`${baseUrl}/api/generic/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'pharmacy near me' }),
    })).json();
    assert.equal(pharmNoLoc.success, true);
    assert.equal(pharmNoLoc.intent, 'pharmacy_lookup');
    assert.equal(pharmNoLoc.needsLocation, true);

    // Pharmacy intent with coordinates returns sorted nearby shops
    const pharmWithLoc = await (await fetch(`${baseUrl}/api/generic/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'pharmacy near me', latitude: 12.9716, longitude: 77.5946 }),
    })).json();
    assert.equal(pharmWithLoc.intent, 'pharmacy_lookup');
    assert.equal(pharmWithLoc.needsLocation, false);
    assert.equal(pharmWithLoc.pharmacies.length, 1);

    // Follow-up question returns grounded plain-English answer + keyPoints + warnings
    const followup = await (await fetch(`${baseUrl}/api/generic/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Can I take this after food?',
        context: { brandName: 'Bedom-200', genericName: 'Cefpodoxime Proxetil' },
      }),
    })).json();
    assert.equal(followup.intent, 'followup_question');
    assert.ok(followup.answer.includes('stomach upset'));
    assert.equal(followup.keyPoints.length, 2);

    // New medicine search returns full medicine report
    const switchMed = await (await fetch(`${baseUrl}/api/generic/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'What is the generic for Dolo 650?' }),
    })).json();
    assert.equal(switchMed.intent, 'medicine_search');
    assert.equal(switchMed.report.genericName, 'Paracetamol');

    // Oversized message rejected upfront
    const tooLong = await fetch(`${baseUrl}/api/generic/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'a'.repeat(501) }),
    });
    assert.equal(tooLong.status, 400);
    assert.equal((await tooLong.json()).code, 'INPUT_TOO_LONG');
  });
});

// ==========================================
// 6. Full Express App & Auth/History Smoke Checks
// ==========================================
test.describe('Full App & Auth/History Route Smoke Checks', () => {
  let server;
  let baseUrl;
  let dbHealthy = true;
  let mockHistoryItems = [];
  let userPoints = 0;
  let mockPrismaRef = null;

  test.before(async () => {
    resetAllCircuitBreakers();

    const mockPrisma = {
      $connect: async () => {},
      $disconnect: async () => {},
      $queryRaw: async () => {
        if (!dbHealthy) throw new Error('DB connection refused');
        return [{ '?column?': 1 }];
      },
      user: {
        findUnique: async ({ where }) => {
          if (where.id === 'user-1' || where.email === 'clinician@medverify.test') {
            return {
              id: 'user-1',
              name: 'Dr. Test',
              email: 'clinician@medverify.test',
              points: userPoints,
              picture: 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?w=120',
              createdAt: new Date().toISOString(),
            };
          }
          if (where.id === 'user-2' || where.email === 'other@medverify.test') {
            return {
              id: 'user-2',
              name: 'Other User',
              email: 'other@medverify.test',
              points: 0,
              picture: null,
              createdAt: new Date().toISOString(),
            };
          }
          return null;
        },
        update: async ({ where, data }) => {
          if (data?.points?.increment) userPoints += data.points.increment;
          return {
            id: where?.id || 'user-1',
            name: data?.name ?? 'Dr. Test',
            email: 'clinician@medverify.test',
            points: userPoints,
            picture: Object.prototype.hasOwnProperty.call(data || {}, 'picture')
              ? data.picture
              : 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?w=120',
            createdAt: new Date().toISOString(),
          };
        },
        create: async ({ data }) => ({
          id: `user-new-${Date.now()}`,
          ...data,
          picture: null,
          createdAt: new Date().toISOString(),
        }),
        delete: async ({ where }) => {
          mockHistoryItems = mockHistoryItems.filter((h) => h.userId !== where.id);
          for (const [sid, srow] of mockPrisma.session._store.entries()) {
            if (srow.userId === where.id) mockPrisma.session._store.delete(sid);
          }
          return { id: where.id };
        },
      },
      history: {
        findMany: async ({ where } = {}) =>
          where?.userId ? mockHistoryItems.filter((h) => h.userId === where.userId) : mockHistoryItems,
        count: async ({ where } = {}) =>
          where?.userId ? mockHistoryItems.filter((h) => h.userId === where.userId).length : mockHistoryItems.length,
        create: async ({ data }) => {
          const created = { id: `hist-${mockHistoryItems.length + 1}`, ...data };
          mockHistoryItems.unshift(created);
          return created;
        },
        findFirst: async ({ where } = {}) =>
          mockHistoryItems.find(
            (h) =>
              (!where?.id || h.id === where.id) &&
              (!where?.userId || h.userId === where.userId) &&
              (!where?.claim || h.claim === where.claim)
          ) || null,
        delete: async ({ where }) => {
          mockHistoryItems = mockHistoryItems.filter((h) => h.id !== where.id);
          return { id: where.id };
        },
        deleteMany: async ({ where } = {}) => {
          const before = mockHistoryItems.length;
          mockHistoryItems = mockHistoryItems.filter((h) => {
            if (where?.id && typeof where.id === 'string' && h.id === where.id && (!where.userId || h.userId === where.userId)) {
              return false;
            }
            if (where?.id?.in && where.id.in.includes(h.id) && (!where.userId || h.userId === where.userId)) {
              return false;
            }
            return true;
          });
          return { count: before - mockHistoryItems.length };
        },
      },
      otp: {
        _store: new Map(),
        async findUnique({ where } = {}) {
          return this._store.get(where?.email) || null;
        },
        async upsert({ where, update, create } = {}) {
          const existing = this._store.get(where?.email);
          const next = existing ? { ...existing, ...update } : { ...create, createdAt: create?.createdAt || new Date() };
          this._store.set(where?.email, next);
          return next;
        },
        async deleteMany({ where } = {}) {
          let count = 0;
          for (const [k, v] of this._store.entries()) {
            const expiredMatch = where?.expiresAt?.lt && v.expiresAt < where.expiresAt.lt;
            const idMatch = where?.id && v.id === where.id;
            const emailOtpMatch = where?.email && v.email === where.email && (!where.otp || v.otp === where.otp);
            if (expiredMatch || idMatch || emailOtpMatch) {
              this._store.delete(k);
              count += 1;
            }
          }
          return { count };
        },
      },
      session: {
        _store: new Map(),
        async create({ data }) {
          const row = { ...data, createdAt: data.createdAt || new Date(), lastSeenAt: data.lastSeenAt || new Date(), revokedAt: null };
          this._store.set(row.id, row);
          return row;
        },
        async findUnique({ where }) {
          return this._store.get(where?.id) || null;
        },
        async findMany({ where } = {}) {
          const rows = [];
          for (const row of this._store.values()) {
            if (where?.userId && row.userId !== where.userId) continue;
            if (where?.revokedAt === null && row.revokedAt !== null) continue;
            if (where?.expiresAt?.gt && !(row.expiresAt > where.expiresAt.gt)) continue;
            rows.push(row);
          }
          return rows.sort((a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt));
        },
        async update({ where, data }) {
          const row = this._store.get(where?.id);
          if (!row) throw new Error('Not found');
          const next = { ...row, ...data };
          this._store.set(where.id, next);
          return next;
        },
        async updateMany({ where, data }) {
          let count = 0;
          for (const [id, row] of this._store.entries()) {
            if (where?.id && typeof where.id === 'string' && row.id !== where.id) continue;
            if (where?.id?.not && row.id === where.id.not) continue;
            if (where?.userId && row.userId !== where.userId) continue;
            if (where?.revokedAt === null && row.revokedAt !== null) continue;
            this._store.set(id, { ...row, ...data });
            count += 1;
          }
          return { count };
        },
        async deleteMany({ where } = {}) {
          let count = 0;
          const clauses = Array.isArray(where?.OR) ? where.OR : [];
          for (const [id, row] of this._store.entries()) {
            const matched = clauses.some((c) => {
              if (c.expiresAt?.lt && row.expiresAt && new Date(row.expiresAt) < c.expiresAt.lt) return true;
              if (c.revokedAt?.lt && row.revokedAt && new Date(row.revokedAt) < c.revokedAt.lt) return true;
              return false;
            });
            if (matched) {
              this._store.delete(id);
              count += 1;
            }
          }
          return { count };
        },
      },
      auditLog: {
        _rows: [],
        async findFirst() {
          return this._rows.length > 0 ? { entryHash: this._rows[this._rows.length - 1].entryHash } : null;
        },
        async count({ where } = {}) {
          return this._rows.filter((row) => {
            if (where?.userId && row.userId !== where.userId) return false;
            if (where?.action && row.action !== where.action) return false;
            if (where?.createdAt?.gt && new Date(row.createdAt || Date.now()) <= where.createdAt.gt) return false;
            if (where?.metadata?.path?.[0] === 'pointsAwarded' && where.metadata.gt !== undefined) {
              const pts = row.metadata?.pointsAwarded ?? 0;
              if (!(pts > where.metadata.gt)) return false;
            }
            return true;
          }).length;
        },
        async create({ data }) {
          const row = { id: `audit-${this._rows.length + 1}`, createdAt: new Date(), ...data };
          this._rows.push(row);
          return row;
        },
      },
    };
    mockPrisma.$transaction = async (callback) => callback(mockPrisma);
    mockPrismaRef = mockPrisma;

    setModuleMock('../prisma/client.js', {
      prisma: mockPrisma,
      disconnectPrisma: async () => {},
    });
    setModuleMock('../config/db.js', {
      connectDB: async () => dbHealthy,
      ensureDbConnected: async () => dbHealthy,
      checkDbHealth: async () =>
        dbHealthy
          ? { status: 'healthy', latencyMs: 1, timestamp: new Date().toISOString() }
          : { status: 'unhealthy', error: 'Mock DB offline', timestamp: new Date().toISOString() },
      prisma: mockPrisma,
    });
    let sendOtpImpl = async () => true;
    setModuleMock('../services/emailService.js', {
      sendWelcomeEmail: async () => true,
      sendOtpEmail: (...args) => sendOtpImpl(...args),
      sendContactEmail: async () => true,
    });
    // Expose hook for tests that simulate SMTP failure
    global.__setMockSendOtp = (fn) => { sendOtpImpl = fn; };

    // Clear modules that transitively imported prisma/db before mocks were installed
    for (const rel of ['../utils/auditLog.js', '../routes/auth.js', '../routes/verify.js', '../routes/history.js', '../index.js']) {
      delete require.cache[require.resolve(path.resolve(__dirname, rel))];
    }

    const app = require('../index');
    ({ server, baseUrl } = await startServer(app));
  });

  test.after(async () => {
    resetAllCircuitBreakers();
    await stopServer(server);
  });

  test('GET /health reflects DB health and GET /api lists endpoints', async () => {
    dbHealthy = true;
    const okRes = await fetch(`${baseUrl}/health`);
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.status, 'ok');
    assert.equal(okData.dependencies.database.status, 'healthy');

    dbHealthy = false;
    const degradedRes = await fetch(`${baseUrl}/health`);
    assert.equal(degradedRes.status, 503);
    assert.equal((await degradedRes.json()).status, 'degraded');
    dbHealthy = true;

    const apiRes = await fetch(`${baseUrl}/api`);
    assert.equal(apiRes.status, 200);
    const apiData = await apiRes.json();
    assert.equal(apiData.name, 'Med-Verify API');
    assert.ok(apiData.endpoints.verify);
    assert.ok(apiData.endpoints.generic.location);

    const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    assert.equal((await notFoundRes.json()).code, 'NOT_FOUND');

    // Scanner / unmatched 404 paths must collapse into a single UNMATCHED latency bucket
    const probeHealth = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(probeHealth.metrics.latency['GET /api/does-not-exist'], undefined);
    assert.ok(probeHealth.metrics.latency['GET UNMATCHED']?.count >= 1);
  });

  test('protected /api/auth/me and /api/history enforce JWT and persist mocked records', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/history`);
    assert.equal(unauthRes.status, 401);

    const jwt = require('jsonwebtoken');
    const missingJtiToken = jwt.sign(
      { id: 'user-1', email: 'clinician@medverify.test', name: 'Dr. Test' },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' }
    );
    const missingJtiRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${missingJtiToken}` },
    });
    assert.equal(missingJtiRes.status, 401);
    assert.equal((await missingJtiRes.json()).code, 'INVALID_TOKEN');

    const token = issueTestJwt(mockPrismaRef.session._store, {
      id: 'user-1',
      email: 'clinician@medverify.test',
      name: 'Dr. Test',
    });
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers });
    assert.equal(meRes.status, 200);
    assert.equal((await meRes.json()).user.email, 'clinician@medverify.test');

    const saveRes = await fetch(`${baseUrl}/api/history`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        report: {
          claim: 'Statins lower LDL cholesterol',
          verdict: { verdict: 'TRUE', confidence: 95 },
          confidence: '95',
          synthesis: 'Well-established clinical evidence.',
          sources: [],
        },
      }),
    });
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.pointsAwarded, 15);
    assert.equal(saveData.newTotalPoints, 15);

    const listRes = await fetch(`${baseUrl}/api/history`, { headers });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.history.length, 1);

    const delRes = await fetch(`${baseUrl}/api/history/${saveData.report.id}`, { method: 'DELETE', headers });
    assert.equal(delRes.status, 200);

    const delMissingRes = await fetch(`${baseUrl}/api/history/missing-id`, { method: 'DELETE', headers });
    assert.equal(delMissingRes.status, 404);

    const badIdRes = await fetch(`${baseUrl}/api/history/bad$id!`, { headers });
    assert.equal(badIdRes.status, 400);
    assert.equal((await badIdRes.json()).code, 'INVALID_REPORT_ID');
  });

  test('supports X-Request-Id tracing, p95 metrics, pagination, idempotency keys, and HttpOnly cookie auth', async () => {
    const { TtlCache } = require('../utils/ttlCache');
    const cache = new TtlCache({ maxEntries: 2, defaultTtlMs: 10000 });
    cache.set('a', 1);
    cache.set('b', 2);
    assert.equal(cache.get('a'), 1); // refreshes 'a'
    cache.set('c', 3); // evicts 'b'
    assert.equal(cache.get('b'), undefined);
    assert.equal(cache.get('a'), 1);

    // X-Request-Id forwarded & echoed, /health exposes latency p50/p95
    const healthRes = await fetch(`${baseUrl}/health`, {
      headers: { 'X-Request-Id': 'trace-test-123' },
    });
    assert.equal(healthRes.headers.get('x-request-id'), 'trace-test-123');
    const healthData = await healthRes.json();
    assert.ok(healthData.metrics && typeof healthData.metrics.latency === 'object');

    // Cookie auth works on /api/auth/me and /api/auth/logout clears cookie
    const token = issueTestJwt(mockPrismaRef.session._store, {
      id: 'user-1',
      email: 'clinician@medverify.test',
      name: 'Dr. Test',
    });
    const cookieRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `mv_token=${encodeURIComponent(token)}` },
    });
    assert.equal(cookieRes.status, 200);

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));

    // Idempotency-Key replays response without duplicate save
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'save-once-key-1',
    };
    const body = JSON.stringify({
      report: {
        claim: 'Vitamin D supports bone mineralization',
        verdict: { verdict: 'TRUE', confidence: 92 },
        sources: [],
      },
    });
    const first = await (await fetch(`${baseUrl}/api/history`, { method: 'POST', headers: authHeaders, body })).json();
    const second = await (await fetch(`${baseUrl}/api/history`, { method: 'POST', headers: authHeaders, body })).json();
    assert.equal(first.success, true);
    assert.equal(second.idempotentReplay, true);
    assert.equal(second.report.id, first.report.id);

    // Paginated GET /api/history
    const pageRes = await fetch(`${baseUrl}/api/history?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pageRes.status, 200);
    const pageData = await pageRes.json();
    assert.equal(pageData.pagination.page, 1);
    assert.equal(pageData.pagination.limit, 5);
    assert.ok(pageData.pagination.total >= 1);
  });

  test('supports Argon2id hashing, legacy bcrypt rehash detection, RBAC, traceparent, and async jobQueue', async () => {
    const { hashPassword, verifyPassword, needsRehash, isArgon2Hash } = require('../utils/passwordHash');
    const bcrypt = require('bcryptjs');
    const hash = await hashPassword('StrongPass!2026');
    assert.equal(isArgon2Hash(hash), true);
    assert.equal(await verifyPassword('StrongPass!2026', hash), true);
    assert.equal(await verifyPassword('WrongPass', hash), false);
    assert.equal(needsRehash(hash), false);

    const legacyHash = await bcrypt.hash('OldPass!123', 4);
    assert.equal(await verifyPassword('OldPass!123', legacyHash), true);
    assert.equal(needsRehash(legacyHash), true);

    // W3C OpenTelemetry traceparent propagation
    const inboundTrace = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    const traceRes = await fetch(`${baseUrl}/health`, { headers: { traceparent: inboundTrace } });
    const outTrace = traceRes.headers.get('traceparent') || '';
    assert.ok(outTrace.startsWith('00-4bf92f3577b34da6a3ce929d0e0e4736-'));
    assert.notEqual(outTrace, inboundTrace); // fresh spanId per hop

    // RBAC: regular USER gets 403, ADMIN gets 200
    const userToken = issueTestJwt(mockPrismaRef.session._store, {
      id: 'user-1',
      email: 'clinician@medverify.test',
      name: 'Dr. Test',
    });
    const denyRes = await fetch(`${baseUrl}/api/admin/metrics`, { headers: { Authorization: `Bearer ${userToken}` } });
    assert.equal(denyRes.status, 403);

    process.env.ADMIN_EMAILS = 'clinician@medverify.test';
    try {
      const allowRes = await fetch(`${baseUrl}/api/admin/metrics`, { headers: { Authorization: `Bearer ${userToken}` } });
      assert.equal(allowRes.status, 200);
      const adminData = await allowRes.json();
      assert.equal(adminData.metrics.passwordHashAlgorithm, 'argon2id');
    } finally {
      delete process.env.ADMIN_EMAILS;
    }

    // Async JobQueue retries once then completes
    const { JobQueue } = require('../utils/jobQueue');
    const q = new JobQueue({ concurrency: 1, maxRetries: 2 });
    let tries = 0;
    const jid = q.enqueue('test', async () => {
      tries += 1;
      if (tries === 1) throw new Error('transient');
      return { ok: true };
    });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 25));
      if (q.get(jid).status === 'completed') break;
    }
    assert.equal(q.get(jid).status, 'completed');
    assert.equal(tries, 2);
  });

  test('enforces /api/verify/async auth, ownership, quota, max claim length, protects active jobs during pruning, and keeps login error uniform', async () => {
    const ownerToken = issueTestJwt(mockPrismaRef.session._store, {
      id: 'user-1',
      email: 'clinician@medverify.test',
      name: 'Dr. Test',
    });
    const otherToken = issueTestJwt(mockPrismaRef.session._store, {
      id: 'user-2',
      email: 'other@medverify.test',
      name: 'Other',
    });

    // 1. /api/verify/async requires auth and rejects oversized claims (> 5000 chars)
    const unauthAsync = await fetch(`${baseUrl}/api/verify/async`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claim: 'Regular exercise lowers blood pressure.' }),
    });
    assert.equal(unauthAsync.status, 401);

    const oversizedRes = await fetch(`${baseUrl}/api/verify/async`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ claim: 'a'.repeat(5001) }),
    });
    assert.equal(oversizedRes.status, 400);
    const oversizedData = await oversizedRes.json();
    assert.equal(oversizedData.code, 'CLAIM_TOO_LONG');

    // Job ownership enforced on GET /api/jobs/:jobId
    const enqueueRes = await fetch(`${baseUrl}/api/verify/async`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ claim: 'Metformin lowers fasting glucose in type 2 diabetes.' }),
    });
    assert.equal(enqueueRes.status, 202);
    const { jobId } = await enqueueRes.json();
    const otherJobRes = await fetch(`${baseUrl}/api/jobs/${jobId}`, { headers: { Authorization: `Bearer ${otherToken}` } });
    assert.equal(otherJobRes.status, 404);
    let ownJobData = null;
    for (let i = 0; i < 40; i++) {
      const ownJobRes = await fetch(`${baseUrl}/api/jobs/${jobId}`, { headers: { Authorization: `Bearer ${ownerToken}` } });
      assert.equal(ownJobRes.status, 200);
      ownJobData = await ownJobRes.json();
      if (ownJobData.job?.status === 'completed' || ownJobData.job?.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(ownJobData.job.status, 'completed');
    assert.ok(ownJobData.job.result?.sources, 'verify/async job result must include sources');

    // 2. JobQueue._prune() never evicts queued/running jobs when full
    const { JobQueue } = require('../utils/jobQueue');
    const q = new JobQueue({ concurrency: 1, maxJobs: 2 });
    let releaseFirst;
    const gate = new Promise((resolve) => { releaseFirst = resolve; });
    const firstId = q.enqueue('slow', () => gate);
    const secondId = q.enqueue('queued-2', async () => 'done-2');
    const thirdId = q.enqueue('queued-3', async () => 'done-3');
    assert.ok(q.get(firstId), 'Active running job must not be evicted');
    assert.ok(q.get(secondId), 'Queued job must not be evicted');
    assert.ok(q.get(thirdId), 'New job must be tracked');
    releaseFirst('done-1');
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 15));
      if (q.get(thirdId)?.status === 'completed') break;
    }
    assert.equal(q.get(firstId).status, 'completed');
    assert.equal(q.get(thirdId).status, 'completed');

    // 3. POST /api/auth/login returns uniform 401 INVALID_CREDENTIALS for missing account (with dummy hash timing guard)
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nonexistent@medverify.test', password: 'SomePassword123!' }),
    });
    assert.equal(loginRes.status, 401);
    const loginData = await loginRes.json();
    assert.equal(loginData.code, 'INVALID_CREDENTIALS');
    assert.equal(loginData.error, 'Invalid email or password');

    // 4. POST /api/auth/send-otp enforces 60s TTL, 60s per-email resend cooldown, and omits isNewUser
    const beforeOtpMs = Date.now();
    const firstOtpRes = await fetch(`${baseUrl}/api/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cooldown-test@medverify.test' }),
    });
    assert.equal(firstOtpRes.status, 200);
    const firstOtpData = await firstOtpRes.json();
    assert.equal('isNewUser' in firstOtpData, false, 'send-otp must not leak isNewUser');
    assert.equal(firstOtpData.expiresInSeconds, 60);
    const { prisma: otpPrisma } = require('../prisma/client');
    const savedOtp = await otpPrisma.otp.findUnique({ where: { email: 'cooldown-test@medverify.test' } });
    const ttlDeltaMs = new Date(savedOtp.expiresAt).getTime() - beforeOtpMs;
    assert.ok(ttlDeltaMs >= 55_000 && ttlDeltaMs <= 65_000, `Expected ~60s OTP TTL, got ${ttlDeltaMs}ms`);
    const secondOtpRes = await fetch(`${baseUrl}/api/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cooldown-test@medverify.test' }),
    });
    assert.equal(secondOtpRes.status, 429);
    assert.ok(Number(secondOtpRes.headers.get('retry-after')) >= 1);
    assert.equal((await secondOtpRes.json()).code, 'OTP_COOLDOWN');
  });

  test('supports uniform register 202, session revocation, singleflight ttlCache, hash-chained audit logs, and GET /api/history/:id', async () => {
    const { TtlCache } = require('../utils/ttlCache');
    const { writeAuditLog, verifyAuditChain } = require('../utils/auditLog');
    const { hashPassword } = require('../utils/passwordHash');

    // 1. TtlCache singleflight coalescing + jitter clamping
    const sfCache = new TtlCache({ maxEntries: 10, defaultTtlMs: 5000, jitterRatio: 0.1 });
    let loads = 0;
    const loader = async () => {
      loads += 1;
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true };
    };
    const [r1, r2, r3] = await Promise.all([
      sfCache.getOrLoad('k1', loader),
      sfCache.getOrLoad('k1', loader),
      sfCache.getOrLoad('k1', loader),
    ]);
    assert.equal(loads, 1, 'Concurrent getOrLoad calls must coalesce into one load');
    assert.deepEqual(r1, { ok: true });
    assert.deepEqual(r2, r3);

    // 2. Uniform 202 on POST /api/auth/register for new & duplicate emails
    const regNew = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'New User', email: 'newuser@medverify.test', password: 'StrongPassword!99' }),
    });
    assert.equal(regNew.status, 202);
    const regDup = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dup User', email: 'clinician@medverify.test', password: 'StrongPassword!99' }),
    });
    assert.equal(regDup.status, 202);
    const newData = await regNew.json();
    const dupData = await regDup.json();
    assert.equal(newData.message, dupData.message);
    assert.equal(newData.token, undefined);
    assert.equal(dupData.token, undefined);

    // 3. Server-side session listing & immediate revocation on DELETE /api/auth/sessions/:id
    const { prisma } = require('../prisma/client');
    const pwHash = await hashPassword('ClinicianPass!2026');
    const origFindUnique = prisma.user.findUnique;
    prisma.user.findUnique = async ({ where }) => {
      if (where?.email === 'clinician@medverify.test' || where?.id === 'user-1') {
        return { id: 'user-1', name: 'Dr. Test', email: 'clinician@medverify.test', passwordHash: pwHash, points: 0, picture: null };
      }
      return origFindUnique({ where });
    };
    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 Chrome/130 Windows' },
        body: JSON.stringify({ email: 'clinician@medverify.test', password: 'ClinicianPass!2026' }),
      });
      assert.equal(loginRes.status, 200);
      const loginBody = await loginRes.json();
      assert.equal(loginBody.token, undefined, 'login must not return raw JWT in JSON body');
      const token = extractCookieToken(loginRes);
      assert.ok(token, 'login must set HttpOnly mv_token cookie');
      const authHeaders = { Authorization: `Bearer ${token}` };

      const sessionsRes = await fetch(`${baseUrl}/api/auth/sessions`, { headers: authHeaders });
      assert.equal(sessionsRes.status, 200);
      const { sessions } = await sessionsRes.json();
      assert.ok(sessions.some((s) => s.isCurrent === true));
      const currentSession = sessions.find((s) => s.isCurrent);

      const revokeRes = await fetch(`${baseUrl}/api/auth/sessions/${currentSession.id}`, { method: 'DELETE', headers: authHeaders });
      assert.equal(revokeRes.status, 200);

      // M8: /auth/sessions/:sessionId normalizes to a single telemetry bucket
      const metricsHealth = await (await fetch(`${baseUrl}/health`)).json();
      assert.ok(metricsHealth.metrics.latency['DELETE /api/auth/sessions/:sessionId']?.count >= 1);
      assert.equal(metricsHealth.metrics.latency[`DELETE /api/auth/sessions/${currentSession.id}`], undefined);

      const meAfterRevoke = await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders });
      assert.equal(meAfterRevoke.status, 401, 'Revoked session JWT must be rejected immediately');

      // 4. GET /api/history/:id permalink
      const permToken = issueTestJwt(mockPrismaRef.session._store, {
        id: 'user-1',
        email: 'clinician@medverify.test',
        name: 'Dr. Test',
      });
      const createdSave = await (await fetch(`${baseUrl}/api/history`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${permToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ report: { claim: 'Regular sleep supports immune function', verdict: { verdict: 'TRUE', confidence: 90 }, sources: [] } }),
      })).json();
      const permRes = await fetch(`${baseUrl}/api/history/${createdSave.report.id}`, { headers: { Authorization: `Bearer ${permToken}` } });
      assert.equal(permRes.status, 200);
      assert.equal((await permRes.json()).report.id, createdSave.report.id);
      const permMissing = await fetch(`${baseUrl}/api/history/nonexistent-id`, { headers: { Authorization: `Bearer ${permToken}` } });
      assert.equal(permMissing.status, 404);

      // M6: 24h point award cap stops farming after 10 awards
      const priorRows = prisma.auditLog._rows.slice();
      for (let i = 0; i < 10; i++) {
        prisma.auditLog._rows.push({
          id: `cap-seed-${i}`,
          userId: 'user-1',
          action: 'history.save',
          createdAt: new Date(),
          metadata: { pointsAwarded: 15 },
        });
      }
      const cappedSave = await (await fetch(`${baseUrl}/api/history`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${permToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ report: { claim: 'Unique capped claim number eleven', verdict: { verdict: 'TRUE', confidence: 80 }, sources: [] } }),
      })).json();
      assert.equal(cappedSave.pointsAwarded, 0, 'Point award must be capped at 10 awards per 24h');
      prisma.auditLog._rows = priorRows;
    } finally {
      prisma.user.findUnique = origFindUnique;
    }

    // 5. Hash-chained AuditLog verification & tamper detection (isolated from async background logs)
    await new Promise((r) => setTimeout(r, 30));
    prisma.auditLog._rows = [];
    await writeAuditLog({ userId: 'user-1', action: 'test.one', resource: 'system', metadata: { b: 2, a: 1 } });
    await writeAuditLog({ userId: 'user-1', action: 'test.two', resource: 'system', metadata: { ok: true } });
    const rows = prisma.auditLog._rows;
    assert.equal(rows.length, 2);
    assert.equal(verifyAuditChain(rows).valid, true);
    const tampered = rows.map((r, i) => (i === 0 ? { ...r, action: 'tampered' } : r));
    assert.equal(verifyAuditChain(tampered).valid, false);
    assert.equal(verifyAuditChain(tampered).brokenIndex, 0);
  });

  test('PATCH /api/auth/profile updates name/cartoon avatar/WebP data URI and rejects unsafe picture inputs', async () => {
    const authHeaders = {
      Authorization: `Bearer ${issueTestJwt(mockPrismaRef.session._store, {
        id: 'user-1',
        email: 'clinician@medverify.test',
        name: 'Dr. Test',
      })}`,
      'Content-Type': 'application/json',
    };

    // Unauthenticated rejected
    const unauth = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Hacker' }),
    });
    assert.equal(unauth.status, 401);

    // Valid cartoon avatar + name
    const okCartoon = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Dr. Aditya', picture: '/avatars/avatar-doc-mint.svg' }),
    });
    assert.equal(okCartoon.status, 200);
    const cartoonData = await okCartoon.json();
    assert.equal(cartoonData.user.name, 'Dr. Aditya');
    assert.equal(cartoonData.user.picture, '/avatars/avatar-doc-mint.svg');

    // Valid small WebP base64 data URI
    const sampleWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const okUpload = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ picture: sampleWebp }),
    });
    assert.equal(okUpload.status, 200);
    assert.equal((await okUpload.json()).user.picture, sampleWebp);

    // Reject SVG data URI (XSS vector) and arbitrary external URL
    const badSvg = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ picture: 'data:image/svg+xml;base64,PHN2Zz4=' }),
    });
    assert.equal(badSvg.status, 400);
    assert.equal((await badSvg.json()).code, 'INVALID_PICTURE');

    const badUrl = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ picture: 'https://evil.example/tracker.png' }),
    });
    assert.equal(badUrl.status, 400);
    assert.equal((await badUrl.json()).code, 'INVALID_PICTURE');

    const badName = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ name: '   ' }),
    });
    assert.equal(badName.status, 400);
    assert.equal((await badName.json()).code, 'INVALID_NAME');
  });

  test('allows PATCH in CORS preflight, lists new /api endpoints, rolls back OTP on SMTP failure, and fails fast on session DB error', async () => {
    // 1. CORS preflight allows PATCH
    const corsRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'PATCH',
      },
    });
    assert.ok([200, 204].includes(corsRes.status));
    const allowMethods = corsRes.headers.get('access-control-allow-methods') || '';
    assert.ok(allowMethods.includes('PATCH'), `Expected PATCH in CORS methods, got: ${allowMethods}`);

    // 2. /api lists newly added profile, sessions, verifyAsync, and admin endpoints
    const apiData = await (await fetch(`${baseUrl}/api`)).json();
    assert.equal(apiData.endpoints.auth.profile, 'PATCH /api/auth/profile');
    assert.equal(apiData.endpoints.auth.sessions, 'GET /api/auth/sessions');
    assert.equal(apiData.endpoints.verifyAsync, 'POST /api/verify/async');
    assert.equal(apiData.endpoints.admin.metrics, 'GET /api/admin/metrics');

    // 3. send-otp rolls back stored OTP row when SMTP delivery fails
    const { prisma } = require('../prisma/client');
    global.__setMockSendOtp(async () => false);
    try {
      const failRes = await fetch(`${baseUrl}/api/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'smtp-fail@medverify.test' }),
      });
      assert.equal(failRes.status, 500);
      const leftover = await prisma.otp.findUnique({ where: { email: 'smtp-fail@medverify.test' } });
      assert.equal(leftover, null, 'OTP row must be rolled back on failed SMTP send');
    } finally {
      global.__setMockSendOtp(async () => true);
    }

    // 4. login fails fast (no JWT/cookie issued) if session persistence throws
    const { hashPassword } = require('../utils/passwordHash');
    const pwHash = await hashPassword('ClinicianPass!2026');
    const origFindUnique = prisma.user.findUnique;
    const origSessionCreate = prisma.session.create;
    prisma.user.findUnique = async ({ where }) =>
      where?.email === 'clinician@medverify.test'
        ? { id: 'user-1', name: 'Dr. Test', email: 'clinician@medverify.test', passwordHash: pwHash, points: 0, picture: null }
        : origFindUnique({ where });
    prisma.session.create = async () => {
      throw new Error('DB insert failed');
    };
    try {
      const failLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'clinician@medverify.test', password: 'ClinicianPass!2026' }),
      });
      assert.equal(failLogin.status, 500);
      assert.equal(failLogin.headers.get('set-cookie'), null);
      const body = await failLogin.json();
      assert.equal(body.token, undefined);
    } finally {
      prisma.user.findUnique = origFindUnique;
      prisma.session.create = origSessionCreate;
    }
  });

  test('H4 & M9: Google link clears passwordHash on unverified account and cleanupExpiredSessions deletes stale rows', async () => {
    const { prisma } = require('../prisma/client');
    const { cleanupExpiredSessions } = require('../routes/auth');
    const origFindUnique = prisma.user.findUnique;
    const origUpdate = prisma.user.update;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevMockAuth = process.env.ALLOW_MOCK_AUTH;
    let capturedUpdateData = null;

    prisma.user.findUnique = async ({ where }) =>
      where?.email === 'victim@medverify.test'
        ? {
            id: 'user-unverified',
            name: 'Pre-Registered',
            email: 'victim@medverify.test',
            passwordHash: 'attacker-hash',
            googleId: null,
            emailVerified: false,
            points: 0,
            picture: null,
          }
        : origFindUnique({ where });
    prisma.user.update = async ({ where, data }) => {
      capturedUpdateData = data;
      return {
        id: where.id,
        name: 'Real Owner',
        email: 'victim@medverify.test',
        googleId: data.googleId,
        emailVerified: data.emailVerified,
        passwordHash: data.passwordHash,
        points: 0,
        picture: null,
      };
    };

    prisma.session._store.set('sess-prelink-attacker', {
      id: 'sess-prelink-attacker',
      userId: 'user-unverified',
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
    });

    process.env.NODE_ENV = 'development';
    process.env.ALLOW_MOCK_AUTH = 'true';
    try {
      const linkRes = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mockProfile: {
            id: 'google-sub-real',
            email: 'victim@medverify.test',
            name: 'Real Owner',
            picture: 'https://evil.example/untrusted.png',
          },
        }),
      });
      assert.equal(linkRes.status, 200);
      const linkBody = await linkRes.json();
      assert.equal(linkBody.token, undefined, 'Google auth must not return raw JWT in JSON body');
      assert.ok(extractCookieToken(linkRes), 'Google auth must set HttpOnly mv_token cookie');
      assert.equal(capturedUpdateData?.passwordHash, null, 'Linking Google to unverified account must clear passwordHash');
      const attackerSession = prisma.session._store.get('sess-prelink-attacker');
      assert.ok(attackerSession?.revokedAt, 'Linking Google to unverified account must revoke pre-existing sessions');
    } finally {
      prisma.session._store.delete('sess-prelink-attacker');
      process.env.NODE_ENV = prevNodeEnv;
      if (prevMockAuth === undefined) delete process.env.ALLOW_MOCK_AUTH;
      else process.env.ALLOW_MOCK_AUTH = prevMockAuth;
      prisma.user.findUnique = origFindUnique;
      prisma.user.update = origUpdate;
    }

    // M9: cleanupExpiredSessions removes expired and >24h-revoked sessions while keeping active ones
    const oldExpiredId = 'sess-expired-1';
    const oldRevokedId = 'sess-revoked-1';
    const activeId = 'sess-active-1';
    prisma.session._store.set(oldExpiredId, {
      id: oldExpiredId,
      userId: 'user-1',
      expiresAt: new Date(Date.now() - 10_000),
      revokedAt: null,
    });
    prisma.session._store.set(oldRevokedId, {
      id: oldRevokedId,
      userId: 'user-1',
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: new Date(Date.now() - 25 * 3600_000),
    });
    prisma.session._store.set(activeId, {
      id: activeId,
      userId: 'user-1',
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
    });
    const removed = await cleanupExpiredSessions();
    assert.ok(removed >= 2);
    assert.equal(prisma.session._store.has(oldExpiredId), false);
    assert.equal(prisma.session._store.has(oldRevokedId), false);
    assert.equal(prisma.session._store.has(activeId), true);
  });

  test('DPDP rights: GET /api/auth/export, DELETE /api/auth/account, and /api catalog', async () => {
    const { prisma } = require('../prisma/client');
    const apiData = await (await fetch(`${baseUrl}/api`)).json();
    assert.equal(apiData.endpoints.auth.export, 'GET /api/auth/export');
    assert.equal(apiData.endpoints.auth.deleteAccount, 'DELETE /api/auth/account');

    const token = issueTestJwt(mockPrismaRef.session._store, {
      id: 'user-1',
      email: 'clinician@medverify.test',
      name: 'Dr. Test',
    });
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // Unauthenticated export/delete must be rejected
    assert.equal((await fetch(`${baseUrl}/api/auth/export`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/auth/account`, { method: 'DELETE' })).status, 401);

    // Export returns safe fields only + attachment header
    const exportRes = await fetch(`${baseUrl}/api/auth/export`, { headers: authHeaders });
    assert.equal(exportRes.status, 200);
    assert.ok((exportRes.headers.get('content-disposition') || '').includes('medverify-data-export.json'));
    const exported = await exportRes.json();
    assert.equal(exported.success, true);
    assert.equal(exported.user.email, 'clinician@medverify.test');
    assert.equal(exported.user.passwordHash, undefined);
    assert.equal(exported.user.googleId, undefined);
    assert.ok(Array.isArray(exported.savedReports));
    assert.ok(Array.isArray(exported.sessions));

    // Delete account requires explicit confirm: 'DELETE'
    const noConfirmRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: authHeaders,
      body: JSON.stringify({ confirm: 'yes' }),
    });
    assert.equal(noConfirmRes.status, 400);
    assert.equal((await noConfirmRes.json()).code, 'CONFIRMATION_REQUIRED');

    // Valid deletion clears cookie, cascades mock rows, and writes anonymized audit entry
    prisma.otp._store.set('clinician@medverify.test', {
      id: 'otp-del-1',
      email: 'clinician@medverify.test',
      otp: 'hash',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const beforeAuditLen = prisma.auditLog._rows.length;
    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: authHeaders,
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    assert.equal(delRes.status, 200);
    assert.ok((delRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
    assert.equal(prisma.otp._store.has('clinician@medverify.test'), false);
    await new Promise((r) => setTimeout(r, 30));
    const delAudit = prisma.auditLog._rows.slice(beforeAuditLen).find((r) => r.action === 'auth.account_delete');
    assert.ok(delAudit, 'Expected anonymized auth.account_delete audit record');
    assert.equal(delAudit.userId, null);
    assert.equal(delAudit.resourceId, null);
    assert.ok(!JSON.stringify(delAudit.metadata || {}).includes('clinician@medverify.test'));
  });

  test('fieldCrypto: AES-256-GCM encrypts History at rest, rotates keys, and decrypts reads/export', async () => {
    const fieldCrypto = require('../utils/fieldCrypto');
    const { prisma } = require('../prisma/client');
    const key1 = crypto.randomBytes(32).toString('hex');
    const key2 = crypto.randomBytes(32).toString('base64');
    const prevKey = process.env.DATA_ENCRYPTION_KEY;
    const prevOldKey = process.env.DATA_ENCRYPTION_KEY_PREVIOUS;

    try {
      // Disabled when unset
      delete process.env.DATA_ENCRYPTION_KEY;
      delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      assert.equal(fieldCrypto.isFieldEncryptionEnabled(), false);
      assert.equal(fieldCrypto.encryptString('plain'), 'plain');

      // Encrypt with key1 (hex)
      process.env.DATA_ENCRYPTION_KEY = key1;
      assert.equal(fieldCrypto.isFieldEncryptionEnabled(), true);
      const ct = fieldCrypto.encryptString('Metformin claim');
      assert.ok(ct.startsWith('enc:v1:'));
      assert.ok(!ct.includes('Metformin'));
      assert.equal(fieldCrypto.decryptString(ct), 'Metformin claim');
      // Legacy plaintext passes through untouched
      assert.equal(fieldCrypto.decryptString('legacy plain claim'), 'legacy plain claim');

      // Invalid key throws loudly
      process.env.DATA_ENCRYPTION_KEY = 'too-short';
      assert.throws(() => fieldCrypto.isFieldEncryptionEnabled());

      // Key rotation: encrypt with key1, decrypt with key2 active + key1 previous
      process.env.DATA_ENCRYPTION_KEY = key2;
      process.env.DATA_ENCRYPTION_KEY_PREVIOUS = key1;
      assert.equal(fieldCrypto.decryptString(ct), 'Metformin claim');
      const jsonEnv = fieldCrypto.encryptJson({ verdict: 'TRUE', confidence: 90 });
      assert.equal(jsonEnv._enc, 'v1');
      assert.deepEqual(fieldCrypto.decryptJson(jsonEnv), { verdict: 'TRUE', confidence: 90 });

      // Wrong key fails safely without throwing or leaking ciphertext
      process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
      delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      const origErr = console.error;
      console.error = () => {};
      try {
        assert.equal(fieldCrypto.decryptString(ct), '[Encrypted data unavailable]');
      } finally {
        console.error = origErr;
      }

      // End-to-end POST /api/history -> raw DB stores ciphertext, GET /history & /auth/export return plaintext, dup-check awards 0
      process.env.DATA_ENCRYPTION_KEY = key2;
      delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      const token = issueTestJwt(mockPrismaRef.session._store, {
        id: 'user-1',
        email: 'clinician@medverify.test',
        name: 'Dr. Test',
      });
      const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const uniqueClaim = 'Encrypted storage protects saved health questions';
      const save1 = await (await fetch(`${baseUrl}/api/history`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ report: { claim: uniqueClaim, verdict: { verdict: 'TRUE', confidence: 88 }, synthesis: 'Sensitive synthesis note', sources: { pubmed: [{ title: 'P1' }] } } }),
      })).json();
      assert.equal(save1.success, true);
      assert.equal(save1.report.claim, uniqueClaim);
      assert.equal(save1.report.synthesis, 'Sensitive synthesis note');

      // Underlying stored row must be encrypted
      const rawStored = mockHistoryItems.find((h) => h.id === save1.report.id);
      assert.ok(rawStored.claim.startsWith('enc:v1:'));
      assert.ok(rawStored.synthesis.startsWith('enc:v1:'));
      assert.equal(rawStored.verdict._enc, 'v1');
      assert.equal(rawStored.sources._enc, 'v1');
      assert.ok(!rawStored.claim.includes(uniqueClaim));

      // Duplicate encrypted claim still detected (0 points awarded)
      const save2 = await (await fetch(`${baseUrl}/api/history`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ report: { claim: uniqueClaim, verdict: { verdict: 'TRUE', confidence: 88 }, sources: {} } }),
      })).json();
      assert.equal(save2.pointsAwarded, 0);

      // GET /api/history & GET /api/auth/export return decrypted plaintext
      const getHist = await (await fetch(`${baseUrl}/api/history/${save1.report.id}`, { headers: authHeaders })).json();
      assert.equal(getHist.report.claim, uniqueClaim);
      assert.deepEqual(getHist.report.sources, { pubmed: [{ title: 'P1' }] });

      const exported = await (await fetch(`${baseUrl}/api/auth/export`, { headers: authHeaders })).json();
      const expItem = exported.savedReports.find((r) => r.id === save1.report.id);
      assert.equal(expItem.claim, uniqueClaim);
      assert.equal(expItem.synthesis, 'Sensitive synthesis note');
      assert.ok(prisma.auditLog._rows.length >= 1);
    } finally {
      if (prevKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
      else process.env.DATA_ENCRYPTION_KEY = prevKey;
      if (prevOldKey === undefined) delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      else process.env.DATA_ENCRYPTION_KEY_PREVIOUS = prevOldKey;
    }
  });

  test('Turnstile middleware: pass-through when unset, fail-closed on missing/invalid/action/hostname mismatch', async () => {
    const { createTurnstileMiddleware, isTurnstileConfigured } = require('../middleware/turnstile');
    const prevSecret = process.env.TURNSTILE_SECRET;
    const prevHosts = process.env.TURNSTILE_HOSTNAMES;

    function runMw(mw, req) {
      return new Promise((resolve) => {
        const res = {
          statusCode: 200,
          body: null,
          status(code) { this.statusCode = code; return this; },
          json(payload) { this.body = payload; resolve({ nextCalled: false, res: this }); return this; },
        };
        Promise.resolve(mw(req, res, () => resolve({ nextCalled: true, res }))).catch((err) => resolve({ err }));
      });
    }

    try {
      delete process.env.TURNSTILE_SECRET;
      delete process.env.TURNSTILE_HOSTNAMES;
      assert.equal(isTurnstileConfigured(), false);
      const passRes = await runMw(createTurnstileMiddleware('verify'), { body: {}, headers: {} });
      assert.equal(passRes.nextCalled, true);

      process.env.TURNSTILE_SECRET = 'test-secret-value';
      process.env.TURNSTILE_HOSTNAMES = 'app.medverify.in';
      assert.equal(isTurnstileConfigured(), true);

      // Missing token -> 403
      const missingRes = await runMw(createTurnstileMiddleware('verify'), { body: {}, headers: {} });
      assert.equal(missingRes.nextCalled, false);
      assert.equal(missingRes.res.statusCode, 403);
      assert.equal(missingRes.res.body.code, 'TURNSTILE_FAILED');

      // Empty/wildcard allowlist -> 403 fail closed
      process.env.TURNSTILE_HOSTNAMES = '*.medverify.in';
      const wildcardRes = await runMw(
        createTurnstileMiddleware('verify', {
          fetchImpl: async () => ({ ok: true, json: async () => ({ success: true, action: 'verify', hostname: 'app.medverify.in' }) }),
        }),
        { body: { 'cf-turnstile-response': 'tok' }, headers: {}, ip: '1.2.3.4' }
      );
      assert.equal(wildcardRes.res.statusCode, 403);

      // Valid allowlist, wrong action -> 403
      process.env.TURNSTILE_HOSTNAMES = 'app.medverify.in';
      const badAction = await runMw(
        createTurnstileMiddleware('verify', {
          fetchImpl: async () => ({ ok: true, json: async () => ({ success: true, action: 'generic_chat', hostname: 'app.medverify.in' }) }),
        }),
        { body: { 'cf-turnstile-response': 'tok' }, headers: {}, ip: '1.2.3.4' }
      );
      assert.equal(badAction.res.statusCode, 403);

      // Valid allowlist, wrong hostname -> 403
      const badHost = await runMw(
        createTurnstileMiddleware('verify', {
          fetchImpl: async () => ({ ok: true, json: async () => ({ success: true, action: 'verify', hostname: 'evil.example' }) }),
        }),
        { body: { 'cf-turnstile-response': 'tok' }, headers: {}, ip: '1.2.3.4' }
      );
      assert.equal(badHost.res.statusCode, 403);

      // Network failure -> 403 fail closed
      const netErr = await runMw(
        createTurnstileMiddleware('verify', {
          fetchImpl: async () => { throw new Error('network down'); },
        }),
        { body: { 'cf-turnstile-response': 'tok' }, headers: {}, ip: '1.2.3.4' }
      );
      assert.equal(netErr.res.statusCode, 403);

      // Matching success + action + hostname -> next()
      const okRes = await runMw(
        createTurnstileMiddleware('verify', {
          fetchImpl: async () => ({ ok: true, json: async () => ({ success: true, action: 'verify', hostname: 'app.medverify.in' }) }),
        }),
        { body: { 'cf-turnstile-response': 'valid-tok' }, headers: {}, ip: '1.2.3.4' }
      );
      assert.equal(okRes.nextCalled, true);
    } finally {
      if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET;
      else process.env.TURNSTILE_SECRET = prevSecret;
      if (prevHosts === undefined) delete process.env.TURNSTILE_HOSTNAMES;
      else process.env.TURNSTILE_HOSTNAMES = prevHosts;
    }
  });

  test('OriginVerify middleware: skips /health, fails closed on missing/wrong header when configured', () => {
    const { originVerifyMiddleware, isOriginVerifyConfigured } = require('../middleware/originVerify');
    const prev = process.env.ORIGIN_VERIFY_SECRET;

    function runSync(req) {
      let nextCalled = false;
      const res = {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
      };
      originVerifyMiddleware(req, res, () => { nextCalled = true; });
      return { nextCalled, res };
    }

    try {
      delete process.env.ORIGIN_VERIFY_SECRET;
      assert.equal(isOriginVerifyConfigured(), false);
      assert.equal(runSync({ path: '/api/verify', headers: {} }).nextCalled, true);

      process.env.ORIGIN_VERIFY_SECRET = 'shared-edge-secret-123';
      assert.equal(isOriginVerifyConfigured(), true);
      assert.equal(runSync({ path: '/health', headers: {} }).nextCalled, true);

      const missing = runSync({ path: '/api/verify', headers: {} });
      assert.equal(missing.nextCalled, false);
      assert.equal(missing.res.statusCode, 403);
      assert.equal(missing.res.body.code, 'ORIGIN_VERIFY_FAILED');

      const wrong = runSync({ path: '/api/verify', headers: { 'x-origin-verify': 'wrong' } });
      assert.equal(wrong.nextCalled, false);
      assert.equal(wrong.res.statusCode, 403);

      const dup = runSync({ path: '/api/verify', headers: { 'x-origin-verify': ['shared-edge-secret-123', 'extra'] } });
      assert.equal(dup.nextCalled, false);
      assert.equal(dup.res.statusCode, 403);

      const good = runSync({ path: '/api/verify', headers: { 'x-origin-verify': 'shared-edge-secret-123' } });
      assert.equal(good.nextCalled, true);
    } finally {
      if (prev === undefined) delete process.env.ORIGIN_VERIFY_SECRET;
      else process.env.ORIGIN_VERIFY_SECRET = prev;
    }
  });

  test('TrustProxy validation: allows 0..5, warns and defaults/clamps invalid or extreme values', () => {
    const { resolveTrustProxyHops } = require('../utils/trustProxy');
    const warnings = [];
    const logger = { warn: (msg) => warnings.push(msg) };

    assert.deepEqual(resolveTrustProxyHops(undefined, { logger }), { hops: 1, valid: true, warning: null });
    assert.deepEqual(resolveTrustProxyHops('0', { logger }), { hops: 0, valid: true, warning: null });
    assert.deepEqual(resolveTrustProxyHops('2', { logger }), { hops: 2, valid: true, warning: null });
    assert.deepEqual(resolveTrustProxyHops('3', { logger }), { hops: 3, valid: true, warning: null });
    assert.equal(warnings.length, 0);

    const clamped = resolveTrustProxyHops('9', { logger });
    assert.equal(clamped.hops, 5);
    assert.equal(clamped.valid, false);
    assert.equal(resolveTrustProxyHops('-1', { logger }).hops, 1);
    assert.equal(resolveTrustProxyHops('2.5', { logger }).hops, 1);
    assert.equal(resolveTrustProxyHops('01', { logger }).hops, 1);
    assert.equal(resolveTrustProxyHops('abc', { logger }).hops, 1);
    assert.equal(warnings.length, 5);
  });

  test('RateLimitStore & SharedQuota: memory fallback + mocked Redis Lua atomic increment', async () => {
    const { createRateLimitStore, createSharedQuota } = require('../utils/rateLimitStore');

    // Memory fallback
    const memStore = createRateLimitStore('test-mem', 1000);
    const h1 = await memStore.increment('ip1');
    const h2 = await memStore.increment('ip1');
    assert.equal(h1.totalHits, 1);
    assert.equal(h2.totalHits, 2);
    await memStore.decrement('ip1');
    assert.equal((await memStore.get('ip1')).totalHits, 1);
    await memStore.resetKey('ip1');
    assert.equal(await memStore.get('ip1'), undefined);

    // Mocked Redis atomic increment
    let calls = 0;
    const mockRedis = {
      async eval(_lua, _numKeys, key, windowMs) {
        assert.ok(key.startsWith('mv:rl:test-redis:'));
        assert.equal(windowMs, '5000');
        calls += 1;
        return [calls, 4800];
      },
      async del() { return 1; },
    };
    const redisStore = createRateLimitStore('test-redis', 5000, { clientOverride: mockRedis });
    const r1 = await redisStore.increment('k1');
    assert.equal(r1.totalHits, 1);
    assert.ok(r1.resetTime instanceof Date);

    // Shared quota helper
    const quota = createSharedQuota('test-q', 2, 1000);
    assert.equal((await quota.consume('u1')).allowed, true);
    assert.equal((await quota.consume('u1')).allowed, true);
    assert.equal((await quota.consume('u1')).allowed, false);
  });

  test('Key rotation script: dry-run default, rotates plaintext/previous key, flags unreadable safely', () => {
    const crypto = require('crypto');
    const { needsRotation, planHistoryRotation, parseCliArgs } = require('../scripts/rotate-encryption-key');
    const { encryptString, encryptJson } = require('../utils/fieldCrypto');

    assert.equal(parseCliArgs([]).dryRun, true);
    assert.equal(parseCliArgs([]).apply, false);
    assert.equal(parseCliArgs(['--apply', '--batch-size=25']).apply, true);
    assert.equal(parseCliArgs(['--apply', '--batch-size=25']).batchSize, 25);

    const oldKey = crypto.randomBytes(32).toString('hex');
    const newKey = crypto.randomBytes(32).toString('hex');
    const wrongKey = crypto.randomBytes(32).toString('hex');
    const prevEnv = process.env.DATA_ENCRYPTION_KEY;
    try {
      process.env.DATA_ENCRYPTION_KEY = oldKey;
      const oldClaim = encryptString('Old claim text');
      const oldVerdict = encryptJson({ verdict: 'TRUE' });

      process.env.DATA_ENCRYPTION_KEY = newKey;
      const activeClaim = encryptString('Active claim text');
      const activeVerdict = encryptJson({ verdict: 'FALSE' });

      process.env.DATA_ENCRYPTION_KEY = wrongKey;
      const badClaim = encryptString('Unknown key claim');

      assert.equal(needsRotation('plaintext', { activeKey: newKey }), true);
      assert.equal(needsRotation(oldClaim, { activeKey: newKey }), true);
      assert.equal(needsRotation(activeClaim, { activeKey: newKey }), false);

      const plainPlan = planHistoryRotation(
        { id: 'h1', claim: 'Plain', synthesis: 'Syn', verdict: { a: 1 }, sources: {} },
        { activeKey: newKey, previousKey: oldKey }
      );
      assert.equal(plainPlan.action, 'rotate');
      assert.ok(plainPlan.data.claim.startsWith('enc:v1:'));
      assert.equal(plainPlan.data.verdict._enc, 'v1');

      const prevPlan = planHistoryRotation(
        { id: 'h2', claim: oldClaim, verdict: oldVerdict },
        { activeKey: newKey, previousKey: oldKey }
      );
      assert.equal(prevPlan.action, 'rotate');
      assert.equal(needsRotation(prevPlan.data.claim, { activeKey: newKey }), false);

      const skipPlan = planHistoryRotation(
        { id: 'h3', claim: activeClaim, verdict: activeVerdict },
        { activeKey: newKey, previousKey: oldKey }
      );
      assert.equal(skipPlan.action, 'skip');

      const badPlan = planHistoryRotation(
        { id: 'h4', claim: badClaim, verdict: activeVerdict },
        { activeKey: newKey, previousKey: oldKey }
      );
      assert.equal(badPlan.action, 'unreadable');
      assert.equal(badPlan.data, null);
    } finally {
      if (prevEnv === undefined) delete process.env.DATA_ENCRYPTION_KEY;
      else process.env.DATA_ENCRYPTION_KEY = prevEnv;
    }
  });

  test('multer@2 imageUpload: accepts valid PNG magic bytes and rejects spoofed MIME payload', async () => {
    const express = require('express');
    const http = require('http');
    const { createImageUploadMiddleware } = require('../middleware/imageUpload');

    const testApp = express();
    testApp.post('/upload', createImageUploadMiddleware('Unsupported format'), (req, res) => {
      res.json({ ok: true, mime: req.file?.mimetype, size: req.file?.size });
    });
    const server = http.createServer(testApp);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const goodForm = new FormData();
      goodForm.append('image', new Blob([validPng], { type: 'image/png' }), 'test.png');
      const goodRes = await fetch(`http://127.0.0.1:${port}/upload`, { method: 'POST', body: goodForm });
      assert.equal(goodRes.status, 200);
      assert.equal((await goodRes.json()).mime, 'image/png');

      const fakePng = Buffer.from('not-really-a-png-file-content');
      const badForm = new FormData();
      badForm.append('image', new Blob([fakePng], { type: 'image/png' }), 'fake.png');
      const badRes = await fetch(`http://127.0.0.1:${port}/upload`, { method: 'POST', body: badForm });
      assert.equal(badRes.status, 400);
      assert.equal((await badRes.json()).code, 'INVALID_FILE_FORMAT');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('init-app-secrets helper: preserves existing JWT_SECRET and generates missing DEK/OVS safely', () => {
    const { parseArgs, planAppSecretsUpdate } = require('../scripts/init-app-secrets');
    assert.deepEqual(parseArgs(['--env=prod', '--region=ap-south-1']), {
      envName: 'prod',
      region: 'ap-south-1',
      checkOnly: false,
      includeOriginVerify: true,
    });
    const plan1 = planAppSecretsUpdate({ JWT_SECRET: 'existing-jwt-value' });
    assert.equal(plan1.next.JWT_SECRET, 'existing-jwt-value');
    assert.deepEqual(plan1.addedKeys, ['DATA_ENCRYPTION_KEY', 'ORIGIN_VERIFY_SECRET']);
    assert.equal(plan1.summary.dekHex64, true);
    assert.equal(plan1.summary.ovsHex64, true);

    const plan2 = planAppSecretsUpdate(plan1.next);
    assert.deepEqual(plan2.addedKeys, []);
    assert.equal(plan2.next.DATA_ENCRYPTION_KEY, plan1.next.DATA_ENCRYPTION_KEY);
    assert.equal(plan2.next.ORIGIN_VERIFY_SECRET, plan1.next.ORIGIN_VERIFY_SECRET);
  });
});
