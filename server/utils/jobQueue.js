const crypto = require('crypto');
const { getRedisClient, isRedisReady } = require('./redisClient');

const REDIS_JOB_PREFIX = 'mv:job:';

/**
 * Lightweight bounded background job queue with concurrency limit, retries,
 * exponential backoff, dead-letter retention, and optional Redis write-through
 * mirroring so other instances can read job state via `getAsync(id)`.
 */
class JobQueue {
  constructor({ concurrency = 2, maxJobs = 200, maxRetries = 2, jobTtlMs = 30 * 60 * 1000 } = {}) {
    this.concurrency = concurrency;
    this.maxJobs = maxJobs;
    this.maxRetries = maxRetries;
    this.jobTtlMs = jobTtlMs;
    this.jobs = new Map();
    this.pending = [];
    this.active = 0;
  }

  _serialize(job) {
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      attempts: job.attempts,
      result: job.result,
      error: job.error,
      ownerId: job.meta?.ownerId ?? null,
      createdAt: new Date(job.createdAt).toISOString(),
      updatedAt: new Date(job.updatedAt).toISOString(),
    };
  }

  _mirrorToRedis(job) {
    const client = getRedisClient();
    if (!client || !isRedisReady()) return;
    const key = `${REDIS_JOB_PREFIX}${job.id}`;
    const ttlSec = Math.max(60, Math.ceil(this.jobTtlMs / 1000));
    try {
      const payload = JSON.stringify(this._serialize(job));
      Promise.resolve(client.set(key, payload, 'EX', ttlSec)).catch(() => {});
    } catch {
      // Ignore serialization or transient Redis errors; keep local state intact
    }
  }

  _prune() {
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      if ((job.status === 'completed' || job.status === 'failed') && now - job.updatedAt > this.jobTtlMs) {
        this.jobs.delete(id);
      }
    }
    while (this.jobs.size >= this.maxJobs) {
      let evictId = null;
      for (const [id, job] of this.jobs.entries()) {
        if (job.status === 'completed' || job.status === 'failed') {
          evictId = id;
          break;
        }
      }
      if (evictId === null) break;
      this.jobs.delete(evictId);
    }
  }

  enqueue(type, handler, { meta = null } = {}) {
    this._prune();
    const id = `job_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const job = {
      id,
      type,
      status: 'queued',
      attempts: 0,
      result: null,
      error: null,
      meta,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(id, job);
    this._mirrorToRedis(job);
    this.pending.push({ id, handler });
    queueMicrotask(() => this._drain());
    return id;
  }

  get(id) {
    const job = this.jobs.get(id);
    if (!job) return null;
    return this._serialize(job);
  }

  async getAsync(id) {
    const local = this.get(id);
    if (local) return local;

    const client = getRedisClient();
    if (!client || !isRedisReady()) return null;

    try {
      const raw = await client.get(`${REDIS_JOB_PREFIX}${id}`);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  stats() {
    let queued = 0;
    let running = 0;
    let failed = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued') queued += 1;
      else if (job.status === 'running') running += 1;
      else if (job.status === 'failed') failed += 1;
    }
    return { total: this.jobs.size, queued, running, failed, concurrency: this.concurrency };
  }

  _drain() {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const item = this.pending.shift();
      const job = this.jobs.get(item.id);
      if (!job) continue;
      this.active += 1;
      this._run(job, item.handler);
    }
  }

  async _run(job, handler) {
    job.status = 'running';
    job.attempts += 1;
    job.updatedAt = Date.now();
    this._mirrorToRedis(job);
    try {
      const result = await handler();
      job.status = 'completed';
      job.result = result;
      job.error = null;
      job.updatedAt = Date.now();
      this._mirrorToRedis(job);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Job execution failed';
      if (job.attempts <= this.maxRetries) {
        const delayMs = 200 * Math.pow(2, job.attempts - 1);
        job.status = 'queued';
        job.error = message;
        job.updatedAt = Date.now();
        this._mirrorToRedis(job);
        setTimeout(() => {
          this.pending.push({ id: job.id, handler });
          this._drain();
        }, delayMs).unref?.();
      } else {
        job.status = 'failed';
        job.error = message;
        job.updatedAt = Date.now();
        this._mirrorToRedis(job);
      }
    } finally {
      this.active -= 1;
      this._drain();
    }
  }
}

const jobQueue = new JobQueue();

module.exports = { JobQueue, jobQueue };
