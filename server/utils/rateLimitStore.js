const { getRedisClient, isRedisReady } = require('./redisClient');

const MAX_MEMORY_KEYS = 5000;
const RATE_LIMIT_KEY_PREFIX = 'mv:rl:';
const QUOTA_KEY_PREFIX = 'mv:quota:';

const ATOMIC_INCR_WITH_TTL_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local pttl = redis.call('PTTL', KEYS[1])
if pttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return { current, pttl }
`;

function createBoundedCounterMap(maxKeys = MAX_MEMORY_KEYS) {
  const entries = new Map();

  function pruneExpired(now = Date.now()) {
    for (const [key, entry] of entries.entries()) {
      if (entry.expiresAt <= now) {
        entries.delete(key);
      }
    }
  }

  function ensureCapacity(now = Date.now()) {
    if (entries.size < maxKeys) return;
    pruneExpired(now);
    while (entries.size >= maxKeys) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
  }

  return {
    increment(key, windowMs) {
      const now = Date.now();
      const existing = entries.get(key);
      if (existing && existing.expiresAt > now) {
        existing.count += 1;
        return {
          totalHits: existing.count,
          resetTime: new Date(existing.expiresAt),
          pttlMs: Math.max(0, existing.expiresAt - now),
        };
      }

      if (existing) {
        entries.delete(key);
      }
      ensureCapacity(now);
      const expiresAt = now + windowMs;
      entries.set(key, { count: 1, expiresAt });
      return {
        totalHits: 1,
        resetTime: new Date(expiresAt),
        pttlMs: windowMs,
      };
    },

    get(key) {
      const now = Date.now();
      const existing = entries.get(key);
      if (!existing) return undefined;
      if (existing.expiresAt <= now) {
        entries.delete(key);
        return undefined;
      }
      return {
        totalHits: existing.count,
        resetTime: new Date(existing.expiresAt),
        pttlMs: Math.max(0, existing.expiresAt - now),
      };
    },

    decrement(key) {
      const now = Date.now();
      const existing = entries.get(key);
      if (!existing) return;
      if (existing.expiresAt <= now || existing.count <= 1) {
        entries.delete(key);
        return;
      }
      existing.count -= 1;
    },

    delete(key) {
      entries.delete(key);
    },
  };
}

function resolveRedisClient(clientOverride) {
  if (clientOverride) {
    return clientOverride;
  }
  const client = getRedisClient();
  if (!client || !isRedisReady()) {
    return null;
  }
  return client;
}

async function redisAtomicIncrement(client, fullKey, windowMs) {
  const result = await client.eval(ATOMIC_INCR_WITH_TTL_LUA, 1, fullKey, String(windowMs));
  const rawHits = Array.isArray(result) ? result[0] : NaN;
  const rawPttl = Array.isArray(result) ? result[1] : NaN;
  const totalHits = Number(rawHits);
  const pttlMs = Number.isFinite(Number(rawPttl)) && Number(rawPttl) >= 0
    ? Number(rawPttl)
    : windowMs;

  if (!Number.isFinite(totalHits) || totalHits < 1) {
    throw new Error('Unexpected Redis rate limit script response');
  }

  return {
    totalHits,
    pttlMs,
    resetTime: new Date(Date.now() + pttlMs),
  };
}

/**
 * Returns the active rate-limit backend based on current shared Redis readiness.
 */
function getRateLimitBackend() {
  return isRedisReady() ? 'redis' : 'memory';
}

/**
 * Creates an express-rate-limit v7 compatible Store backed by Redis atomic Lua
 * script (INCR + PEXPIRE + PTTL) with automatic bounded in-memory Map fallback.
 *
 * @param {string} prefix - Logical limiter prefix (namespaced under `mv:rl:`)
 * @param {number} windowMs - Window length in milliseconds
 * @param {Object} [options]
 * @param {Object} [options.clientOverride] - Optional Redis-like client for tests
 */
function createRateLimitStore(prefix, windowMs, { clientOverride } = {}) {
  const safePrefix = `${RATE_LIMIT_KEY_PREFIX}${prefix}:`;
  let activeWindowMs = Number.isFinite(windowMs) && windowMs > 0 ? Math.floor(windowMs) : 60 * 1000;
  const memory = createBoundedCounterMap(MAX_MEMORY_KEYS);
  const keyFor = (key) => `${safePrefix}${key}`;
  const hasRedisConfig = Boolean(clientOverride || process.env.REDIS_URL?.trim());

  return {
    prefix: safePrefix,
    localKeys: !hasRedisConfig,

    init(options) {
      if (Number.isFinite(options?.windowMs) && options.windowMs > 0) {
        activeWindowMs = Math.floor(options.windowMs);
      }
    },

    async increment(key) {
      const client = resolveRedisClient(clientOverride);
      if (client) {
        try {
          const { totalHits, resetTime } = await redisAtomicIncrement(
            client,
            keyFor(key),
            activeWindowMs
          );
          return { totalHits, resetTime };
        } catch {
          // Fall back to bounded memory map
        }
      }
      const { totalHits, resetTime } = memory.increment(key, activeWindowMs);
      return { totalHits, resetTime };
    },

    async get(key) {
      const client = resolveRedisClient(clientOverride);
      if (client && typeof client.get === 'function') {
        try {
          const fullKey = keyFor(key);
          const rawCount = await client.get(fullKey);
          if (rawCount === null || rawCount === undefined) {
            return undefined;
          }
          const totalHits = Number(rawCount);
          if (!Number.isFinite(totalHits) || totalHits < 1) {
            return undefined;
          }
          let pttlMs = activeWindowMs;
          if (typeof client.pttl === 'function') {
            const rawPttl = Number(await client.pttl(fullKey));
            if (Number.isFinite(rawPttl) && rawPttl >= 0) {
              pttlMs = rawPttl;
            }
          }
          return { totalHits, resetTime: new Date(Date.now() + pttlMs) };
        } catch {
          // Fall back to bounded memory map
        }
      }
      const hit = memory.get(key);
      return hit ? { totalHits: hit.totalHits, resetTime: hit.resetTime } : undefined;
    },

    async decrement(key) {
      const client = resolveRedisClient(clientOverride);
      if (client && typeof client.decr === 'function') {
        try {
          const fullKey = keyFor(key);
          const remaining = await client.decr(fullKey);
          if (Number(remaining) <= 0 && typeof client.del === 'function') {
            await client.del(fullKey);
          }
          return;
        } catch {
          // Fall back to bounded memory map
        }
      }
      memory.decrement(key);
    },

    async resetKey(key) {
      memory.delete(key);
      const client = resolveRedisClient(clientOverride);
      if (client && typeof client.del === 'function') {
        try {
          await client.del(keyFor(key));
        } catch {
          // Ignore Redis delete failures on reset
        }
      }
    },
  };
}

/**
 * Creates a reusable fixed-window shared quota helper backed by Redis
 * (INCR + PEXPIRE + PTTL) with bounded in-memory Map fallback.
 *
 * @param {string} namespace - Quota namespace (namespaced under `mv:quota:`)
 * @param {number} max - Maximum permitted hits per window
 * @param {number} windowMs - Window length in milliseconds
 * @param {Object} [options]
 * @param {Object} [options.clientOverride] - Optional Redis-like client for tests
 */
function createSharedQuota(namespace, max, windowMs, { clientOverride } = {}) {
  const safePrefix = `${QUOTA_KEY_PREFIX}${namespace}:`;
  const limit = Number.isFinite(max) && max >= 0 ? Math.floor(max) : 0;
  const activeWindowMs = Number.isFinite(windowMs) && windowMs > 0 ? Math.floor(windowMs) : 60 * 1000;
  const memory = createBoundedCounterMap(MAX_MEMORY_KEYS);
  const keyFor = (key) => `${safePrefix}${key}`;

  return {
    get backend() {
      return resolveRedisClient(clientOverride) ? 'redis' : 'memory';
    },

    async consume(key) {
      const client = resolveRedisClient(clientOverride);
      let result = null;
      let backend = 'memory';

      if (client) {
        try {
          result = await redisAtomicIncrement(client, keyFor(key), activeWindowMs);
          backend = 'redis';
        } catch {
          result = null;
        }
      }

      if (!result) {
        result = memory.increment(key, activeWindowMs);
        backend = 'memory';
      }

      const count = result.totalHits;
      return {
        allowed: count <= limit,
        count,
        remaining: Math.max(0, limit - count),
        limit,
        resetTime: result.resetTime,
        retryAfterMs: result.pttlMs,
        backend,
      };
    },

    async check(key) {
      const client = resolveRedisClient(clientOverride);
      if (client && typeof client.get === 'function') {
        try {
          const fullKey = keyFor(key);
          const rawCount = await client.get(fullKey);
          const count = rawCount === null || rawCount === undefined ? 0 : Math.max(0, Number(rawCount) || 0);
          let pttlMs = activeWindowMs;
          if (count > 0 && typeof client.pttl === 'function') {
            const rawPttl = Number(await client.pttl(fullKey));
            if (Number.isFinite(rawPttl) && rawPttl >= 0) {
              pttlMs = rawPttl;
            }
          }
          return {
            allowed: count < limit,
            count,
            remaining: Math.max(0, limit - count),
            limit,
            resetTime: new Date(Date.now() + pttlMs),
            retryAfterMs: count > 0 ? pttlMs : 0,
            backend: 'redis',
          };
        } catch {
          // Fall back to bounded memory map
        }
      }

      const hit = memory.get(key);
      const count = hit ? hit.totalHits : 0;
      const pttlMs = hit ? hit.pttlMs : 0;
      return {
        allowed: count < limit,
        count,
        remaining: Math.max(0, limit - count),
        limit,
        resetTime: hit ? hit.resetTime : new Date(Date.now() + activeWindowMs),
        retryAfterMs: pttlMs,
        backend: 'memory',
      };
    },

    async reset(key) {
      memory.delete(key);
      const client = resolveRedisClient(clientOverride);
      if (client && typeof client.del === 'function') {
        try {
          await client.del(keyFor(key));
        } catch {
          // Ignore Redis delete failures on reset
        }
      }
    },
  };
}

module.exports = {
  createRateLimitStore,
  getRateLimitBackend,
  createSharedQuota,
};
