/**
 * Bounded LRU + TTL in-memory cache with a Redis-compatible get/set/delete interface.
 * Safe drop-in for single-instance/serverless warm reuse; swap backing store to Redis
 * when scaling horizontally across multiple stateless instances.
 */
class TtlCache {
  constructor({ maxEntries = 500, defaultTtlMs = 5 * 60 * 1000, jitterRatio = 0.1 } = {}) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
    this.jitterRatio = Math.min(0.5, Math.max(0, Number.isFinite(jitterRatio) ? jitterRatio : 0.1));
    this.store = new Map();
    this.inFlight = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    const baseTtl = Math.max(1000, ttlMs);
    const jitterFactor = this.jitterRatio > 0 ? 1 + (Math.random() * 2 - 1) * this.jitterRatio : 1;
    const effectiveTtl = Math.max(1000, Math.round(baseTtl * jitterFactor));
    this.store.set(key, {
      value,
      expiresAt: Date.now() + effectiveTtl,
    });
  }

  async getOrLoad(key, loader, ttlMs = this.defaultTtlMs) {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const promise = Promise.resolve()
      .then(() => loader())
      .then((value) => {
        if (value !== undefined) {
          this.set(key, value, ttlMs);
        }
        return value;
      })
      .finally(() => {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  delete(key) {
    return this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }

  get size() {
    return this.store.size;
  }
}

module.exports = { TtlCache };
