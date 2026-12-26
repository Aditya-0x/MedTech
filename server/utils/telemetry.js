const crypto = require('crypto');

const MAX_SAMPLES_PER_BUCKET = 200;
const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{1,100}$/;

const buckets = new Map();

function normalizeRouteKey(method, path) {
  // Collapse dynamic IDs (CUIDs/UUIDs/long tokens) so cardinality stays bounded
  const clean = (path || '/').split('?')[0]
    .replace(/\/history\/[^/]+/g, '/history/:id');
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

/**
 * Structured JSON logger + X-Request-Id trace propagation + p50/p95 latency ring buffer.
 * Never logs request bodies, headers, API keys, or PHI.
 */
function telemetryMiddleware(req, res, next) {
  const startNs = process.hrtime.bigint();
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' && REQUEST_ID_RE.test(incomingId.trim())
      ? incomingId.trim()
      : `mv_${crypto.randomBytes(6).toString('hex')}`;

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const path = (req.originalUrl || req.url || '/').split('?')[0];
    const routeKey = normalizeRouteKey(req.method, path);
    recordMetric(routeKey, durationMs, res.statusCode);

    // Avoid flooding logs with successful /health probes or test noise
    if (process.env.NODE_ENV === 'test') return;
    if (path === '/health' && res.statusCode < 400) return;

    const entry = {
      level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      ts: new Date().toISOString(),
      requestId,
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
};
