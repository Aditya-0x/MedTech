const crypto = require('crypto');

const MAX_SAMPLES_PER_BUCKET = 200;
const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{1,100}$/;
// W3C Trace Context (OpenTelemetry): version-traceId(32hex)-spanId(16hex)-flags(2hex)
const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

const buckets = new Map();

function normalizeRouteKey(method, path, statusCode = 0, hasMatchedRoute = true) {
  if (statusCode === 404 && !hasMatchedRoute) {
    return `${method} UNMATCHED`;
  }
  const clean = (path || '/').split('?')[0]
    .replace(/\/history\/[^/]+/g, '/history/:id')
    .replace(/\/jobs\/[^/]+/g, '/jobs/:id')
    .replace(/\/auth\/sessions\/(?!revoke-others$)[^/]+/g, '/auth/sessions/:sessionId');
  return `${method} ${clean}`;
}

function recordMetric(routeKey, durationMs, statusCode) {
  let bucket = buckets.get(routeKey);
  if (!bucket) {
    if (buckets.size >= 40) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
    bucket = { samples: [], count: 0, errors: 0 };
    buckets.set(routeKey, bucket);
  }
  bucket.count += 1;
  if (statusCode >= 500) bucket.errors += 1;
  bucket.samples.push(durationMs);
  if (bucket.samples.length > MAX_SAMPLES_PER_BUCKET) {
    bucket.samples.shift();
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function getLatencyMetrics() {
  const routes = {};
  for (const [key, bucket] of buckets.entries()) {
    const sorted = [...bucket.samples].sort((a, b) => a - b);
    routes[key] = {
      count: bucket.count,
      errors: bucket.errors,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
    };
  }
  return routes;
}

function resetLatencyMetrics() {
  buckets.clear();
}

function parseOrCreateTrace(traceparentHeader) {
  if (typeof traceparentHeader === 'string') {
    const match = TRACEPARENT_RE.exec(traceparentHeader.trim());
    if (match && !/^0+$/.test(match[1])) {
      const spanId = crypto.randomBytes(8).toString('hex');
      return {
        traceId: match[1].toLowerCase(),
        parentSpanId: match[2].toLowerCase(),
        spanId,
        traceparent: `00-${match[1].toLowerCase()}-${spanId}-${match[3].toLowerCase()}`,
      };
    }
  }
  const traceId = crypto.randomBytes(16).toString('hex');
  const spanId = crypto.randomBytes(8).toString('hex');
  return {
    traceId,
    parentSpanId: null,
    spanId,
    traceparent: `00-${traceId}-${spanId}-01`,
  };
}

/**
 * Structured JSON logger + X-Request-Id + W3C OpenTelemetry traceparent propagation
 * + bounded p50/p95 latency ring buffer. Never logs request bodies, headers, keys, or PHI.
 */
function telemetryMiddleware(req, res, next) {
  const startNs = process.hrtime.bigint();
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' && REQUEST_ID_RE.test(incomingId.trim())
      ? incomingId.trim()
      : `mv_${crypto.randomBytes(6).toString('hex')}`;

  const trace = parseOrCreateTrace(req.headers.traceparent);
  req.requestId = requestId;
  req.trace = trace;
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('traceparent', trace.traceparent);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const path = (req.originalUrl || req.url || '/').split('?')[0];
    const routeKey = normalizeRouteKey(req.method, path, res.statusCode, Boolean(req.route));
    recordMetric(routeKey, durationMs, res.statusCode);

    if (process.env.NODE_ENV === 'test') return;
    if (path === '/health' && res.statusCode < 400) return;

    const entry = {
      level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      ts: new Date().toISOString(),
      requestId,
      traceId: trace.traceId,
      spanId: trace.spanId,
      ...(trace.parentSpanId && { parentSpanId: trace.parentSpanId }),
      method: req.method,
      path,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    };
    if (req.user?.id) entry.userId = req.user.id;
    console.log(JSON.stringify(entry));
  });

  next();
}

module.exports = {
  telemetryMiddleware,
  getLatencyMetrics,
  resetLatencyMetrics,
  parseOrCreateTrace,
};
