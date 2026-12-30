const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { connectDB, checkDbHealth } = require('./config/db');
const verifyRouter = require('./routes/verify');
const { router: authRouter, authenticateToken, requireRole, cleanupExpiredOtps } = require('./routes/auth');
const historyRouter = require('./routes/history');
const genericRouter = require('./routes/generic');
const securityHeaders = require('./middleware/securityHeaders');
const { getCircuitBreakerHealth } = require('./utils/circuitBreaker');
const { telemetryMiddleware, getLatencyMetrics } = require('./utils/telemetry');
const { jobQueue } = require('./utils/jobQueue');
const { getHashAlgorithm } = require('./utils/passwordHash');
const { writeAuditLog } = require('./utils/auditLog');
const { disconnectPrisma } = require('./prisma/client');

// Connect to PostgreSQL asynchronously on startup
connectDB().catch((err) => {
  console.error('Startup DB connection error:', err.message);
});

const app = express();
const PORT = process.env.PORT || 5000;

// Trust configured reverse proxy hops (e.g. 1 for ALB/Nginx, 2 for CloudFront -> ALB)
const parsedTrustProxy = Number.parseInt(process.env.TRUST_PROXY_HOPS || '1', 10);
const trustProxyHops = Number.isFinite(parsedTrustProxy) && parsedTrustProxy >= 0 && parsedTrustProxy <= 10
  ? parsedTrustProxy
  : 1;
app.set('trust proxy', trustProxyHops);
app.disable('x-powered-by');

// Security headers, dynamic CSP & structured request telemetry/tracing
app.use(securityHeaders);
app.use(telemetryMiddleware);

// Build allowed CORS origins from ALLOWED_ORIGINS or dev defaults
function buildAllowedOrigins() {
  const origins = new Set();

  if (process.env.ALLOWED_ORIGINS) {
    process.env.ALLOWED_ORIGINS
      .split(',')
      .map(o => o.trim().replace(/\/+$/, ''))
      .filter(Boolean)
      .forEach(o => origins.add(o));
  }

  if (origins.size === 0 && process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:5173');
    origins.add('http://localhost:3000');
    origins.add('http://localhost:5000');
  }

  return origins;
}

const allowedOrigins = buildAllowedOrigins();

app.use(cors((req, callback) => {
  const origin = req.headers.origin;
  if (!origin) {
    return callback(null, { origin: true, credentials: true });
  }

  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  const host = req.headers.host;
  const isSameOrigin = host && (normalizedOrigin === `https://${host}` || normalizedOrigin === `http://${host}`);

  if (isSameOrigin || allowedOrigins.has(normalizedOrigin)) {
    return callback(null, {
      origin: true,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id', 'traceparent'],
      exposedHeaders: ['X-Request-Id', 'traceparent']
    });
  }

  return callback(new Error('Not allowed by CORS'));
}));

app.use(express.json({ limit: '2mb' }));

// Rate limiting (relaxed in local development so Vite HMR + React StrictMode don't trip it)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 100 : 1000,
  message: {
    success: false,
    error: 'Too many requests, please try again later.',
    code: 'RATE_LIMIT_EXCEEDED'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Stricter rate limit for credential/auth mutation endpoints (skip read-only session checks & authenticated profile/session management)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skip: (req) => {
    const cleanPath = req.path || '';
    if (req.method === 'GET' && (cleanPath === '/me' || cleanPath === '/sessions')) return true;
    if (req.method === 'PATCH' && cleanPath === '/profile') return true;
    if (req.method === 'DELETE' && cleanPath.startsWith('/sessions/')) return true;
    if (req.method === 'POST' && cleanPath === '/sessions/revoke-others') return true;
    return false;
  },
  message: {
    success: false,
    error: 'Too many authentication attempts, please try again later.',
    code: 'AUTH_RATE_LIMIT_EXCEEDED'
  },
  standardHeaders: true,
  legacyHeaders: false
});

app.use('/api/', apiLimiter);
app.use('/api/auth/', authLimiter);

// Routes
app.use('/api', verifyRouter);
app.use('/api', authRouter);
app.use('/api', historyRouter);
app.use('/api', genericRouter);

// Health check with dependency status
app.get('/health', async (req, res) => {
  const dbHealth = await checkDbHealth();
  const circuitBreakerHealth = getCircuitBreakerHealth();

  const isHealthy = dbHealth.status === 'healthy';
  const statusCode = isHealthy ? 200 : 503;

  res.status(statusCode).json({
    status: isHealthy ? 'ok' : 'degraded',
    message: 'Med-Verify API is running',
    timestamp: new Date().toISOString(),
    dependencies: {
      database: dbHealth,
      circuitBreakers: circuitBreakerHealth
    },
    metrics: {
      latency: getLatencyMetrics(),
      jobs: jobQueue.stats()
    }
  });
});

// Admin-only RBAC operational metrics endpoint
app.get('/api/admin/metrics', authenticateToken, requireRole('ADMIN'), (req, res) => {
  writeAuditLog({
    userId: req.user.id,
    action: 'admin.metrics_view',
    resource: 'admin',
    req,
  }).catch(() => {});
  res.json({
    success: true,
    metrics: {
      latency: getLatencyMetrics(),
      jobs: jobQueue.stats(),
      circuitBreakers: getCircuitBreakerHealth(),
      passwordHashAlgorithm: getHashAlgorithm(),
      cacheBackend: process.env.REDIS_URL ? 'redis' : 'memory',
    },
    timestamp: new Date().toISOString()
  });
});

// API info endpoint
app.get('/api', (req, res) => {
  res.json({
    name: 'Med-Verify API',
    version: '1.0.0',
    description: 'Clinical fact-checking and evidence synthesis API',
    endpoints: {
      verify: 'POST /api/verify',
      verifyAsync: 'POST /api/verify/async',
      jobStatus: 'GET /api/jobs/:jobId',
      auth: {
        register: 'POST /api/auth/register',
        login: 'POST /api/auth/login',
        sendOtp: 'POST /api/auth/send-otp',
        verifyOtp: 'POST /api/auth/verify-otp',
        google: 'POST /api/auth/google',
        logout: 'POST /api/auth/logout',
        me: 'GET /api/auth/me',
        profile: 'PATCH /api/auth/profile',
        sessions: 'GET /api/auth/sessions',
        revokeSession: 'DELETE /api/auth/sessions/:sessionId',
        revokeOtherSessions: 'POST /api/auth/sessions/revoke-others'
      },
      history: {
        list: 'GET /api/history',
        get: 'GET /api/history/:id',
        save: 'POST /api/history',
        delete: 'DELETE /api/history/:id'
      },
      generic: {
        analyze: 'POST /api/generic/analyze',
        location: 'GET /api/generic/location'
      },
      admin: {
        metrics: 'GET /api/admin/metrics'
      }
    }
  });
});

// JSON 404 handler for unmatched /api routes
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    error: `API endpoint not found: ${req.method} ${req.originalUrl.split('?')[0]}`,
    code: 'NOT_FOUND'
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Server error:', err.message);

  // Malformed JSON request body
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err)) {
    return res.status(400).json({
      success: false,
      error: 'Malformed JSON request body',
      code: 'INVALID_JSON'
    });
  }

  // Request body too large
  if (err.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      error: 'Request payload too large',
      code: 'PAYLOAD_TOO_LARGE'
    });
  }

  // CORS errors
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({
      success: false,
      error: 'CORS policy violation',
      code: 'CORS_ERROR'
    });
  }

  // Multer errors
  if (err.name === 'MulterError') {
    return res.status(400).json({
      success: false,
      error: err.message,
      code: 'UPLOAD_ERROR'
    });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      error: 'Invalid or expired token',
      code: 'TOKEN_ERROR'
    });
  }

  // Prisma errors
  if (err.code === 'P2002') {
    return res.status(409).json({
      success: false,
      error: 'A record with this value already exists',
      code: 'DUPLICATE_ENTRY'
    });
  }

  if (err.code === 'P2025') {
    return res.status(404).json({
      success: false,
      error: 'Record not found',
      code: 'NOT_FOUND'
    });
  }

  res.status(500).json({
    success: false,
    error: process.env.NODE_ENV === 'development'
      ? err.message
      : 'Internal server error',
    code: 'INTERNAL_ERROR'
  });
});

// Only listen if executed directly (not when imported as a serverless module)
if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`\n🏥 Med-Verify API Server running on http://localhost:${PORT}`);
    console.log(`📡 Health check: http://localhost:${PORT}/health\n`);
  });

  server.requestTimeout = 120_000;
  server.headersTimeout = 65_000;

  // Hourly sweep of expired OTP rows to prevent unbounded table growth
  const otpCleanupTimer = setInterval(() => {
    cleanupExpiredOtps().catch(() => {});
  }, 60 * 60 * 1000);
  otpCleanupTimer.unref?.();

  const shutdown = (signal) => {
    console.log(JSON.stringify({ level: 'info', ts: new Date().toISOString(), event: 'shutdown', signal }));
    clearInterval(otpCleanupTimer);
    server.close(async () => {
      try { await disconnectPrisma(); } catch {}
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Export for serverless deployment
module.exports = app;
