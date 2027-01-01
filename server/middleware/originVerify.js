const crypto = require('crypto');

function getOriginVerifySecret() {
  const raw = process.env.ORIGIN_VERIFY_SECRET;
  return typeof raw === 'string' ? raw.trim() : '';
}

function safeEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Returns true when ORIGIN_VERIFY_SECRET is configured (non-empty after trimming).
 */
function isOriginVerifyConfigured() {
  return getOriginVerifySecret().length > 0;
}

/**
 * Verifies the shared X-Origin-Verify header injected by CloudFront.
 * - Passes through when ORIGIN_VERIFY_SECRET is unset/empty.
 * - Skips GET/requests to /health so VPC ALB target-group health checks succeed directly.
 * - Uses SHA-256 + crypto.timingSafeEqual to avoid leaking secret length or timing.
 */
function originVerifyMiddleware(req, res, next) {
  const secret = getOriginVerifySecret();
  if (!secret) {
    return next();
  }

  if (req.path === '/health') {
    return next();
  }

  const provided = req.headers?.['x-origin-verify'];
  if (typeof provided !== 'string' || provided.length === 0 || !safeEqual(provided, secret)) {
    return res.status(403).json({
      success: false,
      error: 'Direct origin access is forbidden.',
      code: 'ORIGIN_VERIFY_FAILED'
    });
  }

  return next();
}

module.exports = {
  isOriginVerifyConfigured,
  originVerifyMiddleware
};
