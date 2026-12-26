const { TtlCache } = require('./ttlCache');

/**
 * Unified cache adapter. Uses Redis automatically when REDIS_URL is configured
 * and the optional `ioredis` package is installed; otherwise falls back cleanly
 * to the bounded in-memory LRU + TTL cache.
 */
function createAppCache({ namespace = 'mv', maxEntries = 500, defaultTtlMs = 5 * 60 * 1000 } = {}) {
  const memory = new TtlCache({ maxEntries, defaultTtlMs });
  let redisClient = null;
  let backend = 'memory';

  const redisUrl = process.env.REDIS_URL?.trim();
  if (redisUrl) {
    try {
      // Optional dependency — only loaded when REDIS_URL is configured
      // eslint-disable-next-line global-require
      const Redis = require('ioredis');
      redisClient = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableReadyCheck: false,
      });
      redisClient.on('error', () => {
        // Silently degrade to in-memory cache if Redis is unreachable
      });
      backend = 'redis';
    } catch {
      redisClient = null;
      backend = 'memory';
    }
  }

  const keyFor = (k) => `${namespace}:${k}`;

  return {
    get backend() {
      return backend;
    },
    async get(key) {
      if (redisClient) {
        try {
          const raw = await redisClient.get(keyFor(key));
          if (raw !== null) return JSON.parse(raw);
        } catch {
          // Fall back to memory
        }
      }
      return memory.get(key);
    },
    async set(key, value, ttlMs = defaultTtlMs) {
      memory.set(key, value, ttlMs);
      if (redisClient) {
        try {
          const ttlSec = Math.max(1, Math.ceil(ttlMs / 1000));
          await redisClient.set(keyFor(key), JSON.stringify(value), 'EX', ttlSec);
        } catch {
          // Keep memory entry
        }
      }
    },
    async delete(key) {
      memory.delete(key);
      if (redisClient) {
        try { await redisClient.del(keyFor(key)); } catch {}
      }
    },
    stats() {
      return { backend, memoryEntries: memory.size };
    },
  };
}

module.exports = { createAppCache };
