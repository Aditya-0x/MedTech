const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TIMEOUT_MS = 10_000;
const MAX_TOKEN_LENGTH = 2048;

let warnedDisabled = false;

function getTurnstileSecret() {
  const raw = process.env.TURNSTILE_SECRET;
  return typeof raw === 'string' ? raw.trim() : '';
}

function getExpectedHostnames() {
  const raw = process.env.TURNSTILE_HOSTNAMES;
  if (typeof raw !== 'string' || !raw.trim()) {
    return new Set();
  }

  return new Set(
    raw
      .split(',')
      .map((hostname) => hostname.trim().toLowerCase())
      .filter((hostname) => hostname.length > 0 && !hostname.includes('*'))
  );
}

/**
 * Returns true when TURNSTILE_SECRET is configured (non-empty after trimming).
 */
function isTurnstileConfigured() {
  return getTurnstileSecret().length > 0;
}

/**
 * Logs a single warning at startup when running in production without TURNSTILE_SECRET.
 */
function warnIfTurnstileDisabled() {
  if (process.env.NODE_ENV === 'production' && !isTurnstileConfigured() && !warnedDisabled) {
    warnedDisabled = true;
    console.warn(
      '⚠️ TURNSTILE_SECRET is not set in production; Cloudflare Turnstile bot verification is bypassed.'
    );
  }
}

function rejectTurnstile(res) {
  return res.status(403).json({
    success: false,
    error: 'Bot verification failed. Please retry.',
    code: 'TURNSTILE_FAILED'
  });
}

/**
 * Creates an Express middleware enforcing Cloudflare Turnstile siteverify.
 * - When TURNSTILE_SECRET is unset/empty, passes through so local/staging without keys works.
 * - When TURNSTILE_SECRET is set, fails closed on missing/invalid tokens, empty hostname allowlist,
 *   network/HTTP/parse errors, failed verification, action mismatch, or hostname mismatch.
 *
 * @param {string} expectedAction
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
function createTurnstileMiddleware(expectedAction, { fetchImpl } = {}) {
  return async function turnstileMiddleware(req, res, next) {
    const secret = getTurnstileSecret();
    if (!secret) {
      return next();
    }

    const expectedHostnames = getExpectedHostnames();
    const token = req.body?.['cf-turnstile-response'] || req.headers?.['x-turnstile-token'];

    if (
      typeof expectedAction !== 'string' ||
      expectedAction.length === 0 ||
      typeof token !== 'string' ||
      token.trim().length === 0 ||
      token.length > MAX_TOKEN_LENGTH ||
      expectedHostnames.size === 0
    ) {
      return rejectTurnstile(res);
    }

    const fetchFn = fetchImpl || globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      return rejectTurnstile(res);
    }

    const formBody = new URLSearchParams({
      secret,
      response: token,
      ...(req.ip ? { remoteip: req.ip } : {})
    });

    let result;
    try {
      const response = await fetchFn(TURNSTILE_SITEVERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
        body: formBody
      });
      if (!response || !response.ok) {
        return rejectTurnstile(res);
      }
      result = await response.json();
    } catch {
      return rejectTurnstile(res);
    }

    if (
      !result ||
      result.success !== true ||
      result.action !== expectedAction ||
      typeof result.hostname !== 'string' ||
      !expectedHostnames.has(result.hostname.trim().toLowerCase())
    ) {
      return rejectTurnstile(res);
    }

    return next();
  };
}

/**
 * Route middleware enforcing Cloudflare Turnstile verification for the given action.
 *
 * @param {string} expectedAction
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
function requireTurnstile(expectedAction, options) {
  return createTurnstileMiddleware(expectedAction, options);
}

module.exports = {
  isTurnstileConfigured,
  warnIfTurnstileDisabled,
  requireTurnstile,
  createTurnstileMiddleware
};
