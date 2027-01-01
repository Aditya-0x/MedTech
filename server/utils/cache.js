const { TtlCache } = require('./ttlCache');
const { getRedisClient, isRedisReady } = require('./redisClient');

const registeredCaches = new Set();

/**
 * Unified cache adapter. Reuses the shared lazy `redisClient` singleton when
 * REDIS_URL is configured and ready; otherwise falls back cleanly to a bounded
 * in-memory LRU + TTL cache.
 */
function createAppCache({ namespace = 'mv', maxEntries = 500, defaultTtlMs = 5 * 60 * 1000 } = {}) {
  const memory = new TtlCache({ maxEntries, defaultTtlMs });
  const keyFor = (k) => `${namespace}:${k}`;

  // Kick off lazy connection once if REDIS_URL is configured
  getRedisClient();

  const currentBackend = () => (isRedisReady() ? 'redis' : 'memory');

  const cache = {
    get backend() {
      return currentBackend();
    },
    async get(key) {
      const client = getRedisClient();
      if (client && isRedisReady()) {
        try {
          const raw = await client.get(keyFor(key));
          if (raw !== null) return JSON.parse(raw);
        } catch {
          // Fall back to memory
        }
      }
      return memory.get(key);
    },
    async set(key, value, ttlMs = defaultTtlMs) {
      memory.set(key, value, ttlMs);
      const client = getRedisClient();
      if (client && isRedisReady()) {
        try {
          const ttlSec = Math.max(1, Math.ceil(ttlMs / 1000));
          await client.set(keyFor(key), JSON.stringify(value), 'EX', ttlSec);
        } catch {
          // Keep memory entry
        }
      }
    },
    async delete(key) {
      memory.delete(key);
      const client = getRedisClient();
      if (client && isRedisReady()) {
        try { await client.del(keyFor(key)); } catch {}
      }
    },
    stats() {
      return { backend: currentBackend(), memoryEntries: memory.size };
    },
  };

  registeredCaches.add(cache);
  return cache;
}

function getActiveCacheBackend() {
  for (const cache of registeredCaches) {
    if (cache.backend === 'redis') return 'redis';
  }
  return isRedisReady() ? 'redis' : 'memory';
}

module.exports = { createAppCache, getActiveCacheBackend };
