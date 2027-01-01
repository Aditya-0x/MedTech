const DEFAULT_HOPS = 1;
const MAX_PROXY_HOPS = 5;
const NON_NEGATIVE_INT_RE = /^(0|[1-9]\d*)$/;

/**
 * Validates and resolves the Express `trust proxy` hop count.
 * - Default when unset/empty: 1 (single reverse proxy such as Nginx or ALB).
 * - Explicit '0' is allowed for direct local/test traffic with no warning.
 * - Valid proxy range: integer 1..5 (e.g. 1=ALB, 2=CloudFront->ALB, 3=Vercel->CloudFront->ALB).
 * - Negative, non-numeric, or fractional values fall back to 1 with a warning.
 * - Integers greater than 5 clamp to 5 with a warning.
 *
 * @param {string|number|undefined|null} [rawValue]
 * @param {{ logger?: { warn?: Function } }} [options]
 * @returns {{ hops: number, valid: boolean, warning: string|null }}
 */
function resolveTrustProxyHops(rawValue = process.env.TRUST_PROXY_HOPS, { logger = console } = {}) {
  if (rawValue === undefined || rawValue === null) {
    return { hops: DEFAULT_HOPS, valid: true, warning: null };
  }

  if (typeof rawValue !== 'string' && typeof rawValue !== 'number') {
    const warning = `Invalid TRUST_PROXY_HOPS value; defaulting to ${DEFAULT_HOPS}.`;
    logger?.warn?.(`[trustProxy] ${warning}`);
    return { hops: DEFAULT_HOPS, valid: false, warning };
  }

  const normalized = String(rawValue).trim();
  if (normalized === '') {
    return { hops: DEFAULT_HOPS, valid: true, warning: null };
  }

  if (!NON_NEGATIVE_INT_RE.test(normalized)) {
    const warning = `Invalid TRUST_PROXY_HOPS="${normalized}" (expected integer 0-${MAX_PROXY_HOPS}); defaulting to ${DEFAULT_HOPS}.`;
    logger?.warn?.(`[trustProxy] ${warning}`);
    return { hops: DEFAULT_HOPS, valid: false, warning };
  }

  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed)) {
    const warning = `TRUST_PROXY_HOPS="${normalized}" exceeds maximum (${MAX_PROXY_HOPS}); clamping to ${MAX_PROXY_HOPS}.`;
    logger?.warn?.(`[trustProxy] ${warning}`);
    return { hops: MAX_PROXY_HOPS, valid: false, warning };
  }

  if (parsed === 0) {
    return { hops: 0, valid: true, warning: null };
  }

  if (parsed > MAX_PROXY_HOPS) {
    const warning = `TRUST_PROXY_HOPS=${parsed} exceeds maximum (${MAX_PROXY_HOPS}); clamping to ${MAX_PROXY_HOPS}.`;
    logger?.warn?.(`[trustProxy] ${warning}`);
    return { hops: MAX_PROXY_HOPS, valid: false, warning };
  }

  return { hops: parsed, valid: true, warning: null };
}

module.exports = {
  resolveTrustProxyHops
};
