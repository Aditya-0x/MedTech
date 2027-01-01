const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { prisma } = require('../prisma/client');
const { ensureDbConnected } = require('../config/db');
const { sendWelcomeEmail, sendOtpEmail, sendContactEmail } = require('../services/emailService');
const { withCircuitBreaker } = require('../utils/circuitBreaker');
const { hashPassword, verifyPassword, needsRehash } = require('../utils/passwordHash');
const { writeAuditLog } = require('../utils/auditLog');
const { decryptHistoryRecord } = require('../utils/fieldCrypto');

// JWT_SECRET must be set in environment - no fallback for security
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required. Set a strong random secret (min 32 chars).');
}
if (JWT_SECRET.length < 32) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be at least 32 characters in production.');
  }
  console.warn('⚠️ JWT_SECRET is shorter than 32 characters. Use a stronger secret in production.');
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_OTP_ATTEMPTS = 5;

let dummyPasswordHashPromise = null;
function getDummyPasswordHash() {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = hashPassword('medverify-timing-equalizer-placeholder-not-a-real-secret');
  }
  return dummyPasswordHashPromise;
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 && EMAIL_REGEX.test(email);
}

function hashOtp(emailKey, otpCode) {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${emailKey}:${otpCode}`)
    .digest('hex');
}

function verifyOtpHash(emailKey, otpCode, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash) return false;
  const expectedHash = hashOtp(emailKey, otpCode);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (expectedBuf.length !== storedBuf.length || expectedBuf.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, storedBuf);
}

// Role-based access control (RBAC) allowlist — defaults every account to 'USER'
function resolveUserRole(email) {
  const admins = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return email && admins.includes(email.toLowerCase()) ? 'ADMIN' : 'USER';
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    const role = req.user?.role || 'USER';
    if (!allowedRoles.includes(role)) {
      return res.status(403).json({
        success: false,
        error: 'Insufficient permissions for this resource.',
        code: 'FORBIDDEN'
      });
    }
    return next();
  };
}

// Generate our own JWT for session
const SESSION_COOKIE_NAME = 'mv_token';
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const SESSION_LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;
const REGISTER_ACCEPTED_MESSAGE = 'Registration request accepted. If this email is available, your account has been created; otherwise please sign in.';

const generateToken = (user, jti = crypto.randomUUID()) => {
  const role = resolveUserRole(user.email);
  // Keep JWT compact (cookies cap at ~4KB); picture & points are loaded fresh in authenticateToken
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name, role, jti },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '7d' }
  );
};

const ALLOWED_CARTOON_AVATARS = new Set([
  '/avatars/avatar-doc-mint.svg',
  '/avatars/avatar-nurse-coral.svg',
  '/avatars/avatar-scientist-teal.svg',
  '/avatars/avatar-owl-sage.svg',
  '/avatars/avatar-cat-amber.svg',
  '/avatars/avatar-fox-rose.svg',
  '/avatars/avatar-bot-slate.svg',
  '/avatars/avatar-panda-lavender.svg',
]);

const MAX_AVATAR_DATA_URI_LEN = 150_000;
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;

function validateProfilePicture(picture) {
  if (picture === null || picture === '') {
    return { valid: true, value: null, avatarType: 'none' };
  }
  if (typeof picture !== 'string') {
    return { valid: false };
  }
  const trimmed = picture.trim();
  if (!trimmed) {
    return { valid: true, value: null, avatarType: 'none' };
  }
  if (ALLOWED_CARTOON_AVATARS.has(trimmed)) {
    return { valid: true, value: trimmed, avatarType: 'cartoon' };
  }
  if (trimmed.length <= MAX_AVATAR_DATA_URI_LEN && SAFE_DATA_IMAGE_REGEX.test(trimmed)) {
    return { valid: true, value: trimmed, avatarType: 'upload' };
  }
  if (trimmed.length <= 512) {
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.protocol === 'https:' &&
        (parsed.hostname === 'lh3.googleusercontent.com' || parsed.hostname === 'images.unsplash.com')
      ) {
        return { valid: true, value: trimmed, avatarType: 'external' };
      }
    } catch {
      return { valid: false };
    }
  }
  return { valid: false };
}

async function createSessionForUser(user, req) {
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  const userAgent = String(req?.headers?.['user-agent'] || '').slice(0, 512) || null;
  const ipAddress = String(req?.ip || req?.socket?.remoteAddress || '').slice(0, 128) || null;

  if (typeof prisma.session?.create === 'function') {
    await prisma.session.create({
      data: {
        id: jti,
        userId: user.id,
        userAgent,
        ipAddress,
        expiresAt
      }
    });
  }

  const token = generateToken(user, jti);
  return { token, sessionId: jti, expiresAt };
}

async function cleanupExpiredOtps() {
  if (typeof prisma.otp?.deleteMany !== 'function') {
    return 0;
  }
  try {
    const result = await prisma.otp.deleteMany({
      where: { expiresAt: { lt: new Date() } }
    });
    return result?.count ?? 0;
  } catch (err) {
    console.error('⚠️ Expired OTP cleanup failed:', err.message);
    return 0;
  }
}

async function cleanupExpiredSessions() {
  if (typeof prisma.session?.deleteMany !== 'function') {
    return 0;
  }
  try {
    const now = new Date();
    const revokedCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const result = await prisma.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: now } },
          { revokedAt: { lt: revokedCutoff } }
        ]
      }
    });
    return result?.count ?? 0;
  } catch (err) {
    console.error('⚠️ Expired session cleanup failed:', err.message);
    return 0;
  }
}

function extractRequestToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return readCookieToken(req.headers.cookie);
}

function setSessionCookie(res, token) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];
  if (process.env.NODE_ENV === 'production') {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  if (process.env.NODE_ENV === 'production') {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function readCookieToken(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return '';
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return '';
}

/**
 * POST /api/auth/register
 * Body: { email, password, name }
 * Always returns a uniform 202 response for both new and duplicate emails (no status,
 * body, cookie, or password-hashing timing signal) to prevent account enumeration.
 */
router.post('/auth/register', async (req, res) => {
  try {
    const { email, password, name } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string' || typeof name !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Email, password, and name are required and must be valid strings',
        code: 'MISSING_FIELDS'
      });
    }

    const emailKey = normalizeEmail(email);
    const trimmedName = name.trim();

    if (!emailKey || !password || !trimmedName) {
      return res.status(400).json({
        success: false,
        error: 'Email, password, and name are required',
        code: 'MISSING_FIELDS'
      });
    }

    if (!isValidEmail(emailKey)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address',
        code: 'INVALID_EMAIL'
      });
    }

    if (trimmedName.length > 100) {
      return res.status(400).json({
        success: false,
        error: 'Name must be 100 characters or fewer',
        code: 'INVALID_NAME'
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'Password must be between 8 and 128 characters long',
        code: 'WEAK_PASSWORD'
      });
    }

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable. Please try again later.',
        code: 'DB_UNAVAILABLE'
      });
    }

    // Compute password hash before lookup to equalize timing between new and duplicate emails
    const passwordHash = await hashPassword(password);

    const existingUser = await prisma.user.findUnique({
      where: { email: emailKey }
    });

    if (existingUser) {
      writeAuditLog({
        userId: existingUser.id,
        action: 'auth.register_duplicate',
        resource: 'user',
        resourceId: existingUser.id,
        req
      }).catch(() => {});

      return res.status(202).json({
        success: true,
        message: REGISTER_ACCEPTED_MESSAGE
      });
    }

    const user = await prisma.user.create({
      data: {
        email: emailKey,
        name: trimmedName,
        passwordHash,
        points: 0
      }
    });

    // Send welcome email (non-blocking)
    withCircuitBreaker('email', () => sendWelcomeEmail(user.email, user.name))
      .catch(err => console.error('Welcome email failed:', err.message));

    writeAuditLog({
      userId: user.id,
      action: 'auth.register',
      resource: 'user',
      resourceId: user.id,
      req
    }).catch(() => {});

    return res.status(202).json({
      success: true,
      message: REGISTER_ACCEPTED_MESSAGE
    });
  } catch (err) {
    if (err.code === 'P2002') {
      writeAuditLog({
        userId: null,
        action: 'auth.register_duplicate',
        resource: 'user',
        resourceId: null,
        metadata: { reason: 'unique_conflict' },
        req
      }).catch(() => {});

      return res.status(202).json({
        success: true,
        message: REGISTER_ACCEPTED_MESSAGE
      });
    }
    console.error('❌ Register error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error during registration',
      code: 'REGISTRATION_FAILED'
    });
  }
});

/**
 * POST /api/auth/login
 * Body: { email, password }
 */
router.post('/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({
        success: false,
        error: 'Email and password are required',
        code: 'MISSING_CREDENTIALS'
      });
    }

    const emailKey = normalizeEmail(email);
    if (!isValidEmail(emailKey) || password.length > 128) {
      writeAuditLog({
        userId: null,
        action: 'auth.login_failed',
        resource: 'auth',
        resourceId: null,
        metadata: { reason: 'invalid_input' },
        req
      }).catch(() => {});

      return res.status(401).json({
        success: false,
        error: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS'
      });
    }

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const user = await prisma.user.findUnique({
      where: { email: emailKey }
    });

    if (!user || !user.passwordHash) {
      // Equalize response timing against real password verification to avoid account enumeration
      await verifyPassword(password, await getDummyPasswordHash()).catch(() => false);
      writeAuditLog({
        userId: user?.id || null,
        action: 'auth.login_failed',
        resource: 'auth',
        resourceId: user?.id || null,
        metadata: { reason: 'invalid_credentials' },
        req
      }).catch(() => {});

      return res.status(401).json({
        success: false,
        error: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS'
      });
    }

    const validPassword = await verifyPassword(password, user.passwordHash);
    if (!validPassword) {
      writeAuditLog({
        userId: user.id,
        action: 'auth.login_failed',
        resource: 'auth',
        resourceId: user.id,
        metadata: { reason: 'invalid_credentials' },
        req
      }).catch(() => {});

      return res.status(401).json({
        success: false,
        error: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS'
      });
    }

    // Opportunistically upgrade legacy bcrypt hashes to Argon2id on successful login
    if (needsRehash(user.passwordHash) && typeof prisma.user.update === 'function') {
      hashPassword(password)
        .then((upgradedHash) =>
          prisma.user.update({ where: { id: user.id }, data: { passwordHash: upgradedHash } })
        )
        .catch(() => {});
    }

    const { token, sessionId } = await createSessionForUser(user, req);
    setSessionCookie(res, token);

    writeAuditLog({
      userId: user.id,
      action: 'auth.login_success',
      resource: 'session',
      resourceId: sessionId,
      req
    }).catch(() => {});

    res.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        points: user.points,
        picture: user.picture
      }
    });
  } catch (err) {
    console.error('❌ Login error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error during login',
      code: 'LOGIN_FAILED'
    });
  }
});

/**
 * POST /api/auth/send-otp
 * Body: { email }
 */
router.post('/auth/send-otp', async (req, res) => {
  try {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({
        success: false,
        error: 'Email address is required',
        code: 'MISSING_EMAIL'
      });
    }

    const emailKey = normalizeEmail(email);
    if (!isValidEmail(emailKey)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address',
        code: 'INVALID_EMAIL'
      });
    }

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    // Opportunistically purge expired OTP records without blocking the request
    cleanupExpiredOtps().catch(() => {});

    // Enforce per-email resend cooldown (60s) to mitigate OTP inbox flooding across rotating IPs
    const OTP_COOLDOWN_MS = 60 * 1000;
    if (typeof prisma.otp?.findUnique === 'function') {
      const existingOtp = await prisma.otp.findUnique({
        where: { email: emailKey },
        select: { createdAt: true }
      });
      if (existingOtp?.createdAt) {
        const elapsedMs = Date.now() - new Date(existingOtp.createdAt).getTime();
        if (elapsedMs >= 0 && elapsedMs < OTP_COOLDOWN_MS) {
          const retryAfterSeconds = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsedMs) / 1000));
          res.set('Retry-After', String(retryAfterSeconds));
          return res.status(429).json({
            success: false,
            error: `Please wait ${retryAfterSeconds}s before requesting another code.`,
            code: 'OTP_COOLDOWN',
            retryAfterSeconds
          });
        }
      }
    }

    // Generate cryptographically secure 6-digit OTP (60s TTL) and store only keyed HMAC hash
    const OTP_TTL_SECONDS = 60;
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const otpHash = hashOtp(emailKey, otpCode);
    const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000);

    await prisma.otp.upsert({
      where: { email: emailKey },
      update: {
        otp: otpHash,
        attempts: 0,
        createdAt: new Date(),
        expiresAt
      },
      create: {
        email: emailKey,
        otp: otpHash,
        attempts: 0,
        expiresAt
      }
    });

    // Send email with OTP; roll back the stored OTP row if delivery fails so cooldown doesn't lock out retries
    const rollbackOtp = () => {
      if (typeof prisma.otp?.deleteMany === 'function') {
        return prisma.otp.deleteMany({ where: { email: emailKey, otp: otpHash } }).catch(() => {});
      }
      return Promise.resolve();
    };

    let emailSent = false;
    try {
      emailSent = await withCircuitBreaker('email', () => sendOtpEmail(emailKey, otpCode, OTP_TTL_SECONDS));
    } catch (emailErr) {
      await rollbackOtp();
      console.error('❌ Send OTP email failure:', emailErr.message);
      return res.status(503).json({
        success: false,
        error: 'Verification email service is temporarily unavailable. Please try again shortly.',
        code: 'EMAIL_SERVICE_UNAVAILABLE'
      });
    }

    if (!emailSent) {
      await rollbackOtp();
      return res.status(500).json({
        success: false,
        error: 'Failed to send verification code. Please try again.',
        code: 'EMAIL_FAILED'
      });
    }

    writeAuditLog({
      userId: null,
      action: 'auth.otp_sent',
      resource: 'otp',
      resourceId: null,
      req
    }).catch(() => {});

    res.json({
      success: true,
      expiresInSeconds: OTP_TTL_SECONDS,
      message: 'Verification code sent!'
    });
  } catch (err) {
    console.error('❌ Send OTP error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error while sending verification code',
      code: 'OTP_SEND_FAILED'
    });
  }
});

/**
 * POST /api/auth/verify-otp
 * Body: { email, otp, name }
 */
router.post('/auth/verify-otp', async (req, res) => {
  try {
    const { email, otp, name } = req.body || {};
    if (typeof email !== 'string' || typeof otp !== 'string' || !email.trim() || !otp.trim()) {
      return res.status(400).json({
        success: false,
        error: 'Email and verification code are required',
        code: 'MISSING_FIELDS'
      });
    }

    if (name !== undefined && typeof name !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Profile name must be a valid text string.',
        code: 'INVALID_NAME'
      });
    }

    const emailKey = normalizeEmail(email);
    const otpTrimmed = otp.trim();
    const trimmedName = typeof name === 'string' ? name.trim() : '';

    if (!isValidEmail(emailKey)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address',
        code: 'INVALID_EMAIL'
      });
    }

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const txResult = await prisma.$transaction(async (tx) => {
      const otpDoc = await tx.otp.findUnique({
        where: { email: emailKey }
      });

      if (!otpDoc) {
        return { outcome: 'INVALID_OTP' };
      }

      if (otpDoc.expiresAt <= new Date()) {
        await tx.otp.deleteMany({ where: { id: otpDoc.id } });
        return { outcome: 'INVALID_OTP' };
      }

      if (otpDoc.attempts >= MAX_OTP_ATTEMPTS) {
        await tx.otp.deleteMany({ where: { id: otpDoc.id } });
        return { outcome: 'TOO_MANY_ATTEMPTS' };
      }

      if (!verifyOtpHash(emailKey, otpTrimmed, otpDoc.otp)) {
        if (typeof tx.otp.updateMany === 'function') {
          const incremented = await tx.otp.updateMany({
            where: { id: otpDoc.id, otp: otpDoc.otp, attempts: { lt: MAX_OTP_ATTEMPTS } },
            data: { attempts: { increment: 1 } }
          });
          if (incremented.count === 0) {
            await tx.otp.deleteMany({ where: { id: otpDoc.id, attempts: { gte: MAX_OTP_ATTEMPTS } } });
            return { outcome: 'TOO_MANY_ATTEMPTS' };
          }
          const latest = typeof tx.otp.findUnique === 'function'
            ? await tx.otp.findUnique({ where: { id: otpDoc.id }, select: { attempts: true } })
            : null;
          if ((latest?.attempts ?? otpDoc.attempts + 1) >= MAX_OTP_ATTEMPTS) {
            await tx.otp.deleteMany({ where: { id: otpDoc.id, attempts: { gte: MAX_OTP_ATTEMPTS } } });
            return { outcome: 'TOO_MANY_ATTEMPTS' };
          }
        } else {
          const nextAttempts = otpDoc.attempts + 1;
          if (nextAttempts >= MAX_OTP_ATTEMPTS) {
            await tx.otp.deleteMany({ where: { id: otpDoc.id } });
            return { outcome: 'TOO_MANY_ATTEMPTS' };
          }
          await tx.otp.update({
            where: { id: otpDoc.id },
            data: { attempts: { increment: 1 } }
          });
        }
        return { outcome: 'INVALID_OTP' };
      }

      // Check existing user before consuming OTP in case profile name is missing for new registration
      let user = await tx.user.findUnique({ where: { email: emailKey } });
      if (!user && !trimmedName) {
        return { outcome: 'MISSING_NAME' };
      }
      if (!user && trimmedName.length > 100) {
        return { outcome: 'INVALID_NAME' };
      }

      // Atomically consume the OTP so concurrent requests cannot reuse or bypass attempt caps
      const consumed = await tx.otp.deleteMany({
        where: {
          id: otpDoc.id,
          otp: otpDoc.otp,
          expiresAt: { gt: new Date() },
          attempts: { lt: MAX_OTP_ATTEMPTS }
        }
      });

      if (consumed.count !== 1) {
        return { outcome: 'INVALID_OTP' };
      }

      let isNewUser = false;
      if (!user) {
        user = await tx.user.create({
          data: {
            name: trimmedName,
            email: emailKey,
            points: 0,
            emailVerified: true
          }
        });
        isNewUser = true;
      } else if (!user.emailVerified) {
        user = await tx.user.update({
          where: { id: user.id },
          data: { emailVerified: true }
        });
      }

      return { outcome: 'OK', user, isNewUser };
    });

    if (txResult.outcome === 'TOO_MANY_ATTEMPTS') {
      writeAuditLog({
        userId: null,
        action: 'auth.otp_failed',
        resource: 'otp',
        resourceId: null,
        metadata: { reason: 'too_many_attempts' },
        req
      }).catch(() => {});

      return res.status(429).json({
        success: false,
        error: 'Too many invalid verification attempts. Please request a new code.',
        code: 'TOO_MANY_OTP_ATTEMPTS'
      });
    }

    if (txResult.outcome === 'MISSING_NAME') {
      return res.status(400).json({
        success: false,
        error: 'Profile name is required to complete registration.',
        code: 'MISSING_NAME'
      });
    }

    if (txResult.outcome === 'INVALID_NAME') {
      return res.status(400).json({
        success: false,
        error: 'Profile name must be 100 characters or fewer.',
        code: 'INVALID_NAME'
      });
    }

    if (txResult.outcome !== 'OK') {
      writeAuditLog({
        userId: null,
        action: 'auth.otp_failed',
        resource: 'otp',
        resourceId: null,
        metadata: { reason: 'invalid_or_expired_otp' },
        req
      }).catch(() => {});

      return res.status(400).json({
        success: false,
        error: 'Invalid or expired verification code. Please check your email and try again.',
        code: 'INVALID_OTP'
      });
    }

    const { user, isNewUser } = txResult;

    if (isNewUser) {
      withCircuitBreaker('email', () => sendWelcomeEmail(user.email, user.name))
        .catch(err => console.error('Welcome email failed:', err.message));
    }

    const { token, sessionId } = await createSessionForUser(user, req);
    setSessionCookie(res, token);

    writeAuditLog({
      userId: user.id,
      action: 'auth.otp_verified',
      resource: 'session',
      resourceId: sessionId,
      metadata: { isNewUser },
      req
    }).catch(() => {});

    res.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        points: user.points,
        picture: user.picture
      }
    });
  } catch (err) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        success: false,
        error: 'An account with this email already exists',
        code: 'EMAIL_EXISTS'
      });
    }
    console.error('❌ Verify OTP error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error during verification',
      code: 'OTP_VERIFY_FAILED'
    });
  }
});

/**
 * POST /api/auth/google
 * Body: { credential, mockProfile? }
 */
router.post('/auth/google', async (req, res) => {
  try {
    const { credential, mockProfile } = req.body || {};

    let payloadData = null;

    if (mockProfile !== undefined) {
      if (process.env.NODE_ENV !== 'development' || process.env.ALLOW_MOCK_AUTH !== 'true') {
        return res.status(403).json({
          success: false,
          error: 'Mock authentication is disabled in this environment',
          code: 'MOCK_AUTH_DISABLED'
        });
      }

      if (!mockProfile || typeof mockProfile !== 'object' || Array.isArray(mockProfile)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid mockProfile payload',
          code: 'INVALID_MOCK_PROFILE'
        });
      }

      const mockEmail = typeof mockProfile.email === 'string' && mockProfile.email.trim()
        ? normalizeEmail(mockProfile.email)
        : 'guest@medverify.pro';

      let mockPicture = 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?w=120&h=120&fit=crop&q=80';
      if (mockProfile.picture !== undefined) {
        const picCheck = validateProfilePicture(mockProfile.picture);
        mockPicture = picCheck.valid ? picCheck.value : null;
      }

      payloadData = {
        sub: typeof mockProfile.id === 'string' && mockProfile.id.trim() ? mockProfile.id.trim() : 'mock-id-123',
        email: mockEmail,
        email_verified: true,
        name: typeof mockProfile.name === 'string' && mockProfile.name.trim() ? mockProfile.name.trim() : 'Dr. Guest Clinician',
        picture: mockPicture,
      };
    } else if (typeof credential === 'string' && credential.trim()) {
      const googleClientId = process.env.GOOGLE_CLIENT_ID;
      if (!googleClientId) {
        return res.status(500).json({
          success: false,
          error: 'Google Sign-In is not configured on the server',
          code: 'GOOGLE_NOT_CONFIGURED'
        });
      }

      try {
        const { OAuth2Client } = require('google-auth-library');
        const client = new OAuth2Client(googleClientId);

        const ticket = await client.verifyIdToken({
          idToken: credential.trim(),
          audience: googleClientId
        });

        payloadData = ticket.getPayload();
      } catch (verifyErr) {
        console.warn('⚠️ Google token verification failed:', verifyErr.message);
        return res.status(401).json({
          success: false,
          error: 'Invalid or expired Google identity token',
          code: 'INVALID_GOOGLE_TOKEN'
        });
      }

      if (!payloadData || !payloadData.sub || typeof payloadData.email !== 'string') {
        return res.status(401).json({
          success: false,
          error: 'Invalid Google identity token',
          code: 'INVALID_GOOGLE_TOKEN'
        });
      }

      if (payloadData.email_verified !== true) {
        return res.status(401).json({
          success: false,
          error: 'Google account email address is not verified',
          code: 'UNVERIFIED_GOOGLE_EMAIL'
        });
      }

      const nowSecs = Math.floor(Date.now() / 1000);
      if (payloadData.exp && payloadData.exp < nowSecs) {
        return res.status(401).json({
          success: false,
          error: 'Google token has expired',
          code: 'TOKEN_EXPIRED'
        });
      }
    } else {
      return res.status(400).json({
        success: false,
        error: 'Missing credential token',
        code: 'MISSING_CREDENTIAL'
      });
    }

    const emailKey = normalizeEmail(payloadData.email);
    if (!isValidEmail(emailKey)) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email in Google identity token',
        code: 'INVALID_GOOGLE_TOKEN'
      });
    }

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    let user = await prisma.user.findUnique({
      where: { email: emailKey }
    });
    let isNewUser = false;
    let passwordCleared = false;

    if (!user) {
      const displayName = (typeof payloadData.name === 'string' && payloadData.name.trim())
        ? payloadData.name.trim().slice(0, 100)
        : emailKey.split('@')[0];

      user = await prisma.user.create({
        data: {
          name: displayName,
          email: emailKey,
          googleId: payloadData.sub,
          ...(typeof payloadData.picture === 'string' && payloadData.picture.trim()
            ? { picture: payloadData.picture.trim() }
            : payloadData.picture === null
              ? { picture: null }
              : {}),
          points: 0,
          emailVerified: true
        }
      });
      isNewUser = true;

      withCircuitBreaker('email', () => sendWelcomeEmail(user.email, user.name))
        .catch(err => console.error('Welcome email failed:', err.message));
    } else if (!user.googleId) {
      const shouldClearPassword = !user.emailVerified;
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId: payloadData.sub,
          emailVerified: true,
          ...(shouldClearPassword ? { passwordHash: null } : {})
        }
      });
      if (shouldClearPassword && typeof prisma.session?.updateMany === 'function') {
        await prisma.session.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() }
        });
      }
      passwordCleared = shouldClearPassword;
    } else if (user.googleId !== payloadData.sub) {
      return res.status(409).json({
        success: false,
        error: 'This email is already linked to a different Google account',
        code: 'GOOGLE_ACCOUNT_MISMATCH'
      });
    }

    const { token, sessionId } = await createSessionForUser(user, req);
    setSessionCookie(res, token);

    writeAuditLog({
      userId: user.id,
      action: 'auth.google_login',
      resource: 'session',
      resourceId: sessionId,
      metadata: {
        isNewUser,
        isMock: mockProfile !== undefined,
        ...(passwordCleared ? { passwordCleared: true } : {})
      },
      req
    }).catch(() => {});

    res.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        points: user.points,
        picture: user.picture
      }
    });
  } catch (err) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        success: false,
        error: 'An account with this email or Google ID already exists',
        code: 'DUPLICATE_ACCOUNT'
      });
    }
    console.error('❌ Google auth error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error during Google auth',
      code: 'GOOGLE_AUTH_FAILED'
    });
  }
});

/**
 * JWT Authentication Middleware
 */
const authenticateToken = async (req, res, next) => {
  const token = extractRequestToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Access denied. No token provided.',
      code: 'NO_TOKEN'
    });
  }

  let verified;
  try {
    verified = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({
      success: false,
      error: 'Invalid or expired session',
      code: 'INVALID_TOKEN'
    });
  }

  if (!verified || typeof verified.id !== 'string' || !verified.id) {
    return res.status(401).json({
      success: false,
      error: 'Invalid or expired session',
      code: 'INVALID_TOKEN'
    });
  }

  try {
    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const sessionId = typeof verified.jti === 'string' && verified.jti.length > 0 ? verified.jti : null;
    if (typeof prisma.session?.findUnique === 'function') {
      if (!sessionId) {
        return res.status(401).json({
          success: false,
          error: 'Invalid or expired session',
          code: 'INVALID_TOKEN'
        });
      }

      const session = await prisma.session.findUnique({
        where: { id: sessionId },
        select: { id: true, userId: true, revokedAt: true, expiresAt: true, lastSeenAt: true }
      });

      const now = Date.now();
      const expiresMs = session?.expiresAt ? new Date(session.expiresAt).getTime() : 0;
      if (
        !session ||
        session.userId !== verified.id ||
        session.revokedAt ||
        !Number.isFinite(expiresMs) ||
        expiresMs <= now
      ) {
        return res.status(401).json({
          success: false,
          error: 'Invalid or expired session',
          code: 'INVALID_TOKEN'
        });
      }

      if (typeof prisma.session?.update === 'function') {
        const lastSeenMs = session.lastSeenAt ? new Date(session.lastSeenAt).getTime() : 0;
        if (!Number.isFinite(lastSeenMs) || now - lastSeenMs > SESSION_LAST_SEEN_THROTTLE_MS) {
          prisma.session.update({
            where: { id: sessionId },
            data: { lastSeenAt: new Date(now) }
          }).catch(() => {});
        }
      }
    }

    const user = await prisma.user.findUnique({
      where: { id: verified.id },
      select: { id: true, name: true, email: true, points: true, picture: true, createdAt: true }
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid or expired session',
        code: 'INVALID_TOKEN'
      });
    }

    req.sessionId = sessionId;
    req.user = { ...user, role: resolveUserRole(user.email) };
    next();
  } catch (err) {
    console.error('❌ Auth middleware DB error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Server error validating session',
      code: 'AUTH_VALIDATION_FAILED'
    });
  }
};

/**
 * POST /api/auth/logout
 * Revokes the tracked server-side session (when present) and clears the HttpOnly cookie
 */
router.post('/auth/logout', async (req, res) => {
  let userId = null;
  let sessionId = null;

  try {
    const token = extractRequestToken(req);
    if (token) {
      const verified = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      if (verified && typeof verified.id === 'string' && verified.id) {
        userId = verified.id;
      }
      if (verified && typeof verified.jti === 'string' && verified.jti) {
        sessionId = verified.jti;
      }
      if (sessionId && userId && typeof prisma.session?.updateMany === 'function') {
        const dbOnline = await ensureDbConnected();
        if (dbOnline) {
          await prisma.session.updateMany({
            where: { id: sessionId, userId, revokedAt: null },
            data: { revokedAt: new Date() }
          });
        }
      }
    }
  } catch {
    // Ignore invalid/expired tokens and DB errors on logout — still clear cookie
  }

  writeAuditLog({
    userId,
    action: 'auth.logout',
    resource: 'session',
    resourceId: sessionId,
    req
  }).catch(() => {});

  clearSessionCookie(res);
  res.json({ success: true, message: 'Signed out' });
});

/**
 * PATCH /api/auth/profile
 * Body: { name?: string, picture?: string | null }
 * Updates the authenticated user's display name and profile photo / cartoon avatar
 */
router.patch('/auth/profile', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    const updateData = {};
    let avatarType = null;

    if (Object.prototype.hasOwnProperty.call(body, 'name')) {
      if (typeof body.name !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'Display name must be a valid text string.',
          code: 'INVALID_NAME'
        });
      }
      const trimmedName = body.name.trim();
      if (!trimmedName || trimmedName.length > 100) {
        return res.status(400).json({
          success: false,
          error: 'Display name must be between 1 and 100 characters.',
          code: 'INVALID_NAME'
        });
      }
      updateData.name = trimmedName;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'picture')) {
      const check = validateProfilePicture(body.picture);
      if (!check.valid) {
        return res.status(400).json({
          success: false,
          error: 'Profile photo must be a valid cartoon avatar or PNG/JPG/WEBP image under 150 KB.',
          code: 'INVALID_PICTURE'
        });
      }
      updateData.picture = check.value;
      avatarType = check.avatarType;
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Provide a name or profile photo to update.',
        code: 'NO_FIELDS_TO_UPDATE'
      });
    }

    const dbOnline = await ensureDbConnected();
    if (!dbOnline) {
      return res.status(503).json({
        success: false,
        error: 'Database service is currently unavailable.',
        code: 'DB_UNAVAILABLE'
      });
    }

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: updateData,
      select: { id: true, name: true, email: true, points: true, picture: true, createdAt: true }
    });

    writeAuditLog({
      userId: req.user.id,
      action: 'profile.update',
      resource: 'user',
      resourceId: req.user.id,
      metadata: {
        updatedFields: Object.keys(updateData),
        ...(avatarType && { avatarType }),
        ...(updateData.name && { nameLength: updateData.name.length }),
      },
      req
    }).catch(() => {});

    return res.json({
      success: true,
      user: { ...updated, role: resolveUserRole(updated.email) }
    });
  } catch (err) {
    console.error('❌ Update profile error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Server error while updating profile',
      code: 'PROFILE_UPDATE_FAILED'
    });
  }
});

/**
 * GET /api/auth/sessions
 * Lists active (non-revoked, unexpired) sessions for the authenticated user
 */
router.get('/auth/sessions', authenticateToken, async (req, res) => {
  try {
    if (typeof prisma.session?.findMany !== 'function') {
      return res.json({ success: true, sessions: [] });
    }

    const rows = await prisma.session.findMany({
      where: {
        userId: req.user.id,
        revokedAt: null,
        expiresAt: { gt: new Date() }
      },
      orderBy: { lastSeenAt: 'desc' },
      select: {
        id: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        lastSeenAt: true,
        expiresAt: true
      }
    });

    const sessions = rows.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      ipAddress: s.ipAddress,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: s.expiresAt,
      isCurrent: Boolean(req.sessionId && s.id === req.sessionId)
    }));

    res.json({ success: true, sessions });
  } catch (err) {
    console.error('❌ List sessions error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Failed to load active sessions',
      code: 'SESSIONS_LIST_FAILED'
    });
  }
});

/**
 * POST /api/auth/sessions/revoke-others
 * Revokes all active sessions for the authenticated user except the current session
 */
router.post('/auth/sessions/revoke-others', authenticateToken, async (req, res) => {
  try {
    if (typeof prisma.session?.updateMany !== 'function') {
      return res.json({ success: true, revokedCount: 0 });
    }

    const where = {
      userId: req.user.id,
      revokedAt: null
    };
    if (req.sessionId) {
      where.id = { not: req.sessionId };
    }

    const result = await prisma.session.updateMany({
      where,
      data: { revokedAt: new Date() }
    });

    const revokedCount = result?.count ?? 0;

    writeAuditLog({
      userId: req.user.id,
      action: 'session.revoke_others',
      resource: 'session',
      resourceId: req.sessionId || null,
      metadata: { revokedCount },
      req
    }).catch(() => {});

    res.json({ success: true, revokedCount });
  } catch (err) {
    console.error('❌ Revoke other sessions error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Failed to revoke other sessions',
      code: 'SESSION_REVOKE_OTHERS_FAILED'
    });
  }
});

/**
 * DELETE /api/auth/sessions/:sessionId
 * Revokes a specific active session owned by the authenticated user
 */
router.delete('/auth/sessions/:sessionId', authenticateToken, async (req, res) => {
  try {
    const rawId = req.params?.sessionId;
    const sessionId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!sessionId || sessionId.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'Invalid session identifier',
        code: 'INVALID_SESSION_ID'
      });
    }

    if (typeof prisma.session?.updateMany !== 'function') {
      return res.status(404).json({
        success: false,
        error: 'Session not found or already revoked',
        code: 'SESSION_NOT_FOUND'
      });
    }

    const result = await prisma.session.updateMany({
      where: {
        id: sessionId,
        userId: req.user.id,
        revokedAt: null
      },
      data: { revokedAt: new Date() }
    });

    if (!result || result.count === 0) {
      return res.status(404).json({
        success: false,
        error: 'Session not found or already revoked',
        code: 'SESSION_NOT_FOUND'
      });
    }

    const isCurrent = Boolean(req.sessionId && sessionId === req.sessionId);
    if (isCurrent) {
      clearSessionCookie(res);
    }

    writeAuditLog({
      userId: req.user.id,
      action: 'session.revoke',
      resource: 'session',
      resourceId: sessionId,
      metadata: { isCurrent },
      req
    }).catch(() => {});

    res.json({ success: true, revokedId: sessionId, isCurrent });
  } catch (err) {
    console.error('❌ Revoke session error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Failed to revoke session',
      code: 'SESSION_REVOKE_FAILED'
    });
  }
});

/**
 * GET /api/auth/me
 * Returns the latest user profile and points
 */
router.get('/auth/me', authenticateToken, (req, res) => {
  res.json({ success: true, user: req.user });
});

/**
 * GET /api/auth/export
 * DPDP Act Right to Access / Data Portability: exports authenticated user's safe profile,
 * saved verification reports, and session metadata as a downloadable JSON attachment.
 */
router.get('/auth/export', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        name: true,
        email: true,
        picture: true,
        points: true,
        emailVerified: true,
        createdAt: true
      }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'Account not found.',
        code: 'USER_NOT_FOUND'
      });
    }

    const rawSavedReports = typeof prisma.history?.findMany === 'function'
      ? await prisma.history.findMany({
          where: { userId: req.user.id },
          orderBy: { savedAt: 'desc' },
          select: {
            id: true,
            claim: true,
            verdict: true,
            confidence: true,
            synthesis: true,
            sources: true,
            savedAt: true
          }
        })
      : [];
    const savedReports = rawSavedReports.map((item) => decryptHistoryRecord(item));

    const sessions = typeof prisma.session?.findMany === 'function'
      ? await prisma.session.findMany({
          where: { userId: req.user.id },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            userAgent: true,
            ipAddress: true,
            createdAt: true,
            lastSeenAt: true,
            expiresAt: true,
            revokedAt: true
          }
        })
      : [];

    const exportedAt = new Date().toISOString();
    res.setHeader('Content-Disposition', 'attachment; filename="medverify-data-export.json"');

    writeAuditLog({
      userId: req.user.id,
      action: 'auth.data_export',
      resource: 'user',
      resourceId: req.user.id,
      metadata: { reportCount: savedReports.length, sessionCount: sessions.length },
      req
    }).catch(() => {});

    return res.json({
      success: true,
      exportedAt,
      user,
      savedReports,
      sessions
    });
  } catch (err) {
    console.error('❌ Data export error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to export account data.',
      code: 'DATA_EXPORT_FAILED'
    });
  }
});

/**
 * DELETE /api/auth/account
 * Body: { confirm: 'DELETE' }
 * DPDP Act Right to Erasure: permanently deletes the authenticated user, OTP records,
 * and cascaded History/Session rows, then writes an anonymized audit log entry.
 */
router.delete('/auth/account', authenticateToken, async (req, res) => {
  try {
    if (req.body?.confirm !== 'DELETE') {
      return res.status(400).json({
        success: false,
        error: 'Please confirm permanent account deletion by sending confirm: "DELETE".',
        code: 'CONFIRMATION_REQUIRED'
      });
    }

    const emailKey = typeof req.user.email === 'string' ? req.user.email.toLowerCase() : null;

    const executeDelete = async (tx) => {
      if (typeof tx.user?.delete !== 'function') {
        return { notSupported: true };
      }

      if (emailKey) {
        if (typeof tx.otp?.deleteMany === 'function') {
          await tx.otp.deleteMany({ where: { email: emailKey } });
        } else if (typeof prisma.otp?.deleteMany === 'function') {
          await prisma.otp.deleteMany({ where: { email: emailKey } });
        }
      }

      await tx.user.delete({ where: { id: req.user.id } });
      return { notSupported: false };
    };

    const result = typeof prisma.$transaction === 'function'
      ? await prisma.$transaction(executeDelete)
      : await executeDelete(prisma);

    if (result?.notSupported) {
      return res.status(501).json({
        success: false,
        error: 'Account deletion is not supported in this environment.',
        code: 'NOT_SUPPORTED'
      });
    }

    clearSessionCookie(res);

    writeAuditLog({
      userId: null,
      action: 'auth.account_delete',
      resource: 'user',
      resourceId: null,
      metadata: { deleted: true },
      req
    }).catch(() => {});

    return res.json({
      success: true,
      message: 'Account and associated personal data permanently deleted.'
    });
  } catch (err) {
    if (err.code === 'P2025') {
      clearSessionCookie(res);
      return res.status(404).json({
        success: false,
        error: 'Account not found.',
        code: 'NOT_FOUND'
      });
    }
    console.error('❌ Account deletion error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to delete account.',
      code: 'ACCOUNT_DELETE_FAILED'
    });
  }
});

/**
 * POST /api/contact
 * Body: { name, email, subject, message }
 */
router.post('/contact', async (req, res) => {
  try {
    const { name, email, subject, message } = req.body || {};

    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof subject !== 'string' ||
      typeof message !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        error: 'Please provide all required fields',
        code: 'MISSING_FIELDS'
      });
    }

    const trimmedName = name.trim();
    const trimmedSubject = subject.trim();
    const trimmedMessage = message.trim();

    if (!trimmedName || !email.trim() || !trimmedSubject || !trimmedMessage) {
      return res.status(400).json({
        success: false,
        error: 'Please provide all required fields',
        code: 'MISSING_FIELDS'
      });
    }

    if (trimmedName.length > 100 || trimmedSubject.length > 200 || trimmedMessage.length > 5000) {
      return res.status(400).json({
        success: false,
        error: 'Contact fields exceed maximum length (name: 100, subject: 200, message: 5000 characters).',
        code: 'FIELD_TOO_LONG'
      });
    }

    const emailKey = normalizeEmail(email);
    if (!isValidEmail(emailKey)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address',
        code: 'INVALID_EMAIL'
      });
    }

    let emailSent = false;
    try {
      emailSent = await withCircuitBreaker('email', () =>
        sendContactEmail(trimmedName, emailKey, trimmedSubject, trimmedMessage)
      );
    } catch (emailErr) {
      console.error('❌ Contact email failure:', emailErr.message);
      return res.status(503).json({
        success: false,
        error: 'Email service is temporarily unavailable. Please try again later.',
        code: 'EMAIL_SERVICE_UNAVAILABLE'
      });
    }

    if (!emailSent) {
      return res.status(500).json({
        success: false,
        error: 'Failed to submit contact request. Please try again.',
        code: 'EMAIL_FAILED'
      });
    }

    res.json({ success: true, message: 'Message sent successfully!' });
  } catch (err) {
    console.error('❌ Contact route error:', err.message);
    res.status(500).json({
      success: false,
      error: 'Server error while sending feedback',
      code: 'CONTACT_FAILED'
    });
  }
});

module.exports = {
  router,
  authenticateToken,
  requireRole,
  resolveUserRole,
  JWT_SECRET,
  cleanupExpiredOtps,
  cleanupExpiredSessions
};
