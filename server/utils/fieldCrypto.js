const crypto = require('crypto');

const ENVELOPE_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const UNAVAILABLE_SENTINEL = '[Encrypted data unavailable]';
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

const activeKeyCache = { raw: undefined, key: null };
const previousKeyCache = { raw: undefined, key: null };
let warnedDisabled = false;

/**
 * Parses a 32-byte AES-256 key from either 64 hex characters or base64.
 * Returns a Buffer of length 32, or null if the input is not a valid 32-byte key.
 */
function parseKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (HEX_KEY_REGEX.test(trimmed)) {
    const hexBuf = Buffer.from(trimmed, 'hex');
    return hexBuf.length === KEY_LENGTH ? hexBuf : null;
  }

  if (BASE64_REGEX.test(trimmed)) {
    const b64Buf = Buffer.from(trimmed, 'base64');
    if (
      b64Buf.length === KEY_LENGTH &&
      b64Buf.toString('base64').replace(/=+$/, '') === trimmed.replace(/=+$/, '')
    ) {
      return b64Buf;
    }
  }

  return null;
}

function resolveEnvKey(envName, cache) {
  const raw = process.env[envName];
  const normalized = typeof raw === 'string' ? raw.trim() : '';

  if (!normalized) {
    cache.raw = normalized;
    cache.key = null;
    return null;
  }

  if (cache.raw === normalized && cache.key !== null) {
    return cache.key;
  }

  const parsed = parseKey(normalized);
  if (!parsed) {
    throw new Error(
      `${envName} must be a 32-byte AES-256 key encoded as 64 hex characters or base64.`
    );
  }

  cache.raw = normalized;
  cache.key = parsed;
  return parsed;
}

function getActiveKey() {
  return resolveEnvKey('DATA_ENCRYPTION_KEY', activeKeyCache);
}

function getPreviousKey() {
  return resolveEnvKey('DATA_ENCRYPTION_KEY_PREVIOUS', previousKeyCache);
}

function isFieldEncryptionEnabled() {
  const active = getActiveKey();
  getPreviousKey();
  return active !== null;
}

function encryptString(value) {
  if (value === null || value === undefined) return value;
  const key = getActiveKey();
  if (!key) return String(value);

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${ENVELOPE_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

function decryptString(value) {
  if (typeof value !== 'string' || !value.startsWith(ENVELOPE_PREFIX)) {
    return value;
  }

  const activeKey = getActiveKey();
  const previousKey = getPreviousKey();
  const candidateKeys = [activeKey, previousKey].filter(Boolean);

  const parts = value.slice(ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    console.error('[fieldCrypto] Failed to decrypt field: malformed envelope');
    return UNAVAILABLE_SENTINEL;
  }

  const [ivB64, tagB64, ctB64] = parts;
  if (!ivB64 || !tagB64 || !BASE64_REGEX.test(ivB64) || !BASE64_REGEX.test(tagB64) || (ctB64 && !BASE64_REGEX.test(ctB64))) {
    console.error('[fieldCrypto] Failed to decrypt field: invalid envelope encoding');
    return UNAVAILABLE_SENTINEL;
  }

  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = ctB64 ? Buffer.from(ctB64, 'base64') : Buffer.alloc(0);

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    console.error('[fieldCrypto] Failed to decrypt field: invalid envelope dimensions');
    return UNAVAILABLE_SENTINEL;
  }

  if (candidateKeys.length === 0) {
    console.error('[fieldCrypto] Failed to decrypt field: no encryption key configured');
    return UNAVAILABLE_SENTINEL;
  }

  for (const key of candidateKeys) {
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return plaintext.toString('utf8');
    } catch {
      // Try next configured key for rotation support
    }
  }

  console.error('[fieldCrypto] Failed to decrypt field: authentication failed for configured keys');
  return UNAVAILABLE_SENTINEL;
}

function encryptJson(value) {
  if (!isFieldEncryptionEnabled() || value === undefined) {
    return value;
  }
  return {
    _enc: 'v1',
    data: encryptString(JSON.stringify(value))
  };
}

function decryptJson(value, fallback = null) {
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    value._enc === 'v1' &&
    typeof value.data === 'string'
  ) {
    const decrypted = decryptString(value.data);
    if (decrypted === UNAVAILABLE_SENTINEL) {
      return fallback;
    }
    try {
      return JSON.parse(decrypted);
    } catch {
      console.error('[fieldCrypto] Failed to parse decrypted JSON payload');
      return fallback;
    }
  }
  return value;
}

function encryptHistoryFields({ claim, synthesis, verdict, sources }) {
  return {
    claim: encryptString(claim),
    synthesis: encryptString(synthesis),
    verdict: encryptJson(verdict),
    sources: encryptJson(sources)
  };
}

function decryptHistoryRecord(item) {
  if (!item || typeof item !== 'object') {
    return item;
  }
  const decrypted = { ...item };
  if ('claim' in item) decrypted.claim = decryptString(item.claim);
  if ('synthesis' in item) decrypted.synthesis = decryptString(item.synthesis);
  if ('verdict' in item) decrypted.verdict = decryptJson(item.verdict, null);
  if ('sources' in item) decrypted.sources = decryptJson(item.sources, {});
  return decrypted;
}

function warnIfFieldEncryptionDisabled() {
  if (!isFieldEncryptionEnabled() && !warnedDisabled) {
    warnedDisabled = true;
    console.warn(
      '⚠️ DATA_ENCRYPTION_KEY is not set; saved History fields will be stored in plaintext at rest.'
    );
  }
}

module.exports = {
  isFieldEncryptionEnabled,
  encryptString,
  decryptString,
  encryptJson,
  decryptJson,
  encryptHistoryFields,
  decryptHistoryRecord,
  warnIfFieldEncryptionDisabled
};
