const crypto = require('crypto');

/**
 * Defense-in-Depth Security Headers Middleware
 * Implements Defense-in-Depth protections by injecting:
 * - Dynamic Content Security Policy (CSP) with cryptographically secure nonces
 * - X-Content-Type-Options: nosniff (Prevents MIME-sniffing)
 * - X-Frame-Options: DENY (Mitigates clickjacking)
 * - Referrer-Policy: no-referrer (Prevents PHI leakage in URL parameters)
 * - Strict-Transport-Security (Forces dynamic SSL/TLS connection)
 * - Permissions-Policy (Restricts browser hardware access)
 */
function securityHeaders(req, res, next) {
  // Generate a cryptographically secure 16-byte random base64 nonce for this request
  const nonce = crypto.randomBytes(16).toString('base64');
  
  // Attach the nonce to the request object so it can be injected into HTML templates if needed
  req.nonce = nonce;

  // 1. Content Security Policy (Strict, modern, and nonce-based to neutralize XSS)
  const cspDirective = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://accounts.google.com https://challenges.cloudflare.com`,
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com`,
    `font-src 'self' https://fonts.gstatic.com`,
    `img-src 'self' data: blob: https://images.unsplash.com https://lh3.googleusercontent.com https://ui-avatars.com https://*.googleusercontent.com`,
    `connect-src 'self' https://accounts.google.com https://challenges.cloudflare.com https://api.mistral.ai https://generativelanguage.googleapis.com https://eutils.ncbi.nlm.nih.gov https://clinicaltrials.gov https://api.fda.gov https://ghoapi.azureedge.net https://odphp.health.gov https://api.olamaps.io`,
    `frame-src 'self' https://accounts.google.com https://challenges.cloudflare.com`,
    `frame-ancestors 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `object-src 'none'`,
    `upgrade-insecure-requests`
  ].join('; ');

  res.setHeader('Content-Security-Policy', cspDirective);

  // 2. Prevent MIME-Sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // 3. Prevent Clickjacking
  res.setHeader('X-Frame-Options', 'DENY');

  // 4. Protect Referrer Leakage
  res.setHeader('Referrer-Policy', 'no-referrer');

  // 5. Enforce High-Security HTTPS Globally (HSTS - 1 year max-age, includes subdomains, preloaded)
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');

  // 6. Hard Limit Hardware and Device API Access
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');

  // 7. Prevent Browser Caching of sensitive endpoint responses (standard API caching protection)
  if (
    req.path.startsWith('/api/verify') ||
    req.path.startsWith('/api/history') ||
    req.path.startsWith('/api/generic') ||
    req.path.startsWith('/api/auth')
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
  }

  next();
}

module.exports = securityHeaders;
