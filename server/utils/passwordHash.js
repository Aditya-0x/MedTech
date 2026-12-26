const bcrypt = require('bcryptjs');

let argon2Module = null;
try {
  argon2Module = require('@node-rs/argon2');
} catch {
  argon2Module = null;
}

const ARGON2_OPTIONS = {
  memoryCost: 19456, // 19 MiB (OWASP recommended baseline)
  timeCost: 2,
  parallelism: 1,
};

function isArgon2Hash(hash) {
  return typeof hash === 'string' && hash.startsWith('$argon2id$');
}

function isBcryptHash(hash) {
  return typeof hash === 'string' && /^\$2[aby]\$/.test(hash);
}

/**
 * Hash new passwords with Argon2id (OWASP standard). Falls back to bcryptjs
 * cost 12 only if the native prebuilt binary is unavailable on the host.
 */
async function hashPassword(password) {
  if (argon2Module && typeof argon2Module.hash === 'function') {
    return argon2Module.hash(password, ARGON2_OPTIONS);
  }
  return bcrypt.hash(password, 12);
}

/**
 * Verify either Argon2id ($argon2id$) or legacy bcrypt ($2a$/$2b$/$2y$) hashes.
 */
async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !storedHash) {
    return false;
  }
  if (isArgon2Hash(storedHash)) {
    if (!argon2Module || typeof argon2Module.verify !== 'function') {
      return false;
    }
    return argon2Module.verify(storedHash, password);
  }
  if (isBcryptHash(storedHash)) {
    return bcrypt.compare(password, storedHash);
  }
  return false;
}

/**
 * Returns true if a valid legacy hash should be upgraded to Argon2id on login.
 */
function needsRehash(storedHash) {
  return Boolean(argon2Module && isBcryptHash(storedHash));
}

function getHashAlgorithm() {
  return argon2Module ? 'argon2id' : 'bcrypt';
}

module.exports = {
  hashPassword,
  verifyPassword,
  needsRehash,
  isArgon2Hash,
  getHashAlgorithm,
};
