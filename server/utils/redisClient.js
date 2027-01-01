const Redis = require('ioredis');

let client = null;
let activeUrl = null;
let ready = false;
let status = 'disabled';

function getConfiguredUrl() {
  const raw = process.env.REDIS_URL;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function attachListeners(instance) {
  instance.on('ready', () => {
    if (client === instance) {
      ready = true;
      status = 'ready';
    }
  });

  instance.on('error', () => {
    if (client === instance) {
      ready = false;
      status = 'degraded';
    }
  });

  instance.on('close', () => {
    if (client === instance) {
      ready = false;
      if (status !== 'closed') {
        status = 'degraded';
      }
    }
  });

  instance.on('end', () => {
    if (client === instance) {
      ready = false;
      status = 'closed';
    }
  });
}

/**
 * Returns the shared lazy ioredis singleton when REDIS_URL is configured,
 * or null when unset or initialization fails. Never throws.
 */
function getRedisClient() {
  const url = getConfiguredUrl();
  if (!url) {
    return null;
  }

  if (client && activeUrl === url) {
    return client;
  }

  if (client && activeUrl !== url) {
    const previous = client;
    client = null;
    activeUrl = null;
    ready = false;
    status = 'closed';
    try {
      previous.disconnect();
    } catch {
      // Ignore teardown errors when switching URLs
    }
  }

  try {
    const instance = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      enableOfflineQueue: false,
    });
    client = instance;
    activeUrl = url;
    ready = false;
    status = 'connecting';
    attachListeners(instance);

    // Kick off non-blocking connection once so lazyConnect actually progresses
    Promise.resolve(instance.connect()).catch(() => {
      if (client === instance) {
        ready = false;
        status = 'degraded';
      }
    });

    return instance;
  } catch {
    client = null;
    activeUrl = null;
    ready = false;
    status = 'degraded';
    return null;
  }
}

/**
 * Returns true only when REDIS_URL is configured and the shared client is ready.
 */
function isRedisReady() {
  const url = getConfiguredUrl();
  if (!url || !client || activeUrl !== url) {
    return false;
  }
  return ready;
}

/**
 * Returns non-sensitive Redis status metadata for health/diagnostics endpoints.
 */
function getRedisStatus() {
  const url = getConfiguredUrl();
  if (!url) {
    return { configured: false, ready: false, status: 'disabled' };
  }
  if (!client || activeUrl !== url) {
    return { configured: true, ready: false, status: 'idle' };
  }
  return { configured: true, ready, status };
}

/**
 * Gracefully disconnects the shared Redis client and resets singleton state.
 */
async function disconnectRedis() {
  const current = client;
  client = null;
  activeUrl = null;
  ready = false;
  status = 'closed';

  if (!current) {
    return;
  }

  try {
    if (typeof current.quit === 'function') {
      await current.quit();
    } else if (typeof current.disconnect === 'function') {
      current.disconnect();
    }
  } catch {
    try {
      if (typeof current.disconnect === 'function') {
        current.disconnect();
      }
    } catch {
      // Swallow disconnect errors during shutdown
    }
  }
}

module.exports = {
  getRedisClient,
  isRedisReady,
  getRedisStatus,
  disconnectRedis,
};
