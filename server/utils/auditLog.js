const crypto = require('crypto');
const { prisma } = require('../prisma/client');

const GENESIS_HASH = 'GENESIS';

function canonicalize(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        sorted[key] = canonicalize(value[key]);
      }
    }
    return sorted;
  }
  return value;
}

function canonicalStringify(value) {
  return JSON.stringify(canonicalize(value));
}

function normalizeTimestamp(createdAt) {
  if (createdAt === null || createdAt === undefined) return null;
  if (createdAt instanceof Date) return createdAt.toISOString();
  const parsed = new Date(createdAt);
  return Number.isNaN(parsed.getTime()) ? String(createdAt) : parsed.toISOString();
}

function computeAuditHash({
  prevHash = GENESIS_HASH,
  userId = null,
  action,
  resource,
  resourceId = null,
  metadata = null,
  ipAddress = null,
  userAgent = null,
  createdAt,
} = {}) {
  const payload = canonicalStringify({
    prevHash: prevHash || GENESIS_HASH,
    userId: userId ?? null,
    action,
    resource,
    resourceId: resourceId ?? null,
    metadata: metadata ?? null,
    ipAddress: ipAddress ?? null,
    userAgent: userAgent ?? null,
    createdAt: normalizeTimestamp(createdAt),
  });

  return crypto.createHash('sha256').update(payload).digest('hex');
}

async function writeAuditLog({
  userId = null,
  action,
  resource,
  resourceId = null,
  metadata = null,
  req = null,
} = {}) {
  if (!prisma?.auditLog?.create) return null;

  try {
    let prevHash = GENESIS_HASH;
    if (typeof prisma.auditLog.findFirst === 'function') {
      const latest = await prisma.auditLog.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { entryHash: true },
      });
      if (latest?.entryHash) prevHash = latest.entryHash;
    }

    const rawIp = req?.ip || req?.socket?.remoteAddress || null;
    const ipAddress = typeof rawIp === 'string' && rawIp.length > 0 ? rawIp.slice(0, 128) : null;
    const rawUa = req?.headers?.['user-agent'] || null;
    const userAgent = typeof rawUa === 'string' && rawUa.length > 0 ? rawUa.slice(0, 512) : null;

    const createdAt = new Date();
    const entryHash = computeAuditHash({
      prevHash,
      userId,
      action,
      resource,
      resourceId,
      metadata,
      ipAddress,
      userAgent,
      createdAt,
    });

    return await prisma.auditLog.create({
      data: {
        userId,
        action,
        resource,
        resourceId,
        ...(metadata !== null && metadata !== undefined ? { metadata } : {}),
        ipAddress,
        userAgent,
        prevHash,
        entryHash,
        createdAt,
      },
    });
  } catch (err) {
    console.warn('[auditLog] Failed to write audit log:', err?.message || err);
    return null;
  }
}

function verifyAuditChain(entries = []) {
  if (!Array.isArray(entries)) {
    return { valid: false, checked: 0, brokenIndex: 0 };
  }

  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || entry.prevHash !== expectedPrev) {
      return { valid: false, checked: i + 1, brokenIndex: i };
    }

    const expectedHash = computeAuditHash({
      prevHash: entry.prevHash,
      userId: entry.userId,
      action: entry.action,
      resource: entry.resource,
      resourceId: entry.resourceId,
      metadata: entry.metadata,
      ipAddress: entry.ipAddress,
      userAgent: entry.userAgent,
      createdAt: entry.createdAt,
    });

    if (!entry.entryHash || entry.entryHash !== expectedHash) {
      return { valid: false, checked: i + 1, brokenIndex: i };
    }

    expectedPrev = entry.entryHash;
  }

  return { valid: true, checked: entries.length, brokenIndex: null };
}

module.exports = { writeAuditLog, computeAuditHash, verifyAuditChain };
