const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { prisma } = require('../prisma/client');
const { ensureDbConnected } = require('../config/db');
const { sendWelcomeEmail, sendOtpEmail, sendContactEmail } = require('../services/emailService');
const { withCircuitBreaker } = require('../utils/circuitBreaker');
const { hashPassword, verifyPassword, needsRehash } = require('../utils/passwordHash');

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

const generateToken = (user) => {
  const role = resolveUserRole(user.email);
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name, picture: user.picture, points: user.points, role },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '7d' }
  );
};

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

    const existingUser = await prisma.user.findUnique({
      where: { email: emailKey }
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        error: 'An account with this email already exists',
        code: 'EMAIL_EXISTS'
      });
    }

    const passwordHash = await hashPassword(password);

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

    const token = generateToken(user);
    setSessionCookie(res, token);

    res.status(201).json({
      success: true,
      token,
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
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS'
      });
    }

    const validPassword = await verifyPassword(password, user.passwordHash);
    if (!validPassword) {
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

    const token = generateToken(user);
    setSessionCookie(res, token);

    res.json({
      success: true,
      token,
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

    const existingUser = await prisma.user.findUnique({
      where: { email: emailKey },
      select: { id: true }
    });

    // Generate cryptographically secure 6-digit OTP and store only keyed HMAC hash
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const otpHash = hashOtp(emailKey, otpCode);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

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

    // Send email with OTP
    let emailSent = false;
    try {
      emailSent = await withCircuitBreaker('email', () => sendOtpEmail(emailKey, otpCode));
    } catch (emailErr) {
      console.error('❌ Send OTP email failure:', emailErr.message);
      return res.status(503).json({
        success: false,
        error: 'Verification email service is temporarily unavailable. Please try again shortly.',
        code: 'EMAIL_SERVICE_UNAVAILABLE'
      });
    }

    if (!emailSent) {
      return res.status(500).json({
        success: false,
        error: 'Failed to send verification code. Please try again.',
        code: 'EMAIL_FAILED'
      });
    }

    res.json({
      success: true,
      isNewUser: !existingUser,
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
        const nextAttempts = otpDoc.attempts + 1;
        if (nextAttempts >= MAX_OTP_ATTEMPTS) {
          await tx.otp.deleteMany({ where: { id: otpDoc.id } });
          return { outcome: 'TOO_MANY_ATTEMPTS' };
        }
        await tx.otp.update({
          where: { id: otpDoc.id },
          data: { attempts: { increment: 1 } }
        });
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

      // Atomically consume the OTP so concurrent requests cannot reuse it
      const consumed = await tx.otp.deleteMany({
        where: {
          id: otpDoc.id,
          otp: otpDoc.otp,
          expiresAt: { gt: new Date() }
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

    const token = generateToken(user);
    setSessionCookie(res, token);
    res.json({
      success: true,
      token,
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

      payloadData = {
        sub: typeof mockProfile.id === 'string' && mockProfile.id.trim() ? mockProfile.id.trim() : 'mock-id-123',
        email: mockEmail,
        email_verified: true,
        name: typeof mockProfile.name === 'string' && mockProfile.name.trim() ? mockProfile.name.trim() : 'Dr. Guest Clinician',
        picture: typeof mockProfile.picture === 'string' && mockProfile.picture.trim()
          ? mockProfile.picture.trim()
          : 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?w=120&h=120&fit=crop&q=80',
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
            : {}),
          points: 0,
          emailVerified: true
        }
      });

      withCircuitBreaker('email', () => sendWelcomeEmail(user.email, user.name))
        .catch(err => console.error('Welcome email failed:', err.message));
    } else if (!user.googleId) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { googleId: payloadData.sub, emailVerified: true }
      });
    } else if (user.googleId !== payloadData.sub) {
      return res.status(409).json({
        success: false,
        error: 'This email is already linked to a different Google account',
        code: 'GOOGLE_ACCOUNT_MISMATCH'
      });
    }

    const token = generateToken(user);
    setSessionCookie(res, token);
    res.json({
      success: true,
      token,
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
  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    token = readCookieToken(req.headers.cookie);
  }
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
 * Clears the HttpOnly session cookie
 */
router.post('/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true, message: 'Signed out' });
});

/**
 * GET /api/auth/me
 * Returns the latest user profile and points
 */
router.get('/auth/me', authenticateToken, (req, res) => {
  res.json({ success: true, user: req.user });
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
      typeof message !== 'string' ||
      !name.trim() ||
      !email.trim() ||
      !subject.trim() ||
      !message.trim()
    ) {
      return res.status(400).json({
        success: false,
        error: 'Please provide all required fields',
        code: 'MISSING_FIELDS'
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
        sendContactEmail(name.trim().slice(0, 100), emailKey, subject.trim().slice(0, 200), message.trim().slice(0, 5000))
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
  JWT_SECRET
};
