const test = require('node:test');
const assert = require('node:assert/strict');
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
          return null;
        },
        update: async ({ data }) => {
          if (data?.points?.increment) userPoints += data.points.increment;
          return { points: userPoints };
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
    };
    mockPrisma.$transaction = async (callback) => callback(mockPrisma);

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
    setModuleMock('../services/emailService.js', {
      sendWelcomeEmail: async () => true,
      sendOtpEmail: async () => true,
      sendContactEmail: async () => true,
    });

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
  });

  test('protected /api/auth/me and /api/history enforce JWT and persist mocked records', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/history`);
    assert.equal(unauthRes.status, 401);

    const jwt = require('jsonwebtoken');
    const token = jwt.sign(
      { id: 'user-1', email: 'clinician@medverify.test', name: 'Dr. Test' },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' }
    );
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
    const jwt = require('jsonwebtoken');
    const token = jwt.sign(
      { id: 'user-1', email: 'clinician@medverify.test', name: 'Dr. Test' },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' }
    );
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
    const jwt = require('jsonwebtoken');
    const userToken = jwt.sign({ id: 'user-1', email: 'clinician@medverify.test', name: 'Dr. Test' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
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
});
